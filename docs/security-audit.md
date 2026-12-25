# 安全审计与遥测 / 后门移除报告

- 审计对象：`E:\muse2api-an`（克隆自 `https://github.com/PLFENG/muse2api.git`，基线提交 `0ac3e59a8a75088ed8163c43251c2c5f96bd2357`）
- 审计日期：2026-12-24
- 范围：服务端 Python 运行时代码、为浏览器提供的旧版管理台源码及构建产物、账号扩展与油猴脚本、可选 `tools/` 脚本、前端出站请求、Git / 更新配置、密钥与遥测面
- 方法：逐文件静态清点 URL 与网络 sink → 检查动态执行 / 混淆原语 → 核对构建产物一致性 → 修改后跑回归测试与真实 Electron + 后端冒烟

## 结论（先说结果）

**未发现把账号 Cookie、API Key 或用户数据偷偷回传到原作者服务器的硬编码“窃密后门”或分析 SDK。** 但确认存在一条**高危的供应链式远程代码更新通道**以及一个**运行时向上游推送代码的接口**，两者都指向原作者仓库 `czg86389-hub/muse2api`：前者可让原上游代码被自动拉取并覆盖本地运行文件，后者可把本机代码推送出去并持久化 GitHub Token。这些已经全部移除或收紧。另有代理检测中向第三方 IP 回显服务 `api.ipify.org` 的请求，也已移除。

## 发现与处置

| ID | 原位置 / 行为 | 风险 | 处置（已验证） |
|---|---|---|---|
| F-01 | `app.py` 更新通道：`REPO_SLUG` 默认 `czg86389-hub/muse2api`，`_upgrade_from_github_sync` 会 `git checkout -f <remote>`，失败时回退下载 codeload tarball 并逐个覆盖本地文件 | **高**：原上游仓库可控的远程代码更新；强制覆盖会丢掉本地修改（包括你正在改的界面/后端） | 更新源硬编码钉死为 `PLFENG/muse2api`（忽略 `MUSE2API_REPOSITORY` 等改写）；移除 tarball 回退与 `checkout -f`；只允许工作区干净时 `git fetch` → 校验 `FETCH_HEAD` 等于检查到的 40 位提交 → `git merge --ff-only`；不干净 / 分叉 / 失败时不改代码。`/admin/update/check` 与升级接口现在都要求管理员鉴权，检查本身只读。 |
| F-02 | `app.py` 的 `/admin/repo/push`：运行时 commit 并 push 到 `origin`，可接收 `github_token` 并写进 `.env`；`/admin/update/upgrade` 也会读取并持久化 `GITHUB_TOKEN`、把 Token 嵌入远端 URL | **高**：本机代码/密钥被推走的风险；Token 明文落盘与进入进程参数；运行时写 Git 身份 `czg86389-hub` 冒充原作者 | 删除 `/admin/repo/push` 路由与整段 push 实现；删除 `GITHUB_TOKEN` 读取 / 持久化 / 注入；`_ensure_fork_origin` 只规范 origin 为 `https://github.com/PLFENG/muse2api.git` 的公开 HTTPS 地址，不再写 `git user.name/email`。实测 `POST /admin/repo/push` 经真实后端返回 **404**；更新代码与 `.env` 中不再有 `GITHUB_TOKEN` 使用（.env 仅剩一条旧注释已同步移除说明）。 |
| F-03 | `/admin/accounts/{aid}/proxy/test` 通过账号代理请求 `https://api.ipify.org?format=json` 获取出口 IP | **中**：向第三方公开代理出口 IP（不含 Muse Cookie，但属于不必要的外部数据流） | 删除该请求及 `ipaddress` 解析；`exit_ip` 保留字段但恒为 `null`；只调用 `muse.ai/api/session` 验证“代理连通 + 会话”。回归测试断言 `requests.Session.get` 永远不会被调用（一旦调用即失败），并验证代理失败文案不回显凭据。 |
| F-04 | 旧前端 / 文档 / 油猴更新地址 / `version.json` 多处指向原仓库 `czg86389-hub/muse2api` | **低**：用户点更新/访问仓库回到原上游；油猴脚本自动更新来自原仓库 | 全部仓库引用改为 `PLFENG/muse2api`；`web/` 旧管理台源码与根 `admin.html` 同步重建；油猴 `@namespace/@updateURL/@downloadURL` 指向你的 Fork；`version.json` 的 `repo` 字段变为 Fork。 |
| F-05 | `.env.example` 注释仍提及 `GITHUB_TOKEN` 用于更新镜像 | **信息**：误导配置者重新引入已删除的令牌路径 | 注释改为“不使用任何令牌”；更新说明 `VERSION_REPORTING.md` 重写为 Fork-only 合同。 |

## 清点结果（未发现后门的部分）

- **服务端出站只剩这些**：
  - `https://muse.ai/*`：`engine.py` 中账号会话检查、One-Tap 免密续签、`/api/hatch/vm/wake` 唤醒，以及 Chromium 无头浏览器访问 Muse 网页。这是项目正常功能，不是遥测。
  - 更新通道：`git ls-remote` / `git fetch` 只访问 `https://github.com/PLFENG/muse2api.git`；`version.json` 只读取 `https://raw.githubusercontent.com/PLFENG/muse2api/<目标提交>/version.json`；可选镜像前缀 / 代理只来自 `.env`，不影响 muse.ai。
  - `127.0.0.1` 本地 CDP / 会话 / 管理接口；`proxy.py` 是本地 HTTP/SOCKS5 代理中继实现，只转发业务流量。
