// SPDX-License-Identifier: AGPL-3.0-only
// Shared by the installing service worker and foreground render workers.
// Only public program files are stored. No paths or user documents enter this cache.
;(()=>{
  const {build,packs}=globalThis.figurePacks
  const scope=new URL('./',self.location.href).href
  const absolute=path=>new URL(path,scope).href
  const hex=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),
    n=>n.toString(16).padStart(2,'0')).join('')
  async function part(id,cache){
    const url=absolute('engine-parts/'+id+'.bin')
    const saved=await cache?.match(url)
    if(saved){
      const bytes=await saved.arrayBuffer()
      if(await hex(bytes)===id)return bytes
      await cache.delete(url)
    }
    for(let attempt=0;attempt<3;attempt++){
      const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),90000)
      try{
        const r=await fetch(url,{cache:attempt?'reload':'default',credentials:'omit',signal:ctrl.signal})
        if(!r.ok)throw Error(String(r.status))
        const data=await r.arrayBuffer()
        if(await hex(data)!==id)throw Error('分块校验失败')
        if(cache)await cache.put(url,new Response(data)).catch(()=>{})
        return data
      }catch(e){
        if(attempt===2||!navigator.onLine)throw Error('渲染组件未下完，请联网重试，可继续已缓存的进度')
        await new Promise(resolve=>setTimeout(resolve,600*(attempt+1)))
      }finally{clearTimeout(timer)}
    }
  }
  async function load(path,onProgress){
    const pack=packs[path],url=absolute(path)
    if(!pack)throw Error('未知渲染组件')
    let cache,partial
    try{
      cache=await caches.open('figure-viewer:'+scope+':'+build)
      const saved=await cache.match(url)
      if(saved)return saved
      partial=await caches.open('figure-parts:'+scope)
    }catch{/* Private browsing may not permit persistent storage. */}
    let data
    if(typeof DecompressionStream==='undefined'){
      const r=await fetch(url,{credentials:'omit'})
      data=await r.arrayBuffer()
    }else{
      const chunks=new Array(pack.parts.length)
      let next=0,done=0
      async function pull(){
        while(next<chunks.length){
          const i=next++
          chunks[i]=await part(pack.parts[i],partial)
          onProgress?.(++done,chunks.length)
        }
      }
      await Promise.all(Array.from({length:Math.min(3,chunks.length)},pull))
      const stream=new Blob(chunks).stream().pipeThrough(new DecompressionStream('gzip'))
      data=await new Response(stream).arrayBuffer()
    }
    if(data.byteLength!==pack.size||await hex(data)!==pack.hash)throw Error('渲染组件不完整，请重试')
    const result=new Response(data,{headers:{'Content-Type':'application/wasm'}})
    if(cache){
      try{
        await cache.put(url,result.clone())
        if(partial)await Promise.all(pack.parts.map(id=>partial.delete(absolute('engine-parts/'+id+'.bin'))))
      }catch(e){if(self.registration)throw e}
    }
    return result
  }
  globalThis.figureEngine=(path,onProgress)=>{
    const run=()=>load(path,onProgress)
    return navigator.locks?navigator.locks.request(scope+':'+path,run):run()
  }
})()
