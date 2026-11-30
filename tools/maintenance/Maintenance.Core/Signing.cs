using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
namespace TimeDensity;
/// <summary>更新包签名：RSA-2048 / SHA-256 / PKCS#1 v1.5。公钥以 PEM 内置于本程序集；私钥只存于 Git 之外的构建机。</summary>
public static class Signing {
  const string ResourceName = "TimeDensity.UpdatePublicKey.pem";
  public static string EmbeddedPublicKeyPem() {
    using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(ResourceName)
      ?? throw new InvalidOperationException("程序缺少内置更新公钥资源");
    using var reader = new StreamReader(stream, Encoding.UTF8);
    return reader.ReadToEnd().Trim();
  }
  static string ToPem(byte[] der, string label) => new string(PemEncoding.Write(label, der));
  public static string PublicKeyFromPrivatePem(string privateKeyPem) {
    using var rsa = RSA.Create();
    rsa.ImportFromPem(privateKeyPem);
    return ToPem(rsa.ExportSubjectPublicKeyInfo(), "PUBLIC KEY");
  }
  public static byte[] Sign(byte[] data, string privateKeyPem) {
    using var rsa = RSA.Create();
    rsa.ImportFromPem(privateKeyPem);
    return rsa.SignData(data, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
  }
  public static bool Verify(byte[] data, byte[] signature, string publicKeyPem) {
    try {
      using var rsa = RSA.Create();
      rsa.ImportFromPem(publicKeyPem);
      return rsa.VerifyData(data, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
    } catch (CryptographicException) { return false; }
  }
}
