using System;
using System.Collections.ObjectModel;
using System.Collections.Specialized;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Shapes;
using Path = System.IO.Path;
using Microsoft.Win32;
using Forms = System.Windows.Forms;

namespace EpsReader
{
    internal sealed class ConversionItem : INotifyPropertyChanged
    {
        public string Path { get; private set; }
        public string Name { get { return System.IO.Path.GetFileName(Path); } }
        public string State { get; private set; }
        public string Detail { get; private set; }
        public string Description { get { return Path + (string.IsNullOrEmpty(Detail) ? "" : "\n" + Detail); } }
        public string Subdirectory { get; set; }
        public ConversionItem(string path, string subdirectory) { Path = path; Subdirectory = subdirectory; State = "待转换"; Detail = ""; }
        public event PropertyChangedEventHandler PropertyChanged;
        public void Set(string state, string detail)
        {
            if (State == state && Detail == detail) return;
            State = state; Detail = detail;
            if (PropertyChanged != null) PropertyChanged(this, new PropertyChangedEventArgs(string.Empty));
        }
    }

    internal sealed class BatchWindow
    {
        // WPF collection views do not support a multi-item Add notification.
        sealed class FileQueue : ObservableCollection<ConversionItem>
        {
            public void Append(List<ConversionItem> files)
            {
                if (files.Count == 0) return;
                if (files.Count == 1) { Add(files[0]); return; }
                CheckReentrancy();
                foreach (var file in files) Items.Add(file);
                OnPropertyChanged(new PropertyChangedEventArgs("Count"));
                OnPropertyChanged(new PropertyChangedEventArgs("Item[]"));
                OnCollectionChanged(new NotifyCollectionChangedEventArgs(NotifyCollectionChangedAction.Reset));
            }
        }
        readonly Window window;
        readonly ComboBox mode, format, dpi;
        readonly TextBox folder;
        readonly TextBlock summary;
        readonly ProgressBar progress;
        readonly Brush checkerboard;
        readonly FileQueue[] queues = { new FileQueue(), new FileQueue(), new FileQueue() };
        static readonly string[][] Allowed = { FigureFiles.All, FigureFiles.Images.Concat(new[] { ".pdf", ".svg" }).ToArray(), FigureFiles.Images };
        static readonly string[][] Extensions = {new[] {"png","jpg","jpeg","tif","tiff","bmp","pdf","eps","svg","gif","webp","emf","wmf","epsf","epsi"}, new[] {"eps","epsf","epsi"}, new[] {"png","jpg","jpeg","tif","tiff","bmp","gif","webp","emf","wmf"}};
        static readonly string[][] Labels = Extensions.Select(group => group.Select(ext =>
            ext == "webp" ? "WebP" : ext.ToUpperInvariant()).ToArray()).ToArray();
        bool PhysicalSize { get { return Exporting && FigureFiles.Documents.Contains("." + Extension); } }
        string DpiKey { get { return new[] {"ExportDpi","ImportDpi","RasterDpi"}[mode.SelectedIndex]; } }
        string Extension { get { return Extensions[mode.SelectedIndex][format.SelectedIndex]; } }
        FileQueue Items { get { return queues[mode.SelectedIndex]; } }
        bool Exporting { get { return mode.SelectedIndex == 0; } }
        CancellationTokenSource active;
        CancellationTokenSource previewJob;
        bool closeAfter, changing;

        T El<T>(string name) where T : FrameworkElement { return (T)window.FindName(name); }

        public static void Show(Window owner, string current)
        {
            Window shell;
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Batch.xaml"))
                shell = (Window)XamlReader.Load(stream);
            shell.Owner = owner;
            Theme.Attach(shell);
            var dialog = new BatchWindow(shell);
            if (current != null) dialog.AddFiles(new[] {current});
            shell.ShowDialog();
        }

