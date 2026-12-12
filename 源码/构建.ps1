param([string]$FiguresArchive)
$ErrorActionPreference = 'Stop'
$fx = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$refs = @('PresentationCore', 'PresentationFramework', 'WindowsBase') | ForEach-Object {
    '/reference:' + (Join-Path $fx "WPF\$_.dll")
}
$root = Split-Path $PSScriptRoot
$app = Join-Path $root '科研图阅.exe'
$tempDir = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('eps-reader-build-' + [guid]::NewGuid().ToString('N')))).FullName
try {
    if (!$FiguresArchive) {
        & (Join-Path $PSScriptRoot '构建文档组件.ps1') -OutputDir $tempDir
        $FiguresArchive = Join-Path $tempDir 'Figures.zip'
    }
    $archive = Join-Path $tempDir 'Runtime.zip'
    $zip = [IO.Compression.ZipFile]::Open($archive, 'Create')
    try {
        $assets = [ordered]@{}
        foreach ($name in @('gswin64c.exe', 'gsdll64.dll', 'AGPL-3.0.txt')) { $assets[$name] = Join-Path $root "Ghostscript\$name" }
        foreach ($name in @('cwebp.exe', 'dwebp.exe', 'COPYING.txt', 'PATENTS.txt')) { $assets[$name] = Join-Path $root "WebP\$name" }
        foreach ($name in @('msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll')) {
            $assets[$name] = Join-Path "$env:WINDIR\System32" $name
        }
        foreach ($file in Get-ChildItem -LiteralPath (Join-Path $root '示例') -File -Filter '*.eps') {
            $assets["示例/$($file.Name)"] = $file.FullName
        }
        $assets['使用说明.md'] = Join-Path $root '使用说明.md'
        foreach ($entry in $assets.GetEnumerator()) {
            $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $entry.Value, $entry.Key, [IO.Compression.CompressionLevel]::Optimal)
        }
    } finally { $zip.Dispose() }
    $exe = Join-Path $tempDir '科研图阅.exe'
    $icon = Join-Path $PSScriptRoot '阅读器.ico'
    $resources = @("/win32icon:$icon", "/resource:$icon,Reader.ico", "/resource:$archive,Runtime.zip")
    $resources += "/resource:${FiguresArchive},Figures.zip"
    foreach ($name in @('Theme.xaml', 'Reader.xaml', 'Batch.xaml', 'Compare.xaml','Quality.xaml','Settings.xaml')) { $resources += "/resource:$(Join-Path $PSScriptRoot $name),$name" }
    $refs += @('/reference:System.Net.Http.dll','/reference:System.Web.Extensions.dll')
    $code = Get-ChildItem -LiteralPath $PSScriptRoot -File -Filter '*.cs' | ForEach-Object { $_.FullName }
    & (Join-Path $fx 'csc.exe') /nologo /optimize+ /target:winexe /platform:x64 /codepage:65001 "/out:$exe" /reference:System.Xaml.dll /reference:System.Drawing.dll /reference:System.Windows.Forms.dll /reference:System.IO.Compression.dll /reference:System.Configuration.dll @resources @refs @code
    if ($LASTEXITCODE -ne 0) { throw "编译失败，退出码 $LASTEXITCODE" }
    Copy-Item -LiteralPath $exe -Destination $app -Force
    Write-Output $app
} finally {
    $parent = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
    if ([IO.Path]::GetDirectoryName($tempDir) -eq $parent -and [IO.Path]::GetFileName($tempDir) -match '^eps-reader-build-[0-9a-f]{32}$') {
        Remove-Item -LiteralPath $tempDir -Recurse -Force
    }
}
