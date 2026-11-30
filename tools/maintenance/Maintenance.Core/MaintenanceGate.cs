using System.IO;
namespace TimeDensity;
/// <summary>维护锁：命名互斥体保证升级器/回滚器互斥运行；state/maintenance.lock 记录占用信息便于诊断。</summary>
public static class MaintenanceGate {
  static readonly Mutex Gate = new(false, @"Global\TimeDensity-Maintenance");
  public static bool TryAcquire() {try {return Gate.WaitOne(0);}catch(AbandonedMutexException){return true;}}
  public static void Release() => Gate.ReleaseMutex();
  public static void WriteLockFile(string root,bool recoveringTools=false) {
    if(!recoveringTools && MaintenanceTools.IsPending(root))throw new IOException("维护工具更新未完成，请使用 InstallMaintenance recover 恢复");
    var file = Path.Combine(root, "state", "maintenance.lock");
    Directory.CreateDirectory(Path.GetDirectoryName(file)!);
    File.WriteAllText(file, System.Text.Json.JsonSerializer.Serialize(new {pid = Environment.ProcessId, startedAt = DateTime.UtcNow.ToString("O")}));
  }
  public static void RemoveLockFile(string root) {
    var file = Path.Combine(root, "state", "maintenance.lock");
    try { if (File.Exists(file)) File.Delete(file); } catch { }
  }
}
