// Public, read-only inputs. No API keys or third-party packages are needed.
import { lstat, readFile, writeFile, readdir, copyFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'

const primary = 'https://ai-radar-cn-edy.lively-kite-7842.chatgpt.site/api/'
const deployed = 'https://3241445250-glitch.github.io/ai-radar/'
const publicDir = new URL('./public/', import.meta.url)
const file = name => new URL(name, publicDir)
const limits = { data: 6 * 1024 * 1024, quota: 512 * 1024 }
const assets = ['index.html', 'AI-Radar.apk', 'qr.png', 'data.json', 'quota.json']
const object = x => x && typeof x === 'object' && !Array.isArray(x)
const list = x => Array.isArray(x) && x.length > 0
const text = x => typeof x === 'string' && x.trim().length > 0
const https = x => {
  if (!text(x) || !x.startsWith('https://')) return false
  try {
    const url = new URL(x)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch { return false }
}

function validTime(ts) {
  if (!text(ts) || !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(ts)) return false
  const n = Date.parse(ts)
  return Number.isFinite(n) && n >= Date.UTC(2020, 0, 1) && n <= Date.now() + 5 * 60_000
}

function checkQuota(q) {
  if (!object(q) || !validTime(q.checked) || !Array.isArray(q.events) || !list(q.feeds)) return
  if (!q.events.every(e => object(e) && text(e.title) && text(e.product) && https(e.url) && validTime(e.time))) return
  if (!q.feeds.every(f => object(f) && text(f.name) && https(f.url) && typeof f.ok === 'boolean')) return
  return {checked: q.checked, events: q.events, feeds: q.feeds}
}

function checkData(d) {
  if (!object(d) || !validTime(d.when) || !object(d.guides) || !list(d.status)) return
  const guides = Object.values(d.guides)
  if (!guides.length || !guides.every(g => Array.isArray(g) && g.length === 4 && https(g[0]) && g.every(text))) return
  for (const rows of [d.updates, d.projects, d.discover]) {
    if (!list(rows) || !rows.every(x => object(x) && text(x.title) && https(x.url) && text(x.product) && text(x.kind) && text(x.date))) return
  }
  if (!d.status.every(s => object(s) && https(s.url) && text(s.source) && typeof s.ok === 'boolean')) return
  if (d.showcase != null && (!object(d.showcase) || !Array.isArray(d.showcase.items) ||
      !d.showcase.items.every(x => object(x) && text(x.title) && https(x.url) && Array.isArray(x.models) && (!x.thumbnail || https(x.thumbnail))))) return
  const {guides: byProduct, updates, projects, discover, status, when, showcase} = d
  return {guides: byProduct, updates, projects, discover, status, when, showcase}
}

async function getBytes(url, max) {
  if (url.protocol === 'file:') {
    const stat = await lstat(url)
    if (!stat.isFile() || !stat.size || stat.size > max) throw Error()
    return readFile(url)
  }
  const r = await fetch(url, {
    redirect: 'error', cache: 'no-store', credentials: 'omit',
    headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(15_000)
  })
  if (r.status !== 200 || !r.body || !/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type') || '') ||
      Number(r.headers.get('content-length')) > max) {
    await r.body?.cancel()
    throw Error()
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of r.body) {
    bytes += chunk.length
    if (bytes > max) throw Error()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, bytes)
}

async function read(kind, url) {
  try {
    const bytes = await getBytes(url, limits[kind])
    if (!bytes.length || bytes.length > limits[kind]) return {}
    const value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes))
    if (kind === 'quota') return {quota: checkQuota(value)}
    return {data: checkData(value), quota: checkQuota(value?.quota)}
  } catch {
    // Never print untrusted HTTP responses, JSON fragments, or exception details.
    return {}
  }
}