        BatchWindow(Window shell)
        {
            window = shell; mode = El<ComboBox>("Mode"); format = El<ComboBox>("Format"); dpi = El<ComboBox>("Dpi");
            folder = El<TextBox>("Folder"); summary = El<TextBlock>("Summary"); progress = El<ProgressBar>("Progress");
            checkerboard = El<Canvas>("PreviewCanvas").Background;
            string pictures = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
            if (string.IsNullOrEmpty(pictures)) pictures = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            folder.Text = Path.Combine(pictures, "科研图阅转换");
            mode.SelectionChanged += delegate { Configure(); };
            dpi.SelectionChanged += delegate {
                if (!changing && dpi.SelectedItem != null) { DpiOptions.Remember(DpiKey, DpiOptions.Value(dpi)); Preview(); }
            };
            format.SelectionChanged += delegate { if (!changing) LayoutChanged(); };
            foreach (var id in new[] {"Trim","Transparent"}) El<CheckBox>(id).Click += delegate { LayoutChanged(); };
            foreach (var id in new[] {"WidthMm","MarginMm"}) El<TextBox>(id).TextChanged += delegate { Preview(); };
            var presets = El<Button>("WidthPresets");
            presets.Click += delegate {
                presets.ContextMenu.PlacementTarget = presets;
                presets.ContextMenu.Placement = System.Windows.Controls.Primitives.PlacementMode.Bottom;
                presets.ContextMenu.IsOpen = true;
            };
            foreach (MenuItem preset in presets.ContextMenu.Items)
                preset.Click += delegate(object sender, RoutedEventArgs e) { El<TextBox>("WidthMm").Text = (string)((MenuItem)sender).Tag; };
            El<DataGrid>("Queue").SelectionChanged += delegate { Preview(); };
            El<Button>("Add").Click += delegate {
                var dialog = new OpenFileDialog { Multiselect = true, Title = "选择要转换的文件",
                    Filter = "支持的图片|" + string.Join(";", Allowed[mode.SelectedIndex].Select(x => "*" + x)) };
                if (dialog.ShowDialog(window) == true) AddFiles(dialog.FileNames);
            };
            El<Button>("Clear").Click += delegate { Items.Clear(); summary.Text = ""; Refresh(); };
            El<Button>("AddFolder").Click += delegate {
                using (var picker = new Forms.FolderBrowserDialog {Description = "选择要加入列表的文件夹"})
                    if (picker.ShowDialog(new WindowOwner(window)) == Forms.DialogResult.OK) AddFiles(new[] {picker.SelectedPath});
            };
            El<Button>("Browse").Click += delegate {
                using (var picker = new Forms.FolderBrowserDialog {Description = "选择转换文件的保存目录", SelectedPath = folder.Text})
                    if (picker.ShowDialog(new WindowOwner(window)) == Forms.DialogResult.OK) folder.Text = picker.SelectedPath;
            };
            El<Button>("Start").Click += delegate { Run(false); };
            El<Button>("Retry").Click += delegate { Run(true); };
            El<Button>("Cancel").Click += delegate { Stop(); };
            shell.Closing += delegate(object sender, CancelEventArgs e) {
                if (active != null) { e.Cancel = true; closeAfter = true; Stop(); }
                CancelPreview();
            };
            shell.PreviewDragOver += delegate(object sender, DragEventArgs e) {
                e.Effects = active == null && e.Data.GetDataPresent(DataFormats.FileDrop) ? DragDropEffects.Copy : DragDropEffects.None;
                e.Handled = true;
            };
            shell.PreviewDrop += delegate(object sender, DragEventArgs e) {
                var paths = e.Data.GetData(DataFormats.FileDrop) as string[];
                if (paths != null && active == null) AddFiles(paths);
                e.Handled = true;
            };
            Configure();
        }

        sealed class WindowOwner : Forms.IWin32Window
        {
            public IntPtr Handle { get; private set; }
            public WindowOwner(Window w) { Handle = new System.Windows.Interop.WindowInteropHelper(w).Handle; }
        }

        void Configure()
        {
            changing = true;
            format.ItemsSource = Labels[mode.SelectedIndex];
            format.SelectedIndex = 0;
            DpiOptions.Populate(dpi, DpiKey, Exporting ? null : "沿用原图");
            El<DataGrid>("Queue").ItemsSource = Items;
            if (Items.Count > 0) El<DataGrid>("Queue").SelectedIndex = 0;
            changing = false; LayoutChanged();
            summary.Text = ""; progress.Visibility = Visibility.Collapsed; Refresh();
        }

