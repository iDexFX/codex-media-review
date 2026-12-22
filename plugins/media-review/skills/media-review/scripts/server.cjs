'use strict'
// Local stdio server. Keep stdout exclusively for newline-delimited JSON-RPC.
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs/promises')
const readline = require('node:readline')
const { randomUUID } = require('node:crypto')
const { MediaStore } = require('./media.cjs')
const { buildApp } = require('./app.cjs')
const { version } = require('../../../plugin.json')
const { checkUpdates } = require('./updates.cjs')
const cacheHint = require('./cache-hint.cjs')
const ui = 'ui://media-review/dock-' + version + '.html'
const mimeType = 'text/html;profile=mcp-app'
const uiMeta = { ui:{ resourceUri:ui }, 'openai/outputTemplate':ui }
const session = /^review:\/\/media\/([0-9a-f]{64})$/
const schema = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
const string = {type:'string'}
const object = {type:'object',additionalProperties:true}
const tools = [
  ['show_review','Display the original local image or video in the current chat. Use the absolute path explicitly supplied or produced for this review.',{path:string},true],
  ['review_playback_check','Record one local diagnostic result when verification was explicitly requested.',{uri:string,state:string,code:{type:'number'},width:{type:'number'},height:{type:'number'}},false],
  ['read_review_data','Read one part of a bound review.',{uri:string},true],
  ['save_review_notes','Save annotations for this review locally.',{uri:string,modelContent:object},false],
  ['export_review_pdf','Write a new PDF to Downloads for the current review.',{uri:string,report:object},false]
].map(([name,description,props,readOnlyHint]) => ({
  name,description,inputSchema:schema(props),
  annotations:{readOnlyHint,destructiveHint:false,openWorldHint:false},
  _meta:name==='show_review'?uiMeta:{ui:{visibility:['app']},'openai/visibility':'private'}
}))
tools[0].inputSchema.properties.verifyPlayback = {type:'boolean',description:'Only when explicitly testing playback, record a local status and dimensions for this session.'}
const checkSchema = tools.find(t=>t.name==='review_playback_check').inputSchema
checkSchema.properties.decodedFrames = {type:'integer', minimum:0, maximum:100}
checkSchema.properties.chatBridge = {type:'boolean'}
const text = value => ({content:[{type:'text',text:value}]})
function safeMessage(error) {
  if (error.cmd) return 'Cannot process the source. Check the codec and local media dependencies.'
  if (error.code==='ENOENT') return 'Source or required program not found.'
  if (error.path) return 'Local file unavailable. Check access and reopen the review.'
  return error.message.slice(0,320)
}
const invalid = (message,code=-32602) => Object.assign(new Error(message), {rpcCode:code})

