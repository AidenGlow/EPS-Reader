// SPDX-License-Identifier: AGPL-3.0-only
export const formats = ['EPS','PDF','SVG','PNG','JPG','JPEG','TIFF','TIF','BMP','GIF','WebP']
export const ext = file => file.name.split('.').pop().toLowerCase().replace(/^eps[if]$/, 'eps')
export const documentType = file => ['eps','pdf','svg'].includes(ext(file))
export const full = [0,0,1,1]
export function dimensions(meta, dpi, area=full) {
  const factor = meta.vector ? dpi / 72 : 1
  const size = [meta.w,meta.h].map((v,i) => Math.max(1,Math.round(v * area[i+2] * factor)))
  if (!size.every(Number.isFinite)) throw Error('无法确定图片尺寸')
  return size
}
export function previewScale(w,h) {
  return Math.min(1, 6144/Math.max(w,h), Math.sqrt(5e6/(w*h)))
}
export function marks(ctx, shapes, area=full) {
  const w = ctx.canvas.width / area[2], h = ctx.canvas.height / area[3]
  const t = Math.max(1,Math.min(w,h)/320)
  ctx.save()
  ctx.translate(-area[0]*w,-area[1]*h)
  ctx.lineWidth=t
  ctx.lineJoin=ctx.lineCap='round'
  for (const {type,a,b} of shapes) {
    const x=a[0]*w, y=a[1]*h, u=b[0]*w, v=b[1]*h
    ctx.strokeStyle=type==='crop'?'#1266ed':'#eb1846'
    if (type==='box'||type==='crop') {
      if (type==='crop') {
        ctx.fillStyle='#1266ed25'
        ctx.fillRect(x,y,u-x,v-y)
      }
      ctx.strokeRect(x,y,u-x,v-y)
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
