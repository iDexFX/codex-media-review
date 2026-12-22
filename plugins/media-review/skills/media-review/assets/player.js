'use strict'
// The host may forbid both blob: and data: video URLs. Decode the actual
// samples without an HTML media element, keeping annotations on their own canvas.
const bytes64 = text => typeof Uint8Array.fromBase64==='function'
  ? Uint8Array.fromBase64(text) : Uint8Array.from(atob(text), c=>c.charCodeAt(0))

async function packetReader(meta, host) {
  if (!globalThis.VideoDecoder) throw Error('VideoDecoder unavailable')
  const {codec,description,packets}=JSON.parse((await host.read('index')).text)
  if (packets.length!==meta.frames) throw Error('Video sample count mismatch')
  const config={codec,description:bytes64(description),optimizeForLatency:true}
  if (!(await VideoDecoder.isConfigSupported(config)).supported) throw Error('Unsupported codec')
  const order=[...packets].sort((a,b)=>a.timestamp-b.timestamp)
  const positions=new Map(order.map((p,i)=>[p.timestamp,i]))
  if(positions.size!==packets.length) throw Error('Ambiguous timestamps')
  const data=new Uint8Array(await host.sourceBlob.arrayBuffer())
  host.sourceBlob=null
  let decoder, next, waiting, flushed=false, fault
  const buffer=new Map()
  function stop(){
    if(decoder&&decoder.state!=='closed')decoder.close()
    for(const frame of buffer.values())frame.close()
    buffer.clear()
  }
  function fail(e){
    fault=e
    if(waiting){ waiting.reject(e); waiting=null }
  }
  function deliver(){
    if(waiting&&buffer.has(waiting.index)){
      const {resolve,index}=waiting
      waiting=null
      resolve(buffer.get(index))
      buffer.delete(index)
    }
  }
  function pump(){
    if(!waiting||fault)return
    try {
      while(next<packets.length&&decoder.decodeQueueSize<6&&next<waiting.index+24){
        const p=packets[next++]
        decoder.decode(new EncodedVideoChunk({type:p.key?'key':'delta',timestamp:p.timestamp,duration:p.duration,
          data:data.subarray(p.offset,p.offset+p.size)}))
      }
      if(next===packets.length&&!flushed){
        flushed=true
        const current=decoder
        decoder.flush().then(()=>{if(current===decoder&&waiting&&!buffer.has(waiting.index))fail(Error('Missing video frame'))},
          e=>{if(current===decoder)fail(e)})
      }
    } catch(e){fail(e)}
  }
  function reset(index){
    stop()
    next=packets.indexOf(order[index])
    while(next>0&&!packets[next].key)next--
    flushed=false
    const handle=new VideoDecoder({
      output(frame){
        const n=positions.get(frame.timestamp)
        if(handle!==decoder||n===undefined||n<(waiting?.index??0)){frame.close();return}
        buffer.set(n,frame)
        deliver()
      },
      error(e){if(handle===decoder)fail(e)}
    })
    decoder=handle
    decoder.ondequeue=pump
    decoder.configure(config)
  }
  let previous=-1
  return {
    stop,
    async get(index){
      if(fault)throw fault
      if(!decoder||(!buffer.has(index)&&index!==previous+1))reset(index)
      previous=index
      return new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>fail(Error('VideoDecoder timed out')),3500)
        waiting={index,resolve:f=>{clearTimeout(timeout);resolve(f)},reject:e=>{clearTimeout(timeout);reject(e)}}
        deliver()
        pump()
      })
    }
  }
}

async function unpackFrame(meta,host,index) {
  const {width:w,height:h}=meta
  const raw=bytes64((await host.read('frame/'+index)).blob)
  const stride=Math.ceil(w/2), plane=stride*Math.ceil(h/2)
  if(raw.length!==w*h+2*plane)throw Error('Incomplete decoded frame')
  if(globalThis.VideoFrame) {
    return new VideoFrame(raw,{format:'I420',codedWidth:w,codedHeight:h,timestamp:Math.round(index*1e6/meta.fps),
      colorSpace:{matrix:meta.matrix||'bt709',primaries:'bt709',transfer:'bt709',fullRange:false}})
  }
  const pixels=new ImageData(w,h), out=pixels.data
  const hd=meta.matrix!=='smpte170m'
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x, j=w*h+(y>>1)*stride+(x>>1), l=1.16438*(raw[i]-16), u=raw[j]-128, v=raw[j+plane]-128
    out[4*i]=l+(hd?1.79274:1.59603)*v
    out[4*i+1]=l-(hd?0.21325:0.39176)*u-(hd?0.53291:0.81297)*v
    out[4*i+2]=l+(hd?2.11240:2.01723)*u
    out[4*i+3]=255
  }
  return pixels
}