function server() {
  const dir = process.env.MEDIA_REVIEW_HOME || path.join(process.env.CODEX_HOME || path.join(os.homedir(),'.codex'),'media-review','sessions')
  let pendingNotice=''
  const store = new MediaStore({dir})
  const notesFile = uri => {
    const id = session.exec(uri)?.[1]
    if (!id) throw invalid('Invalid review id')
    return path.join(dir,id+'.notes.json')
  }
  async function checkpoint(uri, data) {
    const file=notesFile(uri)+'.check'
    const handle=await fs.open(file,require('node:fs').constants.O_WRONLY|require('node:fs').constants.O_NOFOLLOW)
    try {await handle.truncate(0); await handle.writeFile(JSON.stringify(data))}
    finally {await handle.close()}
  }
  async function resource(uri) {
    if (typeof uri !== 'string') throw invalid('Expected resource URI')
    if (uri===ui || ['ui://media-review/dock-0.3.0.html','ui://media-review/dock-0.3.1.html','ui://media-review/dock-0.3.2.html','ui://media-review/dock-0.3.3.html','ui://media-review/dock-0.3.4.html','ui://media-review/dock-0.3.5.html'].includes(uri)) return {uri,mimeType,text:buildApp(),_meta:{ui:{prefersBorder:false}}}
    if (uri.endsWith('/playback')) {
      const file=notesFile(uri.slice(0,-9))+'.check'
      const last=JSON.parse(await fs.readFile(file,'utf8'))
      return {uri,mimeType:'application/json',text:JSON.stringify({checked:last.state==='ready' && !!last.decodedFrames})}
    }
    if (uri.endsWith('/notes')) {
      const file = notesFile(uri.slice(0,-6))
      try { return {uri,mimeType:'application/json',text:await fs.readFile(file,'utf8')} }
      catch (error) {
        if (error.code==='ENOENT') return {uri,mimeType:'application/json',text:'{}'}
        throw error
      }
    }
    return store.read(uri, async (base,part)=>{
      // Codex can use a fresh server process when restoring a chat. Only
      // sessions opened with verifyPlayback request diagnostic writes.
      try {
        const previous=JSON.parse(await fs.readFile(notesFile(base)+'.check','utf8'))
        if (previous.state==='waiting'||previous.state==='reading')
          await checkpoint(base,{state:'reading',part})
      } catch {} // No diagnostics failure should prevent opening the original.
    })
  }
  async function call(name,args) {
    const tool=tools.find(t=>t.name===name)
    if (!tool || !args || Object.keys(args).some(key=>!Object.hasOwn(tool.inputSchema.properties,key)) ||
        !tool.inputSchema.required.every(k=>Object.hasOwn(args,k)&&args[k]!==null&&
          typeof args[k]===tool.inputSchema.properties[k].type)) throw invalid('Invalid review request')
    const {uri,modelContent,report}=args
    if (name==='show_review') {
      const update = process.env.MEDIA_REVIEW_AUTO_UPDATE!=='0'
      const notice = update ? checkUpdates({notify:message=>{pendingNotice=message}}) : null
      const media=await store.open(args.path,{verifyPlayback:args.verifyPlayback})
      if (args.verifyPlayback===true) {
        media.verifyPlayback=true
        await fs.writeFile(notesFile(media.uri)+'.check',JSON.stringify({state:'waiting'}),{mode:0o600,flag:'wx'})
      }
      if (media.meta.movie) {
        const estimate=await Promise.race([cacheHint.background(),new Promise(resolve=>setTimeout(resolve,30))])
        if (estimate?.bytes) media.meta.oldVideos=estimate
      }
      if (notice) await Promise.race([notice,new Promise(resolve=>setTimeout(resolve,30))])
      const result={...text(['Media Review · '+media.meta.name,pendingNotice].filter(Boolean).join(' ')),_meta:{...uiMeta,...media}}
      pendingNotice=''
      return result
    }
    if (name==='review_playback_check') {
      const {state,code,width,height}=args
      if (!['ready','blocked','error'].includes(state)||![code,width,height].every(x=>Number.isSafeInteger(x)&&x>=0&&x<100000)) throw invalid('Invalid diagnostic result')
      const {decodedFrames=0,chatBridge=false}=args
      if(!Number.isInteger(decodedFrames)||decodedFrames<0||decodedFrames>100||typeof chatBridge!=='boolean') throw invalid('Invalid playback summary')
      if (state==='ready' && !decodedFrames) {
        // Restoring a diagnostic card must not run a full scan twice.
        const last=JSON.parse(await fs.readFile(notesFile(uri)+'.check','utf8'))
        if(last.state==='ready' && last.decodedFrames)return text('Playback check already saved')
      }
      await checkpoint(uri,{state,code,width,height,decodedFrames,chatBridge})
      return text('Playback check saved locally')
    }
    if (name==='read_review_data') return {content:[],_meta:{item:await resource(uri)}}
    if (name==='save_review_notes') {
      const file=notesFile(uri)
      const json=JSON.stringify({modelContent})
      if (Buffer.byteLength(json)>512000||!Array.isArray(modelContent.marks)||typeof modelContent.comment!=='string') throw invalid('Invalid or oversized notes')
      await store.validateNotes(uri,modelContent)
      const temp=file+'.'+randomUUID()
      await fs.writeFile(temp,json,{flag:'wx',mode:0o600})
      try {await fs.rename(temp,file)} finally {await fs.rm(temp,{force:true})}
      return text('Notes saved')
    }
    const output=await store.exportPDF(uri,report)
    return {...text(output),structuredContent:{path:output}}
  }
  return async ({method,params={}}) => {
    switch (method) {
      case 'initialize': return {
        protocolVersion:['2025-11-25','2025-06-18','2025-03-26','2024-11-05'].includes(params.protocolVersion)?params.protocolVersion:'2025-11-25',
        capabilities:{tools:{},resources:{}},serverInfo:{name:'media-review',version}
      }
      case 'ping': return {}
      case 'tools/list': return {tools}
      case 'tools/call':
        try { return await call(params.name,params.arguments) }
        catch (error) { return {...text(safeMessage(error)),isError:true} }
      case 'resources/list': return {resources:[{uri:ui,mimeType,name:'Media Review Dock'}]}
      case 'resources/templates/list': return {resourceTemplates:[]}
      case 'resources/read': return {contents:[await resource(params.uri)]}
      default: throw invalid('Unsupported method',-32601)
    }
  }
}
if (require.main===module) {
  const handle=server()
  const send=message=>process.stdout.write(JSON.stringify(message)+'\n')
  readline.createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',async line=>{
    let id=null
    try {
      const request=JSON.parse(line)
      if (!Object.hasOwn(request,'id')) return
      id=request.id
      send({jsonrpc:'2.0',id,result:await handle(request)})
    } catch (error) {
      send({jsonrpc:'2.0',id,error:{code:error.rpcCode??(error instanceof SyntaxError?-32700:-32603),message:safeMessage(error)}})
    }
  })
}
module.exports={server}
