// SPDX-License-Identifier: AGPL-3.0-only
// Keep file launches and offline sessions in the existing app scope.
const target=new URL('/EPS-Figure-Studio/app/',location.origin)
target.search=location.search
target.hash=location.hash
async function reachable(){
  if(!navigator.onLine || !matchMedia('(display-mode: browser)').matches || navigator.standalone) return false
  const abort=new AbortController(),id=setTimeout(()=>abort.abort(),4000)
  try{
    const r=await fetch(target.pathname,{method:'HEAD',cache:'no-store',redirect:'error',credentials:'omit',signal:abort.signal})
    return r.ok
  }catch{return false}finally{clearTimeout(id)}
}
if(await reachable())location.replace(target.href)
else await import('./app.js')
