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
