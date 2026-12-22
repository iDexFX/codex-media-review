// Run with: node test/mcp-integration.mjs [absolute-path-to-a-movie]
// Starts a local Codex app-server with an ephemeral thread. No model turn or chat message.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../plugins/media-review/skills/media-review/scripts/server.cjs', import.meta.url))
const server = 'mr_local'
const home = realpathSync(mkdtempSync(join(tmpdir(), 'media-review-transport-')))

function startCodex() {
  const cmd = JSON.stringify(process.execPath)
  const args = JSON.stringify([script])
  const dir = JSON.stringify(join(home, 'sessions'))
  const env = `{MEDIA_REVIEW_HOME=${dir},MEDIA_REVIEW_AUTO_UPDATE="0",MEDIA_REVIEW_NO_UPDATE_CHECK="1"}`
  const proc = spawn('codex', ['app-server',
    '-c', `mcp_servers.${server}={command=${cmd},args=${args},env=${env}}`,
    '-c', 'analytics.enabled=false', '-c', 'features.apps=false'
  ], {
    cwd: home,
    env: { HOME: home, CODEX_HOME: home, PATH: process.env.PATH, TMPDIR: home, RUST_LOG: 'error' },
    stdio: ['pipe', 'pipe', 'inherit']
  })

  let id = 0
  let pending
  const stopped = new Promise(resolve => proc.once('close', resolve))
  function fail(error) { pending?.reject(error) }
  proc.on('error', fail)
  proc.stdin.on('error', fail)
  proc.once('exit', code => fail(Error('Codex exited unexpectedly with code ' + code)))
  createInterface({ input: proc.stdout }).on('line', line => {
    try {
      const msg = JSON.parse(line)
      if (pending && msg.id === pending.id) pending.resolve(msg)
    } catch (error) { fail(error) }
  })
  const send = obj => proc.stdin.write(JSON.stringify(obj) + '\n')
  async function ask(method, params) {
    const timer = setTimeout(() => fail(Error('Timed out waiting for ' + method)), 30000)
    try {
      const reply = await new Promise((resolve, reject) => {
        pending = { id: ++id, resolve, reject }
        send({ id, method, params })
      })
      if (reply.error) throw Error(method + ' failed: ' + reply.error.message)
      return reply.result
    } finally { clearTimeout(timer); pending = undefined }
  }
  async function close() {
    proc.stdin.end()
    const timer = setTimeout(() => proc.kill(), 2000)
    await stopped
    clearTimeout(timer)
  }
  return { ask, send, close }
}

async function verify({ ask, send }, path) {
  await ask('initialize', {clientInfo:{name:'media_review_integration',version:'1'},capabilities:{experimentalApi:true}})
  send({method:'initialized'})
  const {thread} = await ask('thread/start', {ephemeral:true,cwd:home,sandbox:'read-only',approvalPolicy:'never'})
  const threadId = thread.id
  const status = await ask('mcpServerStatus/list', {threadId,serverName:server})
  const registration = status.data.find(d => d.name === server)
  assert.ok(registration?.tools?.show_review, 'Missing local MCP tool')
  const call = async (tool, args) => {
    const result = await ask('mcpServer/tool/call', {threadId,server,tool,arguments:args})
    if (result.isError) throw Error(tool + ' failed: ' + result.content[0]?.text)
    return result
  }
  const read = async uri => {
    const {contents} = await ask('mcpServer/resource/read', {threadId,server,uri})
    assert.equal(contents.length, 1)
    assert.equal(contents[0].uri, uri)
    return contents[0]
  }
  const ui = await read(registration.tools.show_review._meta.ui.resourceUri)
  assert.equal(ui.mimeType, 'text/html;profile=mcp-app')
  assert.match(ui.text, /Send to chat/)
  const result = await call('show_review', {path})
  const {uri,chunk,size,mimeType,meta} = result._meta
  const visible = JSON.stringify([result.content,result.structuredContent])
  assert.ok(result.content.every(c => c.type === 'text'))
  assert.ok(visible.length < 4096 && !visible.includes(uri), 'Unexpected payload in model-visible results')
  assert.match(mimeType, /^video\//)
  assert.equal(size, statSync(path).size)
  assert.equal(meta.name, basename(path))
  assert.ok(meta.movie && meta.fps > 0 && meta.width > 0 && meta.height > 0)
  assert.ok(Number.isSafeInteger(chunk) && chunk > 0 && chunk <= 1024 * 1024)

  const source = await open(path, 'r')
  const hash = createHash('sha256')
  const count = Math.ceil(size / chunk)
  try {
    for (let i = 0; i < count; ++i) {
      const expected = Buffer.alloc(Math.min(chunk, size - i * chunk))
      const readInfo = await source.read(expected, 0, expected.length, i * chunk)
      assert.equal(readInfo.bytesRead, expected.length)
      const part = await read(uri + '/' + i)
      const bytes = Buffer.from(part.blob, 'base64')
      assert.ok(bytes.equals(expected), 'Byte mismatch in chunk ' + i)
      assert.ok(!visible.includes(part.blob.slice(0, 100)) || bytes.length < 75)
      hash.update(bytes)
    }
  } finally { await source.close() }
  const modelContent = {source:meta, marks:[{frame:0,tool:'метка',color:'red',xy:[[1,1]],text:'Point 1'}], comment:'Local integration test'}
  await call('save_review_notes', {uri,modelContent})
  const saved = JSON.parse((await read(uri + '/notes')).text).modelContent
  assert.deepEqual(saved, modelContent)
  console.log('Dock UI, original bytes and saved notes verified', {size, count, sha256:hash.digest('hex')})
}

try {
  const path = process.argv[2] || join(home, 'Original test clip.mov')
  assert.ok(isAbsolute(path), 'Specify an absolute movie path')
  if (!process.argv[2]) {
    execFileSync('ffmpeg', ['-v','error','-n','-f','lavfi','-i','testsrc2=size=640x270:rate=25',
      '-frames:v','32','-c:v','mpeg4','-q:v','3','-movflags','+faststart',path])
  }
  const codex = startCodex()
  try { await verify(codex, path) } finally { await codex.close() }
} finally { rmSync(home, {recursive:true,force:true}) }
