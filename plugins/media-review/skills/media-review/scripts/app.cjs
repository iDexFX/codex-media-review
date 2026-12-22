'use strict'
const fs = require('node:fs')
const path = require('node:path')
const icons = require('./icons.cjs')
const asset = name => fs.readFileSync(path.join(__dirname,'../assets',name),'utf8')

function buildApp() {
  const marker = "mountReview(window.openai)"
  const template = asset('review.html')
  if (!template.includes(marker)) throw Error('Missing Dock entry point')
  // Only the entry point changes. All media and comments are delivered as data.
  const dock = template.replace(marker, '').replace('META_JSON','mediaInfo')
    .replace("'MEDIA_URI'",'mediaSource').replace(/<i data-lucide="([^"]+)"[^>]*><\/i>/g, (_, key) => {
    if (!icons[key]) throw Error('Missing icon '+key)
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[key]}"/></svg>`
  })
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Media Review</title>
  <style>
  /* Chat resizes the frame asynchronously. Keep the viewport scrollable
     without reserving a gutter or changing the comments panel scrollbar. */
  html,body{margin:0;padding:0;background:transparent;scrollbar-width:none;scrollbar-gutter:auto}
  html::-webkit-scrollbar,body::-webkit-scrollbar{display:none;width:0;height:0}
  #mr-loading{padding:14px;background:#15171b;color:#c9d0dc;border-radius:12px;font:13px system-ui;overflow-wrap:anywhere}
  body:not(.ready) #review-shot{display:none}
  #review-shot .composer input{border:0;background:transparent}
  .original canvas{display:block;width:100%;height:auto}
  #review-shot .original-controls{display:flex;align-items:center;gap:8px;padding:3px 12px 0 6px}
  #review-shot .original-controls input{min-width:0;flex:1;accent-color:var(--mr-focus);height:16px}
  #review-shot .original-controls span{font-size:11px;color:var(--mr-dim)}
  #review-shot .original-controls button{font-size:12px;color:var(--mr-focus)}
  </style></head><body>
  <div id="mr-loading" role="status">Opening original…</div>
  ${dock}
  <script>
  ${asset('player.js')}
  window.reviewBoot=async(meta,mediaUrl,host)=>{
    host.player=await makePlayer(meta,host)
    document.body.classList.add('ready')
    mountReview(host,mediaUrl,meta)
    // Only the opt-in self check exercises Review and Collapse. No submission.
    if (host.verify) {
      const root=document.getElementById('review-shot')
      const button=root.querySelector('#review-switch')
      button.click()
      const picture=root.querySelector('.original canvas').getBoundingClientRect()
      const overlay=root.querySelector('.stage>canvas').getBoundingClientRect()
      const ready=!!root.querySelector('#send') && !root.classList.contains('view-only')
        && ['x','y','width','height'].every(k=>Math.abs(picture[k]-overlay[k])<1)
        && (!meta.movie || +root.querySelector('#total').textContent===meta.frames)
      button.click()
      host.reportPlayback(ready&&root.classList.contains('view-only')?'ready':'error',
        host.player.decoderId,meta.width,meta.height,host.player.decodedFrames)
    }
    for(const button of document.querySelectorAll('[data-tooltip]'))button.title=button.dataset.tooltip
  }
  ${asset('bridge.js')}
  </script></body></html>`
}
module.exports = {buildApp}
