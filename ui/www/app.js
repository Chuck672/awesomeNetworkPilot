const $ = (selector) => document.querySelector(selector)
const state = { config: null, status: null, nodes: [], busy: false }

const els = {
  connState: $('#connState'),
  refreshBtn: $('#refreshBtn'),
  statusClient: $('#statusClient'),
  statusProxyPort: $('#statusProxyPort'),
  statusSystemProxy: $('#statusSystemProxy'),
  statusNode: $('#statusNode'),
  statusGroup: $('#statusGroup'),
  statusAutoStart: $('#statusAutoStart'),
  statusTaskName: $('#statusTaskName'),
  statusWatchdog: $('#statusWatchdog'),
  statusWatchdogDetail: $('#statusWatchdogDetail'),
  watchdogStartBtn: $('#watchdogStartBtn'),
  watchdogStopBtn: $('#watchdogStopBtn'),
  clientExe: $('#clientExe'),
  proxyPort: $('#proxyPort'),
  startupDelay: $('#startupDelay'),
  preferredNode: $('#preferredNode'),
  fallbackNodes: $('#fallbackNodes'),
  taskName: $('#taskName'),
  autoStartToggle: $('#autoStartToggle'),
  nodeOptions: $('#nodeOptions'),
  nodeSearch: $('#nodeSearch'),
  nodeList: $('#nodeList'),
  setupBtn: $('#setupBtn'),
  testBtn: $('#testBtn'),
  offBtn: $('#offBtn'),
  stopBtn: $('#stopBtn'),
  saveBtn: $('#saveBtn'),
  clearLog: $('#clearLog'),
  logBox: $('#logBox'),
  ytResult: $('#ytResult'),
}

function log(message, kind = 'info') {
  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  const prefix = kind === 'error' ? '[错误] ' : kind === 'ok' ? '[完成] ' : ''
  els.logBox.textContent += `[${time}] ${prefix}${message}\n`
  els.logBox.scrollTop = els.logBox.scrollHeight
}

async function api(path, method = 'GET', body) {
  const options = { method, headers: {} }
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(body)
  }
  const response = await fetch(path, options)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
  return data
}

function setBusy(value) {
  state.busy = value
  for (const button of [els.setupBtn, els.testBtn, els.offBtn, els.stopBtn, els.saveBtn, els.refreshBtn, els.watchdogStartBtn, els.watchdogStopBtn]) {
    button.disabled = value
  }
}

function setText(el, text, className = '') {
  el.textContent = text
  el.className = className
}

function renderStatus(status) {
  state.status = status
  const clientOk = status.clientRunning && status.proxyListening
  setText(els.statusClient, status.clientRunning ? '运行中' : '未运行', clientOk ? 'ok-text' : 'bad-text')
  setText(els.statusProxyPort, status.proxyListening ? `端口 ${status.proxy} 已监听` : `端口 ${status.proxy} 未监听`, status.proxyListening ? 'ok-text' : 'bad-text')
  setText(els.statusSystemProxy, status.systemProxy ? '已开启' : '已关闭', status.systemProxy ? 'ok-text' : 'warn-text')
  setText(els.statusNode, status.currentNode || '—')
  setText(els.statusGroup, status.group || '未读取到控制器')
  setText(els.statusAutoStart, status.autoStart ? '已启用' : '未启用', status.autoStart ? 'ok-text' : 'warn-text')
  setText(els.statusTaskName, status.taskName || '—')
  const wd = status.watchdog
  if (wd) {
    setText(els.statusWatchdog, wd.running ? '运行中' : '未运行', wd.running ? 'ok-text' : 'warn-text')
    setText(els.statusWatchdogDetail, wd.running ? `${wd.node || '—'} · ${wd.speedKbps} kbps · ${wd.lastAction}` : '自动修复断线、重选节点')
  } else {
    setText(els.statusWatchdog, '未运行', 'warn-text')
    setText(els.statusWatchdogDetail, '—')
  }
  els.autoStartToggle.checked = !!status.autoStart

  const healthy = clientOk && status.systemProxy && status.currentNode
  els.connState.textContent = healthy ? '代理正常' : clientOk ? '代理未完全就绪' : '客户端未运行'
  els.connState.className = 'pill ' + (healthy ? 'ok' : 'bad')
}