        void LayoutChanged()
        {
            bool trim = Exporting && El<CheckBox>("Trim").IsChecked == true;
            El<CheckBox>("Trim").IsEnabled = Exporting;
            El<TextBox>("MarginMm").IsEnabled = trim;
            El<CheckBox>("Transparent").IsEnabled = Exporting && Extension == "png";
            dpi.IsEnabled = !PhysicalSize;
            dpi.Visibility = PhysicalSize ? Visibility.Collapsed : Visibility.Visible;
            El<TextBlock>("SizeMode").Visibility = PhysicalSize ? Visibility.Visible : Visibility.Collapsed;
            string codec = ImageOutput.Codec(Extension);
            El<TextBlock>("Hint").Text = codec == "jpg" ? "JPG 和 JPEG 编码相同，均为有损压缩，透明处铺白。多页取首页。保留细节可选 TIFF 或 PNG。" :
                codec == "emf" || codec == "wmf" ? "输出为含位图的 Windows 图元文件，透明处铺白。文档按 DPI 渲染，不保留可编辑的矢量路径。" :
                codec == "gif" ? "仅输出静态 GIF，最多 256 色，透明处铺白。多页或动画只取第一张。" :
                codec == "webp" ? "输出静态 WebP，采用无损压缩。多页或动画只取第一张。" :
                Extension == "epsi" ? "输出含单色预览的 EPSI 文件，文档尽量保留矢量路径。多页取首页。" :
                codec == "tif" ? "TIF 和 TIFF 均使用无损压缩。文档按 DPI 栅格化，多页取首页。位图未设目标宽度时保留原像素尺寸。" :
                Exporting ? (PhysicalSize ? "按物理尺寸输出，尽量保留矢量路径。位图按原像素嵌入，不会自动转为矢量路径。多页取首页。" :
                "支持混合格式和裁白边。位图未设宽度时保留原始像素。多页文件取首页。") : mode.SelectedIndex == 1 ?
                "支持位图、PDF 和 SVG。位图保留原始像素，文档取首页。" :
                "支持 PNG、JPEG、TIFF、BMP、GIF、静态 WebP、EMF、WMF 互转。多帧取首帧。";
            Preview();
        }

        static double Millimeters(string text, string label, bool optional)
        {
            if (optional && string.IsNullOrWhiteSpace(text)) return 0;
            double n;
            if (!double.TryParse(text, out n) || double.IsNaN(n) || double.IsInfinity(n) || n < 0 || (optional && n == 0))
                throw new InvalidDataException("请输入有效的" + label + "（毫米）。");
            return n;
        }

        ExportOptions Options()
        {
            bool trim = Exporting && El<CheckBox>("Trim").IsChecked == true;
            return new ExportOptions {Extension = Extension, Dpi = PhysicalSize ? 0 : DpiOptions.Value(dpi), Trim = trim,
                WidthMm = Millimeters(El<TextBox>("WidthMm").Text, "目标宽度", true),
                MarginMm = trim ? Millimeters(El<TextBox>("MarginMm").Text, "四周留白", false) : 0,
                Transparent = Exporting && Extension == "png" && El<CheckBox>("Transparent").IsChecked == true};
        }

        void CancelPreview() { if (previewJob != null) { previewJob.Cancel(); previewJob = null; } }

        async void Preview()
        {
            if (changing) return;
            CancelPreview();
            var item = El<DataGrid>("Queue").SelectedItem as ConversionItem;
            var description = El<TextBlock>("Dimensions");
            El<Image>("Thumbnail").Source = null; El<Rectangle>("CropBox").Visibility = Visibility.Collapsed;
            if (item == null) { description.Text = "选中文件查看导出尺寸"; return; }
            var job = previewJob = new CancellationTokenSource(); var token = job.Token;
            description.Text = "正在计算尺寸…";
            try
            {
                var options = Options();
                await Task.Delay(160, token);
                var plan = await Task.Run(() => ImageConversion.Inspect(item.Path, options, token), token);
                if (previewJob != job) return;
                description.Text = string.Format("{0:0.##} × {1:0.##} mm", plan.WidthPt * 25.4 / 72, plan.HeightPt * 25.4 / 72) +
                    (options.DocumentOutput && FigureFiles.Document(item.Path)
                        ? "\n" + options.Extension.ToUpperInvariant() : string.Format("\n{0} × {1} px", plan.PixelsX, plan.PixelsY));
                var bounds = Rect.Union(plan.Original, plan.Frame);
                double factor = Math.Min(360 / bounds.Width, 260 / bounds.Height);
                var canvas = El<Canvas>("PreviewCanvas");
                bool alpha = options.Transparent || (!FigureFiles.Document(item.Path) && (options.Extension == "png" || options.Codec == "tif" || options.Extension == "webp"));
                canvas.Background = alpha ? checkerboard : Brushes.White;
                canvas.Width = bounds.Width * factor + 6; canvas.Height = bounds.Height * factor + 6;
                var thumb = El<Image>("Thumbnail"); thumb.Source = plan.Thumbnail;
                Place(thumb, plan.Original, bounds, factor);
                var outline = El<Rectangle>("CropBox"); Place(outline, plan.Frame, bounds, factor);
                outline.Visibility = options.Trim ? Visibility.Visible : Visibility.Collapsed;
            }
            catch (OperationCanceledException) { }
            catch (Exception ex) { if (previewJob == job) description.Text = ex.Message; }
            finally { if (previewJob == job) previewJob = null; job.Dispose(); }
        }

