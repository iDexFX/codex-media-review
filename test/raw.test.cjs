'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const {rawFrame}=require('../plugins/media-review/skills/media-review/scripts/raw.cjs')

function setup(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'review-raw-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const meta={name:'Frame test.mov',width:320,height:134,frames:9,movie:true}
  const file=path.join(root,meta.name)
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x134:rate=25','-frames:v','9','-c:v','mpeg4','-bf','2',file])
  const s=fs.statSync(file,{bigint:true})
  const version=[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':')
  return {file,meta,version}
}

test('I420 planes match ffmpeg, including ordered, repeated and out-of-order frame requests',async t=>{
  const {file,meta,version}=setup(t)
  const ref=execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:v:0','-pix_fmt','yuv420p','-f','rawvideo','pipe:1'])
  const bytes=meta.width*meta.height*3/2
  assert.equal(bytes*meta.frames,ref.length)
  const order=[0,1,2,7,3,3,4,5,6,7,8]
  const results=await Promise.all(order.map(i=>rawFrame(file,meta,i,version)))
  for(const [n,frame] of results.entries()){
    const start=order[n]*bytes
    assert.deepEqual(frame,ref.subarray(start,start+bytes))
  }
  assert.deepEqual(fs.readdirSync(path.dirname(file)),[meta.name])
})

test('raw decoder rejects unsafe inputs and stale buffered frames',async t=>{
  const {file,meta,version}=setup(t)
  for(const i of [-1,1.5,NaN,meta.frames,'0']) await assert.rejects(rawFrame(file,meta,i,version),/range/)
  await assert.rejects(rawFrame(meta.name,meta,0,version),/source/)
  await assert.rejects(rawFrame(file,{...meta,width:65536},0,version),/dimensions/)
  await rawFrame(file,meta,0,version)
  fs.renameSync(file,file+'.bak')
  fs.copyFileSync(file+'.bak',file)
  await assert.rejects(rawFrame(file,meta,1,version),/changed/)
})
