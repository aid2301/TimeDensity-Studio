using System.IO;
using System.Diagnostics;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
namespace TimeDensity;
public record Activation(string CurrentVersion, string? LastGoodVersion, string TransactionState);
/// <summary>release 内 app-version.json 的兼容声明（读范围决定旧程序能否读当前数据库）。</summary>
public record ReleaseVersion(string AppVersion, int SchemaTarget, int SchemaReadMin, int SchemaReadMax, int SchemaWriteMin, int SchemaWriteMax);
public static partial class Portable {
    [GeneratedRegex(@"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")]
    private static partial Regex VersionPattern();
    public static string Root => Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory);
    public static void CheckNoLinks(string target) {
        for (var item = new DirectoryInfo(target); item is not null; item = item.Parent) {
            if ((Directory.Exists(item.FullName) || File.Exists(item.FullName)) && (File.GetAttributes(item.FullName) & FileAttributes.ReparsePoint) != 0) throw new IOException("不允许路径包含目录联接或符号链接：" + item.FullName);
        }
    }
    public static string Executable(string root, string version) {
        if (!VersionPattern().IsMatch(version)) throw new InvalidDataException("无效的激活版本号");
        var target = Path.GetFullPath(Path.Combine(root,"app","releases",version,"TimeDensityApp.exe"));
        CheckNoLinks(target);
        if (!File.Exists(target)) throw new FileNotFoundException("找不到激活版本程序",target);
        return target;
    }
    public static Activation ReadActivation(string root) {
        var file = Path.Combine(root,"state","current.json"); CheckNoLinks(file);
        var state = JsonSerializer.Deserialize<Activation>(File.ReadAllText(file), new JsonSerializerOptions {PropertyNameCaseInsensitive=true}) ?? throw new InvalidDataException("版本配置为空");
        if (state.TransactionState != "idle") throw new InvalidDataException("维护事务未完成，请勿直接启动");
        return state;
    }
  public static void Launch(string root,string version) {
    if(MaintenanceTools.IsPending(root) || File.Exists(Path.Combine(root,"state","maintenance.lock")) || Transactions.FindOpen(root) is not null)throw new IOException("维护进行中或存在未完成事务，请先恢复后启动");
    var exe = Executable(root,version);
    Process.Start(new ProcessStartInfo(exe) {UseShellExecute=false, WorkingDirectory=Path.GetDirectoryName(exe)!});
  }
  public static bool IsAppRunning(string root) {
    var prefix=Path.GetFullPath(Path.Combine(root,"app","releases"))+Path.DirectorySeparatorChar;
    foreach(var name in new[]{"TimeDensityApp","Studio"}) foreach(var process in Process.GetProcessesByName(name)) {
      using(process) {
        try {var file=process.MainModule?.FileName;if(file is not null && (file.StartsWith(prefix,StringComparison.OrdinalIgnoreCase) || file.Equals(Path.Combine(root,"Studio.exe"),StringComparison.OrdinalIgnoreCase)))return true;}
        catch(System.ComponentModel.Win32Exception) {return true;}
        catch(InvalidOperationException) { }
      }
    }
    return false;
  }
  /// <summary>读取便携根目录下数据库的 schema 版本；库不存在返回 0。</summary>
  public static int CurrentSchema(string root) {
    var file = Path.Combine(root, "data", "db", "studio.sqlite");
    if (!File.Exists(file)) return 0;
    using var db = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={file};Mode=ReadOnly;Pooling=False");
    db.Open();
    using var cmd = db.CreateCommand(); cmd.CommandText = "PRAGMA user_version";
    return Convert.ToInt32(cmd.ExecuteScalar());
  }
  /// <summary>目标版本程序能否读取指定 schema 的数据库（按版本声明的读范围判断）。</summary>
  public static bool CanReadSchema(ReleaseVersion? info, int schema) => info is not null && schema >= info.SchemaReadMin && schema <= info.SchemaReadMax;
  public static bool CanUseSchema(ReleaseVersion? info,int schema) => CanReadSchema(info,schema) && schema>=info!.SchemaWriteMin && schema<=info.SchemaWriteMax;
  /// <summary>--self-check 无窗口自检入口自 0.2.0 起提供；更早的版本回滚时跳过自检（以 GUI 启动验证代替）。</summary>
  public const string SelfCheckFloor = "0.2.0";
  public static bool SupportsSelfCheck(ReleaseVersion? info) =>
    info is not null && SemVer.TryParse(info.AppVersion, out var v) && v.CompareTo(SemVer.Parse(SelfCheckFloor)) >= 0;
    public static Window MaintenanceWindow(string title) {
        var panel = new StackPanel { Margin=new Thickness(32) };
        panel.Children.Add(new TextBlock {Text=title,FontSize=24,Margin=new Thickness(0,0,0,20)});
        panel.Children.Add(new TextBlock {Text="P0 最小运行入口 · 维护功能待 P1 实现",FontSize=15,Margin=new Thickness(0,0,0,16)});
        panel.Children.Add(new TextBlock {Text="便携根目录："+Root,TextWrapping=TextWrapping.Wrap});
        panel.Children.Add(new TextBlock {Text="本版本不会执行备份、安装或恢复。请勿用于正式业务数据。",TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,20,0,20)});
        panel.Children.Add(new Button {Content="待 P1 实现",IsEnabled=false,Padding=new Thickness(12),HorizontalAlignment=HorizontalAlignment.Left});
        return new Window {Title=title+" · P0",Width=620,Height=350,MinWidth=500,MinHeight=320,WindowStartupLocation=WindowStartupLocation.CenterScreen,Background=new SolidColorBrush(Color.FromRgb(247,246,242)),Content=panel};
    }
}
