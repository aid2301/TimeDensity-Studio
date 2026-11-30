using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
namespace TimeDensity;
public sealed record ToolFile(string Path,string Sha256);
public sealed record ToolManifest(string ProductId,string Version,string MinimumInstallerVersion,List<ToolFile> Files);
public sealed class ToolTransaction {
  public string Id {get;set;}="";public string State {get;set;}="Prepared";
  public string Version {get;set;}="";public string? PreviousVersion {get;set;}
  public string BackupId {get;set;}="";public List<ToolFile> Previous {get;set;}=new();
}
/// <summary>Offline, signed updates for the three root EXEs; installer runs from app/maintenance, never from a file being replaced.</summary>
public static class MaintenanceTools {
  public static readonly string[] Names={"Studio.exe","升级器.exe","回滚器.exe"};
  const string Product="timedensity-studio-maintenance";
  static readonly JsonSerializerOptions Json=new(){PropertyNameCaseInsensitive=true,WriteIndented=true};
  static string Journal(string root)=>Path.Combine(root,"state","maintenance-update.json");
  static string Work(string root,string id) {
    if(!System.Text.RegularExpressions.Regex.IsMatch(id,"^[a-f0-9]{32}$"))throw new InvalidDataException("维护事务 ID 非法");
    return Path.Combine(root,"state","maintenance-tools",id);
  }
  static string Hash(string file) {using var input=File.OpenRead(file);return Convert.ToHexString(SHA256.HashData(input)).ToLowerInvariant();}
  static void WriteJson(string file,object value) {Portable.CheckNoLinks(file);Directory.CreateDirectory(Path.GetDirectoryName(file)!);File.WriteAllText(file+".tmp",JsonSerializer.Serialize(value,Json),new UTF8Encoding(false));AtomicFiles.Replace(file+".tmp",file);}
  public static bool IsPending(string root) {
    var file=Journal(root);if(!File.Exists(file))return false;
    var tx=JsonSerializer.Deserialize<ToolTransaction>(File.ReadAllText(file),Json)??throw new InvalidDataException("维护事务记录为空");
    return tx.State is not "Completed" and not "Restored";
  }
  static void RequireClosed(string root) {
    if(Portable.IsAppRunning(root))throw new IOException("请先保存并关闭 Studio");
    foreach(var name in Names.Skip(1))foreach(var process in System.Diagnostics.Process.GetProcessesByName(Path.GetFileNameWithoutExtension(name))) {
      using(process) {try {if(string.Equals(process.MainModule?.FileName,Path.Combine(root,name),StringComparison.OrdinalIgnoreCase))throw new IOException("请关闭根目录的升级器和回滚器");}catch(InvalidOperationException){} }
    }
  }
  public static ToolManifest Validate(string zipPath,string? publicKey=null) {
    using var zip=ZipFile.OpenRead(zipPath);
    if(zip.Entries.Count!=5 || zip.Entries.Sum(e=>e.Length)>600L*1024*1024)throw new InvalidDataException("维护包条目数或体积非法");
    var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    foreach(var entry in zip.Entries) {
      if(!seen.Add(entry.FullName) || (entry.FullName!="maintenance-manifest.json" && entry.FullName!="maintenance-manifest.sig" && !Names.Any(n=>entry.FullName=="tools/"+n)))throw new InvalidDataException("维护包路径非法或重复");
      if(((entry.ExternalAttributes>>16)&0xF000)==0xA000)throw new InvalidDataException("维护包不能含链接");
    }
    var manifest=zip.GetEntry("maintenance-manifest.json")??throw new InvalidDataException("缺少维护清单");
    if(manifest.Length>65536)throw new InvalidDataException("维护清单过大");
    byte[] bytes;using(var stream=manifest.Open())using(var buffer=new MemoryStream()){stream.CopyTo(buffer);bytes=buffer.ToArray();}
    using var signatureReader=new StreamReader((zip.GetEntry("maintenance-manifest.sig")??throw new InvalidDataException("缺少签名")).Open());
    if(!Signing.Verify(bytes,Convert.FromBase64String(signatureReader.ReadToEnd()),publicKey??Signing.EmbeddedPublicKeyPem()))throw new InvalidDataException("维护包签名无效");
    var data=JsonSerializer.Deserialize<ToolManifest>(bytes,Json)??throw new InvalidDataException("维护清单无效");
    if(data.ProductId!=Product || !SemVer.TryParse(data.Version,out _) || !SemVer.TryParse(data.MinimumInstallerVersion,out var minimum) || minimum.CompareTo(SemVer.Parse(UpdaterCore.UpdaterVersion))>0)throw new InvalidDataException("维护包产品、版本或最低安装器版本不兼容");
    if(data.Files.Count!=3 || data.Files.Select(f=>f.Path).Distinct(StringComparer.OrdinalIgnoreCase).Count()!=3)throw new InvalidDataException("维护清单必须恰含三个 EXE");
    foreach(var file in data.Files) {
      if(!Names.Contains(file.Path) || !System.Text.RegularExpressions.Regex.IsMatch(file.Sha256,"^[0-9a-fA-F]{64}$"))throw new InvalidDataException("维护文件名或哈希非法");
      using var stream=(zip.GetEntry("tools/"+file.Path)??throw new InvalidDataException("缺少维护 EXE")).Open();
      if(!string.Equals(Convert.ToHexString(SHA256.HashData(stream)),file.Sha256,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("维护 EXE 哈希不符");
    }
    return data;
  }
  public static string Apply(string root,string package,Action<int>? afterReplace=null,string? testPublicKey=null) {
    root=Path.GetFullPath(root);Portable.CheckNoLinks(root);Portable.CheckNoLinks(Path.Combine(root,"state"));
    if(!MaintenanceGate.TryAcquire())throw new IOException("另一个维护程序正在运行");
    ToolTransaction? tx=null;bool recorded=false;
    try {
      if(IsPending(root)||Transactions.FindOpen(root) is not null)throw new IOException("存在未完成事务，请先恢复");
      MaintenanceGate.WriteLockFile(root);RequireClosed(root);
      var activation=Portable.ReadActivation(root);var manifest=Validate(package,testPublicKey);
      var versionFile=Path.Combine(root,"state","maintenance-version.json");
      Portable.CheckNoLinks(versionFile);
      var previousVersion=File.Exists(versionFile)?JsonDocument.Parse(File.ReadAllText(versionFile)).RootElement.GetProperty("version").GetString():null;
      if(previousVersion is not null && SemVer.Parse(manifest.Version).CompareTo(SemVer.Parse(previousVersion))<=0)throw new InvalidDataException("维护版本必须前进；需要恢复时使用 recover");
      var backup=BackupStore.Create(root,activation.CurrentVersion,Portable.CurrentSchema(root),"pre-maintenance-tools");BackupStore.SetLocked(root,backup.BackupId,true);
      tx=new ToolTransaction{Id=Guid.NewGuid().ToString("N"),Version=manifest.Version,PreviousVersion=previousVersion,BackupId=backup.BackupId};
      var work=Work(root,tx.Id);Portable.CheckNoLinks(work);Directory.CreateDirectory(Path.Combine(work,"previous"));Directory.CreateDirectory(Path.Combine(work,"staged"));
      using(var zip=ZipFile.OpenRead(package))foreach(var name in Names) {
        var original=Path.Combine(root,name);Portable.CheckNoLinks(original);
        if(!File.Exists(original))throw new FileNotFoundException("缺少原维护程序",original);
        File.Copy(original,Path.Combine(work,"previous",name));tx.Previous.Add(new ToolFile(name,Hash(original)));
        zip.GetEntry("tools/"+name)!.ExtractToFile(Path.Combine(work,"staged",name));
      }
      WriteJson(Journal(root),tx);recorded=true;tx.State="Replacing";WriteJson(Journal(root),tx);
      var index=0;foreach(var file in manifest.Files) {
        var temp=Path.Combine(root,file.Path+".new-"+tx.Id);Portable.CheckNoLinks(temp);File.Copy(Path.Combine(work,"staged",file.Path),temp);
        if(Hash(temp)!=file.Sha256.ToLowerInvariant())throw new IOException("维护暂存文件哈希发生变化");
        AtomicFiles.Replace(temp,Path.Combine(root,file.Path));afterReplace?.Invoke(++index);
      }
      foreach(var file in manifest.Files)if(Hash(Path.Combine(root,file.Path))!=file.Sha256.ToLowerInvariant())throw new IOException("维护安装后验证失败");
      WriteJson(versionFile,new{version=manifest.Version});tx.State="Completed";WriteJson(Journal(root),tx);
      return backup.BackupId;
    } catch {
      if(tx is not null && recorded)RestoreOriginal(root,tx);
      throw;
    } finally {MaintenanceGate.RemoveLockFile(root);MaintenanceGate.Release();}
  }
  static void RestoreOriginal(string root,ToolTransaction tx) {
    try {
      var previous=Path.Combine(Work(root,tx.Id),"previous");
      if(tx.Previous.Count!=3 || tx.Previous.Select(f=>f.Path).Distinct().Count()!=3 || tx.Previous.Any(f=>!Names.Contains(f.Path)))throw new InvalidDataException("维护恢复清单非法");
      foreach(var file in tx.Previous) {var source=Path.Combine(previous,file.Path);Portable.CheckNoLinks(source);if(Hash(source)!=file.Sha256)throw new InvalidDataException("原维护程序备份损坏");}
      foreach(var file in tx.Previous) {var dest=Path.Combine(root,file.Path);Portable.CheckNoLinks(dest);var temp=dest+".recover-"+tx.Id;File.Copy(Path.Combine(previous,file.Path),temp,true);AtomicFiles.Replace(temp,dest);}
      var versionFile=Path.Combine(root,"state","maintenance-version.json");
      if(tx.PreviousVersion is null){if(File.Exists(versionFile))File.Delete(versionFile);}else WriteJson(versionFile,new{version=tx.PreviousVersion});
      tx.State="Restored";WriteJson(Journal(root),tx);
    } catch {tx.State="RecoveryFailed";WriteJson(Journal(root),tx);throw;}
  }
  public static void Recover(string root) {
    root=Path.GetFullPath(root);Portable.CheckNoLinks(root);Portable.CheckNoLinks(Path.Combine(root,"state"));
    if(!MaintenanceGate.TryAcquire())throw new IOException("另一个维护程序正在运行");
    try {MaintenanceGate.WriteLockFile(root,true);RequireClosed(root);if(!IsPending(root))return;
      var tx=JsonSerializer.Deserialize<ToolTransaction>(File.ReadAllText(Journal(root)),Json)??throw new InvalidDataException("维护记录损坏");RestoreOriginal(root,tx);
    } finally{MaintenanceGate.RemoveLockFile(root);MaintenanceGate.Release();}
  }
}
