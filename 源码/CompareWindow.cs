using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Markup;
using Microsoft.Win32;

namespace EpsReader
{
    internal sealed class CompareWindow
    {
        readonly Window window;
        readonly ComparisonView view = new ComparisonView();
        readonly TextBlock hint, status;
        readonly Slider blend;
        readonly ToggleButton highlighter;
        string original, revised;
        CancellationTokenSource pending, exporting;

        T El<T>(string name) where T : FrameworkElement { return (T)window.FindName(name); }

        public static void Show(Window owner, string current)
        {
            Window shell;
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Compare.xaml"))
                shell = (Window)XamlReader.Load(stream);
            shell.Owner = owner;
            Theme.Attach(shell);
            new CompareWindow(shell, current);
            shell.ShowDialog();
        }

        CompareWindow(Window shell, string current)
        {
            window = shell;
            El<Border>("ViewHost").Child = view;
            hint = El<TextBlock>("Hint"); status = El<TextBlock>("Status");
            blend = El<Slider>("Blend"); highlighter = El<ToggleButton>("Highlight");
            El<Button>("PickA").Click += delegate { Choose(true); };
            El<Button>("PickB").Click += delegate { Choose(false); };
            El<CheckBox>("Align").Click += delegate { Refresh(); };
            highlighter.Click += delegate { UpdateControls(); };
            El<Button>("ExportHighlight").Click += delegate { ExportHighlight(); };
            blend.ValueChanged += delegate {
                view.Blend = blend.Value / 100;
                El<TextBlock>("BlendLabel").Text = string.Format("新版 {0:0}%", blend.Value);
                view.InvalidateVisual();
            };
            El<Button>("Previous").Click += delegate { Navigate(-1); };
            El<Button>("Next").Click += delegate { Navigate(1); };
            El<Button>("Fit").Click += delegate { view.Region = -1; UpdateControls(); };
            El<Border>("SlotA").Drop += (s, e) => Drop(e, true);
            El<Border>("SlotB").Drop += (s, e) => Drop(e, false);
            window.Drop += (s, e) => Drop(e, original == null);
            window.PreviewDragOver += (s, e) => {
                e.Effects = e.Data.GetDataPresent(DataFormats.FileDrop) ? DragDropEffects.Copy : DragDropEffects.None;
                e.Handled = true;
            };
            window.Closed += delegate {
                if (pending != null) { pending.Cancel(); pending = null; }
                if (exporting != null) exporting.Cancel();
            };
            original = current;
            Refresh();
        }

        void Choose(bool first)
        {
            var picker = new OpenFileDialog {
                Title = first ? "选择原版图片" : "选择新版图片",
                Filter = FigureFiles.Filter
            };
            string path = (first ? original : revised) ?? (first ? revised : original);
            if (path != null) picker.InitialDirectory = Path.GetDirectoryName(path);
            if (picker.ShowDialog(window) != true) return;
            if (first) original = picker.FileName; else revised = picker.FileName;
            Refresh();
        }

        void Drop(DragEventArgs e, bool first)
        {
            e.Handled = true;
            var paths = e.Data.GetData(DataFormats.FileDrop) as string[];
            if (paths == null || paths.Length == 0) return;
            if (paths.Length > 2 || paths.Any(p => !File.Exists(p) || !FigureFiles.Supported(p)))
            {
                MessageBox.Show(window, "请拖入一张或两张受支持的科研图片。", "两版对比");
                return;
            }
            if (paths.Length == 2) { original = paths[0]; revised = paths[1]; }
            else if (first) original = paths[0];
            else revised = paths[0];
            Refresh();
        }

        void SetName(string slot, string path)
        {
            var label = El<TextBlock>(slot);
            label.Text = path == null ? "未选择图片" : Path.GetFileName(path);
            label.ToolTip = path;
        }

