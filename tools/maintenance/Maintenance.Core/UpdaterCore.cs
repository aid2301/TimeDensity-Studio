using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
namespace TimeDensity;
public sealed record UpgradeOutcome(bool Ok, string Message, string? BackupId = null, string? FromVersion = null, string? ToVersion = null, List<string>? Log = null);
/// <summary>升级编排（开发执行方案 §7）：维护锁 → 主程序退出等待 → 空间检查 → 全量备份 → 更新包校验 → staging → 迁移 → 切换 → 自检；失败回退，数据库已改变则从备份恢复。</summary>
public static class UpdaterCore {
  static readonly JsonSerializerOptions JsonOptions = new() {PropertyNameCaseInsensitive = true};
  public static string UpdaterVersion {
    get {
      var info = Assembly.GetExecutingAssembly().GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "";
      var plus = info.IndexOf('+');
      if (plus >= 0) info = info[..plus];
      return string.IsNullOrEmpty(info) ? "0.0.0" : info;
    }
  }
  public static string CurrentAppVersion(string root) => Portable.ReadActivation(root).CurrentVersion;
  public static int CurrentSchema(string root) => Portable.CurrentSchema(root);
  public static UpgradeOutcome BackupOnly(string root, string reason, Action<string>? log = null) {
    var lines = new List<string>();
    if(!MaintenanceGate.TryAcquire())return new UpgradeOutcome(false,"另一个维护程序正在运行");
    try {
      MaintenanceGate.WriteLockFile(root);
      if(Transactions.FindOpen(root) is not null)throw new IOException("存在未完成事务，请先恢复");
      if(Portable.IsAppRunning(root))throw new IOException("请先保存并关闭当前便携目录的主程序");
      var version = CurrentAppVersion(root);
      var schema = CurrentSchema(root);
      if (!BackupStore.HasEnoughSpace(root, BackupStore.EstimateBytes(root) * 2 + 32 * 1024 * 1024)) throw new IOException("磁盘空间不足，无法创建备份");
      var info = BackupStore.Create(root, version, schema, reason, l => { lines.Add(l); log?.Invoke(l); });
      lines.Add($"备份完成：{info.BackupId}");
      return new UpgradeOutcome(true, "备份完成：" + info.BackupId, info.BackupId, version, null, lines);
    } catch (Exception e) {
      lines.Add("备份失败：" + e.Message);
      return new UpgradeOutcome(false, "备份失败：" + e.Message, null, null, null, lines);
    } finally {MaintenanceGate.RemoveLockFile(root);MaintenanceGate.Release();}
  }
  public static UpgradeOutcome Upgrade(string root, string? packagePath, bool latest, int waitSeconds = 180, Action<string>? log = null) {
    var lines = new List<string>();
    void L(string message) { lines.Add(message); log?.Invoke(message); }
    if (!MaintenanceGate.TryAcquire()) return new UpgradeOutcome(false, "另一个维护程序正在运行（维护锁被占用）", null, null, null, lines);
    try {
      MaintenanceGate.WriteLockFile(root);
      var open = Transactions.FindOpen(root);
      if (open is not null) return new UpgradeOutcome(false, $"存在未完成的升级事务 {open.Id}，请先执行恢复", null, null, null, lines);
      var fromVersion = CurrentAppVersion(root);
      var fromSchema = CurrentSchema(root);
      L($"当前版本 {fromVersion}，schema {fromSchema}");
      var deadline = DateTime.UtcNow.AddSeconds(waitSeconds);
      while (Portable.IsAppRunning(root)) {
        if (DateTime.UtcNow > deadline) return new UpgradeOutcome(false, "主程序仍在运行，已取消升级（不会强制结束进程）", null, fromVersion, null, lines);
        L("检测到主程序运行中，请保存并关闭……");
        Thread.Sleep(2000);
      }
      var backup=BackupStore.Create(root,fromVersion,fromSchema,$"pre-upgrade {fromVersion}",L);
      L("已完成并验证升级前备份："+backup.BackupId);
      if (packagePath is null && !latest) return new UpgradeOutcome(true, "未指定更新包；已完成备份", backup.BackupId, fromVersion, null, lines);
      PackageCandidate? selected;
      if (packagePath is not null) {
        // 显式指定路径（GUI 文件选择或测试矩阵）：直接进入完整校验，不必位于 updates/。
        if (!File.Exists(packagePath)) return new UpgradeOutcome(false, "找不到指定的更新包：" + packagePath, null, fromVersion, null, lines);
        selected = new PackageCandidate(packagePath, true, "", null);
      } else {
        var candidates = UpdatePackage.ListPackages(root);
        selected = candidates.Where(c => c.Valid).OrderByDescending(c => c.Path).FirstOrDefault();
        if (selected is null) return new UpgradeOutcome(false, "updates/ 目录中没有可用的更新包", null, fromVersion, null, lines);
      }
      if (!selected.Valid) return new UpgradeOutcome(false, "更新包无效：" + selected.Error, null, fromVersion, null, lines);
      var packageSize = new FileInfo(selected.Path).Length;
      var required = BackupStore.EstimateBytes(root) * 2 + packageSize * 2 + 64 * 1024 * 1024;
      if (!BackupStore.HasEnoughSpace(root, required)) return new UpgradeOutcome(false, $"磁盘空间不足：需要约 {required / 1024 / 1024} MB", null, fromVersion, null, lines);
      UpdateManifest manifest;
      try { manifest = UpdatePackage.Validate(selected.Path, fromVersion, fromSchema, UpdaterVersion); }
      catch (Exception e) { return new UpgradeOutcome(false, "更新包校验失败，已中止：" + e.Message, backup.BackupId, fromVersion, null, lines); }
      L($"更新包校验通过：{manifest.AppVersion}，schema {manifest.SchemaSourceMin}→{manifest.SchemaTarget}");
      var toVersion = manifest.AppVersion;
      BackupStore.SetLocked(root,backup.BackupId,true);
      var txId = Transactions.Begin(root, fromVersion, toVersion, fromSchema, manifest.SchemaTarget, backup.BackupId);
      L($"事务 {txId} 开始");
      try {
        var targetRelease = Path.Combine(root, "app", "releases", toVersion);
        var staging = targetRelease + ".staging";
        Transactions.Step(root, txId, "extract", "start");
        if (Directory.Exists(staging)) { AtomicFiles.DeleteDirectory(staging); }
        if (Directory.Exists(targetRelease)) throw new IOException("目标版本目录已存在：" + targetRelease);
        UpdatePackage.ExtractPayload(selected.Path, staging);
        var stagedExe = Path.Combine(staging, "TimeDensityApp.exe");
        if (!File.Exists(stagedExe)) throw new FileNotFoundException("staging 中缺少 TimeDensityApp.exe");
        var stagedHash = Sha256File(stagedExe);
        var expected = manifest.Files.First(f => f.Path.Replace('\\', '/') == "payload/TimeDensityApp.exe").Sha256;
        if (stagedHash != expected) throw new InvalidDataException("staging 中 TimeDensityApp.exe 哈希不符");
        Transactions.Step(root, txId, "extract", "ok");
        Directory.Move(staging, targetRelease);
        Transactions.Mark(root,txId,t=>t.CreatedRelease=true);
        Transactions.Step(root, txId, "stage-release", "ok", targetRelease);
        L($"新版本已就位：{targetRelease}（旧版本保留）");
        if (manifest.SchemaTarget > fromSchema) {
          Transactions.Step(root, txId, "migrate", "start");
          // A migration may commit an early step and then fail/crash. Record the need to restore BEFORE running it.
          Transactions.Mark(root,txId,t=>t.DbChanged=true);
          var result = RunProcess(Path.Combine(targetRelease, "TimeDensityApp.exe"), "--run-migrations", targetRelease, 180);
          L("迁移输出：" + result.StdOut.Trim());
          if (result.ExitCode != 0) throw new IOException("迁移入口退出码 " + result.ExitCode + "：" + result.StdErr.Trim());
          using var doc = JsonDocument.Parse(result.StdOut.Trim());
          if (!doc.RootElement.GetProperty("ok").GetBoolean()) throw new IOException("迁移失败：" + result.StdOut.Trim());
          if (doc.RootElement.GetProperty("to").GetInt32() != manifest.SchemaTarget) throw new IOException("迁移目标 schema 不符");
          Transactions.Mark(root, txId, t => t.DbChanged = true);
          Transactions.Step(root, txId, "migrate", "ok");
          L($"schema {fromSchema}→{manifest.SchemaTarget} 迁移完成");
        }
        WriteActivation(root, toVersion, fromVersion, "upgrading");
        Transactions.Mark(root, txId, t => t.PointerSwitched = true);
        Transactions.Step(root, txId, "switch", "ok");
        L("版本指针已切换，开始启动自检");
        var check = RunProcess(Path.Combine(targetRelease, "TimeDensityApp.exe"), "--self-check", targetRelease, 120);
        L("自检输出：" + check.StdOut.Trim());
        if (check.ExitCode != 0) throw new IOException("新版本自检未通过（退出码 " + check.ExitCode + "）：" + check.StdErr.Trim());
        using var checkDoc = JsonDocument.Parse(check.StdOut.Trim());
        if (!checkDoc.RootElement.GetProperty("ok").GetBoolean()) throw new IOException("新版本自检未通过");
        if (checkDoc.RootElement.GetProperty("schema").GetInt32() != manifest.SchemaTarget) throw new IOException("新版本自检 schema 不符");
        if (checkDoc.RootElement.GetProperty("version").GetString() != toVersion) throw new IOException("新版本自检版本不符");
        WriteActivation(root, toVersion, fromVersion, "idle");
        Transactions.Finish(root, txId, TxState.Completed);
        BackupStore.ApplyRetention(root, BackupStore.DefaultRetention, l => { lines.Add(l); log?.Invoke(l); });
        L($"升级完成：{fromVersion} → {toVersion}；备份 {backup.BackupId}");
        return new UpgradeOutcome(true, $"升级完成：{fromVersion} → {toVersion}", backup.BackupId, fromVersion, toVersion, lines);
      } catch (Exception e) {
        L("升级失败：" + e.Message);
        Transactions.Step(root, txId, "failed", "error", e.Message);
        Rollback(root, txId, l => { lines.Add(l); log?.Invoke(l); });
        return new UpgradeOutcome(false, "升级失败并已回退：" + e.Message, backup.BackupId, fromVersion, toVersion, lines);
      }
    } catch (Exception e) {
      return new UpgradeOutcome(false, "升级中止：" + e.Message, null, null, null, lines);
    } finally {
      MaintenanceGate.RemoveLockFile(root);
      MaintenanceGate.Release();
    }
  }
  /// <summary>中断恢复：指针已切换且自检可通过则补完成；数据库已改变或指针异常则从升级前备份恢复并指回旧版。</summary>
  public static UpgradeOutcome Recover(string root, Action<string>? log = null) {
    var lines = new List<string>();
    void L(string message) { lines.Add(message); log?.Invoke(message); }
    if (!MaintenanceGate.TryAcquire()) return new UpgradeOutcome(false, "另一个维护程序正在运行", null, null, null, lines);
    try {
      MaintenanceGate.WriteLockFile(root);
      if(Portable.IsAppRunning(root))return new UpgradeOutcome(false,"主程序仍在运行，请保存并关闭后恢复");
      var open = Transactions.FindOpen(root);
      if (open is null) {
        // 没有事务记录但指针卡在非 idle（异常场景）：直接重置为 idle，保证启动器不被永久挡住。
        var file = Path.Combine(root, "state", "current.json");
        if (File.Exists(file)) {
          using var doc = JsonDocument.Parse(File.ReadAllText(file));
          var state = doc.RootElement.GetProperty("transactionState").GetString();
          var version = doc.RootElement.GetProperty("currentVersion").GetString() ?? "0.0.0";
          if (state != "idle") {
            return new UpgradeOutcome(false,"版本指针异常且缺少事务记录，无法证明数据一致性；请检查日志与备份后恢复",null,version,null,lines);
          }
        }
        return new UpgradeOutcome(true, "没有需要恢复的事务", null, null, null, lines);
      }
      L($"发现未完成事务 {open.Id}（{open.FromVersion}→{open.ToVersion}）");
      var targetRelease = Path.Combine(root, "app", "releases", open.ToVersion);
      if (open.PointerSwitched) {
        var exe = Path.Combine(targetRelease, "TimeDensityApp.exe");
        var targetInfo = AsarReader.ReadVersionInfo(targetRelease);
        if (File.Exists(exe) && Portable.SupportsSelfCheck(targetInfo)) {
          var check = RunProcess(exe, "--self-check", targetRelease, 120);
          if (check.ExitCode == 0) {
            try {
              using var doc = JsonDocument.Parse(check.StdOut.Trim());
              if (doc.RootElement.GetProperty("ok").GetBoolean()) {
                WriteActivation(root, open.ToVersion, open.FromVersion, "idle");
                Transactions.Finish(root, open.Id, TxState.Completed);
                L("指针已切换且新版本自检通过，事务标记为完成");
                return new UpgradeOutcome(true, "事务已完成态修正：" + open.Id, open.BackupId, open.FromVersion, open.ToVersion, lines);
              }
            } catch { }
          }
        }
      }
      Rollback(root, open.Id, l => { lines.Add(l); log?.Invoke(l); });
      return new UpgradeOutcome(true, $"已从中断事务恢复：指针指回 {open.FromVersion}" + (open.DbChanged ? "，数据已从备份恢复" : ""), open.BackupId, open.FromVersion, open.ToVersion, lines);
    } finally { MaintenanceGate.RemoveLockFile(root);MaintenanceGate.Release(); }
  }
  static void Rollback(string root, string txId, Action<string> log) {
    var tx = Transactions.Load(root, txId);
    var backupZip = Path.Combine(root, "backups", tx.BackupId + ".zip");
    try {
      if(tx.DbChanged) {
        if(!File.Exists(backupZip))throw new FileNotFoundException("缺少恢复必需的安全备份，保持事务阻塞",backupZip);
        // If an interrupted directory switch left the old live directory next to data, restore that first.
        if(Directory.Exists(Path.Combine(root,"data.previous-"+tx.Id)))BackupStore.UndoDataSwap(root,tx.Id);
        BackupStore.ReplaceData(backupZip,root,tx.Id+"",log);
      }
      WriteActivation(root, tx.FromVersion, tx.FromVersion, "idle");
      var staging = Path.Combine(root, "app", "releases", tx.ToVersion + ".staging");
      if (Directory.Exists(staging)) { AtomicFiles.DeleteDirectory(staging); log("已清理 staging 目录"); }
      var failedRelease = Path.Combine(root, "app", "releases", tx.ToVersion);
      if (tx.Kind == "upgrade" && tx.CreatedRelease && Directory.Exists(failedRelease)) { AtomicFiles.DeleteDirectory(failedRelease); log("已移除验证失败的新版本目录"); }
      Transactions.Finish(root, txId, TxState.RolledBack);
      log("事务已回滚");
    } catch (Exception e) {
      Transactions.Mark(root,txId,t=>t.Error="回滚异常："+e.Message);
      log("回滚异常：" + e.Message);
      throw;
    }
  }
  static void WriteActivation(string root, string current, string lastGood, string transactionState) {
    var stateDir = Path.Combine(root, "state");
    Directory.CreateDirectory(stateDir);
    var file = Path.Combine(stateDir, "current.json");
    var json = JsonSerializer.Serialize(new {currentVersion = current, lastGoodVersion = lastGood, transactionState}, new JsonSerializerOptions {WriteIndented = false});
    var temp = file + ".tmp";
    File.WriteAllText(temp, json, new UTF8Encoding(false));
    AtomicFiles.Replace(temp,file);
  }
  public static (int ExitCode, string StdOut, string StdErr) RunProcess(string exe, string args, string workDir, int timeoutSeconds) {
    var info = new ProcessStartInfo(exe, args) {WorkingDirectory = workDir, UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8};
    using var process = Process.Start(info) ?? throw new InvalidOperationException("无法启动：" + exe);
    var stdout = process.StandardOutput.ReadToEndAsync();
    var stderr = process.StandardError.ReadToEndAsync();
    if (!process.WaitForExit(timeoutSeconds * 1000)) { try { process.Kill(true); } catch { } throw new TimeoutException("进程超时：" + exe + " " + args); }
    return (process.ExitCode, stdout.Result, stderr.Result);
  }
  static string Sha256File(string file) {
    using var sha = SHA256.Create();
    using var stream = File.OpenRead(file);
    return Convert.ToHexString(sha.ComputeHash(stream)).ToLowerInvariant();
  }
}
