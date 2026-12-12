// SPDX-License-Identifier: AGPL-3.0-only
// Direct pixel path for unedited unsigned 8/16 bit images. No canvas round trip.
import {density} from './encode.js'
import {ext} from './graphics.js'
const max=110*1024**2
const join=parts=>{const out=new Uint8Array(parts.reduce((n,a)=>n+a.length,0));let p=0;for(const a of parts){out.set(a,p);p+=a.length}return out}
const swap=data=>{for(let i=0;i<data.length;i+=2){const a=data[i];data[i]=data[i+1];data[i+1]=a}}
async function deflate(data,unpack=false,limit=max){
  const stream=new Blob([data]).stream().pipeThrough(unpack?new DecompressionStream('deflate'):new CompressionStream('deflate'))
  const reader=stream.getReader(),parts=[]
  let size=0
  for(;;){
    const {value,done}=await reader.read()
    if(done)return join(parts)
    if((size+=value.length)>limit){reader.cancel();throw Error('解码数据超过限制')}
    parts.push(value)
  }
}
function chunk(tag,data){
  const a=new Uint8Array(data.length+12),v=new DataView(a.buffer)
  v.setUint32(0,data.length);a.set(new TextEncoder().encode(tag),4);a.set(data,8)
  let n=-1
  for(let j=4;j<a.length-4;j++){
    n^=a[j]
    for(let i=0;i<8;i++)n=n>>>1^((n&1)?0xedb88320:0)
  }
  v.setUint32(a.length-4,~n);return a
}
function valid(w,h,n,d){
  if(!(w&&h&&w*h<=24e6&&Math.max(w,h)<=16384&&n<=4&&[8,16].includes(d)&&w*h*n*d/8<max))
    throw Error('原色输出超过限制或像素类型不支持')
}
async function png(data,v){
  const w=v.getUint32(16),h=v.getUint32(20),d=data[24],n=({0:1,2:3,4:2,6:4})[data[25]]
  if(!n||data[28])return
  valid(w,h,n,d)
  const idat=[]
  let icc
  for(let p=8;p+12<=data.length;){
    const len=v.getUint32(p),key=v.getUint32(p+4),s=data.subarray(p+8,p+8+len)
    if(key===0x49444154)idat.push(s)
    if(key===0x69434350)icc=await deflate(s.subarray(s.indexOf(0)+2),true,8e6)
    if(key===0x74524e53||key===0x6163544c)return
    p+=len+12
  }
  const b=n*d/8,row=w*b,raw=await deflate(join(idat),true,(row+1)*h),pixels=new Uint8Array(row*h)
  if(raw.length!==(row+1)*h)throw Error('PNG 数据不完整')
  for(let y=0,p=0,i=0;y<h;y++){
    const f=raw[p++]
    if(f>4)throw Error('未知 PNG 滤波器')
    for(let x=0;x<row;x++,i++){
      const a=x>=b?pixels[i-b]:0,u=y?pixels[i-row]:0,c=y&&x>=b?pixels[i-row-b]:0
      const l=Math.abs(u-c),t=Math.abs(a-c),z=Math.abs(a+u-2*c)
      pixels[i]=raw[p++]+(f===0?0:f===1?a:f===2?u:f===3?(a+u)>>1:l<=t&&l<=z?a:t<=z?u:c)
    }
  }
  if(d===16)swap(pixels)
  return {w,h,d,n,pixels,icc,photo:n<=2?1:2}
}
// TIFF 6.0 uses MSB-first LZW codes with early code-width changes.
function lzw(data,limit){
  const result=new Uint8Array(limit),prefix=new Uint16Array(4096)
  const tail=new Uint8Array(4096),stack=new Uint8Array(4097)
  let bit=0,bits=9,next=258,old=-1,first=0,p=0
  const invalid=()=>{throw Error('TIFF LZW 数据无效')}
  while(bit+bits<=data.length*8){
    const i=bit>>3,shift=24-(bit&7)-bits
    const code=((data[i]<<16|data[i+1]<<8|data[i+2])>>>shift)&((1<<bits)-1)
    bit+=bits
    if(code===257)break
    if(code===256){bits=9;next=258;old=-1;continue}
    let j=code,k=0
    if(j>next||old<0&&j>=256)invalid()
    if(j===next){stack[k++]=first;j=old}
    while(j>=256){
      if(k>=4096||prefix[j]>=j)invalid()
      stack[k++]=tail[j];j=prefix[j]
    }
    first=j;stack[k++]=j
    if(p+k>limit)invalid()
    while(k)result[p++]=stack[--k]
    if(old>=0&&next<4096){
      prefix[next]=old;tail[next++]=first
      if(next===(1<<bits)-1&&bits<12)bits++
    }
    old=code
  }
  return result.subarray(0,p)
}
function tiff(data,metaOnly,display=false){
  const le=data[0]===73,v=new DataView(data.buffer),u=i=>v.getUint16(i,le),l=i=>v.getUint32(i,le)
  if(u(2)!==42)return
  const p=l(4),tags=new Map()
  for(let i=0;i<u(p);i++){
    const q=p+2+12*i,type=u(q+2),n=l(q+4),size=({1:1,3:2,4:4,5:8,7:1})[type]
    if(!size)continue
    const start=n*size>4?l(q+8):q+8
    tags.set(u(q),{start,n,at:(j=0)=>type===3?u(start+j*2):type===5?l(start)/l(start+4):size===1?data[start+j]:l(start+j*4)})
  }
  const get=(id,fallback)=>tags.get(id)?.at()??fallback
  const w=get(256),h=get(257),d=get(258),n=get(277,1),photo=get(262),compression=get(259,1)
  const orientation=get(274,1),predictor=get(317,1),floating=d===32&&get(339)===3
  if(metaOnly)return {depth:d,orientation,floating,colors:photo===5?'CMYK':photo===2?'RGB':photo<2?'Gray':'TIFF',density:get(282,0)*(get(296)===3?2.54:1)}
  if(![1,5,8,32946].includes(compression)||get(284,1)!==1||!tags.has(273)||!tags.has(279))return
  if(floating){
    if(!display||photo>1||n!==1||![1,3].includes(predictor))return
    valid(w,h,4,8)
  }else{
    if(![1,2,5].includes(photo)||!display&&orientation!==1||![1,2].includes(predictor)||
      get(339,1)!==1||get(338)===1||![8,16].includes(d)||n<1||n>4)return
    if(display&&(tags.has(34675)||photo===5&&(n!==4||get(332,1)!==1)||
        photo===2&&n<3||photo===1&&n>2||w*h>24e6||w*h*n*d/8>=max))return
    valid(w,h,n,d)
  }
  return (async()=>{
    const profile=tags.get(34675),icc=profile?data.subarray(profile.start,profile.start+profile.n):null
    const strips=tags.get(273),pixels=new Uint8Array(w*h*n*d/8)
    if(strips.n>65536)throw Error('TIFF 条带过多')
    for(let j=0,i=0;j<strips.n;j++){
      const a=strips.at(j),s=data.subarray(a,a+tags.get(279).at(j))
      const remaining=Math.min(pixels.length-i,get(278,h)*w*n*d/8)
      if(remaining<=0||!s.length)throw Error('TIFF 条带不完整')
      const part=compression===1?s:compression===5?lzw(s,remaining):await deflate(s,true,remaining)
      if(part.length!==remaining)throw Error('TIFF 条带长度与图像尺寸不符')
      pixels.set(part,i);i+=part.length
      if(j===strips.n-1&&i!==pixels.length)throw Error('TIFF 数据不完整')
    }
    if(floating){
      // Predictor 3 stores a row of differenced, most-significant-byte-first planes.
      if(predictor===3){
        const row=new Uint8Array(w*4)
        for(let i=0;i<pixels.length;i+=row.length){
          row.set(pixels.subarray(i,i+row.length))
          for(let j=1;j<row.length;j++)row[j]+=row[j-1]
          for(let x=0;x<w;x++)for(let b=0;b<4;b++)pixels[i+x*4+b]=row[(3-b)*w+x]
        }
      }else if(!le){
        const view=new DataView(pixels.buffer)
        for(let i=0;i<pixels.length;i+=4)view.setUint32(i,view.getUint32(i),true)
      }
    }
    if(d===16&&!le)swap(pixels)
    if(get(317)===2){
      const values=d===16?new Uint16Array(pixels.buffer):pixels
      for(let y=0;y<h;y++)for(let i=y*w*n+n;i<(y+1)*w*n;i++)values[i]+=values[i-n]
    }
    return {w,h,n,d,photo,icc,pixels}
  })()
}
// Common strip TIFFs can display immediately without downloading a PDF renderer.
// Retain the unmodified source for direct high-depth export.
export async function tiffBitmap(data,info){
  const raw=await tiff(data,false,true)
  if(!raw){
    if(info.floating)throw Error('暂不支持这种浮点 TIFF 布局，请另存为单通道条带 TIFF')
    return
  }
  const {w,h,d,n,pixels,photo}=raw
  const img=new ImageData(w,h),out=img.data
  if(d===32){
    const values=new Float32Array(pixels.buffer)
    let lo=Infinity,hi=-Infinity
    for(const v of values)if(Number.isFinite(v)){if(v<lo)lo=v;if(v>hi)hi=v}
    if(lo>=hi||lo>=0&&hi<=1){lo=0;hi=1}
    for(let j=0;j<values.length;j++){
      const v=values[j],b=!(v>lo)?0:v>=hi?255:Math.round((v-lo)*255/(hi-lo))
      out[j*4]=out[j*4+1]=out[j*4+2]=photo?b:255-b;out[j*4+3]=255
    }
  }else{
    const values=d===16?new Uint16Array(pixels.buffer):pixels
    const scale=d===16?257:1
    for(let i=0,j=0;i<values.length;i+=n,j+=4){
      if(photo===5){
        const k=(255-values[i+3]/scale)/255
        for(let c=0;c<3;c++)out[j+c]=(255-values[i+c]/scale)*k
      }else if(photo===1)out[j]=out[j+1]=out[j+2]=values[i]/scale
      else for(let c=0;c<3;c++)out[j+c]=values[i+c]/scale
      out[j+3]=photo!==5&&(n===2||n===4)?values[i+n-1]/scale:255
    }
  }
  return createImageBitmap(img)
}
export async function asTiff({pixels,w,h,n,d,icc,photo},dpi){
  const z=await deflate(pixels)
  const tags=[[256,4,w],[257,4,h],[258,3,n===1?d:n===2?d+d*65536:256,n],[259,3,8],[262,3,photo],[273,4,320],[277,3,n],[278,4,h],[279,4,z.length],[282,5,272],[283,5,280],[284,3,1],[296,3,2]]
  if((n===2||n===4)&&photo!==5)tags.push([338,3,2])
  if(icc)tags.push([34675,7,304,icc.length])
  const start=304+((icc?.length||0)+1&~1)
  tags[5][2]=start
  const a=new Uint8Array(start+z.length),v=new DataView(a.buffer)
  const u=(i,x)=>v.setUint16(i,x,true),l=(i,x)=>v.setUint32(i,x,true)
  u(0,0x4949);u(2,42);l(4,8);u(8,tags.length)
  tags.forEach(([id,type,val,count=1],i)=>{const p=10+i*12;u(p,id);u(p+2,type);l(p+4,count);l(p+8,val)})
  for(let i=0;i<n;i++)u(256+i*2,d)
  for(const p of [272,280]){l(p,dpi);l(p+4,1)}
  if(icc)a.set(icc,304)
  a.set(z,start)
  return a
}
async function asPNG({w,h,n,d,pixels,icc},dpi){
  if(d===16)swap(pixels)
  const row=w*n*d/8,raw=new Uint8Array((row+1)*h)
  for(let y=0;y<h;y++)raw.set(pixels.subarray(row*y,row*(y+1)),(row+1)*y+1)
  const header=new Uint8Array(13),v=new DataView(header.buffer)
  v.setUint32(0,w);v.setUint32(4,h);header[8]=d;header[9]=[0,0,4,2,6][n]
  const parts=[new Uint8Array([137,80,78,71,13,10,26,10]),chunk('IHDR',header)]
  if(icc)parts.push(chunk('iCCP',join([new Uint8Array([73,67,67,0,0]),await deflate(icc)])))
  parts.push(chunk('IDAT',await deflate(raw)),chunk('IEND',new Uint8Array()))
  return density(join(parts),dpi,true)
}
export function details(data,type){
  try{
    if(type.startsWith('tif'))return tiff(data,true)
    const v=new DataView(data.buffer)
    if(type==='png'){
      let density=0
      for(let p=8;p+21<=data.length;p+=v.getUint32(p)+12)
        if(v.getUint32(p+4)===0x70485973&&data[p+16])density=v.getUint32(p+8)*.0254
      return {depth:data[24],colors:({0:'Gray',2:'RGB',3:'Indexed',4:'Gray + α',6:'RGBA'})[data[25]],density}
    }
    if(type==='jpg'||type==='jpeg'){
      const density=data[13]===1?v.getUint16(14):data[13]===2?v.getUint16(14)*2.54:0
      for(let p=2;p+12<data.length&&data[p]===255;p+=v.getUint16(p+2)+2){
        if([192,193,194].includes(data[p+1]))return {depth:data[p+4],colors:({1:'Gray',3:'RGB',4:'CMYK'})[data[p+9]],density}
      }
    }
  }catch{}
  return {}
}
export async function direct(file,fmt,dpi,mupdf){
  const type=ext(file)
  if(['jpg','jpeg'].includes(type)&&['png','tif','tiff'].includes(fmt)){
    const data=new Uint8Array(await file.arrayBuffer()),v=new DataView(data.buffer),parts=[]
    let count=0
    for(let p=2;p+12<data.length&&data[p]===255;p+=v.getUint16(p+2)+2){
      if(data[p+1]===218)break
      if(data[p+1]===225&&v.getUint32(p+4)===0x45786966)return // Browser applies EXIF orientation.
      if(data[p+1]===226&&String.fromCharCode(...data.slice(p+4,p+15))==='ICC_PROFILE'){
        count=data[p+17];parts[data[p+16]-1]=data.subarray(p+18,p+2+v.getUint16(p+2))
      }
    }
    if(!count&&details(data,type)?.colors!=='CMYK')return
    const m=await mupdf()
    const img=new m.Image(data),w=img.getWidth(),h=img.getHeight()
    valid(w,h,4,8)
    const pix=img.toPixmap(),n=pix.getNumberOfComponents()
    if(n===4&&fmt==='png')return
    const icc=count&&parts.filter(Boolean).length===count?join(parts):null
    const raw={pixels:pix.getPixels().slice(),w,h,n,d:8,photo:n===4?5:n===1?1:2,icc}
    return fmt==='png'?asPNG(raw,dpi):asTiff(raw,dpi)
  }
  if(!['png','tif','tiff'].includes(type)||!['png','tif','tiff'].includes(fmt))return
  const data=new Uint8Array(await file.arrayBuffer())
  const info=details(data,type)
  if(info?.floating)return // Explicit display mapping, never reinterpret float samples as unsigned values.
  if(type==='png'&&fmt==='png'&&data[24]===16){
    valid(new DataView(data.buffer).getUint32(16),new DataView(data.buffer).getUint32(20),1,16)
    return density(data,dpi,true)
  }
  const img=await (type==='png'?png(data,new DataView(data.buffer)):tiff(data,false))
  if(img&&fmt!=='png')return asTiff(img,dpi)
  if(img&&img.photo!==5)return asPNG(img,dpi)
  if(info.depth>8||info.colors==='CMYK')throw Error('不支持该位深、通道或压缩方式的直通转换，请用桌面版，或关闭原色保留')
}
