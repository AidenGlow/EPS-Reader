// SPDX-License-Identifier: AGPL-3.0-only
import {ext} from './graphics.js'
import {canReplay,frame} from './emf.js'
const loaded=new Map()
function script(src) {
  if(!loaded.has(src))loaded.set(src,new Promise((ok,no)=>{
    const el=document.createElement('script')
    el.src=src;el.onload=ok;el.onerror=()=>{loaded.delete(src);no(Error('渲染模块加载失败'))}
    document.head.append(el)
  }))
  return loaded.get(src)
}
// Parse inert XML, disallow external resources, HTML, animation, event handlers and active content.
export async function svgPDF(file){
  if(file.size>12*1024**2)throw Error('SVG 过大，请改用 PNG 输出')
  const root=new DOMParser().parseFromString(await file.text(),'image/svg+xml').documentElement
  if(root.localName!=='svg')throw Error('SVG 解析失败')
  const all=[root,...root.querySelectorAll('*')]
  if(all.length>60000)throw Error('SVG 对象过多')
  for(const el of all){
    if(el.namespaceURI!=='http://www.w3.org/2000/svg'||/^(?:script|foreignObject|iframe|animate.*|set|audio|video|discard|handler|a)$/i.test(el.localName)){
      if(el===root)throw Error('SVG 缺少命名空间')
      if(el.localName==='a')el.replaceWith(...el.childNodes)
      else el.remove()
      continue
    }
    if(el.localName==='style'&&/[@\\]|url\s*\(/i.test(el.textContent))el.remove()
    for(const attr of [...el.attributes]){
      const value=attr.value.trim()
      if(/^on|^base$|^src/i.test(attr.localName)||
        (/^href$/i.test(attr.localName)&&!/^#[\w.:-]+$/.test(value)&&!(el.localName==='image'&&/^data:image\/(png|jpeg);base64,[a-z0-9+/=\s]+$/i.test(value)))||
        /url\s*\((?!\s*#[\w.:-]+\s*\))|@import|\\/i.test(value))el.removeAttributeNode(attr)
    }
    if(el.localName==='image'&&!el.hasAttribute('href')&&!el.hasAttribute('xlink:href'))el.remove()
  }
  const vb=root.viewBox.baseVal
  function points(key,base){
    const [,n,unit]=root.getAttribute(key)?.match(/^([\d.]+)(px|mm|cm|pt|in|pc)?$/)||[]
    return n?Number(n)*({pt:1,mm:72/25.4,cm:72/2.54,in:72,pc:12}[unit]||.75):base*.75
  }
  const w=points('width',vb.width||300),h=points('height',vb.height||150)
  if(!(w>0&&h>0&&Math.max(w,h)<=14400))throw Error('SVG 页面尺寸无效')
  if(!vb.width)root.setAttribute('viewBox','0 0 '+w/.75+' '+h/.75)
  root.setAttribute('width',w);root.setAttribute('height',h)
  await script('./vendor/jspdf/jspdf.umd.min.js')
  await script('./vendor/svg2pdf/svg2pdf.umd.min.js')
  const pdf=new window.jspdf.jsPDF({unit:'pt',format:[w,h],orientation:w>h?'l':'p',putOnlyUsedFonts:true})
  await pdf.svg(root,{width:w,height:h,loadExternalStyleSheets:false})
  return new File([pdf.output('arraybuffer')],'source.pdf',{type:'application/pdf'})
}
export async function metafile(file){
  const raw=await file.arrayBuffer(),v=new DataView(raw),emf=ext(file)==='emf'
  if(emf&&canReplay(v))return file
  const place=!emf&&v.getUint32(0,true)===0x9ac6cdd7
  const range=(p,q)=>Math.abs(emf?v.getInt32(p,true)-v.getInt32(q,true):v.getInt16(p,true)-v.getInt16(q,true))
  const w=emf?range(16,8):place?range(10,6):1024
  const h=emf?range(20,12):place?range(12,8):768
  if(!(w&&h&&w*h<=100e6))throw Error('图元尺寸无效')
  // Recognize the single DIB record layout produced by this application.
  const inch=place?v.getUint16(14,true):0
  if(place&&!inch)throw Error('WMF 每英寸单位数无效')
  const box=emf?frame(v):place?{mmW:w*25.4/inch,mmH:h*25.4/inch}:null
  // Desktop files have an extra SETWINDOWORG record before SETWINDOWEXT.
  const off=emf?168:place&&raw.byteLength>88&&v.getUint16(64,true)===0xf43?88:78
  if(raw.byteLength>off+40&&v.getUint32(off,true)===40&&
      (emf?v.getUint32(88,true)===81:place&&v.getUint16(off-24,true)===0xf43)){
    const head=new DataView(new ArrayBuffer(14))
    head.setUint16(0,0x4d42,true);head.setUint32(2,14+raw.byteLength-off,true);head.setUint32(10,54,true)
    const dib=new File([head.buffer,raw.slice(off)],'input.bmp',{type:'image/bmp'})
    if(box)dib.physical={w:box.mmW*72/25.4,h:box.mmH*72/25.4,vector:true,pages:1}
    return dib
  }
  const name=emf?'EMFJS':'WMFJS'
  await script('./vendor/rtf/'+name+'.bundle.min.js')
  const lib=window[name]
  lib.loggingEnabled(false)
  const svg=new lib.Renderer(raw).render({width:w+'px',height:h+'px',wExt:w,hExt:h,xExt:w,yExt:h,mapMode:8})
  if(box){
    svg.setAttribute('width',box.mmW+'mm')
    svg.setAttribute('height',box.mmH+'mm')
    svg.setAttribute('viewBox',emf?[box.x,box.y,box.width,box.height].join(' '):'0 0 '+w+' '+h)
  }
  if(!svg.querySelector('image,path,text,rect,circle,ellipse,line,polyline,polygon'))throw Error('暂不支持该图元记录，请使用桌面版')
  return new File([new XMLSerializer().serializeToString(svg)],'input.svg',{type:'image/svg+xml'})
}
