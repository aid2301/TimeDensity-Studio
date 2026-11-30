using TimeDensity;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;

var root = Path.GetFullPath(Path.Combine(".runtime", "tests", "maintenance-" + Guid.NewGuid()));
var release = Path.Combine(root, "app", "releases", "0.1.0"); Directory.CreateDirectory(release);
File.WriteAllText(Path.Combine(release, "TimeDensityApp.exe"), "test fixture, never executed");
if (Portable.Executable(root, "0.1.0") != Path.Combine(release, "TimeDensityApp.exe")) throw new Exception("path mismatch");
foreach (var version in new[]{"../data","01.0.0","0.1.0/../../data","1.0.0-beta",""}) {
  bool rejected=false;try {Portable.Executable(root,version);}catch(InvalidDataException){rejected=true;}if(!rejected)throw new Exception("accepted invalid version");
}
Directory.CreateDirectory(Path.Combine(root,"state"));
File.WriteAllText(Path.Combine(root,"state","current.json"),"""{"currentVersion":"0.1.0","lastGoodVersion":null,"transactionState":"interrupted"}""");
bool blocked=false;try {Portable.ReadActivation(root);}catch(InvalidDataException){blocked=true;}if(!blocked)throw new Exception("interrupted transaction accepted");
File.WriteAllText(Path.Combine(root,"state","current.json"),"""{"currentVersion":"0.1.0","lastGoodVersion":null,"transactionState":"idle"}""");
if(Portable.ReadActivation(root).CurrentVersion!="0.1.0")throw new Exception("activation mismatch");
Console.WriteLine("PASS: C# activation parsing, SemVer/path rejection, interrupted transaction blocked");

// SemVer
if (!SemVer.TryParse("0.2.0", out var v020) || v020.ToString() != "0.2.0") throw new Exception("semver parse");
if (SemVer.TryParse("0.2", out _) || SemVer.TryParse("01.2.0", out _) || SemVer.TryParse("1.0.0-beta", out _)) throw new Exception("semver should reject");
if (v020.CompareTo(SemVer.Parse("0.10.0")) >= 0 || v020.CompareTo(SemVer.Parse("0.2.1")) >= 0 || v020.CompareTo(SemVer.Parse("0.2.0")) != 0 || v020.CompareTo(SemVer.Parse("0.1.9")) <= 0) throw new Exception("semver order");
Console.WriteLine("PASS: SemVer 解析与排序");

// 签名：临时密钥往返 + 错误密钥拒绝
using var eph = RSA.Create(2048);
var ephPrivate = new string(PemEncoding.Write("PRIVATE KEY", eph.ExportPkcs8PrivateKey()));
var ephPublic = new string(PemEncoding.Write("PUBLIC KEY", eph.ExportSubjectPublicKeyInfo()));
var payload = Encoding.UTF8.GetBytes("manifest-bytes");
var signature = Signing.Sign(payload, ephPrivate);
if (!Signing.Verify(payload, signature, ephPublic)) throw new Exception("signature roundtrip");
using var other = RSA.Create(2048);
var otherPublic = new string(PemEncoding.Write("PUBLIC KEY", other.ExportSubjectPublicKeyInfo()));
if (Signing.Verify(payload, signature, otherPublic)) throw new Exception("foreign key accepted");
if (Signing.Verify(Encoding.UTF8.GetBytes("tampered"), signature, ephPublic)) throw new Exception("tampered payload accepted");
if (string.IsNullOrWhiteSpace(Signing.EmbeddedPublicKeyPem()) || !Signing.EmbeddedPublicKeyPem().Contains("BEGIN PUBLIC KEY")) throw new Exception("embedded public key missing");
Console.WriteLine("PASS: RSA 签名往返、异钥与篡改拒绝、内置公钥存在");

