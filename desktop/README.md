# Muse2API Studio（Electron 桌面端）

本地优先的 AI 创作工作台桌面外壳：Electron 45 + React 19 + TypeScript + Vite 8 + Microsoft Fluent UI v9 + Lucide 图标 + TanStack Query。
只跟随你的 Fork：`PLFENG/muse2api`。

## 一键启动（推荐，无需手动配环境）

在仓库根目录双击 `start-studio.bat`，或 PowerShell：

```powershell
Start-Process 'E:\muse2api-an\start-studio.bat'
```

它会用项目已有的 Node 24（`D:\DevEnv\runtime\node-v24.24.0-win-x64`）构建渲染层，然后启动 `desktop\node_modules\electron\dist\electron.exe`。Electron 主进程自动启动并托管项目 `venv` 里的 Python 后端（`127.0.0.1:18610`），就绪后显示界面；无需先运行旧的 `muse2api.bat start`。

也可以直接运行已打包好的免安装桌面程序：

```text
E:\muse2api-an\desktop\release\win-unpacked\Muse2API Studio.exe
```

该目录约 950 MB，包含 Electron、渲染层、Fork 后端源码、便携 `venv`、便携 Chrome 与 FFmpeg（`runtime\`），已在本机做过真实启动冒烟。`release/` 与 `node_modules/` 被忽略，不进入 Git。

## 功能页面

| 导航 | 能力 |
|---|---|
| 工作台总览 | 账号健康度、活跃任务、媒体资产、服务状态；任务动态、周用量进度、最新媒体 |
| 账号池 | **登录并导入（内嵌无痕浏览器自动捕获 Cookie 与真实有效期）**；**双时钟有效期展示**：主徽标显示约 30 天的 `hatch_sess` 登录会话（剩余不足整天向上取整，29.5 天显示「剩 30 天」；持 One-Tap 在 <15 天时自动续回 30 天），副行写明登录会话到期时刻与免密自动续，约 48h 的 `hatch_vml` 工作区租约单独显示「自动续租」而不是冒充会话寿命；**真实额度卡（2026-12-25）**：读取上游设置面板解析出的计划名（如「免费版」）、周额度已用%/剩余%/重置日、额外额度余额/已用%/是否永不过期，显示「实时读取于…」；不再用「当前计划」兜底冒充已解析计划；本地最近24小时视频计数明确标为「本地24h视频」，不冒充上游视频余额；搜索 / 状态筛选 / 排序；手动粘贴兜底；启停开关；测试会话；查询额度；保活；解除视频冷却；删除 |
| 任务中心 | 全部 / 已完成 / 生成中 / 排队 / 失败统计；按类型、状态、关键词筛选；任务详情与结果预览；删除 / 清空已结束记录 |
| 媒体库 | 全部 / 图片 / 视频 Tabs；响应式卡片；大图/视频按需预览；另存为；永久删除 |
| 创作画布 | **Flow Canvas v3.0 自由节点画布（v3.0：图像节点文生图/编辑支持多图参考@ImageN；图片批量已成片实时出现；视频阶段进度条/状态/计时真实同步；结果/输出预览保持原始比例不裁切并可直接下载原片；v2.6：图片替换移除+@引用提交转换；v2.5：全能参考；v2.4：视频生视频）**（缩放清晰不发虚；图片可按像素选2K/3K/4K/自定义；文生图/图生图支持批量1–8张；批量参考图保真；图片素材与视频素材一样有可见的替换/移除；视频生成四种方式：文生/首帧图生/视频生视频编辑或续拍/全能参考；提示词输入 @ 自动列出已上传图片和视频，按文件名选中，提交时才转换成 @Image1、@Video1…，全能参考自动纳入被引用的上传素材）**（从 0 重写）：七种节点（文本提示、图片素材、视频素材、对话模型、图像生成、视频生成六种功能节点 + 终端「输出预览」）可创建/改名/改色/拖拽/缩放/复制/删除；端口自由连线、断开、改接；无限平移、15%–400% 平滑缩放、框选多选、100 步撤销重做、分组、450ms 自动保存、`.muse2api-flow.json` 导入导出；流式/非流式对话、文生图、图像编辑（真实像素输出：2K/3K默认/4K/自定义WxH；编辑可选跟随原图比例放大或原图像素不放大；可见纯净输出开关）、**「批量张数」下拉（1/2/3/4/6/8，默认单张）逐张出图并显示进度/缩略图条，点选哪张即作为下游输出并随存档恢复**、文生视频、图生视频；视频节点可接「输出预览」自动显示成片；**v2.4：视频节点新增「视频生视频」，可本地上传或接上游视频输出，参考视频存 IndexedDB 可重载恢复；批量海报自动识别文案意图，商品标签不再被纯净去字误抹；v2.4.1：输入组新增「视频素材」节点，本地视频经紫色视频输出接入参考视频输入或输出预览；v2.4.2 曾误移除续拍入口，v2.4.3 已恢复并完整保留「编辑原片」与「结尾续拍」，界面标明两种时长含义；v2.4.4 修复视频生视频漏发参考图，支持参考图+参考视频混合送入** |
| 接入与 API | Base URL、API Key 显示/复制/轮换；cURL/Python/Node 示例；端点列表；扩展与 Cookie 助手下载 |
| 设置与更新 | **全局网络代理（用户代理）**、主题、桌面集成说明、Fork 更新通道与受限快进升级、排队时限、本地后端状态/日志/重启、安全与隐私清单 |

## 窗口、任务栏与托盘

- **自定义标题栏**：无边框窗口（`frame:false`）；48px 高；左侧品牌 SVG path + 当前页；中间可拖拽 Fork 通道；右侧后端状态、收起侧栏、刷新、主题、最小化/最大化(还原)/关闭。双击拖拽区切换最大化；关闭按钮默认隐藏到托盘并首次气泡提示。
- **Windows 任务栏**：`setAppUserModelId`、应用图标 `electron/assets/icon.ico`；缩略图工具栏三按钮（仪表盘/刷新/隐藏到托盘）；`setProgressBar` 与 `setOverlayIcon` 随生成中任务更新；空闲清除。
- **系统托盘**：`tray.ico` / `tray-32.png` 与标题栏品牌标识同源；单击切换显示/隐藏、双击显示；右键菜单含状态、仪表盘/任务中心/账号池、刷新、重启本地后端、设置、退出。退出时仅清理主进程自己启动的后端（`taskkill /PID <id> /T /F`），不杀外部实例。
- 图标由 `scripts/gen-icons.mjs` 从 SVG path 生成：品牌/托盘/应用图标为同一套手写 SVG path；任务栏与菜单功能图标来自 `lucide-static` 的 SVG 重新着色。**没有手绘位图。**

## 内嵌无痕浏览器 · 自动导入账号

点击账号池的 **「登录并导入」**：

1. 主进程创建一个随机非持久化分区（`partition: 'muse-login-' + crypto.randomUUID()`，不带 `persist:`）的 `WebContentsView`，嵌入主窗口内容区的登录槽位；每次都是全新内存无痕会话，不读写日常浏览器资料。
2. 内嵌区域加载 `https://muse.ai/`，你在应用内完成登录。权限请求全部拒绝，`contextIsolation + sandbox + webSecurity`，只允许 http/https 导航；OAuth 弹窗在同一无痕分区中打开并随取消/完成/退出一起销毁。
3. 主进程每秒用 `session.cookies.get({ url: 'https://muse.ai/api/session' })` 读取无痕会话的 HttpOnly Cookie；**只有非空、未过期的 `hatch_sess` 才触发自动导入**（与 `tools/get_muse_cookie.py`、`extension/popup.js`、`store.py` 的 `ESSENTIAL = ('hatch_sess',)` 完全一致）。`hatch_vml` / `hatch_gw` 缺失不阻止导入，其它同域 Cookie（One-Tap、设备凭据等）存在就一起保存。
4. 捕获到 `hatch_sess` 后，把全部 Cookie 与真实 `expirationDate`（秒级 Unix 时间戳，仅 `>0`）组成 `{ label, cookies, expires }`，由主进程直接 POST 本机 `/admin/accounts` 自动入库，随后移除视图并 `clearStorageData()` + `clearCache()`。
5. 后端按原型规则计算有效期：`hatch_vml` 真实到期优先（约 48 小时）；缺失时按导入时刻 + 约 2 天估算并标记 `expires_estimated`；再用 `hatch_sess` 真实到期（约 30 天）封顶。`__Host-hatch_one_tap` 通常约 90 天，用于免密续签。一次性握手 Cookie（如 `hatch_native_auth_temp`、`oauth_csrf_token`）由后端清理。

界面顶部提供可选账号标签（留空自动命名为 `Muse 账号 · MM-DD HH:mm`）、重试导入与取消登录；状态条显示读取到的 Cookie 数量及 `hatch_sess / hatch_vml / One-Tap` 捕获情况。导入成功只表示登录态已保存，不等同于会话已验证；账号初始为「未检测」，到账号池点击「测试」即可验证。旧的「手动粘贴」保留为备用入口。

详细规则、有效期换算与验证证据见 [`../docs/embedded-login-import.md`](../docs/embedded-login-import.md)。

## 全局网络代理（用户代理设置）

「设置与更新」顶部 **全局网络代理（用户代理）** 让当前项目的全部外网流量统一从你的本地代理出口，例如 Clash Verge / Mihomo 的 `127.0.0.1:7897`：

