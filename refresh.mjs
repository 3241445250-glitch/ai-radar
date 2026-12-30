// Public, read-only inputs. No API keys or third-party packages are needed.
import { lstat, readFile, writeFile, readdir, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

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
    if (!list(rows) || !rows.every(x => object(x) && text(x.title) && https(x.url) && text(x.product) && text(x.kind))) return
  }
  if (!d.status.every(s => object(s) && https(s.url) && text(s.source) && typeof s.ok === 'boolean')) return
  if (d.showcase != null && (!object(d.showcase) || !Array.isArray(d.showcase.items) ||
      !d.showcase.items.every(x => object(x) && text(x.title) && https(x.url) && (!x.thumbnail || https(x.thumbnail))))) return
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

async function refresh() {
  // Only the five expected regular files are eligible for the published artifact.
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
  if(process.env.GITHUB_ACTIONS==='true')await copyFile(file('AI-Radar.apk'),file(name))
}

refresh().catch(() => {
  console.error('Public snapshot validation failed. Deployment stopped.')
  process.exitCode = 1
})
