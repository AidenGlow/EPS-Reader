using System;
using System.IO;
using System.Threading;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace EpsReader
{
    internal sealed class ComparisonView : FrameworkElement
    {
        public ImageComparison Pair;
        public bool Highlight;
        public int Region = -1;
        public double Blend = .5;
        static readonly Brush Pink = new SolidColorBrush(Color.FromRgb(208, 0, 84));
        static readonly Brush Fade = new SolidColorBrush(Color.FromArgb(112, 255, 255, 255));

        static ComparisonView() { Pink.Freeze(); Fade.Freeze(); }

        static Rect Page(BitmapSource image) { return new Rect(0, 0, image.PixelWidth, image.PixelHeight); }
        static Rect Area(Int32Rect r) { return new Rect(r.X, r.Y, r.Width, r.Height); }

        protected override void OnRender(DrawingContext dc)
        {
            if (Pair == null || ActualWidth < 1 || ActualHeight < 1) return;
            Rect page = new Rect(0, 0, Pair.Width, Pair.Height), view = page;
            if (Region >= 0 && Region < Pair.Regions.Count)
            {
                view = Area(Pair.Regions[Region]);
                view.Inflate(Math.Max(50, view.Width * .35), Math.Max(45, view.Height * .35));
                view.Intersect(page);
            }
            double scale = Math.Min(ActualWidth / view.Width, ActualHeight / view.Height);
            double x = (ActualWidth - view.Width * scale) / 2 - view.X * scale;
            double y = (ActualHeight - view.Height * scale) / 2 - view.Y * scale;
            dc.PushClip(new RectangleGeometry(new Rect(RenderSize)));
            dc.PushTransform(new MatrixTransform(scale, 0, 0, scale, x, y));
            if (!Highlight)
            {
                dc.DrawRectangle(Brushes.White, null, page);
                dc.DrawImage(Pair.Original, Page(Pair.Original));
                dc.PushOpacity(Blend);
                dc.DrawRectangle(Brushes.White, null, page);
                dc.DrawImage(Pair.Revised, Page(Pair.Revised));
                dc.Pop();
            }
            else DrawHighlight(dc, Pair, view, scale);
            dc.Pop(); dc.Pop();
        }

        static void DrawHighlight(DrawingContext dc, ImageComparison pair, Rect view, double scale)
        {
            var page = new Rect(0, 0, pair.Width, pair.Height);
            dc.DrawRectangle(Brushes.White, null, page);
            dc.DrawImage(pair.Revised, Page(pair.Revised));
            if (pair.ChangedPixels == 0) return;
            dc.DrawRectangle(Fade, null, page);
            dc.DrawImage(pair.Mask, page);
            var pen = new Pen(Pink, 2 / scale);
            foreach (var region in pair.Regions)
            {
                var rect = Area(region);
                if (!rect.IntersectsWith(view)) continue;
                rect.Inflate(3 / scale, 3 / scale);
                dc.DrawRectangle(null, pen, rect);
            }
        }

        internal static void ExportHighlight(ImageComparison pair, string path, CancellationToken token)
        {
            ImageOutput.Save(path, temp => {
                var visual = new DrawingVisual();
                using (var dc = visual.RenderOpen())
                    DrawHighlight(dc, pair, new Rect(0, 0, pair.Width, pair.Height), 1);
                var bitmap = new RenderTargetBitmap(pair.Width, pair.Height, 96, 96, PixelFormats.Pbgra32);
                bitmap.Render(visual);
                token.ThrowIfCancellationRequested();
                var encoder = new PngBitmapEncoder();
                encoder.Frames.Add(BitmapFrame.Create(bitmap));
                using (var stream = File.Create(temp)) encoder.Save(stream);
            }, token);
        }

        protected override void OnRenderSizeChanged(SizeChangedInfo sizeInfo)
        {
            base.OnRenderSizeChanged(sizeInfo);
            InvalidateVisual();
        }
    }
}
