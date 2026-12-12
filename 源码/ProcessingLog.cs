using System;
using System.Collections.Generic;
using System.IO;
using System.Windows;
using System.Windows.Controls;

namespace EpsReader
{
    // Keep filenames, never images or full paths, for this process only.
    internal static class ProcessingLog
    {
        static readonly List<string> items = new List<string>();
        public static void Add(string operation,string output)
        {
            lock (items)
            {
                items.Insert(0,DateTime.Now.ToString("HH:mm:ss")+"   "+operation+"   "+Path.GetFileName(output));
                if (items.Count > 100) items.RemoveAt(100);
            }
        }
        public static void Show(Window owner)
        {
            var dialog = new Window { Owner = owner, Width = 560, Height = 410, WindowStartupLocation = WindowStartupLocation.CenterOwner,
                FontFamily = owner.FontFamily, FontSize = 14, Title = Language.T("处理记录 · 本次会话","History · Current session") };
            Theme.Attach(dialog);
            dialog.SetResourceReference(Control.BackgroundProperty,"CanvasTone");
            dialog.SetResourceReference(Control.ForegroundProperty,"Ink");
            var dock = new DockPanel { Margin = new Thickness(15) };
            var list = new ListBox();
            list.SetResourceReference(Control.BackgroundProperty,"CanvasTone");
            list.SetResourceReference(Control.ForegroundProperty,"Ink");
            lock(items) list.ItemsSource = items.ToArray();
            var clear = new Button { Content = Language.T("清空记录","Clear history"),HorizontalAlignment = HorizontalAlignment.Right,Margin = new Thickness(0,8,0,0) };
            clear.Click += delegate { lock(items) items.Clear(); list.ItemsSource = null; };
            DockPanel.SetDock(clear,Dock.Bottom);
            dock.Children.Add(clear); dock.Children.Add(list);
            dialog.Content = dock;
            dialog.ShowDialog();
        }
    }
}