async function makePlayer(meta,host) {
  const {width:w,height:h,frames,fps,movie}=meta
  const el=document.createElement('div')
  el.className='original'
  const canvas=document.createElement('canvas')
  canvas.width=w;canvas.height=h
  canvas.setAttribute('aria-label',meta.name)
  const ctx=canvas.getContext('2d',{alpha:!movie})
  el.append(canvas)
  if(!movie){
    const bitmap=await createImageBitmap(host.sourceBlob)
    ctx.drawImage(bitmap,0,0,w,h)
    bitmap.close()
    host.sourceBlob=null
    el.decoderId=3
    return el
  }
  // Some hardware decoders expose the padded AVC surface (e.g. 816 lines
  // for an 804-line source). Cropping only at drawImage still interpolates
  // chroma from the padding. Bound the native YUV planes before conversion.
  let scratch
  async function visibleFrame(frame) {
    if(frame.codedWidth===w && frame.codedHeight===h &&
        frame.displayWidth===w && frame.displayHeight===h)return frame
    try {
      const rect={x:frame.visibleRect.x,y:frame.visibleRect.y,width:w,height:h}
      const size=frame.allocationSize({rect})
      if(!scratch || scratch.length!==size)scratch=new Uint8Array(size)
      const layout=await frame.copyTo(scratch,{rect})
      return new VideoFrame(scratch,{format:frame.format,layout,codedWidth:w,codedHeight:h,
        timestamp:frame.timestamp,colorSpace:frame.colorSpace.toJSON()})
    } finally {frame.close()}
  }
  let reader=await packetReader(meta,host).catch(()=>null)
  if(!reader)host.sourceBlob=null
  let index=-1, target=0, busy=false, deadline=0, timer, generation=0
  let paused=true
  const play=document.createElement('button'), slider=document.createElement('input'), counter=document.createElement('span')
  play.type='button';play.textContent='▶';play.setAttribute('aria-label','Play original')
  slider.type='range';slider.min=0;slider.max=frames-1;slider.value=0;slider.setAttribute('aria-label','Video frame')
  const controls=document.createElement('div')
  controls.className='original-controls'
  controls.append(play,slider,counter)
  el.afterControls=controls
  function reflect(){
    play.textContent=paused?'▶':'Ⅱ'
    play.setAttribute('aria-label',paused?'Play original':'Pause original')
    slider.value=index
    counter.textContent=(index+1)+' / '+frames
  }
  async function render(n){
    let frame
    if(reader){
      try{frame=await visibleFrame(await reader.get(n))}
      catch{reader.stop();reader=null}
    }
    if(!frame)frame=await unpackFrame(meta,host,n)
    try{
      if(n!==target)return
      if(frame instanceof ImageData)ctx.putImageData(frame,0,0)
      else ctx.drawImage(frame,0,0,w,h,0,0,w,h)
      index=n
      reflect()
    }finally{frame.close?.()}
  }
  function pause(){
    generation++
    clearTimeout(timer)
    if(paused)return
    paused=true;target=index;reflect();el.onpause?.()
  }
  async function advance(){
    if(busy)return
    busy=true
    try{
      while(index!==target)await render(target)
    }catch(error){
      pause()
      target=index
      const status=document.getElementById('mr-loading')
      status.hidden=false;status.textContent='Could not read frame. '+error.message
      return
    }finally{busy=false}
    el.ontimeupdate?.()
    if(paused)return
    const active=generation
    deadline=Math.max(deadline+1000/fps,performance.now()-1000/fps)
    timer=setTimeout(()=>{
      if(active!==generation||paused)return
      if(index+1>=frames){pause();return}
      target=index+1
      advance()
    },Math.max(0,deadline-performance.now()))
  }
  Object.defineProperties(el,{
    currentTime:{get:()=>((paused?target:index)+0.5)/fps,set(seconds){
      target=Math.min(frames-1,Math.max(0,Math.floor(seconds*fps)))
      slider.value=target
      advance()
    }},
    paused:{get:()=>paused},
    seeking:{get:()=>index!==target},
    readyState:{get:()=>index<0?0:4},
    duration:{value:frames/fps},
    controls:{set:on=>{controls.hidden=!on}}
  })
  el.pause=pause
  el.play=async()=>{
    if(!paused)return
    paused=false
    deadline=performance.now()
    if(index===frames-1)target=0
    reflect();el.onplay?.();advance()
  }
  slider.oninput=()=>{pause();el.currentTime=(Number(slider.value)+0.5)/fps}
  play.onclick=canvas.onclick=()=>{if(!controls.hidden)paused?el.play():pause()}
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()})
  window.addEventListener('pagehide',event=>{pause();if(!event.persisted)reader?.stop()})
  await render(0)
  // Test sessions only. Exercise the same decoder and canvas while detached,
  // then restore frame one before the user sees the card. Do not send notes.
  if(host.verify && reader && frames<=100 && w*h<=2500000) {
    const checked=await host.read('playback').then(item=>JSON.parse(item.text).checked).catch(()=>true)
    if(!checked) {
      el.decodedFrames=1
      for(let n=1;n<frames && reader;n++){
        target=n
        await render(n)
        if(reader)el.decodedFrames++
      }
      target=0
      if(index!==0)await render(0)
    }
  }
  el.decoderId=reader?1:2
  return el
}
