const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const skill = path.resolve(__dirname, '../plugins/media-review/skills/media-review')

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'preference-'))
  t.after(() => fs.rmSync(home, { recursive: true, force: true }))
  const file = path.join(home, 'AGENTS.md')
  const run = (action, expected = 0) => {
    const result = spawnSync(process.execPath, ['scripts/preference.cjs', action], {
      cwd: skill, env: { ...process.env, CODEX_HOME: home }, encoding: 'utf8'
    })
    assert.equal(result.status, expected, result.stderr)
  }
  return { file, home, run, read: () => fs.readFileSync(file, 'utf8') }
}

test('fresh install and repeated removal', t => {
  const { run, read } = fixture(t)
  run('enable')
  assert.match(read(), /\$media-review/)
  run('disable')
  run('disable')
  assert.equal(read(), '')
})

test('preserves existing instructions and later additions', t => {
  const { file, run, read } = fixture(t)
  const prior = '# Правила\r\nСохранить'
  fs.writeFileSync(file, prior)
  run('enable')
  const first = read()
  run('enable')
  assert.equal(read(), first)
  fs.appendFileSync(file, '\r\n# More')
  run('disable')
  assert.equal(read(), prior + '\r\n# More')
})

test('leaves custom instructions, overrides and edited blocks alone', t => {
  const { file, home, run, read } = fixture(t)
  const custom = 'node ~/.codex/media-review/build.cjs'
  fs.writeFileSync(file, custom)
  run('enable', 1)
  run('disable')
  assert.equal(read(), custom)
  fs.writeFileSync(file, '')
  run('enable')
  const edited = read().replace('Whenever', 'Sometimes')
  fs.writeFileSync(file, edited)
  run('disable', 1)
  assert.equal(read(), edited)
  fs.writeFileSync(file, 'original')
  fs.writeFileSync(path.join(home, 'AGENTS.override.md'), 'override')
  run('enable', 1)
  assert.equal(read(), 'original')
})

test('upgrades the v0.2.1 preference in place and preserves adjacent text', t => {
  const { file, run, read } = fixture(t)
  const legacy = [
    'Before', '', '<!-- idexfx-media-review:start -->',
    '## Media Review',
    'Whenever presenting images, screenshots, renders, frames or videos in chat, use the $media-review skill if available. Include an interactive preview without waiting for a markup request. Keep original files and respect requests for plain output.',
    '<!-- idexfx-media-review:end -->', '\nAfter'
  ].join('\n')
  fs.writeFileSync(file, legacy)
  run('enable')
  const upgraded = read()
  assert.match(upgraded, /only an image, video or local media path/)
  assert.match(upgraded, /ревью/)
  run('enable')
  assert.equal(read(), upgraded)
  run('disable')
  assert.equal(read(), 'Before\nAfter')
  fs.writeFileSync(file, legacy)
  run('disable')
  assert.equal(read(), 'Before\nAfter')
})
