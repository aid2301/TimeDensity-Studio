using System.IO;
using System.Diagnostics;
using System.Text.Json;
using System.Windows;
using TimeDensity;
class Program {
 [STAThread] static int Main(string[] args) {
   var root = Portable.Root;
   // CLI：启动指定版本（先做 schema 兼容校验），供测试与诊断使用
   var launchIndex = Array.IndexOf(args, "--launch");
   if (launchIndexOk(launchIndex, args)) {
     var version = args[launchIndex + 1];
     try {
       var info = AsarReader.ReadVersionInfo(Path.Combine(root, "app", "releases", version));
       var schema = Portable.CurrentSchema(root);
       if (info is null) { Console.Error.WriteLine("找不到版本 " + version + " 的兼容声明"); return 2; }
       if (!Portable.CanUseSchema(info, schema)) { Console.Error.WriteLine($"版本 {version} 只能读 schema {info.SchemaReadMin}..{info.SchemaReadMax}，当前数据库为 {schema}，拒绝启动"); return 3; }
       Portable.Launch(root, version);
       return 0;
     } catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
   }
   try { var state=Portable.ReadActivation(root); Portable.Launch(root,state.CurrentVersion); return 0; }
   catch(Exception e) {
     var app=new Application();
     var window=Portable.MaintenanceWindow("时间密度 Studio 启动失败");
     var panel=(System.Windows.Controls.StackPanel)window.Content;
     panel.Children.Clear();
     panel.Children.Add(new System.Windows.Controls.TextBlock {Text=e.Message,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,0,0,16)});
     // 上一个可用版本：仅在其声明的读范围覆盖当前数据库 schema 时开放，避免未校验兼容性就启动旧程序
     var lastGood = ReadLastGood(root);
     var schema = Portable.CurrentSchema(root);
     var lastGoodInfo = lastGood is null ? null : AsarReader.ReadVersionInfo(Path.Combine(root, "app", "releases", lastGood));
     var canLastGood = lastGood is not null && Portable.CanUseSchema(lastGoodInfo, schema);
     if (lastGood is null) {
       panel.Children.Add(new System.Windows.Controls.TextBlock {Text="没有可用的上一个良好版本记录。",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,0,0,12)});
     } else if (!canLastGood) {
       panel.Children.Add(new System.Windows.Controls.TextBlock {Text=$"上个版本 {lastGood} 不能读取当前数据库 schema {schema}" + (lastGoodInfo is null ? "（缺少兼容声明）" : $"（只支持 {lastGoodInfo.SchemaReadMin}..{lastGoodInfo.SchemaReadMax}）") + "，已禁用直接启动；请使用回滚器的完整恢复。",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,0,0,12)});
     }
     var rollback=new System.Windows.Controls.Button {Content="打开回滚器",Margin=new Thickness(0,0,0,12),Padding=new Thickness(12)};
     rollback.Click+=(_,_)=>{try { var exe=Path.Combine(Portable.Root,"回滚器.exe");Portable.CheckNoLinks(exe);Process.Start(new ProcessStartInfo(exe){UseShellExecute=false}); }catch(Exception failure){MessageBox.Show(failure.Message);} };
     panel.Children.Add(rollback);
     if (canLastGood) {
       var lastGoodButton=new System.Windows.Controls.Button {Content="启动上一个可用版本 "+lastGood,Padding=new Thickness(12),Margin=new Thickness(0,0,0,12)};
       lastGoodButton.Click+=(_,_)=>{try { Portable.Launch(Portable.Root,lastGood!); }catch(Exception failure){MessageBox.Show(failure.Message);} };
       panel.Children.Add(lastGoodButton);
     }
     app.Run(window);return 1;
   }
 }
 static bool launchIndexOk(int index, string[] args) => index >= 0 && index + 1 < args.Length;
 static string? ReadLastGood(string root) {
   try {
     var file = Path.Combine(root, "state", "current.json");
     if (!File.Exists(file)) return null;
     using var doc = JsonDocument.Parse(File.ReadAllText(file));
     var value = doc.RootElement.GetProperty("lastGoodVersion").GetString();
     return string.IsNullOrEmpty(value) ? null : value;
   } catch { return null; }
 }
}
