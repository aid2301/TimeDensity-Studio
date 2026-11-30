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
    app.Run(new RollbackWindow());
    return 0;
  }
  static int Cli(string[] args) {
    var root = Portable.Root;
    try {
      switch (args[0]) {
        case "list": {
          var releases = RollbackCore.ListReleases(root).Select(r => new {
            version = r.Version, current = r.Current, lastGood = r.LastGood,
            canReadCurrentSchema = r.CanReadCurrentSchema, blockedReason = r.BlockedReason,
            schemaRange = r.Info is null ? null : $"{r.Info.SchemaReadMin}..{r.Info.SchemaReadMax}"
          });
          var backups = RollbackCore.ListBackups(root).Select(b => new {
            backupId = b.BackupId, size = b.Size, appVersion = b.AppVersion, schema = b.Schema, locked = b.Locked, verified = b.Verified, verifyError = b.VerifyError
          });
          Console.WriteLine(JsonSerializer.Serialize(new {currentVersion = SafeVersion(root), currentSchema = Portable.CurrentSchema(root), releases, backups}, Json));
          return 0;
        }
        case "rollback" when args.Length >= 3 && args[1] == "program": {
          var outcome = RollbackCore.RollbackProgram(root, args[2]);
          Console.WriteLine(JsonSerializer.Serialize(outcome, Json));
          return outcome.Ok ? 0 : 1;
        }
        case "rollback" when args.Length >= 4 && args[1] == "full": {
          var outcome = RollbackCore.FullRestore(root, args[2], args[3]);
          Console.WriteLine(JsonSerializer.Serialize(outcome, Json));
          return outcome.Ok ? 0 : 1;
        }
        case "lock" when args.Length >= 2: {
          BackupStore.SetLocked(root, args[1], true);
          Console.WriteLine(JsonSerializer.Serialize(new {ok = true, backupId = args[1], locked = true}, Json));
          return 0;
        }
        case "unlock" when args.Length >= 2: {
          BackupStore.SetLocked(root, args[1], false);
          Console.WriteLine(JsonSerializer.Serialize(new {ok = true, backupId = args[1], locked = false}, Json));
          return 0;
        }
        case "recover": {
          var outcome = UpdaterCore.Recover(root);
          Console.WriteLine(JsonSerializer.Serialize(outcome, Json));
          return outcome.Ok ? 0 : 1;
        }
        default:
          Console.Error.WriteLine("用法：回滚器.exe [list|rollback program <版本>|rollback full <版本> <备份ID>|lock <备份ID>|unlock <备份ID>|recover]");
          return 2;
      }
    } catch (Exception e) {
      Console.WriteLine(JsonSerializer.Serialize(new {ok = false, error = e.Message}, Json));
      return 1;
    }
  }
  static string SafeVersion(string root) {
    try { return UpdaterCore.CurrentAppVersion(root); } catch { return "(未知)"; }
  }
}