// 备份：建种子库 → 备份 → 校验 → 恢复 → 比对
var dataRoot = Path.Combine(root, "live");
Directory.CreateDirectory(Path.Combine(dataRoot, "data", "db"));
Directory.CreateDirectory(Path.Combine(dataRoot, "data", "attachments"));
using (var db = new SqliteConnection($"Data Source={Path.Combine(dataRoot,"data","db","studio.sqlite")};Pooling=False")) {
  db.Open();
  using var cmd = db.CreateCommand(); cmd.CommandText = "CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('keep-me');";
  cmd.ExecuteNonQuery();
  using var ver = db.CreateCommand(); ver.CommandText = "PRAGMA user_version = 1"; ver.ExecuteNonQuery();
}
File.WriteAllText(Path.Combine(dataRoot, "data", "attachments", "a.png"), "png-a");
File.WriteAllText(Path.Combine(dataRoot, "data", "attachments", "b.png"), "png-b");
Directory.CreateDirectory(Path.Combine(dataRoot, "data", "settings"));
File.WriteAllText(Path.Combine(dataRoot, "data", "settings", "x.txt"), "settings");
Directory.CreateDirectory(Path.Combine(dataRoot, "state"));
File.WriteAllText(Path.Combine(dataRoot, "state", "current.json"), """{"currentVersion":"0.1.0","lastGoodVersion":null,"transactionState":"idle"}""");
var info = BackupStore.Create(dataRoot, "0.1.0", 1, "unit-test");
if (!File.Exists(info.Path) || !info.Path.EndsWith(".zip")) throw new Exception("backup zip missing");
BackupStore.Verify(info.Path);
if (BackupStore.List(dataRoot).Count != 1) throw new Exception("backup index");
// 篡改备份内容后校验必须失败
var tamperedZip = Path.Combine(root, "tampered-backup.zip");
using (var src = ZipFile.OpenRead(info.Path)) using (var dst = ZipFile.Open(tamperedZip, ZipArchiveMode.Create)) {
  foreach (var entry in src.Entries) {
    var created = dst.CreateEntry(entry.FullName);
    using var cs = created.Open();
    if (entry.FullName == "data/attachments/a.png") { cs.Write(Encoding.UTF8.GetBytes("tampered")); }
    else { using var es = entry.Open(); es.CopyTo(cs); }
  }
}
bool verifyRejected = false; try { BackupStore.Verify(tamperedZip); } catch (InvalidDataException) { verifyRejected = true; }
if (!verifyRejected) throw new Exception("tampered backup accepted");
// 恢复到新根目录并比对
var restoreRoot = Path.Combine(root, "restored");
Directory.CreateDirectory(restoreRoot);
BackupStore.Restore(info.Path, restoreRoot);
using (var db = new SqliteConnection($"Data Source={Path.Combine(restoreRoot,"data","db","studio.sqlite")};Mode=ReadOnly;Pooling=False")) {
  db.Open();
  using var cmd = db.CreateCommand(); cmd.CommandText = "SELECT v FROM t";
  if ((string)cmd.ExecuteScalar()! != "keep-me") throw new Exception("restored sqlite content");
}
if (File.ReadAllText(Path.Combine(restoreRoot, "data", "attachments", "b.png")) != "png-b") throw new Exception("restored attachment");
if (!File.Exists(Path.Combine(restoreRoot, "state", "current.json"))) throw new Exception("restored state");
Console.WriteLine("PASS: 备份创建/校验/篡改拒绝/恢复比对");

