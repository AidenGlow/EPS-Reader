# PowerShell 7 (STA), Windows x64. Uses only generated files and the packaged application.
param([string]$Application = (Join-Path (Split-Path $PSScriptRoot) '科研图阅.exe'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore,WindowsBase,System.Drawing
$assembly = [Reflection.Assembly]::LoadFrom((Resolve-Path -LiteralPath $Application).Path)
$converter = $assembly.GetType('EpsReader.ImageConversion', $true).GetMethod('ConvertFile')
$token = [Threading.CancellationToken]::None
$folder = Join-Path ([IO.Path]::GetTempPath()) ('reader-test-' + [Guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($folder) | Out-Null
try {
    # Two inches by one inch. Device bounds, preview DPI and output DPI are independent.
    $emf = Join-Path $folder 'sample.emf'
    $surface = [Drawing.Bitmap]::new(10,10)
    $context = [Drawing.Graphics]::FromImage($surface)
    $dc = $context.GetHdc()
    try {
        $frame = [Drawing.RectangleF]::new(0,0,50.8,25.4)
        $meta = [Drawing.Imaging.Metafile]::new($emf,$dc,$frame,[Drawing.Imaging.MetafileFrameUnit]::Millimeter,[Drawing.Imaging.EmfType]::EmfPlusDual)
        try {
            $g = [Drawing.Graphics]::FromImage($meta)
            try { $g.FillRectangle([Drawing.Brushes]::Red,0,0,1000,1000) } finally { $g.Dispose() }
        } finally { $meta.Dispose() }
    } finally {
        $context.ReleaseHdc($dc)
        $context.Dispose()
        $surface.Dispose()
    }
    $header = [IO.File]::ReadAllBytes($emf)
    $width = [BitConverter]::ToInt32($header,32) - [BitConverter]::ToInt32($header,24)
    $height = [BitConverter]::ToInt32($header,36) - [BitConverter]::ToInt32($header,28)
    foreach ($dpi in 72,300,600,1200) {
        foreach ($ext in 'png','tiff') {
            $target = $converter.Invoke($null,[object[]]@([string]$emf,[string]$folder,[string]$ext,[int]$dpi,$token))
            $image = [Drawing.Bitmap]::new($target)
            try {
                if ($image.Width -ne [Math]::Round($dpi*$width/2540.0,[MidpointRounding]::AwayFromZero) -or
                    $image.Height -ne [Math]::Round($dpi*$height/2540.0,[MidpointRounding]::AwayFromZero) -or
                    [Math]::Abs($image.HorizontalResolution-$dpi) -gt 0.1 -or
                    $image.GetPixel(5,5).R -lt 240 -or $image.GetPixel(5,5).G -gt 20) { throw "Invalid EMF conversion at $dpi DPI ($ext)" }
                Write-Output "$ext $dpi DPI $($image.Width) x $($image.Height)"
            } finally { $image.Dispose() }
        }
    }
    $inputPdf = Join-Path $folder 'input.pdf'
    & python -c "import sys,pymupdf as p; d=p.open(); d.new_page(width=240,height=120).insert_text((20,30),'ONE'); d.new_page(width=120,height=240).insert_text((20,30),'TWO'); d.save(sys.argv[1])" $inputPdf
    if ($LASTEXITCODE) { throw 'PDF fixture requires PyMuPDF' }
    $split = $assembly.GetType('EpsReader.Reader',$true).GetMethod('SplitPages',[Reflection.BindingFlags]'NonPublic,Static')
    $out = $split.Invoke($null,[object[]]@([string]$inputPdf,[string]$folder,$token))
    & python -c "import sys,pymupdf as p,pathlib; pages=sorted(pathlib.Path(sys.argv[1]).glob('*.pdf')); assert [p.open(f)[0].get_text().strip() for f in pages]==['ONE','TWO']" $out
    if ($LASTEXITCODE) { throw 'PDF page order or text changed' }
    Write-Output 'PDF split OK'
} finally {
    if ([IO.Path]::GetDirectoryName($folder) -eq [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath()) -and
        [IO.Path]::GetFileName($folder) -match '^reader-test-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $folder -Recurse -Force
    }
}
