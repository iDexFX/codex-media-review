'use strict'

const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const {randomBytes} = require('node:crypto')
const {execFile} = require('node:child_process')
const exec = require('node:util').promisify(execFile)

const chunk = 196608
const home = os.homedir()
const formats = new Map([
  ['.mov', ['video/quicktime', 'mov']], ['.mp4', ['video/mp4', 'mov']],
  ['.m4v', ['video/mp4', 'mov']], ['.webm', ['video/webm', 'matroska']],
  ['.png', ['image/png', 'png_pipe']], ['.webp', ['image/webp', 'webp_pipe']],
  ['.jpg', ['image/jpeg', 'jpeg_pipe']], ['.jpeg', ['image/jpeg', 'jpeg_pipe']]
])
const readOnly = fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK

function version(stat) {
  if (!stat.isFile() || stat.size <= 0n || stat.size > BigInt(Number.MAX_SAFE_INTEGER))
    throw Error('Expected a non-empty local media file')
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':')
}

async function checkSource(record, handle) {
  const stat = handle ? await handle.stat({bigint:true}) : await fs.lstat(record.file, {bigint:true})
  if (version(stat) !== record.version) throw Error('Source changed. Reopen this revision.')
}

async function probe(file, mimeType, format) {
  // Restrict input to the requested media container. Never auto-open playlists.
  const {stdout} = await exec('ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file', '-f', format, '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,color_space,avg_frame_rate,r_frame_rate,nb_frames,duration:format=duration',
    '-of', 'json', '-i', file
  ], {timeout:30000})
  const info = JSON.parse(stdout)
  const stream = info.streams?.[0]
  if (!stream?.codec_name || !(stream.width > 0 && stream.height > 0)) throw Error('No readable video or image')
  const movie = mimeType.startsWith('video/')
  function rate(ratio) {
    const [n,d] = String(ratio).split('/').map(Number)
    return n > 0 && d > 0 ? n/d : 0
  }
  const fps = movie ? rate(stream.avg_frame_rate) || rate(stream.r_frame_rate) : 25
  const frames = movie ? Number(stream.nb_frames) || Math.round(fps * Number(stream.duration || info.format?.duration)) : 1
  if (!(fps > 0 && Number.isFinite(fps) && Number.isSafeInteger(frames) && frames > 0))
    throw Error('Missing frame rate or duration')
  return {name:path.basename(file), width:stream.width, height:stream.height, fps, movie, matrix:['smpte170m','bt470bg'].includes(stream.color_space)?'smpte170m':'bt709', language:process.env.MEDIA_REVIEW_LANGUAGE==='ru'?'ru':'en', frames}
}

function snapshot(meta, report) {
  function valid(condition) {
    if (!condition) throw Error('Invalid review report for this source')
  }
  valid(report && ['name','width','height','movie','fps'].every(key => report.source?.[key] === meta[key]))
  const {marks, currentFrame=0, comment='', language='en'} = report
  const frameOK = n => Number.isSafeInteger(n) && n >= 0 && n < meta.frames
  const textOK = (s,max) => typeof s === 'string' && s.length <= max
  valid(frameOK(currentFrame) && textOK(comment,1200) && ['ru','en'].includes(language))
  valid(Array.isArray(marks) && marks.length <= 512 && JSON.stringify(marks).length <= 512000)
  const clean = marks.map(mark => {
    valid(mark && frameOK(mark.frame))
    const {frame, tool, color, xy, text=''} = mark
    valid(['метка','стрелка','овал','кисть'].includes(tool) && ['red','yellow','green','blue'].includes(color))
    valid(textOK(text,500) && Array.isArray(xy) && xy.length > 0)
    for (const point of xy) {
      valid(Array.isArray(point) && point.length === 2 && point.every(Number.isFinite))
      valid(point[0] >= 0 && point[0] <= meta.width && point[1] >= 0 && point[1] <= meta.height)
    }
    return {frame,tool,color,xy,text}
  })
  // Never use a caller-supplied path, output filename or frame rate for export.
  return JSON.stringify({source:meta, marks:clean, currentFrame, comment, language})
}

