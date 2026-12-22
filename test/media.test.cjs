'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync,spawnSync} = require('node:child_process')
const {MediaStore} = require('../plugins/media-review/skills/media-review/scripts/media.cjs')

function setup(t, filename='clip.mov') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'media-store-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const options = {dir:path.join(root,'sessions'),downloads:path.join(root,'reports')}
  const file = path.join(root,filename)
  const video = filename.endsWith('.mov')
  if (filename.endsWith('.webp')) {
    // 1x1 lossless image for FFmpeg installations without a WebP encoder.
    fs.writeFileSync(file,Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==','base64'))
  } else execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=960x540:rate=25',
    '-frames:v',video?'12':'1',...(video?['-c:v','mjpeg','-q:v','2']:[]),file])
  return {options,file,store:new MediaStore(options)}
}

test('reassemble untouched MOV chunks after restart using only a private session token',async t=>{
  const {options,file,store} = setup(t)
  const before = fs.readFileSync(file)
  const media = await store.open(file)
  assert.equal(media.chunk,196608)
  assert.equal(media.mimeType,'video/quicktime')
  assert.equal(media.size,before.length)
  assert.ok(media.size > media.chunk)
  assert.match(media.uri,/^review:\/\/media\/[a-f0-9]{64}$/)
  assert.ok(['bt709','smpte170m'].includes(media.meta.matrix));assert.deepEqual(media.meta,{matrix:media.meta.matrix,name:'clip.mov',width:960,height:540,fps:25,movie:true,language:'en',frames:12})
  assert.equal(JSON.stringify(media).includes(path.dirname(file)),false)
  const index = fs.readdirSync(options.dir)
  assert.equal(index.length,1)
  const session = fs.statSync(path.join(options.dir,index[0]))
  assert.ok(session.size < 4096)
  if (process.getuid) {
    assert.equal(fs.statSync(options.dir).mode & 0o777,0o700)
    assert.equal(session.mode & 0o777,0o600)
  }
  const restart = new MediaStore(options)
  const chunks = []
  for (let i=0; i*media.chunk<media.size; i++) {
    const uri = media.uri+'/'+i
    const result = await restart.read(uri)
    assert.equal(result.uri,uri)
    assert.equal(result.mimeType,'application/octet-stream')
    chunks.push(Buffer.from(result.blob,'base64'))
  }
  assert.deepEqual(Buffer.concat(chunks),before)
  assert.deepEqual(fs.readFileSync(file),before)
  await assert.rejects(restart.read(media.uri+'/'+chunks.length),/range/)
})

test('reject invalid media references, unknown sessions and replaced sources',async t=>{
  const {file,store} = setup(t,'image.png')
  const {uri,meta} = await store.open(file)
  for(const u of [file,'file://'+file,uri,uri+'/00',uri+'/-1',uri+'/1.5',uri+'/0?x',uri+'/../0',uri+'/0/1',
    'review://media/'+'0'.repeat(64)+'/0']) await assert.rejects(store.read(u))
  await assert.rejects(store.open('relative.mov'))
  fs.renameSync(file,file+'.bak')
  fs.copyFileSync(file+'.bak',file)
  await assert.rejects(store.read(uri+'/0'),/changed/)
  await assert.rejects(store.exportPDF(uri,{source:meta,marks:[]}),/changed/)
})

test('still image formats preserve original bytes',async t=>{
  for (const [suffix,mime] of [['png','png'],['jpg','jpeg'],['webp','webp']]) {
    const {file,store} = setup(t,'still.'+suffix)
    const media = await store.open(file)
    assert.equal(media.mimeType,'image/'+mime)
    assert.equal(media.meta.movie,false)
    assert.equal(media.meta.frames,1)
    assert.deepEqual(Buffer.from((await store.read(media.uri+'/0')).blob,'base64'),fs.readFileSync(file))
  }
})

test('invalid PDF report cannot change source or use out-of-range frames and coordinates',async t=>{
  const {options,file,store} = setup(t,'still.png')
  const {uri,meta} = await store.open(file)
  const mark = {frame:0,tool:'метка',color:'red',xy:[[50,45]],text:'A'}
  for(const bad of [{source:{...meta,name:'other.mov'}},{currentFrame:1},{marks:[{...mark,xy:[[1000,45]]}]},
    {marks:[{...mark,frame:-1}]},{marks:[{...mark,tool:'unsupported'}]},{comment:{}}]) {
    await assert.rejects(store.exportPDF(uri,{source:meta,marks:[mark],...bad}),/Invalid review/)
  }
  assert.ok(!fs.existsSync(options.downloads))
})

const runtime = path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/python',
  process.platform==='win32'?'python.exe':'bin/python3')
const py = process.env.PYTHON || (fs.existsSync(runtime)?runtime:'python3')
test('PDF export uses the authorized source and never replaces an existing report',
  {skip:spawnSync(py,['-I','-c','import reportlab']).status!==0},async t=>{
    const {options,file,store} = setup(t,'test А.mov')
    const {uri,meta} = await store.open(file)
    const input = {source:meta,marks:[{frame:11,tool:'метка',color:'red',xy:[[50,45]],text:'Проверить'}]}
    const first = await store.exportPDF(uri,input)
    const bytes = fs.readFileSync(first)
    const second = await store.exportPDF(uri,{source:meta,marks:[],currentFrame:0})
    assert.notEqual(first,second)
    assert.equal(path.dirname(first),options.downloads)
    assert.equal(path.dirname(second),options.downloads)
    assert.equal(bytes.toString('ascii',0,4),'%PDF')
    assert.deepEqual(fs.readFileSync(first),bytes)
  })

test('playback diagnostics survive MCP restarts and stay opt-in',async t=>{
  const {options,file,store} = setup(t)
  const another = new MediaStore(options)
  const events=[]
  const observed=(id,part)=>events.push([id,part])
  for(const verifyPlayback of [false,true]){
    const media=await store.open(file,{verifyPlayback})
    const last=Math.ceil(media.size/media.chunk)-1
    await another.read(media.uri+'/0',observed)
    await another.read(media.uri+'/'+last,observed)
    assert.deepEqual(events,verifyPlayback?[[media.uri,'0'],[media.uri,String(last)]]:[])
  }
})