        async void Refresh()
        {
            if (exporting != null) exporting.Cancel();
            if (pending != null) { pending.Cancel(); pending = null; }
            SetName("NameA", original); SetName("NameB", revised);
            view.Pair = null; view.Region = -1;
            UpdateControls();
            hint.Visibility = Visibility.Visible;
            if (original == null || revised == null)
            {
                hint.Text = original == null && revised == null ? "拖入两张图片，或在上方分别选择原版和新版。"
                    : (original == null ? "选择原版图片即可开始对比。" : "选择新版图片即可开始对比。");
                status.Text = "支持 EPS、PDF、SVG 与常见图片，可跨格式对比。多页文件取首页。";
                return;
            }
            string a = original, b = revised;
            bool align = El<CheckBox>("Align").IsChecked == true;
            var job = new CancellationTokenSource();
            pending = job;
            hint.Text = "正在对比两张图片…"; status.Text = "正在读取图片并计算像素差异…";
            try
            {
                var result = await Task.Run(() => ImageComparison.Load(a, b, align, job.Token), job.Token);
                if (pending != job) return;
                view.Pair = result;
                hint.Visibility = Visibility.Collapsed;
                UpdateControls();
            }
            catch (OperationCanceledException) { }
            catch (Exception ex)
            {
                if (pending != job) return;
                hint.Text = "无法完成对比，请重新选择图片。";
                status.Text = ex.GetBaseException().Message;
            }
            finally { if (pending == job) pending = null; job.Dispose(); }
        }

        async void ExportHighlight()
        {
            var pair = view.Pair;
            if (pair == null || exporting != null) return;
            string path = ImageOutput.Choose(window, "导出高亮差异图", "_高亮差异", true, original, revised);
            if (path == null) return;
            var job = exporting = new CancellationTokenSource();
            El<Button>("ExportHighlight").IsEnabled = false;
            status.Text = "正在导出高亮差异图…";
            try
            {
                await Task.Run(() => ComparisonView.ExportHighlight(pair, path, job.Token), job.Token);
                if (!job.IsCancellationRequested) status.Text = "已导出高亮图 · " + path;
            }
            catch (OperationCanceledException) { }
            catch (Exception ex)
            {
                if (!job.IsCancellationRequested)
                {
                    status.Text = "导出失败 · " + ex.GetBaseException().Message;
                    MessageBox.Show(window, status.Text, "导出高亮图失败");
                }
            }
            finally {
                exporting = null; job.Dispose();
                El<Button>("ExportHighlight").IsEnabled = view.Pair != null;
            }
        }

        void Navigate(int step)
        {
            var pair = view.Pair;
            if (pair == null || pair.Regions.Count == 0) return;
            int count = pair.Regions.Count;
            view.Region = view.Region < 0 ? (step > 0 ? 0 : count - 1) : (view.Region + step + count) % count;
            highlighter.IsChecked = true;
            UpdateControls();
        }

        void UpdateControls()
        {
            var pair = view.Pair;
            highlighter.IsEnabled = pair != null;
            El<Button>("ExportHighlight").IsEnabled = pair != null && exporting == null;
            view.Highlight = highlighter.IsChecked == true;
            blend.IsEnabled = pair != null && !view.Highlight;
            El<Button>("Previous").IsEnabled = El<Button>("Next").IsEnabled = pair != null && pair.ChangedPixels > 0;
            El<Button>("Fit").IsEnabled = view.Region >= 0;
            if (pair != null)
            {
                string result = pair.ChangedPixels == 0 ? "当前分辨率下未发现差异"
                    : string.Format("{0:N0} 个像素变化 · {1:N0} 处区域", pair.ChangedPixels, pair.Regions.Count);
                if (view.Region >= 0) result += string.Format(" · 第 {0} 处", view.Region + 1);
                status.Text = string.Format("{0} × {1} px{2}　{3}", pair.Width, pair.Height, pair.Downsampled ? "（已缩小）" : "", result);
            }
            view.InvalidateVisual();
        }
    }
}