// 更新包：构造合法包 + 各类拒绝
static string MakePackage(string dir, string appVersion, int schemaTarget, int schemaSourceMin, string privatePem, Action<ZipArchive, List<(string,byte[])>>? extra = null, string? exeHashOverride = null) {
  Directory.CreateDirectory(dir);
  var zipPath = Path.Combine(dir, "update.zip");
  var entries = new List<(string, byte[])> {
    ("payload/TimeDensityApp.exe", Encoding.UTF8.GetBytes("exe-" + appVersion)),
    ("payload/resources/app.asar", Encoding.UTF8.GetBytes("asar-" + appVersion)),
  };
  using (var zip = ZipFile.Open(zipPath, ZipArchiveMode.Create)) {
    extra?.Invoke(zip, entries);
    foreach (var (name, content) in entries) { var e = zip.CreateEntry(name); using var s = e.Open(); s.Write(content); }
    var files = entries.Select(x => (Path: x.Item1, Sha: x.Item1 == "payload/TimeDensityApp.exe" && exeHashOverride is not null ? exeHashOverride : Convert.ToHexString(SHA256.HashData(x.Item2)).ToLowerInvariant())).ToArray();
    var manifest = JsonSerializer.Serialize(new {
      productId = "timedensity-studio", appVersion = appVersion, schemaTarget, schemaSourceMin,
      schemaReadMin = schemaSourceMin, schemaReadMax = schemaTarget, schemaWriteMin = schemaTarget, schemaWriteMax = schemaTarget,
      updaterMinVersion = "0.2.0", platform = "win-x64",
      files = files.Select(f => new {path = f.Path, sha256 = f.Sha}),
    });
    var manifestBytes = Encoding.UTF8.GetBytes(manifest);
    var sig = Convert.ToBase64String(Signing.Sign(manifestBytes, privatePem));
    var me = zip.CreateEntry("release-manifest.json"); using (var s = me.Open()) s.Write(manifestBytes);
    var se = zip.CreateEntry("release-manifest.sig"); using (var s = se.Open()) s.Write(Encoding.ASCII.GetBytes(sig));
  }
  return zipPath;
}
var pkgDir = Path.Combine(root, "pkg");
var good = MakePackage(pkgDir, "0.2.0", 2, 1, ephPrivate);
var m = UpdatePackage.Validate(good, "0.1.0", 1, "0.2.0", ephPublic);
if (m.AppVersion != "0.2.0" || m.SchemaTarget != 2) throw new Exception("valid package rejected");
Console.WriteLine("PASS: 合法签名更新包通过校验");
void MustReject(string label, Action action) {
  try { action(); } catch (Exception e) when (e is InvalidDataException or CryptographicException or FormatException) { Console.WriteLine($"  rejected: {label} -> {e.Message}"); return; }
  throw new Exception("accepted: " + label);
}
MustReject("旧版本", () => UpdatePackage.Validate(good, "0.2.0", 1, "0.2.0", ephPublic));
MustReject("同版本", () => UpdatePackage.Validate(good, "0.2.0", 2, "0.2.0", ephPublic));
MustReject("schema 窗口外", () => UpdatePackage.Validate(good, "0.1.0", 5, "0.2.0", ephPublic));
MustReject("升级器版本过低", () => UpdatePackage.Validate(good, "0.1.0", 1, "0.1.0", ephPublic));
MustReject("错误公钥", () => UpdatePackage.Validate(good, "0.1.0", 1, "0.2.0", otherPublic));
MustReject("未来版本号", () => UpdatePackage.Validate(good, "9.9.9", 1, "0.2.0", ephPublic));
// 哈希不符：manifest 写入错误 sha256 但签名有效
var hashBad = MakePackage(Path.Combine(root, "pkg-hash"), "0.2.0", 2, 1, ephPrivate, null, new string('0', 64));
MustReject("文件哈希不符", () => UpdatePackage.Validate(hashBad, "0.1.0", 1, "0.2.0", ephPublic));
// 清单外文件
var extraDir = Path.Combine(root, "pkg-extra");
using (var zip = ZipFile.Open(MakePackage(extraDir, "0.2.0", 2, 1, ephPrivate), ZipArchiveMode.Update)) {
  var e = zip.CreateEntry("payload/evil.dll"); using var s = e.Open(); s.Write(Encoding.UTF8.GetBytes("x"));
}
MustReject("清单外文件", () => UpdatePackage.Validate(Path.Combine(extraDir, "update.zip"), "0.1.0", 1, "0.2.0", ephPublic));
// 符号链接条目
var linkDir = Path.Combine(root, "pkg-link");
var linkZip = MakePackage(linkDir, "0.2.0", 2, 1, ephPrivate);
using (var zip = ZipFile.Open(linkZip, ZipArchiveMode.Update)) {
  var e = zip.CreateEntry("payload/link.txt");
  e.ExternalAttributes = (int)(0xA1FF << 16);
  using var s = e.Open(); s.Write(Encoding.UTF8.GetBytes("target"));
}
MustReject("符号链接条目", () => UpdatePackage.Validate(linkZip, "0.1.0", 1, "0.2.0", ephPublic));
// 缺少 manifest / sig
var noManifest = Path.Combine(root, "pkg-nomanifest.zip");
using (var zip = ZipFile.Open(noManifest, ZipArchiveMode.Create)) { var e = zip.CreateEntry("payload/TimeDensityApp.exe"); using var s = e.Open(); s.Write(Encoding.UTF8.GetBytes("x")); }
MustReject("缺少 manifest", () => UpdatePackage.Validate(noManifest, "0.1.0", 1, "0.2.0", ephPublic));
var noSig = MakePackage(Path.Combine(root, "pkg-nosig"), "0.2.0", 2, 1, ephPrivate);
using (var zip = ZipFile.Open(noSig, ZipArchiveMode.Update)) { zip.GetEntry("release-manifest.sig")!.Delete(); }
MustReject("缺少签名", () => UpdatePackage.Validate(noSig, "0.1.0", 1, "0.2.0", ephPublic));
// 路径穿越条目（写入清单也会被路径规则拒绝）
var slipDir = Path.Combine(root, "pkg-slip");
using (var zip = ZipFile.Open(MakePackage(slipDir, "0.2.0", 2, 1, ephPrivate), ZipArchiveMode.Update)) {
  var e = zip.CreateEntry("payload/../data/evil.txt"); using var s = e.Open(); s.Write(Encoding.UTF8.GetBytes("x"));
}
MustReject("路径穿越条目", () => UpdatePackage.Validate(Path.Combine(slipDir, "update.zip"), "0.1.0", 1, "0.2.0", ephPublic));
Console.WriteLine("PASS: 更新包拒绝矩阵（旧版本/同版本/schema 窗口/升级器版本/异钥/哈希/清单外/符号链接/缺 manifest 或缺签名/路径穿越）");

// 事务日志
var txId = Transactions.Begin(root, "0.1.0", "0.2.0", 1, 2, "backup-x");
Transactions.Step(root, txId, "extract", "ok");
if (Transactions.FindOpen(root)?.Id != txId) throw new Exception("open transaction not found");
Transactions.Mark(root, txId, t => t.DbChanged = true);
Transactions.Finish(root, txId, TxState.Completed);
if (Transactions.FindOpen(root) is not null) throw new Exception("completed transaction still open");
if (Transactions.Load(root, txId).Steps.Count != 1 || !Transactions.Load(root, txId).DbChanged) throw new Exception("tx record");
Console.WriteLine("PASS: 事务日志开始/步骤/完成/中断识别");