- **输入**：代理地址支持 `127.0.0.1:7897`（自动补全为 `http://127.0.0.1:7897`）、`http://host:port`、`socks5://host:port`、`socks5h://host:port`；可选用户名/密码（支持 URL 内嵌编码凭据，如 `socks5://user:pass@host:1080`）。密码只写入本机 `.env`，读取/保存响应仅返回 `has_password`，不在界面/日志回显。
- **保存并生效**：`PUT /admin/proxy` 写入 `.env` 的 `MUSE2API_USER_PROXY` 并立即更新 `CFG.user_proxy`；主进程刷新设置并把新代理应用到活跃的内嵌登录会话。**关闭代理（直连）** 写入空值并恢复直连。当前项目 `.env` 已设为 `MUSE2API_USER_PROXY=http://127.0.0.1:7897`。
- **统一出口范围**：
  - Muse HTTP：`renew_session_http` / `renew_one_tap_http`（含会话续签、One-Tap 免密、VM 唤醒、保活、额度查询）；
  - Chromium：生成/对话/检测/预热页面的每个隔离 BrowserContext（通过 `HTTPProxyRelay` 支持 HTTP/SOCKS5 及认证）；
  - 远程参考素材下载（经全局代理 `requests`，保留逐跳公网地址/重定向校验）；
  - 桌面端内嵌无痕登录视图（`session.setProxy`，代理认证由主进程 `app.on('login')` 提供；OAuth 弹窗同分区继承）；
  - Fork 更新检查：未单独设置 `GITHUB_UPDATE_PROXY` 时继承全局代理（`git ls-remote/fetch` 的 `http.proxy/https.proxy` 与版本文件 `requests` 均走代理）。
- **优先级**：账号池里为单个账号配置的代理优先于全局代理；其余账号/全局请求走全局代理。本机回环（桌面端↔`127.0.0.1:18610` 后端↔CDP `19210`）不走代理。代理不可用时返回错误，不静默回退直连（避免真实出口泄漏）。
- **运行时行为**：新 HTTP 请求立即使用新代理；已有页面上下文在下次 `ensure_page` 比较代理快照时自动重建；进行中的请求不会被强杀。
- **验证**：`npm run smoke:proxy`（`scripts/smoke-user-proxy.mjs`）启动本地转发代理和假域名登录页 `http://muse.test:<port>`：该域名无代理无法解析；实测后端 `/admin/proxy` 从 `.env` 读取一致、更新检查的 `git ls-remote` 与 `raw.githubusercontent.com` 请求到达代理、内嵌登录视图 `GET /login` + `POST /api/login` 经代理完成、自动捕获 Cookie 并入库、设置页读取并保存成功；测试后恢复 `.env` 并删除测试账号。后端解析/保存/引擎/更新/参考素材路由另有 `tests/test_user_proxy.py` 覆盖。

## 创作画布（Flow Canvas v3.0）· 类 ComfyUI 的自由节点工作区

「创作与接入 → 创作画布」是一张从 0 重写的无限自由节点画布。完整设计规范、对照 ComfyUI 的根因分析、快捷键表、文件格式、验收证据与截图索引见 [`../docs/design/FLOW_CANVAS.md`](../docs/design/FLOW_CANVAS.md)。

