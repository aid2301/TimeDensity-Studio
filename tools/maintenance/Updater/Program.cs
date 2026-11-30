using System.IO;
using System.Text;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using TimeDensity;

class Program {
  static readonly JsonSerializerOptions Json = new() {WriteIndented = true};
  [STAThread] static int Main(string[] args) {
    if (args.Length > 0) return Cli(args);
    var app = new Application();
    app.Run(new UpdaterWindow());
    return 0;
  }
  static int Cli(string[] args) {
    var root = Portable.Root;
    try {
      switch (args[0]) {
        case "backup": {
          var reason = "manual";
          var i = Array.IndexOf(args, "--reason");
          if (i >= 0 && i + 1 < args.Length) reason = args[i + 1];
          var outcome = UpdaterCore.BackupOnly(root, reason);
          Console.WriteLine(JsonSerializer.Serialize(outcome, Json));
          return outcome.Ok ? 0 : 1;
        }
        case "packages": {
          var list = UpdatePackage.ListPackages(root).Select(p => new {path = p.Path, valid = p.Valid, summary = p.Summary, error = p.Error});
          Console.WriteLine(JsonSerializer.Serialize(list, Json));
          return 0;
        }
        case "upgrade": {
          var latest = false; string? path = null; var wait = 180;
          for (var i = 1; i < args.Length; i++) {
            if (args[i] == "--latest") latest = true;
            else if (args[i] == "--wait" && i + 1 < args.Length) wait = int.Parse(args[++i]);
            else path = args[i];
          }
          var outcome = UpdaterCore.Upgrade(root, path, latest, wait);
          Console.WriteLine(JsonSerializer.Serialize(outcome, Json));
          return outcome.Ok ? 0 : 1;
        }
        case "recover": {
          var outcome = UpdaterCore.Recover(root);
          Console.WriteLine(JsonSerializer.Serialize(outcome, Json));
          return outcome.Ok ? 0 : 1;
        }
        case "status": {
          var open = Transactions.FindOpen(root);
          var status = new {
            root,
            updaterVersion = UpdaterCore.UpdaterVersion,
            currentVersion = UpdaterCore.CurrentAppVersion(root),
            currentSchema = UpdaterCore.CurrentSchema(root),
            openTransaction = open is null ? null : new {open.Id, open.FromVersion, open.ToVersion, open.State},
            backups = BackupStore.List(root).Select(b => b.BackupId),
            packages = UpdatePackage.ListPackages(root).Select(p => new {p.Path, p.Valid, p.Error}),
          };
          Console.WriteLine(JsonSerializer.Serialize(status, Json));
          return 0;
        }
        default:
          Console.Error.WriteLine("用法：升级器.exe [backup|packages|upgrade <path|--latest>|recover|status]");
          return 2;
      }
    } catch (Exception e) {
      Console.WriteLine(JsonSerializer.Serialize(new {ok = false, error = e.Message}, Json));
      return 1;
    }
  }
}

