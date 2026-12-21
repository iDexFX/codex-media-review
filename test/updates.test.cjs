const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const scripts = path.resolve(__dirname, '../plugins/media-review/skills/media-review/scripts')
const { checkUpdates, newer } = require(path.join(scripts, 'updates.cjs'))

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'media-review-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const messages = [], calls = []
  const options = {
    env: { XDG_CACHE_HOME: root }, now: Date.now(),
    notify: m => messages.push(m),
    request: async url => {
      calls.push(url)
      return { ok: true, json: async () => ({ tag_name: 'v99.0.0' }) }
    }
  }
  return { root, messages, calls, options }
}

test('stable numeric versions only', () => {
  for (const tag of ['v0.10.0', '1.0.0', 'v0.9.4']) assert.ok(newer(tag, '0.9.3'))
  for (const tag of ['v0.9.3', '0.8.99', '1.0.0-beta', 'v1.02.0', null, '1.0.0\nrun']) {
    assert.equal(newer(tag, '0.9.3'), false)
  }
})

test('one request and notification per rolling day', async t => {
  const { calls, messages, options } = fixture(t)
  await Promise.all([checkUpdates(options), checkUpdates(options)])
  await checkUpdates({ ...options, now: options.now + 86399999 })
  assert.deepEqual(calls, ['https://api.github.com/repos/iDexFX/codex-media-review/releases/latest'])
  assert.equal(messages.length, 1)
  assert.match(messages[0], /releases\/tag\/v99\.0\.0$/)
  await checkUpdates({ ...options, now: options.now + 86400000 })
  assert.equal(calls.length, 2)
})

test('opt out skips cache and network', async t => {
  const { root, calls, options } = fixture(t)
  options.env.MEDIA_REVIEW_NO_UPDATE_CHECK = '1'
  await checkUpdates(options)
  assert.deepEqual(fs.readdirSync(root), [])
  assert.equal(calls.length, 0)
})

test('offline attempts are cached', async t => {
  const { calls, messages, options } = fixture(t)
  await checkUpdates({ ...options, request: async () => { throw Error('offline') } })
  await checkUpdates(options)
  assert.equal(calls.length, 0)
  assert.equal(messages.length, 0)
})

test('bad cache recovers, invalid releases stay silent', async t => {
  for (const release of [null, {tag_name:'v99.0.0', draft:true}, {tag_name:'v99.0.0', prerelease:true}, {tag_name:'0.0.1'}]) {
    const { root, options, messages } = fixture(t)
    const dir = path.join(root, 'codex-media-review')
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, 'updates.json'), '{')
    await checkUpdates({ ...options, request: async () => ({ok:true, json:async () => release}) })
    assert.equal(messages.length, 0)
    await checkUpdates({ ...options, now:options.now + 86400000 })
    assert.equal(messages.length, 1)
  }
})

test('real still and clip previews with a timed-out mock request', t => {
  const { root } = fixture(t)
  fs.writeFileSync(path.join(root, 'mock.cjs'), `
    global.fetch = (_, {signal}) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => process.exit(2), 4000)
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) })
    })
  `)
  const opts = {cwd:root, env:{...process.env, CODEX_HOME:root, XDG_CACHE_HOME:root, MEDIA_REVIEW_NO_UPDATE_CHECK:'0'}, timeout:8000}
  for (const [file, type, count] of [['still.png','image/jpeg',1], ['clip.mp4','video/mp4',12]]) {
    execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=size=128x96:rate=12','-frames:v',String(count),file], opts)
    execFileSync(process.execPath, ['-r','./mock.cjs',path.join(scripts,'build.cjs'),file,file+'.html'], opts)
    assert.ok(fs.readFileSync(path.join(root,file+'.html'),'utf8').includes('data:'+type+';base64,'))
  }
})
