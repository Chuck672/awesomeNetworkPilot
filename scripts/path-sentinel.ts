/**
 * Path Sentinel MVP — continuous real-path scoring and node selection.
 *
 * Self-contained (no project imports) so it can run directly with Node 24:
 *   node --experimental-strip-types packages/cli/src/sentinel/path-sentinel.ts --once --secret <key> --controller http://127.0.0.1:55475
 *
 * It talks to a Clash-compatible controller (mihomo), measures real
 * delay/loss/throughput per node through the local mixed port, scores the
 * paths, and switches only when the improvement survives hysteresis.
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'

const execFileAsync = promisify(execFile)

export interface Sample {
  rttMs: number
  jitterMs: number
  lossRatio: number
  speedBps: number
  ok: boolean
}

export interface NodeState {
  node: string
  samples: number
  speedBps: number
  rttMs: number
  jitterMs: number
  lossRatio: number
  score: number
  lastOkAt: number
  lastSwitchAt: number
}

export interface SwitchOptions {
  minSamples?: number
  hysteresis?: number
  cooldownMs?: number
  now: number
}

export const DEFAULT_ALPHA = 0.35

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function scoreSample(sample: Sample): number {
  if (!sample.ok) return 0
  const mbps = Math.max(0.05, (sample.speedBps * 8) / 1_000_000)
  const lossPct = clamp(sample.lossRatio, 0, 1) * 100
  const penalty =
    0.8 * lossPct +
    0.08 * Math.max(0, sample.rttMs) +
    0.1 * Math.max(0, sample.jitterMs) +
    15 / mbps
  return clamp(100 - penalty, 0, 100)
}

export function ewma(previous: number, next: number, alpha = DEFAULT_ALPHA): number {
  if (!Number.isFinite(previous)) return next
  return alpha * next + (1 - alpha) * previous
}

export function updateState(
  previous: NodeState | undefined,
  node: string,
  sample: Sample,
  now: number,
): NodeState {
  const score = scoreSample(sample)
  if (!previous) {
    return {
      node,
      samples: 1,
      speedBps: sample.speedBps,
      rttMs: sample.rttMs,
      jitterMs: sample.jitterMs,
      lossRatio: sample.lossRatio,
      score,
      lastOkAt: sample.ok ? now : 0,
      lastSwitchAt: 0,
    }
  }
  const ok = sample.ok
  return {
    node,
    samples: previous.samples + 1,
    speedBps: ok ? ewma(previous.speedBps, sample.speedBps) : previous.speedBps,
    rttMs: ok ? ewma(previous.rttMs, sample.rttMs) : previous.rttMs,
    jitterMs: ok ? ewma(previous.jitterMs, sample.jitterMs) : previous.jitterMs,
    lossRatio: ewma(previous.lossRatio, sample.lossRatio),
    score: ewma(previous.score, score),
    lastOkAt: ok ? now : previous.lastOkAt,
    lastSwitchAt: previous.lastSwitchAt,
  }
}

export function shouldSwitch(
  current: NodeState | undefined,
  candidate: NodeState | undefined,
  options: SwitchOptions,
): boolean {
  const minSamples = options.minSamples ?? 3
  const hysteresis = options.hysteresis ?? 8
  const cooldownMs = options.cooldownMs ?? 120_000
  if (!candidate || candidate.samples < minSamples) return false
  if (!candidate.lastOkAt) return false
  if (!current) return true
  if (current.samples < minSamples) return true
  if (options.now - Math.max(current.lastSwitchAt, candidate.lastSwitchAt) < cooldownMs) return false
  return candidate.score - current.score >= hysteresis
}

export function isNodeName(name: string): boolean {
  return !/^(PASS|PASS-RULE|REJECT|REJECT-DROP|DIRECT|COMPATIBLE|GLOBAL)$/i.test(name) &&
    !/流量|到期|重置|订阅|网址|官网|剩余|自动选择|故障转移|负载均衡|节点选择/.test(name)
}

interface SentinelOptions {
  controller: string
  secret: string
  proxy: string
  group: string
  candidates: string[]
  limit: number
  seconds: number
  bytes: number
  once: boolean
  dryRun: boolean
  intervalMs: number
  hysteresis: number
  minSamples: number
  speedUrl: string
  out?: string
}

function argValue(args: string[], name: string, fallback: string): string {
  const index = args.indexOf(`--${name}`)
  if (index >= 0 && args[index + 1]) return args[index + 1]!
  return fallback
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(`--${name}`)
}

export function readOptions(args: string[] = process.argv.slice(2)): SentinelOptions {
  const candidates = argValue(args, 'candidates', '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  return {
    controller: argValue(args, 'controller', 'http://127.0.0.1:55475').replace(/\/+$/, ''),
    secret: argValue(args, 'secret', process.env.APEX_SECRET ?? ''),
    proxy: argValue(args, 'proxy', 'http://127.0.0.1:7890'),
    group: argValue(args, 'group', '节点选择'),
    candidates,
    limit: Number(argValue(args, 'limit', '8')),
    seconds: Number(argValue(args, 'seconds', '6')),
    bytes: Number(argValue(args, 'bytes', '6000000')),
    once: !hasFlag(args, 'watch'),
    dryRun: hasFlag(args, 'dry-run'),
    intervalMs: Number(argValue(args, 'interval', '60000')),
    hysteresis: Number(argValue(args, 'hysteresis', '8')),
    minSamples: Number(argValue(args, 'min-samples', '3')),
    speedUrl: argValue(args, 'speed-url', 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip'),
    out: argValue(args, 'out', ''),
  }
}

async function api<T>(
  options: SentinelOptions,
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(options.controller + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${options.secret}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  })
  if (!response.ok) {
    throw new Error(`${init.method ?? 'GET'} ${path} -> ${response.status}`)
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

interface GroupInfo {
  name: string
  now: string
  all: string[]
}

async function resolveGroup(options: SentinelOptions): Promise<GroupInfo> {
  const proxies = (await api<any>(options, '/proxies')).proxies as Record<string, any>
  let groupName = ''
  try {
    const rules = (await api<any>(options, '/rules')).rules as Array<any>
    const match = rules.find((rule) => String(rule.type).toLowerCase() === 'match')
    if (match?.proxy) groupName = match.proxy
  } catch {}
  if (!groupName) {
    const selector = Object.entries(proxies).find(([, value]) => value.type === 'Selector' && String(value.now))
    groupName = selector?.[0] ?? ''
  }
  let entry = proxies[groupName]
  if (!entry || entry.type !== 'Selector') {
    entry = Object.entries(proxies).find(
      ([name, value]) => value.type === 'Selector' && name.includes(options.group),
    )?.[1]
    groupName = Object.keys(proxies).find((name) => proxies[name] === entry) ?? groupName
  }
  if (!entry) throw new Error('No selector group found')
  return { name: groupName, now: entry.now, all: Array.isArray(entry.all) ? entry.all : [] }
}

async function setNode(options: SentinelOptions, group: string, node: string): Promise<void> {
  await api(options, `/proxies/${encodeURIComponent(group)}`, {
    method: 'PUT',
    body: JSON.stringify({ name: node }),
  })
}

async function delayOnce(options: SentinelOptions, node: string, url: string): Promise<number> {
  const path = `/proxies/${encodeURIComponent(node)}/delay?url=${encodeURIComponent(url)}&timeout=5000`
  const result = await api<{ delay: number }>(options, path)
  return result.delay
}

async function throughput(options: SentinelOptions): Promise<{ speedBps: number; ttfbMs: number; code: string }> {
  const curl = process.platform === 'win32' ? 'curl.exe' : 'curl'
  const args = [
    '-s', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null',
    '--max-time', String(options.seconds),
    '-x', options.proxy,
    '-w', '%{speed_download} %{time_starttransfer} %{http_code}',
    options.speedUrl,
  ]
  let stdout = ''
  try {
    ;({ stdout } = await execFileAsync(curl, args, { timeout: (options.seconds + 3) * 1000 }))
  } catch (error) {
    const partial = (error as { stdout?: string }).stdout
    if (partial) stdout = partial
  }
  const parts = String(stdout).trim().split(/\s+/)
  return {
    speedBps: Number(parts[0] ?? 0),
    ttfbMs: Number(parts[1] ?? 0) * 1000,
    code: parts[2] ?? '000',
  }
}

async function measureNode(options: SentinelOptions, group: GroupInfo, node: string): Promise<Sample> {
  const delays: number[] = []
  let failures = 0
  for (let i = 0; i < 3; i++) {
    try {
      delays.push(await delayOnce(options, node, 'https://cp.cloudflare.com/generate_204'))
    } catch {
      failures++
    }
  }
  await setNode(options, group.name, node)
  await new Promise((resolve) => setTimeout(resolve, 1000))
  let speedBps = 0
  let code = '000'
  try {
    const transfer = await throughput(options)
    speedBps = transfer.speedBps
    code = transfer.code
  } catch {}
  const ok = delays.length > 0 && code === '200' && speedBps > 0
  const rttMs = delays.length ? delays.reduce((a, b) => a + b, 0) / delays.length : 0
  const jitterMs = delays.length > 1
    ? Math.sqrt(delays.reduce((acc, value) => acc + (value - rttMs) ** 2, 0) / delays.length)
    : 0
  return {
    rttMs,
    jitterMs,
    lossRatio: failures / 3,
    speedBps,
    ok,
  }
}

function pickNodes(group: GroupInfo, options: SentinelOptions): string[] {
  let nodes = group.all.filter(isNodeName)
  if (options.candidates.length) {
    const selected: string[] = []
    for (const pattern of options.candidates) {
      const match = nodes.find((node) => node === pattern) ?? nodes.find((node) => node.includes(pattern))
      if (match && !selected.includes(match)) selected.push(match)
    }
    nodes = selected
  }
  return nodes.slice(0, Math.max(1, options.limit))
}

export async function run(options: SentinelOptions): Promise<void> {
  if (!options.secret) throw new Error('Missing --secret (or APEX_SECRET)')
  const group = await resolveGroup(options)
  const nodes = pickNodes(group, options)
  if (!nodes.length) throw new Error('No candidate nodes found')

  const states = new Map<string, NodeState>()
  let current = group.now
  let currentState: NodeState | undefined
  console.log(`group=${group.name} current=${current} candidates=${nodes.length}`)

  const sampleRound = async (): Promise<void> => {
    const now = Date.now()
    const rows: NodeState[] = []
    for (const node of nodes) {
      process.stdout.write(`measuring ${node} ... `)
      const sample = await measureNode(options, group, node)
      const state = updateState(states.get(node), node, sample, now)
      states.set(node, state)
      rows.push(state)
      console.log(
        `score=${state.score.toFixed(1)} speed=${(state.speedBps / 1_048_576).toFixed(2)}MB/s ` +
        `rtt=${state.rttMs.toFixed(0)}ms loss=${(state.lossRatio * 100).toFixed(0)}%`,
      )
    }
    rows.sort((a, b) => b.score - a.score || b.speedBps - a.speedBps)
    const best = rows[0]
    if (!best) return
    if (!currentState) {
      currentState = states.get(current)
      if (!currentState) {
        const sample = await measureNode(options, group, current)
        currentState = updateState(undefined, current, sample, now)
        states.set(current, currentState)
      }
    }
    const switchNow = shouldSwitch(currentState, best, {
      now,
      minSamples: options.once ? 1 : options.minSamples,
      hysteresis: options.hysteresis,
      cooldownMs: options.once ? 0 : 120_000,
    })
    if (switchNow) {
      if (options.dryRun) {
        console.log(`[dry-run] would switch ${current} -> ${best.node}`)
      } else {
        await setNode(options, group.name, best.node)
        best.lastSwitchAt = now
        current = best.node
        currentState = best
        console.log(`switched -> ${best.node} (score ${best.score.toFixed(1)})`)
      }
    } else {
      console.log(`keep ${current} (best ${best.node} score ${best.score.toFixed(1)})`)
    }
    if (options.out) {
      const { writeFile } = await import('node:fs/promises')
      await writeFile(options.out, JSON.stringify({ updatedAt: new Date().toISOString(), current, rows }, null, 2))
    }
  }

  await sampleRound()
  if (options.once) return
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, options.intervalMs))
    await sampleRound()
  }
}

function isMain(): boolean {
  const entry = process.argv[1]
  return !!entry && import.meta.url === pathToFileURL(entry).href
}

export async function runWatchCommand(args: string[]): Promise<void> {
  await run(readOptions(args))
}

if (isMain()) {
  const options = readOptions()
  run(options).catch((error) => {
    console.error(`path-sentinel: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
