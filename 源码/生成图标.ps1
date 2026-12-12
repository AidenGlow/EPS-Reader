# 在 Windows 上用 pwsh -STA -File .\生成图标.ps1 从矢量标记生成多分辨率 ICO。
param([string]$PreviewDir)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore,PresentationFramework,WindowsBase
$design = [Windows.Markup.XamlReader]::Parse([IO.File]::ReadAllText((Join-Path $PSScriptRoot '图标.xaml')))
$design.Measure([Windows.Size]::new(256,256))
$design.Arrange([Windows.Rect]::new(0,0,256,256))
$design.UpdateLayout()
$sizes = @(16,20,24,32,40,48,64,96,128,256)
$frames = foreach ($size in $sizes) {
    $layer = [Windows.Media.DrawingVisual]::new()
    $dc = $layer.RenderOpen()
    $dc.DrawRectangle([Windows.Media.VisualBrush]::new($design), $null, [Windows.Rect]::new(0,0,$size,$size))
    $dc.Close()
    $bitmap = [Windows.Media.Imaging.RenderTargetBitmap]::new($size,$size,96,96,[Windows.Media.PixelFormats]::Pbgra32)
    $bitmap.Render($layer)
    $encoder = [Windows.Media.Imaging.PngBitmapEncoder]::new()
    $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
    $stream = [IO.MemoryStream]::new()
    try {
        $encoder.Save($stream)
        $data = $stream.ToArray()
        if ($PreviewDir) { [IO.File]::WriteAllBytes((Join-Path $PreviewDir "icon-$size.png"),$data) }
        [pscustomobject]@{Size=$size; Data=$data}
    } finally { $stream.Dispose() }
}
$writer = [IO.BinaryWriter]::new([IO.File]::Create((Join-Path $PSScriptRoot '阅读器.ico')))
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$frames.Count)
    $offset = 6 + 16 * $frames.Count
    foreach ($frame in $frames) {
        $writer.Write([byte]($frame.Size % 256))
        $writer.Write([byte]($frame.Size % 256))
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([uint32]$frame.Data.Length)
        $writer.Write([uint32]$offset)
        $offset += $frame.Data.Length
    }
    foreach ($frame in $frames) { $writer.Write([byte[]]$frame.Data) }
} finally { $writer.Dispose() }
