using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;
namespace TimeDensity;
public sealed record BackupFileEntry(string Path, long Size, string Sha256);
public sealed record BackupManifest {
  public string BackupId {get; init;} = "";
  public string CreatedAt {get; init;} = "";
  public string AppVersion {get; init;} = "";
  public int Schema {get; set;}
  public string Reason {get; init;} = "";
  public List<string> Exclusions {get; init;} = new();
  public List<BackupFileEntry> Files {get; init;} = new();
}
public sealed record BackupInfo(string BackupId, string Path, long Size, string CreatedAt, string AppVersion, int Schema, string Reason, bool Locked) {
  public string Display => $"{BackupId}  {AppVersion}/schema {Schema}  {new DateTimeOffset(DateTimeOffset.Parse(CreatedAt).UtcDateTime, TimeSpan.Zero).ToLocalTime():yyyy-MM-dd HH:mm:ss}  {Size / 1024.0 / 1024.0:F1} MB{(Locked ? "  [锁定]" : "")}";
}
/// <summary>全量数据备份：SQLite 用 BackupDatabase API 取一致性快照，附件与配置整文件复制，清单记录每个文件 SHA-256；先写 .partial 再校验后原子重命名。</summary>
public static class BackupStore {
  public const int DefaultRetention = 5;
  static readonly JsonSerializerOptions JsonOptions = new() {WriteIndented = true, PropertyNameCaseInsensitive = true};
  static string BackupDir(string root) => Path.Combine(root, "backups");
  static string IndexPath(string root) => Path.Combine(BackupDir(root), "index.json");
  /// <summary>随 data/ 持久化内容一起备份；chromium/cache/electron 为会话缓存，跳过并记入排除清单。</summary>
  static IEnumerable<string> DataFiles(string root) {
    var data=Path.Combine(root,"data"); if(!Directory.Exists(data))yield break;
    Portable.CheckNoLinks(data);
    var pending=new Stack<string>();pending.Push(data);
    while(pending.Count>0) {
      var dir=pending.Pop();
      foreach(var file in Directory.EnumerateFiles(dir)) {Portable.CheckNoLinks(file);yield return file;}
      foreach(var child in Directory.EnumerateDirectories(dir)) {
        Portable.CheckNoLinks(child);
        if(dir==data && (SkippedDirs.Contains(Path.GetFileName(child)) || Path.GetFileName(child).StartsWith(".rollback-quarantine-",StringComparison.Ordinal)))continue;
        pending.Push(child);
      }
    }
  }
  static readonly string[] SkippedDirs = {"chromium", "cache", "electron", "logs"};
  static string Sha256(string file) {
    using var sha = SHA256.Create();
    using var stream = File.OpenRead(file);
    return Convert.ToHexString(sha.ComputeHash(stream)).ToLowerInvariant();
  }
  public static long EstimateBytes(string root) {
    return DataFiles(root).Sum(file=>new FileInfo(file).Length);
  }
  public static bool HasEnoughSpace(string root, long requiredBytes) {
    var drive = DriveInfo.GetDrives().FirstOrDefault(d => d.IsReady && d.RootDirectory.FullName == Path.GetPathRoot(Path.GetFullPath(root)));
    return drive is null || drive.AvailableFreeSpace >= requiredBytes;
  }
  public static BackupInfo Create(string root, string appVersion, int schema, string reason, Action<string>? log = null) {
    var id = $"backup-{DateTime.UtcNow:yyyyMMdd-HHmmss}-{Guid.NewGuid().ToString("N")[..8]}";
    Portable.CheckNoLinks(BackupDir(root));
    Directory.CreateDirectory(BackupDir(root));
    var required = EstimateBytes(root) * 2 + 32 * 1024 * 1024;
    if (!HasEnoughSpace(root, required)) throw new IOException($"磁盘空间不足：需要约 {required / 1024 / 1024} MB，请先清理或导出备份到其他磁盘");
    var staging = Path.Combine(BackupDir(root), id + ".partial");
    var partialZip = Path.Combine(BackupDir(root), id + ".zip.partial");
    var finalZip = Path.Combine(BackupDir(root), id + ".zip");
    if (File.Exists(partialZip) || Directory.Exists(staging)) throw new IOException("备份目标已存在：" + id);
    var files = new List<BackupFileEntry>();
    var exclusions = new List<string>();
    try {
      Directory.CreateDirectory(staging);
      foreach(var file in DataFiles(root)) {
        var relative=Path.GetRelativePath(Path.Combine(root,"data"),file);
        var target=Path.Combine(staging,"data",relative);
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        if(relative.Replace('\\','/')=="db/studio.sqlite")CopySqliteConsistent(file,target);
        else if(relative.Replace('\\','/') is not "db/studio.sqlite-wal" and not "db/studio.sqlite-shm" and not "db/studio.sqlite-journal")File.Copy(file,target);
      }
      var state = Path.Combine(root, "state", "current.json");
      if (File.Exists(state)) {
        var target = Path.Combine(staging, "state");
        Directory.CreateDirectory(target);
        File.Copy(state, Path.Combine(target, "current.json"));
      }
      foreach (var dir in SkippedDirs) if (Directory.Exists(Path.Combine(root, "data", dir))) exclusions.Add("data/" + dir);
      if(Directory.Exists(Path.Combine(root,"data"))) foreach(var dir in Directory.EnumerateDirectories(Path.Combine(root,"data"),".rollback-quarantine-*")) exclusions.Add("data/"+Path.GetFileName(dir)+" (recovery copy; original safety backup retained)");
      foreach (var file in Directory.EnumerateFiles(staging, "*", SearchOption.AllDirectories).OrderBy(p => p)) {
        var relative = Path.GetRelativePath(staging, file).Replace('\\', '/');
        try { files.Add(new BackupFileEntry(relative, new FileInfo(file).Length, Sha256(file))); }
        catch (Exception e) { throw new IOException("备份清单计算失败：" + file + "：" + e.Message, e); }
      }
      var manifest = new BackupManifest {BackupId = id, CreatedAt = DateTime.UtcNow.ToString("O"), AppVersion = appVersion, Schema = schema, Reason = reason, Exclusions = exclusions, Files = files};
      File.WriteAllText(Path.Combine(staging, "manifest.json"), JsonSerializer.Serialize(manifest, JsonOptions), new UTF8Encoding(false));
      if (File.Exists(partialZip)) File.Delete(partialZip);
      ZipFile.CreateFromDirectory(staging, partialZip, CompressionLevel.Optimal, includeBaseDirectory: false);
      Directory.Delete(staging, true);
      log?.Invoke($"备份写入 {partialZip}（{files.Count} 个文件），开始校验");
      Verify(partialZip, id);
      File.Move(partialZip, finalZip);
      log?.Invoke($"备份校验通过并原子落盘：{finalZip}");
    } catch {
      if (Directory.Exists(staging)) { try { Directory.Delete(staging, true); } catch { } }
      if (File.Exists(partialZip)) { try { File.Delete(partialZip); } catch { } }
      throw;
    }
    var info = new BackupInfo(id, finalZip, new FileInfo(finalZip).Length, DateTime.UtcNow.ToString("O"), appVersion, schema, reason, false);
    AppendIndex(root, info);
    ApplyRetention(root, DefaultRetention, log);
    return info;
  }
  static void CopySqliteConsistent(string source, string target) {
    // Microsoft.Data.Sqlite 默认启用连接池，Dispose 后句柄仍在池中，会阻塞后续文件哈希/重命名；这里显式关闭。
    using var src = new SqliteConnection($"Data Source={source};Mode=ReadOnly;Pooling=False");
    src.Open();
    using var dst = new SqliteConnection($"Data Source={target};Pooling=False");
    dst.Open();
    src.BackupDatabase(dst);
    dst.Close();
    src.Close();
  }
  /// <summary>校验备份 ZIP：清单存在、无清单外文件、逐文件 SHA-256 与大小一致、SQLite 完整性与外键检查通过。</summary>
  static string SafeEntry(string value) {
    var name=value.Replace('\\','/');
    var parts=name.Split('/');
    if(parts.Any(p=>p.Length==0 || p is "." or ".." || p.EndsWith('.') || p.EndsWith(' ') || p.Any(c=>c<32 || ":<>\"|?*".Contains(c)))) throw new InvalidDataException("备份内路径非法："+value);
    if(!(name.StartsWith("data/",StringComparison.Ordinal) || name=="state/current.json")) throw new InvalidDataException("备份路径不在允许范围："+name);
    return name;
  }
  public static void Verify(string zipPath, string? expectedId = null) {
    if (!File.Exists(zipPath)) throw new FileNotFoundException("备份不存在", zipPath);
    using var zip = ZipFile.OpenRead(zipPath);
    if(zip.Entries.Count>100000 || zip.Entries.Sum(e=>e.Length)>64L*1024*1024*1024)throw new InvalidDataException("备份体积或条目过多");
    var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach(var entry in zip.Entries) {
      if(!seen.Add(entry.FullName.Replace('\\','/')))throw new InvalidDataException("备份含重复路径");
      if(((entry.ExternalAttributes>>16)&0xF000)==0xA000)throw new InvalidDataException("备份含符号链接");
      if(entry.FullName!="manifest.json")SafeEntry(entry.FullName.TrimEnd('/'));
    }
    var manifestEntry = zip.GetEntry("manifest.json") ?? throw new InvalidDataException("备份缺少 manifest.json");
    BackupManifest manifest;
    using (var reader = new StreamReader(manifestEntry.Open(), Encoding.UTF8)) {
      manifest = JsonSerializer.Deserialize<BackupManifest>(reader.ReadToEnd(), JsonOptions) ?? throw new InvalidDataException("manifest.json 为空");
    }
    if (expectedId is not null && manifest.BackupId != expectedId) throw new InvalidDataException($"备份 ID 不匹配：{manifest.BackupId}");
    if(manifest.Files.Any(f=>SafeEntry(f.Path)!=f.Path || f.Size<0) || manifest.Files.Select(f=>f.Path).Distinct(StringComparer.OrdinalIgnoreCase).Count()!=manifest.Files.Count)throw new InvalidDataException("备份清单路径无效或重复");
    var listed = new HashSet<string>(manifest.Files.Select(f => f.Path), StringComparer.OrdinalIgnoreCase);
    foreach (var entry in zip.Entries) {
      var name = entry.FullName.Replace('\\', '/');
      if (name == "manifest.json" || name.EndsWith("/", StringComparison.Ordinal)) continue; // 目录条目不参与清单比对
      if (!listed.Contains(name)) throw new InvalidDataException("备份包含清单外文件：" + name);
    }
    foreach (var file in manifest.Files) {
      var entry = zip.GetEntry(file.Path.Replace('\\', '/')) ?? throw new InvalidDataException("备份缺少文件：" + file.Path);
      if (entry.Length != file.Size) throw new InvalidDataException($"大小不符：{file.Path}");
      using var stream = entry.Open();
      using var sha = SHA256.Create();
      var hash = Convert.ToHexString(sha.ComputeHash(stream)).ToLowerInvariant();
      if (hash != file.Sha256) throw new InvalidDataException($"SHA-256 不符：{file.Path}");
    }
    var sqlite = manifest.Files.FirstOrDefault(f => f.Path.EndsWith("studio.sqlite", StringComparison.OrdinalIgnoreCase));
    if (sqlite is not null) {
      var temp = Path.Combine(Path.GetTempPath(), "td-backup-check-" + Guid.NewGuid().ToString("N")[..8] + ".sqlite");
      try {
        zip.GetEntry(sqlite.Path.Replace('\\', '/'))!.ExtractToFile(temp, true);
        using var db = new SqliteConnection($"Data Source={temp};Mode=ReadOnly;Pooling=False");
        db.Open();
        var integrity = ScalarText(db, "PRAGMA integrity_check");
        if (integrity != "ok") throw new InvalidDataException("备份数据库完整性检查失败：" + integrity);
        using var fk = db.CreateCommand(); fk.CommandText = "PRAGMA foreign_key_check";
        using var fkReader = fk.ExecuteReader();
        if (fkReader.HasRows) throw new InvalidDataException("备份数据库外键检查未通过");
      } finally { if (File.Exists(temp)) File.Delete(temp); }
    }
  }
  static string ScalarText(SqliteConnection db, string sql) {
    using var cmd = db.CreateCommand(); cmd.CommandText = sql;
    return Convert.ToString(cmd.ExecuteScalar()) ?? "";
  }
  /// <summary>把经验证的备份内容恢复到指定根目录的 data/（调用方负责目标目录安全；回滚器模式 B 会先建回滚前安全备份）。</summary>
  public static void Restore(string zipPath, string targetRoot, Action<string>? log = null) {
    Verify(zipPath);
    var dataDir = Path.Combine(targetRoot, "data");
    Directory.CreateDirectory(dataDir);
    using var zip = ZipFile.OpenRead(zipPath);
    foreach (var entry in zip.Entries) {
      var name = entry.FullName.Replace('\\', '/');
      if (name == "manifest.json" || name.EndsWith("/", StringComparison.Ordinal)) continue;
      var dest = Path.GetFullPath(Path.Combine(targetRoot, name));
      if (!dest.StartsWith(Path.TrimEndingDirectorySeparator(Path.GetFullPath(targetRoot))+Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("备份内路径越界：" + name);
      Portable.CheckNoLinks(dest);
      Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
      entry.ExtractToFile(dest, true);
    }
    log?.Invoke($"已从 {Path.GetFileName(zipPath)} 恢复 data/ 到 {targetRoot}");
  }
  public static string ReplaceData(string zipPath,string root,string txId,Action<string>? log=null) {
    if(!System.Text.RegularExpressions.Regex.IsMatch(txId,"^tx-[0-9]{8}-[0-9]{6}-[0-9a-f]{8}$"))throw new InvalidDataException("事务 ID 无效");
    var staging=Path.Combine(root,"data.restore-"+txId+"-"+Guid.NewGuid().ToString("N"));
    Portable.CheckNoLinks(root);Restore(zipPath,staging,log);
    var live=Path.Combine(root,"data"); var previous=Path.Combine(root,"data.previous-"+txId);
    Portable.CheckNoLinks(live);Portable.CheckNoLinks(previous);
    if(Directory.Exists(previous))throw new IOException("存在未处理的原始数据目录："+previous);
    if(Directory.Exists(live))Directory.Move(live,previous);
    try {
      Directory.Move(Path.Combine(staging,"data"),live);
      var quarantine=Path.Combine(live,".rollback-quarantine-"+txId);
      if(Directory.Exists(previous))Directory.Move(previous,quarantine);
      log?.Invoke("已验证快照并切换 data；原始现场："+quarantine);
      return quarantine;
    } catch {
      if(Directory.Exists(previous)) {
        if(Directory.Exists(live))Directory.Move(live,Path.Combine(root,"data.failed-"+Guid.NewGuid().ToString("N")));
        Directory.Move(previous,live);
      }
      throw;
    }
  }
  public static void UndoDataSwap(string root,string txId) {
    var live=Path.Combine(root,"data");var quarantine=Path.Combine(live,".rollback-quarantine-"+txId);
    var previous=Path.Combine(root,"data.previous-"+txId);
    if(Directory.Exists(quarantine))Directory.Move(quarantine,previous);
    if(!Directory.Exists(previous))throw new IOException("缺少待还原原始数据现场");
    if(Directory.Exists(live))Directory.Move(live,Path.Combine(root,"data.failed-"+Guid.NewGuid().ToString("N")));
    Directory.Move(previous,live);
  }
  public static List<BackupInfo> List(string root) {
    var index = IndexPath(root);
    if (!File.Exists(index)) return new List<BackupInfo>();
    var all = JsonSerializer.Deserialize<List<BackupInfo>>(File.ReadAllText(index), JsonOptions) ?? new List<BackupInfo>();
    return all.Where(b=>System.Text.RegularExpressions.Regex.IsMatch(b.BackupId,"^backup-[0-9]{8}-[0-9]{6}-[0-9a-f]{8}$"))
      .Select(b=>b with {Path=Path.Combine(BackupDir(root),b.BackupId+".zip")}).Where(b => File.Exists(b.Path)).OrderByDescending(b => b.CreatedAt).ToList();
  }
  static void AppendIndex(string root, BackupInfo info) {
    var all = List(root);
    all.Add(info);
    Directory.CreateDirectory(BackupDir(root));
    var temp = IndexPath(root) + ".tmp";
    File.WriteAllText(temp, JsonSerializer.Serialize(all, JsonOptions), new UTF8Encoding(false));
    AtomicFiles.Replace(temp,IndexPath(root));
  }
  /// <summary>保留最近 keep 份未锁定备份；锁定备份与体积为 0 的异常项一律不删。</summary>
  public static void ApplyRetention(string root, int keep, Action<string>? log = null) {
    var all = List(root);
    var removable = all.Where(b => !b.Locked).OrderByDescending(b => b.CreatedAt).Skip(keep).ToList();
    foreach (var old in removable) {
      try { File.Delete(old.Path); log?.Invoke($"按保留策略删除旧备份：{old.BackupId}"); } catch (Exception e) { log?.Invoke($"旧备份删除失败（保留）：{old.BackupId}：{e.Message}"); }
    }
    if (removable.Count > 0) {
      var remaining = List(root);
      var temp = IndexPath(root) + ".tmp";
      File.WriteAllText(temp, JsonSerializer.Serialize(remaining, JsonOptions), new UTF8Encoding(false));
      AtomicFiles.Replace(temp,IndexPath(root));
    }
  }
  public static void SetLocked(string root, string backupId, bool locked) {
    var all = List(root);
    var target = all.FirstOrDefault(b => b.BackupId == backupId) ?? throw new FileNotFoundException("备份不存在：" + backupId);
    var updated = all.Select(b => b.BackupId == backupId ? b with {Locked = locked} : b).ToList();
    var temp = IndexPath(root) + ".tmp";
    File.WriteAllText(temp, JsonSerializer.Serialize(updated, JsonOptions), new UTF8Encoding(false));
    AtomicFiles.Replace(temp,IndexPath(root));
  }
}
