'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')
const {spawn} = require('node:child_process')

// A single decoder streams only into the bounded stdout pipe. Requests are
// serialized so two widgets can never interleave parts of different frames.
let active, queue=Promise.resolve(), pending=0
const formats = new Map([['.mov','mov'],['.mp4','mov'],['.m4v','mov'],['.webm','matroska']])

function version(s) {
  if (!s.isFile() || !s.size) throw Error('Expected local movie')
  return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs].join(':')
}

function stop() {
  const d=active
  if (!d) return
  active=undefined
  clearTimeout(d.timer)
  d.proc.stdout.destroy()
  if (d.proc.exitCode===null && !d.proc.signalCode) d.proc.kill('SIGKILL')
}

async function start(file,fmt,stamp,index) {
  // Pass only the checked descriptor. No redirects, playlists or file URLs.
  const input=await fs.open(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK)
  try {
    if (version(await input.stat({bigint:true}))!==stamp) throw Error('Source changed')
    const proc=spawn('ffmpeg',[
      '-nostdin','-v','error','-noautorotate','-threads','2','-filter_threads','1',
      '-protocol_whitelist','fd','-fd','3','-f',fmt,'-i','fd:',
      '-map','0:v:0','-an','-sn','-dn','-threads','1',
      // Frame numbers stay exact across VFR clips and nonzero source timestamps.
      '-vf','trim=start_frame='+index,'-pix_fmt','yuv420p','-fps_mode','passthrough',
      '-f','rawvideo','pipe:1'
    ],{stdio:['ignore','pipe','ignore',input.fd]})
    proc.on('error',()=>proc.stdout.destroy())
    active={file,stamp,proc,index,reader:proc.stdout[Symbol.asyncIterator](),rest:null}
  } finally { await input.close() }
}

async function decode(file,meta,index,expected) {
  const {width:w,height:h,frames}=meta
  const fmt=typeof file==='string' && path.isAbsolute(file) && formats.get(path.extname(file).toLowerCase())
  if (!fmt || !meta.movie || meta.name!==path.basename(file)) throw Error('Invalid video source')
  if (![w,h,frames].every(n=>Number.isSafeInteger(n)&&n>0) || w>8192 || h>8192 || w*h>16777216)
    throw Error('Invalid video dimensions')
  if (!Number.isSafeInteger(index)||index<0||index>=frames) throw Error('Frame out of range')
  const stamp=version(await fs.lstat(file,{bigint:true}))
  if (expected!==undefined && expected!==stamp) throw Error('Source changed')
  if (active && active.file===file && stamp!==active.stamp && expected===undefined) throw Error('Source changed')
  if (!active || active.file!==file || active.stamp!==stamp || active.index!==index) {
    stop()
    await start(file,fmt,stamp,index)
  }
  const d=active
  clearTimeout(d.timer)
  d.timer=setTimeout(stop,15000)
  const frame=Buffer.allocUnsafe(w*h+2*Math.ceil(w/2)*Math.ceil(h/2))
  for (let offset=0;offset<frame.length;) {
    if (!d.rest?.length) {
      const part=await d.reader.next()
      if (part.done || active!==d) throw Error('Unable to decode video frame')
      d.rest=part.value
    }
    const used=d.rest.copy(frame,offset)
    d.rest=d.rest.subarray(used)
    offset+=used
  }
  if (version(await fs.lstat(file,{bigint:true}))!==stamp) throw Error('Source changed')
  clearTimeout(d.timer)
  if (++d.index>=frames) stop()
  else d.timer=setTimeout(stop,1800)
  return frame
}

async function rawFrame(file,meta,index,expectedVersion) {
  if (pending>=12) throw Error('Video decoder busy')
  pending++
  const work=queue.then(()=>decode(file,meta,index,expectedVersion))
  queue=work.catch(stop)
  try {return await work} finally {pending--}
}

module.exports={rawFrame}
