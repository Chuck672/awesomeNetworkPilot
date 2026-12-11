import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, writeFile, copyFile, access } from 'node:fs/promises'

const execFileAsync = promisify(execFile)
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const www = path.join(here, 'www')
const configPath = path.join(root, 'config.json')
const examplePath = path.join(root, 'config.example.json')

const DEFAULTS = {
  clientExe: 'D:\\Program Files\\龙猫云-官方版\\Apex.exe',
  proxyHost: '127.0.0.1',
  proxyPort: 7890,
  preferredNode: '新加坡 01',
  fallbackNodes: ['香港 18', '台湾 05', '美国 02'],
  testUrl: 'https://cp.cloudflare.com/generate_204',
  youtubeUrl: 'https://www.youtube.com/',
  taskName: 'AwesomeNetworkPilot Setup',
  startupDelaySeconds: 8,
  uiPort: 17777,
}

async function loadConfig() {
  try {
    const raw = await readFile(configPath, 'utf8')
    return { ...DEFAULTS, ...JSON.parse(raw) }
  } catch {
    try {
      await copyFile(examplePath, configPath)
      return { ...DEFAULTS }
    } catch {
      return { ...DEFAULTS }
    }
  }
}

async function saveConfig(config) {
  const merged = { ...DEFAULTS, ...config }
  await writeFile(configPath, JSON.stringify(merged, null, 2), 'utf8')
  return merged
}

function runPowerShell(script, args = [], timeout = 180_000) {
  const full = path.join(root, 'scripts', script)
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', full, ...args],
      { windowsHide: true, timeout, maxBuffer: 20 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const text = String(stdout || '').replace(/^\uFEFF/, '').trim()
        if (text) {
          try {
            return resolve(JSON.parse(text))
          } catch { }
        }
        if (error) {
          const message = String(stderr || '').trim() || error.message
          return reject(new Error(message))
        }
        reject(new Error('PowerShell 返回了非 JSON 内容：' + text.slice(0, 200)))
      },
    )
  })
}

function json(res, status, body) {
  const data = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(data)
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 64 * 1024) throw new Error('请求体过大')
    chunks.push(chunk)
  }
  if (!chunks.length) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}

async function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0])
  if (rel === '/' || rel === '') rel = '/index.html'
  const file = path.normalize(path.join(www, rel))
  if (!file.startsWith(www)) { res.writeHead(403); res.end('Forbidden'); return }
  try {
    await access(file)
    const data = await readFile(file)
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' })
    res.end(data)
  } catch {
    res.writeHead(404)
    res.end('Not Found')
  }
}

const config = await loadConfig()
let port = Number(process.env.ANP_UI_PORT || config.uiPort || 17777)
let attempts = 0

const server = http.createServer(async (req, res) => {
  const host = String(req.headers.host || '')
  const hostOk = host.startsWith('127.0.0.1:') || host.startsWith('localhost:')
  if (!hostOk) return json(res, 403, { ok: false, error: 'Forbidden host' })

  const origin = req.headers.origin
  if (req.method !== 'GET' && origin) {
    const originOk = origin.startsWith('http://127.0.0.1:') || origin.startsWith('http://localhost:')
    if (!originOk) return json(res, 403, { ok: false, error: 'Forbidden origin' })
  }

  const url = new URL(req.url || '/', `http://${host}`)
  const route = url.pathname
  try {
    if (!route.startsWith('/api/')) return await serveStatic(req, res, route)

    if (route === '/api/status' && req.method === 'GET') {
      return json(res, 200, await runPowerShell('status.ps1', ['-ConfigPath', configPath], 60_000))
    }
    if (route === '/api/nodes' && req.method === 'GET') {
      return json(res, 200, await runPowerShell('nodes.ps1', ['-ConfigPath', configPath], 60_000))
    }
    if (route === '/api/config' && req.method === 'GET') {
      return json(res, 200, await loadConfig())
    }
    if (route === '/api/config' && req.method === 'POST') {
      const body = await readBody(req)
      return json(res, 200, await saveConfig(body))
    }
    if (route === '/api/setup' && req.method === 'POST') {
      return json(res, 200, await runPowerShell('setup.ps1', ['-Json', '-Quiet', '-ConfigPath', configPath], 180_000))
    }
    if (route === '/api/watchdog' && req.method === 'POST') {
      const body = await readBody(req)
      if (body.action === 'start') {
        spawn('wscript.exe', [path.join(root, 'scripts', 'at-logon.vbs'), 'now'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
        return json(res, 200, { ok: true, started: true })
      }
      if (body.action === 'stop') {
        return json(res, 200, await runPowerShell('watchdog-stop.ps1', [], 30_000))
      }
      throw new Error('无效的 action')
    }
    if (route === '/api/off' && req.method === 'POST') {
      const body = await readBody(req)
      return json(res, 200, await runPowerShell('off.ps1', ['-Json', '-ConfigPath', configPath, ...(body.stopClient ? ['-StopClient'] : [])], 60_000))
    }
    if (route === '/api/select' && req.method === 'POST') {
      const body = await readBody(req)
      if (!body.node) throw new Error('缺少 node')
      return json(res, 200, await runPowerShell('select-node.ps1', ['-Node', String(body.node), '-ConfigPath', configPath], 60_000))
    }
    if (route === '/api/test' && req.method === 'POST') {
      return json(res, 200, await runPowerShell('test-youtube.ps1', ['-ConfigPath', configPath], 60_000))
    }
    if (route === '/api/autostart' && req.method === 'POST') {
      const body = await readBody(req)
      return json(res, 200, await runPowerShell('autostart.ps1', ['-Enabled', body.enabled ? '1' : '0', '-ConfigPath', configPath], 60_000))
    }
    return json(res, 404, { ok: false, error: 'Not Found' })
  } catch (error) {
    return json(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) })
  }
})

function listen(candidate) {
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE' && attempts < 10) {
      attempts += 1
      listen(candidate + 1)
    } else {
      console.error(error)
      process.exit(1)
    }
  })
  server.listen(candidate, '127.0.0.1', () => {
    port = candidate
    const url = `http://127.0.0.1:${port}/`
    console.log(`[AwesomeNetworkPilot] UI: ${url}`)
    if (!process.argv.includes('--no-open')) {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref()
    }
  })
}

listen(port)
