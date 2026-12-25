# 应用内无痕登录 · 自动导入账号

> 在 Muse2API Studio 的账号池点击 **「登录并导入」**，应用内会打开一个一次性无痕浏览器区域；你在里面登录 muse.ai 后，桌面端自动捕捉 Muse 登录 Cookie（包括网页 JS 读不到的 HttpOnly Cookie）和真实到期时间，并自动写入本机账号池。

## 使用步骤

1. 打开桌面端 → 左侧「账号池」→ 点击右上角 **「登录并导入」**（空账号池时也可点「登录并导入第一个账号」）。
2. 页面会切换到「无痕登录 · 自动导入」：顶部是账号标签（可选，留空自动命名）、重试/取消按钮；下方内嵌浏览器区域会加载 `https://muse.ai/`。
3. 在这个内嵌区域里按你平时的方式登录 Muse，直到能看到聊天主界面。
4. 桌面端每 1 秒检查一次无痕会话的 Cookie；一旦捕获到非空且未过期的核心 `hatch_sess`，自动将完整 Cookie 与 `expires` 映射通过 `POST /admin/accounts` 发给本机后端导入，随后关闭内嵌登录视图并清理无痕会话。
5. 主界面提示“已自动导入账号…”，账号池自动刷新。新账号初始状态为「未检测」；到账号池点击「测试」可验证会话，点击额度可读取周用量。

保留的兜底入口：账号池右上角 **「手动粘贴」** 仍可粘贴扩展导出的 JSON 或 Cookie 请求头，方便从旧浏览器/扩展迁移。

## 什么算“有效 Cookie”（对齐原型项目 `tools/get_muse_cookie.py` / `extension/popup.js` / `store.py`）

原型项目的所有导入器（服务端 `engine.py`/`store.py`、`tools/get_muse_cookie.py`、扩展 `extension/popup.js`、油猴脚本）都只有一个必需项：

```text
ESSENTIAL = ("hatch_sess",)
```

- **必需**：`hatch_sess` 存在且值非空、未过期 → 说明登录会话已建立，可以自动导入。它通常是 HttpOnly 的，`document.cookie` 读不到，必须从浏览器底层读取；桌面端在 Electron 主进程里用 `session.cookies.get({ url: 'https://muse.ai/api/session' })` 读取，包含 HttpOnly 与 `__Host-` Cookie。
- **可选**：`hatch_vml`（工作区约 48 小时租约）、`hatch_gw`（可重新签发的路由缓存）、`hatch_native_auth_device`、`__Host-hatch_one_tap` 等。缺失 `hatch_vml` / `hatch_gw` **不能**判定未登录，也不会阻止导入。
- **一起保存**：无痕会话里所有适用于 `https://muse.ai/api/session` 的 Cookie 都会捕获；后端 `store.clean_auth_cookies` 会剔除一次性握手 Cookie（如 `hatch_native_auth_csrf`、`hatch_native_auth_temp`、`oauth_csrf_token` 等），保留长期凭据（含 One-Tap）。
- **不会发生什么**：只看到 `hatch_gw` / `hatch_vml` 而没有 `hatch_sess` 时，界面会停留“等待登录”并显示已读取的准备中 Cookie 数量，**不会创建账号**。

参考 README 原说明：
- “只有 `hatch_sess` 是导入必要项；`hatch_vml` 和 `hatch_gw` 缺失不能据此判定未登录。”
- 扩展文档：“没读到 Cookie / 缺核心项 hatch_sess”均表示登录没完成；“导入成功只表示保存成功，不代表会话已验证。”

## 有效期怎么计算

桌面端对每条捕获到的 Cookie 取 Electron 返回的 `expirationDate`（Unix 秒，`Math.floor`），只把 `>0` 的写入 `expires`；session Cookie 不写入。随后由后端 `store.account_expiry` 统一计算：

1. `hatch_vml` 的真实 `expires` 最准，账号实际有效期 `expires_at` 优先取它（约导入后 48 小时）。
2. 若没有 `hatch_vml` 的到期时间，则按导入时刻 + 约 2 天（`VML_TTL = 2*86400`）估算，此时 `expires_estimated=true`。
3. 再用 `hatch_sess` 的真实到期时间封顶：`expires_at = min(hatch_vml 或估算, hatch_sess)`，避免登录会话临期时仍虚报剩 48 小时。
4. 其它字段：`sess_expires_at` = `hatch_sess` 到期（通常约 30 天）；`onetap_expires_at` = `__Host-hatch_one_tap` 到期（通常约 90 天）；`vml_expires_at` = `hatch_vml` 到期；`one_tap_ready` 表示免密续签凭据可用。
5. “剩余有效期”只是 Cookie 时间/估算值，不是服务端会话有效的证明；上游返回 401 仍需重新登录导入。
6. **界面怎么读这两个数（2026-12-25 双时钟展示修复）**：`expires_at = min(hatch_vml, hatch_sess)` 仍是后端的**操作有效期**（调度/统计以最早到期为准，值只来自真实 Cookie，检测成功不虚推）。桌面账号池「会话有效期」主徽标则改为读取 `sess_expires_at`（真正的约30天登录会话），剩余整天向上取整：例如 2026-12-25 09:39 实测两账号 `hatch_sess` 剩 29.47 / 29.56 天、`hatch_vml` 剩 1.99 / 1.56 天，主徽标显示「剩 30 天」，副行显示「登录会话至 01-23 21:02 · 免密✓自动续」「工作区租约 剩 1.99 天 · 自动续租」。倒计时会自然递减；`hatch_sess` 不足15天时现有 One-Tap 会自动续成新的30天与90天令牌。`hatch_vml` 由上游固定约48h，不能也不应改成30天；它由 `/api/session` 在使用/保活时续租，到期后下次使用会自动续。旧版 Web 管理页 `admin.html` 同样采用双行展示。

