'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const exec = require('node:util').promisify(require('node:child_process').execFile)
const maxPackets = 24000

// ffprobe prints 16 bytes per line in big-endian pairs, followed by ASCII.
// Only the stream header needs this dump. Packet bytes stay in the source.
function avcConfig(stream) {
  if (stream?.codec_name !== 'h264' || stream.codec_tag_string !== 'avc1' || !stream.extradata)
    throw Error('Expected H.264 avc1 samples')
  const rows = stream.extradata.trim().split(/\r?\n/)
  const bytes = []
  for (const row of rows) {
    const match = /^([0-9a-f]{8}): ([0-9a-f ]+?)(?:  |$)/i.exec(row)
    if (!match || parseInt(match[1],16) !== bytes.length) throw Error('Malformed AVC header')
    const hex = match[2].replace(/ /g,'')
    if (!hex || hex.length % 2 || hex.length > 32) throw Error('Malformed AVC data')
    bytes.push(...Buffer.from(hex,'hex'))
  }
  if (bytes.length !== Number(stream.extradata_size) || bytes.length < 7 || bytes[0] !== 1)
    throw Error('Missing AVCDecoderConfigurationRecord')
  const config = Buffer.from(bytes)
  return {codec:'avc1.'+config.toString('hex',1,4).toUpperCase(),description:config.toString('base64')}
}

async function packetIndex(file,meta) {
  if (!path.isAbsolute(file) || !/\.(mov|mp4|m4v)$/i.test(file) || meta?.movie === false)
    throw Error('Expected a local MOV or MP4 video')
  const stat = await fs.lstat(file)
  if (!stat.isFile() || stat.size > 512*1024*1024 || meta?.frames > maxPackets)
    throw Error('Video too large for packet indexing')
  async function probe(options,maxBuffer) {
    const {stdout} = await exec('ffprobe',['-v','error','-protocol_whitelist','file','-f','mov',
      '-select_streams','v:0',...options,'-of','json','-i',file],{timeout:20000,maxBuffer})
    return JSON.parse(stdout)
  }
  const header = await probe(['-show_entries','stream=codec_name,codec_tag_string,extradata,extradata_size','-show_data'],512*1024)
  const config = avcConfig(header.streams?.[0])
  const data = await probe(['-show_packets','-show_entries','packet=pos,size,pts_time,duration_time,flags'],8*1024*1024)
  if (!data.packets?.length || data.packets.length > maxPackets) throw Error('Invalid video packet count')
  // Keep decode order. PTS may decrease between consecutive packets with B-frames.
  const packets = data.packets.map(p=>{
    const offset = Number(p.pos), size = Number(p.size)
    const timestamp = Math.round(Number(p.pts_time)*1e6)
    const duration = Math.round((Number(p.duration_time) || 1/meta?.fps)*1e6)
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(size) || size <= 0 ||
        offset+size > stat.size || !Number.isSafeInteger(timestamp) || !Number.isSafeInteger(duration) || duration <= 0)
      throw Error('Invalid sample offset or timestamp')
    return {offset,size,key:p.flags?.includes('K') === true,timestamp,duration}
  })
  const after = await fs.lstat(file)
  if (after.dev !== stat.dev || after.ino !== stat.ino || after.size !== stat.size || after.ctimeMs !== stat.ctimeMs)
    throw Error('Source changed while indexing')
  if (!packets[0].key) throw Error('Video must start with a key frame')
  return {...config,packets}
}

module.exports = { packetIndex }
