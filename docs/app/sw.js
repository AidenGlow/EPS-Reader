// SPDX-License-Identifier: AGPL-3.0-only
// Only build-time paths are cached. Never cache navigations by URL or user data.
importScripts('./offline-assets.js')
const scope=self.registration.scope
const prefix='figure-viewer:'+scope+':'
const key=prefix+BUILD
const allowed=new Set(FILES.map(file=>new URL(file,scope).href))
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(key)
  try {
    // addAll is atomic. A failed download leaves the previous worker active.
    await cache.addAll([...allowed].map(url=>new Request(url,{cache:'reload',credentials:'omit'})))
  } catch(e) {
    await caches.delete(key)
    throw e
  }
})()))
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await Promise.all((await caches.keys()).filter(k=>k.startsWith(prefix)&&k!==key).map(k=>caches.delete(k)))
  await clients.claim()
})()))
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return
  const path=new URL(event.request.url)
  if(path.origin!==location.origin)return
  if(path.pathname===new URL(scope).pathname)path.pathname+='index.html'
  path.search=''
  if(!allowed.has(path.href))return
  event.respondWith(caches.open(key).then(async cache=>(await cache.match(path.href))||fetch(event.request)))
})
