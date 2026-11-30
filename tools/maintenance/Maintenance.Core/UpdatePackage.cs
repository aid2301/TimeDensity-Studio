using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
namespace TimeDensity;
public sealed record UpdateFile(string Path, string Sha256);
public sealed record UpdateManifest {
  public string ProductId {get; init;} = "";
  public string AppVersion {get; init;} = "";
  public int SchemaTarget {get; init;}
  public int SchemaSourceMin {get; init;}
  public int SchemaReadMin {get; init;}
  public int SchemaReadMax {get; init;}
  public int SchemaWriteMin {get; init;}
  public int SchemaWriteMax {get; init;}
  public string UpdaterMinVersion {get; init;} = "";
  public string Platform {get; init;} = "";
  public List<UpdateFile> Files {get; init;} = new();
}
public sealed record PackageCandidate(string Path, bool Valid, string Summary, string? Error);
/// <summary>更新包契约（开发执行方案 §8）：签名 manifest + 逐文件 SHA-256 + payload 白名单 + ZIP 防护。</summary>
public static class UpdatePackage {
  public const string ProductId = "timedensity-studio";
  public const string Platform = "win-x64";
  const long MaxTotalUncompressed = 6L * 1024 * 1024 * 1024;
  const int MaxEntries = 20000;
  static readonly JsonSerializerOptions JsonOptions = new() {PropertyNameCaseInsensitive = true, ReadCommentHandling = JsonCommentHandling.Skip};
  public static List<PackageCandidate> ListPackages(string root, string? publicKeyPem = null) {
    var updates = Path.Combine(root, "updates");
    if (!Directory.Exists(updates)) return new List<PackageCandidate>();
    var result = new List<PackageCandidate>();
    foreach (var file in Directory.EnumerateFiles(updates, "*.zip").OrderBy(p => p)) {
      try {
        var manifest = ReadAndValidateStructure(file, publicKeyPem);
        result.Add(new PackageCandidate(file, true, $"{manifest.AppVersion}（schema {manifest.SchemaSourceMin}→{manifest.SchemaTarget}）", null));
      } catch (Exception e) { result.Add(new PackageCandidate(file, false, "无效更新包", e.Message)); }
    }
    return result;
  }
  static UpdateManifest ReadAndValidateStructure(string zipPath, string? publicKeyPem = null) {
    var key = publicKeyPem ?? Signing.EmbeddedPublicKeyPem();
    using var zip = ZipFile.OpenRead(zipPath);
    var manifestEntry = zip.GetEntry("release-manifest.json") ?? throw new InvalidDataException("缺少 release-manifest.json");
    var signatureEntry = zip.GetEntry("release-manifest.sig") ?? throw new InvalidDataException("缺少 release-manifest.sig");
    byte[] manifestBytes;
    using (var stream = manifestEntry.Open()) using (var buffer = new MemoryStream()) { stream.CopyTo(buffer); manifestBytes = buffer.ToArray(); }
    byte[] signature;
    using (var stream = signatureEntry.Open()) using (var buffer = new MemoryStream()) { stream.CopyTo(buffer); signature = buffer.ToArray(); }
    var expected = Convert.FromBase64String(Encoding.ASCII.GetString(signature).Trim());
    if (!Signing.Verify(manifestBytes, expected, key)) throw new InvalidDataException("更新包签名无效（非受信任私钥签发）");
    var manifest = JsonSerializer.Deserialize<UpdateManifest>(Encoding.UTF8.GetString(manifestBytes), JsonOptions) ?? throw new InvalidDataException("manifest 为空");
    if (manifest.ProductId != ProductId) throw new InvalidDataException("产品 ID 不匹配：" + manifest.ProductId);
    if (manifest.Platform != Platform) throw new InvalidDataException("平台不匹配：" + manifest.Platform);
    if (!SemVer.TryParse(manifest.AppVersion, out _)) throw new InvalidDataException("appVersion 不是有效语义版本：" + manifest.AppVersion);
    return manifest;
  }
  /// <summary>完整校验：签名、产品/平台、版本前进、schema 窗口、最低升级器版本、文件清单、ZIP 结构与逐文件哈希。publicKeyPem 为 null 时用内置生产公钥。</summary>
  public static UpdateManifest Validate(string zipPath, string currentVersion, int currentSchema, string updaterVersion, string? publicKeyPem = null) {
    var key = publicKeyPem ?? Signing.EmbeddedPublicKeyPem();
    using var zip = ZipFile.OpenRead(zipPath);
    var manifestEntry = zip.GetEntry("release-manifest.json") ?? throw new InvalidDataException("缺少 release-manifest.json");
    var signatureEntry = zip.GetEntry("release-manifest.sig") ?? throw new InvalidDataException("缺少 release-manifest.sig");
    byte[] manifestBytes;
    using (var stream = manifestEntry.Open()) using (var buffer = new MemoryStream()) { stream.CopyTo(buffer); manifestBytes = buffer.ToArray(); }
    byte[] signature;
    using (var stream = signatureEntry.Open()) using (var buffer = new MemoryStream()) { stream.CopyTo(buffer); signature = buffer.ToArray(); }
    var expected = Convert.FromBase64String(Encoding.ASCII.GetString(signature).Trim());
    if (!Signing.Verify(manifestBytes, expected, key)) throw new InvalidDataException("更新包签名无效（非受信任私钥签发）");
    var manifest = JsonSerializer.Deserialize<UpdateManifest>(Encoding.UTF8.GetString(manifestBytes), JsonOptions) ?? throw new InvalidDataException("manifest 为空");
    if (manifest.ProductId != ProductId) throw new InvalidDataException("产品 ID 不匹配：" + manifest.ProductId);
    if (manifest.Platform != Platform) throw new InvalidDataException("平台不匹配：" + manifest.Platform);
    if (!SemVer.TryParse(manifest.AppVersion, out var target)) throw new InvalidDataException("appVersion 不是有效语义版本：" + manifest.AppVersion);
    if (!SemVer.TryParse(currentVersion, out var current)) throw new InvalidDataException("当前版本号无效：" + currentVersion);
    if (target.CompareTo(current) <= 0) throw new InvalidDataException($"更新包版本 {target} 不高于当前版本 {current}");
    if (currentSchema < manifest.SchemaSourceMin || currentSchema > manifest.SchemaTarget)
      throw new InvalidDataException($"当前 schema {currentSchema} 不在更新包支持范围 {manifest.SchemaSourceMin}..{manifest.SchemaTarget}");
    if (!SemVer.TryParse(manifest.UpdaterMinVersion, out var minUpdater)) throw new InvalidDataException("updaterMinVersion 无效");
    if (!SemVer.TryParse(updaterVersion, out var updater)) throw new InvalidDataException("升级器版本无效");
    if (updater.CompareTo(minUpdater) < 0) throw new InvalidDataException($"升级器版本 {updater} 低于更新包要求 {minUpdater}");
    if(manifest.SchemaReadMin>manifest.SchemaTarget || manifest.SchemaReadMax<manifest.SchemaTarget || manifest.SchemaWriteMin>manifest.SchemaTarget || manifest.SchemaWriteMax<manifest.SchemaTarget)throw new InvalidDataException("目标 schema 不在声明的读写兼容范围");
    if (manifest.Files.Count == 0) throw new InvalidDataException("manifest 文件清单为空");
    var listed = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    foreach (var file in manifest.Files) {
      var path = file.Path.Replace('\\', '/');
      if (!path.StartsWith("payload/", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("清单文件不在 payload 白名单：" + path);
      if (path.Contains("..", StringComparison.Ordinal) || path.Contains(':', StringComparison.Ordinal) || path.StartsWith("/", StringComparison.Ordinal))
        throw new InvalidDataException("清单文件路径非法：" + path);
      if (file.Sha256 is null || file.Sha256.Length != 64 || !System.Text.RegularExpressions.Regex.IsMatch(file.Sha256, "^[0-9a-fA-F]{64}$"))
        throw new InvalidDataException("清单文件 SHA-256 格式错误：" + path);
      if (!listed.TryAdd(path, file.Sha256.ToLowerInvariant())) throw new InvalidDataException("清单文件重复：" + path);
    }
    if (!listed.ContainsKey("payload/TimeDensityApp.exe")) throw new InvalidDataException("清单缺少 payload/TimeDensityApp.exe");
    long total = 0;
    foreach (var entry in zip.Entries) {
      var name = entry.FullName.Replace('\\', '/');
      if (name.EndsWith("/", StringComparison.Ordinal)) continue;
      if (name is "release-manifest.json" or "release-manifest.sig" or "CHANGELOG.md") continue;
      if (!listed.ContainsKey(name)) throw new InvalidDataException("更新包含清单外文件：" + name);
      var mode = (int)entry.ExternalAttributes >> 16;
      if ((mode & 0xF000) == 0xA000) throw new InvalidDataException("更新包含符号链接条目：" + name);
      total += entry.Length;
    }
    if (total > MaxTotalUncompressed) throw new InvalidDataException("更新包解压后体积超过上限");
    if (zip.Entries.Count > MaxEntries) throw new InvalidDataException("更新包条目数超过上限");
    foreach (var (path, hash) in listed) {
      var entry = zip.GetEntry(path) ?? throw new InvalidDataException("更新包缺少清单文件：" + path);
      using var stream = entry.Open();
      using var sha = SHA256.Create();
      var actual = Convert.ToHexString(sha.ComputeHash(stream)).ToLowerInvariant();
      if (actual != hash) throw new InvalidDataException($"文件哈希不符：{path}");
    }
    return manifest;
  }
  /// <summary>把 payload/ 解压到目标 staging 目录；逐条目做包含性检查，杜绝路径穿越。</summary>
  public static void ExtractPayload(string zipPath, string stagingDir) {
    Directory.CreateDirectory(stagingDir);
    var stagingRoot = Path.GetFullPath(stagingDir);
    using var zip = ZipFile.OpenRead(zipPath);
    foreach (var entry in zip.Entries) {
      var name = entry.FullName.Replace('\\', '/');
      if (!name.StartsWith("payload/", StringComparison.OrdinalIgnoreCase) || name.EndsWith("/", StringComparison.Ordinal)) continue;
      var dest = Path.GetFullPath(Path.Combine(stagingRoot, name["payload/".Length..]));
      if (!dest.StartsWith(stagingRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) && dest != stagingRoot)
        throw new InvalidDataException("拒绝解压路径越界条目：" + name);
      Directory.CreateDirectory(Path.GetDirectoryName(dest)!);
      entry.ExtractToFile(dest, true);
    }
    if (!File.Exists(Path.Combine(stagingRoot, "TimeDensityApp.exe"))) throw new InvalidDataException("payload 中缺少 TimeDensityApp.exe");
  }
}