- **参考图下载**：`engine._normalize_image` 只对 API 调用方传入的图片 URL 做受限 GET（默认拒绝私网/本机地址，逐跳校验重定向），不会把本机 Cookie/Key 带到任意 URL。
- **旧版管理台 `admin.html`**：与 `web/` 源构建逐字节一致（`tools/build_admin.py --check` 通过）；无远程 `<script>/<link>/<iframe>`；无 `eval` / `new Function` / `sendBeacon` / `WebSocket` / `EventSource` / `atob`；`fetch` 只请求同源 `/admin/*`、`/healthz` 与 `/v1/*`。旧的 `api.ipify` 代码已从后端删除。
- **浏览器扩展 `extension/popup.js`**（1.0.3）：只用 `chrome.cookies.getAll` 读取 `muse.ai` 的 Cookie，并 POST 到用户自己填写的服务地址；没有硬编码第三方接收端。清单中的 `http://*/*`、`https://*/*` 是为连接任意自建服务地址所需的 host 权限，属于能力范围，可后续按你的固定服务域名收紧。
- **油猴脚本**：推送目标只取用户配置的 base，更新地址已改为 Fork；`@connect *` 属于用户脚本通用权限，可自行收紧。
- **可选工具脚本（`tools/`）**：`mailtm_otp.py` 只在手动运行时访问 `https://api.mail.tm`；`build_contributors_svg.py` 仅在手动生成贡献者图时访问 GitHub 头像。它们不被 `app.py`、Electron 主进程或启动流程自动导入/执行，也不读取本地账号池。
- **动态执行 / 混淆原语**：服务端无 `eval` / `exec` / `marshal` / `pickle` / 硬编码解码执行；`base64.decode` 只用于图片/媒体数据的编解码。JS 无 `eval` / `new Function` / `atob` 链。
- **硬编码凭据**：全仓库扫描 `m2a_` 长密钥、`ghp_`、`github_pat_`、`sk-`、`AKIA`、PEM 私钥，**零命中**；`.env`、`data/`、`venv/`、`runtime/`、`server.log` 均被 `.gitignore` / `.git/info/exclude` 忽略，未进入版本库。
- **贡献者 SVG（`web/contributors.svg`）**：内嵌 38 个 `avatars.githubusercontent.com` 远程图片引用；只被 `README.md` 展示，旧管理台 / 新桌面端运行时不加载它，不属于运行时遥测。可选清理为本地头像或删除该展示。

## 残留信任边界与未覆盖项

- 更新仍信任你的 GitHub Fork 本身：如果 Fork 的 main 被他人篡改，管理员手动点击「从 Fork 更新」仍会安装其代码。当前只做“Fork 固定 + 提交校验 + 快进 + 干净工作区”校验，没有引入独立代码签名（签名需要你另配密钥）。
- 旧版 `/admin` 网页仍由后端提供作为兼容回退；桌面端不加载它。旧网页的第三方头像只来自 README 展示，不在运行路径。
- 本机未导入真实 Muse 账号，因此未实测真实对话 / 生图 / 视频生成；生成链路的改动仅为安全边界（更新、推送、代理检测），对 `muse.ai` 的请求域名与协议未改。
- 自动测试中有 7 个测试脚本未通过，均归因于测试环境或测试基线而非本次安全改动：3 个浏览器测试在退出时因 Windows 临时目录日志文件句柄占用清理失败（`test_admin_layout.py`、`test_composer_send_browser.py`、`test_reference_upload_browser.py`）；2 个要求显式设置 `MUSE2API_CHROMIUM`（`test_full_image_viewer.py`、`test_media_selection.py`）；`test_vm_wait.py` 是带参数运行的辅助脚本，直接执行缺少 `argv[1]`；`test_extension_upgrade_notice.py` 断言的是旧版发布说明中“扩展需手动升级”的字样，而当前 `version.json`（1.6.20）原文已写明扩展无需升级，属于上游既有过期测试。其余 45 个测试脚本通过，更新相关 7 个单元测试单独全过。

## 复验命令与证据

```powershell
# 更新通道 / 代理检测回归（全部 PASS）
E:\muse2api-an\venv\Scripts\python.exe E:\muse2api-an\tests\test_version_reporting.py
E:\muse2api-an\venv\Scripts\python.exe E:\muse2api-an\tests\test_account_proxy_routing.py
E:\muse2api-an\venv\Scripts\python.exe E:\muse2api-an\tests\test_proxy_status_receipt.py
E:\muse2api-an\venv\Scripts\python.exe E:\muse2api-an\tests\test_release_integration.py

# 真实 Electron + 真实后端冒烟（会自己启动/关闭后端；结果见 deploy\logs）
$env:Path = 'D:\DevEnv\runtime\node-v24.24.0-win-x64;' + $env:Path
Set-Location E:\muse2api-an\desktop
node scripts\smoke-real.mjs
```

