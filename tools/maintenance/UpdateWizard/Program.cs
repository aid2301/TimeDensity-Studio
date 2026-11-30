using System.IO;
using System.Reflection;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Diagnostics;
using Microsoft.Win32;
using TimeDensity;

class Program {
  [STAThread] static int Main(string[] args) {
    if (args.Length == 2 && args[0] == "--preview") {
      var preview = new Wizard();
      var content=(UIElement)preview.Content;preview.Content=null;
      var surface=new Border {Background=System.Windows.Media.Brushes.White,Child=content};
      surface.Measure(new Size(700,660)); surface.Arrange(new Rect(0,0,700,660)); surface.UpdateLayout();
      var bitmap = new System.Windows.Media.Imaging.RenderTargetBitmap(700,660,96,96,System.Windows.Media.PixelFormats.Pbgra32);
      bitmap.Render(surface);
      var encoder = new System.Windows.Media.Imaging.PngBitmapEncoder();encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(bitmap));
      using var output=File.Create(args[1]);encoder.Save(output);return 0;
    }
    // Headless verification uses the exact same workflow as the wizard, without opening a window.
    if (args.Length > 0) {
      try {
        using var bundle = new Bundle();
        if (args.Length == 1 && args[0] == "--verify") bundle.Verify();
        else if (args.Length == 3 && args[0] == "--apply" && args[2] == "--confirm") bundle.Apply(args[1], _ => {});
        else throw new ArgumentException("用法：--verify | --apply <旧软件目录> --confirm");
        File.WriteAllText(Environment.GetEnvironmentVariable("TIMEDENSITY_WIZARD_RESULT") ?? Path.Combine(bundle.Temp, "result.json"), "{\"ok\":true}");
        return 0;
      } catch (Exception e) {
        var result = Environment.GetEnvironmentVariable("TIMEDENSITY_WIZARD_RESULT");
        if (result is not null) File.WriteAllText(result, JsonSerializer.Serialize(new {ok=false,error=e.Message}));
        return 1;
      }
    }
    new Application().Run(new Wizard()); return 0;
  }
}

sealed class Bundle : IDisposable {
  public string Temp {get;} = Path.Combine(Path.GetTempPath(), "TimeDensityUpdate", Guid.NewGuid().ToString("N"));
  string Tools => Path.Combine(Temp, "maintenance.zip");
  string App => Path.Combine(Temp, "application.zip");
  public Bundle() {
    Directory.CreateDirectory(Temp);
    try {
      foreach (var name in new[] {"maintenance.zip", "application.zip"}) {
        using var source = Assembly.GetExecutingAssembly().GetManifestResourceStream(name) ?? throw new IOException("更新程序未包含完整更新包，请重新获取正式更新 EXE。");
        using var dest = File.Create(Path.Combine(Temp, name)); source.CopyTo(dest);
      }
    } catch {Dispose(); throw;}
  }
  public void Verify() {
    var tools = MaintenanceTools.Validate(Tools);
    var app = UpdatePackage.Validate(App, "0.0.0", 2, UpdaterCore.UpdaterVersion);
    if (tools.Version != app.AppVersion) throw new IOException("维护工具与应用更新版本不一致");
  }
  public static string CheckRoot(string root) {
    root = Path.GetFullPath(root); Portable.CheckNoLinks(root);
    if (!File.Exists(Path.Combine(root,"Studio.exe")) || !File.Exists(Path.Combine(root,"state","current.json")))
      throw new IOException("请选择包含 Studio.exe 和 state 文件夹的旧软件目录。");
    if (Portable.IsAppRunning(root)) throw new IOException("请先在 Studio 中保存文章并正常退出，然后重试。");
    return root;
  }
  public void Apply(string root, Action<string> log) {
    root = CheckRoot(root);
    if (MaintenanceTools.IsPending(root)) throw new IOException("上次维护更新中断，请点击“恢复上次更新”后重试。");
    if (Transactions.FindOpen(root) is not null) throw new IOException("上次应用更新中断，请点击“恢复上次更新”后重试。");
    log("正在验证内置更新包签名与文件……");
    var tools = MaintenanceTools.Validate(Tools);
    var current = UpdaterCore.CurrentAppVersion(root);
    var schema = UpdaterCore.CurrentSchema(root);
    var app = UpdatePackage.Validate(App, "0.0.0", schema, UpdaterCore.UpdaterVersion);
    if (app.AppVersion != tools.Version) throw new IOException("内置更新包版本不一致");
    var compare = SemVer.Parse(app.AppVersion).CompareTo(SemVer.Parse(current));
    if (compare < 0) throw new IOException("当前软件比此更新程序更新，无需安装旧版本。");
    var toolState = Path.Combine(root,"state","maintenance-version.json");
    var installed = File.Exists(toolState) ? JsonDocument.Parse(File.ReadAllText(toolState)).RootElement.GetProperty("version").GetString() : null;
    if (installed is null || SemVer.Parse(installed).CompareTo(SemVer.Parse(tools.Version)) < 0) {
      log("正在备份数据并更新维护工具……");
      log("维护工具更新完成，安全备份：" + MaintenanceTools.Apply(root, Tools));
    } else log("维护工具已是当前或更新版本。");
    if (compare == 0) {log("应用已是当前版本，无需重复安装。"); return;}
    var outcome = UpdaterCore.Upgrade(root, App, false, 0, log);
    if (!outcome.Ok) throw new IOException(outcome.Message);
    log("更新成功。备份目录：" + Path.Combine(root,"backups"));
  }
  public void Dispose() {try {Directory.Delete(Temp,true);} catch { /* Only our unique temporary bundle directory. */ }}
}