> **v3.1.0 上传就绪门禁 + 发送后实带校验（2026-12-28）**：用户反馈上传3张实际只收到2张。真实 Muse 探针显示「移除附件」按钮先出现、图片预览后解码：第3张按钮数已到3时已加载预览仍只有2张，约0.13–0.33秒后才到3。现引擎需同时满足 `mounted>=N` 且已加载图片/视频预览数达标，再等0.6秒提交窗口；发送后最多等12秒核对最新用户气泡实际带出的媒体附件数，只有 `sent_verified=true` 才记 `sent`，少图立即红色 `incomplete` 并停止。探针面板新增「预览已就绪 N」「发送后消息实带 N」，逐张行显示「上传后实测 N/N · 预览 K」。
>
> **v3.0.4 参考图外观优先 + 附件实名（2026-12-28）**：真实任务 3/3 已挂载发送但人物不像参考图，根因是 brief 写「原创黑短发男性/棕色水獭」与附件 `灭霸.png/小浣熊.png` 冲突，而画布提交时把可读 `@文件名` 转成匿名 `@ImageN`。现在视频请求附带 `reference_labels`：后端附件对照显示 `@Image1（用户原文引用名：灭霸.png）`，并在用户 brief 前加【参考图外观最高优先级】（冲突的文字外貌/「原创角色」不覆盖参考图，只安排动作/镜头/氛围）；上传探针 `inputs[].name` 在视频节点与任务中心逐条显示实际附件名；全能参考提示注明外观规则。离线 `tests/test_video_reference_authority.py`、E2E v19、打包完整性见 `../docs/design/MULTI_IMAGE_PROGRESS_V3.md` v3.0.4。
>
> **v3.0.3 上传探针（2026-12-28）**：视频节点（结果/进度下方）与任务中心详情显示 `attachment_probe`：请求到后端几张、期望引擎上传几张、Muse 输入框上传后实测挂载几张；逐张列出 MIME/字节/哈希前16位与“上传后实测 N/期望 N”，最终仅当状态 `sent` 才显示“上游输入框确认挂载 N/N 个，提示词已发送”。异常标红并显示原因，不会将部分挂载误报为完整。
>
> **v3.0.2 修复（2026-12-27）**：图生视频标签收到多图素材节点的橙色整组输出时，不再只取第一张作首帧，而是自动以全能参考 `video_mode:"reference"` 把全部 N 张原字节一起提交；单张仍按首帧图生视频，视频生视频/全能参考同样消费整组；文生视频保持严格纯文字。真实 Muse 输入框只上传探针确认引擎可按序挂载3张，E2E v17 断言 `/v1/videos` 实收 `images[3]`。
>
> **v3.0.1 热修（2026-12-27）**：在图片素材节点替换/重新上传同名图片会产生新的资产 id，提示词里的旧 @ 元数据曾因此报“没有参与本次生成”。现提交前按可读文件名自动重绑当前上传素材；彻底失效的旧引用去 @ 降级为普通文字，不再阻止任务，当前全部参考图片仍随请求提交。回归见 `../docs/design/MULTI_IMAGE_PROGRESS_V3.md` v3.0.1 节。
>
> **v3.0 当前增补（2026-12-27）· 多图参考、实时阶段进度、无损预览与原始下载**：① **多图参考（入口=图片素材节点）**：按用户反馈，多图上传/管理放在「图片素材」节点：文件输入 `multiple`、一次多选/再次上传追加（最多10张），自适应网格 contain 完整缩略、显示已载入张数/首文件名与总大小，替换重选整组、移除清空。一条橙色输出携带有序整组 `assets[]`；图像生成/编辑与视频全能参考从端口读取整组（生成节点只显示紧凑「已接入…N张参考图」说明，不放上传托盘/重复预览）。≥2张后端图提示使用【多图参考要求】+附件对照；图像编辑仍强制至少一张。图像提示词支持 @ 可读引用提交前映射 `@ImageN`。② **进度与实时呈现**：画布图像/视频任务创建后立即查询并按 250ms 起自适应放宽；仅进度/阶段/状态变化才更新节点，减少无谓重渲染与自动保存。图像批量任务后端每张完成就写 `task.images`，节点立刻显示已成片/缩略图并同时保留 running 进度条，不等最后一张。后端为任务增加 `stage/stage_label/progress/elapsed_live/progress_at` 等观测阶段（入队→准备→已发→模型受理→生成→结果出现→读取原始→已落盘→后处理→完成）；画布视频/图片 `RunProgress` 显示阶段条、百分比、阶段文案与实时秒数，任务中心每0.9s查询同样显示进度与阶段。阶段里程碑来自真实生成回调，不冒充上游数值 ETA。修复画布端口测量 `useLayoutEffect` 缺依赖导致每400ms全量同步布局的问题。③ **预览与下载**：结果媒体由 `.c-result-media` 居中承载，子 img/video `width:auto;height:auto;max-width:100%;max-height:min(340px,52vh);object-fit:contain`，彻底替代视频旧的 cover+固定上限裁切；输出预览 `.c-preview-media` 上限更高（最高60vh）保留竖图/横屏完整比例且不越界；输入、参考图、批量缩略图均 contain；任务详情媒体同样 contain 且去掉内联360裁切。结果卡新增「下载原图 / 下载原视频」、输出预览图片/视频各有下载按钮、任务中心行/详情也可下载；统一经 `desktop.saveMedia`→主进程 `media:save` 取 `/v1/media` 原始字节原生另存，不重编码/不截屏/不用缩略图；演示模式提示不可用。④ **实测**：E2E v15 与 [`../docs/design/MULTI_IMAGE_PROGRESS_V3.md`](../docs/design/MULTI_IMAGE_PROGRESS_V3.md)；多图生成/编辑请求、实时阶段与中途出图、视频阶段进度、contain 比例/边界和下载原始 PNG/MP4 字节全部断言。
>
> **v2.6.0 历史增补（功能仍保留）（2026-12-25）· 图片素材补齐替换/移除 + 提示词 @ 选上传素材、提交时转成 @ImageN/@VideoN**：① **图片按钮修复**：旧布局把 `asset-replace` / `asset-remove` 放在固定高度 132px 且 `overflow:hidden` 的 `.c-asset-preview` 内，排在满高图片之后被裁掉；现移到预览外下方，与视频素材一致，显示图标+「替换」「移除」。真实点击替换能弹出文件选择器换图，移除清空预览回到上传区，再次上传正常。② **@ 选择器**：文本提示节点直连视频生成（或视频节点本地草稿）时，输入 `@` 立即弹出浮层（Portal 固定定位，不被节点裁剪），列出本画布已上传的图片（橙标/缩略图）在前、视频（紫标/缩略图）在后，带文件名/大小；继续输入按文件名或类型筛选，`↑↓` 高亮、`Enter`/`Tab` 或点击确认、`Esc`/空格/失焦关闭，兼容中文输入法。选中插入可读的 `@文件名`（同名不同素材加 `#2`），例如 `@playground-ref.png`、`@reel-1.mp4`，编辑区不会提前变成数字。元数据 `PromptMention{label,assetId,kind,name}` 分别保存在文本节点的 `mentions` 或视频节点本地 `draftMentions`，随自动保存/重载恢复并逐项校验；同名复用、删除标签后失效项不参与；托盘原有 `@ImageN/@VideoN` 按钮仍直接写规范 token，可混用。③ **提交时转换**：`runVideo` 先确定本次真实附件并记录稳定 id，在请求前才把仍出现在提示词中的可读标签替换成 `@Image1`、`@Image2`…（图片）与 `@Video1`、`@Video2`…（视频）——**数字就是字面 n，无花括号**，每类按实际附件顺序独立从 1 开始，最终 `prompt` 不含文件名/花括号。全能参考下，如果 @ 的素材只是上传在画布但还没接线/没进托盘，会按提示词首次引用顺序自动追加到 `images[]`/`videos[]`（逐字节原样、同 id 去重、计入10个/100MiB上限）；其他视频模式只转换已实际接入的附件。引用的素材被移除/未参与则节点红框报错、零请求、绝不猜测改号。后端 API/上游仍接收规范 token，协议不变。④ **验证**：真实 Electron E2E v14 **exit 0、31 PASS、23 张画布截图、renderer errors none**：图片按钮命中测试及真实替换/移除/重传通过；输入 `让 @` 菜单列两张（图+视频），筛选+Enter 后编辑区为 `让 @playground-ref.png 走进 @reel-1.mp4 `，自动保存文本仍可读且 mentions 两项 id 正确；运行请求 `prompt` 恰为 `让 @Image1 走进 @Video1 的镜头里，生成一支全新的商品短片`，`images[0]`/`videos[0]` 与上传 PNG/MP4 逐字节一致，且素材未手工接线；重载可读标签/元数据恢复；视频本地提示词也把 `@reel-1.mp4` 转成 `@Video1`并省略 images（[证据](../docs/design/evidence/canvas-e2e-v14.txt)）。重新打包 [`package-v2.6.0-integrity.txt`](../docs/design/evidence/package-v2.6.0-integrity.txt) **INTEGRITY PASS**，真实 exe 冒烟 [`packaged-smoke-v14.txt`](../docs/design/evidence/packaged-smoke-v14.txt) **exit 0**：打包应用内图片素材按钮可命中、输入 @ 真弹出 `playground-ref.png` 图片行，见 [`canvas-24-mention-picker-1440.png`](../docs/design/screenshots/canvas-24-mention-picker-1440.png)、[`canvas-25-mention-submitted-1440.png`](../docs/design/screenshots/canvas-25-mention-submitted-1440.png)、[`packaged-05-mention-picker-1440.png`](../docs/design/screenshots/packaged-05-mention-picker-1440.png)。完整设计、输入边界与持久化见 [`../docs/design/PROMPT_MENTIONS.md`](../docs/design/PROMPT_MENTIONS.md)。
>
> **v2.5.0 历史增补（2026-12-25，功能仍保留）· 视频生成新增「全能参考」：多张参考图 + 多段参考视频自由创作**：① **协议结论**：原生 `/v1/videos` 早已接受一次请求里的 `images/videos/audios/files`（合计最多 10 个），但搬进桌面视频节点时只做成「文生 / 单首帧图生 / 单视频编辑或续拍」，参考图、参考视频各只能 1 个，且没有一种明确声明“这些都是创作素材、不要续拍或改写底片”的模式。② **后端**：新增 `video_mode:"reference"`（别名 `omni` / `universal` / `全能参考` / `参考生成`）；零参考素材返回 400；保持附件传入顺序，不套用 edit/extend 的视频优先重排；系统指令明确「全能参考视频创作、附件不是必须编辑或续拍的底片、按 @ 指向实际调用全部素材、不默认沿用原片时长或续拍、不返回原素材」。纯文字/单图首帧/单视频 edit/extend 行为不变。③ **节点**：视频生成新增第四标签「全能参考」。橙色「参考图输入」/紫色「参考视频输入」仍只各接一条上游边，接入后自动成为 `@Image1`/`@Video1`；节点内「添加参考图（可多选）」「添加参考视频（可多选）」支持一次选多张图、多段视频，卡片显示缩略图、名称、大小及 `@ImageN`/`@VideoN` 标签；点标签把引用插入本地提示词，可逐张/逐段移除并自动重排编号，计数显示已选总数/图片数/视频数，包含端口素材合计上限 10，超 100 MiB 或运行前超限会明确报错。请求发 `images:[端口图,本地上传图…] + videos:[端口视频,本地上传视频…] + video_mode:"reference" + 用户选择 duration/size`，无参考素材、端口上游未就绪会阻止运行。本地多素材字节只存 IndexedDB，自动保存仅写 `omniRefIds`，重载恢复模式、编号、预览和成片；导出工作流剥离本地素材字节。④ **验证**：新增 [`tests/test_video_omni_references.py`](../tests/test_video_omni_references.py)（真实 `/v1/videos` 路由+假 worker）全 PASS；真实 Electron E2E v13 **exit 0、28 PASS、21 张画布截图、renderer errors none**，实测端口 1 图+1 视频与本地多选 2 图+2 视频合成一个请求 `images[3]+videos[3]` 逐字节一致、`duration=10 / size=16:9 / video_mode=reference`，移除重编号、@ 标签插入、自动保存只留 4 个本地 id、重载 6 个参考全恢复（[证据](../docs/design/evidence/canvas-e2e-v13.txt)）；打包完整性 [`package-v2.5.0-integrity.txt`](../docs/design/evidence/package-v2.5.0-integrity.txt) **INTEGRITY PASS**，真实新 exe 冒烟 [`packaged-smoke-v13.txt`](../docs/design/evidence/packaged-smoke-v13.txt) **exit 0**，确认第四标签、多选上传按钮、绑定图 `@Image1` 等待态与运行按钮。**真实付费上游复核**：用运行中的 v2.5.0 打包版后端向 `/v1/videos` 只做了一次真实请求（`video_mode:"reference"`, `duration:8`, `aspect_ratio:"16:9"`；`@Image1` 深色罐装商品图、`@Image2` 暖橙双杯场景图、`@Video1` 5 秒橙底双杯参考视频）。任务 `task_6f13e78a966d4a0db9e5` **102.8 秒 completed**，成片 `8a78e50ece084fe981b8d917a785c476.mp4` 5,611,084 B、独立 ffmpeg 探测 **H.264 High 1280×720 / 24fps / 8.00 秒 + AAC 48kHz 立体声**；`api_prompt` 实测含「基于…2 张图片、1 段视频进行全能参考视频创作」、图1=附件1、图2=附件2、视频1=附件3、不是必须编辑/续拍的底片、所有素材都要实际参与、16:9 与严格 8 秒。抽帧 0.2/1.5/3.0/4.5/6.0/7.5 秒全部可见 @Image1 的深色玻璃罐（黑盖、深色罐身、白标签）从开场即位于前景左侧，始终搭配 @Image2 的暖橙背景、米色桌面和两只透明玻璃杯，镜头缓慢推近重新构图；成片是 8 秒 16:9 新规格，参考视频仅 5 秒方形，未原样返回也未续拍叠加，证明真实上游同时接收并使用了两张参考图+参考视频。证据 [`real-video-omni-reference-2026-12-25.json`](docs/design/evidence/real-video-omni-reference-2026-12-25.json)、[`contact-sheet.png`](docs/design/evidence/real-video-omni-reference-artifacts/contact-sheet.png)。只测了这一组商品/场景/运镜，其他人物、多段视频与更长时长的实际服从度仍需按样片复核。⑤ 协议、接口、排序、错误路径与边界详见 [`../docs/design/OMNI_REFERENCE_PROTOCOL.md`](../docs/design/OMNI_REFERENCE_PROTOCOL.md)，截图 [`canvas-23-omni-reference-1440.png`](../docs/design/screenshots/canvas-23-omni-reference-1440.png)、[`packaged-04-canvas-omni-1440.png`](../docs/design/screenshots/packaged-04-canvas-omni-1440.png)。
>
> **v2.4.4 历史增补（2026-12-25，修复仍保留）**：修复「视频生视频接了图片素材却不把图片加入生成」。根因是视频模式 `runVideo` 只收 `videos[]`、忽略橙色参考图端口与本地上传，请求体没有 `images`，界面也只显示参考视频。现在编辑原片/结尾续拍两种方式都会把已接线的 `inputs.image` 或节点内 `draftImage` 一并解析进 `images[]`，与 `videos[]` 一起提交；节点内新增紧凑的「参考图（可选）」区域，显示绑定预览与来源，也可上传/替换/移除本地参考图，自动保存并重载恢复；上游接了图但尚未出图会明确提示先准备上游，不再静默漏发。后端 `video_reference_order` 在 edit 与 extend 都把参考视频排第 1 个附件作底片，混合 image+video 时提示词追加【混合参考要求】，要求模型同时使用参考图中的主体、人物、服装、商品、场景或风格参考。真实 Electron E2E v12：**26 条 PASS、renderer errors none、20 张画布截图**，见 [`../docs/design/evidence/canvas-e2e-v12.txt`](../docs/design/evidence/canvas-e2e-v12.txt)；打包冒烟与完整性见 [`../docs/design/evidence/packaged-smoke-v12.txt`](../docs/design/evidence/packaged-smoke-v12.txt)、[`../docs/design/evidence/package-v2.4.4-integrity.txt`](../docs/design/evidence/package-v2.4.4-integrity.txt)。**真实付费复核**：新打包版后端一次真实 `extend` 混合请求（深色罐装商品参考图 + 橙底双玻璃杯参考视频）84.4 秒 completed（`task_1c7d9f673e934707ac03`），成片 720×720/24fps/5.00 秒；抽帧 2.5 秒罐口进入画面、4.5 秒整只罐装商品（含标签汉字）出现在玻璃杯前，证明参考图真实参与了成片（[证据](../docs/design/evidence/real-video-mixed-extend-2026-12-25.json)、[抽帧联系表](../docs/design/evidence/real-video-mixed-extend-frames/contact-sheet.png)）。本次选 5 秒混合续拍输出 5.00 秒，混合场景时长以实际上游为准。
>
> **v2.4.3 历史增补（2026-12-25，双模式仍保留）**：撤销 v2.4.2 的误移除，恢复「结尾续拍」并保留编辑/续拍双模式。视频生视频下重新提供 **「编辑原片 · 不续拍」** 与 **「结尾续拍 · 往下接」**：编辑原片直接改写原片，时长=最终成片时长；结尾续拍从原片最后一帧继续、原片保留在前，所选时长是新增续拍时长（最终成片=原片+续拍；参考 5 秒+续拍 5 秒→实测 10 秒）。节点 `videoAction:"edit"|"extend"` 重新持久化，提示标签/占位、运行按钮、状态行、结果卡与说明均随方式变化，且说明写明两种时长含义。旧 v2.4.2 存档缺少 `videoAction` 时自动归一为默认 `edit`，仍可手动切「结尾续拍」。视频素材、本地上传、上游链式编辑、IndexedDB 恢复与输出预览全部保留。真实 Electron E2E v11：**26 条 PASS、renderer errors none、20 张画布截图**，原始输出 [`../docs/design/evidence/canvas-e2e-v11.txt`](../docs/design/evidence/canvas-e2e-v11.txt)；重新打包 exe 冒烟见 [`../docs/design/evidence/packaged-smoke-v11.txt`](../docs/design/evidence/packaged-smoke-v11.txt) 与 [`../docs/design/evidence/package-v2.4.3-integrity.txt`](../docs/design/evidence/package-v2.4.3-integrity.txt)。
>
> **v2.4.1 历史增补（2026-12-25，功能仍保留）**：补齐「参考视频输入」端口缺少的本地来源节点。新增第 7 种节点「视频素材 · VIDEO IN」（输入组、紫色图标、非运行型）：点击/拖入本地 MP4/MOV/WebM/3GP（≤40 MiB、≤120 秒，渲染层+后端双重限制），在节点内用原生播放器预览，实时显示文件名与大小，可替换/移除；右侧紫色「视频输出」与橙色图片输出严格类型隔离，只允许接视频生视频的「参考视频输入」或「输出预览 → 视频输入」，也支持从上游视频节点生成结果继续接下游。素材字节复用 IndexedDB 草稿缓存，localStorage 与导出文件只保留 `draftVideoId`，重载后自动回填预览；旧 v2 存档/导入逐字段清洗新类型（`normalizeGraphData`），未知类型仍被拒。真实 Electron E2E v9：**exit 0、26 条 PASS、renderer errors none、20 张画布截图**；新增本地 MP4 上传到视频素材→拖紫线到视频生成→参考预览标注「来自 · 视频素材」→请求 `videos[0]` 与上传字节一致→成片渲染→自动保存无 `data:video`→reload 后素材预览/连线/结果全恢复；截图 [`../docs/design/screenshots/canvas-22-video-asset-source-edit-1440.png`](../docs/design/screenshots/canvas-22-video-asset-source-edit-1440.png)。打包版冒烟与完整性见 [`../docs/design/evidence/packaged-smoke-v9.txt`](../docs/design/evidence/packaged-smoke-v9.txt)、[`../docs/design/evidence/package-v2.4.1-integrity.txt`](../docs/design/evidence/package-v2.4.1-integrity.txt)。
>
> **v2.4 增补（2026-12-25，当前仍有效）**：① **批量参考图保真（修忽好忽坏）**：真实 8 张带标签罐装商品海报里 3 张把包装标签抹白。根因是 `clean_output` 默认开启时无条件追加「彻底去除所有文字、绝对纯净无字」，与用户「加文案 / 保留商品细节」互相打架、每次随机服从一条。后端 `image_copy_intent` 现在识别非否定的文案/排版/Logo 意图：有文案需求时不追加绝对去字，改为【文案保留要求】；仍需纯净输出时【纯净画面要求】只清叠加水印、签名、角标，包装上的商标/品名/标签/条码必须保留；有图参考时另加【参考图保真要求】禁止把带标签表面改画成空白/纯色/变白或变形，高分辨率目标改为「基于参考图精细还原」而非重设计。实际策略回执 `clean_output / clean_output_effective / clean_output_copy_intent / clean_output_reason` 在异步任务、同步响应顶层都返回；图像节点在开关下实时提示并显示后端回执。真实打包版复测同参考同提示 `n=4, 3K` 170.0s 全部 2304×3072 `matched`，4/4 都有海报文案且保留罐身标签/深色膏体/构图；不带文案的 scoped-clean 单张 34.6s 无叠加文案、标签完整。② **画布视频生视频**：视频节点新增第三标签「视频生视频」，可选「编辑原片 · 不续拍」`video_mode:'edit'` / 「结尾续拍 · 往下接」`video_mode:'extend'`；输入端口新增紫色 `video` 参考视频，可接上游视频节点生成的 `.mp4`（主进程 `media:video-data-url` 仅回环读回转 data URL，视频 MIME 白名单、≤40 MiB）。参考视频可连接上游或本地上传 MP4/MOV/WebM/3GP（≤40 MiB、≤120 秒）；画幅自动跟随原片，时长上传/接线后自动探测取原片秒数（4–30 可改）。请求发 `videos:[dataURL]` + `video_mode`，不带 `size`，该版尚未发送 `images`（v2.4.4 已补上可选参考图 `images[]`）；结果卡标明「编辑原片 / 续拍原片」。本地视频字节存 IndexedDB（`muse2api_canvas_video_drafts`），localStorage 自动保存仅保留 `draftVideoId`，重载由 id 恢复预览；工作流导出不含本地视频字节。真实打包版（隔离 profile、真实账号）画布操作：编辑 69s 得 720×720/5s 暖金新片（任务 `task_f873e75ecca7450d9936`）；续拍 71s 得 720×720/10s 新片（任务 `task_b8d7ba8f94d74adb8341`，前段与原片仅约 1/255 编码噪声差，后 5 秒为新增续拍）。证据 [`../docs/design/evidence/real-batch-fidelity-fix-2026-12-25.json`](../docs/design/evidence/real-batch-fidelity-fix-2026-12-25.json)、[`../docs/design/evidence/real-edit-scoped-clean-2026-12-25.json`](../docs/design/evidence/real-edit-scoped-clean-2026-12-25.json)、[`../docs/design/evidence/real-canvas-v2v-2026-12-25.json`](../docs/design/evidence/real-canvas-v2v-2026-12-25.json)。

