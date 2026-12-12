using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows;
using System.Windows.Media.Imaging;

namespace EpsReader
{
    internal static class FigureFiles
    {
        public static readonly string[] Documents = { ".eps", ".epsi", ".epsf", ".pdf", ".svg" };
        public static readonly string[] Images = { ".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".gif", ".webp", ".emf", ".wmf" };
        public static readonly string[] All = Documents.Concat(Images).ToArray();
        public static readonly string Filter = "科研图片|" + string.Join(";", All.Select(x => "*" + x));

        public static bool Supported(string path) { return All.Contains(Path.GetExtension(path), StringComparer.OrdinalIgnoreCase); }
        public static bool Document(string path) { return Documents.Contains(Path.GetExtension(path), StringComparer.OrdinalIgnoreCase); }

        public static void Tool(string folder, string arguments, CancellationToken token)
        {
            try { EpsRaster.RunTool("FigureTools.exe", folder, arguments, token); }
            catch (InvalidDataException)
            {
                string error = Path.Combine(folder, "error.txt");
                if (File.Exists(error)) throw new InvalidDataException(File.ReadAllText(error));
                throw;
            }
        }

        public static void PlacePdf(string folder, Rect box, ExportLayout plan, CancellationToken token)
        {
            var frame = plan.Frame;
            string args = string.Format(CultureInfo.InvariantCulture, "layout {0:R} {1:R} {2:R} {3:R} {4:R}",
                frame.Left - box.Left, box.Bottom - frame.Bottom, frame.Width, frame.Height, plan.Scale);
            Tool(folder, args, token);
        }

        public static void SaveEmbedded(BitmapSource pixels, double width, double height, string output, string ext, CancellationToken token, double pad = 0)
        {
            if (ext == "eps")
            {
                ImageConversion.WriteEps(pixels, width, height, pad, output, token);
                return;
            }
            using (var work = new ScratchFolder())
            {
                var encoder = new PngBitmapEncoder();
                encoder.Frames.Add(BitmapFrame.Create(pixels));
                using (var stream = File.Create(Path.Combine(work.Path, "pixels.png"))) encoder.Save(stream);
                string cmd = ext == "svg" ? "bitmap-svg" : "bitmap";
                Tool(work.Path, string.Format(CultureInfo.InvariantCulture, "{0} {1:R} {2:R} {3:R}", cmd, width, height, pad), token);
                token.ThrowIfCancellationRequested();
                File.Copy(Path.Combine(work.Path, "output." + ext), output, true);
            }
        }

        public static void Export(string path, string output, ExportOptions options, Rect? selection, CancellationToken token, bool batch = false)
        {
            using (var work = options.Extension == "epsi" ? new ScratchFolder() : null)
            {
                string target = work == null ? output : Path.Combine(work.Path, "source.eps");
                if (Document(path)) EpsRaster.Export(path, target, options, selection, token);
                else using (var page = new RasterPage(path, token,
                    options.NativePixels && options.WidthMm <= 0 && (!options.Trim || options.MarginMm == 0),
                    options.Trim || (batch && options.DocumentOutput) ? 0 : 36, 0, 0))
                {
                    if (batch) page.Save(target, options, page.Layout(options, token), token);
                    else page.SaveRegion(target, options, selection, token);
                }
                if (work != null) ExtraFormats.WriteEpsi(target, output, token);
            }
        }
    }
}