真实冒烟输出摘要：`backendState=running, owned=true`；7 个页面在空账号库下全部渲染成功、`renderer errors: none`；`/admin/update/check?force=true` 返回 `repo_url=https://github.com/PLFENG/muse2api`、`remote_sha=0ac3e59`、`check_error=""`（直连 `git ls-remote`，不依赖 GitHub API 速率）；`/admin/repo/push` 返回 HTTP 404；IPC 白名单拦截外部 URL；应用退出后 18610 端口释放（桌面端启动的后端已随之关闭）。

补充生命周期冒烟（`desktop/scripts/smoke-lifecycle.mjs`）：标题栏关闭 → 窗口隐藏到托盘且后端存活；IPC 重启后端 → `running / owned=true`；`/admin/apikey/rotate` → 主进程遇到 401 自动重读 `.env` 后 `/admin/status` 返回 200（旧 Key 立即失效）；`quitApp` → 后端进程端口释放。打包产物 `desktop/release/win-unpacked/Muse2API Studio.exe` 也通过 `smoke-packaged.mjs`：自带后端 `running / owned=true`，`/healthz` 200，退出后端口释放。

> 注：当前工作区包含本次改造的未提交改动，所以真实更新检查会返回 `local_dirty=true`（自动升级按设计锁定），这不是故障。提交并推送到 `PLFENG/muse2api` 后即可正常更新。

## 追加审计（第三轮：桌面端更新密钥与内嵌无痕登录）

### 更新访问是否内置了用户的 GitHub 密钥

- **没有。** 桌面端与后端更新代码不读取、不要求、不保存、不发送任何 GitHub Token / PAT / `GITHUB_TOKEN`。更新源固定为公开仓库 `https://github.com/PLFENG/muse2api`：
  - 远端提交用匿名 `git ls-remote https://github.com/PLFENG/muse2api.git refs/heads/main`；
  - 版本说明用 `GET https://raw.githubusercontent.com/PLFENG/muse2api/<提交>/version.json`，请求头只有常规 `User-Agent` / `Accept`（可选镜像时同样不带 Authorization）；
  - `git fetch` 目标是不含凭据的公开 HTTPS URL，origin 不含 `x-access-token`；`.env` 当前只有本地 `MUSE2API_*` 与更新镜像/代理 URL，没有任何 GitHub 密钥字段；本地 Git 配置没有 credential/token。
- 回归测试 [`tests/test_desktop_security.py`](E:/muse2api-an/tests/test_desktop_security.py) 扫描 `app.py`、`config.py`、`desktop/electron/*`、`desktop/src/*` 中的 `ghp_`、`github_pat_`、`gho_`、`x-access-token`、`GITHUB_TOKEN` 并断言零命中；同时断言 `_github_update_get` / `_resolve_fork_head` / `_ensure_fork_origin` 源码不含 token/Authorization/凭据嵌入。运行结果：`PASS: no GitHub token embedded; fork-only anonymous update; embedded incognito login follows hatch_sess-only rule`。打包运行时文件扫描同样零命中。
- 因此：如果 Fork 保持公开，更新不需要你提供任何 GitHub 密钥；如需私有 Fork，当前版本也**不会**自动使用或索取个人令牌，需要你自行改用受控的私有分发方式（不在本轮范围内）。

### 内嵌无痕登录导入的隐私面

- 登录视图是随机非持久化分区的 `WebContentsView`（`muse-login-<uuid>`，无 `persist:`），Cookie/缓存只在内存，成功/取消/退出/清理后调用 `clearStorageData` + `clearCache`；不接触系统浏览器或后端 Chromium 的账户资料。
- 视图 `contextIsolation/sandbox/webSecurity` 全开，`nodeIntegration/devTools` 关闭，权限请求全部拒绝，只允许 http/https 导航；OAuth 弹窗如出现限制在同一无痕分区并随主流程关闭。
- Cookie 捕获在 Electron 主进程内完成，经 `session.cookies.get({ url: probeUrl })` 读取 HttpOnly / `__Host-`；**不把 Cookie 值传到渲染层**（渲染层仅收到不含值的 Cookie 名称、数量、状态与账号摘要）。随后只提交本机 `127.0.0.1` 后端 `/admin/accounts`，不发送到任何第三方。
- 有效性规则对齐原型：`hatch_sess` 非空且未过期是唯一必需的导入条件；只有 `hatch_gw` / `hatch_vml` 时保持等待、不创建账号。有效期取真实 `expirationDate`，由后端 `store.account_expiry` 按 `hatch_vml` 真实值（或约 2 天估算）与 `hatch_sess` 上限计算；一次性握手 Cookie 会被后端清理。
- 端到端测试 [`desktop/scripts/smoke-login-import.mjs`](E:/muse2api-an/desktop/scripts/smoke-login-import.mjs) 用本地模拟登录页验证：HttpOnly 会话、真实 30 天/48 天到期、One-Tap 捕获、一次性 Cookie 清理、导入后视图清零、取消清理、无效 Cookie 不导入。未在真实 Muse 账号上做真人登录验证（本机无账号），规则依据原型项目 `tools/get_muse_cookie.py` / `extension/popup.js` / `store.py`。