> **v2.3 增补（2026-12-25）**：完整实测与协议见 [`../docs/design/FLOW_CANVAS.md`](../docs/design/FLOW_CANVAS.md) §5.6。① **缩小/放大后发虚修复**：根因是无限画布世界层 `.canvas-world` 常驻 `will-change: transform`，Chromium 把全部节点按 1× 预栅格成一张位图再缩放，中文小字被重采样发糊。改为 `will-change: auto` 后浏览器按当前倍率重新绘制；同一构建、同一缩放、同样节点坐标下实测 86% 拉普拉斯方差 ×1.76、116% ×2.74、156% ×3.42、210% ×2.61（86% 及以上文字边缘明显更锐；64% 时字形按亚像素变细，指标不单调，报告如实列出）。② **批量生图（文生图 + 图生图）**：图像节点新增「批量张数」`1 张·单张`（默认）/`2、3、4、6、8 张·批量` 与「本次输出」提示；一次运行只提交一个父任务 `n`，后端在单 Chromium/`GEN_LOCK` 约束下逐张串行出图，三接口 `n` 支持 1–8，非法值在受理前拒绝。运行中显示「批量 已完成/总数 张已完成 · 正在绘制第 k 张」；完成后主预览下方出现缩略图条，点击只切换当前成片不重新请求，下游输出预览/图生视频跟随所选图，全部结果与选中项自动保存、重载恢复。中途某张失败会保留前面成片、标出失败槽位并停止剩余项，避免重复消耗；全部失败才标失败。真实打包版后端已实测文生图 n=2（44.7s 两张不同 2048×2048 WEBP）与图生图 n=2（66.9s 两张不同日落橙变体，原参考图与提示词均生效）。

> **v2.1 增补（2026-12-25）**：完整根因与实测见 [`../docs/design/FLOW_CANVAS.md`](../docs/design/FLOW_CANVAS.md) §5.4。① 节点库新增「输出 → 输出预览」：同时可接文本/图像/视频输入，预填文本即时镜像、对话回答/生成图/生成视频出来后自动显示，视频可直接在预览节点播放；上游运行中显示等待、失败显示原因，预览节点没有运行按钮也不产生请求。视频生成节点新增紫色视频输出端口（类型 `video`）。② 图生图修复：编辑请求固定显式带 `size`（默认 `auto`=保持参考图尺寸）、`clean_output`、`images`、原始 `prompt`。后端按参考图字节读取真实宽高并写入强约束提示，出图后再用随包 ffmpeg 等比 cover+居中裁切到精确像素（参考图 1280×1706 → 输出严格 1280×1706 PNG；固定 1:1/16:9/9:16/4:3/3:4 或显式 WxH 亦为确定像素）。结果卡显示实际「输出 W×H」；后端日志输出请求/目标/参考图尺寸/实际输出/尺寸策略回执，后处理失败保留原图并给出黄色警告。③ 修复隐藏覆盖提示词：编辑模式显示「纯净输出 · 自动去除参考图文案/水印」开关，默认开=兼容旧版无条件追加去字条款；关闭为「保留文案 · 不追加去字要求」，适合在参考图上生成带标题/促销文字的 A+ 海报。④ 界面去除同义模型重复项，仅保留真实生效的 `muse-image-2.0 · 网页自动路由`（后端 API 仍接受 `muse-image` 别名）。⑤ 重复点击当前模式标签不再清掉已完成结果；切到另一模式仍清空旧结果。

**布局**：顶部命令栏（品牌 / 文档名·节点·连线·分组计数 / 撤销重做 / 自动保存状态 / 模板 / 导入 / 导出 / ▶ 运行工作流）+ **停靠节点库**（240px 真实布局列；窗口内宽 ≤1160px 自动收成 62px 竖轨，点击展开仍占位并重新 Fit，不再盖住节点）+ 无限点阵舞台 + 右下选择/抓手工具与缩放坞（− / 百分比点击回 100% / ＋ / 适应）+ 左下选中上下文工具条；未选中时舞台底部中间显示手势提示，有选中时提示让位，互不重叠。石墨中性皮肤：舞台 `#0d0f14`、节点 `#151820`、选中亮边 `#d3dae6`，文本流青、图像流橙只做类型识别。

