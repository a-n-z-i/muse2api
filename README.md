# MUSE2API

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.10%2B-blue?logo=python" alt="Python Version" />
  <img src="https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi" alt="FastAPI" />
  <img src="https://img.shields.io/badge/Docker-Ready-2496ED?logo=docker" alt="Docker" />
  <img src="https://img.shields.io/badge/API-OpenAI%20Compatible-green" alt="OpenAI API Compatible" />
  <img src="https://img.shields.io/badge/License-MIT-orange" alt="License" />
</p>

将 **[muse.ai](https://muse.ai/)** 网页端的前沿多模态能力逆向工程封装为标准的 **OpenAI 兼容 RESTful API**。通过无头浏览器 CDP 协议穿透、热备 WebSocket 隧道复用与动态 Session 管理，原生支持文本对话（2~3 秒级流式首字响应）、文生图、图生图编辑、文生视频、首帧图生视频，并提供多账号池亲和轮转、双层全自动保活（48 小时 VM 续租 + 原生 One-Tap 30/90 天静默免密续签），以及配套 Chrome 一键导号扩展。

## 🧭 二开总览：基于原项目加入了什么、移除了什么

**基线**：本项目从原项目的 `main` 提交 `0ac3e59`（v1.6.20；原上游代码线 `czg86389-hub/muse2api`，本仓库为 [`PLFENG/muse2api`](https://github.com/PLFENG/muse2api)）出发二次开发。原项目的 Python 后端、OpenAI 兼容 API、多账号池/额度保活、浏览器扩展（1.0.3）、油猴脚本和旧版网页管理台都保留；下面是相对该基线的全部主要增删。更细的审计证据见 [`docs/security-audit.md`](docs/security-audit.md)，画布规范见 [`docs/design/FLOW_CANVAS.md`](docs/design/FLOW_CANVAS.md)。

### ➕ 加入与增强

| 模块 | 二开加入的内容 |
|---|---|
| **Muse2API Studio 桌面应用（全新）** | 新增 `desktop/`：Electron 45 + React 19 + TypeScript + Vite 8 + Microsoft Fluent UI v9 + Lucide + TanStack Query。自绘无边框标题栏、可收起侧边栏、底部状态栏、Windows 任务栏缩略图按钮/进度条、系统托盘；深/浅主题；7 个页面（工作台总览、账号池、任务中心、媒体库、创作画布、接入与 API、设置与更新）；[`start-studio.bat`](start-studio.bat) 一键启动；打包版自动拉起/回收便携后端，账号、`.env`、媒体等持久化到 `%APPDATA%\Muse2API Studio`，重打包不丢账号。 |
| **Flow Canvas v2 自由节点画布（全新，从 0 重写）** | 类 ComfyUI 的无限画布：**7 种节点**（文本提示、图片素材、视频素材、对话模型、图像生成、视频生成、终端输出预览）；端口分类型（文本/图像/视频）自由连线、断开、改接、扇出扇入；拖拽/复制/删除/改名/改色/分组/框选多选/Ctrl+D/C/V/X/100 步撤销重做；15%–400% 光标锚点缩放与清晰重绘、无限平移、模板、快速添加搜索、450ms 自动保存、原生 `.muse2api-flow.json` 导出与逐字段校验导入。流式/非流式对话、文生图、图像编辑、文生视频、图生视频、视频生视频全部由节点承载。 |
| **图像能力增强（后端 API + 画布）** | ① **按像素设分辨率**：`resolution` 支持 `2K/3K/4K`、`"宽x高"` 与编辑时的 `original`；3K=长边3072、4K=长边4096，短边按比例取 8 的倍数（如 3:4+3K→2304×3072）。上游原生达标标 `matched`；不足时用随包 ffmpeg 等比 Lanczos 放大并在回执披露 `width/height/size_applied/size_target/size_warning`，不把插值说成原生细节。② **批量出图**：`/v1/images/tasks`、`/v1/images/generations`、`/v1/images/edits`（JSON/multipart）统一接受 `n=1…8`，同一父任务逐张串行并回传进度、成片列表、失败槽位与部分失败回执；画布提供 1/2/3/4/6/8 张下拉、缩略图切换与下游取当前选中图。③ **参考图保真 / 文案冲突修复**：`clean_output` 默认开仍兼容旧行为；后端识别非否定的文案/排版/Logo 意图，有文案需求时自动停用绝对去字并改为清晰排版、保留包装原标签；仍需纯净输出时只清叠加水印/签名/角标，不再抹商品包装标签；新增【参考图保真要求】禁止把带标签表面改画成空白/变形；回执新增 `clean_output / clean_output_effective / clean_output_copy_intent / clean_output_reason`，画布实时提示并展示后端回执。 |
| **v3.1.0 修复上传3张只发出去2张** | 真实 Muse 探针发现「移除附件」按钮立即出现，但图片预览解码/挂载要晚 0.1–0.7 秒：第3张按钮已计入3个时已加载预览仍只有2个，旧逻辑只数按钮、固定等0.5秒就发送。现在每个附件必须同时满足按钮数和已加载图片/视频预览数达标，再等0.6秒提交窗口；发送后最多等12秒核对最新用户气泡实际持久化的媒体附件数，少图立即标红 `incomplete` 并停止，不再误报 sent。探针新增「预览已就绪 N」「发送后消息实带 N」。详见 v3 文档 v3.1.0。 |
| **v3.0.4 人物不像参考图的修复** | 真实任务 3/3 已挂载发送；成片人物不像参考图因文字 brief 写的是「原创黑短发男性/棕色水獭」而附件是 `灭霸.png/小浣熊.png`。现在视频请求带 `reference_labels`，附件对照显示 `@Image1（用户原文引用名：灭霸.png）`；后端在 brief 前加【参考图外观最高优先级】，冲突的文字外貌/「原创角色」不得覆盖参考图，只安排动作镜头；探针 inputs 显示真实附件名；画布提示外观规则。详见 v3 文档 v3.0.4。 |
| **v3.0.3 上传探针** | 视频任务返回 `attachment_probe`：请求实收 N 张及哈希/字节、引擎逐张上传后真实 Muse 输入框挂载计数/事件、最终是否发送；视频节点与任务中心实时可见，红绿判定绝不把部分挂载误报成功。详见 [`docs/design/MULTI_IMAGE_PROGRESS_V3.md`](docs/design/MULTI_IMAGE_PROGRESS_V3.md)。 |
| **v3.0.2 修复视频只收到第一张参考图** | 图生视频接多图图片素材节点时读取整组 `assets[]` 并自动用 `video_mode:"reference"` 提交全部图片；单张仍首帧图生视频，视频生视频/全能参考同样消费整组；文生视频保持纯文字。真实 Muse 上传探针与 E2E 逐字节验证，见 v3 文档。 |
| **v3.0.1 修复旧 @ 引用阻塞生成** | 图片素材重新上传/替换生成新 asset id 后，提示词可读 `@文件名` 自动重绑当前上传素材；已删除的旧引用降级成普通文字不再拦任务。端口/图片素材整组与本地参考图照常全部提交，最终仍映射为实际附件的 `@ImageN/@VideoN`。E2E v16 34 PASS。 |
| **多图参考 + 实时阶段进度 + 无损预览下载（v3.0）** | 多图输入放在「图片素材」节点：一次可上传/追加多张（最多10张），节点内自适应网格完整显示，一条橙线把整组有序输出给图像生成/全能参考，图像生成节点不再挤放上传托盘；提示词 @文件名 提交时转 `@Image1…`；后端多图参考提示要求每张实际参与并附对照表。任务接口新增真实观测阶段 `stage/stage_label/progress/elapsed_live`，画布自适应亚秒轮询：图像批量已成片逐张实时出现，视频阶段进度条/状态/计时同步；修复结果视频 cover 裁切与比例异常，结果卡/输出预览/任务中心支持下载主进程原始文件（非缩略图/截图）。详见 [`docs/design/MULTI_IMAGE_PROGRESS_V3.md`](docs/design/MULTI_IMAGE_PROGRESS_V3.md)。 |
| **图片素材操作 + 提示词 @ 引用（v2.6.0）** | 图片素材节点补齐与视频素材一致的可见「替换 / 移除」按钮（根因：按钮在固定高度 `overflow:hidden` 预览内被裁掉），真实点击可换图/移除重传。文本提示（直连视频生成）及视频节点本地提示词输入 `@` 自动弹出本画布已上传的图片/视频缩略列表，可按文件名筛选、↑↓/Enter/Tab/Esc 或鼠标选择；选中后编辑区插入可读的 `@文件名`，并保存稳定资产 id。提交视频请求时才按真实附件顺序转换：图片 `@Image1`、`@Image2`…，视频 `@Video1`、`@Video2`…（数字原样、无花括号），全能参考会自动纳入被 @ 的上传素材；已删除/未参与的引用明确报错不猜测。自动保存/重载保持可读标签与映射。详见 [`docs/design/PROMPT_MENTIONS.md`](docs/design/PROMPT_MENTIONS.md)。 |
| **视频全能参考（v2.5.0）** | 视频生成新增第四种方式「全能参考」：一次上传/接入多张参考图 + 多段参考视频（所有字段合计最多 10 个、单个 ≤40 MiB、合计 ≤100 MiB），用 `@Image1`、`@Image2`… 指定人物/商品/场景/风格参考，用 `@Video1`、`@Video2`… 指定动作、运镜与节奏参考，按提示词创作一段全新视频。画布节点内可多选添加、看缩略图、点标签插入 @ 引用、单独移除；橙色图片端口与紫色视频端口接入的素材也自动加入并按类型优先编号。提交 `images[] + videos[] + video_mode:"reference"`，时长 4–30 秒、画幅六档可选；本地素材只存 IndexedDB，重载自动恢复。后端同时给原生 `/v1/videos` 增加 `reference` 模式与明确的全能参考指令，不强制续拍或改写原片。详见 [`docs/design/OMNI_REFERENCE_PROTOCOL.md`](docs/design/OMNI_REFERENCE_PROTOCOL.md)。 |
| **画布视频生视频（v2.4 → v2.4.4）** | 视频节点新增第三标签「视频生视频」、紫色 `video` 参考输入/输出和「视频素材」本地来源节点；可本地上传 MP4/MOV/WebM/3GP（≤40 MiB、≤120 秒）或接上游视频成片链式处理；走原后端已有的 `videos[] + video_mode:"edit"|"extend"` 能力按提示词编辑原片或从结尾续拍，画幅跟随原片、时长默认取原片并可改 4–30 秒；成片可继续接下游视频节点或输出预览。大视频字节只存 IndexedDB（localStorage 仅 `draftVideoId`），重载恢复预览/连线/结果，导出不夹带大视频。主进程新增仅回环、仅视频 MIME、≤40 MiB 的 `media:video-data-url` 读回。**同时支持「参考视频 + 参考图」混合输入（v2.4.4）**：橙色「参考图输入」接入的图片素材或节点内本地上传的参考图，会与参考视频一起以 `images[] + videos[]` 提交，不再只发视频；后端在编辑与续拍两种方式下都把参考视频排为第 1 个附件作底片，并用「混合参考要求」明确让模型把参考图中的主体、人物、服装、商品、场景或风格实际纳入结果。**两种方式完整保留：「编辑原片 · 不续拍」与「结尾续拍 · 往下接」；画布会标明时长含义（编辑=最终成片时长；续拍=新增时长，最终成片=原片+续拍）。** |
| **内嵌无痕浏览器登录导入** | 账号池「登录并导入」在应用内打开一次性内存无痕 `WebContentsView`；登录 muse.ai 后按规则自动捕获 HttpOnly Cookie（`hatch_sess` 必需，`hatch_vml` 等可选）与真实到期时间并写入账号池，随后移除视图、清理存储与缓存；真实会话寿命与约 48h 工作区租约分开展示。 |
| **全局用户代理（用户代理设置）** | 设置页与后端共享 `MUSE2API_USER_PROXY`，支持带认证的 HTTP/SOCKS 代理 URL 解析、脱敏回显与保存；本机后端/桌面端网络请求、更新通道与内嵌登录走同一代理设置；保留并补强账号级代理路由与状态回执回归。 |
| **仅跟随我的 Fork 的安全更新通道** | 更新源硬编码钉死 `PLFENG/muse2api`（分支默认 `main`）；`/admin/update/check` 只读且需管理员鉴权，用 `git ls-remote` + 同提交 `version.json` 比较；`/admin/update/upgrade` 仅在工作区干净且无任务时 `git fetch` → 校验 40 位 `FETCH_HEAD` → `git merge --ff-only`；支持只作用于更新链路的代理/加速前缀与超时。 |
| **工程化与文档证据** | 新增 `tests/` 离线回归（桌面安全/持久化、图片分辨率/编辑尺寸/批量/参考保真、用户代理、额度显示等）、真实 Electron 画布 E2E、打包版冒烟、安全与设计文档及可复核的截图/JSON 证据。 |

### ➖ 移除与收紧

| 被移除的原行为 | 移除后的状态 |
|---|---|
| **原上游自动更新通道**：默认跟随 `czg86389-hub/muse2api`，升级时 `git checkout -f <remote>`，失败回退下载 codeload tarball 逐个覆盖本地文件 | 硬编码只跟随 `PLFENG/muse2api`，忽略环境变量改回原上游；删除强制 checkout 与 tarball 覆盖回退；改为鉴权后的只读检查 + 快进合并，脏工作区/分叉/失败时不动代码。 |
| **运行时向上游推送代码**：`/admin/repo/push` 可执行 commit/push，并把 `github_token` 写进 `.env` | 路由与整段实现删除（真实后端返回 404）；不再读取、持久化或注入任何 `GITHUB_TOKEN` / PAT，也不再把 Token 嵌入远端 URL；不再写入 `git user.name/email` 冒充原作者。发布由维护者在本机手动 commit/push。 |
| **第三方 IP 回显遥测**：代理检测请求 `https://api.ipify.org?format=json` 获取出口 IP | 请求与相关解析删除；`exit_ip` 字段保留但恒为 `null`；代理测试只通过所选路由验证 Muse 会话与工作区状态，不回显代理凭据。 |
| **指向原上游的仓库地址/更新源** | 旧管理台及其 `web/` 源、油猴脚本的 `@namespace/@updateURL/@downloadURL`、`version.json` 的 `repo`、`.env.example`、`VERSION_REPORTING.md` 与相关文案统一改为 `PLFENG/muse2api` /「我的 Fork」；文档中提及原上游仅作为历史来源说明。 |
| **桌面端早期表单式创作台（二开内部迭代）** | 早期 `PlaygroundPage.tsx`、`ReferenceImagePicker.tsx` 等表单式页面在 Flow Canvas v2 重写时已删除，由节点画布整体取代；不属于原项目原有内容。 |

> 说明：上述移除针对原项目的更新/推送/回显等代码路径；Muse 业务能力（对话、生图、图生视频、视频编辑/续拍 API、保活、扩展）均未删除或降级。
>
> **更正记录（2026-12-25）**：v2.4.2 曾误把画布「结尾续拍」入口当作要去掉的功能而移除，那是对用户当时「去掉，其他不变」的错误理解，并非用户要求删除该功能。v2.4.3 已完整恢复入口与双模式并重新推送；原后端 `video_mode:"edit" | "extend"` 能力一直保留、未改动。

## 🖥️ Muse2API Studio 桌面应用（Electron，Fork 版新增）

本项目已在 `PLFENG/muse2api` Fork 中改造成桌面应用：Electron 负责窗口、托盘与任务栏集成，Python 后端仍由本仓库的便携环境运行，数据与密钥只保存在本机。

- **启动**：双击仓库根目录的 [`start-studio.bat`](start-studio.bat)，或直接运行已打包的便携可执行文件 [`desktop\release\win-unpacked\Muse2API Studio.exe`](desktop/release/win-unpacked/Muse2API%20Studio.exe)。桌面端自动拉起 `venv\Scripts\pythonw.exe -m uvicorn app:app`，退出时自动清理自己启动的后端进程。
- **账号与设置存在哪里**：开发方式读写仓库根目录的 `.env` 与 `data/`；打包版把 `.env` 与 `data/`（含 `accounts.json`）持久化到 `%APPDATA%\Muse2API Studio\`，重打包不会清掉账号。新版打包程序首次启动会把旧打包目录或本仓库开发目录里的已有账号补拷贝过去（不覆盖已有文件），因此从 `start-studio.bat` 切换到 exe 后会看到原来的账号。
- **新界面**：基于 Microsoft **Fluent UI v9** 组件与 **Lucide** SVG 图标；统一的自定义无边框标题栏、可收起侧边栏、底部状态/任务栏、Windows 任务栏缩略图按钮 + 进度条 + 运行徽标、系统托盘菜单。全 7 个页面：工作台总览、账号池、任务中心、媒体库、创作画布、接入与 API、设置与更新；支持深/浅主题。
- **创作画布（Flow Canvas v2）**：类 ComfyUI 的自由节点工作区（从 0 重写；v2.1 增补输出预览与图生图真实尺寸）。初版为文本提示、图片素材、对话模型、图像生成、视频生成五种节点（后续增补见下，现为七种）可自由创建、改名改色、拖拽、缩放、复制、删除；从输出端口拖线到同类型输入端口，任意 DAG 拓扑，支持断开、改接、扇出扇入；左侧停靠节点库（窄屏自动收为竖轨，不再遮挡舞台）、无限平移、15%–400% 光标锚点平滑缩放、双击空白搜索快速添加、框选多选、整体拖动、Ctrl+D/C/X/V、100 步撤销重做、分组（改名/改色/整组移动/缩放/解散/复制）、450ms 自动保存、原生另存导出与校验导入 `.muse2api-flow.json`。流式/非流式对话、文生图、图像编辑、文生视频、图生视频全部由节点承载，生成图可直接作为下游视频首帧或改图参考。设计、对照研究、截图与实测见 [`docs/design/FLOW_CANVAS.md`](docs/design/FLOW_CANVAS.md)。
- **Flow Canvas v2.2 · 图片输出分辨率按像素设置（2026-12-25）**：图像节点新增独立的「输出分辨率 · 按像素」：**2K / 3K（默认，推荐）/ 4K / 自定义宽×高 /（编辑）原图像素不放大**；画幅比例只决定方向与比例，像素档位决定长边。3K=长边3072px、4K=长边4096px，短边按比例计算并向8的倍数取整，例如 3:4+3K→2304×3072、16:9+3K→3072×1728、9:16+4K→2304×4096。编辑时「原图比例+3K」会把参考图比例放大到真实3K像素；`original` 才保留原图原始像素。新增 API 字段 `resolution`（也支持 `size:"3K"` 简写），旧客户端不传时保持全部旧行为。结果卡突出「输出 W×H px」，同时记录 `upstream_width/upstream_height`：上游原生已达标标 `matched`，只有需要时才用内置 ffmpeg 等比 Lanczos 放大并在回执中透明披露，绝不把插值说成原生细节。真实付费验证：同一账号以 3K 编辑产出原生 **2304×3072 JPEG（7.08MP，2,074,534 B）**，`size_applied=matched`，上游原图即2304×3072，没有放大。
- **Flow Canvas v2.3 · 画布缩放发虚修复 + 文生图/图生图批量生成（2026-12-25）**：① **缩放清晰**：无限画布世界层 `.canvas-world` 之前常驻 `will-change: transform`，Chromium 把整层节点按 1× 预栅格为位图再缩放，文字发糊；改为 `will-change: auto` 后按当前倍率重绘。真实 Electron 同构建同坐标对照：86% 拉普拉斯方差 2439.5→4297.5（×1.76）、116% ×2.74、156% ×3.42、210% ×2.61；64% 属亚像素小字，指标不单调，详见设计文档 §5.6 与 `docs/design/evidence/zoom/`。② **批量出图**：图像节点新增「批量张数」`1/2/3/4/6/8`（默认1），文生图与图像编辑（图生图）都可选，界面提示「批量 N 张 · 逐张出图」。一次运行只创建一个父任务，`n=2…8` 在同一上游/账号池协议下逐张串行生成并回传进度；完成后主预览下有 1–N 号缩略图，点选切换当前图（下游输出预览/图生视频跟随），全部结果与选中项自动保存并可重载恢复。某张失败时保留已完成成片、标记失败/未生成槽位并停止其余未开始项；全部失败才报错。API 的 `/v1/images/generations`、`/v1/images/edits`（JSON/multipart）、`/v1/images/tasks` 均接受 `n` 1–8，旧 `n=1` 行为不变。**真实打包版实测**：文生图 `n=2, 1:1, 2K` 44.7s 完成，两张不同的 2048×2048 WEBP（302,846 B / 308,048 B）；以首张为真实参考再做图生图 `n=2, auto比例, 2K, clean_output=false` 66.9s 完成，两张不同哈希的 2048×2048 日落橙背景变体，玻璃杯主体与构图保留。证据 `docs/design/evidence/real-batch-generation-2026-12-25.json` 与 `real-batch-edit-generation-2026-12-25.json`。完整协议/边界见 [`docs/design/FLOW_CANVAS.md`](docs/design/FLOW_CANVAS.md) §5.6。
- **v3.0 · 多图参考 + 真实观测阶段进度 + 实时结果 + 预览与原始下载（2026-12-27）**：① **协议审计**：图像后端原本已能把 `images[]` 多张逐张上传到 Muse 网页聊天输入框（上限10、单40MiB、总100MiB，视频同管线）；缺的是图像提示词仍写“参考图1唯一依据”、multipart `images` 字段被忽略、画布图像节点只传一张。现在 ≥2 张自动附附件对照与【多图参考要求】，单图保真措辞保持不变；multipart 同时读 `images/images[]`；视频 omni 多图链路复用并验证。② **画布多图（图片素材为入口）**：按用户反馈把多图上传/管理放到「图片素材」节点，一次多选/追加、最多10张、自适应网格 contain 展示、替换整组/移除；一条橙色输出携带有序整组，图像生成节点只在端口显示紧凑来源/张数，不再堆叠托盘或重复预览。图像生成/编辑与视频全能参考都消费整组；图片 @ 引用提交时按真实附件映射规范 `@ImageN`。③ **响应与实时性**：图片/视频轮询由“先睡2.5/3.5秒”改为立即查询并自适应250ms起；只在阶段变化时写节点；修复 useLayoutEffect 无依赖数组的全量布局热点；批量图像任务每张落盘后立即在节点显示，不必等最后一张；视频进度条显示后端观测阶段/百分比/已用秒数，终态落盘即呈现。阶段只来自真实回调（取得账号、提示词已发、模型受理、新气泡、占位卡、提取、落盘、后处理），不伪造上游计算百分比。④ **预览/下载**：结果视频改 `object-fit:contain` + 宽高auto包裹容器，不再cover裁切或压扁；输入/参考/批量/@缩略图contain；输出预览/任务详情完整适配竖横比例。图像结果、视频结果、输出预览、任务中心均加下载原始文件，复用 Electron `media:save` 原生另存，不重编码、不下缩略图。⑤ **验证**：新增 [`tests/test_image_multi_reference.py`](tests/test_image_multi_reference.py) 通过；离线回归全绿；真实 Electron E2E v15 **34 PASS / 24截图 / renderer errors none**（见 [`docs/design/MULTI_IMAGE_PROGRESS_V3.md`](docs/design/MULTI_IMAGE_PROGRESS_V3.md)）验证3图生成/编辑请求字节、@Image1..3、阶段 `[0,25,40,62,92]`、running中途已显示先完成图、视频观察到阶段 `[2,15,18,40,66,90]`、contain/比例/不越界、下载PNG/MP4与原始fixture逐字节一致。
- **Flow Canvas v2.6.0 · 图片素材补齐替换/移除 + 提示词 @ 自动列出已上传图片和视频，提交时转成 @ImageN/@VideoN（2026-12-25）**：① **图片按钮缺失根因**：`AssetBody` 的「替换 / 移除」原与图片一起放在固定高度 132px 且 `overflow:hidden` 的预览容器里，按钮虽在 DOM 但排在占满高度的图片之后被裁掉；现在只把图片/角标/文件名条放预览内，按钮移到预览外与视频素材一致，真实 Electron 中可命中、可点击。实测点替换弹出文件选择器改选新图、点移除清空回上传区、再次上传正常。② **@ 素材选择器**：新增 [`mentions.ts`](desktop/src/canvas/mentions.ts) 纯函数与 `MentionTextarea`。文本提示节点直连视频生成（或视频节点本地草稿）时，输入 `@` 通过 Portal 浮层列出画布上已上传的图片在前、视频在后，带真实缩略图、文件名、大小、类型；继续输入按文件名/类型筛选，支持方向键、Enter/Tab、Esc、鼠标和中文输入法。选中插入 `@文件名`（同名不同素材加 `#2`），只作可读标签；节点在 `mentions` / `draftMentions` 中保存 `{label, assetId, kind, name}`，规范化白名单、去重、最多40条，自动保存/重载保留。托盘原有 `@ImageN/@VideoN` 按钮直接写的规范 token 仍透传。③ **提交时按真实附件映射**：`runVideo` 先解析本次实际图片/视频附件并保留 `RefAsset.id` 对齐表，再在请求前把活动标签替换成 `@Image1`、`@Image2`… / `@Video1`、`@Video2`…（每类独立编号，数字字面量不带花括号）。全能参考下，若 @ 的是尚未接线/未进托盘的已上传素材，会按首次引用顺序自动追加进 `images[]`/`videos[]`，去重并计入10个/100MiB限额；其他视频方式只转换实际已接入的附件。引用目标已删除/未参与则本地红框阻止，不发请求、不猜编号。后端协议不变，不消耗真实额度。④ **验证**：E2E v14 **exit 0、31 PASS、23 张画布截图、renderer errors none**：实测 `让 @` 菜单同时列 `playground-ref.png`（图片缩略）与 `reel-1.mp4`（视频缩略），筛选+Enter 后编辑区为 `让 @playground-ref.png 走进 @reel-1.mp4 `；自动保存仍是可读文本+两个稳定 id；运行请求 `prompt` 精确为 `让 @Image1 走进 @Video1 的镜头里，生成一支全新的商品短片`，`images[0]`/`videos[0]` 与两个上传文件字节一致且不靠手工接线；刷新恢复标签与元数据；视频节点本地提示词同样把 `@reel-1.mp4` 转为 `@Video1`、纯视频时省略 `images`。打包 [`package-v2.6.0-integrity.txt`](docs/design/evidence/package-v2.6.0-integrity.txt) **INTEGRITY PASS**，真实 exe 冒烟 [`packaged-smoke-v14.txt`](docs/design/evidence/packaged-smoke-v14.txt) **exit 0**：真实打包应用里可见/命中图片替换移除按钮，输入 @ 真正弹出 `playground-ref.png` 图片行并显示转换说明。详见 [`docs/design/PROMPT_MENTIONS.md`](docs/design/PROMPT_MENTIONS.md)。
- **Flow Canvas v2.5.0 · 视频生成新增「全能参考」：多张参考图 + 多段参考视频自由创作（2026-12-25）**：① **协议定位**：后端原本已能把一个请求里的 `images/videos/audios/files`（合计≤10）按序送入上游，并能写 `@Image1/@Image2/@Video1` 对照说明；缺口在桌面视频节点只有文生/首帧图生/单视频生视频三种方式，参考图与参考视频各只能 1 个，没有“不续拍、不编辑，只把多份素材当创作参考生成新视频”的入口，也没有明确的模式语义。② **后端**：`/v1/videos` 新增 `video_mode:"reference"`（别名 `omni` / `universal` / `全能参考` / `参考生成`），至少需一个参考素材否则 400；保持调用方顺序（先图后视频），不套用编辑/续拍“视频优先当底片”的规则；系统提示明确这是全能参考创作、附件都是可自由调用的素材、按用户 @ 指向实际使用全部素材、不默认续拍或沿用原片时长、不返回素材本身。纯视频/多图/混合请求分别有回归。③ **画布**：视频节点新增第四标签「全能参考」；橙色端口/紫色端口原样保留，接入的图片/视频自动成为 `@Image1`/`@Video1`；节点内「添加参考图（可多选）」「添加参考视频（可多选）」可一次选多个文件，缩略图/视频卡显示名称、大小与 `@ImageN`/`@VideoN` 标签，点击标签把引用插入本地提示词，可逐个移除并自动重排编号；显示已选数量/类型，合计最多 10 个、本地超 100 MiB 或运行前超数量会明确报错。请求同时携带 `images[]`（端口图在前、本地上传依序在后）+ `videos[]`（端口视频在前、本地上传依序在后）+ `video_mode:"reference"` + 用户选择的时长/画幅。多素材字节存 IndexedDB，自动保存只留 `omniRefIds`，重载恢复模式、端口素材、本地素材、@ 编号和成片；导出工作流不含本地素材字节。④ **验证**：新增 [`tests/test_video_omni_references.py`](tests/test_video_omni_references.py) 走真实 `/v1/videos` 路由与假 worker：`video_mode=reference`/别名、多图+多视频顺序、时长画幅、空参考 400、无编辑/续拍指令，全部 PASS；原混合/模型/媒体测试不回归。真实 Electron E2E v13 **exit 0、28 PASS、21 张截图、渲染层错误 none**：端口 1 图+1 视频 + 本地多选 2 图+2 视频 → 一个请求 `images[3] + videos[3]` 与上传逐字节一致、`duration=10,size=16:9,video_mode=reference`，@ 标签插入、移除重编号、自动保存只留 4 个本地 id、重载 6 个参考全部恢复。重新打包 [`package-v2.5.0-integrity.txt`](docs/design/evidence/package-v2.5.0-integrity.txt) **INTEGRITY PASS**、真实新 exe 冒烟 [`packaged-smoke-v13.txt`](docs/design/evidence/packaged-smoke-v13.txt) **exit 0、renderer errors none**，确认真实包内第四标签/托盘/等待态/多选按钮。⑤ **真实付费上游复核**：用运行中的新打包版本机 API 只提交一次 `video_mode:"reference"`（2 张图：深色罐装商品 + 暖橙双杯场景；1 段 5 秒橙底双杯参考视频），要求 16:9、8 秒全新商品广告。任务 `task_6f13e78a966d4a0db9e5` **102.8 秒 completed**，成片 5,611,084 B，独立探测 **H.264 1280×720 / 24fps / 8.00 秒 + AAC 48kHz 立体声**；抽帧 0.2–7.5 秒六个时间点均见 @Image1 的深色罐装商品（黑盖/深色罐身/白标签）从开场占前景左侧，搭配 @Image2 的暖橙背景、米色桌面和两只透明玻璃杯并缓慢推近——两张图和参考视频均被实际采用，产出按所选 8 秒 16:9 的新成片而非续拍/返回 5 秒方形原片。证据 [`real-video-omni-reference-2026-12-25.json`](docs/design/evidence/real-video-omni-reference-2026-12-25.json) 与 [`contact-sheet.png`](docs/design/evidence/real-video-omni-reference-artifacts/contact-sheet.png)。真实只测了这一组协调素材，其他人像/复杂分工/精确小字仍以实际样片为准；协议与边界详见 [`docs/design/OMNI_REFERENCE_PROTOCOL.md`](docs/design/OMNI_REFERENCE_PROTOCOL.md)。
- **Flow Canvas v2.4.4 · 修复视频生视频「接了图片素材却不把图片送去生成」（2026-12-25）**：① **根因**：视频节点有橙色 `image`（参考图）与紫色 `video`（参考视频）两个输入，界面也允许把「图片素材」接到橙色口；但 `runVideo` 只在「图生视频」模式解析参考图，进入「视频生视频」后只调用 `resolveVideoReference` 收集 `videos[]`，完全没有收集已接线的 `inputs.image` 或本地上传的 `draftImage`，请求体没有 `images`；节点模板在视频生视频下也只渲染参考视频输入，隐藏了参考图。结果橙色线看似接通，生成时图片却被静默丢弃，与前端说明的“多参考素材”不一致。② **前端修复**：视频生视频（编辑原片与结尾续拍都生效）在保留视频解析的同时，只要橙色参考图端口已接线或节点内有本地参考图，就解析为 data URL 并随请求发送 `images:[参考图]` + `videos:[参考视频]` + `video_mode:action`；接线但上游图片尚未输出会明确阻止并提示先运行/准备上游，不再静默漏发。节点内新增紧凑的「参考图（可选）」区域：显示来自图片素材/上游图像的绑定预览与来源，也支持直接上传/替换/移除本地参考图（随节点自动保存、重载恢复预览）；不接参考图时请求仍不带 `images`，行为不变。③ **后端修复**：`video_reference_order` 让 `edit/restyle/编辑` 与 `extend/continue/续拍/延长` 都把参考视频排为第 1 个附件（此前只有编辑排序，续拍混合上传时图片在前可能顶替参考视频成为底片）；`build_video_prompt` 对同时含 video+image 的请求追加【混合参考要求】，明确 `@Image1` 等与参考视频是同一批附件、必须同时纳入结果，参考视频作底片/续拍原片，参考图作人物/商品/场景/风格等附加参考，不得忽略图片或把参考图原样当视频返回；具体用途仍以用户提示词为准。④ **验证**：新增 [`tests/test_video_mixed_references.py`](tests/test_video_mixed_references.py) 走真实 `/v1/videos` 路由（假生成 worker，零额度）验证 edit/extend 混合请求 `reference_images=[video,image]`、附件对照 `@Video1` 第1/`@Image1` 第2与提示词；[`tests/test_muse_v2_models.py`](tests/test_muse_v2_models.py) 扩展排序/提示断言。真实 Electron E2E v12：**26 PASS、renderer errors none、20 张画布截图**，验证绑定图片素材的预览、`images[0]` 与上传 PNG 字节一致且 `videos[0]` 字节一致（edit 与 extend 双模式）、节点内本地上传参考图随 `videos[]` 一起发送并重载恢复、未接参考图的链式下游不发 `images`；重新打包 exe 冒烟与完整性见 `docs/design/evidence/package-v2.4.4-integrity.txt`、`packaged-smoke-v12.txt`。⑤ **真实付费上游复核**：用运行中的新打包版后端向 `/v1/videos` 提交一次真实的「参考视频+参考图」`video_mode:"extend"`（图片为深色罐装商品，视频为橙底双玻璃杯缓慢推近），任务 `task_1c7d9f673e934707ac03` 84.4 秒 completed，720×720/24fps/5.00 秒成片；抽帧 0.2s 是原双杯画面，2.5s 罐口从画面底部进入，4.5s 深色玻璃罐完整出现在双杯前方，黑色瓶盖、白色标签与汉字清晰可辨，证明真实上游确实接收并使用了同时上传的参考图。本次界面选 5 秒、混合续拍成片也是 5.00 秒（而非纯视频续拍曾见的 5+5→10 秒），混合场景的输出时长以实际上游为准，详见 `docs/design/evidence/real-video-mixed-extend-2026-12-25.json` 与 `real-video-mixed-extend-frames/contact-sheet.png`。
- **Flow Canvas v2.4.3 · 恢复「结尾续拍」，视频生视频保留编辑/续拍双模式（2026-12-25）**：纠正 v2.4.2 的误移除。视频节点「视频生视频」完整保留两种方式：**「编辑原片 · 不续拍」**（`video_mode:"edit"`，按修改要求直接改写原片，时长=最终成片时长）与 **「结尾续拍 · 往下接」**（`video_mode:"extend"`，从原片最后一帧继续、原片保留在前，所选时长是新增续拍时长，最终成片=原片+续拍；参考 5 秒 + 续拍 5 秒 → 实测成片 10 秒，参考 15 秒 + 续拍 15 秒预计约 30 秒）。v2.4.3 恢复节点 `videoAction:"edit"|"extend"` 持久化、`video-action-edit` / `video-action-extend` 切换、`runVideo` 的 action 分支与 `video_mode:action` 请求；两种模式的提示、按钮、状态与结果卡各自准确，并在说明里写明时长含义。旧 v2.4.2 存档缺 `videoAction` 时自动归一为默认 `edit`，可手动切到「结尾续拍」。视频素材节点、本地上传、上游视频链式编辑、IndexedDB 重载恢复与输出预览全部保留。真实 Electron E2E v11 与重新打包 exe 冒烟复核双模式、`video_mode=edit/extend` 请求载荷与续拍状态持久化，见 `docs/design/evidence/canvas-e2e-v11.txt`、`packaged-smoke-v11.txt`、`package-v2.4.3-integrity.txt`。
- **Flow Canvas v2.4.1 · 新增「视频素材」输入节点（2026-12-25，v2.4.4 仍保留）**：补齐「参考视频输入」端口缺少的本地来源节点。节点库与双击快速添加现为 **7 种节点**，输入组新增「视频素材 VIDEO IN」：点击/拖入一段本地 MP4 / MOV / WebM / 3GP（≤40 MiB、≤120 秒），节点内直接预览播放，显示文件名/大小，可替换/移除；右侧紫色「视频输出」端口可拖到「视频生成 → 视频生视频 → 参考视频输入」，也可接「输出预览 → 视频输入」。橙色图片输出与紫色视频输入保持类型隔离，图片素材不会误接成参考视频；生成模型产出的视频输出同样继续可接下游。视频素材字节存 IndexedDB，localStorage 只记 `draftVideoId`，重载恢复预览与连线，导出不夹带大视频字节。真实 Electron E2E v9：**26 条 PASS、renderer errors none**，新增「视频素材上传 → 紫色端口接入视频生视频 → 编辑请求 `videos[0]` 与素材字节一致 → 渲染新片 → 重载后素材/连线/结果恢复」，见 `docs/design/evidence/canvas-e2e-v9.txt` 与截图 `docs/design/screenshots/canvas-22-video-asset-source-edit-1440.png`；打包版冒烟确认包内节点库 7 项含「视频素材」，产物与源码逐字节一致，见 `package-v2.4.1-integrity.txt`、`packaged-smoke-v9.txt`。
- **Flow Canvas v2.4 · 批量参考图保真修复 + 画布视频生视频（2026-12-25；当前仍有效，v2.4.3 已恢复并完整保留「编辑原片」与「结尾续拍」双模式）**：① **为什么批量会忽好忽坏**：真实 8 张「罐装商品参考图 + 生成A+海报、加文案、保留商品细节」中 3 张把罐身标签抹成空白、5 张保留文案。参考图每张都成功上传，根因是 `clean_output` 默认开启后自动追加「彻底去除所有文字、输出绝对纯净无字画面」，与用户「加文案 / 保留商品细节」直接冲突，模型只能每张随机服从一条。现在后端在拼接提示词前识别文案/排版意图（排除「不要文字/去掉水印文字」等否定说法）：要文案时自动停用绝对去字、明确保留并排版文案；仍需纯净输出时只清叠加水印/签名/广告角标，商品包装上的商标、品名、标签、条码属于商品细节必须保留；另加通用【参考图保真要求】，并把高分辨率目标从「重新绘制」改为「基于参考图精细还原、不重设计商品」。实际策略随任务和同步响应回执：`clean_output`（请求值）、`clean_output_effective`、`clean_output_copy_intent`、`clean_output_reason`（`copy_requested_conflict` / `clean_scoped_to_overlay` / `clean_output_off` / `no_image_reference`）；画布在开关下方实时提示并展示后端回执。**真实打包版复测**：同参考图同提示词 `n=4, auto, 3K` 170.0s 全部完成，4/4 张原生 2304×3072、`size_applied=matched`，逐张回看均有海报文案且保留深色膏体罐、印刷标签、石头与玻璃杯构图；另一张不带文案的「保留商品细节 + 纯净去字」分支 34.6s 完成，无叠加文案且包装标签完整保留。证据 `docs/design/evidence/real-batch-fidelity-fix-2026-12-25.json`、`batch4-fidelity-fix-contact-sheet.png`、`real-edit-scoped-clean-2026-12-25.json`。② **视频生视频接到画布**：视频节点新增第三标签「视频生视频」，内含「编辑原片 · 不续拍」（`video_mode:"edit"`）与「结尾续拍 · 往下接」（`video_mode:"extend"`）；新增紫色 `video` 参考视频输入端口，可接上游视频节点生成的成片（经仅回环 `media:video-data-url` IPC 按字节读回，视频 MIME 白名单、≤40 MiB），也可在节点内上传 MP4/MOV/WebM/3GP（≤40 MiB、≤120 秒），或从 v2.4.1 新增的「视频素材」节点经紫色「视频输出」接入（见下条）。画幅跟随原片，上传/接线后时长自动取参考片时长并可手动改 4–30 秒；本地参考视频存 IndexedDB，localStorage 自动保存只记 `draftVideoId`，重载后恢复预览；导出的工作流不带本地视频字节。E2E 对真实 Electron 主进程/预加载/渲染层验证了上传、编辑、续拍、重载、上游成片→下游视频端口链式编辑全部通过（`docs/design/evidence/canvas-e2e-v8.txt`，`renderer errors: none`）。**真实打包版画布（隔离 profile、真实账号）**：编辑任务 `task_f873e75ecca7450d9936` 用参考视频上传→编辑，69s 产出 720×720、5s、H.264 的暖金色新片；续拍任务 `task_b8d7ba8f94d74adb8341` 71s 产出 720×720、10s 新片，前 2.5 秒内抽样两帧与原参考帧仅有约 1/255 的编码噪声差，总时长是原片两倍且哈希不同，说明不是把原片原样当结果返回（后 5 秒新增内容未逐帧人工检查）。证据 `docs/design/evidence/real-canvas-v2v-2026-12-25.json`、`real-canvas-v2v-frames/contact-sheet.png`、截图 `docs/design/screenshots/canvas-20-real-video-edit-packaged-1440.png` / `docs/design/screenshots/canvas-21-real-video-extend-packaged-1440.png`。
- **Flow Canvas v2.1（2026-12-25）**：新增终端「输出预览」节点，可从视频生成/图像生成/文本输出端口接线，成片出来自动显示（视频播放器/图像/文本，上游运行中显示等待）；视频节点新增视频输出端口。修复图生图「保持参考图尺寸」无效：编辑请求显式提交 `size=auto` 与 `clean_output`、参考图、原始提示词；后端读取参考图真实宽高（如 1280×1706），写入强约束提示并在出图后用内置 ffmpeg 精确输出同像素，结果卡显示实际输出宽高与警告；固定比例/显式 WxH 同样落到确定像素。图像编辑新增可见的「纯净输出」开关（默认开保持旧行为；关闭后不再自动追加去文案/水印要求，适合要保留海报文字的场景）；界面只展示真实生效的单一图像模型选项。详见 [`docs/design/FLOW_CANVAS.md`](docs/design/FLOW_CANVAS.md) §5.4。
- **内嵌无痕浏览器自动导入账号**：账号池点击「登录并导入」会在应用内打开一次性内存无痕 `WebContentsView`；你在里面登录 muse.ai 后，桌面端按原型规则自动捕获 HttpOnly Cookie（`hatch_sess` 为唯一必需项，`hatch_vml` 等可选）与浏览器真实到期时间，自动写入账号池并清理无痕会话。规则与验证见 [`docs/embedded-login-import.md`](docs/embedded-login-import.md)。
- **设计规范与截图**：见 [`docs/design/UIUX.md`](docs/design/UIUX.md) 与 [`docs/design/screenshots`](docs/design/screenshots)；演示模式（`npm run demo` / `MUSE_DESKTOP_DEMO=1`）用离线夹具展示完整界面，真实模式不加载假数据。
- **仅跟随我的 Fork 更新**：检查与升级只访问公开的 [`PLFENG/muse2api`](https://github.com/PLFENG/muse2api)，不内置也不使用任何 GitHub 密钥 / PAT；检查只读且需要鉴权，升级只做快进合并且拒绝覆盖未提交修改。已移除原上游默认更新地址、强制 checkout / tarball 回退、运行时 `/admin/repo/push`、`GITHUB_TOKEN` 持久化与原作者 Git 身份写入。
- **遥测 / 后门清理**：审计结论、证据与残留信任边界见 [`docs/security-audit.md`](docs/security-audit.md)。已移除第三方 IP 回显 `api.ipify.org`；全仓库无硬编码凭据、无分析 SDK、无远程脚本/字体。
- **桌面端源码与开发命令**：[`desktop/README.md`](desktop/README.md)。需要在当前工作区拉取 Fork 更新时，先 `git add/commit` 并 `git push origin main`，再在设置页点击「从 Fork 更新并重启」。

---

## 🌟 核心特性

- 💬 **标准对话接口（Chat Completions、Responses & Anthropic Messages API）**
  - 兼容 `/v1/chat/completions`、新版 Codex 默认使用的 `/v1/responses`，以及 Anthropic `/v1/messages`（纯文本对话，支持 `x-api-key` 鉴权；不支持结构化工具调用）。
  - 原生支持 SSE 流式打字机输出（`stream=True`）与同步完整返回，内置热标签页与 Noise WebSocket 隧道亲和复用，**连续对话首字延迟仅需 2~3 秒**。
  - 支持多轮对话上下文、System Prompt 设定。
  - 内置模型智能别名映射，`gpt-4o`、`gpt-5`、`claude-sonnet-4`、`deepseek-chat` 等常用模型名自动路由。
- 🎨 **高质量生图与图像编辑（Images Generations & Edits）**
  - 完全兼容 `/v1/images/generations`（文生图）与 `/v1/images/edits`（图生图/参考图编辑）接口。
  - 支持 `1:1`、`16:9`、`9:16`、`4:3`、`3:4` 等多画幅生成，支持单图或多图参考直传与去水印纯净输出。
  - 支持 `url` 直链或 `b64_json` 两种返回格式，内置纯文本拒答秒级快速检测，杜绝队列死锁。
  - 图生图仅返回本次新生成的媒体：排除上传预览与历史附件，下载绑定选中的结果；参考图上传或提示词发送未确认时明确报错，不再静默返回原图。
- 🎬 **文生视频 / 图生视频（Videos）**
  - 原生对接 Muse Video 2（Meta 2026-12-16 发布）：单段 **4–30 秒**、720P / 24fps、原生音画同步，支持 `21:9` / `16:9` / `4:3` / `1:1` / `3:4` / `9:16` 六种画幅；模型名 `muse-video` 或官方名 `muse-video-2.0` 均可。
  - 支持视频编辑（`video_mode: "edit"`，改参考视频不续拍）、续拍（`video_mode: "extend"`）与 **全能参考**（`video_mode: "reference"`，多张参考图 + 多段参考视频 + 可选音频/文档自由引用，创作全新视频，不默认续拍或改写原片）；提示词可用官方写法 `@Image1` / `@Video1` / `@Audio1` 指代附件。
  - 支持上传单张首帧参考图，或通过 `images` 数组上传多张内容与风格参考图；普通多图模式以第一张作为主要起始画面；要按 `@ImageN/@VideoN` 自由分配用途、同时参考图片与多段视频，请用 `video_mode:"reference"`（全能参考）。桌面画布的视频生成节点已内置「全能参考」标签，可多选上传、点标签插入引用并重载恢复。
  - 异步任务架构（`/v1/videos` 创建任务 + `/v1/videos/{task_id}` 状态轮询）。
  - 内置媒体资源服务 `/v1/media/{filename}`，自动持久化存储生成的 MP4 / WebP 资源。
- ⚡ **真多账号并行并发（Multi-Account Parallel Execution）**
  - 基于 Chromium 原生 `Target.createBrowserContext` 隐身隔离容器，多任务在独立沙箱中并发执行。
  - 多账号同时生图、生视频、流式对话零互相阻塞，Cookie 与 Session 100% 隔离绝不串扰。
  - 内置智能账号冲突调度器，同账号自动互斥防踩踏，多账号自动并行跑满。
  - 可通过 `MUSE2API_CONCURRENCY` 随机器性能灵活调大并发上限（默认 2 并发）。
- 🔄 **多账号池与热连接亲和调度**
  - 支持导入无上限的 Muse 账号矩阵。
  - 基于热连接亲和（Warm-Tab Affinity）与 LRU 策略智能分发，兼顾 2 秒级极速响应与多号均衡消耗。
  - 遇到单号额度耗尽或会话异常时，自动标记并 0 秒无感故障转移至备用健康账号。
- 🛡️ **会话状态检测与云端 VM 保活**
  - 后台请求 `/api/session` 检查会话，并按需调用 `/api/hatch/vm/wake` 唤醒工作区；配置账号代理后，这些请求与浏览器使用同一出口。
  - 只保存上游实际返回的 Cookie 和到期时间，不会因检测成功而虚增有效期。上游未续签、会话被撤销或账号受限时，仍需在官网确认并重新导入。
  - 账号的 **登录会话（hatch_sess，约30天，One-Tap 可自动续成新的30天/90天）** 与 **工作区租约（hatch_vml，约48小时，/api/session 使用或保活时自动续租）** 是两条独立时钟。桌面账号池主徽标现在显示登录会话剩余天数（如「剩 30 天」），工作区租约单独列在副行；「剩 2 天」不再是登录会话有效期。
  - **账号池显示真实额度（2026-12-25）**：适配 Muse/Meta 实际简体设置面板「使用情况 → 免费版 → 周限额重置时间:12月29日 → 已使用 0% → 额外的使用额度 → 从不过期 → 已使用 0%(剩余 10 亿个词元)」。解析并展示真实计划、周已用/剩余百分比、重置日、额外额度余额与到期规则；旧缓存仅凭原始面板文本即可回填，不把「当前计划」占位符或未解析的 0% 当真实数据。`24h视频` 改为明确标注「本地24h视频」，因为它是本机成功调用计数而非上游视频剩余额度。真实刷新由 `POST /admin/accounts/{id}/quota`（界面仪表按钮）执行，并显示读取时间。
- 🌐 **账号独立 HTTP / SOCKS5 代理**
  - 每个账号可配置不同的 HTTP 或 SOCKS5 代理及认证信息，并发任务的浏览器上下文与会话请求按账号隔离；代理失败不会静默回退直连。
- 🌍 **全局用户代理（统一出口）**
  - 桌面端「设置与更新 → 全局网络代理（用户代理）」或 `.env` 的 `MUSE2API_USER_PROXY`（例如 `http://127.0.0.1:7897`，也接受直接填写 `127.0.0.1:7897`、`socks5://...`）。所有账号未单独指定代理时，Muse 请求、生成/对话 Chromium 上下文、远程参考素材下载、内嵌无痕登录浏览器以及 Fork 更新检查统一走该代理；账号独立代理优先。支持可选用户名/密码认证，API 不回显密码；代理失败不回退直连。
- 🧩 **配套 Chrome 一键导号扩展**
  - 无需手工 F12 抓包，点一下扩展图标即刻将当前浏览器登录态（含 `HttpOnly` 核心 Cookie 与真实过期时间）提取并安全推送至账号池。
- 🖥️ **现代化深色运维面板（Web Console）与实时在线热升级**
  - 内置开箱即用的 Web UI，支持实时查看服务健康度、账号池额度与状态、一键全池保活、任务进度回放、媒体库管理与在线接口调试。
  - 媒体库的视频列表仅懒加载 JPEG 缩略图，点击封面或「打开」才加载该视频，关闭预览即释放播放器。缩略图由 FFmpeg 按需生成，缓存在 `data/thumbnails/`，删除媒体时同步清理；旧视频无需重新生成。Docker 镜像已包含 FFmpeg，手动部署需安装 `ffmpeg`；缺少依赖或视频损坏时显示播放占位，不会回退为预加载原视频。
  - **仅跟随我的 Fork 更新**：版本检查与一键升级只访问 `PLFENG/muse2api`。检查只读；升级只做 `git fetch` + 校验提交 + `git merge --ff-only`，本地有未提交修改或仍有任务时拒绝覆盖。已移除原上游地址、运行时 push 与第三方 IP 回显检测。桌面端（`desktop/`）提供统一的自定义标题栏、Fluent UI 组件、Windows 任务栏与托盘集成。

---

## 🚀 极速部署

### 方式一：Docker Compose（推荐，一行命令开箱即用）

1. **克隆代码并进入目录**：
   ```bash
   git clone https://github.com/PLFENG/muse2api.git
   cd muse2api
   ```

2. **配置环境变量（可选）**：
   ```bash
   cp .env.example .env
   # 按需编辑 .env，建议修改 MUSE2API_KEY 为你自己的管理密钥
   ```

   Docker Compose 优先采用宿主环境或 `.env` 明确指定的 `MUSE2API_KEY`，请在同一处修改后重建容器。留空则在数据卷 `/app/data/muse2api.key` 自动生成并保存（默认对应宿主机 `./data/muse2api.key`，仅文件所有者可读写），在服务器本地查看。轮换自动密钥后旧密钥立即失效；请保留数据卷，不要把数据目录公开。

3. **启动容器**：
   ```bash
   docker compose up -d
   ```

4. **访问管理面板**：
   通过受信任的 HTTPS 地址或本机隧道打开 `/admin`，在面板粘贴密钥并保存。不要将密钥写入 URL。

---

### 方式二：裸机 / VPS 部署（Ubuntu / Debian）

1. **安装系统依赖与 Chromium**：
   ```bash
   sudo apt-get update
   sudo apt-get install -y chromium ffmpeg fonts-wqy-zenhei python3 python3-pip python3-venv
   ```

2. **配置 Python 虚拟环境**：
   ```bash
   cd /opt/muse2api
   python3 -m venv venv
   source venv/bin/activate
   pip install -r requirements.txt
   ```

3. **配置 systemd 服务**：
   ```bash
   sudo cp deploy/muse2api.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now muse2api
   ```

4. **Nginx 反向代理配置（重要：防止 502 超时与流式卡顿）**：
   如使用 Nginx / 宝塔 / 1Panel 反代，务必将 `proxy_read_timeout` 调大至 `600s` 并关闭 `proxy_buffering`（详见 `deploy/nginx.example.conf`）：
   ```nginx
   location / {
       proxy_pass http://127.0.0.1:18610;
       proxy_read_timeout 600s;      # 避免生图/视频耗时较长被 Nginx 报 502 Bad Gateway
       proxy_send_timeout 600s;
       proxy_buffering off;          # 保证 SSE 对话流式打字机 0 延迟吐字
       client_max_body_size 200M;    # 支持视频/音频等大参考素材上传
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
   }
   ```

### 小内存 VPS / 前置网关部署要点（Small VPS & front-key notes）

以下来自一台 2 vCPU / 2 GB 内存 VPS 上的实测（v1.6.12，systemd 裸机部署）。

- **服务只听 `127.0.0.1`，对外套一层独立的前置 key。** 管理接口和 `/v1` 共用 `MUSE2API_KEY`，发给下游就等于交出管理权。反代校验下游的前置 key，再换成内部 key 转发；只放 `/v1/*`，生成的媒体 `/v1/media/*` 免 key，其余一律 404。Caddy 示例（两把 key 从环境变量读，文件里不写密钥）：
  ```caddyfile
  api.example.com {
    @media {
      method GET HEAD
      path /v1/media/*
    }
    handle @media {
      reverse_proxy 127.0.0.1:18610
    }
    @authed {
      path /v1/*
      header Authorization "Bearer {$MUSE_FRONT_KEY}"
    }
    handle @authed {
      reverse_proxy 127.0.0.1:18610 {
        header_up Authorization "Bearer {$MUSE2API_KEY}"
        flush_interval -1
        transport http {
          read_timeout 720s
        }
      }
    }
    handle {
      respond 404
    }
  }
  ```
  管理页走 SSH 隧道：`ssh -L 18610:127.0.0.1:18610 <服务器>`，再开 `http://127.0.0.1:18610/admin`。
- **管理页不要用 `?key=` 打开。** 直接开 `/admin`，在页面的 API Key 输入框里粘贴即可（保存在本机浏览器）。带 `?key=` 的地址会原样写进 uvicorn 访问日志（journald / `docker logs`）、反代日志和浏览器历史。
- **参考图是本服务自己生成的媒体时，用 data URL 传。** 参考图 URL 只允许公网地址（防 SSRF），所以把 `http://127.0.0.1:18610/v1/media/xxx.webp` 或内网地址当 `image_url` 传给 `/v1/videos` 会被拒绝。先下载再转成 `data:image/webp;base64,...` 传；只有可信的单用户部署才考虑 `MUSE2API_REF_IMAGE_PRIVATE_FETCH=1`。
- **`POST /v1/images/tasks` 返回 HTTP 202 是正常受理**，按下文「v1.5.2」一节轮询；`POST /v1/videos` 返回 200 和 `status: queued`，同样轮询 `GET /v1/videos/{id}`。
- **并发要按账号数和内存定。** 没设置 `MUSE2API_CONCURRENCY` 时 `config.py` 的默认值是 8（`.env.example` 写的是 2）。每次对话或生成都要独占一个账号，所以只有一个账号时并发设多少都是串行，调大只会多占内存。2 GB 机器上服务（含 Chromium）空闲约 600 MB，对话 + 生图 + 文生视频一轮峰值约 870 MB：建议设为 `1`，加 swap，并在 systemd 里设 `OOMScoreAdjust=600`、`MemoryHigh=`（内存紧张时先回收、必要时先杀本服务，而不是 sshd 等关键进程）。
- **锁定版本部署时设 `MUSE2API_MANAGED_DEPLOYMENT=1`**：管理页的一键升级会拒绝执行（409），升级改为人工 `git checkout <commit>`、读 diff、重启。
- **`usage` 恒为 0**：muse.ai 网页不返回 token 数。需要计量时在网关侧按请求计数，或定期读 `POST /admin/accounts/{id}/quota` 的周额度百分比（约 8 秒，会占用生成锁，别频繁调）。

> English summary: bind to 127.0.0.1 and put a reverse proxy in front that checks a separate front key and swaps it for `MUSE2API_KEY` (the admin key); open `/admin` without `?key=` (it lands in access logs) and paste the key into the page; pass self-hosted reference images as data URLs (private/loopback URLs are rejected by design); `202` from `/v1/images/tasks` means accepted, poll it; with one account, concurrency > 1 only costs memory (code default is 8 when unset); set `MUSE2API_MANAGED_DEPLOYMENT=1` for pinned deployments; `usage` is always 0, meter elsewhere.

---

### 方式三：Windows 裸机部署（Win10 / Win11）

> 脚本本身只用 ASCII 字符，菜单与输出为英文，因此在任何语言的 Windows 控制台上都不会乱码；说明文字见本节。

1. **安装 Python 3.10+**：官网安装包，安装时勾选 *Add python.exe to PATH*。浏览器装 Chrome 或 Edge 其一即可，程序会自动探测（也可用 `MUSE2API_CHROMIUM` 指定路径）。

2. **创建虚拟环境并安装依赖**（CMD 或 PowerShell）：
   ```bat
   git clone https://github.com/PLFENG/muse2api.git
   cd muse2api
   python -m venv venv
   venv\Scripts\python.exe -m pip install -r requirements.txt
   copy .env.example .env
   ```

3. **用控制脚本启动（推荐）**：

   双击 `deploy\windows\muse2api.bat` 打开菜单，或带参数直接执行：

   ```bat
   deploy\windows\muse2api.bat start      :: 启动并在浏览器打开管理面板
   deploy\windows\muse2api.bat stop       :: 停止（含本实例浏览器残留清理）
   deploy\windows\muse2api.bat restart    :: 重启
   deploy\windows\muse2api.bat status     :: 查看状态（进程、归属、健康检查）
   ```

   `muse2api.bat` 只是包装器，实际逻辑在同目录的 `muse2api.ps1`（PowerShell 5.1，Windows 10 自带）。脚本会从 `.env` 读取 `MUSE2API_PORT`、`MUSE2API_CDP_PORT`、`MUSE2API_HOST`、`MUSE2API_PROFILE_ROOT`、`MUSE2API_KEY`，未配置时用默认值。

4. **手动命令行启动**（不使用脚本时）：
   ```bat
   venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 18610
   ```
   用 `venv\Scripts\pythonw.exe` 代替 `python.exe` 可避免控制台黑框（脚本默认就是这样启动的，日志写入仓库根目录 `server.log`）。

5. **访问管理面板**：`http://127.0.0.1:18610/admin`（脚本会自动带上 `?key=`）。

**进程归属规则**（脚本防止误杀他人进程）：

- 判断“本仓库的服务”时，要求监听该端口的进程命令行是 `uvicorn app:app` 且端口匹配，并且该进程或其祖先进程是本仓库 `venv\Scripts` 下的解释器（Windows 的 venv 解释器是启动器，真正的监听进程是它的子进程，因此按祖先链判断）。
- 端口被别的程序占用时，`start` 与 `stop` 都只报告占用者（PID / 进程名 / 路径 / 命令行）并退出，不会动它。
- 端口上跑着 muse2api 但不是本脚本启动的（例如你手动敲过命令），`stop` 会拒绝并提示；确认无误后可用 `muse2api.bat stop -Force`。
- 浏览器清理只匹配**同时**带有本实例 profile 完整路径与 `--remote-debugging-port=<本实例 CDP 端口>` 的进程，所以另一个 checkout 的实例、以及你自己的浏览器窗口都不会被牵连。

**多实例并存**：不同 checkout 若要同时运行，请给每个实例配置不同的 `MUSE2API_PORT` 与 `MUSE2API_CDP_PORT`，并各自指定独立的 `MUSE2API_PROFILE_ROOT`（默认值 `%USERPROFILE%\muse2api-profiles` 是共享的）。

**其它注意**：浏览器 profile 默认在 `%USERPROFILE%\muse2api-profiles`，浏览器相关报错时可整个删除后重试。账号导入扩展在 Edge 上同样可用（`edge://extensions` 开发者模式加载 `extension/` 目录）。

---

## 🧩 账号导入（Chrome 扩展 / 油猴脚本）

> **v1.6.6 用户请务必手动升级插件：Chrome/Edge 扩展最低 1.0.2，油猴脚本最低 1.1.2。**
> 服务端更新不会自动替换已加载的扩展。下载本 Release 的 ZIP，覆盖原扩展目录文件，在 chrome://extensions / edge://extensions 点击“重新加载”；不同个人资料分别升级。弹窗标题旁应显示 **v1.0.2**。
> [下载扩展 1.0.2](https://github.com/PLFENG/muse2api/releases/download/v1.6.6/muse2api-chrome-extension-v1.6.6.zip)。只有 hatch_sess 是导入必要项；hatch_vml 和 hatch_gw 缺失不能据此判定未登录。重新导入后再点击账号“测试”。
>
> **Manual extension upgrade required:** extension 1.0.2+ / userscript 1.1.2+. A server update does not upgrade unpacked extensions. Replace files in the original folder and click Reload, separately for every browser profile.

### 方式 A：Chrome / Edge 扩展
项目内置了专用 Chrome 导号扩展（目录位于 `extension/`），告别复杂的 F12 Cookie 提取：

1. 打开 Chrome / Edge 浏览器，访问 `chrome://extensions`，开启右上角的 **「开发者模式」**。
2. 点击 **「加载已解压的扩展程序」**，选择本项目中的 `extension` 目录。
3. 在该浏览器中登录 [muse.ai](https://muse.ai/) 至聊天主界面。
4. 点击浏览器右上角插件图标，填入你的服务地址（例如 `http://1.2.3.4:18610`）和 `MUSE2API_KEY`。
5. 点击 **「读取并导入」**，秒级同步入库！

### 方式 B：Tampermonkey 油猴脚本（跨浏览器免安装扩展）
对于不想开启开发者模式或使用 Firefox / Safari 的用户，推荐直接使用油猴脚本一键安装：

👉 **[⚡ 点击一键安装油猴脚本 (Raw UserJS)](https://raw.githubusercontent.com/PLFENG/muse2api/main/tools/muse2api_cookie_importer.user.js)**

1. 在浏览器安装 [Tampermonkey](https://www.tampermonkey.net/) 插件。
2. 点击上方 **「⚡ 点击一键安装油猴脚本」** 链接，Tampermonkey 将自动弹出安装窗口，点击「安装」即可（无需手动复制粘贴代码）。
3. 打开 [muse.ai](https://muse.ai/) 网页，右下角将出现 **「⚡」** 悬浮图标，点击即可展开配置面板并一键推送入库（亦支持自动复制剪贴板兜底）。

---

## 📖 API 调用示例

### 全局用户代理（用户代理设置）

适合“当前项目全部走代理”的本机场景（如 Clash Verge / Mihomo 的 `127.0.0.1:7897`）：

1. 桌面端 **设置与更新 → 全局网络代理（用户代理）**：在「代理地址」填 `127.0.0.1:7897`（或 `http://127.0.0.1:7897`、`socks5://127.0.0.1:7897`）；需要认证时再填用户名/密码；点击 **保存并生效**。
2. 或直接编辑项目本机 `.env`：`MUSE2API_USER_PROXY=http://127.0.0.1:7897`，重启后端/桌面端生效。
3. 留空保存或点 **关闭代理（直连）** 恢复直连。管理 API：`GET /admin/proxy`、`PUT /admin/proxy`，请求体示例 `{"server":"127.0.0.1:7897"}`（需 `Authorization: Bearer <MUSE2API_KEY>`；密码永不回显，地址/用户名不变时留空密码会保持已保存密码）。

**生效范围**：所有没有单独配置代理的账号的 Muse 会话续签 / 保活 / 额度查询 / VM 唤醒、Chromium 生成与对话页面、远程参考素材 URL 下载、桌面端内嵌无痕登录视图、Fork 更新检查（`git ls-remote/fetch` 与版本文件）。账号池中为该账号单独配置的代理优先于全局代理；本机回环（桌面端↔`127.0.0.1:18610` 后端↔CDP）不走代理。保存后运行时 `CFG.user_proxy` 立即更新，已打开页面在下次账号/代理检查时重建上下文；代理不可用时报错，不会静默回退直连。参考素材仍执行公网地址/重定向校验（经全局代理下载时同样逐跳校验）。

**存储与安全**：地址与可选认证信息保存在本机被 Git 忽略的 `.env`（`MUSE2API_USER_PROXY`），管理接口只返回地址、用户名与 `has_password`；支持 HTTP、SOCKS5、SOCKS5h 与 IPv4/IPv6 主机，SOCKS 通过本机短生命周期中继供 Chromium / requests 使用。全局代理设置与账号独立代理互不覆盖。

---

### 账号独立代理（按账号覆盖全局出口）

在账号池点击账号旁的 **代理 / Proxy**：

1. 选择 **指定代理 / Use a proxy**，直接粘贴完整链接，例如 `socks5://your-user:your-password@proxy.example.com:1080`。用户名和密码会自动解析；也可展开可选的手动认证项分开填写。
2. 立即点击 **测试连通性 / Test connection**，无需先保存或重新打开窗口。结果分别显示代理连通性、出口 IP 与 Muse 会话状态；测试不同的未保存配置不会改变账号已保存的代理、健康状态或代理检测记录；测试内容与已保存代理一致时会更新该代理的检测记录。确认后再点击 **保存 / Save**，下次请求生效。
3. 继续使用账号的 **测试 / Test** 按钮，确认浏览器能加载聊天输入框。会话验证成功不保证上游一定允许某次图片或视频生成。

支持 HTTP 代理端点（可选 Basic 认证）与 SOCKS5 代理端点（可选用户名/密码认证），例如 `http://proxy.example.com:8080`、`socks5://proxy.example.com:1080` 或 `socks5h://proxy.example.com:1080`。SOCKS5 的目标主机名经代理解析；HTTPS 网站照常支持。**HTTPS 代理端点、VLESS、VMess 与订阅链接暂不支持直接填写**；使用 Clash/Mihomo 等工具时，应填部署服务器可访问的 HTTP 或 SOCKS5 代理入口。`127.0.0.1:7890` 指的是部署服务器自身，不是导入 Cookie 的电脑。未单独配置代理的账号在配置了全局用户代理时走全局代理，否则保持原有直连行为。

聊天、生图、视频、浏览器下载、账号检测、额度查询、会话续签与 VM 唤醒优先使用账号代理。代理断线、认证失败或浏览器上下文创建失败会报告错误，**不会静默回退直连**。账号切换同时切换代理。外部参考图在账号选取前预取，继续执行公网地址、重定向与 DNS 重绑定防护；配置全局用户代理时远程参考素材经全局代理下载（不跟随账号独立代理），未配置全局代理时保持原有 DNS 固定直连策略。

账号忙碌时修改代理会返回 HTTP 409，请等待当前任务结束。修改后，下次请求会重建连接，不复用旧节点。代理连通性与账号会话是不同状态：HTTP 407、连接超时不会直接把 Cookie 标成失效；代理测试也不会覆盖账号已有的认证结果。

完整链接中的认证信息优先于手动认证字段；用户名或密码中的 `@`、`#`、`/` 等特殊字符应使用 URL 百分号编码。保存后地址规范化为不含认证信息的形式，重新打开不会回显密码。

代理密码与 Cookie 一起保存在本机 `data/accounts.json`，应保护此目录及备份。接口、日志和页面不回显密码。修改时地址与用户名不变，密码留空表示保留；改变地址或用户名时应重新输入认证密码。选择 **默认网络 / Default network** 或 **移除代理 / Remove proxy** 清除配置并恢复默认网络。

管理 API 示例（需鉴权）：

```http
PATCH /admin/accounts/{account_id}
Content-Type: application/json
Authorization: Bearer <MUSE2API_KEY>

{
  "proxy": {
    "server": "http://proxy.example.com:8080",
    "username": "your-proxy-user",
    "password": "your-proxy-password"
  }
}
```

省略 `proxy` 不修改设置；提交 `{"proxy": null}` 移除代理。`POST /admin/accounts` 也接受同一 `proxy` 对象，包括为本次批量导入设置相同代理。响应仅包含服务器、用户名和 `has_password`，不返回密码。

```http
POST /admin/accounts/{account_id}/proxy/test
Authorization: Bearer <MUSE2API_KEY>
```

不带请求体时测试已保存代理。要测试尚未保存的代理，发送 `Content-Type: application/json` 和 `{"proxy":{"server":"socks5://your-user:your-password@proxy.example.com:1080"}}`；`server` 同样支持完整 HTTP/SOCKS5h 链接，旧版分栏认证仍兼容。响应 `tested_saved_proxy=false` 表示测试内容不同于当前保存代理，账号保存内容不变；为 `true` 时会更新当前代理的检测记录。

从 1.6.8 升级后，之前未保存检测结果的账号需要重新点击一次“测试连通性”。空记录会显示“代理未测试”，完成实际检测后才显示“代理已连通”或“代理未通过”，不会自动将未知状态标成成功。

先测试再保存时，服务端可沿用当前进程内 5 分钟内的实测记录；必须是同一账号、相同节点与认证、相同登录 Cookie。改动配置、换 Cookie、过期或服务重启后不会沿用旧成功。只复用实际结果，测试失败不会被改成成功；这不代表账号浏览器或生成能力已验证。

该测试只通过所选代理访问 muse.ai 自己的会话接口来验证代理连通与会话，不调用任何第三方 IP 回显或遥测服务；返回的 `proxy_reachable`、`session_ok` 与 `workspace_status` 分别表示各层结果，`exit_ip` 为兼容旧前端保留但恒为 `null`。既无临时配置又无已保存代理时返回 400，账号忙碌时返回 409。此操作不生成内容，也不消耗图片/视频生成额度。

**English:** Each account can use its own HTTP proxy with optional Basic authentication or a SOCKS5 proxy with optional username/password authentication. Select **Use a proxy**, paste a full URL such as `socks5://your-user:your-password@proxy.example.com:1080`, and click **Test connection** immediately. Saving and reopening are not required. Tests of a different unsaved route leave the saved route, account health and saved test status unchanged. Testing the exact saved configuration updates its connectivity record; click **Save** separately to apply the route. Manual credential fields remain optional. Credentials in the URL take precedence; percent-encode special characters. Both `socks5://` and `socks5h://` proxy origins are accepted, and target hostnames are resolved by the proxy. HTTPS sites are supported; HTTPS proxy endpoints, VLESS/VMess and subscription URLs are not supported directly. The proxy address must be reachable from the deployment server. A proxy failure never falls back to direct access. Unconfigured accounts retain their existing network behavior. Active accounts cannot change proxies (HTTP 409); the next request recreates the context after a saved change. Keep the password blank only to preserve it with an unchanged server and username. Neither API responses nor logs expose it. Saving the exact configuration may adopt a server-observed result from the last five minutes in the same process, bound to the account, route, credentials and cookies. Changed/expired inputs never inherit success, and failed results remain failed. The test API accepts an optional `{"proxy":{"server":"socks5://your-user:your-password@proxy.example.com:1080"}}` body for a draft test; an empty body retains saved-proxy testing. The proxy test reports connectivity, egress IP and Muse session status separately; it does not prove generation capability or replace the account's browser test.

---

所有受保护接口均需在 Header 中携带：
```http
Authorization: Bearer <你的MUSE2API_KEY>
```
也支持 Anthropic 协议客户端常用的 `x-api-key: <你的MUSE2API_KEY>` 请求头。

### 1. 对话补全（Chat Completions）

```bash
curl -X POST "http://localhost:18610/v1/chat/completions" \
  -H "Authorization: Bearer m2a_your_secret_key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "muse-spark",
    "messages": [
      {"role": "user", "content": "写一首关于赛博朋克与霓虹夜雨的七言绝句"}
    ],
    "stream": false
  }'
```

### 1.1 Anthropic Messages API（`/v1/messages`）

提供 Anthropic `/v1/messages` 兼容端点，支持流式（SSE）与非流式返回，鉴权支持 `x-api-key` 或 `Authorization: Bearer` 请求头。

> **能力边界说明**：与 `/v1/responses` 一致，`/v1/messages` **仅支持纯文本对话，不支持结构化工具调用**。请求中的历史 `tool_use` / `tool_result` 内容块仅会被扁平化为纯文本上下文，不会处理 `tools` 定义，输出也固定返回纯文本块（`text` / `text_delta`）与 `stop_reason: "end_turn"`。因此**不适用于依赖结构化 `tool_use` 闭环的 Agent 场景**（如 Claude Code / Cursor Agent 的工具执行流程），仅适合纯文本对话场景。

```bash
curl -X POST "http://localhost:18610/v1/messages" \
  -H "x-api-key: m2a_your_secret_key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "claude-sonnet-4",
    "max_tokens": 1024,
    "messages": [
      {"role": "user", "content": "用三句话介绍 FastAPI"}
    ],
    "stream": false
  }'
```

离线回归检查（无需真实账号与网络）：

```bash
python tests/test_anthropic_messages.py
```

### 2. 文生图（Image Generation）

```bash
curl -X POST "http://localhost:18610/v1/images/generations" \
  -H "Authorization: Bearer m2a_your_secret_key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "muse-image",
    "prompt": "一只穿着反重力宇航服的机械柴犬，电影级光影，8k分辨率",
    "size": "16:9",
    "response_format": "url"
  }'
```

**响应示例**：
```json
{
  "created": 1790148495,
  "data": [
    {
      "revised_prompt": "一只穿着反重力宇航服的机械柴犬，电影级光影，8k分辨率",
      "url": "http://localhost:18610/v1/media/img_abc123.webp",
      "kind": "image",
      "bytes": 54210
    }
  ]
}
```

多图参考使用 `images` 数组（最多 10 个素材；单个不超过 40 MiB、合计不超过 100 MiB，详见下方「参考素材」）；服务会按数组顺序逐张上传，并在全部附件得到网页确认后才发送提示词。`images` 不可与 `image` / `reference_image` 等旧版单图字段混用：

```bash
curl -X POST "http://localhost:18610/v1/images/generations" \
  -H "Authorization: Bearer m2a_your_secret_key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "muse-image",
    "prompt": "结合第一张图的主体与第二张图的配色生成海报",
    "images": [
      {"url": "https://example.com/subject.png"},
      {"url": "https://example.com/style.png"}
    ],
    "response_format": "url"
  }'
```

`/v1/images/edits` 的 multipart 请求可以重复提交同名的 `image` 字段：

```bash
curl -X POST "http://localhost:18610/v1/images/edits" \
  -H "Authorization: Bearer m2a_your_secret_key" \
  -F "prompt=结合两张参考图生成一张新图" \
  -F "image=@subject.png" \
  -F "image=@style.png"
```

**批量生成（`n`，1–8，默认1）**：`/v1/images/generations`、`/v1/images/edits`（JSON 或上面的 multipart 形式）与异步任务接口 `/v1/images/tasks` 都接受 `n`。批量表示**同一提示词/同一组参考图连续生成 N 张独立变体**，逐张消耗账号额度；不是把一张图复制 N 份，也不支持在一个请求里为每张写不同提示词。

```bash
# 异步批量：受理即返回 task id；轮询 GET /v1/images/tasks/{id} 直到 completed
curl -X POST "http://localhost:18610/v1/images/tasks" \
  -H "Authorization: Bearer m2a_your_secret_key" -H "Content-Type: application/json" \
  -d '{"model":"muse-image-2.0","prompt":"两只透明玻璃杯，清晨侧逆光，浅蓝背景","size":"1:1","resolution":"2K","n":2}'

# 图生图批量：同一张参考原图 + 编辑提示词生成两张；size=auto 跟随参考图比例，2K 把长边提到2048
curl -X POST "http://localhost:18610/v1/images/edits" \
  -H "Authorization: Bearer m2a_your_secret_key" -H "Content-Type: application/json" \
  -d '{"prompt":"把背景改成温暖的日落橙色，保留主体与构图","images":["data:image/png;base64,...."],"size":"auto","resolution":"2K","clean_output":false,"n":2,"async":true}'
```

批量完成时任务与 `data[]` 形如：`{"status":"completed","progress":100,"n":2,"completed_count":2,"failed_count":0,"skipped_count":0,"partial":false,"images":[{"index":0,"url":"/v1/media/a.webp","width":2048,"height":2048},{"index":1,"url":"/v1/media/b.webp","width":2048,"height":2048}],"data":[{"url":"/v1/media/a.webp","size":"2048x2048","width":2048,"height":2048},{"url":"/v1/media/b.webp","size":"2048x2048","width":2048,"height":2048}]}`。中途某张失败会停止剩余未开始项、保留已成功成片，父任务仍 `completed` 且 `partial:true`，看 `failures[]/errors[]/skipped_count`；全部失败才 `status:"failed"`。同步调用（不带 `async:true`）且 `n>1` 时直接在一次响应里返回 `data[]` 全部结果（耗时随张数增加，建议客户端用异步任务接口）。`n` 超出 1–8 或非整数会被拒绝，不会创建任务或消耗额度。桌面端上述流程已接入画布图像节点的「批量张数」下拉，见 [`desktop/README.md`](desktop/README.md) 与 [`docs/design/FLOW_CANVAS.md`](docs/design/FLOW_CANVAS.md) §5.6。

**带参考图的文案/商品保真（`clean_output` 冲突收口）**：`clean_output=true` 只表示希望纯净画面，不再无条件覆盖用户的明确要求。提示词里有「加文案 / 标题 / 标语 / 排版 / 卖点 / Logo / 文字」等非否定意图时，绝对去字自动停用，仍可保留海报文字与商品包装标签；没有文案需求时纯净输出生效，但只针对叠加在画面上的水印、签名、角标和广告字样，包装印刷信息属于商品细节不得被抹白。任务是 `clean_output:true` 但被自动停用时，回执为 `clean_output_effective:false, clean_output_copy_intent:true, clean_output_reason:"copy_requested_conflict"`；显式 `clean_output:false` 为 `reason:"clean_output_off"`；只要没传参考图则 `reason:"no_image_reference"`。异步任务完成后 `GET /v1/images/tasks/{id}` 与同步 `/v1/images/generations`、`/v1/images/edits` 响应顶层都带这些字段。模型仍是生成式重绘，包装小字可能有生成近似；但不再把包装标签当作水印整块抹成空白。

### 3. 文生视频 / 图生视频 / 视频生视频（Videos）

- **第一步：创建生成任务**
  ```bash
  curl -X POST "http://localhost:18610/v1/videos" \
    -H "Authorization: Bearer m2a_your_secret_key" \
    -H "Content-Type: application/json" \
    -d '{
      "prompt": "金色的枫叶在微风中轻盈飘落，阳光穿透树梢",
      "duration": 20,
      "aspect_ratio": "16:9"
    }'
  ```
  返回任务 ID：`{"id": "task_xyz789", "status": "queued"}`

  - `duration`：4–30 秒（Muse Video 2 单段上限 30 秒，超出自动收紧到边界；官方建议约 10 秒质量最好，13–29 秒一条出比拆段效果好）。
  - `aspect_ratio`（或 `size`）：`21:9` / `16:9` / `4:3` / `1:1` / `3:4` / `9:16`，`1280x720` 这类像素尺寸按最接近的比例处理。
  - `model`：`muse-video` 或 `muse-video-2.0`（同一条网页通道）。

  多图参考视频在同一个请求中使用有序的 `images` 数组（参考视频 / 音频见下方「参考素材」一节）；提示词里可以用 `@Image1`、`@Image2` 指代第几张图：
  ```bash
  curl -X POST "http://localhost:18610/v1/videos" \
    -H "Authorization: Bearer m2a_your_secret_key" \
    -H "Content-Type: application/json" \
    -d '{
      "prompt": "@Image1 的主体在 @Image2 的场景与配色中运动",
      "images": [
        {"url": "https://example.com/start.png"},
        {"url": "https://example.com/style.png"}
      ],
      "duration": 6,
      "size": "16:9"
    }'
  ```

- **第二步：轮询任务进度**
  ```bash
  curl "http://localhost:18610/v1/videos/task_xyz789" \
    -H "Authorization: Bearer m2a_your_secret_key"
  ```
  完成时返回：
  ```json
  {
    "id": "task_xyz789",
    "status": "succeeded",
    "progress": 100,
    "result": {
      "url": "http://localhost:18610/v1/media/vid_xyz789.mp4"
    }
  }
  ```

- **第三步：取回成片（OpenAI Videos 兼容）**
  ```bash
  curl -L "http://localhost:18610/v1/videos/task_xyz789/content" \
    -H "Authorization: Bearer m2a_your_secret_key" -o out.mp4
  ```
  返回 `video/mp4` 文件流，支持 `HEAD` 与 `Range`（可边下边播）。OpenAI Videos 客户端、
  New API / One API 这类网关在拿不到上游直链时会退回请求这个地址；有这个路由之后网关
  可以直接代理成片，不会再把结果地址写成它自己的 `/content`（那会形成代理回环，取片恒
  返回 `410 Artifact content is no longer available`）。

---

## 🎞️ 参考素材：图片 / 视频 / 音频 / 文档

生图、图像编辑、图片任务与视频接口都可以附带参考素材，限制与 muse.ai 网页端一致：

| 项目 | 限制 |
|---|---|
| 数量 | 每次最多 10 个（所有字段合计） |
| 单个大小 | 40 MiB；合计 100 MiB |
| 图片 | jpg / png / gif / webp / heic / heif / avif |
| 视频 | mp4 / mov / webm / 3gp，时长不超过 120 秒（mp4/mov 会预先校验） |
| 音频 | mp3 / wav / m4a / ogg / flac / aac / opus |
| 文档 | pdf / doc / docx |

- JSON 字段：`images`（可混放任意素材）、`videos`、`audios`、`files`，按此顺序依次上传；每项可以是 URL、Data URL、Base64，或 `{"url": ...}` / `{"video_url": ...}` / `{"audio_url": ...}` 对象。
- 类型取 Data URL / 响应头 / multipart 声明的 MIME；声明为空或 `application/octet-stream` 时按文件头识别。
- `/v1/images/edits` 的 multipart 可重复提交 `image`、`video`、`audio`、`file` 字段。
- 视频任务若第一个素材是图片，以它作为主要起始画面；成品绝不会是本次上传的素材本身（按内容哈希排除）。
- 提示词可用官方写法 `@Image1` / `@Video1` / `@Audio1`（按类型、按上传顺序编号），旧写法 `[图1]` / `[视频1]` / `[音频1]` 同样可用。
- `/v1/videos` 的 `video_mode`：`edit` = 按要求修改参考视频、不续拍（参考视频自动排到第一个附件）；`extend` = 接着参考视频结尾往下拍；`reference`（别名 `omni` / `universal` / `全能参考` / `参考生成`）= **全能参考**，把本次上传的多张参考图、多段参考视频及音频/文档按用户提示自由组合成全新视频，至少需一份参考素材，不重排附件、不默认续拍/编辑原片；不填时按提示词理解。
- 桌面画布的视频节点已接入这些模式：「图生视频」把参考图当首帧；「视频生视频」可选「编辑原片」或「结尾续拍」，画幅跟随原片；**「全能参考」**可混合上传/接入多张参考图与多段参考视频，点击缩略图上的 `@ImageN/@VideoN` 插入提示词，自主选择成片时长与画幅，详见 [`desktop/README.md`](desktop/README.md)、[`docs/design/VIDEO_TO_VIDEO_PROTOCOL.md`](docs/design/VIDEO_TO_VIDEO_PROTOCOL.md) 与 [`docs/design/OMNI_REFERENCE_PROTOCOL.md`](docs/design/OMNI_REFERENCE_PROTOCOL.md)。

```bash
curl -X POST "http://localhost:18610/v1/videos"   -H "Authorization: Bearer m2a_your_secret_key"   -H "Content-Type: application/json"   -d '{
    "prompt": "把 @Video1 里跳舞的女人换成 @Image1 里的男孩，动作和场景不变",
    "videos": [{"url": "https://example.com/dance.mp4"}],
    "images": [{"url": "https://example.com/boy.jpg"}],
    "video_mode": "edit",
    "duration": 5,
    "aspect_ratio": "9:16"
  }'
```

```bash
curl -X POST "http://localhost:18610/v1/videos"   -H "Authorization: Bearer m2a_your_secret_key"   -H "Content-Type: application/json"   -d '{
    "prompt": "参考视频的运镜节奏，配合音频的情绪，生成一段新的城市夜景",
    "videos": [{"url": "https://example.com/ref.mp4"}],
    "audios": [{"url": "https://example.com/bgm.mp3"}],
    "duration": 8,
    "size": "16:9"
  }'
```

Nginx 反代需把 `client_max_body_size` 调到 200M 左右，否则大素材会被 413 拒绝。

---

## ⚙️ 环境变量配置一览

| 变量名 | 默认值 | 作用与说明 |
|---|---|---|
| `MUSE2API_KEY` | 自动生成 | 管理控制台与 API 鉴权密钥（以 `m2a_` 开头） |
| `MUSE2API_HOST` | `127.0.0.1` | 监听 IP（Docker 内建议 `0.0.0.0`） |
| `MUSE2API_PORT` | `18610` | 服务运行端口 |
| `MUSE2API_PUBLIC_BASE` | `空` | 对外完整 URL 前缀，留空时前端自动识别访问来源 |
| `MUSE2API_CHROMIUM` | `chromium` | 浏览器可执行程序完整路径 |
| `MUSE2API_CDP_PORT` | `19210` | 内部 CDP 调试通信端口 |
| `MUSE2API_CONCURRENCY` | `2` | 最大并发生成任务数（支持随服务器资源自由调高，默认 2） |
| `MUSE2API_IMAGE_TIMEOUT` | `240` | 生图超时上限（秒） |
| `MUSE2API_VIDEO_TIMEOUT` | `600` | 生视频超时上限（秒） |
| `MUSE2API_CHAT_TIMEOUT` | `300` | 对话生成超时上限（秒） |
| `MUSE2API_BUSY_RETRIES` | `3` | muse.ai 回复“视频/图片服务过载、503、暂时不可用”时额外重试的次数（0 = 不重试）；拒绝生成、地区不支持、额度不足不重试 |
| `MUSE2API_BUSY_RETRY_DELAY` | `20` | 上述重试前的等待秒数 |
| `MUSE2API_BUSY_RETRY_MIN_REMAINING` | `180` | 剩余生成时限少于该秒数（加等待时间）时不再重试，直接返回失败 |
| `MUSE2API_VIDEO_HEDGE` | `1` | muse.ai 最近出现过“过载/503”时，视频同时在 2 个空闲账号上生成，先出片者为准，另一路立即取消；设为 `0` 关闭。只影响视频，且要求至少 2 个空闲账号和 1 个空闲并发槽位 |
| `MUSE2API_VIDEO_HEDGE_WINDOW` | `1200` | 最近一次过载回复后多少秒内保持并行模式（重启后会从最近的任务记录恢复） |
| `MUSE2API_VIDEO_HEDGE_LEASE_TIMEOUT` | `5` | 第二路等待空闲账号的最长秒数，等不到就只跑一路 |
| `MUSE2API_REF_IMAGE_LOCAL_FILES` | `0` | 默认禁止读取服务器本地路径；仅可信单用户部署可显式设为 `1` 恢复 |
| `MUSE2API_REF_IMAGE_PRIVATE_FETCH` | `0` | 默认仅允许公网 URL，并逐跳检查 DNS/重定向、固定已检查 IP、不使用环境代理；显式设为 `1` 才允许私网/本机 URL |
| `MUSE2API_ESTIMATE_USAGE` | `0` | 对话接口（chat / responses / messages）的 `usage` 默认全 0（muse.ai 网页不给 token 数）；设为 `1` 时按字符粗估（CJK 每字 1，其余每 4 字符 1），并加响应头 `X-Muse2api-Usage: estimated`。只是估算，不是上游计量 |

两个开关默认均为 `0`：所有生图、图像编辑、图片任务及视频接口都禁止服务器本地路径和私网/本机 URL。Data URL、有效 Base64 和公网 URL 正常使用。只有确认调用方可信且确有需要时，才显式设为 `1` 恢复对应旧能力。
策略拒绝、下载失败、MIME 或大小不合规都会在提交任务前返回 HTTP 400，不会创建一个随后才失败的后台任务。

参考图安全回归检查（模拟 DNS 和 HTTP，无真实网络或账号）：

```bash
python tests/test_ref_image_safety.py
```

管理后台前端源码位于 `web/` 目录（零 Node 依赖），修改后台页面后请使用标准库脚本重新构建单文件 `admin.html` 并校验一致性：

```bash
python3 tools/build_admin.py
python3 tools/build_admin.py --check
```

---

## 🔒 安全与隐私声明

- **零数据外泄**：本软件全部数据（包括账号凭据、任务队列、媒体文件）均持久化在本地 `data/` 目录中，不依赖任何第三方遥测或外部中转服务。
- **开源合规**：本项目仅供技术交流、系统自动化运维研究与自动化测试。请勿将本项目用于违反 Meta 平台服务条款或任何国家法律法规之用途。

---

## 👥 贡献者致谢 (Contributors)

<p align="center">
  <a href="https://github.com/PLFENG/muse2api/graphs/contributors">
    <img src="web/contributors.svg" width="100%" alt="MUSE2API All 34 Contributors" />
  </a>
</p>

感谢以下开发者对 MUSE2API 的代码贡献、问题定位与功能优化（按合入顺序排列）：

- <img src="https://avatars.githubusercontent.com/u/99266074?s=48&v=4" width="20" height="20" align="absmiddle" alt="@cpt-kenvie" /> **[@cpt-kenvie](https://github.com/cpt-kenvie)** (PR [#2](https://github.com/PLFENG/muse2api/pull/2)) —— 修复 Docker Compose 读取 `.env` 环境变量与示例配置覆盖问题
- <img src="https://avatars.githubusercontent.com/u/98939852?s=48&v=4" width="20" height="20" align="absmiddle" alt="@djs-91" /> **[@djs-91](https://github.com/djs-91)** (PR [#9](https://github.com/PLFENG/muse2api/pull/9)) —— 修复未配置 `MUSE2API_PUBLIC_BASE` 时 Base URL 坍缩导致管理页地址解析异常
- <img src="https://avatars.githubusercontent.com/u/59594712?s=48&v=4" width="20" height="20" align="absmiddle" alt="@toby-bridges" /> **[@toby-bridges](https://github.com/toby-bridges)** (PR [#8](https://github.com/PLFENG/muse2api/pull/8)) —— 适配 muse.ai 现网中文 UI、修复附件上传确认与 Stop 状态误判、强化视频成品与封面防误选
- <img src="https://avatars.githubusercontent.com/u/124897774?s=48&v=4" width="20" height="20" align="absmiddle" alt="@LF2023" /> **[@LF2023](https://github.com/LF2023)** (PR [#18](https://github.com/PLFENG/muse2api/pull/18)) —— 修复视频生成仅凭 tid 命中封面静帧问题，规范预期匹配与防误选机制
- <img src="https://avatars.githubusercontent.com/u/66822162?s=48&v=4" width="20" height="20" align="absmiddle" alt="@wuliaolaozi" /> **[@wuliaolaozi](https://github.com/wuliaolaozi)** (PR [#27](https://github.com/PLFENG/muse2api/pull/27)) —— 适配中英文额度查询，修复额度读取与管理页错误提示
- <img src="https://avatars.githubusercontent.com/u/43057312?s=48&v=4" width="20" height="20" align="absmiddle" alt="@CarloCPP" /> **[@CarloCPP](https://github.com/CarloCPP)** (PR [#6](https://github.com/PLFENG/muse2api/pull/6), [#26](https://github.com/PLFENG/muse2api/pull/26)) —— 贡献 Tampermonkey 油猴一键导号脚本、放宽必要 Cookie 校验至 session 凭证与一键安装
- <img src="https://avatars.githubusercontent.com/u/7593131?s=48&v=4" width="20" height="20" align="absmiddle" alt="@gr219" /> **[@gr219](https://github.com/gr219)** (PR [#31](https://github.com/PLFENG/muse2api/pull/31)) —— 为管理后台及 Chrome 扩展提供中英文国际化双语动态切换支持
- <img src="https://avatars.githubusercontent.com/u/169969531?s=48&v=4" width="20" height="20" align="absmiddle" alt="@Yeadon8888" /> **[@Yeadon8888](https://github.com/Yeadon8888)** (PR [#32](https://github.com/PLFENG/muse2api/pull/32), [#60](https://github.com/PLFENG/muse2api/pull/60)) —— 增加有序多参考图生图/编辑/图生视频支持，保留未分配会话响应中的 Cookie 轮换
- <img src="https://avatars.githubusercontent.com/u/36265525?s=48&v=4" width="20" height="20" align="absmiddle" alt="@pandalaohe" /> **[@pandalaohe](https://github.com/pandalaohe)** (PR [#24](https://github.com/PLFENG/muse2api/pull/24)) —— 提供参考图本地文件与私网 URL 安全策略、重定向复查和 DNS 重绑定防护
- <img src="https://avatars.githubusercontent.com/u/74436633?s=48&v=4" width="20" height="20" align="absmiddle" alt="@QuartzWarrior" /> **[@QuartzWarrior](https://github.com/QuartzWarrior)** (PR [#25](https://github.com/PLFENG/muse2api/pull/25)) —— 贡献账号独立 HTTP 代理基础、认证转接、配置界面与隔离回归测试
- <img src="https://avatars.githubusercontent.com/u/205754028?s=48&v=4" width="20" height="20" align="absmiddle" alt="@Roins-hub" /> **[@Roins-hub](https://github.com/Roins-hub)** (PR [#40](https://github.com/PLFENG/muse2api/pull/40)) —— 新版 Muse 输入区兼容、视频/音频/文档参考素材支持
- <img src="https://avatars.githubusercontent.com/u/48200602?s=48&v=4" width="20" height="20" align="absmiddle" alt="@WXJJ0520" /> **[@WXJJ0520](https://github.com/WXJJ0520)** (PR [#48](https://github.com/PLFENG/muse2api/pull/48)) —— 限定当前输入区域的发送按钮，修复侧栏历史误匹配并增加真实 Chromium 回归
- <img src="https://avatars.githubusercontent.com/u/60731384?s=48&v=4" width="20" height="20" align="absmiddle" alt="@ALight777" /> **[@ALight777](https://github.com/ALight777)** (PR [#51](https://github.com/PLFENG/muse2api/pull/51), [#55](https://github.com/PLFENG/muse2api/pull/55), [#57](https://github.com/PLFENG/muse2api/pull/57), [#58](https://github.com/PLFENG/muse2api/pull/58)) —— 当前窗口 Cookie 存储区隔离、独立排队预算、真实版本报告与只读更新检查、视频缩略图
- <img src="https://avatars.githubusercontent.com/u/114595163?s=48&v=4" width="20" height="20" align="absmiddle" alt="@Aster110" /> **[@Aster110](https://github.com/Aster110)** (PR [#66](https://github.com/PLFENG/muse2api/pull/66), [#67](https://github.com/PLFENG/muse2api/pull/67)) —— 补充小内存 VPS 与前置双 Key 网关部署要点，新增可选的对话用量估算（`MUSE2API_ESTIMATE_USAGE`）及离线单测
- <img src="https://avatars.githubusercontent.com/u/33584939?s=48&v=4" width="20" height="20" align="absmiddle" alt="@hikenshi" /> **[@hikenshi](https://github.com/hikenshi)** (Issue [#68](https://github.com/PLFENG/muse2api/issues/68)) —— 排查并定位 Docker 环境下 Chromium / `chrome_crashpad` 僵尸进程累积问题并提供根因修复方案
- <img src="https://avatars.githubusercontent.com/u/291273753?s=48&v=4" width="20" height="20" align="absmiddle" alt="@The-Roundtable-king" /> **[@The-Roundtable-king](https://github.com/The-Roundtable-king)** (PR [#65](https://github.com/PLFENG/muse2api/pull/65)) —— 新增 Anthropic `/v1/messages` 纯文本对话兼容端点、`x-api-key` 鉴权与离线回归测试
- <img src="https://avatars.githubusercontent.com/u/97792708?s=48&v=4" width="20" height="20" align="absmiddle" alt="@mianfeikejiwl" /> **[@mianfeikejiwl](https://github.com/mianfeikejiwl)** (PR [#72](https://github.com/PLFENG/muse2api/pull/72)) —— 新增 OpenAI Videos 兼容的 `GET`/`HEAD /v1/videos/{task_id}/content` 取片路由，解决网关代理回环 410 问题
- <img src="https://avatars.githubusercontent.com/u/28707029?s=48&v=4" width="20" height="20" align="absmiddle" alt="@camelys624" /> **[@camelys624](https://github.com/camelys624)** (PR [#74](https://github.com/PLFENG/muse2api/pull/74)) —— 重构管理后台信息架构与 UI/UX（侧边栏导航、系统设置页、任务与媒体库筛选分页、账号 Toggle 与折叠操作菜单），并引入零依赖 `web/` 模块化构建脚本
- <img src="https://avatars.githubusercontent.com/u/78256338?s=48&v=4" width="20" height="20" align="absmiddle" alt="@miaocell" /> **[@miaocell](https://github.com/miaocell)** (PR [#59](https://github.com/PLFENG/muse2api/pull/59)) —— 新增 Windows 10/11 裸机部署文档与 `deploy/windows` 一键启停控制脚本（严格校验进程归属与独立 Profile）
- <img src="https://avatars.githubusercontent.com/u/194059172?s=48&v=4" width="20" height="20" align="absmiddle" alt="@qingxingLi" /> **[@qingxingLi](https://github.com/qingxingLi)** (PR [#77](https://github.com/PLFENG/muse2api/pull/77)) —— 为 `/v1/chat/completions` 与 `/v1/responses` 增加 `image_url` / `input_image` 多模态图片上传与离线回归测试
- <img src="https://avatars.githubusercontent.com/u/206566255?s=48&v=4" width="20" height="20" align="absmiddle" alt="@PIRLO0204" /> **[@PIRLO0204](https://github.com/PIRLO0204)** (PR [#79](https://github.com/PLFENG/muse2api/pull/79)) —— 修复中文首帧生成回复在视频附件延迟挂载前被误判为纯文字拒答的问题
- <img src="https://avatars.githubusercontent.com/u/62228193?s=48&v=4" width="20" height="20" align="absmiddle" alt="@falser101" /> **[@falser101](https://github.com/falser101)** (PR [#86](https://github.com/PLFENG/muse2api/pull/86))、**[@EvanYan1024](https://github.com/EvanYan1024)** (PR [#80](https://github.com/PLFENG/muse2api/pull/80), [#92](https://github.com/PLFENG/muse2api/pull/92))、**[@hhui0001](https://github.com/hhui0001)** (PR [#83](https://github.com/PLFENG/muse2api/pull/83)) —— 适配 muse.ai 视频懒加载封面查看器取流与内置通道自动确认；贡献两段式状态气泡识别、7 天视频额度冷却与全池冷却 503 快败、参考图 8 MiB 内联预算预压缩、丢附件 30s 兜底及异代理送达换号
- <img src="https://avatars.githubusercontent.com/u/18278604?s=48&v=4" width="20" height="20" align="absmiddle" alt="@joslynSmall" /> **[@joslynSmall](https://github.com/joslynSmall)** (Issue [#84](https://github.com/PLFENG/muse2api/issues/84)) —— 定位并提供 `ensure_page` 弱网单次导航卡住时的两阶段自动重导航方案
- <img src="https://avatars.githubusercontent.com/u/3941038?s=48&v=4" width="20" height="20" align="absmiddle" alt="@breakplus" /> **[@breakplus](https://github.com/breakplus)** (Issue [#85](https://github.com/PLFENG/muse2api/issues/85)) —— 定位并提供助手后台检索/多阶段输出在 5 秒停顿后提前截断 `chat_stream` 的修复方案
- <img src="https://avatars.githubusercontent.com/u/65352820?s=48&v=4" width="20" height="20" align="absmiddle" alt="@p369349074" /> **[@p369349074](https://github.com/p369349074)** (PR [#87](https://github.com/PLFENG/muse2api/pull/87), [#88](https://github.com/PLFENG/muse2api/pull/88)) —— 修复镜像托管部署同版本提交差异误报升级、公开更新检查误置登录态及粘贴 API Key 验真交互问题
- <img src="https://avatars.githubusercontent.com/u/191546630?s=48&v=4" width="20" height="20" align="absmiddle" alt="@laolaoshiren" /> **[@laolaoshiren](https://github.com/laolaoshiren)** (PR [#89](https://github.com/PLFENG/muse2api/pull/89)) —— 贡献滚动 24h 视频额度耗尽检测、账号级动态冷却、24h 视频均衡选号与任务内无缝换号机制
- <img src="https://avatars.githubusercontent.com/u/46592377?s=48&v=4" width="20" height="20" align="absmiddle" alt="@puyujian" /> **[@puyujian](https://github.com/puyujian)** (PR [#95](https://github.com/PLFENG/muse2api/pull/95)) —— 贡献两段式生成中状态语区分、Muse Video 2 服务端错误识别与单账号风控/定时任务异常自动换号
- <img src="https://avatars.githubusercontent.com/u/7278262?s=48&v=4" width="20" height="20" align="absmiddle" alt="@blueslmj" /> **[@blueslmj](https://github.com/blueslmj)** (PR [#97](https://github.com/PLFENG/muse2api/pull/97)) —— 贡献每周视频生成上限话术识别、拒答分支前置额度拦截与自动换号机制
- <img src="https://avatars.githubusercontent.com/u/142058098?s=48&v=4" width="20" height="20" align="absmiddle" alt="@aier2023" /> **[@aier2023](https://github.com/aier2023)** (Issue [#98](https://github.com/PLFENG/muse2api/issues/98)) —— 排查并提供视频生成过渡确认气泡被提前误判为拒答的实测定位与修复验证
- <img src="https://avatars.githubusercontent.com/u/133436357?s=48&v=4" width="20" height="20" align="absmiddle" alt="@shixiawuheng" /> **[@shixiawuheng](https://github.com/shixiawuheng)** (Issue [#99](https://github.com/PLFENG/muse2api/issues/99)) —— 提出并梳理更新链路独立 GitHub 加速前缀、代理隔离与私有 Token 防外泄方案

欢迎大家提交 PR 与 Issue，共同把项目打磨得更强更好用！

---

## 📄 开源许可证

本项目基于 [MIT License](LICENSE) 开源发布。

## 媒体选择回归测试

修复上传参考图被误判为生成结果、下载过程被页面其他媒体覆盖的问题。
测试使用独立临时 Chromium profile 和本地合成 DOM，不访问 Muse、不读取账号、不会消耗生成额度。
安装项目依赖和 Chromium 后，从仓库根目录运行：

```bash
python tests/test_media_selection.py
```

如浏览器不在 PATH，可设置 `MUSE2API_CHROMIUM` 为可执行文件路径。
覆盖上传预览排除、结果去重、历史附件排除、精确来源下载、视频来源保持、
禁止全局下载回退，以及参考图读取失败时中止。最终图片编辑效果仍需通过真实接口验收。
