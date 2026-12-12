// SPDX-License-Identifier: AGPL-3.0-only
import {ext,dimensions,previewScale,marks,full} from './graphics.js'
import {encode} from './encode.js'

const notice = text => postMessage({text})
const mupdf = async () => (await import('./vendor/mupdf/mupdf.js')).default
const LARGE='图片过大，请降低 DPI、缩小选区或使用 Windows 版'
function check(w,h,limit=24e6) {
  if(!(w>0&&h>0&&w*h<=limit&&Math.max(w,h)<=16384)) throw Error(LARGE)
}
async function gs(data,toPDF) {
  notice('正在本机加载 Ghostscript 并处理 '+(toPDF?'EPS':'PDF')+'…')
  const load=(await import('./vendor/gs/gs.js')).default
  const mod=await load({noInitialRun:true,print:()=>{},printErr:()=>{}})
  if(toPDF && data.length>12 && data[0]===197 && data[1]===208 && data[2]===211 && data[3]===198) {
    const header=new DataView(data.buffer,data.byteOffset), offset=header.getUint32(4,true)
    data=data.subarray(offset,offset+header.getUint32(8,true))
  }
  // Only constant names enter the private, short-lived Emscripten filesystem.
  mod.FS.writeFile('source',data)
  const result=mod.callMain(['-q','-dSAFER','-dBATCH','-dNOPAUSE','-dFirstPage=1','-dLastPage=1',
    '-dAutoRotatePages=/None',...(toPDF?['-dEPSCrop','-sDEVICE=pdfwrite']:['-sDEVICE=eps2write']),
    '-sOutputFile=dest','-f','source'])
  if(result) throw Error('Ghostscript 转换失败，请检查源文件及字体')
  const out=mod.FS.readFile('dest')
  if(!out.length) throw Error('未生成有效页面')
  return out
}
function inspect(page,meta) {
  try {
    const text=page.toStructuredText('preserve-images')
    let images=0, small=Infinity, res=Infinity
    const fonts=new Set()
    text.walk({
      onChar(c,origin,font,size){if(size>0) small=Math.min(small,size);fonts.add(font.getName())},
      onImageBlock(box,m,image){
        images++
        res=Math.min(res,72*image.getWidth()/Math.hypot(m[0],m[1]),72*image.getHeight()/Math.hypot(m[2],m[3]))
      }
    })
    Object.assign(meta,{images,fonts:[...fonts].slice(0,6).join('、'),small,res})
    text.destroy()
  } catch { /* The page can still be rendered without structured text. */ }
}
async function open(file,index,preview,svg) {
  const type=ext(file)
  if(['eps','pdf','tif','tiff'].includes(type)) {
    let data=new Uint8Array(await file.arrayBuffer())
    if(type==='eps') data=await gs(data,true)
    notice('正在本机解析页面…')
    const m=await mupdf()
    const tiff=type.startsWith('tif')
    const doc=m.Document.openDocument(data,tiff?'input.tif':'input.pdf')
    if(doc.needsPassword()) throw Error('请先在本机解除 PDF 密码保护')
    const page=doc.loadPage(index),[x,y,r,b]=page.getBounds()
    const meta={w:r-x,h:b-y,vector:!tiff,pages:tiff?1:doc.countPages()}
    if(tiff) {
      const image=new m.Image(data)
      meta.w=image.getWidth();meta.h=image.getHeight()
      check(meta.w,meta.h,48e6)
    } else if(preview) inspect(page,meta)
    if(!(r>x&&b>y)) throw Error('无效页面尺寸')
    return {meta,draw(device,w,h,area){
      const sx=w/area[2], sy=h/area[3], ax=sx/(r-x), ay=sy/(b-y)
      page.run(device,[ax,0,0,ay,-x*ax-area[0]*sx,-y*ay-area[1]*sy])
    }}
  }
  const bitmap=svg?.bitmap || await createImageBitmap(file)
  const meta=svg?.meta || {vector:false,w:bitmap.width,h:bitmap.height,pages:1}
  check(bitmap.width,bitmap.height,48e6)
  return {meta,bitmap}
}
function render(source,w,h,area,m,alpha) {
  const canvas=new OffscreenCanvas(w,h), ctx=canvas.getContext('2d',{willReadFrequently:true})
  if(!alpha){ctx.fillStyle='white';ctx.fillRect(0,0,w,h)}
  if(source.bitmap) {
    const {width,height}=source.bitmap
    ctx.drawImage(source.bitmap,area[0]*width,area[1]*height,area[2]*width,area[3]*height,0,0,w,h)
    source.bitmap.close()
  } else {
    const pix=new m.Pixmap(m.ColorSpace.DeviceRGB,[0,0,w,h],true)
    pix.clear(255)
    const dev=new m.DrawDevice(m.Matrix.identity,pix)
    source.draw(dev,w,h,area)
    dev.close()
    const img=ctx.createImageData(w,h)
    img.data.set(pix.getPixels())
    ctx.putImageData(img,0,0)
    dev.destroy();pix.destroy()
  }
  return canvas
}
async function documentOutput(source,canvas,w,h,area,fmt,dpi) {
  const m=await mupdf()
  const width=canvas?w*72/dpi:source.meta.w*area[2]
  const height=canvas?h*72/dpi:source.meta.h*area[3]
  const buf=new m.Buffer()
  const writer=new m.DocumentWriter(buf,fmt==='svg'?'svg':'pdf','')
  const dev=writer.beginPage([0,0,width,height])
  if(canvas) {
    const png=await canvas.convertToBlob({type:'image/png'})
    dev.fillImage(new m.Image(new Uint8Array(await png.arrayBuffer())),[width,0,0,height,0,0],1)
  } else source.draw(dev,width,height,area)
  writer.endPage()
  writer.close()
  const data=buf.asUint8Array().slice()
  if(fmt==='svg') {
    // MuPDF emits point coordinates but omits units on the outer SVG dimensions.
    const stop=data.indexOf(62)+1
    if(!stop || stop>4096)throw Error('SVG 页面头无效')
    const root=new TextDecoder().decode(data.subarray(0,stop))
    const header=new TextEncoder().encode(root.replace(/ (width|height)="([^"]+)"/g,' $1="$2pt"'))
    const out=new Uint8Array(header.length+data.length-stop)
    out.set(header);out.set(data.subarray(stop),header.length)
    return out
  }
  return fmt==='eps'?gs(data,false):data
}
function highlight(canvas,ref) {
  const {width:w,height:h}=canvas
  const ctx=canvas.getContext('2d'), a=ctx.getImageData(0,0,w,h), b=ref.getContext('2d').getImageData(0,0,w,h).data
  let changed=0
  const rgb=a.data
  for(let i=0;i<b.length;i+=4){
    if(Math.abs(rgb[i]-b[i])>30||Math.abs(rgb[i+1]-b[i+1])>30||Math.abs(rgb[i+2]-b[i+2])>30){
      rgb[i]=242;rgb[i+1]=32;rgb[i+2]=73;changed++
    } else for(let j=i;j<i+3;j++) rgb[j]=rgb[j]*.62+96
  }
  ctx.putImageData(a,0,0)
  return changed/(w*h)
}
async function run({file,index=0,svg,ref,refSvg,fmt,dpi,area=full,shapes=[],zip}) {
  if(zip) {
    const {zipSync}=await import('./vendor/fflate/browser.js')
    return {bytes:zipSync(zip,{level:0})}
  }
  const source=await open(file,index,!fmt,svg), {meta}=source
  let [w,h]=dimensions(meta,dpi,area)
  const docOut=['pdf','svg','eps'].includes(fmt)
  if(docOut && meta.vector && !source.bitmap && !ref && !shapes.length)
    return {bytes:await documentOutput(source,null,w,h,area,fmt,dpi)}
  if(!fmt) {
    const factor=previewScale(w,h)
    w=Math.max(1,Math.floor(w*factor));h=Math.max(1,Math.floor(h*factor))
    if(meta.vector) meta.previewDpi=dpi*factor
  }
  check(w,h)
  const canvas=render(source,w,h,area,source.draw?await mupdf():null,!ref&&['png','webp'].includes(fmt))
  if(ref) {
    const other=await open(ref,0,false,refSvg)
    meta.diff=highlight(canvas,render(other,w,h,area,other.draw?await mupdf():null,false))
  }
  if(!fmt) return {meta,bitmap:canvas.transferToImageBitmap()}
  marks(canvas.getContext('2d'),shapes,area)
  const bytes=docOut?await documentOutput(source,canvas,w,h,area,fmt,dpi):await encode(canvas,fmt,dpi)
  return {bytes}
}
onmessage=async e=>{
  try {
    const result=await run(e.data)
    postMessage(result,[result.bitmap || result.bytes.buffer])
  } catch(error) {
    postMessage({error:error.message || '无法解码此文件'})
  }
}
