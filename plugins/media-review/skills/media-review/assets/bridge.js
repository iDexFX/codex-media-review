;(() => {
  'use strict'
  const loading = document.getElementById('mr-loading')
  const target = window.parent
  const pending = new Map()
  const legacy = window.openai
  let id = 0, capabilities = {}, origin = '*', current, activeUrl, state = {}
  let observer, resizeId, waitResult, saveTimer, queued, closed = false, started = false
  let saving = Promise.resolve(), useTool = false, lastHeight
  const describe = e => String(e?.message || e).slice(0, 320)
  function status(text) {
    loading.textContent = text
    loading.hidden = !text
  }
  function warning(error) {
    const node = document.getElementById('status')
    if (node) node.textContent = describe(error)
    else status(describe(error))
  }
  function post(message) {
    if (!closed) target.postMessage({ jsonrpc: '2.0', ...message }, origin)
  }
  function request(method, params, timeout = 20000) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(new Error('Media Review closed.'))
      const key = ++id
      const timer = setTimeout(() => {
        pending.delete(key)
        reject(new Error(method + ' timed out.'))
      }, timeout)
      pending.set(key, {resolve, reject, timer})
      try { post({ id: key, method, params }) }
      catch (error) { clearTimeout(timer); pending.delete(key); reject(error) }
    })
  }
  async function tool(name, args, timeout) {
    const result = await request('tools/call', {name, arguments: args}, timeout)
    if (!result || result.isError) {
      throw new Error(result?.content?.find(c => c.type === 'text')?.text || name + ' failed.')
    }
    return result
  }
  async function read(suffix) {
    const uri = current.uri + '/' + suffix
    const validate = item => {
      if (!item || (item.uri && item.uri !== uri)) throw new Error('Unexpected resource response.')
      return item
    }
    if (!useTool) {
      try { return validate((await request('resources/read', {uri})).contents?.[0]) }
      catch (error) {
        if (closed || !capabilities.serverTools) throw error
        useTool = true
      }
    }
    return validate((await tool('read_review_data', {uri}))._meta?.item)
  }
  function flush() {
    clearTimeout(saveTimer)
    if (!queued) return saving
    const snapshot = queued
    queued = null
    saving = saving.then(async () => {
      const tasks = []
      if (capabilities.serverTools) {
        tasks.push(tool('save_review_notes', {uri: current.uri, modelContent: snapshot.modelContent}))
      }
      if (!capabilities.serverTools && capabilities.viewState && !capabilities.viewState.readOnly) {
        tasks.push(request('ui/set-view-state', {state: snapshot}))
      } else if (!capabilities.serverTools && typeof legacy?.setWidgetState === 'function') {
        tasks.push(Promise.resolve(legacy.setWidgetState(snapshot)))
      }
      if (!tasks.length) throw new Error('Notes are only available in this session.')
      const results = await Promise.allSettled(tasks)
      if (results[0].status === 'rejected') throw results[0].reason
    }).catch(e => warning('Could not save notes. ' + describe(e)))
    return saving
  }
  const host = {
    read,
    get verify(){return current?.verifyPlayback===true},
    reportPlayback(state, code, width, height, decodedFrames=0) {
      if (!current?.verifyPlayback || !capabilities.serverTools) return
      const chatBridge=!!capabilities.message || typeof legacy?.sendFollowUpMessage==='function'
      tool('review_playback_check',{uri:current.uri,state,code,width,height,decodedFrames,chatBridge}).catch(()=>{})
    },
    get widgetState() { return state },
    async setWidgetState(value) {
      state = queued = structuredClone(value)
      clearTimeout(saveTimer)
      saveTimer = setTimeout(flush, 400)
    },
    async sendFollowUpMessage({title, prompt}) {
      if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('Empty message.')
      if (capabilities.message || typeof legacy?.sendFollowUpMessage !== 'function') {
        try {
          const reply = await request('ui/message', {role: 'user', content: [{type: 'text', text: prompt}]}, 120000)
          if (reply?.isError) throw new Error('Message was not sent.')
          return reply
        } catch (error) {
          if (error.code !== -32601 || typeof legacy?.sendFollowUpMessage !== 'function') throw error
        }
      }
      return legacy.sendFollowUpMessage({title, prompt})
    },
    async exportPDF(report) {
      const result = await tool('export_review_pdf', {uri: current.uri, report}, 180000)
      const path = result.structuredContent?.path
      if (typeof path !== 'string' || !path.startsWith('/')) throw new Error('No PDF path was returned.')
      return path
    }
  }
  function resize() {
    if (closed || resizeId) return
    resizeId = requestAnimationFrame(() => {
      resizeId = null
      const height = Math.ceil(document.body.getBoundingClientRect().height)
      if (height > 0 && height !== lastHeight) {
        lastHeight = height
        post({method: 'ui/notifications/size-changed', params: {height}})
      }
    })
  }
  async function restore() {
    try {
      const notes = JSON.parse((await read('notes')).text)
      if (notes?.modelContent) state = {...state, ...notes}
    } catch (e) {
      return 'Could not restore saved notes. ' + describe(e)
    }
  }
  async function load(data) {
    if (current || closed) return
    const {size, chunk, uri, mimeType, meta} = data || {}
    if (!meta || typeof uri !== 'string' || !uri || typeof mimeType !== 'string' ||
        !Number.isSafeInteger(size) || size <= 0 || !Number.isSafeInteger(chunk) || chunk <= 0) {
      throw new Error('Missing media metadata. Reopen this review.')
    }
    current = data
    const parts = []
    const notes = restore()
    for (let i = 0, offset = 0; offset < size; i++, offset += chunk) {
      status('Opening original… ' + Math.floor(100 * offset / size) + '%')
      const {blob} = await read(i)
      const expected = Math.min(chunk, size - offset)
      if (typeof blob !== 'string' || blob.length !== Math.ceil(expected / 3) * 4) {
        throw new Error('Incomplete source data at part ' + (i + 1) + '.')
      }
      const bytes = typeof Uint8Array.fromBase64 === 'function'
        ? Uint8Array.fromBase64(blob) : Uint8Array.from(atob(blob), x => x.charCodeAt(0))
      if (bytes.length !== expected) throw new Error('Unexpected source length.')
      parts.push(bytes)
    }
    const warn = await notes
    if (closed) return
    const file = new Blob(parts, {type: mimeType})
    host.sourceBlob = file
    // Hosts without the Canvas player (test harnesses) use an object URL.
    if (!window.makePlayer) activeUrl = URL.createObjectURL(file)
    parts.length = 0
    await window.reviewBoot(meta, activeUrl, host)
    status('')
    if (warn) warning(warn)
    resize()
  }
  function receive(result) {
    clearTimeout(waitResult)
    if (result?.isError) return status(result.content?.[0]?.text || 'Unable to open review.')
    load(result?._meta).catch(e => {
      if (!closed){
        host.reportPlayback('error',5,0,0)
        status('Could not open original. ' + describe(e))
      }
      if (activeUrl?.startsWith('blob:')) URL.revokeObjectURL(activeUrl)
    })
  }
  function dispose() {
    closed = true
    observer?.disconnect()
    clearTimeout(waitResult)
    clearTimeout(saveTimer)
    if (activeUrl?.startsWith('blob:')) URL.revokeObjectURL(activeUrl)
    window.removeEventListener('message', onMessage)
    for (const p of pending.values()) {
      clearTimeout(p.timer)
      p.reject(new Error('Media Review closed.'))
    }
    pending.clear()
  }
  let early
  function onMessage(event) {
    const msg = event.data
    if (closed || event.source !== target || !msg || msg.jsonrpc !== '2.0' ||
        (origin !== '*' && event.origin !== origin)) return
    if (msg.method) {
      if (msg.method === 'ui/notifications/tool-result') {
        if (!started) early = msg.params
        else receive(msg.params)
      } else if (msg.method === 'ui/resource-teardown') {
        Promise.race([flush(), new Promise(r => setTimeout(r, 1200))]).finally(() => {
          post({id: msg.id, result: {}})
          dispose()
        })
      } else if (msg.method === 'ping') post({id: msg.id, result: {}})
      else if (msg.id !== undefined) post({id: msg.id, error:{code:-32601, message:'Method not found'}})
      return
    }
    const p = pending.get(msg.id)
    if (!p) return
    if (origin === '*' && /^https?:/.test(event.origin)) origin = event.origin
    pending.delete(msg.id)
    clearTimeout(p.timer)
    if (msg.error) p.reject(Object.assign(new Error(msg.error.message), {code: msg.error.code}))
    else p.resolve(msg.result)
  }
  async function start() {
    if (target === window) throw new Error('Open Media Review inside Codex.')
    window.addEventListener('message', onMessage)
    window.addEventListener('pagehide', e => { if (!e.persisted) dispose() })
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush() })
    const init = await request('ui/initialize', {
      protocolVersion: '2026-01-26',
      appInfo: {name: 'Media Review', version: '0.3.6'},
      appCapabilities: {availableDisplayModes: ['inline','fullscreen']}
    })
    capabilities = init.hostCapabilities || {}
    useTool = !capabilities.serverResources && !!capabilities.serverTools
    state = init.hostContext?.viewState || legacy?.widgetState || {}
    observer = new ResizeObserver(resize)
    observer.observe(document.body)
    observer.observe(document.documentElement)
    started = true
    post({method: 'ui/notifications/initialized', params: {}})
    waitResult = setTimeout(() => status('Waiting for original media. Reopen the review if this persists.'), 20000)
    if (early) receive(early)
  }
  start().catch(e => { if (!closed) status('Media Review could not connect. ' + describe(e)) })
})()
