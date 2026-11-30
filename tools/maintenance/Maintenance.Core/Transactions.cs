using System.IO;
using System.Text;
using System.Text.Json;
namespace TimeDensity;
public enum TxState { InProgress, Completed, RolledBack }
public sealed class TxStep { public string Name {get; set;} = ""; public string State {get; set;} = ""; public string At {get; set;} = ""; public string? Detail {get; set;} }
public sealed class TxRecord {
  public string Id {get; set;} = "";
  public string State {get; set;} = TxState.InProgress.ToString();
  public string StartedAt {get; set;} = "";
  public string FromVersion {get; set;} = "";
  public string ToVersion {get;set;} = "";
  public int FromSchema {get; set;}
  public int ToSchema {get; set;}
  public string BackupId {get; set;} = "";
  public string Kind {get;set;} = "upgrade";
  public bool CreatedRelease {get;set;}
  public bool DbChanged {get; set;}
  public bool PointerSwitched {get; set;}
  public string? Error {get; set;}
  public List<TxStep> Steps {get; set;} = new();
}
/// <summary>升级事务日志：文件动作不具备 ACID，用 state/transactions/ 记录步骤，重启后可识别中断并恢复。</summary>
public static class Transactions {
  static readonly JsonSerializerOptions Options = new() {WriteIndented = true, PropertyNameCaseInsensitive = true};
  static string Dir(string root) => Path.Combine(root, "state", "transactions");
  static string Path_(string root, string id) => Path.Combine(Dir(root), id + ".json");
  public static string Begin(string root, string fromVersion, string toVersion, int fromSchema, int toSchema, string backupId) {
    Directory.CreateDirectory(Dir(root));
    var record = new TxRecord {
      Id = "tx-" + DateTime.UtcNow.ToString("yyyyMMdd-HHmmss") + "-" + Guid.NewGuid().ToString("N")[..8],
      StartedAt = DateTime.UtcNow.ToString("O"), FromVersion = fromVersion, ToVersion = toVersion,
      FromSchema = fromSchema, ToSchema = toSchema, BackupId = backupId,
    };
    Save(root, record);
    return record.Id;
  }
  public static TxRecord? FindOpen(string root) {
    if (!Directory.Exists(Dir(root))) return null;
    foreach (var file in Directory.EnumerateFiles(Dir(root), "tx-*.json").OrderBy(p => p)) {
      try {
        var record = JsonSerializer.Deserialize<TxRecord>(File.ReadAllText(file), Options);
        if (record is not null && record.State == TxState.InProgress.ToString()) return record;
      } catch(Exception e) {throw new InvalidDataException("事务记录无法读取，禁止继续维护："+file,e); }
    }
    return null;
  }
  public static TxRecord Load(string root, string id) =>
    JsonSerializer.Deserialize<TxRecord>(File.ReadAllText(Path_(root, id)), Options) ?? throw new InvalidDataException("事务记录损坏：" + id);
  public static void Step(string root, string id, string name, string state, string? detail = null) {
    var record = Load(root, id);
    record.Steps.Add(new TxStep {Name = name, State = state, At = DateTime.UtcNow.ToString("O"), Detail = detail});
    Save(root, record);
  }
  public static void Mark(string root, string id, Action<TxRecord> mutate) {
    var record = Load(root, id);
    mutate(record);
    Save(root, record);
  }
  public static void Finish(string root, string id, TxState state, string? error = null) {
    var record = Load(root, id);
    record.State = state.ToString();
    if (error is not null) record.Error = error;
    Save(root, record);
  }
  static void Save(string root, TxRecord record) {
    Directory.CreateDirectory(Dir(root));
    var temp = Path_(root, record.Id) + ".tmp";
    File.WriteAllText(temp, JsonSerializer.Serialize(record, Options), new UTF8Encoding(false));
    AtomicFiles.Replace(temp,Path_(root,record.Id));
  }
}