**七种节点**

| 节点 | 端口 | 节点内操作 | 实际请求（本机后端） |
|---|---|---|---|
| 文本提示 TEXT | `text` 输出 | 写灵感/提示词（实时字数）；一个提示词可同时扇出到多个下游 | 不调后端，输出文本 |
| 图片素材 IMAGE IN | `image` 输出 | 点击/拖入一张本地图片（JPG/PNG/WebP/GIF/AVIF/HEIC，≤40 MiB），内存读为 data URL；已载入后预览**下方**显示与视频素材一致的「替换」「移除」按钮（v2.6.0 修复此前被预览裁掉不可见的问题），替换弹出文件选择器、移除回到上传区 | 不调后端，输出 `data:image/...;base64,…` |
| 视频素材 VIDEO IN | `video` 输出（紫色） | 点击/拖入一段本地 MP4/MOV/WebM/3GP（≤40 MiB、≤120 秒），本机读为 data URL 并缓存草稿；节点内原生播放预览，显示文件名/大小，可替换/移除；就绪后从「视频输出」连到视频生视频「参考视频输入」或输出预览 | 不调后端，输出 `data:video/...;base64,…`；下游运行时直接作为 `videos[0]`，或经回环 `media:video-data-url` 读回上游生成视频 |
| 对话模型 CHAT | `text` 输入 → `text` 输出 | `muse-spark`；SSE 流式默认开可关；可选角色提示词；多轮历史；`Ctrl+Enter` 发送；停止保留部分输出；清空对话 | `POST /v1/chat/completions`（流式走 `api:stream` 主进程 SSE 桥；非流式普通请求） |
| 图像生成 IMAGE | `text` + `image` 输入 → `image` 输出 | 文生图/图像编辑；界面模型 `muse-image-2.0 · 网页自动路由`（与 `muse-image` 同通道）；文生图画幅 1:1/16:9/9:16/4:3/3:4；图像编辑默认「保持参考图尺寸」另有五固定比例，并显示「纯净输出」开关（默认开；仅去叠加水印、保留商品包装标签；识别到加文案时自动停用绝对去字并在开关下提示，回执带 `clean_output_effective/reason`；显式关闭仍不追加去水印要求）；可上传参考图或接上游图像。结果卡显示实际输出宽高 | 文生图 `POST /v1/images/tasks`；编辑 `POST /v1/images/edits`（JSON：`size:'auto'` 或固定比例、`clean_output:bool`、`images:[参考图dataURL]`、原始绑定 `prompt`、`async:true`、`timeout:600`）；后端出图后按目标尺寸用内置 ffmpeg 精确输出 |
| 视频生成 VIDEO | `text` + `image` + `video` 输入 → `video` 输出（可接输出预览或下游视频节点的参考视频输入） | **四种方式**：文生视频 / 图生视频（首帧）/ 视频生视频（`edit` 编辑原片、`extend` 结尾续拍）/ **全能参考（`omni`）**；`muse-video-2.0`（默认）或 `muse-video`。文生、图生、全能参考画幅 16:9/9:16/1:1/3:4/4:3/21:9（图生另有自动跟随；全能参考不跟随原片，按选择的成片画幅）；时长 4–30 秒，视频生视频默认探测原片，全能参考默认 8 秒可改。**全能参考**：橙色端口图片素材自动 `@Image1`、紫色端口视频素材自动 `@Video1`；节点内一次可多选多张参考图、多段参考视频，缩略图卡片带 `@ImageN`/`@VideoN` 可点击插入提示词，可移除并自动重排；合计最多 10 个（含端口）、单个 ≤40 MiB、本地合计 ≤100 MiB，视频 ≤120 秒；运行时按端口优先、本地上传顺序提交 `images[] + videos[] + video_mode:"reference"`；本地素材字节存 IndexedDB，自动保存/导出只留安全引用；成功后成片可预览或拖给下游。**提示词 @ 引用（v2.6.0）**：本地提示词输入 @ 弹出已上传图/视频列表，显示可读 `@文件名`；上游文本节点直连视频时同样可用并在提交时统一转换。 | 文生/图生 `POST /v1/videos` 不变；视频生视频 `videos:[参考视频] + images:[可选参考图] + video_mode:edit|extend`（不传 size，编辑时参考图可选、续拍保持 video-first）；全能参考 `images:[端口图,本地图…] + videos:[端口视频,本地视频…] + video_mode:"reference" + duration + size`（有图无视频时省略 videos，反之亦然）；成功后 `/v1/videos/{id}` 轮询并刷新媒体库/任务中心 |

**创建与自定义**
- 创建：节点库点击 `＋`（排到现有图右侧新列、错开避让并自动取景）、节点库拖到舞台落点、**双击舞台空白**在光标处打开搜索框（按中文名/英文/描述/类型过滤，`Enter` 添加第一项，`Esc` 关闭，可撤销）。
- 双击节点标题内联改名（≤40 字，回退默认规则）；选中后在上下文条点 6 种节点色或 `×` 恢复默认；节点表头还有复制/删除按钮。
- 每个节点底部有独立运行按钮/状态行；对话还有节点内发送/停止/清空。

**连线、断开、改接**
- 端口有文本（青 `#55c8ff`）、图像（橙 `#ffb35c`）与视频（紫 `#b39bff`）三类，只允许同类型「输出 → 输入」；自连、类型不匹配、成环被拒并给出中文原因。允许扇出/扇入/多分支/孤岛/逆向布局的任意 DAG；每个输入只保留一条边，新连线替换旧源。
- 从输出端口按住拖到输入端口，预览线实时跟随；已连接的输入端口可**整条拔下拖到另一兼容输入**（改接）；非法落点恢复原边；拖到空白松手即断开（记一步撤销）；拖线中 `Esc` 取消。
- 连线中点悬停出现 `×` 点击删除；点选连线后 `Delete/Backspace` 删除；删节点级联删所有相连边。端口坐标键为 `节点:方向:端口名`，不会因输入输出同名而接错。

**移动、选择、复制、分组**
- 拖节点标题栏移动节点并实时重算贝塞尔线；多选后拖任一选中节点整个选区一起移动。框选：选择模式下从舞台空白拖出蓝色矩形，命中的节点即选中（相交即命中，反向拖动同样归一）；`Shift/Ctrl` 点选增减；`Ctrl+A` 全选。
- `Ctrl+D` 复制选中节点并偏移摆放、保留内部连线；`Ctrl+C/X/V` 复制/剪切/粘贴（粘贴保留内部连线，多次粘贴逐次错开）；也支持工具条/节点按钮。副本保留配置与自定义，清空历史与生成结果。
- `Ctrl+G` 或上下文条「打组」把选中节点按外接框打成分组（≥180×110）；修改标题（双击）、分组色（6 种）；拖分组标题条移动框内全部成员；拖右下握把缩放；「解散」/`Delete` 只删框不删节点；选中分组 `Ctrl+D` 复制框及成员。成员资格按节点中心是否在框内实时计算；分组空白处不拦截舞台框选/平移。

**无限平移与平滑缩放**
- 抓手工具（右下切换）或按住 `Space` 左键拖或鼠标中键拖动：无边界平移。
- 滚轮以光标所在世界点为锚连续缩放，范围 **15%–400%**；右下 −/＋ 步进、点百分比回 100%、适应画布 Fit 自动框入全部节点与分组（节点库展开/收起后自动重排）；平移缩放不占撤销历史。

**撤销 / 重做与快捷键**
- 最多 100 步快照（节点+边+分组+文档名）；覆盖创建、删除、拖拽松手、连线、删线、改接、断开、复制粘贴、改名、改色、打组/解散/缩放、模板替换、导入；打字突发同字段 700ms 合并一步。
- `Ctrl+Z` 撤销；`Ctrl+Y` 或 `Ctrl+Shift+Z` 重做；`Ctrl+G`/`Ctrl+Shift+G` 打组/解散；`Ctrl+D`、`Ctrl+C/X/V`、`Ctrl+A`、`Delete/Backspace`、`Esc`。焦点在输入框时不触发画布快捷键；运行中撤销/重做/模板/导入禁用。

**自动保存与模板**
- 节点/连线/分组/文档名变动后 450ms 防抖写入 `localStorage['muse2api_canvas_v1']`（v2 结构，兼容迁移 v1）；顶部「保存中… / 已自动保存 / 仅本次会话保存」。重开恢复工作流、自定义、分组、对话历史、生成结果；上次未完成运行归一空闲。图片 data URL 超出配额提示仅本次会话保存。**本地参考素材**体积大，字节单独写 IndexedDB：视频生视频/视频素材节点只存 `draftVideoId`；全能参考节点可存多份图片与视频，自动保存仅留 `omniRefIds`。重载按 id 回填预览/模式/编号，已无人引用的草稿在下次加载画布时清理。 **提示词可读 @ 引用（v2.6.0）**：文本提示节点的 `mentions` 与视频节点本地 `draftMentions` 随节点存档恢复，正常化逐项限制标签/资产id白名单、kind、去重、最多40条；编辑区保持可读 `@文件名`，不是提前写死数字。
- 模板：默认「灵感流水线」4 节点 3 连线，另有文生图/图像编辑/图生视频/自由对话/空白。切换弹确认并整图替换（可撤销，媒体仍在媒体库）；空白模板显示空态与加载示例按钮。

