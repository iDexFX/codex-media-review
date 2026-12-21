const fs = require('node:fs')
const path = require('node:path')
const exec = require('node:util').promisify(require('node:child_process').execFile)
const run = async (cmd, ...args) => (await exec(cmd, ['-v', 'error', ...args], {
  maxBuffer: 60e6, encoding: 'buffer'
})).stdout
const { checkUpdates } = require('./updates.cjs')

async function build() {
  const [src,out]=process.argv.slice(2)
  const info=JSON.parse(await run('ffprobe','-select_streams','v:0','-show_streams','-show_format','-of','json',src)),s=info.streams[0]
  const [a,b]=s.avg_frame_rate.split('/').map(Number),fps=a/b||25,dur=+(s.duration||info.format.duration||0),movie=dur>0&&s.nb_frames!=='1'
  const meta={name:path.basename(src),width:s.width,height:s.height,fps,movie,language:process.env.MEDIA_REVIEW_LANGUAGE==='ru'?'ru':'en'}
  // Never wait for the storage hint before emitting a preview.
  if (movie) require('./cache-hint.cjs').background().then(estimate => {
    if (estimate?.bytes) meta.oldVideos = estimate
  })
  let media
  for(const w of movie?[1080,800,540,384]:[2048,1600,1200,900]){
    const options=movie?['-an','-c:v','libx264','-bf','0','-write_tmcd','0','-pix_fmt','yuv420p','-preset','veryfast','-crf',String(w>=800?25:32),'-movflags','frag_keyframe+empty_moov+default_base_moof','-f','mp4']:['-frames:v','1','-c:v','mjpeg','-q:v','3','-f','image2pipe']
    media=(await run('ffmpeg','-i',src,'-vf','scale='+Math.min(w,s.width-s.width%2)+':-2',...options,'pipe:1')).toString('base64')
    if(media.length<960000)break
  }
  const html=fs.readFileSync(path.join(__dirname,'..','assets','review.html'),'utf8').replace('META_JSON',()=>JSON.stringify(meta).replaceAll('<','\\u003c')).replace('MEDIA_URI',()=> 'data:'+(movie?'video/mp4':'image/jpeg')+';base64,'+media)
  if(Buffer.byteLength(html)>990000)throw Error('Use shorter excerpts or stills')
  fs.writeFileSync(out,html,{flag:'wx'})
}

Promise.all([build(), checkUpdates()]).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
