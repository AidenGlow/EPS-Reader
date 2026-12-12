using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows;
using Microsoft.Win32;

namespace EpsReader
{
    internal static class ImageOutput
    {
        public static string Choose(Window owner, string title, string suffix, bool pngOnly, params string[] sources)
        {
            string source = sources[sources.Length - 1];
            var dialog = new SaveFileDialog {
                Title = title, InitialDirectory = Path.GetDirectoryName(source),
                FileName = Path.GetFileNameWithoutExtension(source) + suffix,
                Filter = pngOnly ? "PNG 图片|*.png" : "PNG 图片|*.png|PDF 文档|*.pdf|EPS 图片|*.eps|SVG 图片|*.svg|JPG 图片|*.jpg|JPEG 图片|*.jpeg|TIF 图片|*.tif|TIFF 图片|*.tiff|BMP 图片|*.bmp|GIF 静态图片|*.gif|WebP 静态图片|*.webp|EMF 内嵌位图|*.emf|WMF 内嵌位图|*.wmf|EPSF 图片|*.epsf|EPSI 带预览|*.epsi",
                AddExtension = true, OverwritePrompt = true
            };
            while (dialog.ShowDialog(owner) == true)
            {
                string path = Path.GetFullPath(dialog.FileName);
                if (sources.Any(s => string.Equals(path, Path.GetFullPath(s), StringComparison.OrdinalIgnoreCase)))
                {
                    MessageBox.Show(owner, "请选择另一个文件名，以保留输入图片。", title);
                    continue;
                }
                string ext = Extension(path);
                if (ext == "png" || (!pngOnly && FigureFiles.Supported(path))) return path;
                MessageBox.Show(owner, pngOnly ? "请选择 PNG 扩展名。" : "请选择列表中支持的文件扩展名。", title);
            }
            return null;
        }

        public static string Extension(string path)
        {
            return Path.GetExtension(path).TrimStart('.').ToLowerInvariant();
        }

        public static string Codec(string suffix)
        {
            string ext = suffix.TrimStart('.').ToLowerInvariant();
            if (ext == "epsf" || ext == "epsi") return "eps";
            return ext == "jpeg" ? "jpg" : ext == "tiff" ? "tif" : ext;
        }

        // Publish only complete images. The temporary file shares the destination volume.
        public static void Save(string path, Action<string> write, CancellationToken token)
        {
            string temp = Path.Combine(Path.GetDirectoryName(path), ".epsreader-" + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                token.ThrowIfCancellationRequested();
                write(temp);
                token.ThrowIfCancellationRequested();
                if (File.Exists(path)) File.Replace(temp, path, null);
                else File.Move(temp, path);
                ProcessingLog.Add(Extension(path).ToUpperInvariant(),path);
            }
            finally { if (File.Exists(temp)) File.Delete(temp); }
        }
    }
}