// asar 读取：真实打包产物 + 最小自建 asar
var realAsarRoot = Path.GetFullPath(Path.Combine("artifacts", "electron", "win-unpacked"));
if (Directory.Exists(realAsarRoot)) {
  var asarInfo = AsarReader.ReadVersionInfo(realAsarRoot);
  if (asarInfo is null || asarInfo.AppVersion != JsonDocument.Parse(File.ReadAllText("apps/studio/app-version.json")).RootElement.GetProperty("appVersion").GetString() || asarInfo.SchemaReadMin != 1 || asarInfo.SchemaReadMax != 2 || asarInfo.SchemaWriteMin != 2)
    throw new Exception("真实 asar 版本声明读取失败：" + (asarInfo?.ToString() ?? "null"));
  Console.WriteLine($"PASS: asar 读取真实包 app-version.json（{asarInfo.AppVersion} 读 {asarInfo.SchemaReadMin}..{asarInfo.SchemaReadMax} 写 {asarInfo.SchemaWriteMin}..{asarInfo.SchemaWriteMax}）");
} else { Console.WriteLine("SKIP: 未找到 win-unpacked，跳过真实 asar 读取"); }
static void WriteMinimalAsar(string path, Dictionary<string, byte[]> files) {
  long offset = 0;
  var tree = new Dictionary<string, object>();
  foreach (var (name, content) in files) { tree[name] = new Dictionary<string, object> {["offset"] = offset.ToString(), ["size"] = content.Length}; offset += content.Length; }
  var json = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new {files = tree}));
  using var fs = File.Create(path);
  fs.Write(BitConverter.GetBytes(4u));
  fs.Write(BitConverter.GetBytes((uint)(8 + json.Length)));
  fs.Write(BitConverter.GetBytes((uint)(4 + json.Length)));
  fs.Write(BitConverter.GetBytes((uint)json.Length));
  fs.Write(json);
  foreach (var (_, content) in files) fs.Write(content);
}
var asarDir = Path.Combine(root, "fake-release", "resources");
Directory.CreateDirectory(asarDir);
WriteMinimalAsar(Path.Combine(asarDir, "app.asar"), new() {["app-version.json"] = Encoding.UTF8.GetBytes("{\"appVersion\":\"0.1.0\",\"schemaTarget\":1,\"schemaReadMin\":1,\"schemaReadMax\":1,\"schemaWriteMin\":1,\"schemaWriteMax\":1}")});
var fakeInfo = AsarReader.ReadVersionInfo(Path.Combine(root, "fake-release"));
if (fakeInfo is null || fakeInfo.AppVersion != "0.1.0" || fakeInfo.SchemaReadMax != 1) throw new Exception("最小 asar 读取失败");
if (Portable.CanReadSchema(fakeInfo, 1) != true || Portable.CanReadSchema(fakeInfo, 2) != false) throw new Exception("CanReadSchema 判断错误");
if (Portable.CanReadSchema(null, 1)) throw new Exception("null 声明应判为不兼容");
Console.WriteLine("PASS: 最小 asar 读写与 CanReadSchema 兼容判断");

// 回滚兼容列表：两个假 release + schema 2 数据库
var rollbackRoot = Path.Combine(root, "rollback-root");
Directory.CreateDirectory(Path.Combine(rollbackRoot, "app", "releases", "0.1.0", "resources"));
Directory.CreateDirectory(Path.Combine(rollbackRoot, "app", "releases", "0.2.0", "resources"));
WriteMinimalAsar(Path.Combine(rollbackRoot, "app", "releases", "0.1.0", "resources", "app.asar"), new() {["app-version.json"] = Encoding.UTF8.GetBytes("{\"appVersion\":\"0.1.0\",\"schemaTarget\":1,\"schemaReadMin\":1,\"schemaReadMax\":1,\"schemaWriteMin\":1,\"schemaWriteMax\":1}")});
WriteMinimalAsar(Path.Combine(rollbackRoot, "app", "releases", "0.2.0", "resources", "app.asar"), new() {["app-version.json"] = Encoding.UTF8.GetBytes("{\"appVersion\":\"0.2.0\",\"schemaTarget\":2,\"schemaReadMin\":1,\"schemaReadMax\":2,\"schemaWriteMin\":2,\"schemaWriteMax\":2}")});
Directory.CreateDirectory(Path.Combine(rollbackRoot, "state"));
File.WriteAllText(Path.Combine(rollbackRoot, "state", "current.json"), """{"currentVersion":"0.2.0","lastGoodVersion":"0.1.0","transactionState":"idle"}""");
Directory.CreateDirectory(Path.Combine(rollbackRoot, "data", "db"));
using (var db = new SqliteConnection($"Data Source={Path.Combine(rollbackRoot,"data","db","studio.sqlite")};Pooling=False")) {
  db.Open();
  using var cmd = db.CreateCommand(); cmd.CommandText = "PRAGMA user_version = 2"; cmd.ExecuteNonQuery();
}
File.WriteAllText(Path.Combine(rollbackRoot,"app","releases","0.1.0","TimeDensityApp.exe"),"not executed");
File.WriteAllText(Path.Combine(rollbackRoot,"app","releases","0.2.0","TimeDensityApp.exe"),"not executed");
var releases = RollbackCore.ListReleases(rollbackRoot);
var r010 = releases.First(r => r.Version == "0.1.0");
var r020 = releases.First(r => r.Version == "0.2.0");
if (r010.CanReadCurrentSchema || r010.BlockedReason is null) throw new Exception("0.1.0 不应能读 schema 2");
if (!r020.CanReadCurrentSchema || !r020.Current) throw new Exception("0.2.0 应为当前且可读");
if (!r010.LastGood) throw new Exception("0.1.0 应为 lastGood");