function renderNodeOptions(nodes) {
  els.nodeOptions.textContent = ''
  const fragment = document.createDocumentFragment()
  for (const node of nodes) {
    const option = document.createElement('option')
    option.value = node
    fragment.appendChild(option)
  }
  els.nodeOptions.appendChild(fragment)
}

function renderNodes() {
  const search = els.nodeSearch.value.trim().toLowerCase()
  const current = state.status?.currentNode || ''
  const preferred = state.config?.preferredNode || ''
  els.nodeList.textContent = ''

  const nodes = state.nodes.filter((node) => node.toLowerCase().includes(search))
  if (!nodes.length) {
    const empty = document.createElement('div')
    empty.className = 'empty'
    empty.textContent = state.nodes.length ? '没有匹配的节点' : '客户端未运行时无法读取节点'
    els.nodeList.appendChild(empty)
    return
  }

  const fragment = document.createDocumentFragment()
  for (const node of nodes) {
    const card = document.createElement('div')
    card.className = 'node' + (node === current ? ' current' : '')

    const name = document.createElement('div')
    name.className = 'name'
    name.textContent = node
    name.title = node

    const ops = document.createElement('div')
    ops.className = 'ops'

    if (node === current) {
      const badge = document.createElement('span')
      badge.className = 'badge'
      badge.textContent = '当前'
      name.appendChild(badge)
    }
    if (node === preferred) {
      const badge = document.createElement('span')
      badge.className = 'badge'
      badge.textContent = ' 首选'
      name.appendChild(badge)
    }

    const prefer = document.createElement('button')
    prefer.className = 'btn ghost'
    prefer.textContent = '设为优先'
    prefer.onclick = () => setPreferredNode(node)
    ops.appendChild(prefer)

    const use = document.createElement('button')
    use.className = 'btn'
    use.textContent = '切换'
    use.onclick = () => switchNode(node)
    ops.appendChild(use)

    card.appendChild(name)
    card.appendChild(ops)
    fragment.appendChild(card)
  }
  els.nodeList.appendChild(fragment)
}

function fillConfig(config) {
  state.config = config
  els.clientExe.value = config.clientExe || ''
  els.proxyPort.value = config.proxyPort || 7890
  els.startupDelay.value = config.startupDelaySeconds ?? 8
  els.preferredNode.value = config.preferredNode || ''
  els.fallbackNodes.value = (config.fallbackNodes || []).join(', ')
  els.taskName.value = config.taskName || 'AwesomeNetworkPilot Setup'
  els.nodeSearch.value = ''
}

function readConfigForm() {
  const fallbackNodes = els.fallbackNodes.value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  return {
    ...state.config,
    clientExe: els.clientExe.value.trim(),
    proxyPort: Number(els.proxyPort.value) || 7890,
    startupDelaySeconds: Number(els.startupDelay.value) || 0,
    preferredNode: els.preferredNode.value.trim(),
    fallbackNodes,
    taskName: els.taskName.value.trim() || 'AwesomeNetworkPilot Setup',
  }
}

async function refresh() {
  if (state.busy) return
  try {
    const status = await api('/api/status')
    renderStatus(status)
    try {
      const nodeData = await api('/api/nodes')
      state.nodes = nodeData.nodes || []
    } catch {
      state.nodes = []
    }
    if (!state.config) fillConfig(await api('/api/config'))
    renderNodeOptions(state.nodes)
    renderNodes()
  } catch (error) {
    log(error.message, 'error')
    els.connState.textContent = '状态读取失败'
    els.connState.className = 'pill bad'
  }
}

async function saveConfig(config, quiet = false) {
  const saved = await api('/api/config', 'POST', config)
  fillConfig(saved)
  if (!quiet) log('配置已保存', 'ok')
  return saved
}

async function setPreferredNode(node) {
  try {
    const config = { ...readConfigForm(), preferredNode: node }
    await saveConfig(config, true)
    renderNodeOptions(state.nodes)
    renderNodes()
    log(`首选节点已设为 ${node}`, 'ok')
  } catch (error) {
    log(error.message, 'error')
  }
}

