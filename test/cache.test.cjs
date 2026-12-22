const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const skill = path.resolve(__dirname, '../plugins/media-review/skills/media-review')
const template = fs.readFileSync(path.join(skill, 'assets/review.html'), 'utf8')
const video = template.replace('META_JSON', '{"movie":true}').replace('MEDIA_URI', 'data:video/mp4;base64,AAAA')

function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'review-cache-'))
  t.after(() => fs.rmSync(home, {recursive:true, force:true}))
  const dir = path.join(home, 'visualizations/2026/12/21/thread')
  fs.mkdirSync(dir, {recursive:true})
  const write = (name, data, age = 45) => {
    const file = path.join(dir,name)
    fs.writeFileSync(file,data)
    const time = new Date(Date.now() - age*86400000)
    fs.utimesSync(file,time,time)
    return file
  }
  const run = (args=[], status=0) => {
    const result = spawnSync(process.execPath,['scripts/cache.cjs', ...args], {
      cwd:skill, env:{...process.env,CODEX_HOME:home,XDG_CACHE_HOME:home}, encoding:'utf8'
    })
    assert.equal(result.status,status,result.stderr)
    return status ? result.stderr : JSON.parse(result.stdout)
  }
  return { home, dir, write, run }
}

test('report and delete only old video previews', t => {
  const { dir, write, run } = setup(t)
  const old = write('old.html',video)
  write('recent.html',video,1)
  write('still.html',video.replace('video/mp4','image/jpeg').replace('true','false'))
  write('other.html','<video></video>')
  write('original.mov',video)
  fs.symlinkSync(old,path.join(dir,'link.html'))
  const hard = write('hard.html', video)
  fs.linkSync(hard,path.join(dir,'alias.html'))
  const report = run()
  assert.equal(report.count,2)
  assert.equal(report.eligible,1)
  assert.equal(report.eligibleBytes,Buffer.byteLength(video))
  assert.ok(fs.existsSync(old))
  assert.equal(run(['--days','60']).eligible,0)
  assert.equal(run(['--delete',report.reportId]).deleted,1)
  assert.ok(!fs.existsSync(old))
  assert.equal(fs.readdirSync(dir).length,7)
  assert.equal(run().eligible,0)
})

test('refuse stale reports and invalid arguments', t => {
  const { write, run } = setup(t)
  const file = write('old.html',video)
  const report = run()
  write('old.html',video.replace('AAAA','BBBB'))
  assert.match(run(['--delete',report.reportId],1),/changed/)
  for (const args of [['--days','0'],['--delete'],['--days','-1']]) run(args,1)
  assert.ok(fs.existsSync(file))
})

test('daily hint caches absence and presence, cleanup resets it', t => {
  const { home, write, run } = setup(t)
  const now = Date.now()
  const check = time => {
    const result = spawnSync(process.execPath,['-e',
      "require('./scripts/cache-hint.cjs').check("+time+").then(value=>console.log(JSON.stringify(value)))"], {
      cwd:skill, env:{...process.env,CODEX_HOME:home,XDG_CACHE_HOME:home}, encoding:'utf8'
    })
    assert.equal(result.status,0,result.stderr)
    return JSON.parse(result.stdout)
  }
  write('recent.html', video, 2)
  write('image.html', video.replace('video/mp4','image/jpeg').replace('true','false'))
  assert.equal(check(now).bytes, 0)
  write('old.html', video)
  assert.equal(check(now+86399999).bytes, 0)
  assert.deepEqual(check(now+86400000), {bytes:Buffer.byteLength(video), partial:false})
  const report = run()
  run(['--delete',report.reportId])
  assert.equal(check(now+86400001).bytes, 0)
  for(let i=0;i<80;i++) write('extra-'+i+'.html',video)
  const estimate = check(now+2*86400000+1)
  assert.ok(estimate.partial)
  assert.ok(estimate.bytes > 0 && estimate.bytes <= 65*Buffer.byteLength(video))
})

test('button requests review only when supported and eligible', async () => {
  const code = template.slice(template.indexOf('const cleanup='),template.indexOf("q('.label').textContent"))
  const bind = new Function('q','meta','root','host','msg',code)
  const span = {}
  const button = {hidden:true,querySelector:()=>span}
  const sent = []
  const host = {openai:{sendFollowUpMessage:async request=>sent.push(request)}}
  const setupButton = (movie,oldVideos,api=host) => bind(()=>button,{movie,oldVideos},{lang:'ru'},api.openai,{})
  setupButton(false,true)
  setupButton(true,false)
  setupButton(true,true,{})
  assert.equal(button.hidden,true)
  setupButton(true,{bytes:12345678,partial:true})
  assert.match(span.textContent,/не менее 12,3.МБ/)
  setupButton(true,{bytes:358228,partial:false})
  assert.match(span.textContent,/≈.358,2.КБ/)
  assert.equal(button.hidden,false)
  await Promise.all([button.onclick(),button.onclick()])
  assert.equal(sent.length,1)
  assert.match(sent[0].prompt,/Пока ничего не удаляй/)
  assert.equal(button.hidden,true)
})
