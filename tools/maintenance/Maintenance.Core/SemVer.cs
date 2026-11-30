using System.Text.RegularExpressions;
namespace TimeDensity;
public sealed partial record SemVer(int Major, int Minor, int Patch) : IComparable<SemVer> {
  [GeneratedRegex(@"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$")]
  private static partial Regex Pattern();
  public static bool TryParse(string? text, out SemVer version) {
    version = new SemVer(0, 0, 0);
    if (string.IsNullOrWhiteSpace(text)) return false;
    var m = Pattern().Match(text.Trim());
    if (!m.Success) return false;
    version = new SemVer(int.Parse(m.Groups[1].Value), int.Parse(m.Groups[2].Value), int.Parse(m.Groups[3].Value));
    return true;
  }
  public static SemVer Parse(string text) => TryParse(text, out var v) ? v : throw new FormatException("无效的语义版本号：" + text);
  public int CompareTo(SemVer? other) {
    if (other is null) return 1;
    var c = Major.CompareTo(other.Major); if (c != 0) return c;
    c = Minor.CompareTo(other.Minor); if (c != 0) return c;
    return Patch.CompareTo(other.Patch);
  }
  public override string ToString() => $"{Major}.{Minor}.{Patch}";
}