sealed class Wizard : Window {
  readonly TextBox folder = new() {Margin=new Thickness(0,8,0,8)};
  readonly TextBlock heading = new() {Text="欢迎使用时间密度 Studio 更新向导",FontSize=22,TextWrapping=TextWrapping.Wrap};
  readonly TextBox log = new() {IsReadOnly=true,TextWrapping=TextWrapping.Wrap,VerticalScrollBarVisibility=ScrollBarVisibility.Auto,Height=190,Margin=new Thickness(0,14,0,14)};
  readonly Button next = new() {Content="下一步",Padding=new Thickness(20,8,20,8)};
  readonly Button browse = new() {Content="浏览文件夹…",Padding=new Thickness(12,6,12,6)};
  readonly Button recover = new() {Content="恢复上次更新",Padding=new Thickness(12,6,12,6),Margin=new Thickness(0,0,12,0)};
  readonly Button back = new() {Content="上一步",Padding=new Thickness(12,6,12,6),Margin=new Thickness(0,0,12,0),IsEnabled=false};
  readonly CheckBox launch = new() {Content="完成后启动时间密度 Studio",IsChecked=true,Visibility=Visibility.Collapsed};
  bool busy, confirmed, complete;
  string root = "";
  public Wizard() {
    Title="时间密度 Studio 更新向导"; Width=700;Height=660;ResizeMode=ResizeMode.NoResize;WindowStartupLocation=WindowStartupLocation.CenterScreen;
    var panel=new StackPanel {Margin=new Thickness(28)};
    panel.Children.Add(heading);
    panel.Children.Add(new TextBlock {Text="选择原软件目录后，向导将自动备份并更新。文章和设置保留在原目录。\n请先保存文章并正常退出 Studio、升级器和回滚器。",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,14,0,10)});
    panel.Children.Add(new TextBlock {Text="原软件目录"});panel.Children.Add(folder);panel.Children.Add(browse);panel.Children.Add(log);panel.Children.Add(launch);
    var buttons=new StackPanel {Orientation=Orientation.Horizontal,HorizontalAlignment=HorizontalAlignment.Right};
    buttons.Children.Add(recover);buttons.Children.Add(back);buttons.Children.Add(next);panel.Children.Add(buttons);Content=panel;
    for(var dir=new DirectoryInfo(AppContext.BaseDirectory);dir is not null;dir=dir.Parent)
      if(File.Exists(Path.Combine(dir.FullName,"Studio.exe")) && File.Exists(Path.Combine(dir.FullName,"state","current.json"))) {folder.Text=dir.FullName;break;}
    browse.Click+=(_,_)=> {var picker=new OpenFolderDialog {Title="选择原来的时间密度 Studio 文件夹"};if(picker.ShowDialog(this)==true)folder.Text=picker.FolderName;};
    back.Click+=(_,_)=> {confirmed=false;folder.IsEnabled=browse.IsEnabled=true;back.IsEnabled=false;next.Content="下一步";heading.Text="选择原软件目录";};
    next.Click+=async (_,_)=> {
      if(complete) {
        try {if(launch.IsChecked==true)Process.Start(new ProcessStartInfo(Path.Combine(root,"Studio.exe")){UseShellExecute=true,WorkingDirectory=root});Close();}
        catch(Exception e){Append("启动失败："+e.Message);} return;
      }
      if(!confirmed) {
        try {root=Bundle.CheckRoot(folder.Text);Append("当前版本："+UpdaterCore.CurrentAppVersion(root)+"\n更新目标："+UpdaterCore.UpdaterVersion+"\n备份位置："+Path.Combine(root,"backups")+"\n点击“开始更新”继续。");confirmed=true;folder.IsEnabled=browse.IsEnabled=false;back.IsEnabled=true;next.Content="开始更新";heading.Text="准备更新";}
        catch(Exception e){Append(e.Message);} return;
      }
      await Run(async ()=> {using var bundle=await Task.Run(()=>new Bundle());await Task.Run(()=>bundle.Apply(root,Append));complete=true;heading.Text="更新已完成";next.Content="完成";launch.Visibility=Visibility.Visible;});
    };
    recover.Click+=async (_,_)=>await Run(()=>Task.Run(()=> {
      root=Bundle.CheckRoot(folder.Text);
      if(MaintenanceTools.IsPending(root)) {MaintenanceTools.Recover(root);Append("维护工具已恢复。");}
      var outcome=UpdaterCore.Recover(root,Append);if(!outcome.Ok)throw new IOException(outcome.Message);Append(outcome.Message);
    }));
    Closing+=(_,e)=> {if(busy){e.Cancel=true;Append("正在备份或更新，请等待操作完成。");}};
  }
  void Append(string message)=>Dispatcher.Invoke(()=>{log.AppendText(message+Environment.NewLine);log.ScrollToEnd();});
  async Task Run(Func<Task> action) {
    busy=true;next.IsEnabled=back.IsEnabled=browse.IsEnabled=recover.IsEnabled=folder.IsEnabled=false;
    try {await action();} catch(Exception e){Append("操作未完成："+e.Message+"\n已完成的维护工具更新可能保留；文章应用按日志中的恢复结果为准，可重试或恢复上次更新。");}
    finally {busy=false;next.IsEnabled=true;recover.IsEnabled=!complete;back.IsEnabled=confirmed&&!complete;if(!confirmed)folder.IsEnabled=browse.IsEnabled=true;}
  }
}