// 目标版本存在但不可读 schema：应返回失败结果而非异常（waitSeconds 给短值避免测试挂起）
var outcome = RollbackCore.RollbackProgram(rollbackRoot, "0.1.0", 2);
if (outcome.Ok || !outcome.Message.Contains("禁止仅回滚程序")) throw new Exception("不兼容回滚未被拒绝");
if (File.ReadAllText(Path.Combine(rollbackRoot, "state", "current.json")).Contains("0.1.0") == false) { }
var state = File.ReadAllText(Path.Combine(rollbackRoot, "state", "current.json"));
if (!state.Contains("\"currentVersion\": \"0.2.0\"") && !state.Contains("\"currentVersion\":\"0.2.0\"")) throw new Exception("拒绝回滚后指针被改动");
Console.WriteLine("PASS: 回滚兼容列表与模式 A 不兼容拒绝（指针未动）");
Console.WriteLine("MAINTENANCE CORE TESTS PASSED");

// Review regressions: archives with valid hashes must still obey restore boundaries.
static string BackupFixture(string target,string entryName,bool duplicate=false) {
  var body=Encoding.UTF8.GetBytes("crafted");
  var manifest=new BackupManifest {BackupId="crafted",Files=new(){new BackupFileEntry(entryName,body.Length,Convert.ToHexString(SHA256.HashData(body)).ToLowerInvariant())}};
  using var zip=ZipFile.Open(target,ZipArchiveMode.Create);
  using(var writer=new StreamWriter(zip.CreateEntry("manifest.json").Open()))writer.Write(JsonSerializer.Serialize(manifest));
  using(var output=zip.CreateEntry(entryName).Open())output.Write(body);
  if(duplicate)using(var output=zip.CreateEntry(entryName).Open())output.Write(body);
  return target;
}
foreach(var bad in new[]{"data/../../outside/pwn.txt","data/../sibling/pwn.txt","data/name:stream","data/a./x","app/pwn.txt"}) {
  var badZip=BackupFixture(Path.Combine(root,Guid.NewGuid()+".zip"),bad);
  bool refused=false;try{BackupStore.Restore(badZip,Path.Combine(root,"bad-restore"));}catch(InvalidDataException){refused=true;}
  if(!refused)throw new Exception("accepted malicious backup path "+bad);
}
var duplicateZip=BackupFixture(Path.Combine(root,"duplicate.zip"),"data/a.txt",true);
bool duplicateRefused=false;try{BackupStore.Verify(duplicateZip);}catch(InvalidDataException){duplicateRefused=true;}
if(!duplicateRefused)throw new Exception("duplicate backup entry accepted");
Console.WriteLine("PASS: 审查回归：合法哈希的备份路径穿越、前缀碰撞、ADS、别名路径、重复 ZIP 条目全部拒绝");
Directory.CreateDirectory(Path.Combine(dataRoot,"data","custom"));File.WriteAllText(Path.Combine(dataRoot,"data","custom","keep.txt"),"custom-data");
File.WriteAllText(Path.Combine(dataRoot,"data","root-config.txt"),"root-data");
var extra=BackupStore.Create(dataRoot,"0.1.0",1,"extra-files");
using(var zip=ZipFile.OpenRead(extra.Path)) {
  if(zip.GetEntry("data/custom/keep.txt") is null || zip.GetEntry("data/root-config.txt") is null)throw new Exception("full data backup omitted additional persistent files");
}
SqliteConnection.ClearAllPools();var movedRoot=dataRoot+" moved";Directory.Move(dataRoot,movedRoot);
var relocated=BackupStore.List(movedRoot).First(b=>b.BackupId==extra.BackupId);
if(!relocated.Path.StartsWith(movedRoot) || !File.Exists(relocated.Path))throw new Exception("backup index not portable");
BackupStore.Verify(relocated.Path);
Console.WriteLine("PASS: 审查回归：额外持久文件全量备份、整个目录移动后备份索引可用");
// Verified staging, swap and exact undo, including data directories outside the old allowlist.
var swapRoot=Path.Combine(root,"swap");BackupStore.Restore(relocated.Path,swapRoot);
File.WriteAllText(Path.Combine(swapRoot,"data","root-config.txt"),"newer-data");
var swapTx=Transactions.Begin(swapRoot,"0.1.0","0.2.0",1,1,extra.BackupId);
BackupStore.ReplaceData(relocated.Path,swapRoot,swapTx);
if(File.ReadAllText(Path.Combine(swapRoot,"data","root-config.txt"))!="root-data")throw new Exception("swap missing historical data");
BackupStore.UndoDataSwap(swapRoot,swapTx);
if(File.ReadAllText(Path.Combine(swapRoot,"data","root-config.txt"))!="newer-data")throw new Exception("undo lost original data");
Console.WriteLine("PASS: 审查回归：恢复先完整解压验证再切换，失败还原路径保留原数据");
// A missing safety backup must leave the transaction blocked, never claim rollback succeeded.
var recoveryRoot=Path.Combine(root,"recover-review");Directory.CreateDirectory(Path.Combine(recoveryRoot,"state"));
File.WriteAllText(Path.Combine(recoveryRoot,"state","current.json"),"""{"currentVersion":"0.1.0","lastGoodVersion":null,"transactionState":"idle"}""");
var recoveryTx=Transactions.Begin(recoveryRoot,"0.1.0","0.2.0",1,2,"missing-backup");Transactions.Mark(recoveryRoot,recoveryTx,t=>t.DbChanged=true);
bool blockedMissing=false;try{UpdaterCore.Recover(recoveryRoot);}catch(FileNotFoundException){blockedMissing=true;}
if(!blockedMissing || Transactions.FindOpen(recoveryRoot) is null)throw new Exception("failed recovery incorrectly unlocked transaction");
if(Portable.CanUseSchema(new ReleaseVersion("0.2.0",2,1,2,2,2),1))throw new Exception("program rollback would migrate read-only schema");
Console.WriteLine("PASS: 审查回归：安全备份缺失保持未完成事务；只读兼容但不可写时禁用程序回滚");
var noPackageRoot=Path.Combine(root,"no-package");BackupStore.Restore(relocated.Path,noPackageRoot);
var noPackage=UpdaterCore.Upgrade(noPackageRoot,null,false,1);
if(!noPackage.Ok || noPackage.BackupId is null || BackupStore.List(noPackageRoot).Count!=1)throw new Exception("upgrade with no package must first back up");
using(var engine=new SqliteConnection("Data Source=:memory:")) {
 engine.Open();using var cmd=engine.CreateCommand();cmd.CommandText="SELECT sqlite_version()";
 var sqliteVersion=Version.Parse((string)cmd.ExecuteScalar()!);if(sqliteVersion<new Version(3,50,2))throw new Exception("vulnerable native SQLite "+sqliteVersion);
 Console.WriteLine("PASS: native SQLite version "+sqliteVersion+"; no-package upgrade creates verified backup");
}
Console.WriteLine("REVIEW MAINTENANCE REGRESSIONS PASSED");

