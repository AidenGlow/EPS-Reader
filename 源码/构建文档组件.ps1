param([Parameter(Mandatory)][string]$OutputDir)
$ErrorActionPreference = 'Stop'
$build = Join-Path $OutputDir 'build'
$dist = Join-Path $OutputDir 'dist'
$excluded = @('PIL','numpy','pandas','scipy','matplotlib','fontTools','tkinter','IPython','pytest','setuptools','cv2','torch','lxml','notebook','sklearn','cryptography')
$arguments = foreach ($name in $excluded) { '--exclude-module', $name }
& python -m PyInstaller --noconfirm --log-level ERROR --noupx --onedir --name FigureTools --distpath $dist --workpath $build --specpath $OutputDir @arguments (Join-Path $PSScriptRoot 'figure_tools.py')
if ($LASTEXITCODE -ne 0) { throw 'PDF / SVG 组件构建失败' }
$package = Join-Path $dist 'FigureTools'
& python -c 'import sys, shutil, pathlib; shutil.copyfile(pathlib.Path(sys.base_prefix) / "LICENSE.txt", sys.argv[1])' (Join-Path $package 'Python-LICENSE.txt')
if ($LASTEXITCODE -ne 0) { throw '无法复制 Python 许可文件' }
Copy-Item -LiteralPath (Join-Path (Split-Path $PSScriptRoot) 'Ghostscript\AGPL-3.0.txt') -Destination (Join-Path $package 'AGPL-3.0.txt')
[IO.Compression.ZipFile]::CreateFromDirectory($package, (Join-Path $OutputDir 'Figures.zip'))
