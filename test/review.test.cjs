const test = require('node:test')
const assert = require('node:assert/strict')
const template = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../plugins/media-review/skills/media-review/assets/review.html'), 'utf8')

test('view mode is the default and toggling preserves playback position', () => {
  const block = template.slice(template.indexOf('function setReview('), template.indexOf('review.onclick='))
  const media = {currentTime:3.32, readyState:1, pause(){}}
  const review = {setAttribute(k,v){this[k]=v}}
  const root = {classList:{toggle(k,v){root[k]=v}}}
  const set = new Function('media','meta','root','review','q','tr','showNotes','sync','draw',block+';return setReview')(
    media,{movie:true},root,review,()=>({}),s=>s,()=>{},()=>{},()=>{})
  assert.match(template,/setReview\(false\)\s*new ResizeObserver/)
  for(const open of [false,true,false]){
    set(open)
    assert.equal(root['view-only'],!open)
    assert.equal(media.controls,!open)
    assert.equal(review['aria-expanded'],String(open))
    assert.equal(media.currentTime,3.32)
  }
})

test('inline editor filters frames, syncs sidebar, supports Escape and Enter',()=>{
  const block=template.slice(template.indexOf('function showNotes('),template.indexOf('function openPanel('))
  const rows=[],sidebar={},panel={hidden:true}
  const inline={replaceChildren(){rows.length=0},append(row){rows.push(row)},get childElementCount(){return rows.length}}
  const document={createElement(){return {style:{},setAttribute(){},append(id,field){this.field=field},blur(){this.blurred=true}}}}
  const marks=[0,5,5].map(frame=>({frame,text:'Original',color:'red'}))
  const show=new Function('inline','panel','root','meta','media','marks','frame','document','tr','q','save',block+';return showNotes')(
    inline,panel,{classList:{contains:()=>false}},{movie:true},{paused:true},marks,5,document,s=>s,()=>sidebar,()=>{})
  show()
  assert.equal(rows.length,2)
  const field=rows[0].field
  field.onfocus()
  field.value='Edited'
  field.oninput()
  assert.equal(sidebar.value,'Edited')
  assert.equal(marks[1].text,'Edited')
  assert.ok(panel.hidden)
  field.onkeydown({key:'Enter',shiftKey:true})
  assert.ok(!field.blurred)
  field.onkeydown({key:'Escape',preventDefault(){}})
  assert.equal(sidebar.value,'Original')
  assert.equal(marks[1].text,'Original')
  field.value='Saved'
  field.oninput()
  field.onkeydown({key:'Enter',preventDefault(){}})
  assert.equal(marks[1].text,'Saved')
  panel.hidden=false
  show()
  assert.ok(inline.hidden)
})

test('Review and Collapse share the left edge in both modes',()=>{
  assert.match(template,/#review-shot #review-switch\{order:-1;margin-left:0;margin-right:auto\}/)
  assert.match(template,/#review-shot \.label\{text-align:right\}/)
  assert.match(template,/#review-shot \.heading\{padding:3px 12px 3px 5px\}/)
})