// Full restore failure after the swap must recover the ORIGINAL current data, not the historic target data.
var failRoot=Path.Combine(root,"full-restore-failure");BackupStore.Restore(relocated.Path,failRoot);
Directory.CreateDirectory(Path.Combine(failRoot,"app","releases","0.2.0","resources"));
WriteMinimalAsar(Path.Combine(failRoot,"app","releases","0.2.0","resources","app.asar"),new(){["app-version.json"]=Encoding.UTF8.GetBytes("""{"appVersion":"0.2.0","schemaTarget":1,"schemaReadMin":1,"schemaReadMax":1,"schemaWriteMin":1,"schemaWriteMax":1}""")});
File.WriteAllText(Path.Combine(failRoot,"app","releases","0.2.0","TimeDensityApp.exe"),"invalid executable, triggers self-check failure");
var historical=BackupStore.Create(failRoot,"0.1.0",1,"historical");
File.WriteAllText(Path.Combine(failRoot,"data","root-config.txt"),"latest must survive");
var failure=RollbackCore.FullRestore(failRoot,"0.2.0",historical.BackupId,1);
if(failure.Ok || failure.SafetyBackupId is null)throw new Exception("expected full restore self-check failure with a safety backup");
if(File.ReadAllText(Path.Combine(failRoot,"data","root-config.txt"))!="latest must survive")throw new Exception("failed full restore lost current user data");
if(Portable.ReadActivation(failRoot).CurrentVersion!="0.1.0")throw new Exception("failed full restore pointer not repaired");
if(!Directory.Exists(Path.Combine(failRoot,"app","releases","0.2.0")))throw new Exception("failed restore deleted pre-existing release");
Console.WriteLine("PASS: 审查回归：完整恢复自检失败时还原原始现场与指针，不删除已有目标版本");