async function exportPython() {
  if (process.env.PYTHON) return process.env.PYTHON
  const bundled = path.join(home,'.cache/codex-runtimes/codex-primary-runtime/dependencies/python',
    process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  try { await fs.access(bundled,fs.constants.X_OK); return bundled } catch { return 'python3' }
}

class MediaStore {
  constructor({dir,downloads} = {}) {
    this.dir = path.resolve(dir || path.join(process.env.CODEX_HOME || path.join(home,'.codex'),'media-review','sessions'))
    this.downloads = path.resolve(downloads || path.join(home,'Downloads'))
  }

  async #privateDir() {
    await fs.mkdir(this.dir, {recursive:true, mode:0o700})
    const s = await fs.lstat(this.dir)
    if (!s.isDirectory() || (process.getuid && (s.uid !== process.getuid() || (s.mode & 0o077))))
      throw Error('A private Media Review session directory is required')
  }

  async open(file, {verifyPlayback=false}={}) {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw Error('Expected an absolute local path')
    const format = formats.get(path.extname(file).toLowerCase())
    if (!format) throw Error('Unsupported media type')
    const [mimeType, demuxer] = format
    const stat = await fs.lstat(file,{bigint:true})
    const record = {file, version:version(stat), size:Number(stat.size)}
    if(verifyPlayback===true)record.verifyPlayback=true
    const meta = await probe(file,mimeType,demuxer)
    await checkSource(record)
    await this.#privateDir()
    const token = randomBytes(32).toString('hex')
    await fs.writeFile(path.join(this.dir,token+'.json'),JSON.stringify({...record,meta}),{flag:'wx',mode:0o600})
    return {uri:'review://media/'+token, chunk, size:record.size, mimeType, meta}
  }

  async #record(uri) {
    const match = typeof uri === 'string' && /^review:\/\/media\/([0-9a-f]{64})$/.exec(uri)
    if (!match) throw Error('Invalid media reference')
    await this.#privateDir()
    let handle
    try {
      handle = await fs.open(path.join(this.dir,match[1]+'.json'),readOnly)
      const s = await handle.stat()
      if (!s.isFile() || s.size > 65536 || (process.getuid && (s.uid !== process.getuid() || (s.mode & 0o077))))
        throw Error('Invalid session')
      return JSON.parse(await handle.readFile('utf8'))
    } catch { throw Error('Media session unavailable. Reopen this revision.') }
    finally { await handle?.close() }
  }

  async read(uri, onRead) {
    const video = typeof uri === 'string' && /^(review:\/\/media\/[0-9a-f]{64})\/(index|frame\/(0|[1-9][0-9]{0,8}))$/.exec(uri)
    if (video) {
      const record = await this.#record(video[1])
      if (!record.meta.movie) throw Error('Expected video')
      await checkSource(record)
      if (record.verifyPlayback && ['index','frame/0'].includes(video[2])) await onRead?.(video[1],video[2])
      if (video[2]==='index') {
        const data = await require('./decode.cjs').packetIndex(record.file,record.meta)
        return {uri,mimeType:'application/json',text:JSON.stringify(data)}
      }
      const raw = await require('./raw.cjs').rawFrame(record.file,record.meta,Number(video[3]),record.version)
      return {uri,mimeType:'application/octet-stream',blob:raw.toString('base64')}
    }
    const match = typeof uri === 'string' && /^(review:\/\/media\/[0-9a-f]{64})\/(0|[1-9][0-9]{0,10})$/.exec(uri)
    if (!match) throw Error('Invalid media chunk reference')
    const record = await this.#record(match[1])
    const offset = Number(match[2]) * chunk
    if (offset >= record.size) throw Error('Chunk out of range')
    const handle = await fs.open(record.file,readOnly)
    try {
      await checkSource(record,handle)
      const bytes = Buffer.alloc(Math.min(chunk,record.size-offset))
      let n = 0
      while (n < bytes.length) {
        const {bytesRead} = await handle.read(bytes,n,bytes.length-n,offset+n)
        if (!bytesRead) throw Error('Unexpected end of media')
        n += bytesRead
      }
      await checkSource(record,handle)
      if (record.verifyPlayback && (offset===0 || offset+bytes.length===record.size)) await onRead?.(match[1],match[2])
      return {uri, mimeType:'application/octet-stream', blob:bytes.toString('base64')}
    } finally { await handle.close() }
  }

  async validateNotes(uri,modelContent) {
    const record = await this.#record(uri)
    snapshot(record.meta,modelContent)
    await checkSource(record)
  }

  async exportPDF(uri,report) {
    const record = await this.#record(uri)
    const input = snapshot(record.meta,report)
    await checkSource(record)
    const stem = path.parse(record.meta.name).name.slice(0,48).replace(/[^\p{L}\p{N}_. -]/gu,'_')
    const output = path.join(this.downloads,stem+'-review-'+randomBytes(8).toString('hex')+'.pdf')
    await fs.mkdir(this.downloads,{recursive:true})
    const python = await exportPython()
    // export_pdf.py uses exclusive creation, including for collisions and symlinks.
    const task = exec(python,['-I',path.join(__dirname,'export_pdf.py'),record.file,output],{timeout:180000})
    task.child.stdin.on('error',()=>{}).end(input)
    await task
    await checkSource(record)
    return output
  }
}

module.exports = { MediaStore }
