using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace EpsReader
{
    // Each reader permits one pending copy. Only the last compressed PNG is retained.
    internal sealed class ClipboardRenderer
    {
        const int CacheLimit = 16 * 1024 * 1024;
        string lastDigest;
        int lastDpi;
        Rect? lastRegion;
        byte[] lastPng;

        public ClipboardPicture Prepare(string path, int dpi, Rect? region, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            bool document = FigureFiles.Document(path);
            using (var input = document ? new EpsRaster.Input(path, token) : null)
            using (var file = document ? null : File.OpenRead(path))
            {
                string digest;
                if (document) digest = input.Fingerprint(token);
                else using (var hash = new SHA256Cng())
                    digest = Path.GetExtension(path) + System.Convert.ToBase64String(hash.ComputeHash(file));
                token.ThrowIfCancellationRequested();
                byte[] png = lastPng;
                if (png == null || digest != lastDigest || dpi != lastDpi || region != lastRegion)
                {
                    using (var work = new ScratchFolder())
                    {
                        var options = new ExportOptions { Dpi = dpi };
                        string output = Path.Combine(work.Path, "copy.png");
                        if (document) output = EpsRaster.RenderExport(input, work, options, region, token);
                        else using (var raster = new RasterPage(path, token, false, 36, 0, 0))
                            raster.SaveRegion(output, options, region, token);
                        png = File.ReadAllBytes(output);
                    }
                }
                token.ThrowIfCancellationRequested();
                var picture = new ClipboardPicture(png, token);
                token.ThrowIfCancellationRequested();
                lastPng = png.Length <= CacheLimit ? png : null;
                lastDigest = digest;
                lastDpi = dpi;
                lastRegion = region;
                return picture;
            }
        }
    }

    internal sealed class ClipboardPicture
    {
        readonly BitmapFrame frame;
        readonly byte[] png, bmp;
        readonly int bmpLength;

        public ClipboardPicture(byte[] png, CancellationToken token)
        {
            this.png = png;
            using (var source = new MemoryStream(png, false))
                frame = BitmapFrame.Create(source, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
            frame.Freeze();
            token.ThrowIfCancellationRequested();
            var encoder = new BmpBitmapEncoder();
            // PNG preserves alpha. DIB consumers without alpha support need a white background.
            BitmapSource opaque = frame;
            if (frame.Format == PixelFormats.Bgra32 || frame.Format == PixelFormats.Pbgra32)
                opaque = RasterPage.Pixels(frame, frame.PixelWidth, frame.PixelHeight, frame.DpiX, frame.DpiY, true, token);
            encoder.Frames.Add(BitmapFrame.Create(new FormatConvertedBitmap(opaque, PixelFormats.Bgr24, null, 0)));
            int stride = (frame.PixelWidth * 3 + 3) & ~3;
            using (var encoded = new MemoryStream(checked(stride * frame.PixelHeight + 128)))
            {
                encoder.Save(encoded);
                bmp = encoded.GetBuffer();
                bmpLength = (int)encoded.Length;
            }
        }

        // Only the OLE data object and the clipboard call need the window's STA thread.
        public DataObject ToDataObject()
        {
            var data = new DataObject();
            data.SetImage(frame);
            data.SetData("PNG", new MemoryStream(png, false));
            const int fileHeader = 14;
            data.SetData(DataFormats.Dib, new MemoryStream(bmp, fileHeader, bmpLength - fileHeader, false), false);
            return data;
        }
    }
}
