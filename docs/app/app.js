// SPDX-License-Identifier: AGPL-3.0-only
import {formats,ext,dimensions,previewScale,marks,full} from './graphics.js'
const $=id=>document.getElementById(id)
const view=$('view'), image=$('image'), overlay=$('marks'), mode=$('mode'), compare=$('compare')
const entries=[], edits=[], urls=new Set()
let current=0,page=0,meta=null,task=null,toast,drag,scale=1,x=0,y=0,autoFit=true
const file=()=>entries[current]?.file
const ref=()=>entries[Number(compare.value)]?.file
const clamp=n=>Math.min(1,Math.max(0,n))
const mm=pt=>(pt*25.4/72).toFixed(2)
const error=s=>{throw new Error(s)}
const tick=() => new Promise(r=>setTimeout(r,0))
const dpiOptions=[72,96,150,300,600,1200]
for(const format of formats) {
  $('format').add(new Option(format,format.toLowerCase()))
  const tag=document.createElement('span')
  tag.textContent=format
  $('formats').append(tag)
}
$('format').value='png'
for(const key of ['dpi','resolution']) {
  for(const dpi of dpiOptions) $(key).add(new Option(dpi+' DPI',dpi))
  $(key).value=key==='dpi'?300:150
}
$('privacy').onclick=$('about').onclick=()=>$('help').showModal()
$('close').onclick=()=>$('help').close()
document.documentElement.classList.toggle('dark',matchMedia('(prefers-color-scheme: dark)').matches)
$('theme').onclick=()=>document.documentElement.classList.toggle('dark')
function message(text='',busy=false) {
  clearTimeout(toast)
  $('status').textContent=text
  $('notice').hidden=!text
  $('stop').hidden=!busy
  if(text&&!busy) toast=setTimeout(()=>message(),6500)
}
function controls(){
  for(const key of ['save','copy','fit','minus','plus','mode']) $(key).disabled=!meta||!!task
  $('copy').disabled ||= !navigator.clipboard?.write || !window.ClipboardItem
  $('batch').disabled=!!task||entries.length<2
  $('batchHint').hidden=entries.length<2
  $('prev').disabled=!!task||page<1
  $('next').disabled=!!task||!meta||page+1>=meta.pages
  $('undo').disabled=!!task||!edits.length
  compare.disabled=entries.length<2
  $('page').textContent=(page+1)+' / '+(meta?.pages||'–')
}
function cancel() {
  const old=task
  task=null
  old?.abort()
  drag=null
  message()
  controls()
}
$('stop').onclick=()=>{cancel();message('已取消，可点击文件重新预览')}
async function action(label,fn) {
  cancel()
  const ctrl=task=new AbortController()
  controls();message(label,true)
  const timer=setTimeout(()=>{if(task===ctrl){cancel();message('任务超时，请尝试较小的文件或降低 DPI')}},180000)
  try {
    const msg=await fn(ctrl.signal)
    if(task===ctrl) message(msg)
  } catch(e) {
    if(task===ctrl) message('处理失败 · '+(e.message||'请检查文件格式').slice(0,200))
  } finally {
    clearTimeout(timer)
    if(task===ctrl){task=null;controls()}
  }
}
function localURL(blob) {
  const url=URL.createObjectURL(blob)
  urls.add(url);return url
}
function revoke(url){URL.revokeObjectURL(url);urls.delete(url)}
// SVG is decoded in image mode only. Never attach user markup to the DOM.
async function decodeSVG(file,dpi,preview,signal) {
  if(!file||ext(file)!=='svg')return
  const url=localURL(new Blob([file],{type:'image/svg+xml'})), img=new Image()
  const abort=()=>img.removeAttribute('src')
  signal.addEventListener('abort',abort,{once:true})
  try {
    img.src=url
    await img.decode()
    signal.throwIfAborted()
    const meta={vector:true,w:img.naturalWidth*.75,h:img.naturalHeight*.75,pages:1}
    // naturalWidth rounds CSS pixels. Recover precise page units where provided.
    const header=await file.slice(0,16384).text()
    const root=header.match(/<svg\b[^>]*>/i)?.[0]||''
    const unit={pt:1,mm:72/25.4,cm:72/2.54,in:72,px:.75}
    for(const [,key,val,dim] of root.matchAll(/\s(width|height)\s*=\s*["']([\d.]+)(pt|mm|cm|in|px)["']/g)){
      const value=Number(val)*unit[dim]
      if(value>0&&Math.abs(value-meta[key[0]])<1)meta[key[0]]=value
    }
    signal.throwIfAborted()
    const [w,h]=dimensions(meta,dpi)
    const factor=preview?previewScale(w,h):1
    if(!preview&&(w*h>24e6||Math.max(w,h)>16384))error('SVG 整页过大，请降低 DPI')
    const canvas=document.createElement('canvas')
    canvas.width=Math.max(1,Math.floor(w*factor));canvas.height=Math.max(1,Math.floor(h*factor))
    canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height)
    return {bitmap:await createImageBitmap(canvas),meta}
  } finally {
    signal.removeEventListener('abort',abort);abort();revoke(url)
  }
}
async function job(opts,signal,prefix='') {
  signal.throwIfAborted()
  opts.svg=await decodeSVG(opts.file,opts.dpi,!opts.fmt,signal)
  opts.refSvg=await decodeSVG(opts.ref,opts.dpi,!opts.fmt,signal)
  signal.throwIfAborted()
  const worker=new Worker('./worker.js',{type:'module'})
  let abort,timer
  try {
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason)
      signal.addEventListener('abort',abort,{once:true})
      timer=setTimeout(()=>reject(Error('处理超时，请检查文件或网络')),60000)
      worker.onerror=e=>reject(Error(e.message||'渲染组件加载失败，请刷新页面'))
      worker.onmessage=({data})=>{
        if(data.text) message(prefix+data.text,true)
        else if(data.error) reject(Error(data.error))
        else resolve(data)
      }
      const transfers=[opts.svg?.bitmap,opts.refSvg?.bitmap].filter(Boolean)
      if(opts.zip) transfers.push(...Object.values(opts.zip).map(b=>b.buffer))
      worker.postMessage(opts,transfers)
    })
  } finally {
    worker.terminate();clearTimeout(timer);signal.removeEventListener('abort',abort)
  }
}
function list() {
  $('count').textContent=entries.length
  $('work').hidden=!entries.length;$('start').hidden=!!entries.length
  $('list').replaceChildren()
  compare.replaceChildren(new Option('差异对比','-1'))
  entries.forEach(({file,thumb},i)=>{
    const button=document.createElement('button'), text=document.createElement('span')
    button.title=text.textContent=file.name
    button.onclick=()=>select(i)
    button.classList.toggle('active',i===current)
    const icon=document.createElement(thumb?'img':'b')
    if(thumb){icon.src=thumb;icon.alt=''}
    else icon.textContent=ext(file).toUpperCase()
    button.append(icon,text)
    $('list').append(button)
    if(i!==current)compare.add(new Option('对比 · '+file.name,i))
  })
  $('list').children[current]?.scrollIntoView({block:'nearest',inline:'nearest'})
}
function reset() {
  cancel()
  entries.length=edits.length=0
  for(const url of urls)revoke(url)
  current=page=0
  blank();list()
  $('name').textContent=$('status').textContent=$('hint').textContent=''
}
$('clear').onclick=reset
window.addEventListener('pagehide',reset)
function blank(){
  meta=null
  $('paper').hidden=true
  image.width=overlay.width=1;image.height=overlay.height=1
  $('info').replaceChildren()
  $('estimate').textContent=$('details').textContent=''
  controls()
}
function add(files){
  const start=entries.length
  for(const f of files){
    if(entries.length===40)break
    if(!f.name.includes('.')||!formats.some(fmt=>fmt.toLowerCase()===ext(f))||f.size>50*1024**2)continue
    entries.push({file:f})
  }
  const count=entries.length-start
  if(!count)return message('未添加图片，请检查格式、大小（50 MiB）和数量（40 个）')
  select(start,0,count<files.length?'已跳过 '+(files.length-count)+' 个不支持或超限的文件':'')
}
for(const [cls,id] of [['open','files'],['folders','folder']]){
  document.querySelectorAll('.'+cls).forEach(b=>b.onclick=()=>$(id).click())
  $(id).onchange=e=>{add([...e.target.files]);e.target.value=''}
}
window.ondragover=e=>{e.preventDefault();document.body.classList.add('drag')}
window.ondragleave=e=>{if(!e.relatedTarget)document.body.classList.remove('drag')}
window.ondrop=e=>{e.preventDefault();document.body.classList.remove('drag');add([...e.dataTransfer.files])}
$('sample').onclick=()=>action('打开示例…',async signal=>{
  const r=await fetch('./sample.eps',{signal})
  if(!r.ok)error('示例暂时无法访问')
  const data=await r.blob()
  signal.throwIfAborted()
  add([new File([data],'频率响应.eps')])
})
function select(i,p=0,msg='') {
  current=i;page=p;edits.length=0;mode.value='pan'
  list();preview(msg)
}
$('prev').onclick=()=>select(current,page-1)
$('next').onclick=()=>select(current,page+1)
$('resolution').onchange=compare.onchange=()=>preview()
function preview(msg='') {
  const item=entries[current], reference=ref()
  blank()
  $('name').textContent=file().name
  $('hint').textContent='正在打开图片，首次使用需加载渲染组件'
  return action('本地渲染中…',async signal=>{
    try{
      const result=await job({file:file(),index:page,dpi:+$('resolution').value,ref:reference},signal)
      signal.throwIfAborted()
      meta=result.meta
      const b=result.bitmap
      image.width=overlay.width=b.width;image.height=overlay.height=b.height
      image.getContext('2d').drawImage(b,0,0);b.close()
      if(!reference&&!page&&!item.thumb){
        const t=document.createElement('canvas')
        t.width=96;t.height=72
        const ratio=Math.min(96/image.width,72/image.height)
        const w=image.width*ratio,h=image.height*ratio
        t.getContext('2d').drawImage(image,(96-w)/2,(72-h)/2,w,h)
        item.thumb=t.toDataURL()
        list()
      }
      $('paper').hidden=false
      fit();report();paint()
      return msg
    } finally {
      if(!signal.aborted&&!meta)$('hint').textContent='未生成预览，点击文件可重试'
    }
  })
}
function report() {
  const {w,h,vector,images,small,fonts,res,previewDpi,diff}=meta
  const row=(title,value)=>{
    const dt=document.createElement('dt'),dd=document.createElement('dd')
    dt.textContent=title;dd.textContent=value;$('info').append(dt,dd)
  }
  row('文件',ext(file()).toUpperCase()+' · '+(file().size/1024).toFixed(1)+' KiB')
  row(vector?'页面尺寸':'原始像素',vector?mm(w)+' × '+mm(h)+' mm':w+' × '+h+' px')
  if(previewDpi)row('实际预览',previewDpi.toFixed(1)+' DPI')
  if(images!=null)row('位图对象',images+' 个')
  if(Number.isFinite(res))row('最低位图分辨率','约 '+Math.round(res)+' DPI')
  if(Number.isFinite(small))row('最小字号','约 '+small.toFixed(1)+' pt')
  if(fonts)row('解析字体',fonts)
  if(diff!=null)row('预览差异',(diff*100).toFixed(2)+'%')
}
function transform(){
  const style=$('paper').style
  style.width=image.width+'px';style.height=image.height+'px'
  style.transform='translate('+x+'px,'+y+'px) scale('+scale+')'
  $('scale').textContent=Math.round(scale*100)+'%'
}
function fit(){
  if(!meta)return
  autoFit=true
  scale=Math.min((view.clientWidth-36)/image.width,(view.clientHeight-36)/image.height)
  x=(view.clientWidth-image.width*scale)/2;y=(view.clientHeight-image.height*scale)/2
  transform()
}
new ResizeObserver(()=>{if(autoFit)fit()}).observe(view)
function zoom(k,u=view.clientWidth/2,v=view.clientHeight/2){
  if(!meta)return
  autoFit=false
  const next=Math.max(.01,Math.min(64,scale*k))
  x=u-(u-x)*next/scale;y=v-(v-y)*next/scale;scale=next
  transform()
}
$('fit').onclick=view.ondblclick=fit
$('plus').onclick=()=>zoom(1.2)
$('minus').onclick=()=>zoom(1/1.2)
view.addEventListener('wheel',e=>{
  if(!meta)return
  e.preventDefault()
  const rect=view.getBoundingClientRect()
  zoom(e.deltaY>0?1/1.15:1.15,e.clientX-rect.left,e.clientY-rect.top)
},{passive:false})
function point(e){
  const r=image.getBoundingClientRect()
  return [clamp((e.clientX-r.left)/r.width),clamp((e.clientY-r.top)/r.height)]
}
function area(){
  const crop=edits.findLast(s=>s.type==='crop')
  if(!crop)return full
  const {a,b}=crop
  return [Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.abs(a[0]-b[0]),Math.abs(a[1]-b[1])]
}
function shapes(){return edits.filter(s=>s.type!=='crop')}
function paint() {
  if(!meta)return
  view.classList.toggle('draw',mode.value!=='pan')
  const ctx=overlay.getContext('2d')
  ctx.clearRect(0,0,image.width,image.height)
  const all=drag?.shape?[...edits,drag.shape]:edits
  const crop=all.findLast(s=>s.type==='crop')
  marks(ctx,all.filter(s=>s.type!=='crop'||s===crop))
  const last=all.at(-1)
  let hint=ref()?'红色为差异 · 对照图按首页拉伸对齐':mode.value==='pan'?'滚轮缩放 · 拖动平移 · 双击适应':'在图上拖动以'+mode.selectedOptions[0].text
  if(last?.type==='measure') {
    const {a,b}=last
    const len=Math.hypot((a[0]-b[0])*meta.w,(a[1]-b[1])*meta.h)
    hint=meta.vector?mm(len)+' mm · '+(len*$('dpi').value/72).toFixed(1)+' px（导出）':len.toFixed(1)+' px'
  }
  $('hint').textContent=hint
  options()
}
view.onpointerdown=e=>{
  if(!meta||task||drag||e.button!==0)return
  view.setPointerCapture(e.pointerId)
  const a=point(e)
  drag={id:e.pointerId,x:e.clientX-x,y:e.clientY-y,shape:mode.value==='pan'?null:{type:mode.value,a,b:a}}
}
view.onpointermove=e=>{
  if(e.pointerId!==drag?.id)return
  if(!drag.shape){autoFit=false;x=e.clientX-drag.x;y=e.clientY-drag.y;transform();return}
  drag.shape.b=point(e);paint()
}
view.onpointerup=e=>{
  if(e.pointerId!==drag?.id)return
  const shape=drag.shape
  drag=null
  if(shape){
    const {a,b,type}=shape
    const dx=Math.abs(a[0]-b[0]),dy=Math.abs(a[1]-b[1])
    if(type==='crop'?dx&&dy:dx||dy)edits.push(shape)
    paint();controls()
  }
}
view.onpointercancel=()=>{drag=null;paint()}
mode.onchange=paint
$('undo').onclick=()=>{edits.pop();paint();controls()}
function options(){
  if(!meta)return
  const fmt=$('format').value, dpi=+$('dpi').value
  const docOut=['pdf','svg','eps'].includes(fmt)
  const vector=docOut&&meta.vector&&ext(file())!=='svg'&&!ref()&&!shapes().length
  const [w,h]=dimensions(meta,dpi,area())
  $('estimate').textContent=vector?'按原页面尺寸导出':w+' × '+h+' px'+(area()===full?'':' · 选区')
  $('details').textContent=vector?'尽量保留矢量内容，DPI 不改变矢量尺寸。':
    (docOut?'此导出会嵌入位图。':'')+(meta.vector?'按导出 DPI 重新渲染。':'保留原始像素。')+
    (['jpeg','jpg','webp'].includes(fmt)?'有损压缩。':'')+
    (fmt==='gif'?'最多 256 色。':'')+(['gif','webp'].includes(fmt)?'不写入 DPI。':'')+
    (!['png','webp'].includes(fmt)?'透明区域铺白。':'')
  $('save').textContent='导出'+(area()!==full?'选区':ref()?'差异图':'当前图片')
}
$('format').onchange=options
$('dpi').onchange=paint
function filename(f,fmt,i=''){
  return i+f.name.replace(/\.[^.]+$/,'').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,120)+'.'+fmt
}
function download(bytes,name) {
  const link=document.createElement('a')
  const url=localURL(new Blob([bytes]))
  link.href=url;link.download=name;link.click()
  setTimeout(()=>revoke(url),15000)
}
function single(fmt,signal) {
  return job({file:file(),index:page,dpi:+$('dpi').value,fmt,ref:ref(),area:area(),shapes:shapes()},signal)
}
$('save').onclick=()=>action('正在导出…',async signal=>{
  const fmt=$('format').value
  const {bytes}=await single(fmt,signal)
  signal.throwIfAborted()
  download(bytes,filename(file(),fmt,ref()?'差异_':area()!==full?'选区_':''))
  return '已生成文件，请查看浏览器下载'
})
$('copy').onclick=()=>action('正在复制…',async signal=>{
  const blob=single('png',signal).then(({bytes})=>new Blob([bytes],{type:'image/png'}))
  await navigator.clipboard.write([new ClipboardItem({'image/png':blob})])
  return '已复制到剪贴板'
})
$('batch').onclick=()=>action('开始批量处理…',async signal=>{
  const fmt=$('format').value,dpi=+$('dpi').value,zip={},failed=[]
  let size=0
  for(const [i,{file}] of entries.entries()){
    const prefix=(i+1)+' / '+entries.length+' · '
    message(prefix+'正在转换…',true)
    let data
    try {data=await job({file,fmt,dpi},signal,prefix)}
    catch(e){signal.throwIfAborted();failed.push(file.name+' — '+e.message);continue}
    size+=data.bytes.length
    if(size>100*1024**2)error('批量结果超过 100 MiB，请分批导出')
    zip[filename(file,fmt,String(i+1).padStart(2,'0')+'_')]=data.bytes
    await tick()
  }
  if(!size)error(failed[0]||'未生成文件')
  if(failed.length)zip['转换失败.txt']=new TextEncoder().encode(failed.join('\n'))
  message('正在打包 ZIP…',true)
  const {bytes}=await job({zip},signal)
  signal.throwIfAborted()
  download(bytes,'科研图阅_'+fmt+'.zip')
  return failed.length?failed.length+' 个文件失败，详情见 ZIP 内说明':'批量处理完成'
})