        static void Place(FrameworkElement element, Rect rect, Rect bounds, double factor)
        {
            element.Width = rect.Width * factor; element.Height = rect.Height * factor;
            Canvas.SetLeft(element, 3 + (rect.X - bounds.X) * factor);
            Canvas.SetTop(element, 3 + (bounds.Bottom - rect.Bottom) * factor);
        }

        void Refresh()
        {
            bool idle = active == null;
            El<TextBlock>("Count").Text = "文件列表（" + Items.Count + "）";
            El<TextBlock>("Empty").Visibility = Items.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
            El<FrameworkElement>("Options").IsEnabled = El<FrameworkElement>("Destination").IsEnabled = El<FrameworkElement>("LayoutOptions").IsEnabled = idle;
            El<Button>("Add").IsEnabled = El<Button>("AddFolder").IsEnabled = idle;
            El<CheckBox>("Recursive").IsEnabled = El<CheckBox>("Preserve").IsEnabled = idle;
            El<Button>("Retry").IsEnabled = idle && Items.Any(i => i.State == "失败");
            El<Button>("Start").IsEnabled = El<Button>("Clear").IsEnabled = idle && Items.Count > 0;
            El<Button>("Cancel").Visibility = idle ? Visibility.Collapsed : Visibility.Visible;
            El<Button>("Cancel").IsEnabled = !idle && !active.IsCancellationRequested;
        }

        async void AddFiles(string[] paths)
        {
            if (active != null) return;
            var known = new HashSet<string>(Items.Select(i => i.Path), StringComparer.OrdinalIgnoreCase);
            var allowed = Allowed[mode.SelectedIndex];
            var result = new List<ConversionItem>();
            var folderLocations = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
            int ignored = 0;
            var scan = new CancellationTokenSource();
            bool recursive = El<CheckBox>("Recursive").IsChecked == true;
            string excluded = folder.Text.Trim();
            Action scanFiles = delegate
            {
                Action<string,string> add = (p, rel) => {
                    if (!allowed.Contains(Path.GetExtension(p), StringComparer.OrdinalIgnoreCase)) return;
                    string full = Path.GetFullPath(p);
                    if (known.Add(full)) result.Add(new ConversionItem(full, rel));
                    if (rel.Length > 0 && !folderLocations.ContainsKey(full)) folderLocations.Add(full, rel);
                };
                foreach (var p in paths)
                {
                    scan.Token.ThrowIfCancellationRequested();
                    if (File.Exists(p)) { if (!allowed.Contains(Path.GetExtension(p), StringComparer.OrdinalIgnoreCase)) ignored++; else add(p, ""); continue; }
                    if (!Directory.Exists(p)) { ignored++; continue; }
                    var root = new DirectoryInfo(p);
                    var stack = new Stack<KeyValuePair<DirectoryInfo,string>>();
                    stack.Push(new KeyValuePair<DirectoryInfo,string>(root, root.Parent == null ? "" : root.Name));
                    while (stack.Count != 0)
                    {
                        scan.Token.ThrowIfCancellationRequested();
                        var entry = stack.Pop();
                        try
                        {
                            foreach (var f in entry.Key.EnumerateFiles()) { scan.Token.ThrowIfCancellationRequested(); add(f.FullName, entry.Value); }
                            if (recursive) foreach (var child in entry.Key.EnumerateDirectories())
                                if ((child.Attributes & FileAttributes.ReparsePoint) == 0 && !string.Equals(child.FullName.TrimEnd('\\'), excluded.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase))
                                    stack.Push(new KeyValuePair<DirectoryInfo,string>(child, Path.Combine(entry.Value, child.Name)));
                        }
                        catch (UnauthorizedAccessException) { ignored++; }
                        catch (IOException) { ignored++; }
                    }
                }
            };
            try
            {
                if (paths.Length > 20 || paths.Any(Directory.Exists))
                {
                    active = scan; Refresh(); summary.Text = "正在读取文件夹…"; await Task.Run(scanFiles, scan.Token);
                }
                else scanFiles();
                scan.Token.ThrowIfCancellationRequested();
                var grid = El<DataGrid>("Queue");
                int selectedIndex = grid.SelectedIndex;
                Items.Append(result);
                if (selectedIndex >= 0 && grid.SelectedIndex < 0) grid.SelectedIndex = selectedIndex;
                foreach (var item in Items)
                {
                    string rel;
                    if (item.Subdirectory.Length == 0 && folderLocations.TryGetValue(item.Path, out rel)) item.Subdirectory = rel;
                }
                if (El<DataGrid>("Queue").SelectedIndex < 0 && Items.Count != 0) El<DataGrid>("Queue").SelectedIndex = 0;
                summary.Text = ignored > 0 ? "已略过 " + ignored + " 个不支持或无法读取的项目。" : "";
            }
            catch (OperationCanceledException) { summary.Text = "已取消添加文件夹。"; }
            catch (Exception ex) { summary.Text = ex.Message; }
            finally
            {
                if (active == scan) active = null;
                scan.Dispose(); Refresh(); if (closeAfter) window.Close();
            }
        }