// A migration can commit one step before the later step crashes. The pre-call dirty marker must force restoration.
var partialRoot=Path.Combine(root,"partial-migration");BackupStore.Restore(relocated.Path,partialRoot);
var migrationBackup=BackupStore.Create(partialRoot,"0.1.0",1,"pre-migration");BackupStore.SetLocked(partialRoot,migrationBackup.BackupId,true);
var partialTx=Transactions.Begin(partialRoot,"0.1.0","0.2.0",1,3,migrationBackup.BackupId);Transactions.Mark(partialRoot,partialTx,t=>t.DbChanged=true);
using(var partialDb=new SqliteConnection(new SqliteConnectionStringBuilder {DataSource=Path.Combine(partialRoot,"data","db","studio.sqlite"),Pooling=false}.ToString())) {
 partialDb.Open();using var cmd=partialDb.CreateCommand();cmd.CommandText="CREATE TABLE committed_early(v TEXT); INSERT INTO committed_early VALUES('partial'); PRAGMA user_version=2";cmd.ExecuteNonQuery();
}
var recovered=UpdaterCore.Recover(partialRoot);
if(!recovered.Ok || Portable.CurrentSchema(partialRoot)!=1 || Transactions.FindOpen(partialRoot) is not null)throw new Exception("partial migration recovery failed");
if(Portable.ReadActivation(partialRoot).CurrentVersion!="0.1.0")throw new Exception("partial migration pointer mismatch");
Console.WriteLine("PASS: 审查回归：多级迁移部分提交后失败，恢复升级前 schema/数据/指针");

var lockRoot=Path.Combine(root,"launch-locked");Directory.CreateDirectory(Path.Combine(lockRoot,"state"));File.WriteAllText(Path.Combine(lockRoot,"state","maintenance.lock"),"test");
bool launchBlocked=false;try{Portable.Launch(lockRoot,"0.1.0");}catch(IOException e){launchBlocked=e.Message.Contains("维护");}
if(!launchBlocked)throw new Exception("launcher did not respect maintenance lock");
Console.WriteLine("PASS: 启动器遵守维护锁，拒绝在维护期间启动主程序");

// Maintenance bootstrap: tiny fake payloads exercise signing and transaction logic only (never executed).
static string ToolFixture(string zipPath,string version,string privatePem,string? badName=null) {
  var files=MaintenanceTools.Names.Select(n=>new ToolFile(n,Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes("new:"+version+":"+n))).ToLowerInvariant())).ToList();
  var manifest=new ToolManifest("timedensity-studio-maintenance",version,"0.0.0",files);
  var bytes=JsonSerializer.SerializeToUtf8Bytes(manifest);
  using var zip=ZipFile.Open(zipPath,ZipArchiveMode.Create);
  using(var stream=zip.CreateEntry("maintenance-manifest.json").Open())stream.Write(bytes);
  using(var writer=new StreamWriter(zip.CreateEntry("maintenance-manifest.sig").Open()))writer.Write(Convert.ToBase64String(Signing.Sign(bytes,privatePem)));
  for(var i=0;i<files.Count;i++)using(var stream=zip.CreateEntry(i==0&&badName is not null?badName:"tools/"+files[i].Path).Open())stream.Write(Encoding.UTF8.GetBytes("new:"+version+":"+files[i].Path));
  return zipPath;
}
static string ToolRoot(string parent) {
  var toolRoot=Path.Combine(parent,"tool-root-"+Guid.NewGuid().ToString("N"));Directory.CreateDirectory(Path.Combine(toolRoot,"state"));Directory.CreateDirectory(Path.Combine(toolRoot,"data"));
  File.WriteAllText(Path.Combine(toolRoot,"state","current.json"),"""{"currentVersion":"0.1.0","lastGoodVersion":null,"transactionState":"idle"}""");
  File.WriteAllText(Path.Combine(toolRoot,"data","keep.txt"),"user data must stay");
  foreach(var name in MaintenanceTools.Names)File.WriteAllText(Path.Combine(toolRoot,name),"old:"+name);
  return toolRoot;
}
var toolPackage=ToolFixture(Path.Combine(root,"maintenance-good.zip"),"0.2.0",ephPrivate);
if(MaintenanceTools.Validate(toolPackage,ephPublic).Version!="0.2.0")throw new Exception("maintenance manifest validation");
bool foreignTools=false;try{MaintenanceTools.Validate(toolPackage,otherPublic);}catch(InvalidDataException){foreignTools=true;}if(!foreignTools)throw new Exception("foreign maintenance signing key accepted");
var toolSlip=ToolFixture(Path.Combine(root,"maintenance-slip.zip"),"0.2.0",ephPrivate,"tools/../data/keep.txt");
bool toolSlipBlocked=false;try{MaintenanceTools.Validate(toolSlip,ephPublic);}catch(InvalidDataException){toolSlipBlocked=true;}if(!toolSlipBlocked)throw new Exception("maintenance ZIP slip accepted");
var installRoot=ToolRoot(root);var installedBackup=MaintenanceTools.Apply(installRoot,toolPackage,null,ephPublic);
foreach(var name in MaintenanceTools.Names)if(File.ReadAllText(Path.Combine(installRoot,name))!="new:0.2.0:"+name)throw new Exception("maintenance installation mismatch");
if(File.ReadAllText(Path.Combine(installRoot,"data","keep.txt"))!="user data must stay")throw new Exception("maintenance installer touched user data");
if(!BackupStore.List(installRoot).Any(b=>b.BackupId==installedBackup&&b.Locked))throw new Exception("maintenance safety backup not retained");
bool noDowngrade=false;try{MaintenanceTools.Apply(installRoot,toolPackage,null,ephPublic);}catch(InvalidDataException){noDowngrade=true;}if(!noDowngrade)throw new Exception("same maintenance version accepted");
for(var fault=1;fault<=3;fault++) {
 var failTools=ToolRoot(root);var boundary=fault;bool injected=false;
 try{MaintenanceTools.Apply(failTools,toolPackage,n=>{if(n==boundary)throw new IOException("injected tool replacement failure");},ephPublic);}catch(IOException){injected=true;}
 if(!injected||MaintenanceTools.IsPending(failTools))throw new Exception("maintenance failure incorrectly committed");
 foreach(var name in MaintenanceTools.Names)if(File.ReadAllText(Path.Combine(failTools,name))!="old:"+name)throw new Exception("maintenance rollback lost old executable");
 if(File.ReadAllText(Path.Combine(failTools,"data","keep.txt"))!="user data must stay")throw new Exception("failed tools update touched user data");
}
Console.WriteLine("PASS: 维护工具更新：签名/异钥/路径拒绝、安装、版本前进、安全备份与第 1/2/3 文件替换失败还原");
// Reconstruct interrupted journals at each replacement boundary, then invoke the same recovery used by bootstrap.
for(var replaced=1;replaced<=3;replaced++) {
 var interrupted=ToolRoot(root);var id=Guid.NewGuid().ToString("N");var previous=Path.Combine(interrupted,"state","maintenance-tools",id,"previous");Directory.CreateDirectory(previous);
 var tx=new ToolTransaction{Id=id,State="Replacing",Version="0.2.0",BackupId="fixture"};
 foreach(var name in MaintenanceTools.Names){var old=File.ReadAllBytes(Path.Combine(interrupted,name));tx.Previous.Add(new ToolFile(name,Convert.ToHexString(SHA256.HashData(old)).ToLowerInvariant()));File.WriteAllBytes(Path.Combine(previous,name),old);}
 foreach(var name in MaintenanceTools.Names.Take(replaced))File.WriteAllText(Path.Combine(interrupted,name),"partial new");
 File.WriteAllText(Path.Combine(interrupted,"state","maintenance-update.json"),JsonSerializer.Serialize(tx));
 if(!MaintenanceTools.IsPending(interrupted))throw new Exception("interrupted maintenance not detected");
 MaintenanceTools.Recover(interrupted);
 foreach(var name in MaintenanceTools.Names)if(File.ReadAllText(Path.Combine(interrupted,name))!="old:"+name)throw new Exception("maintenance recovery mismatch");
 if(MaintenanceTools.IsPending(interrupted))throw new Exception("maintenance recovery remained pending");
}
Console.WriteLine("PASS: 维护工具更新中断恢复：三个替换边界均恢复原 EXE，业务数据不变");

