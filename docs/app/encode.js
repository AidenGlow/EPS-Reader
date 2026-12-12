// SPDX-License-Identifier: AGPL-3.0-only
// PNG pHYs and JPEG JFIF preserve print density independently of Canvas's 96 DPI default.
export function density(bytes, dpi, png) {
  if (!png) {
    let out = bytes
    if (bytes[2]!==255 || bytes[3]!==224 || String.fromCharCode(...bytes.slice(6,10))!=='JFIF') {
      out=new Uint8Array(bytes.length+18)
      out.set([255,216,255,224,0,16,74,70,73,70,0,1,1])
      out.set(bytes.subarray(2),20)
    }
    out[13]=1
    const view=new DataView(out.buffer)
    view.setUint16(14,dpi);view.setUint16(16,dpi)
    return out
  }
  const chunk=new Uint8Array(21), v=new DataView(chunk.buffer)
  v.setUint32(0,9);v.setUint32(4,0x70485973)
  v.setUint32(8,Math.round(dpi/.0254));v.setUint32(12,v.getUint32(8));chunk[16]=1
  let crc=-1
  for(const byte of chunk.subarray(4,17)){
    crc^=byte
    for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0)
  }
  v.setUint32(17,~crc)
  const data=new DataView(bytes.buffer)
  let at=33
  while(at+12<=bytes.length){
    const tag=data.getUint32(at+4)
    if(tag===0x70485973){bytes.set(chunk,at);return bytes}
    if(tag===0x49444154)break
    at+=12+data.getUint32(at)
  }
  const out=new Uint8Array(bytes.length+21)
  out.set(bytes.subarray(0,33));out.set(chunk,33);out.set(bytes.subarray(33),54)
  return out
}
function rgb(data,w,h,dpi,tiff) {
  const start=tiff?192:54, stride=tiff?w*3:(w*3+3)&~3
  const bytes=new Uint8Array(start+h*stride), v=new DataView(bytes.buffer)
  const u16=(i,n)=>v.setUint16(i,n,true), u32=(i,n)=>v.setUint32(i,n,true)
  if (tiff) {
    u16(0,0x4949);u16(2,42);u32(4,8)
    const tags=[[256,4,w],[257,4,h],[258,3,160,3],[259,3,1],[262,3,2],[273,4,start],
      [277,3,3],[278,4,h],[279,4,stride*h],[282,5,168],[283,5,176],[296,3,2]]
    u16(8,tags.length)
    tags.forEach(([id,type,val,count=1],i)=>{
      const p=10+12*i
      u16(p,id);u16(p+2,type);u32(p+4,count);u32(p+8,val)
    })
    for(const p of [160,162,164]) u16(p,8)
    for(const p of [168,176]) {u32(p,dpi);u32(p+4,1)}
  } else {
    u16(0,0x4d42);u32(2,bytes.length);u32(10,start);u32(14,40);u32(18,w);u32(22,h)
    u16(26,1);u16(28,24);u32(34,h*stride)
    u32(38,Math.round(dpi/.0254));u32(42,Math.round(dpi/.0254))
  }
  for(let y=0;y<h;y++){
    let p=start+(tiff?y:h-1-y)*stride
    for(let j=y*w*4,end=j+w*4;j<end;j+=4){
      bytes[p++]=data[j+(tiff?0:2)]
      bytes[p++]=data[j+1]
      bytes[p++]=data[j+(tiff?2:0)]
    }
  }
  return bytes
}
export async function encode(canvas,fmt,dpi,{quality=95,lossless=true}={}) {
  if(fmt==='webp'&&lossless){
    const {default:load}=await import('./vendor/webp/webp_enc.js')
    const {defaultOptions}=await import('./vendor/webp/meta.js')
    const encoder=await load()
    const {width,height}=canvas
    const data=canvas.getContext('2d').getImageData(0,0,width,height).data
    const out=encoder.encode(data,width,height,{...defaultOptions,lossless:1,quality:80,exact:1})
    if(!out)throw Error('WebP 编码失败')
    return out.slice()
  }
  const {width:w,height:h}=canvas
  if(['bmp','tif','tiff','gif','emf','wmf'].includes(fmt)) {
    const data=canvas.getContext('2d').getImageData(0,0,w,h).data
    if(['emf','wmf'].includes(fmt))return metafile(rgb(data,w,h,dpi,false).subarray(14),w,h,dpi,fmt==='emf')
    if(fmt==='tif'||fmt==='tiff'){
      // Canvas supplies straight RGBA. Dropping alpha makes transparent paper black.
      for(let p=3;p<data.length;p+=4)if(data[p]!==255){
        const {asTiff}=await import('./precision.js')
        return asTiff({pixels:data,w,h,n:4,d:8,photo:2},dpi)
      }
      return rgb(data,w,h,dpi,true)
    }
    if(fmt==='bmp')return rgb(data,w,h,dpi,false)
    const {GIFEncoder,quantize,applyPalette}=await import('./vendor/gifenc/gifenc.esm.js')
    const gif=GIFEncoder(), palette=quantize(data,256)
    gif.writeFrame(applyPalette(data,palette),w,h,{palette})
    gif.finish()
    return gif.bytes()
  }
  const type='image/'+(fmt==='jpg'?'jpeg':fmt)
  const blob=await canvas.convertToBlob({type,quality:quality/100})
  if(blob.type!==type) throw Error('浏览器不支持该输出格式')
  const bytes=new Uint8Array(await blob.arrayBuffer())
  return fmt==='webp'?bytes:density(bytes,dpi,fmt==='png')
}
function metafile(dib,w,h,dpi,emf){
  const out=new Uint8Array(dib.length+(emf?188:84)),v=new DataView(out.buffer)
  function words(offset,...args){args.forEach((n,i)=>v.setUint16(offset+i*2,n,true))}
  function longs(offset,...args){args.forEach((n,i)=>v.setUint32(offset+i*4,n,true))}
  if(emf){
    longs(0,1,88,0,0,w,h,0,0,Math.round(w*2540/dpi),Math.round(h*2540/dpi),
      0x464d4520,65536,out.length,3,1,0,0,0,dpi*10,dpi*10,254,254)
    longs(88,81,80+dib.length,0,0,w,h,0,0,0,0,w,h,80,40,120,dib.length-40,0,0xcc0020,w,h)
    out.set(dib,168)
    longs(168+dib.length,14,20,0,0,20)
  }else{
    longs(0,0x9ac6cdd7);words(6,0,0,w,h,dpi)
    let sum=0
    for(let i=0;i<20;i+=2)sum^=v.getUint16(i,true)
    words(20,sum,1,9,0x300);longs(28,(out.length-22)/2)
    words(32,1);longs(34,(28+dib.length)/2)
    words(40,5,0,0x20c,h,w)
    longs(50,(28+dib.length)/2);words(54,0xf43);longs(56,0xcc0020)
    words(60,0,h,w,0,0,h,w,0,0)
    out.set(dib,78);words(78+dib.length,3,0,0)
  }
  return out
}