## 追加审计（第四轮：全局用户代理设置）

- **当前项目已配置全局代理**：仓库本机 `.env` 写入 `MUSE2API_USER_PROXY=http://127.0.0.1:7897`（该端口为本机 `verge-mihomo` / Clash Mihomo 代理入口；`.env` 被 Git 忽略，不进入仓库、不硬编码进源码；打包运行时使用其独立生成的 `.env`，同样配置该代理）。实测经该代理访问 `https://raw.githubusercontent.com/PLFENG/muse2api/main/version.json` 返回 200、`https://muse.ai/api/session` 返回 401（未携 Cookie 的预期鉴权响应），证明代理链路可达。
- **统一出口范围**：后端 `renew_session_http` / `renew_one_tap_http`（会话续签、One-Tap、VM 唤醒、保活、额度）、Chromium 每个账号 BrowserContext（`_open_page` 使用 `HTTPProxyRelay`）、远程参考素材下载（`_remote_ref_via_proxy`，保留逐跳公网地址/重定向校验）、Fork 更新检查（`git ls-remote/fetch` + `_github_update_get`）以及 Electron 内嵌登录会话（`session.setProxy`）均使用全局代理；账号单独代理优先，回环通信（桌面端↔后端↔CDP）直连。代理不可用时报错，不静默改走直连。
- **凭据边界**：可选代理用户名/密码保存于本机 `.env` 的 `MUSE2API_USER_PROXY`（URL 编码认证信息）或聊天命令参数；`GET/PUT /admin/proxy` 与 `/admin/status` 只返回地址、用户名和 `has_password`，从不返回密码；PUT 保存密码缺失时仅在服务器+用户名未变时继承旧密码，否则 400；错误输入不回显凭据。桌面端内嵌登录的代理认证由主进程 `app.on('login')` 直接回填 Chromium，不暴露给渲染层或页面 DOM；SOCKS 经短生命周期本机中继，中继关闭即释放连接。
- **实测证据**：
  - `tests/test_user_proxy.py`：解析/拒绝非法地址、`/admin/proxy` 需鉴权、`.env` 幂等持久化、密码不回显、同身份保留密码、地址变更缺密码 400、清除直连；真实 `requests` 经本地转发代理访问版本文件；引擎 `renew_session_http` 与 `_open_page` 回退全局代理且账号显式代理覆盖；远程参考素材经代理且私网 DNS 仍被拒绝；清除后恢复直连。`USER PROXY TESTS PASS`。
  - `desktop/scripts/smoke-user-proxy.mjs`（开发版与 `--packaged` 打包 exe 均通过）：真实 Electron + 后端读取带用户名/密码的测试代理；测试代理先返回 `407 Proxy Authentication Required`（Basic），后端 `git ls-remote/fetch` 经本机 `HTTPProxyRelay` 携带上游认证到达 `github.com:443`/`raw.githubusercontent.com:443`，Electron 内嵌登录视图经 `app.on('login')` 回填代理认证后 `GET /login` + `POST /api/login` 成功并自动导入 4 条 Cookie；设置页读取、保存并继承已保存密码（响应不含密码）、无渲染错误；测试结束恢复 `.env` 并删除测试账号。`USER PROXY E2E PASS`。
  - 现有 `tests/test_account_proxy.py`、`test_version_reporting.py`、`test_socks_proxy.py`、`test_proxy_url_import.py`、`test_proxy_status_receipt.py`、`test_ref_image_safety.py` 等回归均通过。
- **未验证/边界**：没有真实 Muse 账号，因此未通过真实代理实际执行一次生图/视频任务（已通过真实代理验证更新检查、Muse 会话接口可达性，以及同样经过 `requests`/代理中继和 Electron `session.setProxy` 的本地 JSON/图片/登录请求）；VLESS/VMess/订阅链接不直接支持，需使用 Clash/Mihomo 暴露的 HTTP 或 SOCKS5 混合端口（如 7897）。

## 追加审计（第五轮：创作台流式桥与参考图上传）〔历史记录：表单式创作台已在第六轮被 Flow Canvas 整体取代；`api:stream` 流式桥继续沿用，参考图上传与回读边界以第六轮为准〕

- **新增的攻击面**：创作台为支持流式对话新增 `window.museDesktop.streamApi` → 主进程 `api:stream` IPC；为图像编辑、图生视频新增本地参考图选择器（渲染进程内 `FileReader.readAsDataURL`）。原有 `api:request`、`media:save`、内嵌登录、更新通道与后端接口无改动。
- **流式桥约束（`desktop/electron/main.cjs` 的 `api:stream`）**：
  - 只接受 `POST`，目标路径必须匹配 `/v1/chat/completions`、`/v1/responses`、`/v1/messages`，且先过通用 `validateApiPath`（相对路径、无 `..`、无 CR/LF、仅 `/admin|/v1|/healthz|/readyz`）；`new URL(...).origin` 必须等于当前本机后端 origin，`redirect: 'error'`，不允许跨源或跟随跳转。通用 `api:request` 与文件保存通道的能力未被扩大。
  - API Key 仅由主进程从 `.env` 读取并写入 `Authorization: Bearer` 请求头；遇 401 先读完旧响应体再重读 `.env` 重试一次。超时由主进程 `AbortController` 控制，范围 5 秒–15 分钟（默认 310 秒）。错误路径只回传 HTTP 状态与后端 `detail` 文本。
  - 成功后主进程用流式 `TextDecoder` 解码并只把原始文本块以 `{ streamId, type:'chunk', text }` 发给发起请求的 renderer；`streamId` 每次调用随机生成，渲染层 `preload.cjs` 只把匹配自身 `streamId` 的块交给对应调用（`bridge.ts apiStream`），不存在跨窗口/跨会话广播。页面拿不到 Key、上游 URL、Cookie 或任意本地文件访问能力，`contextIsolation/sandbox/CSP` 维持不变。
  - 渲染层自行解析 SSE（`desktop/src/lib/sse.ts`）：只读取 `data:` 行并 `JSON.parse`，忽略注释/未知字段；解析异常不执行任何代码，空内容或 `{error}` 只作为错误文本显示。DOM 渲染由 React 纯文本插值完成（`chat-bubble` 的 `white-space: pre-wrap`），不把模型输出当 HTML 注入。
