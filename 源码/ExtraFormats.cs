using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace EpsReader
{
    internal static class ExtraFormats
    {
        // EPSI preview is a DSC comment block, not a replacement for the PostScript page.
        public static void WriteEpsi(string eps, string output, CancellationToken token)
        {
            var thumbnail = EpsRaster.Render(eps, null, 306, 306, 1, 0, token).Bitmap;
            var gray = new FormatConvertedBitmap(thumbnail, PixelFormats.Gray8, null, 0);
            int w = gray.PixelWidth, h = gray.PixelHeight;
            var bytes = new byte[w * h];
            gray.CopyPixels(bytes,w,0);
            var preview = new StringBuilder();
            preview.AppendFormat("%%BeginPreview: {0} {1} 1 {1}\n",w,h);
            for (int y=0; y<h; y++)
            {
                preview.Append("% ");
                for (int x=0; x<w; x+=8)
                {
                    int bits = 0;
                    for (int i=0; i<8 && x+i<w; i++)
                        if (bytes[y*w+x+i] < 192) bits |= 128 >> i;
                    preview.Append(bits.ToString("X2"));
                }
                preview.Append('\n');
            }
            preview.Append("%%EndPreview\n");
            using (var src = File.OpenRead(eps))
            using (var dst = File.Create(output))
            {
                byte[] header = new byte[Math.Min(src.Length, 65536)];
                int count = src.Read(header,0,header.Length);
                string head = Encoding.ASCII.GetString(header,0,count);
                int start = head.IndexOf("\n%%EndComments",StringComparison.Ordinal);
                int end = start < 0 ? -1 : head.IndexOf('\n',start+1);
                if (end < 0) throw new InvalidDataException("无法定位 EPS 预览插入位置。");
                dst.Write(header,0,end+1);
                byte[] block = Encoding.ASCII.GetBytes(preview.ToString());
                dst.Write(block,0,block.Length);
                src.Position = end+1;
                while ((count = src.Read(header,0,header.Length)) > 0)
                {
                    token.ThrowIfCancellationRequested();
                    dst.Write(header,0,count);
                }
            }
        }

        // Both formats use a single bottom-up, padded RGB DIB. Stream it in strips.
        public static void WriteMetafile(string path, BitmapSource source, string ext, CancellationToken token)
        {
            int w = source.PixelWidth, h = source.PixelHeight;
            ExportLayout.CheckRaster(w,h);
            int stride = (3*w+3) & ~3, size = stride*h;
            double dx = source.DpiX, dy = source.DpiY;
            using (var writer = new BinaryWriter(File.Create(path)))
            {
                if (ext == "wmf") WriteWmfHeader(writer,w,h,size,dx,dy);
                else WriteEmfHeader(writer,w,h,size,dx,dy);
                // BITMAPINFOHEADER
                writer.Write(40); writer.Write(w); writer.Write(h);
                writer.Write((ushort)1); writer.Write((ushort)24);
                writer.Write(0); writer.Write(size);
                writer.Write((int)Math.Round(dx / .0254)); writer.Write((int)Math.Round(dy / .0254));
                writer.Write(0); writer.Write(0);
                var pixels = new FormatConvertedBitmap(source,PixelFormats.Bgr24,null,0);
                var rows = new byte[stride*Math.Min(h,32)];
                for (int end=h; end>0; end-=32)
                {
                    token.ThrowIfCancellationRequested();
                    int count = Math.Min(end,32);
                    pixels.CopyPixels(new Int32Rect(0,end-count,w,count),rows,stride,0);
                    for (int y=count-1; y>=0; y--) writer.Write(rows,y*stride,stride);
                }
                if (ext == "wmf") { writer.Write(3); writer.Write((ushort)0); }
                else { writer.Write(14); writer.Write(20); writer.Write(0); writer.Write(0); writer.Write(20); }
            }
        }

        // MS-WMF placeable header, window origin/extent, META_STRETCHDIB.
        static void WriteWmfHeader(BinaryWriter b, int w, int h, int size, double dx, double dy)
        {
            double inchesX = w/dx, inchesY = h/dy;
            int inch = (int)Math.Min(Math.Round(Math.Max(dx,dy)), Math.Floor(32767/Math.Max(inchesX,inchesY)));
            if (inch < 1) throw new InvalidDataException("WMF 物理尺寸超出范围，请指定输出 DPI。");
            ushort width = (ushort)Math.Max(1,Math.Round(inchesX*inch));
            ushort height = (ushort)Math.Max(1,Math.Round(inchesY*inch));
            ushort checksum = 0;
            foreach (ushort value in new ushort[] {0xcdd7,0x9ac6,0,0,0,width,height,(ushort)inch,0,0})
            {
                checksum ^= value;
                b.Write(value);
            }
            b.Write(checksum);
            int words = 14 + 20 + size/2;
            b.Write((ushort)1); b.Write((ushort)9); b.Write((ushort)0x300);
            b.Write(9+5+5+words+3); b.Write((ushort)0); b.Write(words); b.Write((ushort)0);
            b.Write(5); b.Write((ushort)0x020b); b.Write(0);
            b.Write(5); b.Write((ushort)0x020c); b.Write(height); b.Write(width);
            b.Write(words); b.Write((ushort)0x0f43); b.Write(0x00cc0020); b.Write((ushort)0);
            b.Write((ushort)h); b.Write((ushort)w); b.Write(0);
            b.Write(height); b.Write(width); b.Write(0);
        }

        // MS-EMF header and EMR_STRETCHDIBITS. Frame units are hundredths of a millimetre.
        static void WriteEmfHeader(BinaryWriter b, int w, int h, int size, double dx, double dy)
        {
            b.Write(1); b.Write(88);
            b.Write(0); b.Write(0); b.Write(w-1); b.Write(h-1);
            b.Write(0); b.Write(0);
            // GDI+ counts both endpoints when converting the frame to pixel bounds.
            b.Write(Math.Max(1,checked((int)Math.Round((w-1)*2540/dx))));
            b.Write(Math.Max(1,checked((int)Math.Round((h-1)*2540/dy))));
            b.Write(0x464d4520); b.Write(0x10000); b.Write(88+120+size+20); b.Write(3);
            b.Write(1); b.Write(0); b.Write(0); b.Write(0);
            b.Write(Math.Max(1,(int)Math.Round(dx*10))); b.Write(Math.Max(1,(int)Math.Round(dy*10)));
            b.Write(254); b.Write(254);
            b.Write(81); b.Write(120+size);
            b.Write(0); b.Write(0); b.Write(w-1); b.Write(h-1);
            b.Write(0); b.Write(0); b.Write(0); b.Write(0);
            b.Write(w); b.Write(h);
            b.Write(80); b.Write(40); b.Write(120); b.Write(size);
            b.Write(0); b.Write(0x00cc0020); b.Write(w); b.Write(h);
        }
    }
}
