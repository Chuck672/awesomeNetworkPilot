# AwesomeNetworkPilot

把“Windows 代理客户端一键 Setup + 节点选择 + 系统代理 + 开机自动运行 + 本地 Web UI”收在一个独立文件夹里。
面向龙猫云 / ApexCore 这类基于 mihomo（Clash Meta）的客户端，不修改客户端本体。

> 本项目与龙猫云、Cloudflare、CFPilot 官方均无隶属关系。`scripts/path-sentinel.ts` 的部分设计与思路来自
> [CFPilot](https://github.com/xmwengxing/CFPilot)（AGPL-3.0），详见 `NOTICE`。

## 功能

- 一键 Setup：启动客户端 → 读取 Clash 控制器 → 选择首选节点 → 开启 Windows 系统代理 → 验证 YouTube
- 节点失败自动回退：首选节点不可用时依次尝试备用节点
- 本地 Web UI：状态、节点列表、参数配置、Setup、YouTube 测试、关闭代理、开机自启开关
- 开机自动 Setup：写入当前用户“启动”文件夹，登录后隐藏运行，不需要管理员权限
- 真连接节点评分：`scripts/path-sentinel.ts` 持续测延迟/丢包/吞吐，EWMA 评分 + 滞回 + 冷却
- 无安装、无构建：UI 是原生 HTML/CSS/JS；后端是 PowerShell 5.1 + Node.js 静态服务

## 环境要求

- Windows 10 / 11
- PowerShell 5.1（系统自带）
- Node.js 18+（UI 与 Path Sentinel；Node 24 可直接运行 `.ts`）
- `curl.exe`（Windows 10 1803+ 自带）
- 龙猫云客户端（默认路径 `D:\Program Files\龙猫云-官方版\Apex.exe`，可在 UI 中修改）

## 快速开始

1. 首次使用，复制配置模板：

```powershell
Copy-Item .\config.example.json .\config.json
```

2. 命令行直接 Setup：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup.ps1
```

3. 打开 UI：

```text
双击 start-ui.cmd
```

浏览器会自动打开 `http://127.0.0.1:17777/`。在 UI 里可以：

- 查看客户端 / 系统代理 / 当前节点 / 开机自启状态
- 修改客户端路径、代理端口、首选节点、备用节点、开机延迟
- 点击“立即 Setup”
- 点击“测试 YouTube”（返回 HTTP 状态、TTFB、出口 IP）
- 打开“开机自动运行 Setup”开关
- 关闭系统代理，或关闭代理并退出客户端

## 目录结构

```text
awesomeNetworkPilot/
├─ config.example.json        # 配置模板（config.json 已被 .gitignore）
├─ start-ui.cmd               # 启动本地 UI
├─ scripts/
│  ├─ lib/apex.ps1            # 共享库：配置、客户端、Clash API、系统代理、启动项
│  ├─ lib/watch.ps1           # 守护进程：测速与心跳
│  ├─ setup.ps1               # 一键 Setup（供 UI / 启动项调用）
│  ├─ off.ps1                 # 关闭系统代理（可选退出客户端）
│  ├─ status.ps1              # 状态 JSON
│  ├─ nodes.ps1               # 节点列表 JSON
│  ├─ select-node.ps1         # 切换节点 JSON
│  ├─ test-youtube.ps1        # YouTube 测试 JSON
│  ├─ autostart.ps1           # 开机自启开关 JSON
│  ├─ sentinel.ps1            # 调用 Path Sentinel
│  ├─ path-sentinel.ts        # 真连接评分 / 自动选路
│  ├─ watchdog.ps1            # 守护进程：断线自动修复、降速重选节点、心跳
│  ├─ watchdog-stop.ps1       # 停止守护进程
│  └─ at-logon.vbs            # 登录时隐藏启动 watchdog
├─ tests/
│  └─ sentinel.check.mjs      # 6 项纯函数单测
└─ ui/
   ├─ server.mjs              # 零依赖本地 HTTP 服务 + API
   └─ www/                    # index.html / app.js / style.css
```

## 工作原理

1. 启动客户端，等待 `proxyPort`（默认 7890）监听。
2. 客户端每次启动都会生成随机的 Clash 外部控制器端口和密钥，并且配置只存在内存里；
   `lib/apex.ps1` 通过只读进程内存搜索 `external-controller` / `secret`，拿到当前 API 地址。
3. 通过 Clash API 找到 `MATCH` 规则对应的 Selector 组（通常是 `🚀 节点选择`）。
4. 切换节点后，用 `curl` 经本地 mixed 端口访问测试地址，确认代理真的可用。
5. 打开 `HKCU\...\Internet Settings\ProxyEnable`，并通知 WinINet 刷新。
6. 访问 YouTube 验证，返回 HTTP 状态、TTFB 和出口信息。
7. 开机自启：在 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup`
   写入指向 `scripts\at-logon.vbs` 的快捷方式；不需要管理员，也不写计划任务。

## 配置项

`config.json`（缺省时从 `config.example.json` 复制）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `clientExe` | 龙猫云 Apex.exe | 客户端可执行文件 |
| `proxyHost` | `127.0.0.1` | 代理监听地址 |
| `proxyPort` | `7890` | 客户端 mixed 端口 |
| `preferredNode` | `新加坡 01` | 首选节点，按客户端内显示名精确匹配 |
| `fallbackNodes` | `["香港 18","台湾 05","美国 02"]` | 首选失败时依次尝试 |
| `testUrl` | `https://cp.cloudflare.com/generate_204` | 代理可用性测试地址 |
| `youtubeUrl` | `https://www.youtube.com/` | YouTube 验证地址 |
| `taskName` | `AwesomeNetworkPilot Setup` | 启动项快捷方式名称 |
| `startupDelaySeconds` | `8` | 登录后延迟，等待网络就绪 |
| `uiPort` | `17777` | 本地 UI 端口（修改后需重启 UI） |

不要把 API 密钥、订阅地址、密码写进配置；脚本每次运行时会重新从客户端进程读取。

## HTTP API（UI 后端）

仅监听 `127.0.0.1`，并校验 Host / Origin。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/status` | 客户端/代理/节点/自启状态 |
| GET | `/api/nodes` | 节点列表、当前组、当前节点 |
| GET | `/api/config` | 读取配置 |
| POST | `/api/config` | 保存配置（JSON） |
| POST | `/api/setup` | 执行一键 Setup（约 10-40 秒） |
| POST | `/api/off` | 关闭系统代理；`{"stopClient":true}` 同时退出客户端 |
| POST | `/api/select` | `{"node":"新加坡 01"}` 切换节点 |
| POST | `/api/test` | 测试 YouTube |
| POST | `/api/autostart` | `{"enabled":true/false}` 开关开机自启 |

所有 POST 使用 `Content-Type: application/json`。

## 守护进程（watchdog）

`scripts/watchdog.ps1` 常驻运行，每 `watchdogIntervalSeconds`（默认 60 秒）循环：

1. 客户端没运行就启动；系统代理被关闭就重新打开
2. 经本地代理实测下载速度
3. 速度低于 `watchdogMinSpeedKbps` 时，对首选+备用节点逐个实测，选最快的切换
4. 所有节点都不行时，按冷却时间自动重启客户端
5. 每次循环写入 `logs/watchdog-heartbeat.json`，动作写 `logs/watchdog.log`

UI 里可以查看心跳状态、启动/停止守护进程；登录时由启动项自动拉起。

## Path Sentinel

`scripts/path-sentinel.ts` 是一个自包含的持续评分器：

- 每轮对候选节点做多次 `delay` 探测，计算 RTT、抖动、失败率
- 经本地代理实测 Google 下载吞吐（默认 `dl.google.com`）
- 评分：`100 - (0.8*丢包% + 0.08*RTT + 0.1*抖动 + 15/吞吐Mbps)`
- EWMA 平滑 + 8 分滞回 + 120 秒冷却，避免抖动切节点

直接用 PowerShell 包装器（自动读取控制器并传入首选/备用节点）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\sentinel.ps1
# 持续模式：
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\sentinel.ps1 -Watch
```

或直接运行（Node 24）：

```powershell
node .\scripts\path-sentinel.ts --once --controller http://127.0.0.1:PORT --secret KEY --candidates "新加坡 01,香港 18" --limit 3
```

单测：

```powershell
node --test .\tests\sentinel.check.mjs
```

## 常见问题

**UI 打开是空白 / 端口被占用**
换端口：修改 `config.json` 的 `uiPort`，重新运行 `start-ui.cmd`。服务会自动尝试 `+1` 到 `+10`。

**Setup 提示“所有候选节点都不可用”**
先在客户端里确认订阅/登录有效；节点名称必须与客户端列表完全一致（包括空格）。
代理服务本身会波动，可以稍后重试，或在 UI 里换一个节点名。

**Setup 失败但看不到日志**

打开 logs\last-setup.json 与 logs\setup.log，里面有最近一次失败原因。

**重启后没有自动运行**
确认 UI 里“开机自动运行 Setup”为已启用；启动文件夹里应有 `AwesomeNetworkPilot Setup.lnk`。
如果移动了项目文件夹，需要在 UI 里关闭再打开一次自启开关，让快捷方式指向新路径。

**系统代理开着但客户端没运行，浏览器断网**
运行 `scripts/off.ps1`，或在 UI 点“关闭系统代理”。
Setup 只有在代理测试通过后才会打开系统代理。

**YouTube 1080p 卡**
这是代理线路问题，不是 UI。先用 UI 的“测试 YouTube”看 TTFB/出口；
在客户端里把节点换成实测更好的（例如新加坡节点），或在 Path Sentinel 里调整候选节点。
需要稳定 1080p/4K 时，最终还是要用 CN2 GIA / 专线 VPS 出口。

## 二次开发约定

为了“以后 AI 改文件也不破坏 UI”，请保持：

- UI 与后端只通过 `/api/*` JSON 通信；新增功能先加 API，再改 UI
- 所有 PowerShell 脚本输出 JSON 时不要混入其他 stdout；日志走 stderr 或 `-Json -Quiet`
- 共享逻辑放 `scripts/lib/apex.ps1`，不要在 `ui/server.mjs` 里复制客户端逻辑
- 新增配置项时同步更新 `Get-AnpDefaultConfig`、`config.example.json`、UI 表单和 README
- 保持 `start-ui.cmd` 作为唯一启动入口；不要引入需要构建的前端依赖
- 修改节点筛选/名称逻辑时同步检查 `path-sentinel.ts` 的 `isNodeName`

## 安全说明

- UI 只监听 `127.0.0.1`，并校验 Host / Origin
- 不保存客户端 API 密钥；密钥只在脚本进程内存中使用
- 开机自启是当前用户启动文件夹快捷方式，不需要管理员权限
- 面板能修改系统代理和切换节点，不要反向代理到公网

## License

AGPL-3.0。见 `LICENSE` 与 `NOTICE`。