## 无痕 / 隔离实现

- 使用 Electron `WebContentsView` **内嵌在当前主窗口的内容区**，不是外部浏览器窗口；它只覆盖登录槽位，周围保留统一的自定义标题栏、底部任务栏与登录工具栏。
- 每次点击「登录并导入」创建新的 **随机非持久化分区**：`partition: 'muse-login-' + crypto.randomUUID()`（没有 `persist:` 前缀），Cookie/存储只存在内存，不写入磁盘，也不影响你日常浏览器或后端 Chromium 的账号资料。
- 登录视图 `contextIsolation:true`、`nodeIntegration:false`、`sandbox:true`、`webSecurity:true`、`devTools:false`；权限请求与权限检查全部拒绝；只允许 http/https 导航；OAuth 弹窗如出现，会在同一无痕分区中打开并在取消/完成/退出时一并销毁。
- 导入成功、点击「取消登录」、关闭应用或等待超时后重试/取消：都会移除视图、关闭 webContents、`clearStorageData()` + `clearCache()`，内存分区随之释放。取消不会创建任何账号。
- 为兼容登录页，内嵌视图使用与 Electron 内置 Chromium 版本一致的标准 Chrome UA；不修改系统浏览器，不读取日常浏览器的 Cookie 数据库。
- 写入后端时只在主进程内调用本机 `http://127.0.0.1:18610/admin/accounts` 并附带本地 `m2a_` API Key；Cookie 不进入渲染层 DOM、不写日志、不发往任何第三方。
- 账号标签：登录页顶部「账号标签（可选）」实时通过 IPC 传给主进程；留空则自动命名为 `Muse 账号 · MM-DD HH:mm`。

## 自动化验证（本地模拟登录页，不访问真实 muse.ai）

脚本：`desktop/scripts/smoke-login-import.mjs`（`npm run smoke:login`）。它启动一个本地 HTTP 模拟登录页，在 Electron 无痕视图里“登录”并下发 HttpOnly Cookie；验证结果：

同一脚本加 `--packaged` 已对 `desktop/release/win-unpacked/Muse2API Studio.exe` 复跑通过（`LOGIN IMPORT E2E PASS`），确认打包产物包含本功能。

- 登录完成前账号池保持为空（不会提前导入）；内嵌 `WebContentsView` 确实加载了模拟登录 URL。
- 模拟登录后自动捕获 `hatch_sess`、`hatch_vml`、`hatch_gw`、`hatch_native_auth_device`、`__Host-hatch_one_tap`、`hatch_native_auth_temp`，共 6 条。
- 后端入库后：`cookie_count=5`（一次性 `hatch_native_auth_temp` 被清理）、`essential_ok=true`、`one_tap_ready=true`、`expires_estimated=false`、`sess_days=30.00`、`vml_hours=48.00`、`expires_at` 与真实 `hatch_vml` 到期一致。
- 导入后内嵌登录 webContents 数为 0（已关闭清理），测试账号被删除，账号池恢复为空。
- 第二次打开后立即点「取消登录」：状态变为 `closed`，无新账号，内嵌视图清零。
- 仅下发 `hatch_gw` + `hatch_vml`（无 `hatch_sess`）：状态保持 `waiting`、cookieCount=2、不创建账号，界面提示继续等待核心 `hatch_sess`。
- 全程主渲染层无 console/page error。

## 未在真实账号上验证的部分

本机没有真实 Muse 账号，因此没有实际在 `muse.ai` 完成一次真人登录。协议与捕获逻辑完全沿用原型项目已验证的规则（`hatch_sess` 必需、HttpOnly 通过 Electron 主进程会话读取、真实到期时间传入后端），并用本地模拟登录页完成了端到端验证。若 Muse 登录页以后增加 Passkey/强制第三方人机验证或风控，可能需要你手动在该内嵌页面完成对应步骤；内嵌页面本身是真实 Chromium 视图，不是离线假页面。
