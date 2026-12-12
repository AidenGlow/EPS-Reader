using System;
using System.IO;
using System.Threading;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using Gdi = System.Drawing;

namespace EpsReader
{
    internal sealed class FigureEditor
    {
        public int Turns, Filter, Quality = 95;
        public bool FlipX, FlipY, Lossless = true;
        public bool PortraitSwap { get { return (Turns & 1) != 0; } }

        // Approximate colour-vision previews in display RGB. Keep the alpha channel unchanged.
        static readonly int[][] Filters = {
            null, new[] {213,715,72,213,715,72,213,715,72},
            new[] {567,433,0,558,442,0,0,242,758},
            new[] {625,375,0,700,300,0,0,300,700},
            new[] {950,50,0,0,433,567,0,475,525}
        };

        public BitmapSource Apply(BitmapSource image, int dpi, bool white, CancellationToken token)
        {
            if (Turns != 0) image = new TransformedBitmap(image,new RotateTransform(90*Turns));
            if (FlipX || FlipY) image = new TransformedBitmap(image,new ScaleTransform(FlipX ? -1 : 1,FlipY ? -1 : 1));
            int w = image.PixelWidth, h = image.PixelHeight;
            ExportLayout.CheckRaster(w,h);
            var src = new FormatConvertedBitmap(image,white ? PixelFormats.Pbgra32 : PixelFormats.Bgra32,null,0);
            int stride = w*4;
            var result = new WriteableBitmap(w,h,dpi,dpi,PixelFormats.Bgra32,null);
            var block = new byte[stride*Math.Min(h,64)];
            var m = Filters[Filter];
            for (int y = 0; y < h; y += 64)
            {
                token.ThrowIfCancellationRequested();
                var part = new Int32Rect(0,y,w,Math.Min(h-y,64));
                src.CopyPixels(part,block,stride,0);
                if (white || m != null)
                    for (int i=0; i<stride*part.Height; i+=4)
                    {
                        int add = white ? 255 - block[i+3] : 0;
                        int b = Math.Min(255,block[i]+add), g = Math.Min(255,block[i+1]+add), r = Math.Min(255,block[i+2]+add);
                        block[i] = (byte)(m == null ? b : (m[6]*r+m[7]*g+m[8]*b+500)/1000);
                        block[i+1] = (byte)(m == null ? g : (m[3]*r+m[4]*g+m[5]*b+500)/1000);
                        block[i+2] = (byte)(m == null ? r : (m[0]*r+m[1]*g+m[2]*b+500)/1000);
                        if (white) block[i+3] = 255;
                    }
                result.WritePixels(part,block,stride,0);
            }
            result.Freeze();
            return result;
        }

        public void Export(string source,string target,double aspect,ExportOptions settings,CancellationToken token)
        {
            if (Turns == 0 && !FlipX && !FlipY && Filter == 0 && settings.NativePixels)
            {
                FigureFiles.Export(source,target,settings,null,token,true);
                return;
            }
            using (var folder = new ScratchFolder())
            {
                string png = Path.Combine(folder.Path,"base.png");
                var options = new ExportOptions { Dpi = settings.Dpi, WidthMm = settings.WidthMm * (PortraitSwap ? aspect : 1) };
                FigureFiles.Export(source,png,options,null,token,true);
                using (var page = new RasterPage(png,token))
                {
                    var pixels = Apply(page.Bitmap, settings.Dpi, settings.Opaque, token);
                    page.Encode(target,pixels,settings.Codec,token,Quality,Lossless);
                }
            }
        }

        public static BitmapSource Compose(string[] files,int cols,int width,int dpi,bool labels,CancellationToken token)
        {
            if (files.Length < 1 || cols < 1) throw new ArgumentException("Select images");
            cols = Math.Min(cols,files.Length);
            int rows = (files.Length+cols-1)/cols;
            int gap = Math.Max(2,width/100);
            int cell = (width-gap*(cols+1))/cols;
            if (cell < 20) throw new InvalidDataException(Language.T("请增加宽度或减少列数。","Increase width or use fewer columns."));
            int labelHeight = labels ? Math.Max(12,cell/13) : 0;
            int rowHeight = (int)Math.Round(cell*.75) + labelHeight + gap;
            int height = checked(rows*rowHeight + gap);
            ExportLayout.CheckRaster(width,height);
            using (var layout = new Gdi.Bitmap(width,height))
            {
                using (var g = Gdi.Graphics.FromImage(layout))
                using (var font = new Gdi.Font("Segoe UI",Math.Max(8,labelHeight*.65f),Gdi.FontStyle.Bold,Gdi.GraphicsUnit.Pixel))
                {
                    g.Clear(Gdi.Color.White);
                    g.InterpolationMode = Gdi.Drawing2D.InterpolationMode.HighQualityBicubic;
                    for (int i = 0; i < files.Length; i++)
                    {
                        token.ThrowIfCancellationRequested();
                        int x = gap + (i%cols)*(cell+gap), y = gap + (i/cols)*rowHeight;
                        if (labels) g.DrawString("(" + (i<26 ? ((char)('a'+i)).ToString() : (i+1).ToString()) + ")",font,Gdi.Brushes.Black,x,y);
                        int room = rowHeight-gap-labelHeight;
                        var page = EpsRaster.Render(files[i],null,cell+50,room+50,1,0,token);
                        var pixels = new FormatConvertedBitmap(page.Bitmap,PixelFormats.Pbgra32,null,0);
                        int w = pixels.PixelWidth, h = pixels.PixelHeight;
                        double scale = Math.Min((double)cell/w,(double)room/h);
                        using (var img = new Gdi.Bitmap(w,h,Gdi.Imaging.PixelFormat.Format32bppPArgb))
                        {
                            var bits = img.LockBits(new Gdi.Rectangle(0,0,w,h),Gdi.Imaging.ImageLockMode.WriteOnly,img.PixelFormat);
                            try { pixels.CopyPixels(Int32Rect.Empty,bits.Scan0,h*bits.Stride,bits.Stride); }
                            finally { img.UnlockBits(bits); }
                            g.DrawImage(img,new Gdi.RectangleF((float)(x+(cell-scale*w)/2),(float)(y+labelHeight+(room-scale*h)/2),
                                (float)(w*scale),(float)(h*scale)));
                        }
                    }
                }
                var data = layout.LockBits(new Gdi.Rectangle(0,0,width,height),Gdi.Imaging.ImageLockMode.ReadOnly,Gdi.Imaging.PixelFormat.Format32bppArgb);
                try
                {
                    var result = BitmapSource.Create(width,height,dpi,dpi,PixelFormats.Bgra32,null,data.Scan0,data.Stride*height,data.Stride);
                    result.Freeze();
                    return result;
                }
                finally { layout.UnlockBits(data); }
            }
        }
    }
}
