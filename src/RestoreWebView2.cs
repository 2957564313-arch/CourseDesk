using System;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;

// Runs from the repository root and only restores missing dependencies.
static class RestoreWebView2
{
    const string Version = "1.0.2903.40";
    const string PackageHash = "EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74";
    const string PackageUrl = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/" +
        Version + "/microsoft.web.webview2." + Version + ".nupkg";

    static int Main()
    {
        try
        {
            var entries = new [] {
                "lib/net462/Microsoft.Web.WebView2.Core.dll",
                "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
                "build/native/x64/WebView2Loader.dll"
            };
            Console.WriteLine("Restoring Microsoft.Web.WebView2 " + Version + " from NuGet...");
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            byte[] bytes;
            using (var client = new WebClient()) bytes = client.DownloadData(PackageUrl);
            using (var sha = SHA256.Create())
            {
                string actual = BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "");
                if (!String.Equals(actual, PackageHash, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("NuGet package SHA-256 mismatch.");
            }
            using (var archive = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read))
            {
                foreach (string path in entries)
                {
                    var entry = archive.GetEntry(path);
                    if (entry == null) throw new InvalidDataException("Missing archive entry: " + path);
                    if (File.Exists(entry.Name)) continue;
                    string tmp = Path.Combine("obj", Guid.NewGuid().ToString("N") + ".part");
                    using (var source = entry.Open())
                    using (var target = File.OpenWrite(tmp)) source.CopyTo(target);
                    File.Move(tmp, entry.Name);
                }
            }
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.Message);
            return 1;
        }
    }
}