**运行工作流与回读**
- 「▶ 运行工作流」按拓扑顺序串行运行所有可运行节点（对话→图像→视频）；单节点也可独立运行；节点状态显示运行阶段/秒数/完成耗时/tokens/错误红框。上游未产出、提示词空、编辑无参考图、图生视频无首帧时明确报缺输入且零请求；单个失败不阻断独立分支。
- 图像成功后下游输出 `/v1/media/...` 地址，运行时渲染层经 `window.museDesktop.readMediaDataUrl(pathname)` → 主进程 `media:data-url` 回环读回转 data URL，作为下游 `images[0]`；视频生视频的上游成片经 `window.museDesktop.readMediaVideoDataUrl(pathname)` → 主进程 `media:video-data-url` 回环读回并放进 `videos[0]`（仅 `/v1/media/`、仅 `video/mp4|quicktime|webm|3gpp`、≤40 MiB、禁止跨源/路径穿越/查询串）。不跨源 fetch，CSP 不变。

**导入 / 导出**
- 「导出」：桌面端走 `window.museDesktop.exportWorkflowFile({suggestedName, content})` → 主进程 `workflow:export` 原生另存对话框写入 `<名称>.muse2api-flow.json`；建议名净化；取消静默，写盘失败 Toast。浏览器开发预览回退 Blob 下载。
- 「导入」：用户点选 `.json`（≤180MB）→ 解析校验 → 确认框显示名称/节点/连线/分组数 → 整体替换（可撤销）。非法 JSON、错误 format/version、结构不合法显示具体原因且画布不动。
- 文件格式 `muse2api.flowcanvas` v2 带 `format/version/exportedAt/app/name/nodes/edges/groups`；保留布局、参数、提示词、自定义标题颜色、分组、图片素材节点上传的资产；剥离运行态、生成结果、聊天记录、节点内临时 `draftImage`、`draftVideo` 与全能参考本地素材 `omniRefs/omniRefIds`（不把大字节带进导出文件）。导入逐字段清洗：类型白名单、有限坐标、去重、标题截断、颜色 `#rrggbb`、data URL 前缀、边端口/类型匹配、数量上限。

**画布怎么用（给使用者，v2.4.3）**
- **想生成高清图（v2.2 起）**：图像节点 →「输出分辨率 · 按像素」选 `2K · 高清` / `3K · 超清（推荐，默认）` / `4K · 超高清`，目标像素框会实时显示准确 W×H（如 3:4 + 3K → `2304×3072 px`）。要精确指定就选「自定义像素…」，分别输入宽和高（整数 16–8192）。分辨率按像素设置，不是文件大小 KB；文件体积只由像素、内容和压缩决定。
- **编辑时保持原图画幅又提高像素**：图像节点切「图像编辑」→ 画幅「跟随原图比例」→ 分辨率保持 `3K`（默认）或选 `4K`，后端按参考图比例计算高像素目标并在提示词中明确要求。只想保留参考图原始像素、不放大，选「原图像素 · 不放大（仅编辑）」。要做带文案的海报直接写清「加文案」即可：默认开着的纯净输出也只去叠加水印；后端检测到文案/排版/Logo 意图会自动停用绝对去字，并在开关下方提示，任务回执写明 `copy_requested_conflict`。商品包装标签按商品细节保留；确实完全不想追加任何去水印要求时，可手动关闭为「保留文案 · 不追加去字要求」。结果卡显示「输出 W×H px」；若上游原生分辨率不足、由本机 Lanczos 放大，会同时标注「上游原图 原W×原H 等比放大」。
- **一次批量出多张（v2.3 起）**：图像节点 →「批量张数」选 `2/3/4/6/8 张 · 批量`（默认 `1 张 · 单张`），「本次输出」会提示「批量 N 张 · 逐张出图」，然后照常点生成/开始编辑图片。文生图和图像编辑都适用；每张都会用同一段提示词（及编辑时的同一参考原图）独立生成一次并分别计入额度，所以出的是 N 个变体而非把一张图重复存 N 份。运行中状态显示已完成几张、正在画第几张；全部完成后主预览下出现 1–N 号缩略图，点哪张就切到哪张（下游输出预览/图生视频随之取当前选中图）。若中途某张失败，已完成的成片保留、失败位标红并停止余下项；想要剩余数量再点一次运行。可随时缩小/平移查看整条缩略图带；画布在 86%–400% 的文字与控件按当前缩放重绘，不再整层发虚（极小的 64% 下字号自然变小，建议需要看清时适当放大）。
- **批量参考图总有一个不听话？先查提示词有没有打架（v2.4 起自动处理）**：同时要「加文案 / 保留商品细节」又默认开纯净输出时，旧逻辑会追加「彻底去除所有文字、输出绝对无字」，模型便随机把包装标签抹白。现在只要提示词有非否定的文案/排版需求就自动保留文字并指导排版；没有文案需求时纯净去字只针对叠加水印/角标，不再清除商品包装上的标签与条码。开关下会出现黄色提示；任务回执 `clean_output_effective:false` + `clean_output_reason:'copy_requested_conflict'` 表示请求虽带 `clean_output:true`，后端已为文案让路；生成结果以实际回看的成片为准，包装极小字仍属生成式细节可能有近似。
- **提示词里输入 @ 选上传的图片/视频（v2.6.0）**：先在「图片素材」「视频素材」节点上传文件（也可用节点内本地上传或全能参考托盘）。把「文本提示」的青色文本输出接到视频生成节点的「提示词输入」，点文本提示的输入框，在需要的位置输入 `@`：立即弹出已上传素材列表，图片在前、视频在后，每行有缩略图、文件名、大小和类型徽标。继续输入文件名的一部分（如 `@play`、`@reel`）可筛选；`↑/↓` 选行，`Enter` 或 `Tab` 确认，鼠标点击也行，`Esc` 关闭。选中后输入框显示 `@playground-ref.png` 这样的可读名称并自动补空格；这就是临时引用，不是最终编号，可以像普通文字一样删除。也可直接在视频生成节点的本地提示词里输入 @（文本输入未接上游时）。点生成后，真正发往视频模型的提示词会自动变成 `@Image1`、`@Image2`…与 `@Video1`、`@Video2`…（数字原样、没有花括号，图片和视频各自独立编号）。在「全能参考」模式下，@ 一个只是上传在画布、还没接线的素材会自动随请求发送（按提示词里首次出现的顺序追加，合计仍限10个）；所以“上传图片 + 上传视频 → 在文本提示里 @ 它们 → 选全能参考运行”就是完整流程。如果之后把被引用的素材删掉了，运行会明确提示该素材没有参与本次生成，不会悄悄把编号换成别的素材。注意：菜单只列已上传的素材，不列还没生成的图像/视频结果；改选上游文本节点时请在上游里输入 @。完整规则见 [`../docs/design/PROMPT_MENTIONS.md`](../docs/design/PROMPT_MENTIONS.md)。

- **全能参考：一张图管人物/商品、一张图管场景、一段视频管运镜（v2.5.0）**：视频生成节点切第四个标签「全能参考」。想直接上传就在「参考素材」里点 **添加参考图（可多选）** 或 **添加参考视频（可多选）**：一次可选多个文件，每个素材出现独立缩略图卡片，显示文件名、大小和蓝色 @ 标签。也可把「图片素材」「视频素材」接到节点上方橙色/紫色端口：接入的参考图固定编号 `@Image1`、参考视频固定 `@Video1`，随后本地上传的参考图顺延 `@Image2`、`@Image3`…，参考视频顺延 `@Video2`、`@Video3`…。在「创作提示词」里直接用 @ 指代素材，例如“让 @Image1 的罐装商品出现在 @Image2 的暖橙桌面上，按 @Video1 的缓慢推近运镜生成新广告片”；不想手打就点每张缩略图左上角的 `@ImageN`/`@VideoN` 标签，会自动插入到本地提示词末尾（提示词来自上游文本节点时按钮变灰，请在上游文本里写）。全能参考是**全新创作**：不是编辑/续拍原视频，视频只作为动作、镜头或节奏等参考，时长与画幅由你自己的下拉选择决定（上游实际输出规格/时长以回传为准）；每个素材都应被提示词明确点到用途。最多合计 10 个参考素材；视频单段 ≤40 MiB、≤120 秒，所有本地素材合计 ≤100 MiB。点卡片右上角 × 可移除并自动重排 @ 编号；重载画布会从本机 IndexedDB 恢复全部上传素材。

