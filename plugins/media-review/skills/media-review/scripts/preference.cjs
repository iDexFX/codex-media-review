const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { randomUUID } = require('node:crypto')

function read(file) {
  try {
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.nlink !== 1) throw Error('Expected a regular, unlinked file at ' + file)
    const bytes = fs.readFileSync(file)
    const text = bytes.toString('utf8')
    if (!Buffer.from(text).equals(bytes)) throw Error('Expected UTF-8 at ' + file)
    return { text, mode: stat.mode & 0o777 }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return { text: '', mode: 0o600 }
  }
}

function configure(action) {
  if (!['enable', 'disable'].includes(action)) throw Error('Usage: node preference.cjs enable|disable')
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  if (!path.isAbsolute(home)) throw Error('CODEX_HOME must be absolute')
  const file = path.join(home, 'AGENTS.md')
  const { text, mode } = read(file)
  const marker = '<!-- idexfx-media-review:'
  const legacy = [
    '', '', marker + 'start -->',
    '## Media Review',
    'Whenever presenting images, screenshots, renders, frames or videos in chat, use the $media-review skill if available. Include an interactive preview without waiting for a markup request. Keep original files and respect requests for plain output.',
    marker + 'end -->', ''
  ].join(text.includes('\r\n') ? '\r\n' : '\n')
  const block = legacy.replace('Whenever presenting', 'When a submitted message contains only an image, video or local media path, or a short cue like “ревью”, “разметка” or “review”, use $media-review immediately and show just the interactive preview if possible. Follow any explicit or already agreed task instead. Whenever presenting')
  const existing = text.includes(block) ? block : text.includes(legacy) ? legacy : null
  const enabled = existing !== null
  if (text.replace(existing || '', '').includes(marker)) throw Error('Edited or duplicate Media Review block. Inspect ' + file)
  if (action === 'enable') {
    if (read(path.join(home, 'AGENTS.override.md')).text.trim()) throw Error('AGENTS.override.md takes priority. No changes made.')
    if (existing === block) return 'Already enabled in ' + file
    if (!enabled && /\$media-review\b|media-review\/build\.cjs/i.test(text)) throw Error('Existing Media Review instructions found. No changes made to ' + file)
  } else if (!enabled) return 'No managed preference in ' + file

  fs.mkdirSync(home, { recursive: true, mode: 0o700 })
  const temp = file + '.' + randomUUID()
  try {
    fs.writeFileSync(temp, enabled ? text.replace(existing, () => action === 'enable' ? block : '') : text + block, { flag: 'wx', mode })
    if (read(file).text !== text) throw Error('Instructions changed during setup. Retry.')
    fs.renameSync(temp, file)
  } finally {
    fs.rmSync(temp, { force: true })
  }
  return (action === 'disable' ? 'Removed preference from ' : 'Enabled preference in ') + file
}

try {
  console.log(configure(process.argv[2]))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
