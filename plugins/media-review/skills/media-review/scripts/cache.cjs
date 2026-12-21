const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createHash } = require('node:crypto')

function inspect(file) {
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 990000) return
  const html = fs.readFileSync(file, 'utf8')
  if (!html.startsWith('<div id="review-shot">') ||
      !html.includes("document.getElementById('review-shot')") ||
      !html.includes("media.src='data:video/mp4;base64,") ||
      !html.includes('sendFollowUpMessage')) return
  const meta = html.match(/,meta=(\{[^\r\n]+\})\r?\n/)
  if (!meta) return
  try { if (JSON.parse(meta[1]).movie !== true) return } catch { return }
  return { file, bytes: stat.size, modified: stat.mtimeMs, inode: stat.ino,
    hash: createHash('sha256').update(html).digest('hex') }
}

function main(args) {
  const match = /^(?:--days ([1-9]\d{0,4}) )?(?:--delete ([a-f0-9]{64}) )?$/.exec(args.length ? args.join(' ') + ' ' : '')
  if (!match) throw Error('Usage: node cache.cjs [--days 30] [--delete REPORT_ID]')
  const days = Number(match[1] || 30)
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  if (!path.isAbsolute(home)) throw Error('CODEX_HOME must be absolute')
  const root = path.join(home, 'visualizations')
  const cutoff = Date.now() - days * 86400000
  const candidates = []
  let count = 0, bytes = 0
  function walk(dir, depth) {
    if (!fs.lstatSync(dir).isDirectory()) return
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory() && depth < 4) walk(file, depth + 1)
      if (!entry.isFile() || !entry.name.endsWith('.html')) continue
      const item = inspect(file)
      if (!item) continue
      count++
      bytes += item.bytes
      if (item.modified < cutoff) candidates.push(item)
    }
  }
  if (fs.existsSync(root)) walk(root, 0)
  candidates.sort((a,b) => a.file.localeCompare(b.file))
  const id = createHash('sha256').update(JSON.stringify([days, candidates])).digest('hex')
  const report = { days, count, bytes, eligible: candidates.length,
    eligibleBytes: candidates.reduce((sum, item) => sum + item.bytes, 0),
    paths: candidates.map(item => path.relative(root, item.file)), deleted: 0 }
  if (match[2]) {
    if (match[2] !== id) throw Error('Preview list changed. Run a fresh report.')
    for (const item of candidates) {
      if (fs.realpathSync(item.file) !== path.join(fs.realpathSync(home), path.relative(home, item.file)) ||
          JSON.stringify(inspect(item.file)) !== JSON.stringify(item)) throw Error('Preview changed. Run a fresh report.')
      fs.unlinkSync(item.file)
      report.deleted++
    }
  } else if (candidates.length) report.reportId = id
  if (report.deleted) void require('./cache-hint.cjs').invalidate()
  console.log(JSON.stringify(report, null, 2))
}

try { main(process.argv.slice(2)) } catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
