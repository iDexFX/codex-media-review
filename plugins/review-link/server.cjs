'use strict'
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {promisify}=require('node:util')
const exec=promisify(require('node:child_process').execFile)
const inline=require('./inline.cjs')
const {version}=require('./plugin.json')
const button=inline.create(resolve)
const ui='ui://review-link/launch-v2.html'
const str={type:'string',minLength:1}
const schema=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
const annotations={destructiveHint:false,openWorldHint:false}
const tools=[
  {name:'view_link',title:'Media Review',description:'Display a local review shortcut.',annotations:{...annotations,readOnlyHint:true},
   inputSchema:schema({file:schema({name:str,resourceUri:str})}),
   _meta:{ui:{resourceUri:ui,visibility:['app']},'openai/ui':{entrypoints:[{type:'file',extensions:['.idexreview']}]}}},
  {name:'launch_review',description:'Open only the selected private shortcut in the installed Media Review app.',annotations:{...annotations,readOnlyHint:false},
   inputSchema:schema({name:str}),_meta:{ui:{visibility:['app']}}}
]
const valid=/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\.idexreview$/
const error=text=>({content:[{type:'text',text}],isError:true})
async function resolve(name,actual,home){
  if(typeof name!=='string'||!valid.test(name)||name.length!==47)throw Error('Invalid shortcut')
  const expected=path.join(home,'.codex','media-review-links',name)
  if(actual!==expected || await fs.realpath(expected)!==expected)throw Error('Unbound path')
  const st=await fs.lstat(expected)
  if(st.uid!==process.getuid() || !st.isFile() || st.size>96)throw Error('Invalid shortcut')
  const token=path.basename(name,'.idexreview')
  if((await fs.readFile(expected,'utf8'))!=='idexreview-mac://open/'+token)throw Error('Mismatched token')
  const root=path.join(home,'Library','Application Support','iDexFX Media Review')
  const filename=path.join(root,'Sessions',token+'.json')
  const info=await fs.lstat(filename)
  if(info.uid!==process.getuid() || !info.isFile() || info.size>32768 || await fs.realpath(filename)!==filename)throw Error('Invalid binding')
  const record=JSON.parse(await fs.readFile(filename,'utf8'))
  if(record.id!==token)throw Error('Missing binding')
  return {expected,token,root,record}
}
async function handle({method,params={}}){
  switch(method){
    case 'initialize':return {protocolVersion:params.protocolVersion||'2025-11-25',serverInfo:{name:'review-link',version},capabilities:{tools:{},resources:{}}}
    case 'ping':return {}
    case 'tools/list':return {tools:[...tools,...inline.tools]}
    case 'resources/list':return {resources:[{uri:ui,mimeType:'text/html;profile=mcp-app',name:'Media Review'},inline.resource]}
    case 'resources/templates/list':return {resourceTemplates:[]}
    case 'resources/read':
      if(params.uri===inline.resource.uri)return {contents:[await inline.read()]}
      if(params.uri!==ui)throw Error('No resource')
      return {contents:[{uri:ui,mimeType:'text/html;profile=mcp-app',text:await fs.readFile(path.join(__dirname,'link.html'),'utf8')}]}
    case 'tools/call':{
      const args=params.arguments||{}
      if(inline.tools.some(t=>t.name===params.name))return button(params.name,args)
      if(params.name==='view_link'&&valid.test(args.file?.name))return {content:[],_meta:{ui:{resourceUri:ui},name:args.file.name}}
      if(params.name!=='launch_review'||Object.keys(args).length!==1)return error('Unrecognized review link.')
      try{
        const home=os.homedir()
        const {expected,token,root}=await resolve(args.name,params._meta?.['openai/resource']?.path,home)
        const app=path.join(home,'Applications','Media Review.app')
        await exec('/usr/bin/open',['-a',app,expected],{timeout:8000})
        await fs.writeFile(path.join(root,'last-launch.txt'),JSON.stringify({id:token,at:Date.now()}),{mode:0o600}).catch(()=>{})
        return {content:[{type:'text',text:'Opened in Media Review'}]}
      }catch{return error('Unable to launch. Check the original review link and installed Mac app.')}
    }
    default:throw Error('Unsupported request')
  }
}
if(require.main===module)require('node:readline').createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',async line=>{
  let id=null
  try{
    const msg=JSON.parse(line)
    if(!Object.hasOwn(msg,'id'))return
    id=msg.id
    const result=await handle(msg)
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\n')
  }catch{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32601,message:'Unsupported message'}})+'\n')}
})
module.exports={handle,resolve}