- **参考图数据边界（`desktop/src/components/ReferenceImagePicker.tsx`、`PlaygroundPage.tsx`）**：
  - 文件仅由用户显式选择或拖入；渲染进程在内存中读取为 data URL，仅通过既有 `api:request` POST 到本机 `/v1/images/edits` 或 `/v1/videos`；不写入应用数据目录、不进入日志、不发往远程。结果展示从本机 `/v1/media/*` 加载，未引入 `<webview>`、`iframe` 或任意 URL 的 `fetch`。
  - 前端限制与后端 `engine.py` 同源且被回归测试锁定：最多 10 张、单张 ≤40 MiB、总计 ≤100 MiB；非 `image/*` 类型或超限文件只提示并跳过。后端既有的参考素材安全校验（MIME/魔数、路径、私网 URL、经代理下载的逐跳地址校验、内联体积预算）继续生效，前端并未绕过。
- **测试证据**：`tests/test_desktop_security.py` 新增断言——`api:stream` 处理器存在且包含 `POST` 限制、三个对话端点正则、同源校验、`redirect:'error'`、主进程注入 Authorization、按 `streamId` 发送；preload 含 `streamApi` 且按 `ev.streamId === streamId` 过滤；`bridge.ts` 的 `apiStream` 只消费匹配的 chunk；`ReferenceImagePicker` 的三个限制常量等于 `engine.MAX_REFERENCE_IMAGES/MAX_REFERENCE_IMAGE_BYTES/MAX_REFERENCE_TOTAL_BYTES`；页面包含 `/v1/chat/completions`、`/v1/images/tasks`、`/v1/images/edits`、`/v1/videos` 四个本机调用。原有 GitHub 令牌零嵌入、Fork 匿名更新、无痕登录等断言保持通过。
- **端到端实测**：`desktop/scripts/smoke-playground.mjs`（真实 Electron + 本地 mock 后端，不涉及真实 Muse 账号）：流式/非流式/流中错误、文生图、图像编辑（缺图零请求、2 张有序参考图）、文生视频、图生视频（缺图零请求、1 张首帧）全部 PASS；`renderer errors: none`；1221/1120 响应式无溢出。mock 后端仅绑定 `127.0.0.1:18610`，测试结束随 Electron 一起关闭。
- **未验证/边界**：本机没有真实 Muse 账号，因此流式桥未在真实上游 SSE 流量下压测，也未验证真实生图/编辑/视频产出；流式通道当前允许的三个对话端点由渲染层只用 `/v1/chat/completions`，其余两个端点保留给未来兼容但与 `/v1/chat/completions` 采用同一套主进程限制。

## 追加审计（第六轮：Flow Canvas 节点画布、生成图回读 IPC 与参考素材入口）

- **变更面**：旧表单式创作台（`PlaygroundPage.tsx`、`ReferenceImagePicker.tsx`、`smoke-playground.mjs`）已删除，由全新的节点画布（`desktop/src/pages/CanvasPage.tsx`、`desktop/src/canvas/*`、`desktop/src/styles/canvas.css`）取代。前端不再有独立的参考图选择器组件；上传入口变为「图片素材」节点与图像编辑/图生视频节点内的本地参考图/首帧上传器。流式对话继续走经审计的 `api:stream`；图像/视频生成与轮询继续走既有 `api:request`（相对路径白名单 `/v1|/admin|/healthz|/readyz`，主进程强制当前本机后端同源并注入 Key）。未新增后端端点、未放宽 CSP、未增加外网出口、未向渲染层开放 Node/文件系统。
- **新增的唯一主进程能力 `media:data-url`（`readMediaDataUrl`）**：用途是把上游「图像生成」节点在本机媒体库里的成品图，转成下游图像编辑/图生视频所需的 `images[0]` data URL。约束（`desktop/electron/main.cjs`）：
  1. 输入只接受字符串路径，必须以 `/v1/media/` 开头；包含 `..`、`?`、`#`、CR、LF 一律拒绝返回 `{ok:false}`；
  2. 只请求主进程持有的 `backendBase`（当前本机后端回环地址），`redirect:'error'` 不跟随跳转，超时 120 秒；不能指定任意主机、协议或管理端点；
  3. 响应 `Content-Type` 必须是 `image/(png|jpeg|webp|gif|avif|bmp)` 之一；读入内存后超过 **42 MB** 拒绝；不落盘、不回传 Key/上游地址/响应头原始值，只返回 `{ok:true,dataUrl,bytes}` 或中文错误文本；
  4. preload 只暴露 `readMediaDataUrl(apiPath)` 一个方法；渲染层 `asReferenceDataUrl` 另外在发 IPC 前只取 `new URL(v).pathname` 并要求以 `/v1/media/` 开头，非本机媒体库地址直接拒绝；演示模式返回夹具地址不调用 IPC。
  该通道只读图片、只限本机媒体库前缀，不能读取 `.env`、账号、日志、任务 JSON、任意本地文件或外网 URL；生成视频仍是终端节点（无输出端口），不提供视频回读通道。