- **视频生视频（v2.4 起；v2.4.3 完整保留两种方式）**：视频节点切第三个标签「视频生视频」→ 选择 **「编辑原片 · 不续拍」** 或 **「结尾续拍 · 往下接」** → 参考视频可直接拖入/点上传（MP4/MOV/WebM/3GP，≤40 MiB、≤120 秒），也可把上游视频节点的紫色视频输出接到本节点的「参考视频输入」。节点显示参考视频预览；画幅自动跟随原片，时长默认探测为原片秒数，仍可手动改 4–30 秒。**两种方式的时长含义不同**：编辑原片直接按要求改写原片，所选时长是**最终成片时长**（参考 5 秒、选 5 秒 → 成片 5 秒）；结尾续拍从原片最后一帧继续、原片保留在前，所选时长是**新增续拍时长**（参考 5 秒、续拍 5 秒 → 实测成片 10 秒；参考 15 秒、续拍 15 秒预计约 30 秒，以实际上游结果为准）。写清修改要求或接下来要发生什么，点「编辑视频」或「续拍视频」；节点说明、状态行与结果卡（编辑原片 / 续拍原片）都会标明当前方式。成品保存到媒体库，也能继续接到下一个视频节点或输出预览。本地参考片与所选方式刷新后自动恢复；导出工作流不会夹带大视频字节，换机需重新上传/接线。 **参考图可选（v2.4.4）**：在「参考图（可选）」区域能看到橙色端口接来的图片素材预览与来源，也可直接在这里上传/替换/移除本地参考图；运行时会和参考视频一起送给模型，模型会按提示要求把图中的主体、人物、服装、商品、场景或风格融入结果。若接了上游图像节点但它还没产出图片，请先运行/准备上游或断开那条线，否则节点会明确阻止而不静默漏发。
- **视频参考从哪里来（v2.4.1）**：视频节点「视频生视频」的紫色「参考视频输入」现在有专门的来源节点「视频素材」——在节点库「输入」组点击或拖入，再上传/拖入本地视频即可。把「视频素材」右侧紫色「视频输出」拖到视频节点左侧紫色「参考视频输入」，接线成功会显示「参考视频输入 ← 视频素材」，节点内自动出现同一段参考预览，时长也会自动跟随；也可以不接「视频素材」，直接在视频节点里上传参考视频，或把上游「视频生成」节点的紫色输出接进来。橙色的是图片，不能接紫色视频输入；同理紫色视频输出只能接视频类型端口。
- **API**：`POST /v1/images/generations|edits` 新增可选 `resolution`：`2K/3K/4K`（长边2048/3072/4096）或 `"宽x高"`，也可 `size:"3K"`；`size` 继续表示比例 / 精确WxH / auto，二者可同时用。旧客户端不传 `resolution` 仍按原比例预设（1:1→1024×1024、16:9→1280×720等）或 `auto` 保持原图，不会被静默改变。
- **批量 API（v2.3）**：`POST /v1/images/tasks`、`POST /v1/images/generations`、`POST /v1/images/edits`（JSON 与 multipart）都接受可选整数 `n`（1–8，默认1）。异步轮询到 `completed` 时 `data[]` 有 N 个成功项、`images[]` 有同批元数据；`completed_count/failed_count/skipped_count/partial/errors` 报告部分失败。示例：`{"model":"muse-image-2.0","prompt":"两只透明玻璃杯，晨光浅蓝背景","size":"1:1","resolution":"2K","n":2,"async":true}`。`n=1` 旧结构不变；需要不同提示词批量请分多次请求（本批量是同一提示词生成多张变体）。
- 要看最终成片：节点库最下方「输出 → 输出预览」拖到画布右侧，把「视频生成」的输出端口（紫）拖到预览的「视频输入」；也可把「图像生成」/「图片素材」的输出接「图像输入」，把文本节点接「文本输入」。一个预览节点可同时显示三类结果；运行工作流后无需再点预览节点。

**响应式实测**

**端到端验证（`npm run smoke:canvas`）**：真实 Electron 主进程/预加载/渲染层 + 只监听 `127.0.0.1:18610` 的本地 mock 后端 + 临时 `userData`。**v2.6.0 最终轮 exit 0、31 条 PASS、`renderer errors: none`、`CANVAS E2E PASS`、23 张画布截图**，原始输出 [`../docs/design/evidence/canvas-e2e-v14.txt`](../docs/design/evidence/canvas-e2e-v14.txt)。新增 §10e：图片素材上传后替换/移除按钮均非零尺寸且 `elementFromPoint` 命中，真实文件选择器替换为新图、移除回 dropzone、重传正常；文本提示直连视频后输入 `让 @`，菜单真实显示 `playground-ref.png`（图片缩略）和 `reel-1.mp4`（视频缩略），`@play`/`@reel` 筛选+Enter 插入 `@playground-ref.png`、`@reel-1.mp4` 可读标签；自动保存文本仍为可读标签、`mentions` 两项分别对齐 asset.id / draftVideoId；运行请求把可读提示词精确转为 `让 @Image1 走进 @Video1 的镜头里，生成一支全新的商品短片`，`images[0]`=上传 PNG、`videos[0]`=上传 MP4 的 data URL 逐字节一致且未手工接线，`video_mode=reference,duration=8,size=16:9`，成片标全能参考；刷新恢复可读文本+两项元数据；删除上游文本后视频本地提示词 `参考 @reel-1.mp4 …` 也弹出/筛选/插入并在提交时变 `参考 @Video1 …`，只传 `videos[0]` 省略 images。v2.5.0 全能参考多素材托盘、v2.4.4 视频生视频等此前 28 条断言仍全部通过。

## 安全设计

- 渲染层：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`、`webSecurity: true`；CSP 只允许本地脚本与本地媒体（`http://127.0.0.1:*`）。
- 预加载只暴露白名单桥 `window.museDesktop`：`apiRequest` 只允许相对路径且必须以 `/admin`、`/v1`、`/healthz`、`/readyz` 开头；主进程强制目标 origin 为当前本地后端，自动附带 API Key；禁止跨源、`..`、协议相对地址。
- 外部链接仅经 `shell.openExternal` 打开 http/https；禁止 webview、`window.open` 与 `will-navigate` 离开应用页面。
- 不下载远程字体/脚本，不包含分析 SDK 或心跳；仅访问本机后端和用户显式触发的 Fork 更新源。
- API Key 由主进程从 `.env` 读取，不下发给页面（页面通过已鉴权的 `/admin/apikey` 按需读取显示）；轮换后主进程遇 401 自动重读 `.env` 重试一次。
- 媒体另存为走 `media:save` IPC：只允许 `/v1/media/*`，由主进程读取并调用系统保存对话框写入。
- 创作画布的对话节点流式输出走独立的 `api:stream` 通道：只接受 `POST` 且路径匹配 `/v1/chat/completions`、`/v1/responses`、`/v1/messages`，强制当前本机后端同源、`redirect: 'error'`、5 秒–15 分钟超时上限；API Key 只在主进程注入请求头（遇 401 重读 `.env` 重试一次），推给渲染层的只有按随机 `streamId` 隔离的原始文本块，不含 Key、上游地址或任意文件/管理端点访问能力。
- 画布「图片素材」节点及节点内上传的参考图/首帧只在渲染进程内存中转为 data URL（单张 ≤40 MiB，非图片或超限提示并跳过），经既有 `api:request` 发往本机后端；上限常量与 `engine.py` 一致并由 `tests/test_desktop_security.py` 锁定，不新增外网出口、不主动写盘（生成的图片、视频仍由后端保存进本机媒体库）。
- 画布 `media:data-url` IPC（`readMediaDataUrl`）用于把上游生成图回读为下游参考图：只允许本机后端 `/v1/media/` 开头的路径，拒绝 `..`、`?`、`#`、CR/LF，`redirect:'error'`，仅接受受支持的图片 MIME（png/jpeg/webp/gif/avif/bmp），单图 ≤42 MB；只向渲染层返回 data URL，不能读取任意文件、管理端点或外网地址。
- 画布导出走主进程独占的 `workflow:export` IPC（preload `exportWorkflowFile`）：渲染层只能传净化用的建议文件名与 UTF-8 文本（≤180 MB、拒绝空内容），不能指定路径；主进程把建议名 `basename` 后净化、拼到 `documents` 下作为默认名，真实目标只取原生另存对话框结果，由主进程 `fs.promises.writeFile` 写入；用户取消不写盘。详见 [`../docs/security-audit.md`](../docs/security-audit.md) 第七轮。
- 画布导入由用户主动选文件后渲染层读取并严格归一化，不新增任意文件读取 IPC；导入解析有数量/长度/颜色/URL/端口校验与 180MB 上限。
- 图像尺寸后处理（v2.1）只在后端本机任务线程内运行：从 `image/png|jpeg|webp|gif|bmp` 头部读取像素（不信任客户端声明的尺寸），目标每边限制 16–8192；`size=auto` 取第一张图像参考的宽高，固定比例映射内置常量，显式 WxH 只在范围合法时接受。ffmpeg 从主进程注入的便携 runtime 解析，输入是本机刚生成的媒体文件，临时 PNG 写在同一 media 目录并用 `os.replace` 原子替换；失败保留原图并带 warning，不执行任何用户提供的命令或路径。`clean_output` 只是布尔标记，只影响是否追加自动去字条款；用户提示词与参考图 data URL 的既有校验/上限不变。
- 内嵌登录视图不是 `<webview>` 标签，而是主进程管理的原生 `WebContentsView`；渲染层只能通过 `login-import:*` 白名单 IPC 控制开始/重试/取消与上报槽位坐标，不能读取 Cookie 值。Cookie 捕获、标签拼接与向后端提交都在主进程完成。
- 全局代理地址与可选认证信息保存在被 Git 忽略的本机 `.env`；`/admin/proxy` 需要 Bearer 鉴权，响应永不返回密码。内嵌登录视图的代理认证在主进程内通过 Electron `login` 事件提供给 Chromium，不进入页面 DOM。HTTP/SOCKS 代理均由本机回环中继/固定出口，不暴露代理认证给渲染层。
- **更新不携带任何 GitHub 密钥**：只访问公开的 `https://github.com/PLFENG/muse2api`；HTTP 更新请求与 `git ls-remote/fetch` 不带 Authorization、不使用 GitHub Token / PAT，也没有运行时推送代码。`tests/test_desktop_security.py` 会扫描 `app.py`、`desktop/electron/*`、`desktop/src/*` 确认无令牌泄漏并断言上述登录规则。

## 开发 / 测试命令

> 本机默认 PATH 的 Node 是 20.18，而 Vite 8 需要 Node ≥ 22.12。先切到项目已有的 Node 24：