var atomicTarget=Path.Combine(root,"atomic-target.json");var atomicTemp=Path.Combine(root,"atomic-temp.json");File.WriteAllText(atomicTarget,"old");File.WriteAllText(atomicTemp,"new");
var transientHandle=new FileStream(atomicTarget,FileMode.Open,FileAccess.Read,FileShare.Read);
var releaseHandle=Task.Run(()=>{Thread.Sleep(200);transientHandle.Dispose();});
AtomicFiles.Replace(atomicTemp,atomicTarget);releaseHandle.Wait();
if(File.ReadAllText(atomicTarget)!="new")throw new Exception("atomic rename did not recover from transient sharing lock");
File.WriteAllText(atomicTemp,"newer");
using(var permanentHandle=new FileStream(atomicTarget,FileMode.Open,FileAccess.Read,FileShare.Read)) {
 bool atomicBlocked=false;try{AtomicFiles.Replace(atomicTemp,atomicTarget);}catch(IOException){atomicBlocked=true;}
 if(!atomicBlocked || !File.Exists(atomicTemp))throw new Exception("persistent lock must abort and keep the temporary file");
}
if(File.ReadAllText(atomicTarget)!="new")throw new Exception("persistent lock changed the original target");
Console.WriteLine("PASS: Windows 原子替换：短暂共享锁释放后成功，持续占用时有限重试后保留原文件并失败");

var cleanupRoot=Path.Combine(root,"failed-release-cleanup");Directory.CreateDirectory(cleanupRoot);var busyImage=Path.Combine(cleanupRoot,"TimeDensityApp.exe");File.WriteAllText(busyImage,"fixture");
var imageHandle=new FileStream(busyImage,FileMode.Open,FileAccess.Read,FileShare.Read);var imageRelease=Task.Run(()=>{Thread.Sleep(200);imageHandle.Dispose();});
AtomicFiles.DeleteDirectory(cleanupRoot);imageRelease.Wait();if(Directory.Exists(cleanupRoot))throw new Exception("failed release cleanup remained after temporary image lock");
Console.WriteLine("PASS: 候选版本目录清理等待临时 EXE 共享锁释放后完成");