class RollbackWindow : Window {
  readonly TextBox _log = new() {IsReadOnly = true, FontFamily = new System.Windows.Media.FontFamily("Consolas"), TextWrapping = TextWrapping.Wrap, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Height = 170};
  readonly ListBox _releases = new() {DisplayMemberPath = "Display", Height = 120};
  readonly ListBox _backups = new() {DisplayMemberPath = "Display", Height = 120};
  readonly TextBlock _status = new() {TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 12)};
  readonly Button _programButton = new() {Content = "仅回滚程序（模式 A）", Padding = new Thickness(12, 6, 12, 6)};
  readonly Button _fullButton = new() {Content = "完整恢复（模式 B）", Padding = new Thickness(12, 6, 12, 6), Margin = new Thickness(8, 0, 0, 0)};
  readonly Button _lockButton = new() {Content = "锁定/解锁备份", Padding = new Thickness(12, 6, 12, 6), Margin = new Thickness(8, 0, 0, 0)};
  readonly Button _recoverButton = new() {Content = "恢复中断事务", Padding = new Thickness(12, 6, 12, 6), Margin = new Thickness(8, 0, 0, 0)};
  readonly Button _refreshButton = new() {Content = "刷新", Padding = new Thickness(12, 6, 12, 6), Margin = new Thickness(8, 0, 0, 0)};
  public RollbackWindow() {
    Title = "时间密度 Studio 回滚器 · " + UpdaterCore.UpdaterVersion;
    Width = 780; Height = 740; MinWidth = 660; MinHeight = 580;
    Background = new System.Windows.Media.SolidColorBrush(System.Windows.Media.Color.FromRgb(247, 246, 242));
    _programButton.Click += async (_, _) => {
      var release = _releases.SelectedItem as ReleaseItem;
      if (release is null) { Append("请先选择要回滚到的版本。"); return; }
      if (!release.CanReadCurrentSchema) { Append("该版本不能读取当前数据库 schema，模式 A 被禁用：" + release.BlockedReason); return; }
      await RunAsync("仅回滚程序到 " + release.Version, () => RollbackCore.RollbackProgram(Portable.Root, release.Version));
    };
    _fullButton.Click += async (_, _) => {
      var release = _releases.SelectedItem as ReleaseItem;
      var backup = _backups.SelectedItem as BackupItem;
      if (release is null || backup is null) { Append("请先选择目标版本和用于恢复数据的备份。"); return; }
      if (MessageBox.Show($"完整恢复将：1) 为当前全部数据建立回滚前安全备份；2) 把程序指回 {release.Version}；3) 用备份 {backup.BackupId} 恢复 data/。备份时刻之后的内容将从当前工作数据中消失（保留在安全备份中），且不会自动合并。确认继续？", "完整恢复确认", MessageBoxButton.YesNo, MessageBoxImage.Warning) != MessageBoxResult.Yes) return;
      await RunAsync("完整恢复到 " + release.Version, () => RollbackCore.FullRestore(Portable.Root, release.Version, backup.BackupId));
    };
    _lockButton.Click += (_, _) => {
      var backup = _backups.SelectedItem as BackupItem;
      if (backup is null) { Append("请先选择备份。"); return; }
      try { BackupStore.SetLocked(Portable.Root, backup.BackupId, !backup.Locked); Append((backup.Locked ? "已解锁 " : "已锁定 ") + backup.BackupId); RefreshAll(); }
      catch (Exception e) { Append("操作失败：" + e.Message); }
    };
    _recoverButton.Click += async (_, _) => await RunAsync("恢复中断事务", () => {
      var o = UpdaterCore.Recover(Portable.Root);
      return new RollbackOutcome(o.Ok, o.Message, o.BackupId, o.FromVersion, o.ToVersion, o.Log);
    });
    _refreshButton.Click += (_, _) => RefreshAll();
    var panel = new StackPanel {Margin = new Thickness(24)};
    panel.Children.Add(new TextBlock {Text = "时间密度 Studio 回滚器", FontSize = 22, Margin = new Thickness(0, 0, 0, 4)});
    panel.Children.Add(new TextBlock {Text = "便携根目录：" + Portable.Root, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 0, 0, 12)});
    panel.Children.Add(_status);
    panel.Children.Add(new TextBlock {Text = "可用版本（仅程序回滚需要版本能读当前 schema）", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 4)});
    panel.Children.Add(_releases);
    panel.Children.Add(new TextBlock {Text = "备份记录（完整恢复选择数据快照）", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 10, 0, 4)});
    panel.Children.Add(_backups);
    var buttons = new WrapPanel {Margin = new Thickness(0, 12, 0, 12)};
    buttons.Children.Add(_programButton); buttons.Children.Add(_fullButton); buttons.Children.Add(_lockButton); buttons.Children.Add(_recoverButton); buttons.Children.Add(_refreshButton);
    panel.Children.Add(buttons);
    panel.Children.Add(new TextBlock {Text = "操作日志", FontWeight = FontWeights.Bold, Margin = new Thickness(0, 0, 0, 4)});
    panel.Children.Add(_log);
    Content = new ScrollViewer {Content = panel, VerticalScrollBarVisibility = ScrollBarVisibility.Auto};
    Loaded += (_, _) => RefreshAll();
  }
  void Append(string message) {
    var line = $"[{DateTime.Now:HH:mm:ss}] {message}";
    Dispatcher.Invoke(() => { _log.AppendText(line + "\n"); _log.ScrollToEnd(); });
  }
  async System.Threading.Tasks.Task RunAsync(string title, Func<RollbackOutcome> action) {
    foreach (var b in new[] {_programButton, _fullButton, _lockButton, _recoverButton, _refreshButton}) b.IsEnabled = false;
    try {
      Append("开始：" + title);
      var outcome = await System.Threading.Tasks.Task.Run(action);
      foreach (var line in outcome.Log ?? new List<string>()) Append(line);
      Append((outcome.Ok ? "成功：" : "失败：") + outcome.Message);
      RefreshAll();
    } catch (Exception e) { Append("异常：" + e.Message); }
    finally { foreach (var b in new[] {_programButton, _fullButton, _lockButton, _recoverButton, _refreshButton}) b.IsEnabled = true; }
  }
  void RefreshAll() {
    try {
      var version = UpdaterCore.CurrentAppVersion(Portable.Root);
      var schema = Portable.CurrentSchema(Portable.Root);
      var open = Transactions.FindOpen(Portable.Root);
      _status.Text = $"当前版本 {version} · schema {schema} · {(open is null ? "无未完成事务" : "未完成事务 " + open.Id)}";
    } catch (Exception e) { _status.Text = "状态读取失败：" + e.Message; }
    _releases.Items.Clear();
    foreach (var r in RollbackCore.ListReleases(Portable.Root)) {
      _releases.Items.Add(new ReleaseItem(r.Version, r.CanReadCurrentSchema, r.BlockedReason, r.Current, r.LastGood));
    }
    _backups.Items.Clear();
    foreach (var b in RollbackCore.ListBackups(Portable.Root)) {
      _backups.Items.Add(new BackupItem(b.BackupId, b.Locked, b.Verified, b.AppVersion, b.Schema, b.Size));
    }
    Append("已刷新版本与备份列表");
  }
}
sealed record ReleaseItem(string Version, bool CanReadCurrentSchema, string? BlockedReason, bool Current, bool LastGood) {
  public string Display {
    get {
      var mark = Current ? " [当前]" : (LastGood ? " [上次良好]" : "");
      var state = CanReadCurrentSchema ? "可回滚程序" : "不可回滚程序：" + BlockedReason;
      return $"{Version}{mark} — {state}";
    }
  }
}
sealed record BackupItem(string BackupId, bool Locked, bool Verified, string AppVersion, int Schema, long Size) {
  public string Display {
    get {
      var flags = (Locked ? " [锁定]" : "") + (Verified ? "" : " [校验失败]");
      return $"{BackupId} — {AppVersion}/schema {Schema} — {Size / 1024.0 / 1024.0:F1} MB{flags}";
    }
  }
}
