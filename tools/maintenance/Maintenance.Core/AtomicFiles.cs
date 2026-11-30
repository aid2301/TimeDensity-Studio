using System.IO;
namespace TimeDensity;
public static class AtomicFiles {
  // Windows image sections, indexers and scanners can keep transient sharing locks after process exit.
  // Persistent denial remains a failure; no forced termination, ACL change or data deletion fallback.
  static void Retry(Action action,string description) {
    for(var attempt=0;;attempt++) {
      try {action();return;}
      catch(Exception error) when((error is IOException || error is UnauthorizedAccessException) && attempt<6 && (error.HResult&0xffff) is 5 or 32 or 33) {Thread.Sleep(50*(1<<attempt));}
      catch(Exception error) {throw new IOException(description,error);}
    }
  }
  public static void Replace(string temporary,string destination) {
    Portable.CheckNoLinks(temporary);Portable.CheckNoLinks(destination);
    Retry(()=>File.Move(temporary,destination,true),"原子替换失败，保留临时文件与现有目标："+destination);
  }
  public static void DeleteDirectory(string directory) {
    var full=Path.GetFullPath(directory);Portable.CheckNoLinks(full);
    if(Path.TrimEndingDirectorySeparator(full)==Path.TrimEndingDirectorySeparator(Path.GetPathRoot(full)!))throw new IOException("禁止清理磁盘根目录");
    Retry(()=>{if(Directory.Exists(full))Directory.Delete(full,true);},"失败候选版本清理仍被占用，事务保持未完成："+full);
  }
}
