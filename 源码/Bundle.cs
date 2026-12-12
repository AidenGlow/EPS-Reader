using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading;

namespace EpsReader
{
    internal static class Bundle
    {
        static readonly Lazy<string> DirectoryPath = new Lazy<string>(() => Extract("Runtime.zip"));
        static readonly Lazy<string> DocumentPath = new Lazy<string>(() => Extract("Figures.zip"));

        public static string FilePath(string name)
        {
            return Path.Combine(name == "FigureTools.exe" ? DocumentPath.Value : DirectoryPath.Value, name);
        }

        static string Extract(string resource)
        {
            string dir = Path.Combine(Path.GetTempPath(), "EpsReader-App-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            try
            {
                using (var data = Assembly.GetExecutingAssembly().GetManifestResourceStream(resource))
                using (var zip = new ZipArchive(data, ZipArchiveMode.Read))
                {
                    foreach (var entry in zip.Entries)
                    {
                        string path = Path.GetFullPath(Path.Combine(dir, entry.FullName));
                        if (!path.StartsWith(dir + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException("程序资源路径无效。");
                        Directory.CreateDirectory(Path.GetDirectoryName(path));
                        using (var input = entry.Open())
                        using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                            input.CopyTo(output);
                    }
                }
                AppDomain.CurrentDomain.ProcessExit += delegate { Remove(dir); };
                return dir;
            }
            catch { Remove(dir); throw; }
        }

        static void Remove(string dir)
        {
            try { Directory.Delete(dir, true); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }
    }
}
