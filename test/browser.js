// Optional local browser integration: node test/browser.js [path-to-constant-frame-rate-mov]
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {chromium} = require('playwright')
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'review-browser-'))
Object.assign(process.env,{MEDIA_REVIEW_HOME:path.join(tmp,'state'),MEDIA_REVIEW_NO_UPDATE_CHECK:'1',XDG_CACHE_HOME:tmp,CODEX_HOME:tmp})
const app = require('../plugins/media-review/skills/media-review/scripts/server.cjs').server()
const call = (name,args)=>app({method:'tools/call',params:{name,arguments:args}})
const read = uri=>app({method:'resources/read',params:{uri}})
async function test(){
 const file=process.argv[2]||path.join(tmp,'clip.mov')
 if(!process.argv[2])execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=1280x536:rate=25,drawbox=x=0:y=520:w=1280:h=16:color=gray:t=fill','-frames:v','71','-c:v','libx264',file])
 const screen=path.join(tmp,'still.png')
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=1280x536','-frames:v','1',screen])
 const content=(await read((await app({method:'resources/list'})).resources[0].uri)).contents[0].text
 const browser=await chromium.launch({channel:'chrome',headless:true,ignoreDefaultArgs:['--hide-scrollbars']})
 try{
  const page=await browser.newPage({viewport:{width:1024,height:1100},offline:true})
  const errors=[],messages=[]
  await page.route("**/*",route=>route.fulfill({status:200,contentType:"text/html",body:"<!doctype html>"}))
  await page.goto("https://review.test/"); let media
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  page.setDefaultTimeout(7500)
  await page.exposeFunction('rpc',async({method,params})=>{
    if(method==='ui/initialize')return {hostCapabilities:{serverResources:{},serverTools:{},message:{}}}
    if(method==='ui/message'){messages.push(params);return {}}
    if(method==='tools/call' && params.name==='export_review_pdf')return {structuredContent:{path:'/tmp/review.pdf'}}
    return app({method,params})
  })
  async function load(){
   await page.setContent('<style>body{margin:0}iframe{width:100%;height:1000px;border:none}</style><iframe sandbox="allow-scripts"></iframe>')
   await page.evaluate(({content,media})=>{
    const f=document.querySelector('iframe')
    window.onmessage=async({source,data})=>{
     if(source!==f.contentWindow||data?.jsonrpc!=='2.0')return
     const reply=x=>source.postMessage({jsonrpc:'2.0',...x},'*')
     if(data.method==='ui/notifications/initialized')return reply({method:'ui/notifications/tool-result',params:media})
     if(data.id!=null)reply({id:data.id,result:await window.rpc(data)})
    }
    f.srcdoc=content.replace('<head>',`<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src 'none'; img-src 'none'">`)
   },{content:process.env.MR_FORCE_RAW?content.replace('<body>', '<body><script>window.VideoDecoder=undefined</script>'):content,media})
   const widget=page.frameLocator('iframe')
   await widget.locator('#review-switch').waitFor({state:'visible'}).catch(async e=>{console.error(await widget.locator('#mr-loading').innerText());throw e})
   return page.frames()[1]
  }
  media=await call('show_review',{path:file,verifyPlayback:true})
  assert.ok(!media.isError,media.content[0].text)
  const {width,height,frames}=media._meta.meta
  let f=await load()
  const wait=async n=>f.waitForFunction(n=>{const v=document.querySelector('.original');return v.readyState>=2&&!v.seeking&&+document.querySelector('#time').innerText===n},n)
  await wait(1).catch(async e=>{console.log((await f.locator('body').innerText()).slice(0,200));throw e})
  assert.ok(await f.isVisible('.original-controls'))
  const view=await f.locator('.original canvas').evaluate(v=>[v.width,v.height,v.clientWidth,v.clientHeight])
  assert.deepEqual(view.slice(0,2),[width,height])
  assert.ok(Math.abs(view[2]*height/width-view[3])<=1)
  console.log('Decoded and displayed sizes',view)
  const diag=()=>JSON.parse(fs.readFileSync(path.join(process.env.MEDIA_REVIEW_HOME,media._meta.uri.split('/').pop()+'.notes.json.check'),'utf8'))
  for(let n=0;n<40&&['waiting','reading'].includes(diag().state);n++)await page.waitForTimeout(50)
  assert.equal(diag().state,'ready');console.log('Playback',diag())
  assert.equal(diag().chatBridge,true)
  if(diag().code===1 && frames<=100 && width*height<=2500000)assert.equal(diag().decodedFrames,frames)
  // Force a classic scrollbar while the chat frame is shorter than its content.
  await page.setViewportSize({width:736,height:1000})
  await page.locator('iframe').evaluate(el=>el.style.height='300px')
  await f.waitForFunction(()=>innerWidth===736 && innerHeight===300)
  const fullWidth=async()=>assert.deepEqual(await f.evaluate(()=>{
    document.documentElement.style.overflowY='scroll'
    const card=document.querySelector('#review-shot')
    return [innerWidth,document.documentElement.clientWidth,card.offsetWidth,card.offsetHeight>innerHeight]
  }),[736,736,736,true])
  await fullWidth()
  await f.click('#review-switch')
  await fullWidth()
  await f.evaluate(()=>{document.documentElement.style.overflowY='';window.scrollTo(0,0)})
  await page.locator('iframe').evaluate(el=>el.style.height='1000px')
  await page.setViewportSize({width:1024,height:1100})
  assert.equal(+await f.innerText('#total'),frames)
  const aligned=async()=>assert.deepEqual(await f.locator('.original canvas').boundingBox(),await f.locator('.stage>canvas').boundingBox())
  // The fixture ends in a neutral band and has a non-macroblock height.
  // Hardware AVC decoders may expose extra green lines below the real frame.
  async function bottomRow(){
    if(process.argv[2])return
    const maxTint=await f.locator('.original canvas').evaluate(canvas=>{
      const row=canvas.getContext('2d').getImageData(0,canvas.height-1,canvas.width,1).data
      let max=0
      for(let x=0;x<row.length;x+=4)max=Math.max(max,Math.abs(row[x+1]-(row[x]+row[x+2])/2))
      return max
    })
    assert.ok(maxTint<5,'Tint from padded decoder surface: '+maxTint)
  }
  await aligned()
  await bottomRow()
  await f.click('#play')
  await f.waitForFunction(()=>document.querySelector('.original').currentTime>.08)
  await f.waitForFunction(()=>document.querySelector('.original').paused,undefined,{timeout:30000})
  await wait(frames)
  await bottomRow()
  async function jump(n){await f.locator('#pos').evaluate((p,n)=>{p.value=n-1;p.dispatchEvent(new Event('input'))},n);await wait(n)}
  await jump(1)
  await f.click('[data-mode="метка"]')
  await f.click('.stage>canvas')
  await f.fill('#inline-note-0','First frame')
  await jump(frames)
  await f.click('#prev');await wait(frames-1);await f.click('#next');await wait(frames)
  await f.click('.stage>canvas');await f.fill('#inline-note-1','Last frame')
  await f.click('#earlier');await wait(1)
  assert.equal(await f.inputValue('#inline-note-0'),'First frame')
  await f.click('#later');await wait(frames)
  await f.click('#panel');assert.equal(await f.inputValue('#review-note-1'),'Last frame')
  await aligned()
  await f.click('#close-panel');await f.click('#review-switch')
  assert.equal(await f.isVisible('.stage>canvas'),false)
  await f.click('#review-switch');await wait(frames)
  await f.click('#pdf');await f.getByText('PDF saved to /tmp/review.pdf').waitFor()
  assert.equal(messages.length,0)
  await f.click('#send')
  await f.getByText('Sent to chat').waitFor()
  assert.equal(messages.length,1)
  assert.equal(messages[0].role,'user')
  const text=messages[0].content[0].text
  assert.ok(text.includes('Last frame')&&text.includes('"frame":'+(frames-1))&&!text.includes('review://'))
  await page.waitForTimeout(600)
  f=await load();await wait(1);await f.click('#review-switch')
  assert.equal(await f.innerText('#count'),'2')
  await f.click('#later');await wait(frames)
  assert.equal(await f.inputValue('#inline-note-1'),'Last frame')
  console.log('Original, frame stepping, edit, panel, collapse, PDF action, ui/message and reopen OK',width,height,frames)
  media=await call('show_review',{path:screen})
  f=await load();await f.waitForFunction(()=>document.querySelector('.original canvas')?.width===1280)
  await f.click('#review-switch');await f.click('.stage>canvas')
  assert.equal(await f.innerText('#count'),'1')
  for(const w of [1024,736,375,320]){
   await page.setViewportSize({width:w,height:1024})
   assert.ok(await f.evaluate(()=>document.body.scrollWidth<=innerWidth))
  }
  assert.deepEqual(errors,[])
  console.log('Image and responsive sizing OK')
 }finally{await browser.close()}
}
test().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>fs.rmSync(tmp,{recursive:true,force:true}))
