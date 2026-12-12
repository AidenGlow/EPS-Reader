// SPDX-License-Identifier: AGPL-3.0-only
export const formats = ['EPS','EPSF','EPSI','PDF','SVG','PNG','JPG','JPEG','TIFF','TIF','BMP','GIF','WebP','EMF','WMF']
export const ext = file => file.name.split('.').pop().toLowerCase().replace(/^eps[if]$/, 'eps')
export const documentType = file => ['eps','pdf','svg'].includes(ext(file))
export const full = [0,0,1,1]
export function dimensions(meta, dpi, area=full) {
  const factor = meta.vector ? dpi / 72 : 1
  const size = [meta.w,meta.h].map((v,i) => Math.max(1,Math.round(v * area[i+2] * factor)))
  if (!size.every(Number.isFinite)) throw Error('无法确定图片尺寸')
  return size
}
export function previewScale(w,h,budget=5e6) {
  return Math.min(1, 6144/Math.max(w,h), Math.sqrt(budget/(w*h)))
}
export function marks(ctx, shapes, area=full) {
  const w = ctx.canvas.width / area[2], h = ctx.canvas.height / area[3]
  const t = Math.max(1,Math.min(w,h)/320)
  ctx.save()
  ctx.translate(-area[0]*w,-area[1]*h)
  ctx.lineWidth=t
  ctx.lineJoin=ctx.lineCap='round'
  for (const {type,a,b,color='#eb1846',text} of shapes) {
    const x=a[0]*w, y=a[1]*h, u=b[0]*w, v=b[1]*h
    ctx.strokeStyle=type==='crop'?'#1266ed':color
    if(type==='text'){
      ctx.font='600 '+Math.max(7,t*10)+'px "Segoe UI",sans-serif'
      ctx.fillStyle=color;ctx.fillText(text,x,y);continue
    }
    if (type==='box'||type==='crop') {
      if (type==='crop') {
        ctx.fillStyle='#1266ed25'
        ctx.fillRect(x,y,u-x,v-y)
      }
      ctx.strokeRect(x,y,u-x,v-y)
      if(type==='crop')for(const i of [x,(x+u)/2,u])for(const j of [y,(y+v)/2,v]){
        if(i===(x+u)/2&&j===(y+v)/2)continue
        ctx.fillStyle='#1266ed';ctx.fillRect(i-2*t,j-2*t,4*t,4*t)
      }
      continue
    }
    ctx.beginPath()
    ctx.moveTo(x,y);ctx.lineTo(u,v)
    const angle=Math.atan2(v-y,u-x)
    for (const sign of [-1,1]) {
      const delta=angle+sign*(type==='arrow'?.48:Math.PI/2)
      const length=t*(type==='arrow'?6:3)
      ctx.moveTo(u,v);ctx.lineTo(u-length*Math.cos(delta),v-length*Math.sin(delta))
      if(type==='measure') {
        ctx.moveTo(x,y);ctx.lineTo(x-length*Math.cos(delta),y-length*Math.sin(delta))
      }
    }
    ctx.stroke()
  }
  ctx.restore()
}
export function layout(meta,dpi,area=full,{width=0,pad=0}={}){
  const [ow,oh]=dimensions(meta,dpi,area)
  const inner=width?Math.round((width-2*pad)*dpi/25.4):ow
  if(inner<1 || pad<0 || !Number.isFinite(inner)) throw Error('请增加宽度或减少留白')
  const margin=Math.round(pad*dpi/25.4)
  const w=width?Math.round(width*dpi/25.4):inner+margin*2
  const ratio=meta.h*area[3]/(meta.w*area[2])
  const h=(width?Math.max(1,Math.round(inner*ratio)):oh)+2*margin
  if(w<=margin*2) throw Error('留白过大')
  return {w,h,margin,ratio}
}
export function transform(ctx,w,h,{angle=0,fx=false,fy=false}){
  ctx.translate(w/2,h/2)
  ctx.scale(fx?-1:1,fy?-1:1)
  ctx.rotate(angle*Math.PI/2)
}
export function simulate(ctx,mode){
  if(!mode||mode==='original')return
  const matrix={
    gray:[.213,.715,.072,.213,.715,.072,.213,.715,.072],
    protan:[.152,1.053,-.205,.115,.786,.099,-.004,-.048,1.052],
    deutan:[.367,.861,-.228,.28,.673,.047,-.012,.043,.969],
    tritan:[1.256,-.077,-.179,-.078,.931,.147,.005,.691,.304]
  }[mode]
  const img=ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height),d=img.data
  for(let i=0;i<d.length;i+=4){
    const r=d[i],g=d[i+1],b=d[i+2]
    for(let j=0;j<3;j++)d[i+j]=r*matrix[3*j]+g*matrix[3*j+1]+b*matrix[3*j+2]
  }
  ctx.putImageData(img,0,0)
}
