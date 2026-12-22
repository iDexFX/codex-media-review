const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const path = require('node:path')
const source = fs.readFileSync(process.env.MEDIA_REVIEW_BRIDGE || path.join(__dirname,'../plugins/media-review/skills/media-review/assets/bridge.js'),'utf8')
function setup({fallback=false, bad=false, data=Buffer.from('original-codec!')}={}) {
  const calls = []
  const loading = {}
  const uri = 'review://media/abc'
  let host, url, booted
  const get = id=>id==='mr-loading'?loading:{}
  const doc = {getElementById:get, addEventListener(){}, body:{getBoundingClientRect:()=>({height:300.4})}}
  const hooks = {}
  const state = {modelContent:{marks:[{frame: 2}]}}
  const chunk=196608
  const meta={name:'file.mov'}
  function deliver(msg) { hooks.message({source:parent,origin:'https://test',data:{jsonrpc:'2.0',...msg}}) }
  function handle(msg) {
    calls.push(msg)
    const {id,method,params} = msg
    switch(method){
      case 'ui/initialize': return deliver({id, result:{hostCapabilities:{serverResources:{},serverTools:{},message:{}}}})
      case 'ui/notifications/initialized': return deliver({method:'ui/notifications/tool-result',params:{_meta:{uri,meta,size:data.length,chunk,mimeType:'video/quicktime'}}})
      case 'resources/read':
      case 'tools/call': {
        if (method==='resources/read'&&fallback) return deliver({id,error:{code:-32601,message:'no resource proxy'}})
        if (params.name==='export_review_pdf') return deliver({id,result:{structuredContent:{path:'/tmp/test.pdf'}}})
        if (params.name==='save_review_notes') return deliver({id,result:{}})
        const ref = params.uri||params.arguments.uri
        const part = ref.split('/').pop()
        const item = part==='notes'?{uri:ref,text:JSON.stringify(state)}:{uri:ref,blob:bad?'':data.subarray(part*chunk,(Number(part)+1)*chunk).toString('base64')}
        return deliver({id,result:method==='resources/read'?{contents:[item]}:{_meta:{item}}})
      }
      case 'ui/message': return deliver({id,result:{}})
    }
  }
  const parent = {postMessage:msg=>queueMicrotask(()=>handle(msg))}
  class Observer {constructor(callback){ this.callback=callback }observe(){this.callback()}disconnect(){}}
  const window = {parent,addEventListener:(k,f)=>hooks[k]=f, removeEventListener:k=>delete hooks[k],
    reviewBoot(m, objUrl, api) { booted=m;url=objUrl;host=api }}
  vm.runInNewContext(source, {window,document:doc,console,setTimeout,clearTimeout,requestAnimationFrame:setImmediate, ResizeObserver:Observer,
    Uint8Array,Blob,URL,atob,structuredClone})
  return {calls,loading,state, meta, get host(){return host},get booted(){return booted},get url(){return url},close:()=>hooks.pagehide({})}
}
const settle = () => new Promise(resolve=>setImmediate(resolve))
for (const fallback of [false,true]) test('MCP apps transport via '+(fallback?'tools/call':'resources/read'),async t=>{
  const data = process.env.MOV?fs.readFileSync(process.env.MOV):Buffer.alloc(400000,46)
  const app = setup({fallback,data})
  t.after(app.close)
  await settle()
  await settle()
  assert.equal(app.booted,app.meta)
  assert.deepEqual(Buffer.from(await require('node:buffer').resolveObjectURL(app.url).arrayBuffer()),data)
  assert.deepEqual(JSON.parse(JSON.stringify(app.host.widgetState)),app.state)
  assert.equal(app.calls.find(c=>c.method==='ui/notifications/size-changed').params.height,301)
  assert.equal(await app.host.exportPDF({marks:[]}),'/tmp/test.pdf')
  await app.host.sendFollowUpMessage({title:'Notes',prompt:'Hello'})
  assert.equal(app.calls.find(c=>c.method==='ui/message').params.content[0].text,'Hello')
  if(fallback)assert.ok(app.calls.some(c=>c.params.name==='read_review_data'))
  await app.host.setWidgetState({modelContent:{marks:[]}})
  await app.host.setWidgetState({modelContent:{marks:[{frame:5}]}})
  await new Promise(resolve=>setTimeout(resolve,450))
  const saves=app.calls.filter(c=>c.params.name==='save_review_notes')
  assert.equal(saves.length,1)
  assert.equal(saves[0].params.arguments.modelContent.marks[0].frame,5)
})
test('truncated chunk never sent to reviewBoot',async t=>{
  const app=setup({bad:true})
  t.after(app.close)
  await settle()
  assert.equal(app.host,undefined)
  assert.match(app.loading.textContent,/Incomplete/)
})