- **本地图片上传边界（`desktop/src/canvas/assets.ts`、`CanvasPage.tsx`）**：只在用户点选或拖入文件时由渲染进程 `FileReader.readAsDataURL` 读入内存；`accept` 限定 `image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif`；文件类型声明非 `image/*` 或体积超过 40 MiB 直接提示并跳过；读取结果必须以 `data:image/` 开头才接受。每个素材/参考输入一次一张，经本机 `api:request` 发往 `127.0.0.1:18610` 的 `/v1/images/edits` 或 `/v1/videos`，不直接上传外网；后端既有对参考素材的 MIME/魔数、路径、私网地址、逐跳重定向与总体积校验仍然生效。`assets.ts` 导出的数量/单张/总量上限常量继续与 `engine.py` 的 `MAX_REFERENCE_IMAGES / MAX_REFERENCE_IMAGE_BYTES / MAX_REFERENCE_TOTAL_BYTES` 保持一致（由测试锁定；当前画布每个生成节点实际只提交单张参考/首帧）。
- **渲染安全**：节点文本、对话回答、错误原因全部由 React 纯文本插值渲染（对话气泡 `pre-wrap`），不使用 `dangerouslySetInnerHTML`；模板名/节点名来自本地枚举。`localStorage` 存档加载时校验 `version:1`、节点类型白名单、有限坐标、连线两端存在/类型合法/每个输入口最多一条；非法存档回退默认模板，运行中状态归一为空闲，不执行存档中的任何脚本或 HTML。
- **可用性护栏**：拓扑执行只调用三种可运行节点的固定四个本机端点；类型不匹配/自连/成环在连线阶段拒绝并提示；缺提示词、缺参考图、缺首帧或上游为空时零请求；运行中锁定模式/参数切换；删除节点级联删除相关连线；模板替换弹确认并说明不可恢复；沙箱渲染层不能直接 `fetch` 非 CSP 来源，画布读取回环媒体必须经上述受限 IPC。
- **测试证据**：`tests/test_desktop_security.py`（exit 0）——断言旧 `PlaygroundPage.tsx` / `ReferenceImagePicker.tsx` 不存在；`CanvasPage.tsx` 含 `/v1/chat/completions`、`/v1/images/tasks`、`/v1/images/edits`、`/v1/videos` 且使用 `apiStream` + `createSseParser`；`media:data-url` 处理器存在且同时包含 `/v1/media/` 前缀、拒绝 `..`、拒绝 `[?#\r\n]`、`redirect:'error'`、`backendBase`、图片 MIME 白名单、42 MB 上限、不含 `https://`；preload 暴露 `readMediaDataUrl`；`canvas/assets.ts` 三个上限常量等于 `engine.py`；既有 GitHub 令牌零嵌入、Fork 匿名更新、无痕登录 `hatch_sess` 唯一必需等断言保持通过。`tests/test_desktop_persistence.py`（exit 0）确认重打包不改动 `%APPDATA%` 下账号与 `.env`。
- **端到端实测**：`desktop/scripts/smoke-canvas.mjs`（真实 Electron 主进程/预加载/渲染层 + 仅监听 `127.0.0.1:18610` 的本地 mock 后端，无真实账号、无外网）：`media:data-url` 回读生成图 471,531 字节 PNG 成功并被下游 `/v1/videos` 作为唯一首帧收到；参考图上传为 28,764 字节 PNG data URL 发往 `/v1/images/edits`；缺图/缺提示等守卫零请求；流式部分输出、错误事件保留部分、非流式回退均正常；刷新持久化、模板与 1440/1221/1120 响应式通过；`renderer errors: none`，`CANVAS E2E PASS`。打包版 `smoke-packaged.mjs` 另验证 `window.museDesktop.readMediaDataUrl('/admin/status')` 在真实 `Muse2API Studio.exe` 中返回 `{ok:false}`（非媒体路径被拦截）。
- **未验证/边界**：未用真实 Muse 账号做真实出图/出视频的端到端压测，参考图与回读数据格式按后端既有契约用本地 mock 验证；`media:data-url` 仅支持图片回读，不提供视频或任意文件读取；42 MB 上限为单张回读硬限制，超过时下游节点显示主进程返回的中文错误而非发请求。

## 追加审计（第七轮：Flow Canvas v2 重写与主进程独占的工作流导出 IPC）

