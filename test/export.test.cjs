const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {spawnSync,execFileSync} = require('node:child_process')
const skill=path.resolve(__dirname,'../plugins/media-review/skills/media-review')
const template=fs.readFileSync(path.join(skill,'assets/review.html'),'utf8')
test('marked frame navigation sorts, merges and wraps',()=>{
 const js=template.slice(template.indexOf('function markedFrames'),template.indexOf('function jump'))
 const {markedFrames,adjacent}=new Function(js+';return {markedFrames,adjacent}')()
 const list=markedFrames([81,0,45,45].map(frame=>({frame})))
 assert.deepEqual(list,[0,45,81])
 assert.equal(adjacent(list,0,-1),81)
 assert.equal(adjacent(list,81,1),0)
 assert.equal(adjacent(list,12,1),45)
 assert.equal(adjacent(list,12,-1),0)
 assert.equal(adjacent([12],12,-1),12)
})
test('PDF request includes current frame and all comments',async()=>{
 const js=template.slice(template.indexOf("q('#pdf').onclick"),template.indexOf("q('#send').onclick"))
 const button={},msg={},requests=[]
 const data=()=>({marks:[],comment:'Заметка'})
 new Function('q','meta','root','window','msg','media','frame','data','tr',js)(
  ()=>button,{movie:true},{lang:'ru'},{openai:{sendFollowUpMessage:r=>requests.push(r)}},msg,{pause(){}},8,data,t=>t)
 await button.onclick({currentTarget:button})
 assert.match(requests[0].prompt,/Заметка/)
 assert.match(requests[0].prompt,/"currentFrame":8/)
 assert.equal(button.disabled,false)
})
const py=process.env.PYTHON || 'python3'
test('export groups annotations and protects existing PDFs',{skip:spawnSync(py,['-c','import reportlab']).status!==0},t=>{
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'report-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const file=path.join(dir,'sample.mp4')
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=128x96:rate=12','-frames:v','12',file])
 const source={name:'sample.mp4',width:128,height:96,fps:12,movie:true}
 const marks=[8,1,1].map(frame=>({frame,tool:'кисть',color:'red',xy:[[1,2],[9,8]],text:'Пример'}))
 function pdf(name,items){
  const out=path.join(dir,name+'.pdf')
  const result=spawnSync(py,[path.join(skill,'scripts/export_pdf.py'),file,out],{input:JSON.stringify({source,marks:items,currentFrame:6})})
  assert.equal(result.status,0,result.stderr.toString())
  const bytes=fs.readFileSync(out)
  assert.equal(bytes.toString('ascii',0,4),'%PDF')
  return bytes.toString('latin1').match(/\/Type \/Page\b/g).length
 }
 assert.equal(pdf('frames',marks),2)
 assert.equal(pdf('current',[]),1)
 assert.throws(()=>pdf('current',marks))
})
