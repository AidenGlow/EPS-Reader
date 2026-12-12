using System;
using System.Collections.Generic;
using System.IO;
using System.Windows;
using System.Windows.Media.Imaging;

namespace EpsReader
{
    // Reuse the normalized PDF for zoom, inspection and export only on a full source hash match.
    internal sealed class PreparedPage
    {
        const int MaxSize = 12 * 1024 * 1024;
        static readonly LinkedList<PreparedPage> pages = new LinkedList<PreparedPage>();
        readonly string key;
        readonly byte[] data;
        public readonly Rect Box;
        public readonly int Count;

        PreparedPage(string digest, string path, Rect box, int count)
        {
            key = digest; data = File.ReadAllBytes(path);
            Box = box; Count = count;
        }

        public static PreparedPage Find(string digest)
        {
            lock (pages)
            {
                for (var entry = pages.First; entry != null; entry = entry.Next)
                {
                    if (entry.Value.key != digest) continue;
                    pages.Remove(entry); pages.AddFirst(entry);
                    return entry.Value;
                }
                return null;
            }
        }

        public static void Remember(string digest, string folder, Rect box, int count)
        {
            string path = Path.Combine(folder, "page.pdf");
            if (new FileInfo(path).Length > MaxSize) return;
            var page = new PreparedPage(digest, path, box, count);
            lock (pages)
            {
                foreach (var item in pages) if (item.key == digest) return;
                if (pages.Count == 2) pages.RemoveLast();
                pages.AddFirst(page);
            }
        }

        public void Stage(string folder) { File.WriteAllBytes(Path.Combine(folder, "page.pdf"), data); }
    }

    // Frozen bitmaps are used for previews and comparisons, never for document exports.
    internal static class PreviewCache
    {
        const long ByteLimit = 96L * 1024 * 1024;
        const int EntryLimit = 12;
        sealed class Entry
        {
            public string Key, AutoSource;
            public double Ratio;
            public BitmapSource Bitmap;
            public long Bytes;
        }

        static readonly LinkedList<Entry> recent = new LinkedList<Entry>();
        static long bytes;

        public static BitmapSource Find(string key, string autoSource, double ratio)
        {
            lock (recent)
            {
                LinkedListNode<Entry> best = null;
                for (var node = recent.First; node != null; node = node.Next)
                {
                    var entry = node.Value;
                    if (entry.Key == key) { best = node; break; }
                    // Auto preview can downscale a sharper page. Limit resampling to 2x per axis.
                    if (autoSource != null && entry.AutoSource == autoSource &&
                        entry.Ratio > ratio && entry.Ratio <= ratio * 2 &&
                        (best == null || entry.Ratio < best.Value.Ratio))
                        best = node;
                }
                if (best == null) return null;
                recent.Remove(best);
                recent.AddFirst(best);
                return best.Value.Bitmap;
            }
        }

        public static void Add(string key, string autoSource, double ratio, BitmapSource bitmap)
        {
            long size = (long)bitmap.PixelWidth * bitmap.PixelHeight * Math.Max(4, (bitmap.Format.BitsPerPixel + 7) / 8);
            if (size > ByteLimit) return;
            lock (recent)
            {
                // Two consumers may finish the same page while scaling or switching windows.
                foreach (var entry in recent) if (entry.Key == key) return;
                while (bytes + size > ByteLimit || recent.Count >= EntryLimit)
                {
                    bytes -= recent.Last.Value.Bytes;
                    recent.RemoveLast();
                }
                recent.AddFirst(new Entry { Key = key, AutoSource = autoSource, Ratio = ratio, Bitmap = bitmap, Bytes = size });
                bytes += size;
            }
        }
    }
}