async function switchNode(node) {
  setBusy(true)
  try {
    log(`切换节点：${node}`)
    const result = await api('/api/select', 'POST', { node })
    log(`当前节点：${result.current}`, 'ok')
    await refresh()
  } catch (error) {
    log(error.message, 'error')
  } finally {
    setBusy(false)
  }
}

async function runSetup() {
  setBusy(true)
  els.ytResult.classList.add('hidden')
  try {
    await saveConfig(readConfigForm(), true)
    log('开始 Setup：启动客户端 → 选择节点 → 开启代理 → 验证 YouTube')
    const result = await api('/api/setup', 'POST', {})
    for (const step of result.steps || []) log(step)
    if (!result.ok) throw new Error(result.error || 'Setup 失败')
    log(`Setup 完成：${result.selectedNode}`, 'ok')
    if (result.youtube) {
      els.ytResult.classList.remove('hidden')
      els.ytResult.textContent =
        `YouTube: HTTP ${result.youtube.code}\n` +
        `TTFB: ${result.youtube.ttfbMs} ms\n` +
        `出口: ${result.youtube.ip} / ${result.youtube.city}\n` +
        `${result.youtube.org}`
    }
    await refresh()
  } catch (error) {
    log(error.message, 'error')
  } finally {
    setBusy(false)
  }
}

async function testYouTube() {
  setBusy(true)
  try {
    log('测试 YouTube…')
    const result = await api('/api/test', 'POST', {})
    els.ytResult.classList.remove('hidden')
    els.ytResult.textContent =
      `YouTube: HTTP ${result.code}\n` +
      `TTFB: ${result.ttfbMs} ms\n` +
      `出口: ${result.ip} / ${result.city}\n` +
      `${result.org}`
    log(`YouTube HTTP ${result.code}, TTFB ${result.ttfbMs}ms`, result.code === '200' ? 'ok' : 'error')
  } catch (error) {
    log(error.message, 'error')
  } finally {
    setBusy(false)
  }
}

async function turnOff(stopClient) {
  if (!confirm(stopClient ? '关闭系统代理并退出客户端？' : '关闭系统代理？')) return
  setBusy(true)
  try {
    await api('/api/off', 'POST', { stopClient })
    log(stopClient ? '已关闭代理并退出客户端' : '已关闭系统代理', 'ok')
    await refresh()
  } catch (error) {
    log(error.message, 'error')
  } finally {
    setBusy(false)
  }
}

async function toggleAutoStart() {
  const enabled = els.autoStartToggle.checked
  setBusy(true)
  try {
    const result = await api('/api/autostart', 'POST', { enabled })
    if (!result.ok) throw new Error(result.error || '启动项操作失败')
    log(enabled ? '已启用开机自动 Setup' : '已取消开机自动 Setup', 'ok')
    await refresh()
  } catch (error) {
    els.autoStartToggle.checked = !enabled
    log(error.message, 'error')
  } finally {
    setBusy(false)
  }
}

async function watchdog(action) {
  setBusy(true)
  try {
    const result = await api('/api/watchdog', 'POST', { action })
    log(action === 'start' ? '守护进程已启动' : `守护进程已停止（${result.stopped ?? 0} 个进程）`, 'ok')
    await refresh()
  } catch (error) {
    log(error.message, 'error')
  } finally {
    setBusy(false)
  }
}

els.refreshBtn.onclick = () => refresh()
els.setupBtn.onclick = () => runSetup()
els.testBtn.onclick = () => testYouTube()
els.offBtn.onclick = () => turnOff(false)
els.stopBtn.onclick = () => turnOff(true)
els.saveBtn.onclick = async () => {
  try {
    await saveConfig(readConfigForm())
    await refresh()
  } catch (error) {
    log(error.message, 'error')
  }
}
els.autoStartToggle.onchange = () => toggleAutoStart()
els.watchdogStartBtn.onclick = () => watchdog('start')
els.watchdogStopBtn.onclick = () => watchdog('stop')
els.nodeSearch.oninput = () => renderNodes()
els.clearLog.onclick = () => { els.logBox.textContent = '' }

async function boot() {
  log('UI 已加载')
  try {
    fillConfig(await api('/api/config'))
  } catch (error) {
    log(error.message, 'error')
  }
  await refresh()
  setInterval(() => refresh(), 15000)
}

boot()