        void Stop()
        {
            if (active != null) { active.Cancel(); El<Button>("Cancel").IsEnabled = false; summary.Text = "正在取消…"; }
        }

        async void Run(bool failedOnly)
        {
            if (active != null || Items.Count == 0) return;
            string destination; ExportOptions options;
            try
            {
                if (!Path.IsPathRooted(folder.Text.Trim())) throw new IOException("请选择完整的输出目录。");
                options = Options();
                destination = Path.GetFullPath(folder.Text.Trim()); Directory.CreateDirectory(destination);
            }
            catch (Exception ex) { summary.Text = ex.Message; return; }
            var pendingItems = Items.Where(i => !failedOnly || i.State == "失败").ToList();
            bool preserve = El<CheckBox>("Preserve").IsChecked == true;
            var tokenSource = active = new CancellationTokenSource();
            var token = tokenSource.Token;
            int success = 0, failed = 0;
            foreach (var item in pendingItems) item.Set("待转换", "");
            progress.Maximum = pendingItems.Count; progress.Value = 0; progress.Visibility = Visibility.Visible;
            Refresh();
            try
            {
                int cursor = 0;
                var queue = pendingItems.GroupBy(i => Path.Combine(preserve ? i.Subdirectory : "", Path.GetFileNameWithoutExtension(i.Path)),
                    StringComparer.OrdinalIgnoreCase).ToList();
                bool parallel = Environment.ProcessorCount >= 4 && options.Dpi <= 600 && queue.Count > 1;
                int running = 0;
                Action report = delegate {
                    summary.Text = (parallel ? "并行转换" : "逐个转换") + " · 运行中 " + running +
                        " · 已完成 " + (success + failed) + " / " + pendingItems.Count;
                };
                // UI continuations own the cursor and counters. Same-name items keep their original order.
                Func<Task> worker = async delegate
                {
                    while (cursor < queue.Count && !token.IsCancellationRequested)
                    {
                        foreach (var item in queue[cursor++])
                        {
                            if (token.IsCancellationRequested) return;
                            item.Set("转换中", "");
                            running++; report();
                            try
                            {
                                string outputFolder = preserve ? Path.Combine(destination, item.Subdirectory) : destination;
                                string path = await Task.Run(() => ImageConversion.ConvertWithOptions(item.Path, outputFolder, options, token), token);
                                item.Set("成功", path); success++;
                            }
                            catch (OperationCanceledException) { item.Set("已取消", ""); return; }
                            catch (Exception ex) { item.Set("失败", ex.Message); failed++; }
                            finally { running--; report(); }
                            progress.Value = success + failed;
                        }
                    }
                };
                if (parallel) await Task.WhenAll(worker(), worker());
                else await worker();
                if (token.IsCancellationRequested)
                    foreach (var pending in pendingItems.Where(i => i.State == "待转换")) pending.Set("已取消", "");
                summary.Text = (token.IsCancellationRequested ? "已取消" : "转换完成") + " · 成功 " + success + "，失败 " + failed;
            }
            finally
            {
                active = null; tokenSource.Dispose(); Refresh();
                if (closeAfter) window.Close();
            }
        }
    }
}