// First paint and the interactive reader work without contacting the primary host.
async function writeReader(json) {
  const {html,files}=JSON.parse(await getBytes(new URL('./web-assets.json',import.meta.url),4*1024*1024))
  const allowed=/^(?:public\/(?:app\.js|style\.css|art\/(?:seedworld|radar-cover|author)\.webp|radar\.svg|logos\/[\w-]+\.svg)|THIRD-PARTY\.txt|manifest\.webmanifest|(?:apple-touch-icon|icon-192|icon-512)\.png)$/
  if(!html.includes('/*snapshot*/') || !html.includes('<!--reader-->') || !files['public/app.js'] || !files['public/style.css']) throw Error()
  await mkdir(file('web/public/art/'),{recursive:true})
  const film=await getBytes(new URL('./radar-30s.mp4',import.meta.url),16*1024*1024)
  if(!files['public/art/radar-cover.webp']||createHash('sha256').update(film).digest('hex')!=='48f9f65f0730092dbf7da359442a90cd19c43e53b30ccf12d0a483cde8c4075f')throw Error('Missing or invalid product film')
  await writeFile(file('web/public/art/radar-30s.mp4'),film,{flag:'wx'})
  await mkdir(file('web/public/logos/'),{recursive:true})
  for(const [path,base64] of Object.entries(files)){
    if(!allowed.test(path)) throw Error()
    const content=Buffer.from(base64,'base64')
    if(!content.length || content.toString('base64')!==base64) throw Error()
    await writeFile(file('web/'+path),content,{flag:'wx'})
  }
  const escape=s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const link=row=>'<a class="entry" rel="noreferrer" href="'+escape(row.url)+'">'+escape(row.title)+'</a>'
  const data=JSON.parse(json)
  const stamp=new Intl.DateTimeFormat('zh-CN',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Shanghai'}).format(new Date(data.when))
  const reader='<p>快速阅读 · 北京时间 '+stamp+'<br>完整页面加载期间，可直接阅读以下原文。</p>'+
    '<nav><a href="./">重新加载</a><a href="../?install=1">下载 App</a></nav>'+
    (data.quota.events.length?'<h2>额度快讯</h2>'+link(data.quota.events[0]):'')+
    '<h2>最新动态</h2>'+data.updates.slice(0,8).map(link).join('')
  const safe=json.replaceAll('<','\\u003c').replaceAll('\u2028','\\u2028').replaceAll('\u2029','\\u2029')
  const page=html.replace(/<!--reader-->|\/\*snapshot\*\//g,key=>key==='<!--reader-->'?reader:safe)
  await writeFile(file('web/index.html'),page,{flag:'wx'})
  console.log('Published reader timestamps (UTC)',data.when,data.quota.checked)
}

// A reader can only use whole snapshots. Never mix manifests, even if the
// previous Pages deployment has some of the chunks needed by the newest one.
const libraryIndexLimit = 1_500_000
const libraryPartLimit = 4_000_000

function libraryManifest(m) {
  if (!object(m) || m.schema !== 1 || !validTime(m.checked) || !list(m.parts) ||
      !Number.isSafeInteger(m.total) || m.total <= 0) return
  const keys = new Set()
  let count = 0
  for (const p of m.parts) {
    if (!object(p) || !text(p.key) || !/^[0-9a-f]{24}$/.test(p.key) || keys.has(p.key) ||
        !Number.isSafeInteger(p.count) || p.count < 1 || !text(p.platform) ||
        !Array.isArray(p.models) || !p.models.every(text)) return
    keys.add(p.key)
    count += p.count
  }
  if (count === m.total && Buffer.byteLength(JSON.stringify(m)) <= libraryIndexLimit) return {manifest:m, keys}
}

function libraryPart(key, value) {
  if (!object(value) || !list(value.items)) return
  const json = JSON.stringify(value)
  if (Buffer.byteLength(json) > libraryPartLimit ||
      createHash('sha256').update(json).digest('hex').slice(0,24) !== key) return
  return {json, count:value.items.length}
}

async function libraryJSON(url, max) {
  const raw = await getBytes(url, max)
  return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(raw))
}

async function writeLibrary() {
  const chunks = new Map()
  const roots = [new URL('library/',primary), new URL('web/library/',deployed)]
  const candidates = await Promise.all(roots.map(async root => {
    try {
      const index = libraryManifest(await libraryJSON(new URL('index.json',root), libraryIndexLimit))
      if (index) return {...index, root}
    } catch { /* The other mirror or bundled seed can still work. */ }
  }))
  try {
    const gzip = await getBytes(new URL('./library.json.gz', import.meta.url), 100 * 1024 * 1024)
    const seed = JSON.parse(gunzipSync(gzip, {maxOutputLength: 384 * 1024 * 1024}))
    const index = libraryManifest(seed.manifest)
    if (index && object(seed.parts)) {
      for (const key of index.keys) {
        const part = libraryPart(key, seed.parts[key])
        if (part) chunks.set(key, part)
      }
      candidates.push(index)
    }
  } catch { /* A missing or corrupt seed must not block the news reader. */ }

  const sources = candidates.filter(Boolean).sort((a,b) => Date.parse(b.manifest.checked) - Date.parse(a.manifest.checked))
  const tried = new Set()
  for (const {manifest, root} of sources) {
    // Bound the work per remote candidate so a failed download leaves enough
    // time for a complete older snapshot under the five-minute Actions limit.
    const deadline = Date.now() + 65_000
    let cursor = 0, incomplete = false
    async function worker() {
      while (!incomplete && cursor < manifest.parts.length) {
        const {key,count} = manifest.parts[cursor++]
        if (!chunks.has(key)) {
          for (const source of sources) {
            if (!source.root || !source.keys.has(key)) continue
            const url = new URL(key+'.json', source.root)
            if (incomplete || Date.now() >= deadline) break
            if (tried.has(url.href)) continue
            tried.add(url.href)
            try {
              const part = libraryPart(key, await libraryJSON(url, libraryPartLimit))
              if (!part) continue
              chunks.set(key, part)
              break
            } catch { /* Try a mirror advertising the exact same hash. */ }
          }
        }
        if (chunks.get(key)?.count !== count) incomplete = true
      }
    }
    await Promise.all(Array.from({length:4}, worker))
    if (incomplete) continue
    await mkdir(file('web/library/'))
    for (const {key} of manifest.parts) {
      await writeFile(file('web/library/'+key+'.json'), chunks.get(key).json, {flag:'wx'})
    }
    await writeFile(file('web/library/index.json'), JSON.stringify(manifest), {flag:'wx'})
    console.log('Published library', root?.hostname || 'seed', manifest.checked, manifest.total, manifest.parts.length)
    return
  }
  throw Error('No complete library snapshot')
}

async function writeModel(archive,digest,folder,names){
  const bytes=await getBytes(new URL('./'+archive,import.meta.url),25*1024*1024)
  if(createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('Model integrity failure')
  const data=gunzipSync(bytes,{maxOutputLength:48*1024*1024})
  await mkdir(file('web/'+folder+'/'),{recursive:true})
  let pos=0
  for(const name of names){
    const size=data.readUInt32BE(pos)
    pos+=4
    if(!size||pos+size>data.length)throw Error('Bad model file')
    await writeFile(file('web/'+folder+'/'+name),data.subarray(pos,pos+size),{flag:'wx'})
    pos+=size
  }
  if(pos!==data.length)throw Error('Bad model package')
}
async function writeFinder(){
 await writeModel('finder.gz','7dbee70eea2de950f3c5a60dff3259e07b87c4488097b9361786e1020d7deee5','finder-v1',
  ['embed.mjs','ort.wasm.bundle.min.mjs','ort-wasm-simd-threaded.wasm','bge-zh.part1.bin','bge-zh.part2.bin','vocab.txt','LICENSES.txt','ThirdPartyNotices.txt','prototypes.json'])
 await writeModel('finder-gte.gz','8c02bd2f20aa1957afe30b472b071dcb3363b33dda6e79b820a9ec9820b364d8','finder-v1',
  ['gte-embed.mjs','gte-vocab.txt','gte-zh.part1.bin','gte-zh.part2.bin','gte-LICENSE.txt','gte-prototypes.json'])
 await writeModel('webllm.gz','77c843267d79b22c39fae5d2c551f2315556ac124ad2558552d2ebd24a81e827','webllm-v2',
  ['webllm.mjs','models.json','LICENSES.txt'])
}

async function refresh() {
  // Start with just the five expected regular files. Generate the reader after validation.
  if (!(await lstat(publicDir)).isDirectory()) throw Error()
  const entries = await readdir(publicDir, {withFileTypes: true})
  if (entries.length !== assets.length || !entries.every(e => e.isFile() && assets.includes(e.name))) throw Error()
  for (const name of assets) {
    const stat = await lstat(file(name))
    if (!stat.isFile() || stat.nlink !== 1 || (!name.endsWith('.json') && !stat.size)) throw Error()
  }
  // Compare all sources, even after an HTTP 200. The API can return an older embedded snapshot.
  const inputs = await Promise.all(['data', 'quota'].flatMap(kind => [
    read(kind, new URL(kind, primary)),
    read(kind, new URL(kind + '.json', deployed)),
    read(kind, file(kind + '.json'))
  ]))
  function newest(kind, key) {
    return inputs.map(x => x[kind]).filter(Boolean).sort((a, b) => Date.parse(b[key]) - Date.parse(a[key]))[0]
  }
  const data = newest('data', 'when')
  const quota = newest('quota', 'checked')
  if (!data || !quota) throw Error()
  const output = {data: JSON.stringify({...data, quota}), quota: JSON.stringify(quota)}
  for (const kind of ['data', 'quota']) {
    if (Buffer.byteLength(output[kind]) > limits[kind]) throw Error()
  }
  await Promise.all(Object.entries(output).map(([k, json]) => writeFile(file(k + '.json'), json)))
  // Give the current installer a distinct name on phones that already downloaded a previous release.
  const index=await readFile(file('index.html'),'utf8')
  const name=index.match(/href="\.\/(AI-Radar-\d+\.\d+\.\d+\.apk)"/)?.[1]
  const hash=createHash('sha256').update(await readFile(file('AI-Radar.apk'))).digest('hex')
  if(!name || !index.includes(hash)) throw Error('Installer and download page must match')
  if(process.env.GITHUB_ACTIONS==='true'){
    await copyFile(file('AI-Radar.apk'),file(name))
    await writeReader(output.data)
    await writeFinder()
    await writeLibrary().catch(() => console.warn('Library unavailable. News reader retained.'))
  }
}

refresh().catch(() => {
  console.error('Public snapshot validation failed. Deployment stopped.')
  process.exitCode = 1
})