- **变更面**：`desktop/src/pages/CanvasPage.tsx`、`desktop/src/canvas/model.ts`、`CanvasNode.tsx` 重写为自由节点画布 v2（多选/分组/撤销重做/重连/导入导出），并新增画布组件 `CanvasGroup.tsx`；样式 v2 只覆盖 `.canvas-shell` 作用域。流式桥 `api:stream`、媒体回读 `media:data-url`、本地素材上传与 `api:request` 白名单**均未放宽**；未新增后端端点、未改 CSP、未新增外网出口、未向渲染层暴露 Node 或文件系统。
- **新增唯一主进程能力 `workflow:export`（preload：`exportWorkflowFile(payload)`）**：
  1. **输入**：只取 `suggestedName` 与 `content` 两个字符串，preload 对非字符串归一为空串，不转发其他字段；`content` 必须为空白外文本，UTF-8 字节数上限 **180 MB**，超出直接 `{ok:false,error}` 不弹窗；空内容同样直接拒绝（打包 exe 中已实测返回「没有可导出的工作流内容」）。
  2. **路径由主进程拥有**：建议文件名先 `path.basename` 去掉目录，再把 `<>:"/\|?*` 与控制字符替换为 `_`，补 `.json` 扩展名，只能作为 `app.getPath('documents')` 下的默认文件名；**渲染层不提供任何目标路径/目录字段**。真正写盘路径只来自主进程调用的原生 `dialog.showSaveDialog(owner, …)` 结果：用户取消返回 `{ok:false,canceled:true}` 不写盘；结果没有 `.json` 后缀时由主进程补上；`owner = BrowserWindow.fromWebContents(event.sender)`。
  3. **写入**：`fs.promises.writeFile(filePath, content, 'utf8')` 是唯一写盘动作；失败返回中文错误文本，不泄露堆栈；成功只返回 `{ok:true,path}`。等价于用户通过原生「另存为」保存文本文件；被攻陷的渲染层最多诱使用户选一个保存位置写入一段它控制的文本，不能静默写任意目录、覆盖用户未同意的文件或执行该文件。
  4. **审计断言**（`tests/test_desktop_security.py`）：检查处理器存在、content 类型与空值守卫、180MB 上限、`path.basename`/控制字符净化、只拼 `documents`、`dialog.showSaveDialog(owner`、只使用对话框结果的 `filePath` 写盘、源码中不存在 `payload.filePath`/`payload.path`/`payload.dir`；preload 只转发两个字符串；`bridge.ts` 导出可选函数类型。测试为静态源码断言，不替代真实 IPC 运行验证。
- **导入边界**：导入由渲染层隐藏 `<input type=file accept=".json,application/json">` 在用户点选后经浏览器 `File` 读取，不新增任意文件读取 IPC。外部 JSON 永不信任：`format` 不符、`version` 非 1/2、结构不对、非 JSON 一律拒绝且不改画布；节点/边/分组数量分别截断在 2000/5000/500；类型白名单、id 去重、坐标必须有限数、标题截断 40/80 字、颜色仅 `#rrggbb`、图像 data URL 必须 `data:image/` 前缀、连线两端存在且方向/类型/端口声明匹配、每输入最多一条、禁自连；分组尺寸范围 180×110 至 20000×20000。归一化用新对象并按类型清洗显式字段（节点 `{...defaults, ...rawNode}` 后只校验/重写已声明字段）；未声明的额外字段不会被 UI 渲染或执行，但可能随通用对象展开保留在内存与再次导出的 JSON 中，不构成脚本执行面。所有外部字符串均由 React 纯文本插值渲染。导入上限与导出一致 180MB，前端校验文件大小避免读入超大文本。
- **数据流与文件导出内容**：导出为开发者可读 JSON（`muse2api.flowcanvas` v2），只包含图定义、用户提示词/参数/自定义标题颜色/分组、以及「图片素材」节点中用户主动上传的资产 data URL；不包含 API Key、Cookie、账号列表、后端地址、日志或环境变量；运行态/生成结果/对话记录/临时 `draftImage` 被剥离。导出路径与提示中的工作流名称由用户文档名净化而来，不含本机敏感路径。
- **测试隔离改进**：`desktop/scripts/smoke-packaged.mjs` 本轮起使用临时 `MUSE_DESKTOP_USER_DATA` 目录（此前会在真实用户配置里写主题/页面/清空画布存档）；`smoke-canvas.mjs` 已使用临时目录并清理导出临时文件；均不使用真实登录态、不调用真实计费上游（画布测试仅本机 127.0.0.1:18610 mock）。
- **测试证据（本轮真实执行）**：`PYTHONUTF8=1 venv/Scripts/python.exe tests/test_desktop_security.py` → exit 0，输出含 `main-process-only workflow export enforced`；桌面持久化、用户代理、账号代理路由、代理状态回执、代理 URL 导入、版本上报、发布集成共 8 个 Python 回归全部 exit 0。`npm run smoke:canvas` → exit 0，17 条 PASS、`renderer errors:none`；其中原生导出断言对话框建议名以 `.muse2api-flow.json` 结尾、成功 Toast、导出 JSON 2347 字节、格式/v2/节点 4/边 3/组 1 正确、运行态与 `draftImage` 已剥离、非法 `format` 文件提示「格式不受支持」且画布不变、导入恢复与撤销重做/重载通过。重新打包后的真实 `Muse2API Studio.exe` 冒烟 exit 0：`workflow:export` 空内容由 preload→main 往返返回 `{ok:false,error:'没有可导出的工作流内容'}`，未弹任何对话框；`media:data-url('/admin/status')` 仍被拒绝；退出后 18610 释放。
- **未验证/边界**：未对真实用户在系统「另存为」对话框里取消、选择只读目录、磁盘写满、超长文件名（MAX_PATH）逐项故障注入；代码有捕获并返回中文错误或静默取消。未做真实恶意渲染层的红队演练；`workflow:export` 的信任边界与既有 `media:save` 相同——原生对话框是用户同意点。`package.json` 打包后由 electron-builder 规范化裁剪、`app.asar` 未启用额外加密或签名（`signExecutable:false` 沿用既有配置），本地可执行文件完整性由 SHA-256 实测核对而非代码签名保证。

