'use strict'
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const {promisify} = require('node:util')
const exec = promisify(require('node:child_process').execFile)
const {version} = require('./plugin.json')
const uri = 'ui://review-link/button-'+version+'.html'
const resource = {uri, mimeType:'text/html;profile=mcp-app', name:'Review button'}
const ui = {ui:{resourceUri:uri}, 'openai/outputTemplate':uri}
const appOnly = {ui:{visibility:['app']}, 'openai/visibility':'private'}
const input = {type:'object',properties:{shortcut:{type:'string',description:'The UUID.idexreview filename returned by MediaReview --link in the current thread.'}},required:['shortcut'],additionalProperties:false}
const annotations = {destructiveHint:false,openWorldHint:false}
const tools = [
  {name:'show_review_button',title:'Review',description:'Render one inline Review button under standard media for the native Media Review app on this Mac. Use only a shortcut prepared for this chat. Does not launch the app.',
   inputSchema:{...input,properties:{...input.properties,verifyButton:{type:'boolean',description:'Request a local render receipt only when explicitly testing the widget.'}}},
   annotations:{...annotations,readOnlyHint:true},_meta:ui},
  {name:'open_from_button',title:'Open in Media Review',description:'Open this prepared review on the Mac after the user clicks Review.',
   inputSchema:input,annotations:{...annotations,readOnlyHint:false,idempotentHint:true},_meta:appOnly},
  {name:'button_ready',description:'Record a local readiness receipt for an explicitly requested inline widget test.',
   inputSchema:input,annotations:{...annotations,readOnlyHint:false},_meta:appOnly}
]
const fail = text=>({content:[{type:'text',text}],isError:true})
async function read(){
  return {...resource,text:await fs.readFile(path.join(__dirname,'button.html'),'utf8'),_meta:{ui:{prefersBorder:false},'openai/widgetPrefersBorder':false}}
}
function create(resolve, {home=os.homedir(),run=exec}={}) {
  const tests = new Set()
  const pending = new Set()
  return async function call(name,args){
    if (!args || typeof args.shortcut!=='string' || path.basename(args.shortcut)!==args.shortcut ||
        Object.keys(args).some(k=>k!=='shortcut' && !(name==='show_review_button' && k==='verifyButton' && typeof args[k]==='boolean'))) {
      return fail('Invalid review shortcut.')
    }
    const {shortcut}=args
    try {
      const expected=path.join(home,'.codex','media-review-links',shortcut)
      const {token,root,record}=await resolve(shortcut,expected,home)
      if(!path.isAbsolute(record.file)||!/^([0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12})$/i.test(record.thread))return fail('Invalid review binding.')
      const stat=await fs.stat(record.file)
      if(!stat.isFile()||!record.stamp.startsWith(stat.ino+'-'+stat.size+'-'))return fail('The source has changed. Request a new review.')
      const app=path.join(home,'Applications','Media Review.app')
      await fs.access(path.join(app,'Contents','MacOS','MediaReview'),fs.constants.X_OK)
      if(name==='show_review_button'){
        if(args.verifyButton){
          if(tests.size>=32)tests.delete(tests.values().next().value)
          tests.add(shortcut)
        }
        const label=path.basename(record.file)
        return {content:[{type:'text',text:'Review · '+label}],_meta:{...ui,shortcut,label,verifyButton:args.verifyButton===true}}
      }
      if(name==='button_ready'){
        if(!tests.delete(shortcut))return fail('Test was not requested.')
        await fs.writeFile(path.join(root,'last-button-ready.txt'),JSON.stringify({id:token,at:Date.now()}),{mode:0o600})
        return {content:[]}
      }
      if(name!=='open_from_button')return fail('Unknown action.')
      if(pending.has(shortcut))return fail('Already opening.')
      pending.add(shortcut)
      try {
        await run('/usr/bin/open',['-a',app,'idexreview-mac://open/'+token],{timeout:8000})
        await fs.writeFile(path.join(root,'last-launch.txt'),JSON.stringify({id:token,at:Date.now(),via:'button'}),{mode:0o600}).catch(()=>{})
        return {content:[{type:'text',text:'Opened in Media Review'}]}
      } finally {pending.delete(shortcut)}
    }catch{return fail('Could not open this review. Check the original file and Media Review on this Mac.')}
  }
}
module.exports={tools,resource,read,create}
