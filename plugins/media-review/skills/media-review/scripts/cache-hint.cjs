const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const day = 86400000

function locations() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  const root = path.join(home, 'visualizations')
  const dir = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'codex-media-review')
  if (!path.isAbsolute(root) || !path.isAbsolute(dir)) throw Error('Invalid cache location')
  const key = createHash('sha256').update(root).digest('hex').slice(0, 16)
  return { root, state: path.join(dir, 'video-' + key + '.json') }
}

async function findOld(dir, cutoff, result, depth = 0) {
  if (!(await fs.lstat(dir)).isDirectory()) return false
  for await (const entry of await fs.opendir(dir)) {
    // After the first match, inspect at most 64 more entries across all directories.
    if (result.bytes && ++result.extra > 64) return true
    const file = path.join(dir, entry.name)
    try {
      if (entry.isDirectory() && depth < 4 && await findOld(file, cutoff, result, depth + 1)) return true
      if (!entry.isFile() || !entry.name.endsWith('.html')) continue
      const stat = await fs.lstat(file)
      if (!stat.isFile() || stat.nlink !== 1 || stat.mtimeMs >= cutoff || stat.size > 990000) continue
      // Only inspect the template header, never decode or hash the video.
      const handle = await fs.open(file, 'r')
      try {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(16384))
        const header = buffer.toString('utf8', 0, bytesRead)
        if (header.startsWith('<div id="review-shot">') &&
            header.includes("document.getElementById('review-shot')") &&
            header.includes("media.src='data:video/mp4;base64,") &&
            /,meta=\{[^\r\n]*"movie":true\}/.test(header)) result.bytes += stat.size
      } finally { await handle.close() }
    } catch { result.skipped = true }
  }
  return false
}

async function cached(state, now) {
  try {
    const saved = JSON.parse(await fs.readFile(state, 'utf8'))
    if (saved.at <= now && now - saved.at < day && Number.isSafeInteger(saved.bytes) && saved.bytes >= 0)
      return { bytes: saved.bytes, partial: saved.partial === true }
  } catch {}
}

async function check(now = Date.now(), background = false) {
  const { root, state } = locations()
  const hit = await cached(state, now)
  if (hit) return hit
  if (background) {
    // At most one short-lived scanner on a cold cache. Its exit never holds up the CLI.
    const child = require('node:child_process').spawn(process.execPath, [__filename], {
      stdio: 'ignore', windowsHide: true
    })
    child.unref()
    return new Promise(resolve => {
      child.once('error', () => resolve(false))
      child.once('exit', () => resolve(cached(state, Date.now())))
    })
  }
  await fs.mkdir(path.dirname(state), { recursive: true, mode: 0o700 })
  const lock = state + '.lock'
  try {
    if (now - (await fs.lstat(lock)).mtimeMs > day) await fs.unlink(lock)
  } catch {}
  await fs.writeFile(lock, '', { flag: 'wx', mode: 0o600 })
  try {
    const recent = await cached(state, now)
    if (recent) return recent
    const result = { bytes: 0, extra: 0, skipped: false }
    const limited = await findOld(root, now - 30 * day, result).catch(() => true)
    const estimate = { bytes: result.bytes, partial: limited || result.skipped }
    const temp = state + '.' + process.pid
    await fs.writeFile(temp, JSON.stringify({ at: now, ...estimate }), { flag:'wx', mode:0o600 })
    await fs.rename(temp, state)
    return estimate
  } finally { await fs.unlink(lock) }
}

async function invalidate() {
  try { await fs.unlink(locations().state) } catch {}
}

if (require.main === module) {
  check().catch(() => { process.exitCode = 1 })
}
module.exports = { check: now => check(now).catch(() => false),
  background: () => check(Date.now(), true).catch(() => false), invalidate }
