using System.IO;
using System.Text;
using System.Text.Json;
namespace TimeDensity;
/// <summary>最小 asar 读取器：从 app/releases/&lt;version&gt;/resources/app.asar 取出单个文件（读取 app-version.json 的 schema 兼容声明）。
/// asar 布局：[4B sizePickle 负载大小=4][4B headerBuf 长度][headerBuf：4B 负载大小 + 4B JSON 长度 + JSON][文件数据]。</summary>
public static class AsarReader {
  public static byte[]? ReadFile(string releaseDir, string relativePath) {
    var asar = Path.Combine(releaseDir, "resources", "app.asar");
    if (!File.Exists(asar)) return null;
    using var stream = File.OpenRead(asar);
    using var reader = new BinaryReader(stream);
    reader.ReadUInt32();                       // size pickle 的负载大小（恒为 4）
    var headerBufLength = reader.ReadUInt32(); // headerBuf 长度
    var headerBuf = reader.ReadBytes((int)headerBufLength);
    var jsonLength = BitConverter.ToUInt32(headerBuf, 4);
    var header = JsonSerializer.Deserialize<AsarHeader>(Encoding.UTF8.GetString(headerBuf, 8, (int)jsonLength), new JsonSerializerOptions {PropertyNameCaseInsensitive = true})
      ?? throw new InvalidDataException("asar 头损坏");
    var segments = relativePath.Split('/', '\\');
    var files = header.Files;
    for (var i = 0; i < segments.Length; i++) {
      if (!files.TryGetValue(segments[i], out var node)) return null;
      if (i == segments.Length - 1) {
        if (node.Files is not null || node.Offset is null || node.Size is null) return null; // 目录节点或异常
        if (node.Unpacked == true) {
          var unpacked = Path.Combine(asar + ".unpacked", relativePath.Replace('/', '\\'));
          return File.Exists(unpacked) ? File.ReadAllBytes(unpacked) : null;
        }
        if (!long.TryParse(node.Offset, out var fileOffset)) return null;
        stream.Seek(8 + headerBufLength + fileOffset, SeekOrigin.Begin);
        return reader.ReadBytes((int)node.Size.Value);
      }
      files = node.Files ?? new Dictionary<string, AsarNode>(StringComparer.Ordinal);
    }
    return null;
  }
  public static ReleaseVersion? ReadVersionInfo(string releaseDir) {
    var bytes = ReadFile(releaseDir, "app-version.json");
    if (bytes is null) return null;
    var info = JsonSerializer.Deserialize<VersionInfoDto>(Encoding.UTF8.GetString(bytes), new JsonSerializerOptions {PropertyNameCaseInsensitive = true});
    return info is null ? null : new ReleaseVersion(info.AppVersion, info.SchemaTarget, info.SchemaReadMin, info.SchemaReadMax, info.SchemaWriteMin, info.SchemaWriteMax);
  }
  sealed class VersionInfoDto {
    public string AppVersion {get; set;} = "";
    public int SchemaTarget {get; set;}
    public int SchemaReadMin {get; set;}
    public int SchemaReadMax {get; set;}
    public int SchemaWriteMin {get; set;}
    public int SchemaWriteMax {get; set;}
  }
  sealed class AsarNode {
    public Dictionary<string, AsarNode>? Files {get; set;}
    public string? Offset {get; set;}
    public long? Size {get; set;}
    public bool? Unpacked {get; set;}
  }
  sealed class AsarHeader { public Dictionary<string, AsarNode> Files {get; set;} = new(); }
}