## 追加审计（第八轮：v2.1 图生图尺寸后处理、纯净输出开关与输出预览节点）

- **变更面**：后端 `app.py` 扩展图像请求处理（尺寸策略解析、ffmpeg 后处理、`clean_output`、尺寸回执与日志）；前端 `model.ts / CanvasNode.tsx / CanvasPage.tsx / canvas.css` 新增终端 `preview` 节点与 `video` 端口类型、可见纯净开关、实际输出尺寸显示与当前模式幂等。没有新增网络出口、鉴权变更、文件读取 IPC 或第三方 Python 依赖；`workflow:export`、`api:stream`、`media:data-url` 信任边界不变。
- **尺寸输入校验**：`size/aspect_ratio` 仅按固定白名单词映射到内置像素常量，显式 `WxH` 用正则限定 2–5 位十进制且只接受 16–8192；`auto/keep/...` 的尺寸来自服务端对第一张图像参考 data URL 的 base64 解码与文件头解析，不读取客户端提供的宽高字段。不可读（非 PNG/JPEG/WebP/GIF/BMP 或伪造头）或越界在创建任务前返回 HTTP 400 明确原因，不生成不扣账号；该分支已在真实打包后端实测为 400。其他无效请求仍走既有 MIME/文件头/大小/数量校验。
- **ffmpeg 调用边界**：`subprocess.run` 使用固定参数列表（`shell=False`），可执行文件只从 `PATH`、主进程注入的 `MUSE2API_EXTRA_PATH` 或仓库/包内 `runtime/ffmpeg/bin` 解析；输入是本次引擎刚写入 `CFG.media_dir` 的结果路径，输出同目录系统生成 `.size-*.png`；`width/height` 是受限整数，滤镜字符串不拼接任何用户输入。无网络拉取、无任意路径读取。超时 180s；产出后再次解析文件头校验精确尺寸，成功才 `os.replace`；异常保留原图并回传 warning，不会丢弃已生成结果或误报已生效。
- **提示词/开关完整性**：`ImageRequest.clean_output` 默认 `True` 保留旧行为；JSON 与 multipart 用显式布尔解析，`"false"/"0"/"off"/"no"` 为假，不把字符串真值误判。关闭时仅跳过自动追加的「纯净画面要求」，原始用户 prompt、`直出要求`、尺寸强约束仍保留；开启时和旧版一致。模型下拉去重只是 UI 收敛到真实路由，后端别名与 API Key 逻辑未变。日志新增的行只记任务 id、请求/目标尺寸、参考图宽高、开关状态、提示词字数与输出尺寸/策略，不打印提示词正文、图片 data URL 或账号 Cookie。
- **新增节点/端口安全**：`preview` 是纯展示终端，无运行按钮、不在 `RUNNABLE_TYPES`，不会发请求或写文件；只把已绑定上游输出用 `mediaUrl` 按纯文本属性绑定到 `<img>/<video>`，React 自动转义文本预览。`video` 边类型与 text/image 一样经过 `normalizeGraphData` 的类型/端口声明匹配、无自连、每输入最多一条和数量上限；导入不执行任何脚本。旧 v1/v2 无 preview/cleanOutput 的存档自动补默认值。E2E 全程 `renderer errors:none`。
- **测试证据**：`tests/test_image_edit_size.py` exit 0（真实头解析、提示词两份、ffmpeg 对 auto/五固定比例/WxH/已匹配不动文件、异步任务回执与参考图同时到达）；`tests/test_async_images.py` 增加默认 clean 保留与 `clean_output=false` 去除隐藏条款断言，exit 0；既有图像/参考安全测试通过。打包 `resources/backend/app.py` 195,170 B SHA-256 前16 `101d5a6ebcfa31c5` 与仓库一致；打包版 `smoke-packaged.mjs` exit 0。
- **未覆盖边界**：未对恶意超大尺寸/畸形压缩文件做专门模糊测试或压力测试；解析器失败即回落原图 warning 或 400。后处理耗时未计入生成超时；典型 1MP 图 <1s，极端 8192 尺寸未压测。未再次使用真实计费账号测试上游行为，详见 FLOW_CANVAS.md §5.4/§10。

