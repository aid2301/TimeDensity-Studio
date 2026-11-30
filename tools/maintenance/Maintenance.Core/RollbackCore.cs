using System.IO;
using System.Text.Json;
namespace TimeDensity;
public sealed record ReleaseInfo(string Version, string Path, ReleaseVersion? Info, bool Current, bool LastGood, bool Exists, bool CanReadCurrentSchema, string? BlockedReason);
public sealed record BackupListItem(string BackupId, string Path, long Size, string CreatedAt, string AppVersion, int Schema, bool Locked, bool Verified, string? VerifyError);
public sealed record RollbackOutcome(bool Ok, string Message, string? SafetyBackupId = null, string? FromVersion = null, string? ToVersion = null, List<string>? Log = null);
/// <summary>回滚编排（开发执行方案 §7）：模式 A 仅回滚程序（旧版本声明兼容当前 schema 才允许）；模式 B 完整恢复（先建回滚前安全备份，再切程序并从快照恢复 data/）。</summary>
public static class RollbackCore {
  static string ReleasesDir(string root) => Path.Combine(root, "app", "releases");
  public static List<ReleaseInfo> ListReleases(string root) {
    var activation = ReadActivationSafe(root);
    var schema = Portable.CurrentSchema(root);
    var result = new List<ReleaseInfo>();
    if (!Directory.Exists(ReleasesDir(root))) return result;
    foreach (var dir in Directory.EnumerateDirectories(ReleasesDir(root)).OrderBy(p => p, StringComparer.Ordinal)) {
      var version = Path.GetFileName(dir);
      if(!SemVer.TryParse(version,out _))continue;
      var info = AsarReader.ReadVersionInfo(dir);
      var canRead = Portable.CanUseSchema(info, schema);
      string? blocked = null;
      if (info is null) blocked = "无法读取版本兼容声明";
      else if (!canRead) blocked = $"该版本只能读 schema {info.SchemaReadMin}..{info.SchemaReadMax}，当前数据库为 {schema}";
      result.Add(new ReleaseInfo(version, dir, info, activation?.CurrentVersion == version, activation?.LastGoodVersion == version, File.Exists(Path.Combine(dir,"TimeDensityApp.exe")), canRead, blocked));
    }
    return result;
  }
  static Activation? ReadActivationSafe(string root) {
    try { return Portable.ReadActivation(root); } catch { return null; }
  }
  public static List<BackupListItem> ListBackups(string root) {
    var result = new List<BackupListItem>();
    foreach (var b in BackupStore.List(root)) {
      var verified = true; string? error = null;
      try { BackupStore.Verify(b.Path); } catch (Exception e) { verified = false; error = e.Message; }
      result.Add(new BackupListItem(b.BackupId, b.Path, b.Size, b.CreatedAt, b.AppVersion, b.Schema, b.Locked, verified, error));
    }
    return result;
  }

