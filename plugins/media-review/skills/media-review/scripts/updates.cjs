const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { version } = require('../../../plugin.json')

const day = 86400000
const repo = 'iDexFX/codex-media-review'

function newer(tag, installed) {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
  if (typeof tag !== 'string' || tag.length > 64 || !match.test(tag) || !match.test(installed)) return false
  const parts = value => value.replace(/^v/, '').split('.').map(BigInt)
  const current = parts(installed)
  for (const [i, part] of parts(tag).entries()) {
    if (part !== current[i]) return part > current[i]
  }
  return false
}

async function checkUpdates({ env = process.env, now = Date.now(), request = globalThis.fetch,
                              timeout = 1200, notify = console.error } = {}) {
  if (env.MEDIA_REVIEW_NO_UPDATE_CHECK === '1') return
  try {
    const root = env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache')
    const dir = path.join(root, 'codex-media-review')
    const cache = path.join(dir, 'updates.json')
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })

    // Serialize the short cache reservation, including simultaneous builds.
    const lock = cache + '.lock'
    if (fs.existsSync(lock) && now - fs.statSync(lock).mtimeMs > day) fs.unlinkSync(lock)
    fs.writeFileSync(lock, '', { flag: 'wx', mode: 0o600 })
    const save = state => {
      const temp = cache + '.' + process.pid + '.tmp'
      fs.writeFileSync(temp, JSON.stringify(state), { mode: 0o600 })
      fs.renameSync(temp, cache)
    }
    try {
      let last
      try { last = JSON.parse(fs.readFileSync(cache, 'utf8'))?.checkedAt } catch {}
      if (Number.isSafeInteger(last) && last <= now && now - last < day) return
      save({ checkedAt: now })
    } finally {
      fs.unlinkSync(lock)
    }

    const response = await request('https://api.github.com/repos/' + repo + '/releases/latest', {
      headers: { 'User-Agent': 'codex-media-review/' + version },
      redirect: 'error',
      signal: AbortSignal.timeout(timeout)
    })
    if (!response.ok) return
    const release = await response.json()
    const tag = release.tag_name
    if (release.draft || release.prerelease || !newer(tag, version)) return
    notify('Media Review ' + tag + ' available (installed ' + version + '). https://github.com/' + repo + '/releases/tag/' + tag)
    save({ checkedAt: now, latest: tag })
  } catch {
    // Network, cache and permission failures must never break a preview.
  }
}

module.exports = { checkUpdates, newer }