class UpdaterWindow : Window {
  readonly TextBox _log = new() {IsReadOnly = true, FontFamily = new System.Windows.Media.FontFamily("Consolas"), TextWrapping = TextWrapping.Wrap, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Height = 180};
  readonly ListBox _packages = new() {DisplayMemberPath = "Display", Height = 110};
  readonly ListBox _backups = new() {DisplayMemberPath = "Display", Height = 110};
  readonly TextBlock _status = new() {TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 12)};
  readonly Button _backupButton = new() {Content = "立即备份", Padding = new Thickness(12, 6, 12, 6)};
  readonly Button _upgradeButton = new() {Content = "备份并升级选中包", Padding = new Thickness(12, 6, 12, 6), Margin = new Thickness(8, 0, 0, 0)};
  readonly Button _recoverButton = new() {Content = "恢复中断事务", Padding = new Thickness(12, 6, 12, 6), Margin = new Thickness(8, 0, 0, 0)};
  readonly Button _refreshButton = new() {Content = "刷新", Padding = new Thickness(12, 6, 12, 6), Margin = new Thickness(8, 0, 0, 0)};
  public UpdaterWindow() {
    Title = "时间密度 Studio 升级器 · " + UpdaterCore.UpdaterVersion;
    Width = 760; Height = 720; MinWidth = 640; MinHeight = 560;
    Background = new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(247, 246, 242));
    _backupButton.Click += async (_, _) => await RunAsync("立即备份", () => UpdaterCore.BackupOnly(Portable.Root, "manual"));
    _upgradeButton.Click += async (_, _) => {
      var selected = _packages.SelectedItem as PackageCandidate;
      if (selected is null) { Append("请先在更新包列表中选择一个包。"); return; }
      await RunAsync("备份并升级 " + selected.Summary, () => UpdaterCore.Upgrade(Portable.Root, selected.Path, false));
    };
    _recoverButton.Click += async (_, _) => await RunAsync("恢复中断事务", () => UpdaterCore.Recover(Portable.Root));
    _refreshButton.Click += (_, _) => RefreshAll();
    var panel = new StackPanel {Margin = new Thickness(24)};
    panel.Children.Add(new TextBlock {Text = "时间密度 Studio 升级器", FontSize = 22, Margin = new Thickness(0, 0, 0, 4)});
    panel.Children.Add(new TextBlock {Text = "便携根目录：" + Portable.Root, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 12)});
    panel.Children.Add(_status);
    panel.Children.Add(new TextBlock {Text = "更新包（放入 updates/ 目录后刷新）", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 4)});
    panel.Children.Add(_packages);
    panel.Children.Add(new TextBlock {Text = "备份记录", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 10, 0, 4)});
    panel.Children.Add(_backups);
    var buttons = new WrapPanel {Margin = new Thickness(0, 12, 0, 12)};
    buttons.Children.Add(_backupButton); buttons.Children.Add(_upgradeButton); buttons.Children.Add(_recoverButton); buttons.Children.Add(_refreshButton);
    panel.Children.Add(buttons);
    panel.Children.Add(new TextBlock {Text = "操作日志", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 4)});
    panel.Children.Add(_log);
    var scroll = new ScrollViewer {Content = panel, VerticalScrollBarVisibility = ScrollBarVisibility.Auto};
    Content = scroll;
    Loaded += (_, _) => RefreshAll();
  }
  void Append(string message) {
    var line = $"[{DateTime.Now:HH:mm:ss}] {message}";
    Dispatcher.Invoke(() => { _log.AppendText(line + "\n"); _log.ScrollToEnd(); });
  }
  async System.Threading.Tasks.Task RunAsync(string title, Func<UpgradeOutcome> action) {
    foreach (var b in new[] {_backupButton, _upgradeButton, _recoverButton, _refreshButton}) b.IsEnabled = false;
    try {
      Append("开始：" + title);
      var outcome = await System.Threading.Tasks.Task.Run(action);
      foreach (var line in outcome.Log ?? new List<string>()) Append(line);
      Append((outcome.Ok ? "成功：" : "失败：") + outcome.Message);
      RefreshAll();
    } catch (Exception e) { Append("异常：" + e.Message); }
    finally { foreach (var b in new[] {_backupButton, _upgradeButton, _recoverButton, _refreshButton}) b.IsEnabled = true; }
  }
  void RefreshAll() {
    try {
      var version = UpdaterCore.CurrentAppVersion(Portable.Root);
      var schema = UpdaterCore.CurrentSchema(Portable.Root);
      var open = Transactions.FindOpen(Portable.Root);
      _status.Text = $"当前版本 {version} · schema {schema} · {(open is null ? "无未完成事务" : "未完成事务 " + open.Id)}";
    } catch (Exception e) { _status.Text = "状态读取失败：" + e.Message; }
    _packages.Items.Clear();
    foreach (var p in UpdatePackage.ListPackages(Portable.Root)) {
      _packages.Items.Add(p with { });
      var index = _packages.Items.Count - 1;
      _packages.Items[index] = new PackageCandidate(p.Path, p.Valid, (p.Valid ? "✓ " : "✗ ") + Path.GetFileName(p.Path) + " — " + p.Summary, p.Error);
    }
    _backups.Items.Clear();
    foreach (var b in BackupStore.List(Portable.Root)) _backups.Items.Add(b);
    Append("已刷新状态、更新包与备份列表");
  }
}