  /// <summary>模式 A：仅回滚程序。目标版本必须能读当前数据库 schema；数据全部保留。</summary>
  public static RollbackOutcome RollbackProgram(string root, string targetVersion, int waitSeconds = 180, Action<string>? log = null) {
    var lines = new List<string>();
    void L(string m) { lines.Add(m); log?.Invoke(m); }
    if (!SemVer.TryParse(targetVersion, out _)) return new RollbackOutcome(false, "目标版本号无效：" + targetVersion, null, null, null, lines);
    if (!MaintenanceGate.TryAcquire()) return new RollbackOutcome(false, "另一个维护程序正在运行", null, null, null, lines);
    try {
      MaintenanceGate.WriteLockFile(root);
      var open = Transactions.FindOpen(root);
      if (open is not null) return new RollbackOutcome(false, $"存在未完成事务 {open.Id}，请先恢复", null, null, null, lines);
      var deadline = DateTime.UtcNow.AddSeconds(waitSeconds);
      while (Portable.IsAppRunning(root)) {
        if (DateTime.UtcNow > deadline) return new RollbackOutcome(false, "主程序仍在运行，已取消（不会强制结束）", null, null, null, lines);
        L("等待主程序退出……"); Thread.Sleep(2000);
      }
      var activation = Portable.ReadActivation(root);
      var from = activation.CurrentVersion;
      if (from == targetVersion) return new RollbackOutcome(false, "目标版本就是当前版本", null, from, null, lines);
      var target = ListReleases(root).FirstOrDefault(r => r.Version == targetVersion)
        ?? throw new InvalidDataException("找不到目标版本 release：" + targetVersion);
      if (!target.Exists) return new RollbackOutcome(false, "目标版本不存在：" + targetVersion, null, from, null, lines);
      if (!target.CanReadCurrentSchema) return new RollbackOutcome(false, "禁止仅回滚程序：" + target.BlockedReason + "。如确需回退，请使用完整恢复。", null, from, targetVersion, lines);
      L($"模式 A：仅回滚程序 {from} → {targetVersion}，数据保留");
      var txId = Transactions.Begin(root, from, targetVersion, Portable.CurrentSchema(root), target.Info!.SchemaTarget, "none");
      Transactions.Mark(root,txId,t=>t.Kind="program-rollback");
      try {
        WriteActivation(root, targetVersion, from, "upgrading");
        Transactions.Mark(root, txId, t => t.PointerSwitched = true);
        Transactions.Step(root, txId, "switch", "ok");
        SelfCheck(target.Path, target.Info, L);
        WriteActivation(root, targetVersion, from, "idle");
        Transactions.Finish(root, txId, TxState.Completed);
        L($"已回滚到 {targetVersion}（数据未改动）");
        return new RollbackOutcome(true, $"已回滚程序到 {targetVersion}，数据保留", null, from, targetVersion, lines);
      } catch (Exception e) {
        L("回滚失败：" + e.Message);
        WriteActivation(root, from, from, "idle");
        Transactions.Finish(root, txId, TxState.RolledBack, e.Message);
        return new RollbackOutcome(false, "回滚失败并已指回原版本：" + e.Message, null, from, targetVersion, lines);
      }
    } catch (Exception e) {
      return new RollbackOutcome(false, "回滚中止：" + e.Message, null, null, null, lines);
    } finally {
      MaintenanceGate.RemoveLockFile(root);
      MaintenanceGate.Release();
    }
  }
  /// <summary>模式 B：完整恢复。先建回滚前安全备份，再切程序到目标版本并从指定快照恢复 data/。</summary>
  public static RollbackOutcome FullRestore(string root, string targetVersion, string backupId, int waitSeconds = 180, Action<string>? log = null) {
    var lines = new List<string>();
    void L(string m) { lines.Add(m); log?.Invoke(m); }
    if (!SemVer.TryParse(targetVersion, out _)) return new RollbackOutcome(false, "目标版本号无效：" + targetVersion, null, null, null, lines);
    if (!MaintenanceGate.TryAcquire()) return new RollbackOutcome(false, "另一个维护程序正在运行", null, null, null, lines);
    try {
      MaintenanceGate.WriteLockFile(root);
      var open = Transactions.FindOpen(root);
      if (open is not null) return new RollbackOutcome(false, $"存在未完成事务 {open.Id}，请先恢复", null, null, null, lines);
      var deadline = DateTime.UtcNow.AddSeconds(waitSeconds);
      while (Portable.IsAppRunning(root)) {
        if (DateTime.UtcNow > deadline) return new RollbackOutcome(false, "主程序仍在运行，已取消（不会强制结束）", null, null, null, lines);
        L("等待主程序退出……"); Thread.Sleep(2000);
      }
      var activation = Portable.ReadActivation(root);
      var from = activation.CurrentVersion;
      var backup = BackupStore.List(root).FirstOrDefault(b => b.BackupId == backupId)
        ?? throw new FileNotFoundException("找不到备份：" + backupId);
      var target = ListReleases(root).FirstOrDefault(r => r.Version == targetVersion)
        ?? throw new InvalidDataException("找不到目标版本 release：" + targetVersion);
      if (!target.Exists) return new RollbackOutcome(false, "目标版本不存在：" + targetVersion, null, from, targetVersion, lines);
      if (!Portable.CanReadSchema(target.Info, backup.Schema))
        return new RollbackOutcome(false, $"备份 schema {backup.Schema} 不在目标版本 {targetVersion} 的读取范围，拒绝恢复", null, from, targetVersion, lines);
      L($"模式 B：完整恢复到 {targetVersion} + 备份 {backupId}（快照 schema {backup.Schema}）");
      BackupStore.Verify(backup.Path,backup.BackupId);
      BackupStore.SetLocked(root,backupId,true);
      var safety = BackupStore.Create(root, from, Portable.CurrentSchema(root), $"pre-rollback {from}->{targetVersion}", L);
      L($"回滚前安全备份完成：{safety.BackupId}");
      BackupStore.SetLocked(root, backupId, true);
      L($"备份 {backupId} 已锁定（保留策略不会删除）");
      BackupStore.SetLocked(root,safety.BackupId,true);
      var txId = Transactions.Begin(root, from, targetVersion, Portable.CurrentSchema(root), backup.Schema, safety.BackupId);
      Transactions.Mark(root,txId,t=>t.Kind="restore");
      try {
        Transactions.Mark(root,txId,t=>t.DbChanged=true);
        var quarantine=BackupStore.ReplaceData(backup.Path,root,txId,L);
        L($"data/ 已从快照恢复；回滚前数据保留在 {quarantine}");
        WriteActivation(root, targetVersion, from, "upgrading");
        Transactions.Mark(root, txId, t => t.PointerSwitched = true);
        SelfCheck(target.Path, target.Info, L);
        WriteActivation(root, targetVersion, from, "idle");
        Transactions.Finish(root, txId, TxState.Completed);
        BackupStore.ApplyRetention(root, BackupStore.DefaultRetention, L);
        L($"完整恢复完成：{from} → {targetVersion}");
        return new RollbackOutcome(true, $"已完整恢复到 {targetVersion}（数据来自备份 {backupId}）", safety.BackupId, from, targetVersion, lines);
      } catch (Exception e) {
        L("完整恢复失败：" + e.Message);
        try {
          if(Directory.Exists(Path.Combine(root,"data.previous-"+txId)) || Directory.Exists(Path.Combine(root,"data",".rollback-quarantine-"+txId))) BackupStore.UndoDataSwap(root,txId);
          else BackupStore.ReplaceData(safety.Path,root,txId,L);
          WriteActivation(root,from,from,"idle");
          Transactions.Finish(root,txId,TxState.RolledBack,e.Message);
        } catch(Exception restoreError) {
          L("现场还原失败，事务保持未完成，安全备份仍在："+restoreError.Message);
          Transactions.Mark(root,txId,t=>t.Error=restoreError.Message);
        }
        return new RollbackOutcome(false, "完整恢复失败：" + e.Message + "（可用安全备份 " + safety.BackupId + " 重试）", safety.BackupId, from, targetVersion, lines);
      }
    } catch (Exception e) {
      L("恢复中止："+e.ToString());
      return new RollbackOutcome(false, "恢复中止：" + e.Message, null, null, null, lines);
    } finally {
      MaintenanceGate.RemoveLockFile(root);
      MaintenanceGate.Release();
    }
  }
  static void SelfCheck(string releasePath, ReleaseVersion? info, Action<string> log) {
    if (!Portable.SupportsSelfCheck(info)) {
      log($"目标版本 {info?.AppVersion ?? "?"} 早于 {Portable.SelfCheckFloor}，无 --self-check 入口，跳过启动自检");
      return;
    }
    var check = UpdaterCore.RunProcess(Path.Combine(releasePath, "TimeDensityApp.exe"), "--self-check", releasePath, 120);
    log("自检输出：" + check.StdOut.Trim());
    if (check.ExitCode != 0) throw new IOException("目标版本自检未通过");
    using var doc = JsonDocument.Parse(check.StdOut.Trim());
    if (!doc.RootElement.GetProperty("ok").GetBoolean()) throw new IOException("目标版本自检未通过");
  }
  static void WriteActivation(string root, string current, string lastGood, string transactionState) {
    var file = Path.Combine(root, "state", "current.json");
    Directory.CreateDirectory(Path.GetDirectoryName(file)!);
    var json = JsonSerializer.Serialize(new {currentVersion = current, lastGoodVersion = lastGood, transactionState});
    var temp = file + ".tmp";
    File.WriteAllText(temp, json, new System.Text.UTF8Encoding(false));
    AtomicFiles.Replace(temp,file);
  }
}
