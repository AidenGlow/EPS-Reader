// SPDX-License-Identifier: AGPL-3.0-only
// Run with Playwright and Microsoft Edge. Only synthetic fixtures are used.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const zlib=require('node:zlib')
const path=require('node:path')
const root=path.resolve(__dirname,'../docs/app')
const url=new URL(process.argv[2]||'http://127.0.0.1:8000/app/')
const size=256

function chunk(type,data){
  const buf=Buffer.alloc(12+data.length)
  buf.writeUInt32BE(data.length);buf.write(type,4);data.copy(buf,8)
  buf.writeUInt32BE(zlib.crc32(buf.subarray(4,-4)),buf.length-4)
  return buf
}
function ramp(){
  const header=Buffer.alloc(13)
  header.writeUInt32BE(size);header.writeUInt32BE(size,4);header[8]=16
  const raw=Buffer.alloc((1+2*size)*size)
  for(let i=0;i<65536;i++)raw.writeUInt16BE(i,2*i+1+(i>>8))
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])
}
async function run(){
  const browser=await chromium.launch({channel:'msedge',headless:true})
  try{
    const ctx=await browser.newContext({viewport:{width:1440,height:920},acceptDownloads:true})
    const errors=[],requests=[]
    ctx.on('request',r=>{if(/^https?:/.test(r.url()))requests.push([r.method(),r.url(),r.postData()])})
    const page=async()=>{
      const p=await ctx.newPage()
      p.on('pageerror',e=>errors.push(e.message))
      await p.goto(url.href,{timeout:60000})
      return p
    }
    let p=await page()
    await p.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:120000})
    const assets=await p.evaluate(async()=>{
      const keys=await caches.keys()
      const cache=await caches.open(keys.find(k=>k.startsWith('figure-viewer:')))
      return (await cache.keys()).map(r=>r.url)
    })
    const files=JSON.parse((await fs.readFile(path.join(root,'offline-assets.js'),'utf8')).split('FILES=')[1])
    assert.deepEqual(assets.sort(),files.map(f=>new URL(f,url).href).sort())
    const client=await ctx.newCDPSession(p)
    const manifest=await client.send('Page.getAppManifest')
    assert(!manifest.errors.some(e=>e.critical),JSON.stringify(manifest.errors))
    console.log('manifest',manifest.url, 'cached',assets.length)
    await ctx.setOffline(true)
    await p.close()
    p=await page()
    const click=id=>p.click('#'+id)
    async function ready(){
      await p.waitForFunction(()=>document.getElementById('stop').hidden)
      assert(await p.locator('#paper').isVisible(),await p.locator('#status').innerText())
    }
    async function save(format,button='save'){
      await p.selectOption('#format',format)
      const [dl]=await Promise.all([p.waitForEvent('download',{timeout:30000}),click(button)])
      await ready()
      return fs.readFile(await dl.path())
    }
    await click('sample');await ready()
    const info=await p.locator('#info').innerText()
    assert.match(info,/Helvetica/);assert.match(info,/0\.65/)
    const png=await save('png')
    assert.equal(png.readUInt32BE(16),2667)
    assert.equal(png.readUInt32BE(20),1750)
    const epsi=await save('epsi')
    assert(epsi.includes('%%BeginPreview:')&&epsi.includes('%%EndPreview'))
    assert((await save('epsf')).toString('ascii',0,24).includes('EPSF'))
    await p.setInputFiles('#files',{name:'test.epsi',mimeType:'application/postscript',buffer:epsi})
    await ready()
    await p.click('#tabs>div:first-child button:first-child')
    await ready()
    await p.click('[data-mm="85"]')
    const tif=await save('tiff','submit')
    assert.equal(tif.readUInt32LE(18),1004)
    await p.click('[data-mm=""]')
    await click('clear')
    const input=ramp()
    await p.setInputFiles('#files',{name:'private-gray.png',mimeType:'image/png',buffer:input})
    await ready()
    const gray=await save('tiff')
    const offset=gray.readUInt32LE(18+12*5),raw=zlib.inflateSync(gray.subarray(offset))
    for(let i=0;i<65536;i++)assert.equal(raw.readUInt16LE(i*2),i)
    await p.setInputFiles('#files',{name:'private-roundtrip.tif',mimeType:'image/tiff',buffer:gray})
    await ready()
    const out=await save('png')
    assert.equal(out[24],16)
    const pos=out.indexOf('IDAT')
    const pixels=zlib.inflateSync(out.subarray(pos+4,pos+4+out.readUInt32BE(pos-4)))
    for(let i=0;i<65536;i++)assert.equal(pixels.readUInt16BE(2*i+1+(i>>8)),i)
    const zip=await save('png','batch')
    assert.equal(zip.toString('ascii',0,2),'PK')
    await click('clear')
    await p.waitForTimeout(300)
    assert.equal(p.workers().length,0)
    const allowed=new Set(assets.concat(['','sw.js','offline-assets.js'].map(p=>new URL(p,url).href)))
    assert.deepEqual(requests.filter(([method,path,body])=>method!=='GET'||body||!allowed.has(path)),[])
    assert.deepEqual(errors,[])
    assert(!(await p.evaluate(()=>JSON.stringify(localStorage))).includes('private-'))
    console.log('PASS offline EPS, 85 mm, 65536 levels PNG/TIFF, ZIP, worker cleanup, HTTP allowlist')
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
