# 科研图阅网页版

[打开在线工作台](https://aidenglow.github.io/EPS-Reader/app/) · [完整网页源码](https://github.com/AidenGlow/EPS-Reader/tree/main/docs/app) · [AGPLv3](LICENSE)

网页工具的新增代码由 AidenGlow 按 GNU AGPL 第 3 版发布（AGPL-3.0-only），不提供担保。此授权仅适用于本目录新增的网页工具代码。桌面版、官网其他页面、已有图标和示例保留原有授权，依赖项见下文。

## 本地运行

在仓库根目录执行 `python -m http.server 8000 --bind 127.0.0.1 --directory docs`，用现代浏览器访问 <http://127.0.0.1:8000/app/>。无需 Node 构建或后端。直接双击 HTML 无法加载模块。正式部署使用 GitHub Pages 的 main 分支 /docs 目录，需提供 JavaScript 和 WebAssembly 的正确 MIME 类型。

## 处理范围

- EPS、EPSF、EPSI、PDF、静态 SVG、PNG、JPG / JPEG、TIF / TIFF、BMP、GIF、WebP。输出可选 EPS、PDF、SVG、PNG、JPG / JPEG、TIF / TIFF、BMP、GIF、WebP。浏览器需支持目标位图编码。多页 PDF 可翻页，批量取首页，TIFF 和动画取首帧。EMF、WMF 请使用桌面版。
- EPS 在独立 Worker 的内存文件系统中经 Ghostscript 转成 PDF。MuPDF 解析页面和部分文字、位图信息。EPS 字体统计反映转换结果。位图有效分辨率及字号只作参考。SVG 经浏览器的图片模式栅格化，不向 DOM 注入文件内容。
- PDF / EPS 转 PDF、EPS、SVG 时尽量保留矢量内容。矢量裁切可能保留框外对象。标注、对比、位图或 SVG 输入会转为栅格图，不提供位图描摹。导出面向 8 位屏幕图像，不保留专业色彩配置、全部元数据或原文件图层。GIF 限 256 色，WebP 与 JPEG 有损。
- 滚轮缩放，拖动平移，双击适应。标注和选区只对当前文件当前页有效。测距按页面或原像素估算。差异以当前页为基准，对照图首页按比例重映射到相同宽高，任一 RGB 通道差值超过 30 即高亮。预览和导出分辨率不同会造成边缘差异。
- 预览、导出分别支持 72、96、150、300、600、1200 DPI。位图不重采样，PNG、JPEG、TIFF、BMP 写入像素密度。预览限制 500 万像素、单边 6144。栅格导出限制 2400 万像素、单边 16384。SVG 解码检查整页。位图解码后限制 4800 万像素。高分辨率时可在 PDF 或 EPS 上先框选局部。

## 数据流与验证

浏览器按需从同源下载脚本、渲染引擎和示例。应用没有上传接口、分析脚本或用户图片持久化逻辑。文件通过 File API 和结构化克隆交给 Worker。网页不把文件名、内容或渲染结果放入网络请求。每项作业完成、失败或取消后均终止 Worker。切换文件会释放旧画布，清空时移除文件引用、缩略图和临时 URL。浏览器负责实际内存回收。下载文件及剪贴板内容由用户管理。

最多 40 个文件，每个 50 MiB。批量串行执行，结果合计上限 100 MiB，失败清单随 ZIP 返回。单个 Worker 最多运行 60 秒，整项操作最多 180 秒。这些限制不等同于浏览器进程的内存上限。仅打开可信文件。

复核时可在浏览器开发者工具的网络面板保留请求记录，试用 EPS 示例，选择本机多张图片，执行框选、差异导出和批量转换。检查 HTTP 请求只读取本站静态文件，清空后不再保留活动渲染 Worker。打开 640 × 420 pt 的示例，300 DPI 输出应为 2667 × 1750 px。

## 第三方组件与对应源码

下列文件按原 npm 包分发。可使用所列版本的 `npm pack` 取回上游包。各项目的源代码及构建脚本可从以下链接免费下载。

| 本目录文件 | 包、许可证与源码 |
| --- | --- |
| vendor/gs/gs.js、gs.wasm | [@okathira/ghostpdl-wasm 1.1.0](https://www.npmjs.com/package/@okathira/ghostpdl-wasm/v/1.1.0) · [AGPLv3](LICENSE) · [对应工作流及编译脚本](https://github.com/okathira-dev/ghostpdl-wasm/tree/a62b7d686b21cf88f6425b3e989d1062b9af4256) · [GhostPDL 对应源码](https://github.com/ArtifexSoftware/ghostpdl/tree/2d6e764c1f4a73520ed6de6dd3fa78ad30cd6a63) |
| vendor/mupdf/ 下的 JS 和 WASM | [mupdf 1.28.6](https://www.npmjs.com/package/mupdf/v/1.28.6) · [AGPLv3+](vendor/mupdf/LICENSE) · [对应源码及子模块](https://github.com/ArtifexSoftware/mupdf/tree/1.28.6) · [构建说明](https://github.com/ArtifexSoftware/mupdf/blob/1.28.6/platform/wasm/BUILDING.md) |
| vendor/fflate/browser.js | [fflate 0.8.2 源码](https://github.com/101arrowz/fflate/tree/v0.8.2) · [MIT](vendor/fflate/LICENSE) |
| vendor/gifenc/gifenc.esm.js | [gifenc 1.0.3，包内含 src](https://registry.npmjs.org/gifenc/-/gifenc-1.0.3.tgz) · [MIT](vendor/gifenc/LICENSE.md) |

重建渲染引擎时请使用上述版本、递归获取其子模块，按各自构建说明编译并将产物放入对应 vendor 子目录。网页自有脚本直接以可读源码运行。