```powershell
$env:Path = 'D:\DevEnv\runtime\node-v24.24.0-win-x64;' + $env:Path
Set-Location 'E:\muse2api-an\desktop'

npm run typecheck        # tsc --noEmit
npm run build            # vite build -> dist/
npm run icons            # 由 SVG path 生成 electron/assets 下图标
npm run demo             # 离线演示模式（MUSE_DESKTOP_DEMO=1 electron .），不启动后端
npm run screenshots      # Playwright 启动真实 Electron 演示模式并截图到 docs/design/screenshots
npm run smoke            # 真实 Electron + 真实后端冒烟（自动拉起/清理后端、更新检查、IPC 白名单）
npm run smoke:login      # 本地模拟登录页端到端验证内嵌无痕浏览器捕获/导入/有效期/取消/无效 Cookie
npm run smoke:proxy      # 带 Basic 认证的本地转发代理端到端验证：git/requests 更新检查 + 内嵌登录 + 设置页读取/保存；加 --packaged 验证打包 exe
npm run smoke:canvas     # Flow Canvas v2.6.0 端到端（真实 Electron + mock 后端 + 临时 profile）：31 条 PASS + 23 张画布截图；新增图片素材可见替换/移除真实点击、@ 选择器/筛选/可读标签、自动保存元数据、提交转换为 @Image1/@Video1 与字节验证，并保留全能参考/视频生视频/全部旧回归
node scripts/probe-zoom-clarity.mjs   # 缩放清晰度探针：同一真实 Electron 画布注入旧 will-change:transform 前后各拍 64/86/116/156/210%，输出 docs/design/evidence/zoom（探针为演示 profile，不碰真实存档）
npm run smoke:expiry     # 纯函数回归：主徽标按 hatch_sess 显示 30 天、hatch_vml 48h 租约单独显示、倒计时/色调/旧数据回退（不需要 Electron 或后端）
npm run smoke:menu       # 账号行「更多操作」菜单 Portal 不裁剪回归
node scripts/smoke-login-import.mjs --packaged   # 同一登录导入测试针对打包后的 exe
node scripts/smoke-packaged.mjs   # 打包 exe 冒烟（临时 userData）：自托管后端健康检查 + 真实账号池/额度 + 包内 v2.6.0 画布（视频四标签/全能参考托盘回归 + 文本提示直连视频 aria-autocomplete=list + 临时上传图片后替换/移除真实可命中、输入 @ 真实弹出 playground-ref.png 图片行，清理临时探针后恢复原四节点工作流；3K/批量/IPC 白名单/will-change auto 继续通过）+ 生成前校验；截图 packaged-01..05，输出 docs/design/evidence/packaged-smoke-v14.txt
MUSE_REAL_PROBE=1 node scripts/probe-real-v2v-canvas.mjs  # 手动真实账号探针（消耗真实视频额度；隔离 profile；v2.4.4 两种方式入口均在，未重跑该探针）；v2.5.0 另外通过本机认证 API 做了一次真实全能参考（2 张参考图+1 段参考视频）验证，见 docs/design/evidence/real-video-omni-reference-2026-12-25.json 与 OMNI_REFERENCE_PROTOCOL.md
node scripts/smoke-lifecycle.mjs  # 关闭到托盘、重启后端、轮换 Key 后主进程重读、退出清理
node scripts/check-account-menu.mjs  # 离线 UI 回归：账号行更多菜单 Portal 不裁剪、视口内定位、保活/删除接线
npm run dist:dir         # 重新生成 release/win-unpacked（需要已有 venv/runtime，约 1–2 分钟）
```

注意：`npm start` / `npm run demo` 等命令不要被默认 Node 20 直接执行；请用 `start-studio.bat` 或在当前 PowerShell 会话先设置上面的 `PATH`。`desktop/node_modules` 已安装完成。

## 目录结构

```text
desktop/
├─ electron/
│  ├─ main.cjs            # BrowserWindow / Tray / 任务栏 / 后端进程托管 / IPC 白名单 / 媒体保存
│  ├─ preload.cjs         # contextBridge 最小桥
│  └─ assets/             # icon.ico / tray.ico / thumbar 图标 / 覆盖徽标（生成产物）
├─ src/
│  ├─ App.tsx             # 应用壳：主题、路由状态、查询、后端事件、任务栏进度同步
│  ├─ theme.ts            # Fluent UI 品牌 Token（深/浅）
│  ├─ styles/global.css   # Midnight Graphite + Iris/Cyan 设计体系
│  ├─ styles/canvas.css   # Flow Canvas 样式：v1 基础规则 + 文末 v2 石墨/停靠库/分组/快速添加覆盖层
│  ├─ canvas/             # model.ts（六类节点/端口/分组/模板/连线校验/v1→v2 存档与导入导出）、CanvasNode.tsx（六类节点视图含输出预览）、CanvasGroup.tsx（分组框）、assets.ts（本地图片/参考视频读取、视频草稿 IndexedDB 缓存）
│  ├─ components/         # TitleBar / Sidebar / StatusDock / LoginBrowserScreen / BrandMark / Toast / ui
│  ├─ pages/              # Overview / Accounts / Tasks / Media / Canvas / Integration / Settings
│  └─ lib/                # bridge（apiRequest / apiStream / readMediaDataUrl / readMediaVideoDataUrl / exportWorkflowFile）/ sse（增量 SSE 解析）/ types / format / demo 夹具
├─ scripts/
│  ├─ gen-icons.mjs       # 品牌 SVG path + Lucide SVG → PNG/ICO
│  ├─ gen-demo-assets.mjs # 演示海报 SVG
│  ├─ capture.mjs         # 设计截图
│  ├─ smoke-real.mjs      # 真实模式冒烟
│  ├─ smoke-login-import.mjs # 内嵌无痕登录导入端到端模拟测试
│  ├─ smoke-user-proxy.mjs   # 全局用户代理端到端测试（本地转发代理 + muse.test 假域名）
│  ├─ smoke-canvas.mjs       # 创作画布全链路端到端 + 截图（mock 后端 + 真实 Electron）
│  ├─ smoke-packaged.mjs     # 打包 exe 冒烟（后端自托管 + 打包内画布）
│  ├─ fixtures/              # 画布 E2E 夹具：playground-ref.png（上传用）、canvas-result.png、canvas-edit-result.png（mock 出图）
├─ public/demo/           # 演示用海报 SVG 与 ffmpeg 生成的示例视频
├─ release/win-unpacked/  # electron-builder --dir 产物（被 Git 忽略）
└─ package.json / vite.config.mts / tsconfig.json
```

## 本地后端与启动路径

- `resolveProjectRoot()`：优先 `MUSE2API_ROOT`；打包模式为 `process.resourcesPath/backend`；否则仓库根目录。
- Python：`venv\Scripts\pythonw.exe`（可用 `MUSE2API_PYTHON` 指定）。
- **数据与程序分离（账号不会因重打包丢失）**：开发方式的数据仍是仓库根目录的 `.env` 与 `data/`；打包版则把 `.env`、`data/`（账号 `accounts.json`、任务、媒体、下载、缩略图、排队记录）放在 `%APPDATA%\Muse2API Studio\`，后端通过 `MUSE2API_HOME` 使用该目录，并使用内置 Chrome、内置 FFmpeg 与 `%APPDATA%\Muse2API Studio\profiles`。重打包只替换 `release\win-unpacked\resources\backend`，不会触碰 `%APPDATA%\Muse2API Studio` 下的登录态与设置。
- **旧数据自动迁移**：新版打包程序首次启动时，若 `%APPDATA%\Muse2API Studio\data\accounts.json` 尚不存在，会只补拷贝旧打包目录 `resources\backend\data` 里缺少的文件；若仍没有账号，再把本仓库 `data/accounts.json` 复制过去。已有目标文件永不覆盖，`.env` 同样只在新位置缺失时从旧打包目录复制。打包版首次启动在用户目录生成并持久保存自己的 API Key；全局代理等设置也写入该目录的 `.env`，重启与升级后继续有效。
- 主进程把后端 stdout/stderr 追加到 `%APPDATA%\Muse2API Studio\logs\backend.log`；设置页与托盘可打开/重启。若后端在更新后退出，主进程会自动重新拉起并让页面失效重取。
- 端口被外部实例占用时：主进程只复用（`owned=false`），退出不会杀它；`/admin/*` 鉴权、`/v1/*` 使用同一密钥。

## 环境变量（桌面端专用）

| 变量 | 作用 |
|---|---|
| `MUSE_DESKTOP_DEMO=1` | 离线演示模式：不启动 Python 后端，渲染层使用 `src/lib/demo.ts` 夹具；标题栏/底部栏显示演示标记 |
| `MUSE_DESKTOP_CLOSE_TO_TRAY=0` | 关闭按钮直接退出（自动化测试用；默认关闭到托盘） |
| `MUSE_DESKTOP_USER_DATA` | 覆盖 Electron userData 目录（自动化测试用临时目录隔离，不触碰真实用户配置与画布存档） |
| `MUSE_DESKTOP_WIDTH` / `MUSE_DESKTOP_HEIGHT` | 初始窗口尺寸（默认 1440×900，最小 1080×700） |
| `MUSE_DESKTOP_START_HIDDEN=1` | 启动后不显示窗口（托盘常驻） |
| `MUSE2API_ROOT` / `MUSE2API_PYTHON` | 指定后端根目录 / Python 解释器（默认自动检测） |
| `MUSE_DESKTOP_LOGIN_URL` / `MUSE_DESKTOP_LOGIN_PROBE_URL` | 仅测试用：覆盖登录页 URL 与 Cookie 探测 URL（默认 `https://muse.ai/` 与 `https://muse.ai/api/session`） |
| `MUSE_DESKTOP_LOGIN_POLL_MS` / `MUSE_DESKTOP_LOGIN_TIMEOUT_MS` | 仅测试/调试用：Cookie 轮询间隔（默认 1000ms）与等待登录超时（默认 10 分钟） |
| `MUSE2API_USER_PROXY`（项目 `.env`） | 全局用户代理（用户代理设置），例如 `http://127.0.0.1:7897`；桌面端/后端共享；留空直连 |

## 设计规范与安全审计

- [`../docs/design/UIUX.md`](../docs/design/UIUX.md)：属性量化、对比度、组件库映射、标题栏/任务栏/托盘规范、原型流程、响应式、迭代记录、截图索引。
- [`../docs/design/FLOW_CANVAS.md`](../docs/design/FLOW_CANVAS.md)：Flow Canvas v2 从 0 重写的完整规范：对照 ComfyUI 的根因、布局/视觉 Token、节点与端口契约、连线与交互全集、快捷键、撤销与持久化、导入导出格式、扩展方式、17 条 E2E 证据、截图索引与限制。
- [`../docs/security-audit.md`](../docs/security-audit.md)：原始更新/推送/第三方 IP 回显问题、移除证据、残留信任边界。
- [`../docs/embedded-login-import.md`](../docs/embedded-login-import.md)：内嵌无痕登录、有效 Cookie 判定、有效期换算与模拟登录验证记录。
