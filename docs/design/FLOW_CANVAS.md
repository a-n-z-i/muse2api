# Muse2API Studio · Flow Canvas v2（创作画布）设计规范

> 版本：**v3.0** · 2026-12-27（v2 从 0 重写于 2026-12-24；v2.1 修复输出预览缺失与图生图参数不生效；v2.2 图片输出分辨率改为可按像素设置；v2.3 画布缩放发虚修复 + 文生图/图生图批量生成；v2.4 批量参考图保真修复 + 画布视频生视频；v2.4.1 新增「视频素材」输入节点；v2.4.2 曾误移除画布「结尾续拍」；v2.4.3 已恢复并保留编辑原片/结尾续拍双模式；v2.4.4 修复视频生视频漏发参考图，支持参考图+参考视频混合送入；v2.5.0 视频生成新增「全能参考」：可一次上传多张参考图+多段参考视频，按 @ImageN/@VideoN 自由引用创作新视频；v2.6.0 图片素材补齐可见的替换/移除，提示词输入 @ 自动列出已上传图片/视频，选中显示可读名称、提交时才转换为 @ImageN/@VideoN）
> 状态：**PASS**（实现已落盘，类型检查 / 构建 / 后端真实 ffmpeg 后处理测试 / 真实 Electron 端到端 / 重新打包 / 打包版实测全部通过）
>
> **v3.0 当前版本新增（2026-12-27）**：多图参考输入放在「图片素材」节点（一次多选/追加、网格缩略、整组经一条橙线输出），图像生成节点只显示紧凑来源/张数不再堆叠托盘；图像提示词≥2张改用【多图参考要求】+附件对照。后端任务增加真实观测阶段，画布自适应亚秒轮询、批量图片逐张实时显示、视频阶段进度条/状态/秒数同步；任务中心同样显示。结果与输出预览改宽高auto+contain消除视频cover裁切与比例异常，结果卡/预览/任务中心新增原始文件下载；全局补充 responsive/flex/grid/container-query 混合布局与对话框/表格自适应。完整证据、阶段表与边界见 [`MULTI_IMAGE_PROGRESS_V3.md`](MULTI_IMAGE_PROGRESS_V3.md)；此前视频/全能参考/@ mention 设计继续有效。
>
> **v2.6.0 历史增补（功能仍保留）（2026-12-25）· 图片素材替换/移除可见 + 提示词 @ 引用上传素材、提交时转规范 token**：① 根因：图片素材的 `.c-asset-actions` 放在固定高度且 `overflow:hidden` 的预览内，按钮在图片下方被裁剪；已移到预览外，与视频素材一致。② 文本提示直连视频（及视频节点本地提示词）输入 `@` 弹出 Portal 列表，显示已上传图片/视频缩略图、文件名、类型、大小；支持筛选、方向键/Enter/Tab/Esc/鼠标/IME。选中插入可读 `@文件名`（如 `@playground-ref.png`），节点保存 `mentions`/`draftMentions` 稳定资产 id；编辑与自动保存不做数字替换。③ 提交时 `runVideo` 按本次真实附件建立 id→序号映射，才把活动标签换成 `@Image1`、`@Video1`…（数字字面，无花括号，按类型独立编号）；全能参考会自动把被 @ 但未接线的上传素材追加到 `images[]/videos[]`。缺失/未参与引用本地报错零请求。后端无改动。E2E v14 **31 PASS/23 截图**，打包完整性 PASS、真实 exe 冒烟 exit 0，详见 §5.9、§9.0-v2.6.0 与 [`PROMPT_MENTIONS.md`](PROMPT_MENTIONS.md)。
>
> **v2.4.4 历史修复（2026-12-25，仍保留）**：用户截图显示视频生视频已把「图片素材」接到橙色参考图端口、把「视频素材」接到紫色参考视频端口，也选了结尾续拍，但生成时图片没有生效。根因是 `runVideo` 在 video 模式只收 `videos[]`，从未解析已接线的 `inputs.image` 或本地上传 `draftImage`，请求体没有 `images`；节点模板也只在图生视频模式渲染参考图，视频生视频下隐藏了它，所以是“线接通了但图被静默丢掉”。v2.4.4 在编辑原片/结尾续拍两种方式都把可选参考图随 `videos[]` 一起送入 `images[]`，节点内新增紧凑「参考图（可选）」区域显示绑定来源/本地预览；后端 `video_reference_order` 在 edit 与 extend 都把参考视频排第 1 个附件，混合 image+video 的提示词追加【混合参考要求】让模型实际使用参考图。详见 §5.7-E；E2E v12：26 PASS、renderer errors none、20 张截图；重新打包 exe 冒烟通过，见 §9.0-v2.4.4。
>
> **v2.5.0 历史增补（2026-12-25，功能仍保留）· 视频生成「全能参考」**：协议上原生 `/v1/videos` 已支持一次上传多份图片/视频/音频/文档并用 @ 指代，但旧画布每种素材只能接/传 1 个，且只有编辑或续拍视频的语义。v2.5.0 后端新增 `video_mode:"reference"`（别名 `omni`/`universal`/`全能参考`/`参考生成`），零素材 400、保持附件顺序、系统提示明确“全新创作、素材非底片、全部按 @ 实际使用”；画布视频节点新增第四标签「全能参考」，端口图/视频自动成 `@Image1/@Video1` 并排在本地素材之前，节点内可一次多选多张图/多段视频，缩略卡片带可点击的 `@ImageN/@VideoN` 标签插入提示词，可移除重排、计数上限 10；请求 `images[] + videos[] + video_mode:"reference" + duration + size`。真实 E2E v13 **28 PASS/21 截图**，打包完整性/真实 exe 冒烟通过；真实付费一次 **2 图+1 视频→全新 8.00 秒 1280×720 成片**，@Image1 商品与 @Image2/@Video1 暖橙双杯场景均实际入镜，详见 §5.8、§9.0-v2.5.0 与 [`OMNI_REFERENCE_PROTOCOL.md`](OMNI_REFERENCE_PROTOCOL.md)。
>
> **v2.4.3 历史增补（2026-12-25，双模式仍保留）**：撤销 v2.4.2 的误移除，**完整恢复「结尾续拍」**，视频生视频保留编辑/续拍双模式，详见 §5.7-D。节点重新有 `videoAction:"edit"|"extend"`（默认 edit），画布恢复 `video-action-edit`「编辑原片 · 不续拍」/ `video-action-extend`「结尾续拍 · 往下接」切换，`runVideo` 按选择发送 `video_mode:'edit'` 或 `'extend'`。为不再混淆两种时长，界面说明明确写出：编辑原片时**时长=最终成片时长**；结尾续拍时**所选时长是新增续拍时长，最终成片=原片+续拍**（参考 5 秒 + 续拍 5 秒 → 实测 10 秒；参考 15 秒 + 续拍 15 秒预计约 30 秒，以实际上游结果为准）。原后端 edit/extend 协议一直未改。E2E v11：26 PASS、renderer errors none、20 张截图；重新打包的 v2.4.3 exe 冒烟通过，见 §9.0-v2.4.3。
>
> > **v2.4.1 历史增补（2026-12-25，功能仍保留）**：用户在真实画布指出「参考视频输入」只有端口、没有可接的本地来源节点；v2.4.1 在节点库和快速添加中新增第 7 种节点「视频素材 VIDEO IN」（输入组、紫色图标、非运行）：本地上传/拖入 MP4/MOV/WebM/3GP，原生预览、文件名/大小、替换/移除，紫色 `video` 输出接视频生视频「参考视频输入」或输出预览；字节复用 IndexedDB，新类型持久化/迁移/导出清洗完成。E2E v9 26 PASS、20 张画布截图；打包版冒烟看到 7 项节点，详见 §5.7-C、§9.0-v2.4.1。
>
> **v2.4 增补（2026-12-25，当前仍有效）**：完整规范与验证见 §5.7、§9.0-v2.4。① 批量出图参考图不稳定：真因是 `clean_output` 默认绝对去字与「加文案 / 保留商品细节」冲突；后端现在识别文案意图自动收敛纯净去字作用域并加参考保真/文案排版要求，回执给实际策略；画布显示提示与回执。真实打包版 n=4 复测 4/4 保留包装标签并有海报文案，另一单张 scoped-clean 分支标签完整。② 视频节点新增「视频生视频」第三标签与紫色 `video` 输入：编辑原片 `edit` / 结尾续拍 `extend`，本地 MP4 上传或接上游视频输出；自动探测原片时长、画幅跟随；IndexedDB 草稿 + localStorage 仅存 id；`media:video-data-url` 回环读回带视频 MIME 白名单与 40 MiB 上限。真实打包版画布隔离 profile 实测 edit 69s→720×720/5s 新片、extend 71s→720×720/10s 新片，前段抽样两帧与原片约 1/255 内噪声差。
>
> **v2.3 增补（2026-12-25）**：完整实测见 §5.6。① 放大/缩小后文字发虚的根因是无限画布世界层 `.canvas-world` 常驻 `will-change: transform`，Chromium 把整层按 1× 预栅格化成位图后再缩放；移除该提示改为 `will-change: auto`，缩放时由浏览器按当前倍率重新栅格化。同构建、同缩放、同节点坐标下 86% 拉普拉斯方差 2439.5→4297.5（×1.76）、116% ×2.74、156% ×3.42、210% ×2.61；64% 时小字落到亚像素，指标不单调，见 §5.6 的边界说明。② 图像节点新增「批量张数」1/2/3/4/6/8（默认1），文生图和图像编辑（图生图）都支持；一次运行只建一个父任务 `n`，后端在既有 `GEN_LOCK`/账号池协议下逐张串行出图，逐张进度回传；中途失败保留前面已完成的成片并停止剩余项，不会重复生成已成功的图。API 的 `n` 支持 1–8，非法值在受理前拒绝。
>
> **v2.1 增补**：① 节点库新增终端「输出预览」节点（`preview`，可同时接文本/图像/视频，上游出结果即自动显示，无需点击运行）；视频生成节点新增紫色 `video` 输出端口。② 图生图「保持参考图尺寸」真正落地：前端显式提交 `size=auto`，后端从参考图字节读出精确宽高、写入强约束提示词，并在上游出图后用内置 ffmpeg 缩放裁切到精确像素；所有固定画幅也有确定像素目标与回执；结果卡显示实际输出宽高。③ 新增可见的「纯净输出」开关（默认开，保持旧行为），关闭后不再偷偷追加「彻底去除参考图文字/水印/输出无字画面」的要求，带文案的海报提示词不再被覆盖。④ 修复重复点击当前模式标签会清空已完成结果的问题（切换到另一模式仍按原设计清空）。
> 适用：`desktop/release/win-unpacked/Muse2API Studio.exe` 与开发模式 `desktop/`

---

## 1. 目标与验收口径

用户给定的总目标：

> 设计并实现一个类似 ComfyUI 的无限自由节点画布，支持用户自由创建、自定义、拖拽、缩放、复制、删除和分组节点，通过输入输出端口自由连线、断开与重连，构建任意拓扑结构的可视化工作流，同时支持画布无限平移、平滑缩放、多选框选、撤销重做、自动保存及工作流导入导出，确保节点功能可扩展、布局不受限、交互自然流畅。

把这句话拆成可测判据：

| # | 能力 | 可判定验收口径 | 结果 |
|---|---|---|---|
| 1 | 自由创建 | 节点库点击 / 拖入舞台 / 双击空白快速搜索 / 双击空白回车 四种入口都能建节点，新节点不与已有节点重叠 | PASS |
| 2 | 自定义 | 节点可改标题、换强调色；分组可改标题、换颜色；支持六套节点色、六套分组色与恢复默认 | PASS |
| 3 | 拖拽 | 拖标题栏移动单节点；多选后拖任一选中节点整组一起移动；拖分组标题移动组内成员；连线实时跟随 | PASS |
| 4 | 缩放 | 节点尺寸由画布缩放统一驱动；滚轮以光标为锚点，15%–400% 连续缩放；真正改变世界坐标尺度，不是整体截图拉伸 | PASS |
| 5 | 复制 / 删除 | `Ctrl+D`、`Ctrl+C/V/X`、节点与分组工具按钮均可复制；`Delete/Backspace` 或按钮删除；节点删除级联删连线，分组解散保留节点 | PASS |
| 6 | 分组 | `Ctrl+G` 或工具条打组；重命名、改色、拖标题移动、右下角拖拽改尺寸、解散、复制；可撤销重做 | PASS |
| 7 | 自由连线 | 输出端口拖到输入端口；同类型、异节点、无环即可连；支持扇出、扇入、平行分支、断开的孤岛、从右往左甚至往回绕的任意 DAG 布局 | PASS |
| 8 | 断开与重连 | 悬停连线中点 `×` 删除；已连接输入端口可整条拔下并拖到另一兼容输入（改接）；拖到空白=断开；非法落点自动还原 | PASS |
| 9 | 无限平移 | 抓手工具、按住 `Space` 拖、鼠标中键拖三种方式；无边界坐标，任意负坐标/大坐标均可摆放，Fit 可重新取景 | PASS |
| 10 | 多选框选 | 选择模式下从空白拖出句柄，实时显示矩形，命中节点全部选中；`Ctrl+A` 全选；`Shift/Ctrl` 点选增减 | PASS |
| 11 | 撤销重做 | 最多 100 步；覆盖新增、删除、移动、拖拽、连线、断线、重连、改名、改色、分组、复制粘贴、模板替换、导入；`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z` | PASS |
| 12 | 自动保存 | 节点、连线、分组、文档名改动后 450ms 防抖写入本机 `localStorage['muse2api_canvas_v1']`（v2 结构）；重开恢复，运行中的状态归一为空闲 | PASS |
| 13 | 导入导出 | 导出走原生「另存为」写 `.muse2api-flow.json`；导入只接受合法 v1/v2 工作流，非法文件明确拒绝且不动当前画布；导入可撤销 | PASS |
| 14 | 可扩展 | 新增节点类型只需：加类型与数据接口 → 在 `NODE_META / PORTS / createNode` 声明 → 注册图标/视图/运行器；端口、类型校验、拓扑、历史、存档、导入导出全部通用 | PASS（代码结构保证） |
| 15 | 业务不回退 | 五种原有能力全部保留在节点里：流式/非流式对话、文生图、图像编辑、文生视频、图生视频；整条流水线可一键运行 | PASS |
| 16 | 输出预览 | 库中「输出 → 输出预览」可接文本/图像/视频；文本即接即显，生成图像/视频成功后预览自动播放/显示；持久化重载仍显示；预览本身无运行按钮、不产生请求 | PASS |
| 17 | 图生图参数真实生效 | 「保持参考图尺寸」读取参考图原始宽高并产出精确同尺寸；五个固定比例与显式 WxH 同样落到确定像素；请求同时带原始提示词与参考图 data URL；结果回执/界面显示实际尺寸；`clean_output=false` 时不追加隐藏去字条款 | PASS |

---

## 2. 对照 ComfyUI：旧版问题出在哪（P0 根因）

对照依据：[官方工作区参考截图](research/comfyui-official-workspace.png) 与 [用户反馈截图](research/user-report-canvas-20261224.png)（均在 `docs/design/research/`）。只研究交互范式与信息层级，未复制其代码或素材，仍是自有 React + SVG 实现。

| 旧版问题 | 现象 / 根因 | ComfyUI 的做法与启示 | v2 的修复 |
|---|---|---|---|
| **连线接错端口** | 端口坐标登记键是 `节点:端口名`，而「对话」「图像」节点同一名的输入与输出共用 `text` / `image`，后写入的覆盖先写入，贝塞尔线端点落到另一个端口甚至乱飞 | 每个 socket 是独立实体，线必须精确贴在出口/入口圆心 | 坐标键改为 **`节点:方向:端口名`**（如 `n1:in:text` 与 `n1:out:text` 彻底分离）；端口位置由 DOM 实测再换算世界坐标；E2E 断言每条线首尾偏移均为 **0px** |
| **节点库遮挡画布** | 左侧节点库是 `position:absolute; left:16px` 的浮层，压在舞台之上；1440 下已有节点与库重叠，窄屏只能折叠躲避，展开后仍遮节点 | 节点库是稳定、可收起的侧栏，与画布争夺空间时应**挤压画布**而不是遮挡内容 | 节点库改为工作区 flex **停靠列**（240px）；窄屏 ≤1160px 自动收成 62px 竖轨，点开是真正占位的列并触发 Fit 重新取景；舞台从 `x=468` 才开始，库与舞台零重叠 |
| **调色不像 ComfyUI** | 旧版大面积蓝紫渐变、发光、霓虹描边，节点信息密度低且视觉噪声大，像营销落地页而不是生产工具 | 中性深灰画布底、节点是信息主体、颜色只用于类型识别与选中反馈 | 画布 `#0d0f14`、停靠库 `#11141b`、节点 `#151820`、描边 `#2b303d`；选中态用中性亮边 `#d3dae6`；青色只留给文本流、橙色只留给图像流；去掉舞台大面积彩色光晕 |
| **只有单选** | 无框选、无多选拖动、无批量复制删除，复杂度一高就难用 | 框选/多选/整组操作是基础手势 | 框选、`Shift/Ctrl` 点选、`Ctrl+A`、多选整体拖动、整体改色/打组/复制/删除 |
| **没有后悔药** | 删节点、断线、拖错位置都不可恢复 | 专业编辑器必须可撤销 | 统一快照历史，所有编辑动作入栈；打字突发 700ms 内合并为一步；拖拽只在松手且真有位移时记一步 |
| **断线只能删了重连** | 输入端口不可拖拽；连线没有删除按钮；没有悬停反馈 | 已插上的 socket 可拔下重插 | 已连接的输入端口可拖起重接；非法落点还原；拖空白=断开；连线中点悬停 `×` 一步删除 |
| **不能分组、不能带走** | 没有分组框，没有导入导出，画布只是单一本地草稿 | 分组是空间框，工作流是可分享的文件 | 分组框 + 完整 JSON 工作流格式（v1→v2 自动迁移） |
| **新增节点只能靠左侧列表** | 空白处没有快捷入口，视图缩小时找节点慢 | 双击空白搜索节点是高效入口 | 双击空白弹出光标处搜索框，输入过滤、回车添加、Esc 关闭、可撤销 |

**结论：不是在旧版上打补丁，而是连同数据模型、坐标体系、状态机、样式整套重写。** 旧 v1 页面实现已被 v2 替换，`localStorage` 中旧 v1 存档可自动迁移。

---

## 3. 布局与视觉规范

### 3.1 页面骨架

```
┌──────────── 桌面外壳：自定义标题栏 48px（全局，不属于画布） ────────────┐
│ 应用侧栏 │  Flow Canvas 命令栏 62px：品牌 / 文档名·节点·连线·分组计数 / 撤销重做 · 已自动保存 / 模板 · 导入 · 导出 · 运行工作流 │
│ 228px    ├───────────────┬──────────────────────────────────────────┤
│          │  节点库停靠列   │  无限点阵舞台（唯一可平移缩放的世界）        │
│          │  240px 或竖轨62 │  分组框 → 连线 SVG → 节点 → 空态/快速添加     │
│          │  输入：文本/素材 │  底部：左 选中上下文工具条 / 中 手势提示（互斥）│
│          │  生成：对话/图/视频│        右 选择·抓手 + 缩放 − % + ＋ ⤢适应    │
└──────────┴───────────────┴──────────────────────────────────────────┘
```

- **节点库是布局的一部分**，不是浮层。展开 240px，收起 62px；有 **输入 / 生成 / 输出** 三组、每个节点 2 行说明与 `＋`，支持点击添加、拖入舞台或双击空白搜索。v2.1 共 6 项：文本提示、图片素材、对话模型、图像生成、视频生成、**输出预览**。
- **对齐偏好**：窗口内宽 `>1160px` 默认展开；`≤1160px` 默认收成竖轨；用户手动开合后本次会话不再被自动覆盖。
- **底部三种浮层互不重叠**：右侧缩放/工具坞 `right:14px`；左侧选中工具条最多 300px；中间手势提示只在**没有任何选中**时出现（有选中时让位给上下文操作条，修复了 v1 工具条与提示文字重叠）。
- 全部弹层（模板菜单、快速添加、上下文条）用明确的 z-index；连线画在节点下面、分组框在连线下面，节点永远可点。

### 3.2 实测布局（真实 Electron 1440/1221/1120）

| 窗口 | 节点库 | 舞台区域 | 默认适配 | 说明 |
|---|---|---|---|---|
| 1440×900 | 展开 240px，x 228–468，y 102–868 | x 468–1440，972×766 | **88%** | 4 节点 3 连线全部可见，三条线端点偏移 0px |
| 1221×900 | 展开 240px，x 228–468 | x 468–1221，753×766 | **67%** | 保持停靠库，不与舞台重叠 |
| 1120×720 | 默认收成竖轨 62px，x 228–290 | x 290–1120，830×586 | **74%** | 四节点仍完整可见 |
| 1120×720 手动展开库 | 真正占位列 240px | 剩余舞台重新排布 | **57%**（截图读数） | 展开后 Fit 自动重算，节点被压缩取景但不被遮挡 |

> 绝对坐标来自 E2E `getBoundingClientRect()` 实测；应用侧栏宽 228px 是桌面外壳固定宽度，标题栏/命令栏/底部状态栏分别占去上下空间。

### 3.3 视觉 Token（v2 覆盖层）

| 元素 | 规格 |
|---|---|
| 舞台底 | `#0d0f14`；24px 小点阵 + 120px 大间隔点阵随缩放/平移同步；极淡中性渐晕，无大面积彩色光斑 |
| 停靠节点库 | `#11141b`，右边框 `#232833`；标题 `#e8ecf3`；说明次要灰 |
| 节点卡片 | 316px 固定宽；圆角 11px；底 `#151820`；边框 `#2b303d`；表头 46px；轻投影，不发光 |
| 节点类型色 | 文本提示 `#55c8ff` · 图片素材 `#ffb35c` · 对话模型 `#b39bff` · 图像生成 `#ff917d` · 视频生成 `#48d9ad`；只用于图标/端口/细线/状态 |
| 节点选中 | 边框亮中性 `#d3dae6` + 1px 外圈 + 抬升一层 z-index；气泡、工具条同步显示 |
| 连线 | 文本流 `#55c8ff`、图像流 `#ffb35c`、视频流 `#b39bff`；2.2px 贝塞尔曲线 + 极淡 glow；悬停加粗，选中 2.8px，目标运行中白色虚线沿路径流动；不可见 20px 命中带方便点选 |
| 分组框 | 圆角 11px，1.5px 虚线（类型色 62% 混入），7% 透明底色；选中实线提亮；标题条可拖可双击改名；右下角斜握把可缩放 |
| 框选矩形 | 1px `rgba(103,165,255,.9)` 边 + 13% 蓝底，不收指针事件 |
| 节点色预设 | 天蓝 `#55c8ff`、紫罗兰 `#b39bff`、珊瑚 `#ff917d`、薄荷 `#48d9ad`、琥珀 `#ffb35c`、玫瑰 `#ff7da0` |
| 分组色预设 | 靛蓝 `#6f8ff7`、青绿 `#4bb8a9`、琥珀 `#e0a458`、紫藤 `#b085f5`、绯红 `#e57386`、石墨 `#8a94a8` |
| 字体 | 沿用桌面全局 UI 字体与等宽字体；节点标题 13px 级别，小标签用大写英文字母做次级识别，不抢主信息 |

---

## 4. 节点类型与端口契约

七种类型、三类可运行生成节点与一个终端预览节点，全部由一个纯数据模型声明：

| 类型 id | 中文 / 英文标签 | 输入端口 | 输出端口 | 节点内配置 | 可运行 |
|---|---|---|---|---|---|
| `prompt` | 文本提示 `TEXT` | 无 | `text` 文本输出 | 自由文本灵感/提示词 | 否（即写即输出） |
| `asset` | 图片素材 `IMAGE IN` | 无 | `image` 图像输出 | 点击/拖入本地图片，转 data URL 存内存；已载入后预览下方有可见「替换」「移除」按钮（v2.6.0） | 否（有图即输出） |
| `chat` | 对话模型 `CHAT` | `text` 文本输入（可选，绑定上游） | `text` 文本输出 | 模型 `muse-spark`、SSE 流式开关、折叠的角色提示词、多轮输入草稿、气泡历史、发送/停止 | 是 |
| `image` | 图像生成 `IMAGE` | `text` 提示词输入（可选）、`image` 参考图输入（可选） | `image` 图像输出 | 模式「文生图 / 图像编辑」、模型 `muse-image-2.0 · 网页自动路由`（后端 `muse-image` 与 `muse-image-2.0` 是同一网页通道的别名，界面只展示一个真实有效的选项，旧存档自动归一）、画幅比例（编辑为保持参考图尺寸 + 五固定比例）、提示词草稿、本地上传参考图、**纯净输出开关**（编辑模式）、生成按钮 | 是 |
| `video` | 视频生成 `VIDEO` | `text` 提示词输入（可选）、`image` 参考图/首帧输入（可选）、`video` 参考视频输入（可选）；各输入仍最多一条边（v2.4.1 加入紫色视频端口） | `video` 视频输出（v2.1 新增，紫色） | 四种方式：文生视频 / 图生视频（首帧）/ 视频生视频（`edit` 编辑原片、`extend` 结尾续拍）/ **全能参考（v2.5.0，`omni`）**；模型 `muse-video-2.0` 默认或 `muse-video`；时长 4/6/8/10/15/20/30 秒；文生/图生/全能参考可选六档画幅，视频生视频跟随原片。全能参考：端口接入的图/视频自动编号 `@Image1`/`@Video1`，节点内可多选上传多张图、多段视频，卡片显示缩略图/名称/大小/可点击 @ 标签，移除自动重排，合计最多 10 个；本地字节进 IndexedDB，自动保存只留 `omniRefIds`；本地提示词（无上游文本时）输入 @ 列出已上传图片/视频并插入可读 `@文件名`，提交时转 `@ImageN/@VideoN`（v2.6.0）；结果卡显示模式/耗时/大小；生成按钮 | 是 |
| `preview` | 输出预览 `PREVIEW`（v2.1 新增） | `text` 文本输入、`image` 图像输入、`video` 视频输入（均可选、可同时接） | 无（终端节点） | 无需配置、没有运行按钮：纯文本即时镜像（预填文本/提示词或对话成功回复），图像显示上游素材或生成图，视频显示上游成片播放器；上游运行中/失败/未产出分别显示等待/错误/空态说明 | 否 |

**端口位置不是硬编码像素表**：`CanvasNodeView` 按 `PORTS[type].inputs/outputs` 顺序渲染端口按钮，`top` 由序号计算；位置登记采用带方向的全局键。每个端口还显示语义标签（如「提示词输入 ← 文本提示」「起始首帧输入 ← 图像生成」「未连接」），并带 `data-port-key`，既是可访问名称也是 E2E 几何断言依据。

**节点自定义**
- 标题：双击表头标题进入内联输入，最长 40 字；留空或改回类型默认名则回退默认；同名多节点未自定义时自动带 `01/02` 序号。
- 强调色：选中节点后在底部上下文工具条点色板；右键不需要；`×` 色钮恢复类型默认。
- 克隆（`duplicateNode`）：保留配置与自定义，清空运行态/生成结果/对话历史，重新生成 id。

**节点状态机**：`idle → running → success | error`。运行时显示转圈、已耗时秒数与状态文案；失败在节点内显示红色错误框、保留可重试的草稿；SSE 中断保留已收到的部分文字并标「已中断」；成功后状态栏显示耗时、token 或任务 id；节点可单独运行，也可由顶部「运行工作流」按拓扑顺序执行全部可运行节点。

---

## 5. 连线、校验与数据流

### 5.1 连接规则

- 方向固定 **输出端口 → 输入端口**；不是任意端口互拖。
- 端口带类型：`text`（青）只能连 `text`，`image`（橙）只能连 `image`，`video`（紫 `#b39bff`）只能连 `video`；节点类型本身不限制（由端口可用性决定），所以未来任何新节点只要声明端口自动接入同一校验。
- 拒绝：自连（`不能把节点连接到自身`）、端口不存在、类型不匹配（给出具体「文本输出不能接到图像输入」）、成环（沿现有有向边从目标可达源即拒绝，提示「节点图必须保持单向流动」）。
- 允许任意 DAG：一个输出可扇出多条；一个输入最多一条；扇入/平行分支/孤立节点/屏幕方向从右往左连都允许；线头朝左时使用向两侧外鼓的曲线，仍清晰从出口出发到入口。
- 同一个输入再次接线时，新源自动替换旧源（`connectEdges` 先删该输入旧边再添加）；这是「自由连线」不是错误。
- 删除节点级联清除所有以它为源或目标的边；颜色/标题改动不改变拓扑。

### 5.2 连接状态机

| 手势 | 行为 | 历史 |
|---|---|---|
| 从空闲输出端口按下拖动 | 显示从该出口到光标的预览曲线，吸附到可连接输入端口 | 松手合法：新边；非法：Toast 原因、不产生请求、不建边 |
| 从**已连接**输入端口按下拖动 | 即时拔下原边，预览线锚定在**原边的上游输出**，可拖到本节点或其他节点的兼容输入 | 合法新落点：一次改接（一条历史）；非法落点：恢复原边；空白松手：正式断开并记一步 |
| 悬停连线中点 `×` 点击 | 删除该边，选中态清理 | 一步可撤销 |
| 点选连线后按 `Delete/Backspace` | 同上 | 一步可撤销 |
| 拖动中按 `Esc` 或指针取消 | 新建：放弃；改接：恢复原边 | 无残留 |

### 5.3 运行时取值

- `prompt` 输出 `text.trim()`；`asset` 输出上传资产 `dataUrl`；`chat` 输出仅在其最近一次成功完成后取最后一条非错误 assistant 文本；`image` 输出后端返回的 `result.url`；`video` 输出仅在 `run.status==='success'` 时给出后端成片 `result.url`（为空时预览显示等待，不会显示旧视频）。`preview` 无输出、不参与运行队列，只在 `inputStates` 中实时读取各上游输出与运行状态。
- 图像/视频节点解析提示词：有连线则以**连线绑定的上游**为唯一来源（上游为空直接报错要求先填/先运行上游，不回退本地草稿避免误用旧值）；无连线才用节点内草稿。
- 参考图解析：有连线取上游输出；`http(s)` 或 `/v1/media/...` 的生成图只允许本机回环 `media:data-url` IPC 读回为 data URL；本地上传图直接用 data URL；都没有则提示先连接或上传，**零请求**。
- 「运行工作流」按 `topoOrder` 执行所有可运行节点；节点在运行时锁定相关模式/参数防状态撕裂；可单独点某节点的「生成/发送」；流式逐块更新，可点停止保留部分文本；请求失败更新为错误态不崩画布。

---

### 5.4 图生图输出尺寸、提示词与参考图（v2.1 修复实录）

**真实故障定位（2026-12-24 23:02–23:03 用户实跑）**

| 证据 | 读到的内容 |
|---|---|
| 后端日志 | `POST /v1/images/edits → 202 Accepted`，任务 `task_387a735bc43449afb48a`，之后持续轮询到 `completed`；日志 `取到原图 1464x625（聊天里的缩略图 498x213）` |
| 任务存档 `tasks.json` | 用户提示词 `生成a+亚马逊海报`；`api_prompt` 以 `基于我本次上传附带的参考图片进行生图/编辑：生成a+亚马逊海报` 开头并带「纯净画面要求」「直出要求」；`size: null`；任务 56.1s 完成，结果 `9f085aa8….webp` 909KB |
| 画布自动保存快照（只读解码） | 图像节点 `mode=edit, model=muse-image-2.0, size=auto`；已绑定「图片素材」节点上传的 114,581 字节 JPEG（实际像素 **1280×1706 竖图**）；提示词来自上游文本节点 |
| 生成结果文件 | WEBP，**1464×625 横图**（宽高比 2.3424），与参考图 0.7503 完全相反；画面保留参考图的罐子/石头/玻璃杯主体但被重排成横版，产品标签文字被清空 |

**结论（不是猜测）**：参考图与用户提示词**确实一起提交了**——后端只有识别到非空图像附件才会把 `api_prompt` 写成「基于我本次上传附带的参考图片…」，且输出明显是基于参考图的编辑结果。真正的问题是三处「看似有选项、实际没生效/被暗改」：

1. **保持参考图尺寸是空操作**：编辑模式 `size='auto'` 时旧前端直接省略 `size`；旧后端 `build_image_prompt` 只识别固定比例词，`auto` 不产生任何尺寸指令。结果落盘 `size:null`，Muse 按自己默认横版出图，1280×1706 竖图变成 1464×625 横图。固定比例也只靠一句自然语言、没有结果校验。
2. **提示词被隐藏条款覆盖**：旧后端只要存在参考图就无条件追加「彻底清除所有文字/水印/Logo，输出绝对纯净无字画面」。用户写「生成 a+亚马逊海报」时这条会命令模型把海报需要的文案也删掉——日志里的 `api_prompt` 可直接看到；但界面没有任何开关或提示。
3. **结果会意外消失**：旧图像/视频段按钮的点击处理没有判断是否已是当前模式，重复点击已激活的「图像编辑」会清空 `result` 与运行状态；用户想查看/确认配置时就把刚生成的预览抹掉了，进一步产生「没有输出预览」的观感。同时节点库确实没有独立的输出预览节点。

**修复实现**

- **前端显式提交**（`CanvasPage.runImage`）：编辑模式始终发送 `size: snapshot.size || 'auto'`、`clean_output: snapshot.cleanOutput !== false`、`images:[refDataUrl]`、`async:true`、`timeout:600`、`prompt`（优先绑定上游文本）、`model`。生成模式保持只读固定比例。请求体可由 E2E 捕获断言。
- **模型选项去伪**：后端 `muse-image` / `muse-image-2.0` 本就是同一网页通道的别名（`app.py` MODELS 注释与 `resolve_model` 已证实），旧界面列两个看似可选的模型但行为完全相同。v2.1 界面只保留 `muse-image-2.0 · 网页自动路由`；旧存档里的 `muse-image` 在归一化时升级为默认值，后端 API 兼容不变。
- **参考图尺寸解析**（`app._image_dimensions` / `_image_output_spec`）：无第三方依赖读取 PNG/JPEG/WebP/GIF/BMP 头。`size` 为 `auto/keep/original/reference/source/same/follow` 等时取**第一张图像参考**的原始 `(宽,高)`；每边须在 16–8192 像素，否则在**创建任务前**返回 HTTP 400 并明确原因，不再静默按默认出图。
- **提示词强约束**（`build_image_prompt`）：`auto` 生成「严格保持本次参考图1的原始画布尺寸 W×H 像素（…竖图）；必须同方向、同宽高比、保持主体比例与完整构图、禁止改成横屏/方图/其它画幅、最终输出 W×H」；固定比例除原有构图措辞再追加确定像素目标。用户原始提示词永远保留在最前。
- **固定比例落到确定像素**：`1:1→1024×1024`、`16:9→1280×720`、`9:16→720×1280`、`4:3→1280×960`、`3:4→960×1280`；显式 `WxH`（如 `640x480`）按该像素。`aspect_ratio` 与 `size` 同规则解析，`size` 优先。
- **出图后真实兜底**（`_finalize_generated_image` + `_resize_image_file_exact`）：上游返回后读取生成文件实际像素；若已等于目标则不改文件；否则用**随包内置 ffmpeg**（PATH → `MUSE2API_EXTRA_PATH` → `runtime/ffmpeg/bin`）执行 `scale=W:H:force_original_aspect_ratio=increase:flags=lanczos,crop=W:H`（等比放大到覆盖目标画布再居中裁切，不拉伸变形），编码为 PNG 原子替换，删除旧临时结果并更新任务文件名/字节数/宽高。ffmpeg 异常或超时（180s）时绝不丢弃已付费生成的图：保留上游原图并在任务与界面显示 `size_warning`，不会谎报尺寸。后处理在现有 `GEN_LOCK` 外、任务 worker 线程中执行，不占第二个浏览器槽位也不重复生成。
- **可见的纯净输出开关**：`ImageRequest.clean_output` 默认 `true` 保持旧 API/旧行为；`/v1/images/edits` JSON 与 multipart 都正确解析 `"false"/"0"/"off"`（不会把字符串当 truthy）。前端图像节点的「图像编辑」模式显示开关，默认开=「纯净输出 · 自动去除参考图文案/水印」，关闭=「保留文案 · 不追加去字要求」。只有 `clean_output` 为真且有图像参考时才追加纯净画面条款；`【直出要求】`始终保留。节点字段 `cleanOutput:boolean` 参与撤销、自动保存、导入导出与旧存档迁移。
- **结果回执与界面**：后端任务顶层与 `result` 增加 `width/height/size_applied/size_target/size_warning`，`_image_response` 的 `data[0]` 同样返回；前端 `ImageResult` 记录并在结果卡显示「输出 W×H」。后端日志新增两行可审计元数据（不含提示词正文/图片数据）：`【图像任务】<id> 已受理：类型=… 请求尺寸=… 目标尺寸=… 参考图=[WxH] 纯净输出=开/关 用户提示词=N 字` 与 `…完成：目标尺寸=… 实际输出=WxH 尺寸策略=exact|matched|original`。
- **模式标签幂等**：图像/视频的当前模式标签重复点击直接返回，保留结果与状态；切换到另一模式仍按原设计清空旧结果（E2E 两条都有断言），重新运行 `markRunning` 自然清掉旧输出。

**针对真实素材的离线实测**：以用户真实参考图（1280×1706 JPEG）与旧生成结果（1464×625 WEBP）为输入，在临时目录运行新 `_finalize_generated_image`，0.4s 得到标准 PNG **1280×1706**、`size_applied:"exact"`；固定 `16:9` 同图输出 **1280×720**。真实用户目录中的旧媒体文件未被修改。没有用真实账号再次发起计费生成来验证上游对强约束提示词的服从度；最终像素已由后处理确定性兜底，构图/画质仍取决于上游。

### 5.5 图片输出分辨率按像素设置（v2.2，2026-12-25）

**真实故障证据（P0 观察）**：真实任务 `task_e016dc587d2547deb001`（10:25:15）用户提示词结尾带「3k画质」，但请求只有 `size=auto`、没有独立分辨率字段；后端只能按参考图原始像素1280×1706生成并返回 `matched`，成片是 1280×1706 JPEG / 592,451 B。旧固定比例预设也偏低：16:9→1280×720、9:16→720×1280，且桌面没有任何清晰度/像素目标控件，用户写「3k画质」不会改变实际像素。文件体积 KB/MB 是压缩后的字节，不是分辨率；v2.2 界面以像素为准，结果卡不再把 KB/MB 放在主标题。

**API 契约（P1 实现）**：`ImageRequest.resolution` 可选，独立于 `size/aspect_ratio`：
- `2K/3K/4K`（也接受1K/6K/8K）表示**长边**2048/3072/4096px（nK=n×1024）；短边按比例 `_image_tier_dimensions` 计算并取最接近8倍数，最小16。3K矩阵：1:1→3072×3072、16:9→3072×1728、9:16→1728×3072、4:3→3072×2304、3:4→2304×3072。4K：4096×4096 /4096×2304 /2304×4096 /4096×3072 /3072×4096；2K对应2048档。
- `resolution:"宽x高"` 精确目标，每边16–8192；非法档位/越界/`original`搭配错误在受理前 HTTP 400，不创建任务。
- 未传 `resolution` 保持旧契约：固定比例原预设、`size=auto` 原图精确像素、显式WxH精确；旧 API 客户端不被改变。另支持 `size:"3K"` 简写（有 `aspect_ratio` 用其比例，否则方形）。
- 编辑模式 `size=auto` + `resolution=3K/4K` → `mode=tier_ref`，从第一张图像参考读取宽高、保持比例按长边档位放大（480×320→3K目标3072×2048；1280×1706→2304×3072）；`resolution=original` 才是旧 `mode=keep` 原图像素不放大。
- 四接口贯通：JSON `/v1/images/generations`、`/v1/images/tasks`、`/v1/images/edits` 与 multipart edits 均读取 `resolution`；异步任务存储 `resolution` 并传给 `get_image_task`。回执 `data[0].size` 改为实际 `WIDTHxHEIGHT`（不再回显比例字符串冒充尺寸）。新增 `upstream_width/upstream_height` 贯穿任务顶层、result、HTTP回执、JSON任务存储与前端 `ImageResult`。

**前端（P1 实现）**：`model.ts` 新增 `IMAGE_RESOLUTIONS`、`DEFAULT_IMAGE_RESOLUTION='3k'`、`fitImageResolution`、`imageTargetSummary`；`ImageNode` 持久化 `resolution/customWidth/customHeight`，旧存档归一化时升级为3K默认（避免继续低清），`original`只允许编辑模式。`CanvasNode.tsx` 图片节点新增「输出分辨率 · 按像素」下拉：2K高清/3K超清推荐/4K超高清/原图像素·不放大（仅编辑）/自定义像素；旁边目标像素框实时显示例如 `3072×1728 px`、`自定义 1600×2400 px`。自定义显示宽/高两个整数输入，16–8192。选「原图像素」自动把画幅切回跟随原图；切到固定比例时若是 original 自动恢复3K。`CanvasPage.runImage` 验证自定义像素后提交 `resolution`：预设固定比例同时发 `size`比例；编辑 auto+3K 发 `size:auto,resolution:3k`；自定义发 `resolution:1600x2400` 且不发冲突比例。非法自定义在渲染层直接报错、零请求。结果卡以「输出 W×H px」为主；上游原生尺寸与输出不同则显示「上游原图 原W×原H 等比放大」，不把插值伪装原生细节。提示词增加3K/4K高分辨率目标与保持参考比例、等比放大细节、禁止改方向/拉伸/裁主体等约束；最终仍可能由ffmpeg精确确定性兜底。

**验证（P2 独立实测）**：
- 新增 `tests/test_image_resolution.py` exit 0：三档×五比例15组精确矩阵、编辑auto+3K参考比例目标、自定义/简写/非法参数400、旧行为全部保持、真实ffmpeg将960×600夹具放大为2304×3072 PNG并保留 upstream960×600、异步任务与回执字段一致。旧 `tests/test_image_edit_size.py` 等回归 exit 0。
- `npm run smoke:canvas` exit 0：18条PASS、renderer errors none。新增编辑E2E：默认3K目标随原比例；首次编辑请求 `size=auto,resolution=3k,clean_output=true` +参考图/提示词；选9:16目标`1728×3072px`且请求带3K；切4K目标`2304×4096px`，回执caption输出2304×4096并披露上游960×600等比放大；自定义预填2304×4096→改1600×2400，请求resolution1600x2400，不携带冲突比例且参考图/干净开关保留；非法宽10本地拦截零请求；original自动切auto，改固定比例自动回3K。总请求 imageTasks2,imageEdits4。
- 重新打包 exe 251,267,072 B；`smoke-packaged.mjs` exit0：包内画布默认 `imageResolution:"3k"`、`imageTarget:"3072×1728 px"`、4个生成档位；打包后端非法`resolution:"9K"`在任何任务前返回400。
- **真实付费端到端**：通过新打包版实际后端，以真实成片1280×1706 JPEG为参考，POST `/v1/images/edits` `{model:"muse-image-2.0",size:"auto",resolution:"3K",clean_output:false,async:true}`。36.6s完成（任务`task_9775783eba4740749ae5`，账号900d7c0c7ba5，生成耗时34.7s）：Muse原生返回2304×3072，`size_applied:"matched"`，`upstream_width:2304, upstream_height:3072`，即上游原生已经真正产出3K，未经过ffmpeg放大。落盘JPEG7,077,888像素/7.08MP/2,074,534B，SHA-256前16位`4218c00e8bc9d751`，画面文案/商品/构图保留。证据：[`evidence/real-3k-generation-2026-12-25.json`](evidence/real-3k-generation-2026-12-25.json)。这同时证明上游会根据明确像素指令原生生成高分辨率；Lanczos仅作为上游未达标时的精确尺寸兜底，不应宣传成原生细节。

### 5.6 画布缩放清晰度 + 批量生图（v2.3，2026-12-25）

**一、缩放发虚的根因与修复（P0→P1→P2）**

- 观察：`.canvas-world` 是承载全部节点的无限世界层，内联 `transform: translate(...) scale(zoom)`；v2.2 及之前它的 CSS 写着 `will-change: transform`。该提示让 Chromium 把整层当成一个合成器图层按 1× 预栅格化为位图，再对位图做缩放：节点边框/图片尚可，中文小字被双线性重采样后发糊，放大时尤其明显（位图被拉大，不是重新绘制的字形）。
- 修复：`desktop/src/styles/canvas.css` 的 `.canvas-world` 改为 `will-change: auto`，不再整层常驻位图缓存；缩放仍由同一个 `transform` 驱动、交互与坐标不变，浏览器按新的倍率重新绘制文字与矢量控件。GPU 合成、拖拽性能等未改为其他渲染路径。
- 实测方法：[`desktop/scripts/probe-zoom-clarity.mjs`](../../desktop/scripts/probe-zoom-clarity.mjs) 启动真实 Electron 45.8.2 + 演示数据的干净临时 profile，1440×900；在同一份修复后构建里先注入旧样式 `.canvas-world{will-change:transform !important}` 拍「修复前」，移除注入后拍「修复后」。每个档位都从 100% 重置再按相同步数缩小/放大，两组的节点外接矩形逐像素一致（同一 `transform` 矩阵），唯一差异是该 CSS 属性。照片与原始 JSON 观测：[`evidence/zoom/`](evidence/zoom/)（`before-*.png`、`after-*.png`、`probe.jsonl`、`metrics.json`、`compare-*.png` 左旧右新，2× 最近邻放大便于看边缘）。

| 缩放 | `will-change` | 图像生成节点可见区域拉普拉斯方差 | 相对修复前 | 平均梯度幅值 |
|---|---|---|---|---:|
| 64% | `transform` → `auto` | 3646.8 → 2740.9 | ×0.75 | 7.443 → 6.973 |
| 86% | `transform` → `auto` | 2439.5 → 4297.5 | **×1.76** | 6.512 → 7.196 |
| 116% | `transform` → `auto` | 1569.5 → 4302.0 | **×2.74** | 6.221 → 7.159 |
| 156% | `transform` → `auto` | 997.1 → 3414.0 | **×3.42** | 5.759 → 6.996 |
| 210% | `transform` → `auto` | 753.2 → 1965.3 | **×2.61** | 5.221 → 6.752 |

  - 结论：**86% 及以上四档**文字边缘局部对比显著提高，116% 对比图可肉眼看出修复前整块文字发糊、修复后字形锐利；这正是用户放大后模糊的主要区间。**64% 档需要如实说明**：位图指标反而下降，因为修复后字形按 0.636× 原生亚像素绘制，笔画更细、采样峰值更低，并不代表更糊；对比图里修复后不再有整层重采样的涂抹感，但小字号本身仍小、阅读吃力，放大是更合适的做法。该指标只衡量边缘对比，不是主观画质评分；没有做 GPU 帧率/长画布滚动性能基准，本画布默认节点数量下交互正常。
  - 回归：真实 Electron `smoke:canvas` 仍通过无限平移/缩放/连线/工作流/存档等 20 条；打包版冒烟把 `getComputedStyle(.canvas-world).willChange === 'auto'` 作为门禁，防止 CSS 回退。

**二、批量生图协议（文生图 + 图生图）**

- 上限与默认：`ImageRequest.n` 可选整数 1–8，默认 1；`n=1` 完整保留旧响应/旧任务形状，旧客户端不受影响。`/v1/images/tasks` 对越界/非整数返回 422；multipart/JSON `/v1/images/edits` 手工解析返回 400「n 必须是 1–8 的整数」；都发生在建任务、占账号、开浏览器之前。
- 执行模型：真实上游是单个 Chromium 页面 + 全局 `GEN_LOCK`，没有为批量虚构并发。`n>1` 只创建一个父任务 `task_xxx`，工作线程 `worker_batch()` 逐张调用原有 `_run_generation` + `_finalize_generated_image`，因此排队、账号选择、代理、超时、冷却、重试策略与单张完全一致。第 i 张仍用同一 `prompt`（已含分辨率/比例/参考图约束）和同一组规范化参考图；编辑模式每张都收到原始上传参考图，不丢图、不丢 `clean_output` 或尺寸参数。每张是独立变体、独立消耗额度，不保证构图不同；前端提示「批量 N 张 · 逐张出图」并在下拉标题注明逐张计消耗。每张上游请求沿用各自 `req.timeout`（默认配置的图像超时，界面提交 600s/张）；前端等待上限按张数放宽为批量 `n×12` 分钟，单张仍 15 分钟。
- 任务进度字段：受理即返回 `202 {id,task_id,object:"image.task",status:"queued",progress:0,n,created_at}`；执行中任务含 `current_index`（当前第几张，0起）、`completed_count`（已完成成片数）、`failed_count`、`images:[已完成元数据]`、`failures:[{index,error}]`、`progress`（整批单调百分比）、`account` 等。轮询是只读，不会重复生成。
- 部分失败语义：某张抛错时记录 `{index,error}`，**停止后续未开始项以避免连续重复消耗**，但已付费成功的成片全部保留；父任务最终 `status:"completed", partial:true, progress:100`，`skipped_count = n - 成功数 - 失败数`。全部失败才 `status:"failed"` 且无任何假 `data`。HTTP `GET /v1/images/tasks/{id}` 完成时把已存元数据转成 `data:[{url,size:"WxH",width,height,upstream_width,upstream_height,...}]`，并带顶层 `n/completed_count/failed_count/skipped_count/partial`；有失败时另给 OpenAI 兼容 `errors:[{index,message}]`。同步 `/v1/images/generations|edits` 的 `n>1` 返回同样 `data[]/计数/partial` 结构，第一张就失败时沿用原单张错误映射（401/502）。
- 持久化：任务只存紧凑元数据（文件名、字节、宽高、上游宽高、策略、索引、账号），不把 base64/参考图写进任务；每个成功项是独立落盘文件，`images[i].index` 保留原始批次槽位，因此部分失败后槽位不错位。

**三、前端交互**

- 图像节点新增「批量张数」下拉：`1 张 · 单张`（默认）/`2 张 · 批量`/`3 张 · 批量`/`4 张 · 批量`/`6 张 · 批量`/`8 张 · 批量`，「本次输出」实时显示「单张 · 1 次生成」或「批量 N 张 · 逐张出图」。文生图与图像编辑共用，运行中锁定。`batchCount` 随节点自动保存；非法值归一化为1，导入/导出仍只导参数、不导结果。
- 运行：`runImage` 对文生图 `/v1/images/tasks` 与图生图 `/v1/images/edits(async)` 都携带 `n:batchCount`；轮询期间状态行显示「批量 已完成/总数 张已完成 · 正在绘制第 k 张 · 已等待 x 秒」。全部完成后显示主预览 + 缩略图条（1–4 列自适应）；`results[]` 保存每张的回执，`activeResultIndex` 保存当前选择，`result` 始终指向当前图，所以下游「输出预览」「图生视频」拿到的是用户点选的那一张。点击缩略图只切换展示与下游取值，**不产生新请求**；切回单张会收起缩略图但保留结果；重载后恢复全部结果、选中项与主预览。
- 部分失败展示：成功张照常显示，失败槽位显示「失败」及悬停原因，未执行槽位显示「未生成」；底部状态「本次完成 x/N 张 · y 张中途失败已保留前面的成片」。重新运行会清掉旧批次结果再开始，不混批。
- 测试：`tests/test_image_batch.py`（6 组场景）与 `test_async_images.py`/`test_image_resolution.py`/`test_image_edit_size.py` 全通过；`smoke-canvas.mjs` 增补两组真实 Electron 流程——文生图 n=3：一个父请求含 `n:3, model, prompt, size:16:9, resolution:3k` 且不带 `images`，返回三张不同 URL、三缩略图、点击第2张主图切换且后端调用数不增、选中项与全部结果自动保存并重载；图生图 n=4：一个 `/v1/images/edits` 请求带 `n:4`、`size:auto`、`resolution:3k`、`clean_output:true`、原始 PNG 参考图 data URL 与绑定提示词，四缩略图、点第4张、部分状态行「本次完成 4/4 张」、重载后四张与第4张选中状态保留。证据：[`evidence/canvas-e2e-v7.txt`](evidence/canvas-e2e-v7.txt)、[`evidence/test_image_batch.txt`](evidence/test_image_batch.txt)、截图 `screenshots/canvas-15-batch-text2image-1440.png`、`canvas-16-batch-image-edit-1440.png`。

### 5.7 批量参考图保真 + 画布视频生视频（v2.4，2026-12-25）

#### A. 批量参考图不稳定：根因、策略与回执

**现象（真实任务 `task_df585884c4314ba7a0b0`）**：同一张 1280×1706 带印刷标签的罐装商品参考图，提示词「生成a+亚马逊海报+精修加文案+保留商品细节。3k画质」，3K、auto、n=8、`clean_output` 请求 true。8 张均完成且均 2304×3072、`size_applied=matched`，但联系表中 #3/#5/#7 的罐身标签消失、罐体变白，另 5 张有海报文案。参考图逐张上传成功（日志 8/8 使用同一参考），不是附件丢失。

**根因**：旧 `build_image_prompt` 当 `has_ref and clean_output` 时无条件追加「【纯净画面要求】：彻底清除并去除参考图中的所有文字、水印、签名、角标及Logo标记…输出绝对纯净无字画面」。它与用户「加文案」「保留商品细节」直接矛盾；模型每次只能随机服从一条，于是同一批忽好忽坏。把它归为“随机性”不够，真正可修的是提示词规则冲突；高分辨率旧句「重新绘制」也在鼓励重设计主体。

**修复（[`app.py`](../../app.py) `image_copy_intent` / `image_clean_policy` / `build_image_prompt`）**：
1. 文案意图识别先剔除否定短语（不要文字/不加文案/去掉水印文字/不改标签上的文字/no text/without adding text 等），再匹配文案、标题、标语、口号、广告语、卖点、促销语、排版、字体、题字、落款、花字、艺术字、文字/文本、品牌标志、Logo、slogan、headline、typography、lettering、poster copy、caption、text 等；「去掉旧水印并加新文案」「不要文案但要标题」这类混合句按未否定的正向需求判定。
2. 四类回执：`copy_requested_conflict`（有图+请求 on+有文案 → `clean_output_effective:false`，绝对去字停用）、`clean_scoped_to_overlay`（有图+请求 on+无文案 → 生效但只清叠加水印/签名/角标，保留包装印刷信息）、`clean_output_off`（显式 false）、`no_image_reference`（无图）。
3. 提示词从一条长逗号句改为分段：用户原始提示保留在首段；有图时加【参考图保真要求】把主体外形/结构/材质/颜色/包装/标签文字/标识列为必须保留细节，禁止把带标签或图案表面改画成空白、纯色、变白或变形（用户明确要求改动除外）；tier_ref 高清句改为「直接输出 W×H，基于参考图精细还原等比放大，不要把商品重新设计成别的样子」，保留 3K 高分辨率/精确像素/原方向约束；有文案意图时加【文案保留要求】要求清晰排版、未给具体文字可据商品拟写，包装原标签另行保留、新增文案不得覆盖；纯净仍生效时仅生成 scoped【纯净画面要求】；最后保留【直出要求】。
4. 回执在异步任务受理时落盘，`GET /v1/images/tasks/{id}` 与同步 `/v1/images/generations`、`/v1/images/edits` 顶层都返回 `clean_output / clean_output_effective / clean_output_copy_intent / clean_output_reason`；旧 `n=1`/批量/尺寸/失败语义不变。
5. 画布 `runImage` 将 `effective:false + copy_requested_conflict` 写入结果 `cleanOutputNote`；`ImageBody` 用与后端同口径的 `imageCopyIntent()` 在提交前、提交后都显示黄色提示（`data-testid="image-clean-notice"`）。开关 `aria-checked` 仍表示“请求值”，不伪装成已关闭；提示明确解释后端实际生效策略。

**真实打包版复测（[`evidence/real-batch-fidelity-fix-2026-12-25.json`](evidence/real-batch-fidelity-fix-2026-12-25.json)）**：同一参考图同一提示，n=4、auto、3K、`clean_output:true`，任务 `task_74f07e8718d740998ec7`，170.0 秒完成 4/4，回执 `copy_requested_conflict`；四张分别 `d916b669…/d7aedfc7…/efe247df…/50a4e443…jpg`，均 2304×3072 native matched，1,393,383 / 1,754,072 / 1,481,363 / 1,425,875 B，分属两个真实账号。人工回看 [`evidence/batch4-fidelity-fix-contact-sheet.png`](evidence/batch4-fidelity-fix-contact-sheet.png)：**4/4 有清晰中文海报标题/卖点文案，4/4 保留深色膏体、带印刷字样的罐身标签、石头与茶杯，无空白罐**。另单张无文案提示「保留商品细节，提升质感，做成干净的高级电商主图」走 scoped-clean：任务 `task_548a1d9d2fd9499aa8d0`，34.6 秒，2304×3072 JPEG 1,273,032 B，`effective:true, reason:clean_scoped_to_overlay`，回看成片无叠加海报文案、罐体包装标签完整，见 [`evidence/real-edit-scoped-clean-2026-12-25.json`](evidence/real-edit-scoped-clean-2026-12-25.json) 与 `scoped-clean-result-preview.jpg`。

**诚实边界**：生成式重绘不等于像素级复刻；真实样张的包装极小字仍有模型生成的近似笔画，不能保证 OCR 逐字与参考一致。这次修掉的是规则冲突导致的整块标签消失（旧 3/8 → 新 4/4 保留）。真实只复测 n=4 海报+文案与 n=1 scoped-clean；其他商品/语言/版式概率不同，不承诺 100% 逐张服从。离线 [`tests/test_image_reference_fidelity.py`](../../tests/test_image_reference_fidelity.py) 7 组覆盖意图正反例、四类策略、提示词正负断言、异步批 n=2 回执、同步回执与 scoped-clean 批 n=2。

#### B. 视频生视频上画布（v2.4 加入；v2.4.4 保留编辑原片/结尾续拍双模式并支持参考图混合）

> **当前状态（v2.4.4）**：v2.4.2 曾误移除「结尾续拍」，v2.4.3 已恢复。视频生视频下并存 **「编辑原片 · 不续拍」`edit`** 与 **「结尾续拍 · 往下接」`extend`** 两种方式，默认 edit；节点说明分别写明时长含义：编辑原片时长为最终成片时长；结尾续拍时长为新增续拍时长，最终成片=原片+续拍。**v2.4.4 起还可在同一次请求里附加参考图（橙色端口或本地上传），与参考视频一起以 `images[] + videos[]` 送入；详见 §5.7-E。**

- **数据模型**：`VideoNode.mode: 'text'|'image'|'video'`、`videoAction?: 'edit'|'extend'`（默认 `edit`，随节点自动保存并在重载后恢复）、`draftVideo?: RefAsset`（运行时）、`draftVideoId?: string`（持久化）；`VideoResult` 记 `sourceMode/videoAction`。`PORTS.video.inputs = text/image/video`，紫色视频输入与输出 `video` 同类型；`canConnect` 既有类型校验直接允许「上游视频输出→下游参考视频输入」与「→输出预览」。
- **UI**：`VideoBody` 三个主标签 `video-mode-text/image/video`；视频生视频下第二个分段 `video-action-edit`「编辑原片 · 不续拍」/ `video-action-extend`「结尾续拍 · 往下接」（`aria-pressed` 表示当前方式，运行中禁用）。画幅固定 `auto`「跟随原片」并禁用下拉；时长下拉含 `5` 秒并支持探测出的其他 4–30 整数。`video-v2v-note` 随方式变化：编辑写明「不续拍；时长是最终成片时长，默认取原片，可手动调整」；续拍写明「原片保留在前；所选时长是新增的续拍时长（最终成片 = 原片 + 续拍），默认取原片秒数，可手动调整」。提示词标签随方式为「编辑要求 / 续拍内容」，占位提示、运行按钮（「编辑视频 / 续拍视频」）、状态行（「视频编辑 / 视频续拍」）、空态标题与结果卡（「编辑原片 / 续拍原片」）均随 action 准确变化。`RefVideoInput` 预览真实 `<video>`、替换/移除/拖放，提示 MP4/MOV/WebM/3GP ≤40MB ≤120秒，绑定上游时无本地移除按钮并显示 `来自 · 节点名`。三个输入端口时 `.c-node-body.inputs-3` 70px 顶部留白。
- **本地文件与持久化**：[`desktop/src/canvas/assets.ts`](../../desktop/src/canvas/assets.ts) `ACCEPTED_VIDEO_TYPES`、`readVideoAsset` 归一并校验 MIME、40 MiB 上限、data URL；`cacheVideoAsset/readCachedVideoAsset/pruneCachedVideoAssets` 用 IndexedDB `muse2api_canvas_video_drafts/clips`。`serializeNodes` 只把 `draftVideoId` 写进 localStorage（5MB 视频→约 7MB Base64 会撑爆配额并丢掉整个存档）；`normalizeGraphData` 校验 id 与 data URL，并把 video 节点 `videoAction` 归一为 `'extend'` 或默认 `'edit'`；`nodesForExport` 剥离 `draftVideo/draftVideoId`；`CanvasPage` 挂载后按 id 异步回填并清理孤儿。E2E 验证 autosave JSON 不含 `data:video`，reload 后预览/模式/action/结果恢复。
- **执行**：`runVideo` video 模式解析本地 `draftVideo.dataUrl` 或上游 `video` 端口；`asVideoReferenceDataUrl` 对上游 URL 调 `window.museDesktop.readMediaVideoDataUrl(pathname)`，空/运行中/失败分别报明确中文原因；请求体 `{model,prompt,duration,videos:[参考视频dataURL],video_mode:action}`，`action` 由当前所选方式决定（`edit` 或 `extend`），不带 `size`；v2.4.4 起若有参考图则同时带 `images:[参考图dataURL]`，没有则省略 `images`（见 §5.7-E）。上游 `<video onLoadedMetadata>` 探测 `Math.round(seconds)` 夹到 4–30 写回节点时长；用户可手改。编辑原片时该时长是最终成片时长；续拍时是原片之后新增的时长。结果卡标明「编辑原片/续拍原片」，成品可继续作为上游喂下游视频节点。
- **IPC 安全**：`main.cjs` 的 `ipcMain.handle('media:video-data-url')`，与图片读回同样仅 `/v1/media/`、拒绝 `..`/`?#换行`、`redirect:'error'`、仅当前后端 origin，另限视频 MIME `video/(mp4|quicktime|webm|3gpp)`、声明或实际 >40 MiB 拒绝；preload 暴露 `readMediaVideoDataUrl`，`bridge.ts` 加类型，`test_desktop_security.py` 守卫 handler/preload/bridge/素材校验。本版未放宽该边界。
- **自动化**：`desktop/scripts/smoke-canvas.mjs` §10b 在 v2.4.3 的 E2E v11 中覆盖双模式：两个 action 按钮都在、默认 edit、旧说明含最终成片时长；本地上传→`video_mode:'edit'`；重载后 action 与两个入口仍恢复；切「结尾续拍」→`aria-pressed` 切换、说明含新增续拍时长/成片=原片+续拍、按钮和状态变为续拍→POST `video_mode:'extend'`、参考字节一致、无 size（v11 当时未含 `images`，v2.4.4 的混合参考见 §5.7-E）→渲染续拍成片并标「续拍原片」→自动保存节点与结果均为 extend；下游视频节点默认 edit 且仍可选择 extend。当前结果见 §5.7-D 与 §9.0-v2.4.3。`probe-real-v2v-canvas.mjs` 恢复编辑+续拍两阶段真实验证脚本（本次未再花真实额度运行）。

#### C. v2.4.1：补齐「视频素材」输入节点（2026-12-25）

**触发**：用户截图里「视频素材→视频生视频」链路已有「文本提示」「图片素材」，而「参考视频输入」只能靠节点内上传或上游视频模型生成，没有独立可连的本地视频来源。用户指出「缺了视频参考输入的节点」；本版新增专用源节点，而不是让橙色图像端口隐式接受视频。

- **模型/类型**：`CanvasNodeType` 增加 `'videoAsset'`；`VideoAssetNode { type:'videoAsset'; draftVideo?: RefAsset; draftVideoId?: string }`；`PORTS.videoAsset = { inputs: [], outputs: [{ id:'video', type:'video', label:'视频输出' }] }`；`NODE_META.videoAsset = { label:'视频素材', english:'VIDEO IN', family:'input', blurb:'上传参考视频，输出视频', accent:'#b39bff', runnable:false }`；`LIBRARY_ORDER = ['prompt','asset','videoAsset','chat','image','video','preview']`。`outputValue(videoAsset)` 返回 `draftVideo.dataUrl`；`createNode`、`duplicateNode`、`nodeLabel` 等通用逻辑自动适用；不进入 `RUNNABLE_TYPES`，工作流运行不调用后端。
- **界面**：`CanvasNode.tsx` 的 `ICONS.videoAsset=Film`，`VideoAssetBody` 用已有 `readVideoAsset/cacheVideoAsset`（经 `CanvasPage.pickVideoFile`）上传；原生 `<video controls muted playsInline preload=metadata>` 预览，徽标「已载入视频素材」，**文件名/大小显示在播放器下方独立一行**（避免与原生控件重叠），替换/移除按钮，空态 dropzone 支持点击/拖入并写明格式、40 MB、120 秒与仅本机处理。就绪状态行「视频素材就绪 · 可从「视频输出」端口连出」。CSS 新增 `.c-video-asset-preview`（高度 174px、紫色边、contain 黑底）与 `.c-video-asset-info`。
- **数据流**：`视频素材.video 输出`（紫）→ `视频生成.video 输入`。`CanvasPage.resolveVideoReference` 走 `latestSource(node.id,'video')` 取到 data URL，`asVideoReferenceDataUrl` 对 `data:video/` 原样返回，`runVideo` 放进 `videos[0]`；型别校验仍拒绝橙色图像输出接紫色视频输入。也可接 `输出预览.video 输入`，预览节点原逻辑直接 `<video src=mediaUrl(dataURL)>` 播放。素材源与视频生成节点本地草稿/生成结果可同时存在，**连线上游优先于节点内上传**（与图像绑定规则一致）。
- **持久化/迁移**：`serializeNodes` 对 `video` 与 `videoAsset` 都把大 `draftVideo.dataUrl` 剥离，只写 `draftVideoId`；`normalizeGraphData` 对 `videoAsset` 校验 data URL 前缀 `data:video/(mp4|quicktime|webm|3gpp);base64,`、长度上限与 id 字符集；`nodesForExport` 删除 `draftVideo/draftVideoId`；`CanvasPage` 挂载时把 `video`/`videoAsset` 的 `draftVideoId` 一起保留并异步从 IndexedDB 回填，清理失联孤儿。旧存档无此类型不受影响；旧文档出现未知类型仍被忽略。
- **回归**：`smoke-canvas.mjs` 快速添加计数由 6→7；新增 §10c：空白画布→节点库「视频素材」卡片文案→添加→上传演示 MP4（26,530 B）→节点预览就绪/名称/大小正确→添加视频生成并切视频生视频→拖紫线→边 `data-edge-type=video` 且 `from/to` 端口正确→目标节点绑定预览标注「来自 · 视频素材」→运行请求 `video_mode:'edit'`、`videos:[data:video/mp4;base64,…]` 解码字节与上传相同、无 `images/size`→结果卡显示编辑后成片→localStorage 不含 `data:video` 且源节点仅 `draftVideoId`→reload 后 IndexedDB 回填素材预览、紫色连线与生成结果全部恢复。v9：**exit 0、26 PASS、renderer errors none、20 张截图**；新截图 [`screenshots/canvas-22-video-asset-source-edit-1440.png`](../screenshots/canvas-22-video-asset-source-edit-1440.png)。
- **打包/边界**：重新 `dist:dir` 后 [`evidence/package-v2.4.1-integrity.txt`](evidence/package-v2.4.1-integrity.txt) 核对新 asar JS/CSS 与 dist、main/preload、后端 app.py 全部一致；[`evidence/packaged-smoke-v9.txt`](evidence/packaged-smoke-v9.txt) 确认真实 exe 节点库 7 项含「视频素材」、其余既有门禁不变。新节点的真实付费链路未再额外消耗额度：它输出的 data URL 由 E2E 与上传字节逐字节核对并沿已真实验证过的 `videos[]→/v1/videos` 路径发送；真实付费 edit/extend 证据仍来自同一视频节点，见上。

#### D. v2.4.3：恢复「结尾续拍」——撤销 v2.4.2 的误移除（2026-12-25）

**经过与更正**：v2.4.2 把用户当时那句「去掉，其他不变」错误理解为“移除画布上的结尾续拍入口”，据此删掉了双模式切换并推送。用户在收到推送后明确指出「我没说过让你移除这个」。这是助手对需求的误判，不是用户确认过的删功能要求。v2.4.3 立即撤销该移除，**完整恢复编辑原片与结尾续拍双模式**；原后端 `/v1/videos` 的 `video_mode:"edit" | "extend"` 能力从未改动。

**恢复内容**：
1. [`desktop/src/canvas/model.ts`](../../desktop/src/canvas/model.ts)：恢复 `VideoNode.videoAction?: 'edit'|'extend'` 与 `createNode('video')` 默认 `'edit'`；`normalizeGraphData` 重新写 `merged.videoAction = merged.videoAction === 'extend' ? 'extend' : 'edit'`。v2.4.2 存档若没有该字段，自动归一为默认 `edit`，用户仍可点「结尾续拍」并持久化；`VideoResult.sourceMode/videoAction` 如实记录编辑或续拍结果。
2. [`desktop/src/canvas/CanvasNode.tsx`](../../desktop/src/canvas/CanvasNode.tsx)：恢复 `action` 派生和 `.c-video-action` 分段：`video-action-edit`「编辑原片 · 不续拍」/ `video-action-extend`「结尾续拍 · 往下接」，点击写回 `videoAction`。`StatusLine`（视频编辑/视频续拍）、`RunButton`（编辑视频/续拍视频）、提示标签（编辑要求/续拍内容）、占位提示、空态标题/描述、结果卡（编辑原片/续拍原片）全部按 action 切换。**新增时长说明防混淆**：编辑方式下 `video-v2v-note` 明确「时长是最终成片时长，默认取原片，可手动调整」；续拍方式下明确「原片保留在前；所选时长是新增的续拍时长（最终成片 = 原片 + 续拍），默认取原片秒数，可手动调整」。
3. [`desktop/src/pages/CanvasPage.tsx`](../../desktop/src/pages/CanvasPage.tsx)：`runVideo` 恢复 `action` 分支，`what/failLabel/markRunning/doneLabel` 随 edit/extend 区分；视频生视频请求体恢复 `{...,videos:[...],video_mode:action}`，结果为 `videoAction:action`。
4. [`desktop/src/styles/canvas.css`](../../desktop/src/styles/canvas.css)：恢复 `.c-segment.c-video-action` 及按钮字号规则，与 v2.4/v2.4.1 的视觉一致。
5. [`desktop/scripts/smoke-canvas.mjs`](../../desktop/scripts/smoke-canvas.mjs)：mock 恢复 `extend → /v1/media/mock-video-extended.mp4`；§10b 完整验证双模式入口、默认 edit、编辑载荷/结果/自动保存、重载后两入口和 edit 状态恢复、切换到 extend 后说明与按钮状态、extend 请求体（`video_mode:'extend'`、参考字节一致、无 size/images）、续拍成片渲染与 `action/result=extend` 自动保存。链式用例从上游「续拍成片」读回后由下游默认 edit 再编辑，并断言下游仍有 extend 选项。`waitSaved` 增加超时诊断信息。
6. [`desktop/scripts/smoke-packaged.mjs`](../../desktop/scripts/smoke-packaged.mjs)：真实打包 exe 切入视频生视频后读取 `.c-video-action` 与两个 `video-action-*`：默认 edit 的 `aria-pressed=true`、extend 为 false，按钮/状态/说明正确；点击结尾续拍后断言切换为 extend 激活、说明含「新增的续拍时长」「最终成片 = 原片 + 续拍」、按钮/状态变为续拍。截图 `packaged-02-canvas-1440.png` 即续拍选中状态。
7. [`desktop/scripts/probe-real-v2v-canvas.mjs`](../../desktop/scripts/probe-real-v2v-canvas.mjs)：恢复两阶段真实探针（edit + extend），先断言界面存在两个 action 按钮，证据仍写 `real-canvas-v2v-2026-12-25.json`；本次修复是回退错误删除，未再消耗真实视频额度重跑该付费探针。
8. 文档：[README](../../README.md) 的二开总览移除误写的“画布续拍已移除”条目并增加更正记录；[桌面端 README](../../desktop/README.md)、本文件、[视频生视频协议文档](VIDEO_TO_VIDEO_PROTOCOL.md) 改为 v2.4.3 双模式现状。历史真实截图（v2.4 打包版编辑与续拍）重新作为有效证据引用。

**验证（真实执行）**：`npm run typecheck` exit 0；`npm run build` 成功（JS `index-C5aj_jsG.js` 971.22 kB、CSS `index-CG_fmY0X.css` 102.91 kB）；`node scripts/smoke-canvas.mjs` → [`evidence/canvas-e2e-v11.txt`](evidence/canvas-e2e-v11.txt) **exit 0、26 条 PASS、renderer errors none、20 张画布截图、CANVAS E2E PASS**；`npm run dist:dir` 后 [`evidence/package-v2.4.3-integrity.txt`](evidence/package-v2.4.3-integrity.txt) **INTEGRITY PASS**，真实 exe 冒烟 [`evidence/packaged-smoke-v11.txt`](evidence/packaged-smoke-v11.txt) **exit 0、renderer errors none**。

**边界**：恢复的是画布 UI、节点状态、请求分支与对应测试；后端提示词/引擎未改。真实付费 edit/extend 成功证据仍为 v2.4 同一后端路径（见 §9.0-v2.4 与协议文档证据二，两阶段各消耗一次真实额度）；本轮未再花真实额度重跑付费探针。延长时长仍由上游实际输出决定，15 秒原片 + 续拍 15 秒约 30 秒是按“原片+新增”规则推算，未专门用 15 秒参考片计费验证。

#### E. v2.4.4：视频生视频修复——接了图片素材/本地上传参考图却未加入生成（2026-12-25）

**现象（用户截图）**：画布上「图片素材」（一名穿黑色礼服的人物）的橙色输出接到「视频生成」节点的「参考图输入 ← 图片素材」；「视频素材」的紫色输出接到「参考视频输入 ← 视频素材」；文本提示写明「按照视频结尾继续续接拍摄，可以出现或者其他人或物…」；方式选「结尾续拍 · 往下接」。节点只显示参考视频预览，实际生成时上传的图片没有参与。

**根因定位（逐层核对）**：
1. **前端请求体丢掉图片（直接原因）**：[`CanvasPage.tsx`](../../desktop/src/pages/CanvasPage.tsx) `runVideo` 原逻辑只写 `if (fromImage) refs=[await resolveReference(...)]`、`if (fromVideo) videos=[await resolveVideoReference(...)]`；`fromVideo` 分支完全没有读取 `inputs.image` / `snapshot.draftImage`，所以 `refs=[]`，`if (refs.length) body.images=refs` 永远不执行。视频生视频的 POST 只有 `videos`、`prompt`、`duration`、`video_mode`，没有 `images`。橙色线在画面上接通并不代表请求里有图。
2. **界面在视频模式隐藏参考图**：[`CanvasNode.tsx`](../../desktop/src/canvas/CanvasNode.tsx) `VideoBody` 只在 `mode==='image'` 时渲染 `RefImageInput`（起始首帧），`mode==='video'` 只渲染 `RefVideoInput`。接线后用户看不到任何图片预览/来源，也没有提示图片被忽略，形成“看起来生效、实际不生效”的静默失败。
3. **后端混合顺序缺口（次生问题）**：[`app.py`](../../app.py) `create_video` 原来只在 `video_mode` 为 `edit/restyle/编辑` 时调用 `videos_first`；`extend` 若同时收到 `images`+`videos`，附件顺序是图片在前、视频在后，而 muse.ai 会把第一个附件当作底片/起始画面，可能让参考图顶替参考视频，导致续拍/编辑的底片错误。后端本身一直支持混合参考，`build_video_prompt` 也能描述多种附件，但对混合上传没有明确要求模型必须使用参考图。

**修复**：
1. **请求体同时带图与视频**：`runVideo` 在 `fromVideo` 分支先解析必需参考视频；若橙色 `image` 端口有连线（`edgesRef` 中存在 `to.node===id && to.port==='image'`）或 `snapshot.draftImage?.dataUrl` 存在，则调用 `resolveReference(snapshot,'参考图')` 取绑定上游图片（图片节点生成的 URL 经 `asReferenceDataUrl`→`media:data-url` 回读）或本地 data URL，填入 `refs`，最终请求 `{model,prompt,duration,videos:[参考视频],images:[参考图],video_mode:'edit'|'extend'}`。上游图像节点在线但还没有输出时会抛出明确中文原因并阻止运行（不静默丢图、不消耗额度）。未接参考图且无本地参考图时 `refs` 为空，不发送 `images`，旧行为不变。图生视频/文生视频逻辑未动。
2. **界面可见、可本地补充**：`VideoBody` 的 `fromVideo` 分支在参考视频/方式说明之后新增 `data-testid="video-image-ref-section"` 的「参考图（可选）」区域，复用橙色 `RefImageInput`（绑定预览 `bound-ref-preview`、来源标注「来自 · 图片素材」/「来自 · 上游图像」、空态 dropzone、本地预览可替换/移除、`ref-file-input`）。标签右侧显示「来自 · 图片素材」/「本地上传」/「可接图片素材或本地上传」。`data-testid="video-image-note"` 写明：连了图片素材或在这里上传，会随本次请求一起送入，作为主体、人物、商品、场景或风格参考，与参考视频同时生效；不用也可留空。CSS `.c-video-image-ref` 用紧凑高度（预览 88px、等待 54px、dropzone 58px）控制节点高度。本地参考图保存在节点 `draftImage`，随 localStorage 自动保存并重载恢复；依旧不把大视频字节写进 localStorage。
3. **后端顺序与混合参考提示**：[`app.py`](../../app.py) 新增 `_VIDEO_REFERENCE_FIRST_MODES = {edit,restyle,编辑,extend,continue,续拍,延长}` 与 `video_reference_order(mode, refs, kinds)`；`create_video` 用它替代只对 edit 排序的旧条件。参考视频始终排为第 1 个附件（`@Video1`），参考图排后（`@Image1…`），底片/续拍原片仍是视频。`build_video_prompt` 在 `kinds` 同时含 `video` 与 `image` 时追加：**「混合参考要求：@ImageN（[图N]）… 与参考视频是同一批附件，必须同时纳入本次生成，不得忽略、丢弃或只把参考图当作文本描述。参考视频按上面的方式处理；参考图中的主体、人物、服装、商品、场景或风格特征须按用户要求实际出现在结果中（参考图是附加参考，不得让它顶替参考视频作为底片或成片，也不得把参考图原样当视频返回）」**。具体用途仍以用户提示词为准；纯视频/纯图片/文生视频不带该句。
4. **未改动的边界**：仍走原 `/v1/videos` 的 `images[]`、`videos[]`、`video_mode` 字段，无新端点、无新依赖、无额度策略变化。前后端仍各自做既有的大小/MIME/数量校验（参考素材合计最多 10 个、单个 ≤40 MiB、合计 ≤100 MiB、视频 ≤120 秒）。

**验证（离线/真实 Electron，零真实额度）**：
- **后端单测**：扩展 [`tests/test_muse_v2_models.py`](../../tests/test_muse_v2_models.py) 第 5 组：`video_reference_order` 在 edit/extend/中文别名均把 video 排第一、未指定模式保持原顺序；混合 extend/edit 提示含对应编辑/续拍指令、`@Video1` 第1个附件（视频）、`@Image1` 第2个附件（图片）与「混合参考要求」；纯图片与纯视频不追加混合句。exit 0。
- **后端路由回归**：新增 [`tests/test_video_mixed_references.py`](../../tests/test_video_mixed_references.py)，用标准库 ASGI Client 真实走 `POST /v1/videos` → 任务轮询（仅把媒体规范化与生成 worker 换成本地假实现，无账号/网络/Chromium/计费）。`extend` 与 `edit` 传入 `images=[图片] + videos=[视频]`，断言 worker 最终 `reference_images == [视频, 图片]`、任务 `api_prompt` 中视频为附件1/图片为附件2且含续拍或编辑指令+混合参考要求；纯视频 extend 与纯文本文生视频保持原样。exit 0。
- **画布 E2E**：[`desktop/scripts/smoke-canvas.mjs`](../../desktop/scripts/smoke-canvas.mjs) §10b：图片素材→视频节点橙色端口，切视频生视频后断言「参考图（可选）」绑定预览存在、来源「来自 · 图片素材」、说明含「一起送入」；本地上传参考视频后切到编辑/续拍，分别验证 `images[0]` 与上传 PNG 的 data URL **逐字节相同**、`videos[0]` 与上传 MP4 **逐字节相同**、`video_mode` 分别为 `edit`/`extend`、无 `size`，编辑与续拍成片正常渲染，重载后绑定参考图、动作、结果都在；下游无参考图节点断言 `!('images' in req)`。§10c：视频素材节点连到视频节点后，再在视频节点内本地上传参考图，断言 `images[0]` 为该 PNG、`videos[0]` 为视频素材字节，自动保存含小 `draftImage` 与 `draftVideoId` 且不含 `data:video`，重载后本地参考图预览、视频素材预览、紫色连线、结果全部恢复。结果：**exit 0、26 条 PASS、renderer errors none、20 张画布截图、CANVAS E2E PASS**，原始输出 [`evidence/canvas-e2e-v12.txt`](evidence/canvas-e2e-v12.txt)。
- **打包与真实 exe 冒烟**：[`evidence/package-v2.4.4-integrity.txt`](evidence/package-v2.4.4-integrity.txt) 核对 asar JS/CSS、main/preload、后端源码与仓库一致并含新标记与 `video_reference_order`；[`evidence/packaged-smoke-v12.txt`](evidence/packaged-smoke-v12.txt) 真实新 exe exit 0，切入视频生视频确认双模式与「参考图（可选）」区域出现，默认模板中上游图像节点未产出时显示等待提示。详见 §9.0-v2.4.4。

- **真实付费上游复核（一次真实 extend 混合请求）**：新打包版运行实例 `127.0.0.1:18610`，仅用本机认证 API 提交 `model:muse-video-2.0, duration:5, video_mode:"extend", videos:[5秒橙底双玻璃杯 MP4], images:[深色罐装商品 real-canvas-asset-0.jpg]`。任务 `task_1c7d9f673e934707ac03` 84.4 秒 `completed`，输出 `4a2a7fc331c24b7ea0bf2791a649dc38.mp4` 1,667,292 B、H.264 High 720×720、24fps、AAC、**5.00 秒**。`api_prompt` 实测含「1 张图片、1 段视频」「[视频1] / @Video1 是第 1 个附件（视频），[图1] / @Image1 是第 2 个附件（图片）」、续拍指令与完整【混合参考要求】。抽帧：0.2s 保持原橙底双玻璃杯；2.5s 深色瓶盖/罐口从画面下方进入；4.5s 整只深色玻璃罐完整出现在双杯前方，黑色瓶盖、白色标签与标签上的汉字清晰可辨，外观与参考图一致——**真实上游确实接收并使用了同时上传的参考图**。证据 [`evidence/real-video-mixed-extend-2026-12-25.json`](evidence/real-video-mixed-extend-2026-12-25.json)、抽帧 [`evidence/real-video-mixed-extend-frames/contact-sheet.png`](evidence/real-video-mixed-extend-frames/contact-sheet.png)。

**边界**：请求侧“图片未发送”的根因已由代码、单测、真实 `/v1/videos` 路由、真实 Electron E2E、重新打包 exe 冒烟与一次真实付费混合续拍六层确认。真实付费仅测了这一组「商品参考图 + 5 秒参考视频 → extend」案例，模型对其他人像/商品/复杂提示的服从度、标签小字逐字准确性不保证；**本次混合续拍界面所选 5 秒，成片为 5.00 秒，并未出现纯视频续拍曾见的 5+5→10 秒叠加**，说明混合参考时上游时长行为可能与纯视频续拍不同，成片时长以实际上游返回为准，前端仍提交所选 duration。未再付费实测 edit 混合模式（由同一路由与提示词测试覆盖）。

### 5.8 视频生成「全能参考」（v2.5.0，2026-12-25）

完整协议、API、数据流与边界见独立文档 [`OMNI_REFERENCE_PROTOCOL.md`](OMNI_REFERENCE_PROTOCOL.md)；这里是画布实现摘要。

**P0 协议定位**：`VideoRequest` 的 `images/videos/audios/files` 原本就能合计带 10 个参考，引擎逐个挂载到上游并排除上传素材哈希；`build_video_prompt` 原本能写 `@Image1…/@Video1…` 对照。缺口是 (1) 无“全新创作、素材只作参考、不默认编辑/续拍”模式；(2) 画布每种素材只能一个，没有多选、编号、移除、草稿恢复。不是简单把已有视频按钮改个名字。

**后端**（[`app.py`](../../app.py)）：
- `_VIDEO_OMNI_REFERENCE_MODES = {"reference","omni","universal","全能参考","参考生成"}`；`is_video_omni_reference_mode` 统一识别（strip + lower）。`create_video` 在本机准备附件/入队前检查：模式为全能参考但无任何参考素材 → HTTP 400 `全能参考至少需要上传一个参考素材（参考图、参考视频、音频或文档）`。
- `video_reference_order` 只对 edit/extend 等编辑模式视频优先；全能参考不改顺序。前端发送的图片先于视频，后端 `_video_references` 也按 `images → videos → audios → files` 汇总，因此附件编号稳定为：所有图 `@Image1..N`，所有视频 `@Video1..M`。
- `build_video_prompt` 对全能参考特判：开头改为「基于本次上传的参考素材（N 张图片、M 段视频…）进行全能参考视频创作」+ 编号对照；**不走**普通单图的「第一帧参考图」、多图的「以第一张作为主要起始画面」、图生视频字样或固定首帧约束；`video_mode_instruction("reference", kinds)` 追加明确的创作任务说明（素材不是必须编辑/续拍的底片、不默认沿用原片时长或续拍、按用户 @ 实际调用全部附件、仅用本次附件、不返回素材本身）。图片+视频同时存在时**不追加**旧【混合参考要求】（那是 edit/extend 的视频为底片语义）。纯文生/普通多图/单视频 edit/extend 原行为不变。

**模型与存储**（[`model.ts`](../../desktop/src/canvas/model.ts)、[`assets.ts`](../../desktop/src/canvas/assets.ts)）：
- `VideoNode.mode` 增加 `'omni'`；`VideoResult.sourceMode` 增加 `'omni'`，结果卡注明「全能参考」。节点运行时 `omniRefs?: RefAsset[]`（按上传顺序，可混合本地图片/视频），自动保存安全字段 `omniRefIds?: string[]`。
- `serializeNodes` 在运行时数组非空时剥离字节、只写 id；`nodesForExport` 剥离 `omniRefs/omniRefIds`；`normalizeGraphData` 只接受 `image/*` 或合法 `video/(mp4|quicktime|webm|3gpp);base64,` 的 data URL，逐项限长、去重、最多 10 个，缺失的运行时数组由 id 回填。旧存档没有新字段自动按空处理。
- IndexedDB `muse2api_canvas_video_drafts/clips` 新增通用图片/视频缓存读取（`cacheReferenceAsset` / `readCachedReferenceAsset` / `removeCachedReferenceAsset`），保持原视频接口兼容。应用启动 hydrated 时 `prune` 同时保留 `draftVideoId`、`omniRefs`、`omniRefIds`，不让本地参考被视频草稿清理误删；读取时验证 data URL 类型前缀与最大长度。

**画布运行**（[`CanvasPage.tsx`](../../desktop/src/pages/CanvasPage.tsx)）：
- `addOmniRefs(nodeId, files, kind)`：真实隐藏 `multiple` 文件输入一次可交多个文件；逐个 `readImageAsset` / `readVideoAsset`（格式、非空、单文件 ≤40 MiB），视频 MIME 规范化；总计含已连接端口不超过 10；本地累计不超 100 MiB；缓存成功与否给出可见提示，缓存失败仍可本次运行。处理成功后一次性更新 `omniRefs/omniRefIds`，进撤销栈和自动保存。
- `runVideo` 的 `fromOmni` 分支：先检查 `omniRefIds` 中是否有尚未从缓存回填的缺失项；若橙色端口已接先 `resolveReference` 取上游图，紫色端口已接先 `resolveVideoReference` 取上游视频（上游未就绪则明确阻止）；再按托盘顺序把本地 `data:image/*` 放入 `images[]`、`data:video/*` 放入 `videos[]`。零素材阻止；图+视频总数>10 或本地字节>100 MiB 阻止；错误显示在节点红框且不发请求。这些校验与后端独立双重执行。
- 请求：`POST /v1/videos {model, prompt, duration:Number, size, video_mode:'reference', images?:string[], videos?:string[]}`；只传一类时省略另一数组。运行中提示「全能参考」/「正在提交全能参考任务…」，完成标「全能参考生成完成」。不发送 `edit/extend`，不探原片时长，不把 `size` 设 `auto`。轮询、媒体库刷新、成片输出与其它模式共用。成功条件只表示上游回传成片，实际素材采用以样片为准。

**界面**（[`CanvasNode.tsx`](../../desktop/src/canvas/CanvasNode.tsx)、[`canvas.css`](../../desktop/src/styles/canvas.css)）：
- 第四 tab `video-mode-reference`「全能参考」（`Layers` 图标）；切到 omni 时若 `size` 原为 `auto` 选回 `16:9`，其他既有草稿保留。运行时禁用切换/增删。空闲状态「就绪 · 全能参考」，按钮「全能参考生成」，空态标题「准备全能参考创作」。
- `OmniReferenceTray`（`omni-reference-tray`）：头部计数 `已选 总数/10 · 图片 N · 视频 M`；绑定端口用紧凑行 `omni-bound-image` / `omni-bound-video` 显示 `@Image1`/`@Video1`、来源节点、已接入或等待上游；本地素材用三列网格 `.c-omni-grid` 缩略卡，橙色图 `@ImageN`、紫色视频 `@VideoN`，各带 × 移除 `omni-remove-image-N`/`omni-remove-video-N`、文件名、大小。空态 `omni-empty` 说明可一次多选或从端口接入；缺缓存 `omni-missing-warning`（或运行前红框）；两个添加按钮 `omni-add-images`/`omni-add-videos` 带加载旋转态，数量满 10 或另一类读取中禁用。
- 缩略图上的 `@ImageN`/`@VideoN` 是按钮：点击把对应 token 追加到本地 `draftPrompt`（必要时补空格）；绑定上游文本时只读，标签禁用并提示在上游写。编号在 `OmniReferenceTray` 与 `runVideo` 使用同一规则：端口素材先占位，本地同类型顺延，删除后自动重排。说明 `video-omni-note` 明确「多张参考图 + 多段参考视频」、合计上限、标签可点、全新创作、时长画幅自选及实际时长以上游为准。截图 [`canvas-23-omni-reference-1440.png`](screenshots/canvas-23-omni-reference-1440.png)、[`packaged-04-canvas-omni-1440.png`](screenshots/packaged-04-canvas-omni-1440.png)。

### 5.9 图片素材操作 + 提示词 @ 引用与提交转换（v2.6.0，2026-12-25）

完整契约、边界和实测见 [`PROMPT_MENTIONS.md`](PROMPT_MENTIONS.md)。摘要：

- **图片素材按钮**：`AssetBody` 已载入分支改为 `<><div class="c-asset-preview">图片/角标/文件名条</div><div class="c-asset-actions c-image-asset-actions" data-testid="asset-actions"><button data-testid="asset-replace">替换</button><button data-testid="asset-remove">移除</button></div></>`。按钮不再位于 `overflow:hidden` 的 132px 预览内；`onPickFile` 读新图覆盖 `asset`，移除写 `asset:undefined`，仍走同一撤销/自动保存/导出路径。
- **`mentions.ts` 纯函数**：`findMentionTrigger(value,caret)` 找最近未闭合的 `@query`（query 不含空白/换行/第二个@，≤60）；`filterMentionAssets` 图片在前视频在后，按名称/图片视频关键词/id 不区分大小写筛选；`collectMentionAssets(nodes)` 汇总本画布仍上传的 RefAsset（asset / videoAsset.draftVideo / image.draftImage / video.draftImage,draftVideo,omniRefs[]），按 id 去重；`makeMentionLabel` 生成 `@文件名`，同 id 复用，同名不同 id 加 `#2`…；`activePromptMentions` 只取 label 仍在文本中的元数据（长标签优先）；`resolvePromptMentions` 返回替换文本、实际使用项、缺失项，不猜号。
- **`MentionTextarea`**：受控 `<textarea>` 保留原 `data-testid`、`.c-textarea` 样式与表单行为；`onChange` 更新上层文本并刷新 trigger，`onCompositionStart/End` 兼容中文输入法，`onKeyDown` 处理 ↑↓/Enter/Tab/Esc，`onBlur` 关闭。浮层 `createPortal(..., document.body)`，`position:fixed` 按 textarea 视口矩形定位、空间不足向上（`.is-above translateY(-100%)`），宽 300–372px，最大高 280px。行 `mention-option-{kind}-{n}` 带 `data-asset-id/kind/name`、真实 `<img>` 或静音 `<video preload=metadata>` 缩略、大小、橙/紫类型徽标；底部 `.c-mention-foot` 固定说明「提交时自动转为 @ImageN / @VideoN」。无素材/无匹配有单独空态。选中替换触发词为 `label + ' '`，光标定位其后；`requestAnimationFrame` 恢复焦点/位置。
- **启用条件与元数据**：`CanvasPage` 渲染节点时 `mentionsEnabled = node.type==='video' || (node.type==='prompt' && 存在 prompt.text→video.text 的直连边)`；其它文本节点保留原普通 textarea。`PromptBody` 存 `PromptNode.text + mentions`，`VideoBody` 本地 `BoundPrompt` 存 `draftPrompt + draftMentions`；`PromptMention{label,assetId,kind,name}`。视频节点的 `BoundPrompt` 在上游已连接时仍只读显示上游文本（含可读标签），需在上游编辑 @。
- **提交映射**：`promptMentionsFor(node)` 取上游文本节点 `mentions` 或本地 `draftMentions`；`runVideo` 生成 `refs[]/videos[]` 时同步维护 `imageIds[]/videoIds[]`（上游素材节点用 asset.id/draftVideo.id，生成型上游无上传 id 只占位，本地 omni/draft 用 RefAsset.id）。全能参考在现有端口/托盘附件后，对活动引用中未附着的 id 从 `collectMentionAssets` 找到原 data URL 按文本首次出现顺序追加到对应类型并计字节/数量。随后 `imageIds[i]→'@Image'+(i+1)`、`videoIds[j]→'@Video'+(j+1)`，`resolvePromptMentions` 替换写入请求 `prompt`。若 `missing` 非空，在 try 内抛出含文件名的中文错误，`markInvalid` 红框，不发请求。规范 token（含托盘点击直接写入的）没有元数据则原样保留。聊天/图像节点的提交不做转换。
- **自动保存/重载/导入**：`normalizeGraphData` 的 `sanitizeMentions` 逐项校验（label 以@、长度2–110；assetId 字符集/长度；kind；name长度；label/assetId去重；≤40），合法保留，非法删字段。自动保存直接带可读 text/draftPrompt 与 mentions；重载恢复可编辑文本和映射。导出仍带可读文本和元数据（图片素材资产本身也导出），本地视频/托盘素材字节本就剥离，导入缺素材时按缺失报错。

## 6. 交互规范（可当用户手册）

### 6.1 鼠标 / 触控板

| 操作 | 效果 |
|---|---|
| 左键拖节点标题栏 | 移动节点（若它属于多选，整个选区一起移动）；连线实时重算；松手记一步撤销 |
| 左键从节点库项拖到舞台 | 在落点创建该类型节点（居中于落点上方 70px 处） |
| 单击节点库项 `＋` | 在现有图右侧新开一列、纵向错开避让并自动 Fit 展示新节点 |
| 左键拖舞台空白（选择模式） | 拉出框选矩形，命中即选；从任意方向拖动均可（起止坐标自动归一化） |
| 左键拖分组标题条 | 移动整个分组及其空间内成员节点，保持组内连线 |
| 左键拖分组右下角握把 | 自由改变分组框宽高（最小 180×110）；成员关系按节点中心是否在框内动态计算 |
| 单击节点 | 单选并弹出上下文工具条；`Shift/Ctrl` 单击增减多选 |
| 单击连线 | 选中连线；再按 `Delete` 删除 |
| 悬停连线 | 显形中点 `×`；移入 `×` 点击删除 |
| 滚轮 | 以鼠标所指世界坐标为中心缩放，连续平滑 `exp(-deltaY*0.0014)`；范围 15%–400% |
| 鼠标中键拖 / 按住空格左键拖 / 切到抓手工具后左键拖 | 平移视口，无边界 |
| 双击空白 | 在光标处打开快速添加浮窗并自动聚焦搜索框；输入名称/英文/描述关键词过滤；点击或 `Enter` 添加第一项到光标；`Esc` 关闭 |
| 双击节点标题 / 分组标题 | 内联重命名；`Enter` 提交，`Esc` 取消，失焦提交 |
| 双击节点库/其他输入框 | 不触发画布快捷键（按键目标为 input/textarea/select/contentEditable 时直接放行） |

> 框选取两次指针位置的最小/最大坐标归一化矩形，再按节点外接框相交/覆盖命中；测试从左上拖到右下，反向拖动走同一归一化路径。

### 6.2 键盘快捷键（仅焦点不在输入控件时生效）

| 快捷键 | 动作 |
|---|---|
| `Ctrl+Z` | 撤销 |
| `Ctrl+Y` / `Ctrl+Shift+Z` | 重做 |
| `Ctrl+A` | 全选所有节点（清空分组/边选择） |
| `Ctrl+G` | 把当前选中的一个或多个节点按其外接框打成分组 |
| `Ctrl+Shift+G` | 解散当前选中的分组（保留其中节点） |
| `Ctrl+D` | 复制选中节点（保留内部连线、偏移摆放并选中副本）；若选中的是分组则复制分组及其成员 |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | 复制 / 剪切 / 粘贴节点选区；粘贴保留选区内部连线，外部连线不复制，多次粘贴逐次错开 |
| `Delete` / `Backspace` | 优先删选中节点（级联删边）→ 否则解散选中分组（不删节点）→ 否则删除选中连线 |
| `Space`（按住） | 临时切为抓手，左键拖平移；松开或窗口失焦恢复 |
| `Esc` | 依次取消进行中的连线、关闭快速添加、关闭模板菜单（不误删选择） |

### 6.3 选中上下文工具条（底部左）

- 选中节点：类型色点 + 名称（多选显示「已选 N 个节点」）+ 6 个节点色板 + 恢复默认 `×` + 打组 + 复制 + 删除。
- 选中分组：分组色点 + 标题 + 成员数 + 6 个分组色板 + 复制（连同成员）+ 解散。未选中时该条隐藏，中间手势提示条显示；选中后提示条让位，二者不重叠。

### 6.4 分组语义

- 分组只描述**空间**：节点中心落进分组矩形就属于该组，移动/缩放分组框或节点进框都会实时更新成员数与随组移动集合。
- 移动分组标题条：该组当前成员节点全部跟随位移；解散分组不删除节点也不删除连线；复制分组会复制框内节点、内部连线和新分组。
- 分组属于文档图数据，参与撤销、自动保存、导入导出。
- 分组框本体的空白区域不拦截舞台手势：在框内空白处仍可拖框选或平移；只有标题条与右下握把可交互。

---

## 7. 历史记录、持久化与工作流文件

### 7.1 撤销 / 重做

- 快照内容：`nodes + edges + groups + name`；**不包含**视口平移缩放（取景不是文档编辑，不占 undo 步）。
- 最多保留 `MAX_UNDO_STEPS = 100` 步；新编辑清空 redo 栈。
- 连续输入（节点文本/草稿、标题）同一字段 700ms 内合并为一步，避免每字一撤；不同控件各记一步。
- 典型一步：添加节点、拖拽松手、拖动分组、缩放分组、改色、重命名提交、建边、删边、改接、断开、复制/粘贴/删除、打组/解散、模板替换、导入。
- 拖拽没有产生位移不记步；改接非法落点不消耗历史；执行工作流过程中禁止撤销/重做（运行态由执行器管理）。
- 工具栏撤销/重做按钮在不可用时置灰并带 title 快捷键提示。

### 7.2 自动保存（本机草稿）

- 存储键沿用 `muse2api_canvas_v1`，现在写入 `version: 2` 结构（`name / nodes / edges / groups`）；读取兼容 `version: 1`（无 groups/label/color）自动升级。
- 450ms 防抖；保存中显示「保存中…」，成功「已自动保存」；配额不足等写入失败显示黄色「仅本次会话保存」并保留内存工作，不丢当前操作。
- **全能参考多素材（v2.5.0）**：节点本地参考图/视频可能一次十份，自动保存不写 data URL，只把 `omniRefs` 映射为 `omniRefIds`；重载由 IndexedDB 回填并重建编号、缩略图、模式与成片。导出工作流剥离 `omniRefs/omniRefIds`；本地素材是草稿缓存，不等同媒体库永久资产。
- **可读 @ 引用元数据（v2.6.0）**：`PromptNode.mentions` / `VideoNode.draftMentions` 只含标签、assetId、kind、显示名，不含大字节；与文本一起进撤销快照、自动保存、重载和导出，经白名单清洗。它们不改变节点输出端口类型（文本仍是文本），只在 `runVideo` 提交边界转成附件编号。
- 运行中的节点写档前归一为 `idle`，流式中的聊天消息标「上次运行未完成」，重载后不会卡在转圈。
- 生成结果、聊天记录、上传资产 data URL 都在允许容量内随草稿恢复；E2E 实测重载后 4 节点 3 连线、自定义标题/颜色、分组、对话历史、生成图状态全部恢复。
- 模板切换 / 导入会替换当前整图，先弹确认对话框说明影响；替换本身可撤销；已生成媒体仍在媒体库。

### 7.3 工作流文件格式（v2）

导出文件名建议 `<工作流名>.muse2api-flow.json`，实际由原生「导出工作流」另存对话框决定目录；不写浏览器下载目录。结构：

```json
{
  "format": "muse2api.flowcanvas",
  "version": 2,
  "exportedAt": "2026-12-24T14:52:17.000Z",
  "app": "Muse2API Studio",
  "name": "灵感流水线",
  "nodes": [
    { "id": "n_...", "type": "prompt", "x": 0, "y": 24, "run": { "status": "idle" }, "label": "雨夜主提示", "color": "#b39bff", "text": "…" }
  ],
  "edges": [
    { "id": "e_...", "from": { "node": "n_...", "port": "text" }, "to": { "node": "n_...", "port": "text" }, "type": "text" }
  ],
  "groups": [
    { "id": "g_...", "title": "整条创作流水线", "x": -42, "y": 140, "width": 930, "height": 630, "color": "#e0a458" }
  ]
}
```

**导出带上**：节点布局坐标、类型、全部配置（模型、模式、比例、时长、提示词文本/草稿、流式开关、角色提示词等）、自定义标题与颜色、上传到「图片素材」节点的资产 data URL、连线、分组元数据。  
**导出剥离**：运行状态（归一 `idle`）、生成结果 `result`、对话 transcript、节点内临时上传的 `draftImage`（想让它随文件走，请改用可复用的「图片素材」节点接到参考图/首帧输入）。  
**导入校验（永不信任外部 JSON）**：必须合法 JSON；`format` 若存在必须是 `muse2api.flowcanvas`；`version` 仅 1/2；必须有合法 `nodes/edges` 数组。节点 id 去重、类型白名单、坐标必须有限数；最多读 2000 节点/5000 边/500 分组；标题裁剪到 40/80 字；颜色只接受 6 位十六进制；data URL 必须以 `data:image/` 开头；连线只保留两端存在、类型与端口声明匹配、无自连、不重复占用输入的边；分组宽高有限且在 180×110 至 20000×20000。归一化后重新生成干净文档再替换当前画布。  
**导入**：隐藏 `<input type=file accept=".json,application/json">` 由用户主动选文件；非法文件 Toast「导入失败 + 具体原因」，当前画布零改动；合法文件弹确认显示名称/节点数/连线数/分组数，确认后整体替换但可撤销。导入上限 180MB。

---

## 8. 可扩展性：怎么新增一种节点

1. `desktop/src/canvas/model.ts`
   - 把类型加入 `CanvasNodeType` 并定义数据接口加入 `CanvasNode` 联合；
   - 在 `PORTS[type]` 写输入/输出端口（id、类型 text/image、标签）；
   - 在 `NODE_META[type]` 写中英文名、分组、说明、默认强调色、是否 runnable；`LIBRARY_ORDER` 决定节点库次序，`createNode` 给默认字段。
2. `desktop/src/canvas/CanvasNode.tsx`：在 `ICONS` 映射图标，在 `CanvasNodeView` 的主体区按类型渲染控件；自定义标题、色、复制、删除、端口、状态、错误框全部自动继承。
3. `desktop/src/pages/CanvasPage.tsx`：若可运行，在 `RUNNABLE_TYPES` 生效后添加执行函数并在 `runNode` 分派；若为纯输入节点在 `outputValue` 返回其输出。
4. 不用改：端口渲染/坐标、类型与成环校验、任意拓扑排序、拖拽/框选/复制粘贴、撤销重做、自动保存、导入导出、模板。模板里按 `createNode + edge` 声明即可。

现有结构：`src/canvas/model.ts`（纯数据，无 React）/ `CanvasNode.tsx`（节点视图）/ `CanvasGroup.tsx`（分组框）/ `src/pages/CanvasPage.tsx`（视口与交互状态机、执行编排、页面壳）/ `src/styles/canvas.css`（皮肤与 v2 覆盖层）。

---

## 9. 验证与交付证据（均为本轮真实执行）

### 9.0-v2.6.0 当前最终轮交付证据（2026-12-25，v2.6.0 图片按钮可见 + 提示词 @ 引用）

| 检查 | 执行 | 结果 |
|---|---|---|
| 类型检查 / 构建 | `npm run typecheck`、`npm run build` | exit 0；dist `index-BPa8XF2y.js` 992,708 B、`index-DzTFEpnq.css` 109,088 B、index.html 766 B。后端自 v2.5.0 未改，原 omni/模型/媒体/限额/安全/持久化回归继续通过（不重复消耗真实额度） |
| 画布 E2E v14 | `node scripts/smoke-canvas.mjs` → [`evidence/canvas-e2e-v14.txt`](evidence/canvas-e2e-v14.txt) | **exit 0、31 PASS、23 张画布截图、renderer errors none、CANVAS E2E PASS**。新增：图片素材替换/移除真实可命中，真实文件选择器替换→移除→重传；@ 菜单列 uploaded PNG+MP4缩略图，筛选/Enter 插入可读标签；自动保存可读 text + 两项 id；请求精确 `让 @Image1 走进 @Video1 的镜头里，生成一支全新的商品短片`、images[0]/videos[0] 字节一致且未手工接线、video_mode reference/duration8/size16:9/成片渲染；重载标签与元数据保留；本地提示词 @reel-1.mp4→@Video1 且仅传视频。旧 28 条全部续过另见 3 条新 PASS |
| 重新打包 / 完整性 | `npm run dist:dir` → [`evidence/package-v2.6.0-integrity.txt`](evidence/package-v2.6.0-integrity.txt) | **INTEGRITY PASS**；exe 251,267,072 B mtime 18:14:54；asar JS `index-BPa8XF2y.js` 992,708 B `8c80a63fd42e4663`、CSS `index-DzTFEpnq.css` 109,088 B `3f7720a0f2260555`、index.html 766 B `7b95a77046c8ce13` 与 dist 一致；main/preload/后端与源码一致；bundle 含 asset-actions、c-mention-menu/option/wrap、aria-autocomplete、mention-option-、提交时自动转为、draftMentions、c-image-asset-actions；CSS 含 `.c-mention-*`、`.c-image-asset-actions` |
| 真实 exe 冒烟 v14 | `node scripts/smoke-packaged.mjs` → [`evidence/packaged-smoke-v14.txt`](evidence/packaged-smoke-v14.txt) | **exit 0、renderer errors none、5 张打包截图**。真实打包应用默认工作流 `promptMentionReady:"list"`；临时上传 playground-ref.png 后替换/移除按钮非零宽高且 elementFromPoint 命中；在文本提示输入 ` @` Portal 真弹出，唯一上传行 `image/playground-ref.png`，带图片徽标与转换提示；截图 `packaged-05-mention-picker-1440.png`；Esc、恢复原提示词、删除临时节点后 packaged-02 旧四节点截图回归；此前全能参考/视频生视频/批量/IPC 等继续 PASS |
| 新实例运行 | 启动新打包 exe | 根 `Muse2API Studio.exe` PID 24836、后端 `pythonw.exe` PID 13328；`/healthz ok`、`/readyz ready accounts2 browser_running:false`。本版无真实视频调用消耗 |

> v2.6.0 边界：可读标签是前端编辑期表示，转换仅发生在视频生成提交（其他用途不转换）；只列仍上传在本画布上的素材，不列生成结果；菜单固定定位不实时跟随画布移动/缩放，关闭后重开按新位置计算；缺失/被移除引用阻止提交，不自动改号。后端未变，v2.5.0 一次真实两图+参考视频的新成片及模型服从度边界仍适用；本版 @ 转换与请求字节用真实 Electron + 打包 exe 验证，未再花真实额度。

### 9.0-v2.5.0 历史轮次交付证据（2026-12-25，v2.5.0 全能参考；后续由 v2.6.0 增加 @ 输入体验）

| 检查 | 执行 | 结果 |
|---|---|---|
| 后端语法 / 全能参考回归 | `py_compile app.py`、`tests/test_video_omni_references.py` | exit 0；别名/顺序/提示词/空参考400全部 PASS：2图+2视频路由 `reference_images==[IMG1,IMG2,VID1,VID2]`；`api_prompt` 含全能参考、附件1/2为两张图、附件3/4为两段视频、不默认编辑续拍、无旧混合要求；2图+音频不强制首帧；2视频不出现edit/extend；零参考400 |
| 后端旧回归 | `tests/test_muse_v2_models.py`、`test_reference_media.py`、`test_video_mixed_references.py` | 全部 exit 0；普通多图/首帧/视频 edit/extend 与混合参考要求保持原行为 |
| 类型检查 / 构建 | `npm run typecheck`、`npm run build` | exit 0；dist `index-DcVoiyJa.js` 983,675 B、`index-BthEFG9g.css` 106,753 B、`index.html` 766 B |
| 画布 E2E v13 | `node scripts/smoke-canvas.mjs` → [`evidence/canvas-e2e-v13.txt`](evidence/canvas-e2e-v13.txt) | **exit 0、28 PASS、21 张画布截图、renderer errors none、CANVAS E2E PASS**；新增全能参考：真实 Electron 里端口1图+1视频与本地多选2图+3视频→删1段重排，计数最终6/10；点@标签插入提示词；唯一请求 `images[3]+videos[3]`逐字节一致、`duration:10,size:16:9,video_mode:reference`；成片渲染；自动保存只留4个本地id、无字节；重载恢复模式/端口/本地素材（预览自然宽高>0）/编号/成片 |
| 重新打包 / 一致性 | `npm run dist:dir` → [`evidence/package-v2.5.0-integrity.txt`](evidence/package-v2.5.0-integrity.txt) | **INTEGRITY PASS**；exe 251,267,072 B mtime 2026-12-25 17:42:54；asar JS `index-DcVoiyJa.js` 983,675 B sha256_16 `85b1c8a651572d75`、CSS `index-BthEFG9g.css` 106,753 B `0fc696234c771ada`、index.html 766 B 与 dist 一致；main/preload 与源码一致；包内 `app.py` 与源码一致且含全能参考模式/提示词标记；bundle含 `video-mode-reference`、`omni-reference-tray`、`omni-image-file-input`、`omni-video-file-input`、`omni-tag-image-`、`omni-ref-count`、`omni-bound-video`、`video-omni-note`、`omniRefIds`；CSS含 `.c-omni-*` |
| 打包版冒烟 v13 | `node scripts/smoke-packaged.mjs` → [`evidence/packaged-smoke-v13.txt`](evidence/packaged-smoke-v13.txt) | 真实新 exe **exit 0、renderer errors none**；画布四标签最后一个 `video-mode-reference` 选中；全能参考托盘可见，默认流程绑定橙色上游图为 `@Image1` 等待态，计数 `已选 1/10 · 图片 1 · 视频 0`；两个添加按钮与 `multiple` 文件输入、运行按钮「全能参考生成」、状态「全能参考」、说明正确；切回视频生视频仍为结尾续拍/可选参考图；其他 IPC/白名单/缩放/节点库等 PASS；新增 [`packaged-04-canvas-omni-1440.png`](screenshots/packaged-04-canvas-omni-1440.png)，恢复原 `packaged-02` 双模式截图 |
| **真实付费全能参考** | 运行中的 v2.5.0 后端 `POST /v1/videos`（一次真实账号调用；`video_mode:"reference"`, `duration:8`, `aspect_ratio:"16:9"`；`@Image1` 罐装商品 1280×1706 + `@Image2` 暖橙双杯 512×512 + `@Video1` 5.00s 橙底双杯参考 MP4） | `task_6f13e78a966d4a0db9e5` HTTP200 入队，**102.8s completed**，`error:null`，结果 `8a78e50ece084fe981b8d917a785c476.mp4` **5,611,084 B**，SHA-256 `34c1f8c057d2b88302e6935c1eefc197ed7549c49c7a9817a34ca9887f5884b9`；独立 ffmpeg：H.264 High **1280×720 / 24fps / 8.00 秒** + AAC LC 48kHz stereo；`api_prompt` 927字含参考素材2张图+1段视频、附件对照图1/图2/视频3、全能参考任务/非底片/全部实际参与、16:9、严格8秒。抽帧0.2/1.5/3.0/4.5/6.0/7.5s均见深色罐装商品（黑盖/深色罐身/白标签）从开场为左侧前景主角 + 暖橙背景/米色桌面 + 两只透明玻璃杯，缓慢推近重新构图。成片为新规格，不是返回方形5秒参考片或续拍13秒。[`真实任务JSON`](evidence/real-video-omni-reference-2026-12-25.json)、[`抽帧联系表`](evidence/real-video-omni-reference-artifacts/contact-sheet.png) |
| 新实例运行 | 启动重新打包的 exe | 根进程 `Muse2API Studio.exe` PID 22328、后端 `pythonw.exe` PID 7644；`/healthz ok`、`/readyz {"status":"ready","accounts":2,"browser_running":true}`；本次真实付费成片已入媒体库 |

> v2.5.0 边界：真实付费只做了这一组商品图+场景图+运镜参考视频的协调案例，结果明确证明两张图和参考视频都实际进入新成片、时长/画幅服从请求；其他人像换脸相似度、互相冲突的参考、多段视频同时指定不同运镜、文档/音频参与、4–30秒全范围及极小文字逐字还原未逐项付费验证。本地托盘只支持图片/视频，音频/文档仍为 API 级能力；实际输出最终以上游为准。v2.4.4 历史边界保留在下方。

### 9.0-v2.4.4 历史轮次交付证据（2026-12-25，v2.4.4 混合参考修复；后续由 v2.5.0 扩展全能参考）

| 检查 | 执行 | 结果 |
|---|---|---|
| 后端语法 / 单测 | `py_compile app.py`、`tests/test_muse_v2_models.py` | exit 0；排序 edit/extend 同时把视频放首位；混合提示含 `@Video1`第1、`@Image1`第2 与混合参考要求；纯视频/纯图不变 |
| 后端路由回归 | `tests/test_video_mixed_references.py`（真实 `/v1/videos` + 假生成 worker） | exit 0；edit/extend 混合请求 `reference_images == [video,image]`，任务 `api_prompt` 含两类素材用途；纯视频 extend、纯文本文生视频不变 |
| **真实付费混合续拍** | 新打包版后端 `POST /v1/videos`（真实账号，一次 extend；`real-canvas-asset-0.jpg` + `v2v_ref_glasses.mp4`） | `task_1c7d9f673e934707ac03` 84.4s completed；输出 720×720 / 24fps / 5.00s，1,667,292 B；0.2s 双玻璃杯 → 2.5s 罐口进入 → 4.5s 深色罐装商品完整出现且标签与参考图一致；`api_prompt` 视频附件1、图片附件2并含混合参考要求；证据 `real-video-mixed-extend-2026-12-25.json` + `real-video-mixed-extend-frames/` |
| 类型检查 / 构建 | `npm run typecheck`、`npm run build` | exit 0；dist `index-CIiX_sys.js` 972.10 kB、`index-DK0mZ7cp.css` 103.18 kB |
| 画布 E2E | `node scripts/smoke-canvas.mjs` → [`evidence/canvas-e2e-v12.txt`](evidence/canvas-e2e-v12.txt) | **exit 0，26 条 PASS、renderer errors none、CANVAS E2E PASS、20 张画布截图**；绑定图片素材与本地参考图均在 edit/extend 请求中字节一致，重载恢复，视频素材/双模式/响应式等回归全过 |
| 重新打包 / 一致性 | `npm run dist:dir` → [`evidence/package-v2.4.4-integrity.txt`](evidence/package-v2.4.4-integrity.txt) | exe 251,267,072 B（mtime 2026-12-25 16:29:35）；asar JS `index-CIiX_sys.js` 972,103 B sha256_16 `929f1beb121d8e38`、CSS `index-DK0mZ7cp.css` 103,182 B `30fb0cf325cb4d17`、index.html `0f98496394aaf537` 与 dist 逐字节一致；main/preload 与源码一致；包内 `app.py` 220,570 B `5e7495d723e6b1b7`（含 `video_reference_order`、混合参考要求）与 engine/store/config 均与源码一致；bundle 含 `video-image-ref-section`、`video-image-note`、双 action 按钮，CSS 含 `.c-video-image-ref`；**INTEGRITY PASS** |
| 打包版冒烟 | `node scripts/smoke-packaged.mjs` → [`evidence/packaged-smoke-v12.txt`](evidence/packaged-smoke-v12.txt) | 真实新 exe exit 0、renderer errors none；视频生视频默认编辑、两个 action 按钮与切换续拍后的按钮/状态/说明均正确；可见「参考图（可选）」区域并显示上游「图像生成」尚未产出时的等待提示；节点库7项、批量/IPC 白名单/will-change auto 等继续 PASS；退出后端口释放 |
| 新实例恢复 | 重启新 exe | 新版 exe `Muse2API Studio.exe`（251,267,072 B，mtime 2026-12-25 16:29:35）PID 23196 运行；后端 `pythonw.exe` PID 14228；`/healthz {"status":"ok"}`、`/readyz {"status":"ready","accounts":2,"browser_running":false}` |

> v2.4.4 边界：请求侧“图片未发送”的根因已由代码、单测、真实 `/v1/videos` 路由、真实 Electron E2E、重新打包 exe 冒烟与一次真实付费混合续拍确认。真实样片证明参考图商品确实进入成片；但只测了这一个商品+视频组合，其他人物/商品和复杂提示的落片稳定性不保证。该次混合续拍（界面选 5 秒）输出 5.00 秒，未复现纯视频续拍 5+5→10 秒的叠加，混合场景时长以实际上游为准。真实付费 edit/extend（纯视频）历史证据仍为 v2.4 的 `task_f873e75ecca7450d9936` / `task_b8d7ba8f94d74adb8341`。

### 9.0-v2.4.3 历史轮次交付证据（2026-12-25，v2.4.3 恢复续拍；后续由 v2.4.4 扩展混合参考）

| 检查 | 执行 | 结果 |
|---|---|---|
| 类型检查 / 构建 | `npm run typecheck`、`npm run build` | exit 0；dist `index-C5aj_jsG.js` 971.22 kB、`index-CG_fmY0X.css` 102.91 kB、index.html 0.76 kB |
| 画布 E2E | `node scripts/smoke-canvas.mjs` → [`evidence/canvas-e2e-v11.txt`](evidence/canvas-e2e-v11.txt) | **exit 0，26 条 PASS，renderer errors none，CANVAS E2E PASS，20 张画布截图**；双模式入口、默认 edit、`edit`/`extend` 请求载荷、续拍成片、action 持久化、重载恢复、链式续拍→编辑与视频素材全过 |
| 重新打包 / 一致性 | `npm run dist:dir` → [`evidence/package-v2.4.3-integrity.txt`](evidence/package-v2.4.3-integrity.txt) | exe 251,267,072 B（mtime 2026-12-25 15:22:55）；asar JS `index-C5aj_jsG.js` 971,222 B sha256_16 `09e5c8fb046b90bc`、CSS `index-CG_fmY0X.css` 102,918 B `d36b844fb5c8445b`、index.html `0524ed8f31f6a782` 与 dist 逐字节一致；main/preload 与源码一致；包内 `app.py/engine.py/store.py/config.py` 与源码一致；bundle 重新包含 `video-action-extend` / `video-action-edit`，CSS 包含 `.c-video-action`；**INTEGRITY PASS** |
| 打包版冒烟 | `node scripts/smoke-packaged.mjs` → [`evidence/packaged-smoke-v11.txt`](evidence/packaged-smoke-v11.txt) | 真实 exe exit 0、renderer errors none；实际切入视频生视频默认 edit，两个 action 按钮都在，点击结尾续拍成功切换且按钮/状态/说明对应；节点库 7 项、批量、IPC 白名单、will-change auto 继续 PASS |
| 新实例恢复 | 重启新 exe | 新版 exe `Muse2API Studio.exe`（251,267,072 B，mtime 2026-12-25 15:22:55）PID 22848 运行；后端 `pythonw.exe` PID 22760；`/healthz {"status":"ok"}`、`/readyz {"status":"ready","accounts":2,"browser_running":false}` |

> v2.4.3 边界：本版恢复被 v2.4.2 误删的双模式并补充时长说明；未改后端，未再消耗真实视频额度重跑付费探针。真实付费 edit/extend 证据仍是 v2.4 的 `task_f873e75ecca7450d9936` / `task_b8d7ba8f94d74adb8341`（历史截图已恢复为有效证据）；本轮新 exe 的界面、请求与持久化由真实 Electron E2E 对 mock 后端以及真实打包 exe 冒烟验证。

### 9.0-v2.4.1 历史轮次交付证据（2026-12-25，v2.4.1；后续版本见 §9.0-v2.4.3）

| 检查 | 执行 | 结果 |
|---|---|---|
| 视频素材节点前端 | `npm run typecheck`、`npm run build` | exit 0；dist `index--6VzmA9u.js` 971,040 B、`index-CG_fmY0X.css` 102,918 B |
| 画布 E2E | `node scripts/smoke-canvas.mjs` → `evidence/canvas-e2e-v9.txt` | **exit 0，26 条 PASS，renderer errors none，CANVAS E2E PASS，20 张画布截图**；快速添加 7 类；新增 §10c「视频素材→紫色端口→视频生视频 edit→重载」全过 |
| 重新打包/一致性 | `npm run dist:dir` → `evidence/package-v2.4.1-integrity.txt` | asar JS `a75d64c6e7178209`、CSS `d36b844fb5c8445b`、index `03dc73c6b1446962` 与 dist 一致；main/preload 与源码一致；后端 app.py `525a6ed2a910c2cc` 不变且一致；新组件/样式标记全 true；**INTEGRITY PASS** |
| 打包版冒烟 | `node scripts/smoke-packaged.mjs` → `evidence/packaged-smoke-v9.txt` | exit 0；真实 exe 的 `libraryItems` 为 `文本提示、图片素材、视频素材、对话模型、图像生成、视频生成、输出预览` 7 项；三视频标签/三输入/IPC 白名单/will-change auto 继续 PASS；renderer errors none |
| 真实实例恢复 | 重启新 exe | `/healthz {"status":"ok"}`、`/readyz {"status":"ready","accounts":2,…}`，新 PID 运行 |

> v2.4.1 边界：视频素材节点的真实付费路径没有额外再跑一次；它的上传→连线→请求体字节一致→成片回填→重载恢复由真实 Electron E2E 对本地 mock 后端验证，发送的数据形状与 v2.4 真实画布 edit/extend 相同。真实参考素材来自本地 MP4；MOV/WebM/3GP 真付费转码仍未逐个验证。

### 9.0-v2.4 上一轮交付证据（2026-12-25，v2.4；已被 v2.4.1 重新打包取代）

| 检查 | 执行 | 结果 |
|---|---|---|
| 后端离线回归 | `tests/test_image_reference_fidelity.py` 新增；既有 `test_image_edit_size.py`、`test_image_resolution.py`、`test_image_batch.py`、`test_async_images.py`、`test_reference_media.py`、`test_muse_v2_models.py` | 全部 exit 0；新增 7 组（意图正反例/四类策略/提示词/异步批/同步/scoped-clean 批）全过 |
| 桌面安全/持久化 | `tests/test_desktop_security.py`（新增视频 IPC 守卫）、`test_desktop_persistence.py` | exit 0；`npm run typecheck` exit 0、`npm run build` exit 0 |
| 画布 E2E（mock 上游） | `node scripts/smoke-canvas.mjs` → `evidence/canvas-e2e-v8.txt` | **exit 0，25 条 PASS，renderer errors none，CANVAS E2E PASS**；19 张 canvas 截图（01–19） |
| 重新打包/一致性 | `npm run dist:dir` → `evidence/package-v2.4-integrity.txt` | asar JS `index-CdpL0rYX.js` sha256_16 `7de7e24fa04de8c5`、CSS `index-BTGGuZc0.css` `820db79fbbcc7de0`、index.html `e5c9ab5c5bdded1f` 与 dist 一致；main/preload 与源码一致；`resources/backend/app.py` 218,837 B `525a6ed2a910c2cc` 与仓库一致；INTEGRITY PASS |
| 打包版冒烟 | `node scripts/smoke-packaged.mjs` → `evidence/packaged-smoke-v8.txt` | exit 0；真实 exe 自托管后端 running/owned；三视频标签、text/image/video 三输入、`media:video-data-url` 拒绝 `/admin/status`；renderer errors none |
| **真实批量参考图** | 新打包版真实后端，同参考图同提示，n=4 auto 3K `clean_output:true` | `task_74f07e8718d740998ec7` 170.0s 4/4，全 2304×3072 matched；回执 effective:false/copy_requested_conflict；人工回看 4/4 有海报文案且保留包装标签；见 `real-batch-fidelity-fix-2026-12-25.json`、`batch4-fidelity-fix-contact-sheet.png` |
| **真实 scoped-clean** | 无文案提示「保留商品细节，提升质感，做成干净的高级电商主图」n=1 | `task_548a1d9d2fd9499aa8d0` 34.6s，2304×3072 JPEG 1,273,032 B，effective:true/clean_scoped_to_overlay；成片无叠加文案、标签完整；见 `real-edit-scoped-clean-2026-12-25.json` |
| **真实打包版画布视频编辑** | `MUSE_REAL_PROBE=1 node scripts/probe-real-v2v-canvas.mjs`（隔离 profile，真实账号） | `task_f873e75ecca7450d9936` 69s → 720×720 5s H.264 新片 1,722,073 B，api_prompt 含 edit 魔法句；截图 `screenshots/canvas-20-real-video-edit-packaged-1440.png` |
| **真实打包版画布续拍** | 同上，切结尾续拍 | `task_b8d7ba8f94d74adb8341` 71s → 720×720 10s 新片 735,919 B，api_prompt 含 extend 魔法句；前 2.5 秒抽样两帧与原参考均差约 1/255；截图 `screenshots/canvas-21-real-video-extend-packaged-1440.png`；帧 `evidence/real-canvas-v2v-frames/contact-sheet.png` |

> v2.4 真实边界：包装小字为模型生成近似，非 OCR 逐字保证；真实只复测 n=4 海报+文案与 n=1 scoped-clean；视频真实仅测单一 MP4、自备无音轨参考的 edit 与 extend，extend 后 5 秒新增内容未逐帧人工查看（只验证时长为原片两倍、哈希不同、前段与原参考编码噪声级一致）；链式读回/重载/续拍请求体由真实 Electron E2E 对 mock 后端验证，没有为链式再花真实额度。恢复日常实例后确认新打包版 PID 运行、`/healthz ok`、`/readyz ready accounts2`。

### 9.0-v2.3 历史轮次交付证据（2026-12-25，v2.3 当时数据，留作追溯）

> 下面 9.1–9.3 是 v2.1 轮次留下的原始记录与历史截图索引，其中「18 条 PASS / v2.1 包哈希」等是当时数据，保留作追溯，不代表 v2.3 当前计数；v2.3 当前结果如下。

| 项 | 实际执行 | 结果 / 证据 |
|---|---|---|
| 类型检查 / 构建 | `npm run typecheck`、`npm run build`（desktop） | exit 0；`dist/assets/index-DsbvsHCz.js` 954,745 B、`dist/assets/index-VHxuZrFX.css` 101,703 B |
| 后端批量回归 | `python tests/test_image_batch.py`（真实后端路由 + 本地 PNG 夹具 + 随包 ffmpeg，假上游；无计费） | exit 0，6 组 PASS：文生图 n=3 三张不同 3072×1728 文件；图生图 n=2 同参考图+提示词每张 3072×2048；部分失败保留第1张/停在第2张/跳过第3张；全失败 failed 无假回执；同步 n=2 返回两条；非法 n 零生成。原文 [`evidence/test_image_batch.txt`](evidence/test_image_batch.txt) |
| 既有图像回归 | `tests/test_async_images.py`、`test_image_resolution.py`、`test_image_edit_size.py` | 全部 exit 0（旧 n=1 异步/幂等/队列/参考图、像素档位、编辑尺寸与纯净输出未回归） |
| 画布 E2E | `npm run smoke:canvas`（真实 Electron 45.8.2 + 本机 mock + 临时 profile） | exit 0；**20 条 PASS**、`renderer errors: none`、`CANVAS E2E PASS`；新增文生图批量 n=3 与图生图批量 n=4；原始输出 [`evidence/canvas-e2e-v7.txt`](evidence/canvas-e2e-v7.txt)；新截图 `canvas-15-batch-text2image-1440.png`（Fit 后 91%，整节点含三张缩略图完整）与 `canvas-16-batch-image-edit-1440.png`（69%，四张缩略图） |
| 缩放清晰度实测 | `node scripts/probe-zoom-clarity.mjs`（真实 Electron 演示 profile，同构建内注入旧属性作对照） | exit 0；原始观测 [`evidence/zoom/probe.jsonl`](evidence/zoom/probe.jsonl)、指标 [`evidence/zoom/metrics.json`](evidence/zoom/metrics.json)、前后整屏与局部对比 [`evidence/zoom/`](evidence/zoom/)；结论与64%边界见 §5.6 |
| 重新打包 | `npm run dist:dir`（electron-builder 26.18.0） | 产物生成成功；`release/win-unpacked/Muse2API Studio.exe` **251,267,072 B**，mtime 2026-12-25 11:55:52（+08:00）；`resources/app.asar` 1,677,854 B |
| 包内一致性 | `@electron/asar` 抽取并 SHA-256 对比仓库 | 渲染 JS `6046816b849a2ef8`、CSS `2fb7657547708c08`、index.html `6303dfb3b9f37d86` 与本地 dist 完全一致；`resources/backend/app.py` 213,471 B `b282247da595c487`、`engine.py` `191502566dacaed8`、`store.py` `93f5b1539f02e911`、`config.py` `d1bdfc4dfea7f5b7` 与仓库逐字节一致；bundle 含 `image-batch-count`/`逐张出图`/`本次完成`；包内 `.canvas-world{…will-change:auto;…}`。证据 [`evidence/package-v2.3-integrity.txt`](evidence/package-v2.3-integrity.txt) |
| 打包版冒烟 | `node scripts/smoke-packaged.mjs`（真实 exe，临时 profile） | exit 0，`renderer errors: none`；包内后端 running/owned、健康 ok；画布批量下拉默认1且六档文案正确、`getComputedStyle(.canvas-world).willChange==="auto"`；打包后端 `resolution:"9K"` 提前 400、`n:9` 提前 422（`less_than_equal`）零任务零生成；退出后端口释放。原文 [`evidence/packaged-smoke-v7.txt`](evidence/packaged-smoke-v7.txt)；重拍 `packaged-01/02/03`（02 可见图像节点新增「批量张数/本次输出」默认行） |
| **真实打包版批量（付费上游）** | 启动新 exe（真实用户数据），仅通过本机认证 API 调用，不打印密钥 | ① **文生图 n=2**：`POST /v1/images/tasks {model:"muse-image-2.0",prompt:"极简产品摄影：两只并排的透明玻璃杯…",size:"1:1",resolution:"2K",n:2}` → 受理 `task_1879777100d74dd8816b`；0s queued → 2.1s processing → 20.3s progress50 / completed_count1 / current_index1 → 44.5s completed、progress100、2/2成功、partial false。两张分别由账号768301c24b85、900d7c0c7ba5产出，落盘 `0f0c02f5…825.webp` 302,846 B 与 `1055713b…1bc.webp` 308,048 B，真实 Pillow 核验均 **WEBP RGB 2048×2048（4.19MP）**、SHA-256 前16位 `42f991b8f1da35ad` / `ed167de9ecb0e296` 不同。原图蓝底双玻璃杯已人工回读。证据 [`evidence/real-batch-generation-2026-12-25.json`](evidence/real-batch-generation-2026-12-25.json)。② **图生图 n=2**：以上述第一张真实成片转为 PNG（2048×2048，1,599,901 B）作为唯一 `images` 参考，`POST /v1/images/edits {size:"auto",resolution:"2K",clean_output:false,n:2,async:true,prompt:"把背景改成温暖的日落橙色，保留两只透明玻璃杯、清水与原有构图，分别呈现两种不同的日落光影氛围"}` → 受理 `task_c6be2b62488241f59f6d`；0s processing → 32.3s progress50/1张完成 → 66.7s completed 2/2、partial false；两张落盘 `1bbb5ece…ef99.webp` 356,918 B、`5c9eba5d…53f1.webp` 291,682 B，均 **WEBP RGB 2048×2048**，SHA-256 前16位 `e45a9b0acefc58f1` / `927208d3493cd42e`。人工回读：原蓝底→一张浓烈橙红日落、一张柔和桃橙日落，两张色调/光影不同，两只玻璃杯主体与构图均保留，证明真实参考图 + 提示词对每张都生效。证据 [`evidence/real-batch-edit-generation-2026-12-25.json`](evidence/real-batch-edit-generation-2026-12-25.json)。 |

真实生成后新打包版保持运行，主窗口 `Muse2API Studio` 响应正常、本机后端 `127.0.0.1:18610/healthz` 返回 ok。真实测试用的 5 张成片属于用户媒体库正常产物，未写入仓库；仓库证据只保存元数据/哈希/截图，不含 API Key 或 Cookie。

### 9.1 命令与结果

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `node node_modules/typescript/bin/tsc --noEmit`（desktop） | exit 0 |
| 生产构建 | `npm run build` | exit 0；`dist/assets/index-BQey5z_C.css 98.51 kB`、`dist/assets/index-CHek251P.js 943.41 kB` |
| 画布端到端 | `npm run smoke:canvas`（真实 Electron 45.8.2 + 本机 mock 后端 + 临时 `userData`） | **exit 0；18 条 PASS；`renderer errors: none`；`CANVAS E2E PASS`**；新增覆盖图生图显式 `size=auto`/`clean_output`/参考图/实际尺寸回执、纯净开关、当前模式幂等、输出预览节点（文本/图像/视频/重载恢复） |
| 重新打包 | `npm run dist:dir`（electron-builder 26.18.0） | exit 0；`release/win-unpacked/Muse2API Studio.exe` **251,267,072 字节**，2026-12-25 09:15:52 |
| 包内容核对 | `@electron/asar` 提取比对 SHA-256 | `main.cjs` 48,492 B `edb8ded097f73226`；`preload.cjs` 3,581 B `49c48bd4ec1eed1d`；渲染 JS 943,412 B `86e78d826872c4bb`；CSS 98,516 B `677e2712ae276092` —— 与本地最新构建**逐字节一致**；`resources/backend/app.py` **195,170 B `101d5a6ebcfa31c5`** 与仓库版本逐字节一致（含 v2.1 后端修复），其余后端文件同前 |
| 打包版冒烟 | `node scripts/smoke-packaged.mjs`（真实 `Muse2API Studio.exe`，临时 `userData`） | **exit 0**：包内后端 running/owned、`/healthz ok`、真实账号 2；包内画布 4 节点 3 连线 88%，节点库 **6 项含「输出预览」**；停靠库/舞台零重叠；两个 IPC 桥拒绝分支通过；**打包后端对 `size=auto` + 不可读参考图在创建任务前返回 400「无法读取参考图尺寸…」**；渲染层错误 none；退出后端口释放 |
| 安全 / 持久化 / 代理回归 | `PYTHONUTF8=1 python tests/test_*.py` 直接运行 | 桌面安全、桌面持久化、用户代理、账号代理路由、代理状态回执、代理 URL 导入、版本上报、发布集成 **全部 exit 0**；图像相关新增 `test_image_edit_size.py` 与既有 `test_async_images.py`、`test_muse_v2_models.py`、`test_reference_media.py`、`test_reference_limits.py`、`test_ref_image_safety.py` 等全部 exit 0 |

> 原始输出归档（v2.1 最终轮）：画布 E2E 见 [`evidence/canvas-e2e-v5.txt`](evidence/canvas-e2e-v5.txt)，打包版冒烟见 [`evidence/packaged-smoke-v3.txt`](evidence/packaged-smoke-v3.txt)，后端图像尺寸回归见 [`evidence/test_image_edit_size.txt`](evidence/test_image_edit_size.txt)。
>
> 说明：`tests/test_proxy_status_receipt.py` 与 `tests/test_release_integration.py` 在当前 Windows 默认 GBK 管道下需设置 `PYTHONUTF8=1`（前者有中文读取、后者进程输出编码）；设置后均真实通过，与本次画布改动无关。旧 `tests/test_admin_layout.py` 依赖本机 PATH 中 chromium/google-chrome，本机前提缺失，未作为本轮门禁。

### 9.2 画布端到端 18 条通过明细（v2.1 最终轮原始输出：[`evidence/canvas-e2e-v5.txt`](evidence/canvas-e2e-v5.txt)）

1. 停靠节点库不盖舞台；1440 下 4 节点/3 连线适配；每条线出口→入口偏移 **0px**。
2. 抓手 / Space+拖 / 中键三种平移；滚轮以光标为锚 **88% → 145% → 88%**；Fit 精确还原取景。
3. 节点库创建 → 类型不匹配拒绝 → 合法连线 → 悬停 `×` → 重连 → 级联删除节点 → `Ctrl+Z/Ctrl+Y` 完整恢复/重做。
4. 双击重命名 + 改强调色，逐步撤销重做正确。
5. 对话：SSE 先出现部分文字 → 最终完整代码块；流中错误保留部分输出并标已中断；关闭流式发送 `stream=false` 得非流式完整回复。（请求记录 `chatStreams:[true,true,false,true]`）
6. 整图运行：chat → 文生图 → 图生视频，总耗时约 8.2s（mock）；文生图请求 model `muse-image-2.0`、47 字提示词、16:9；生成图经回环 IPC 读为参考，视频请求收到 1 张图 **471,531 字节**、duration 8、auto。
7. v2 自动保存重载后恢复工作流、对话历史、生成媒体、节点状态。
8. 视频切文生视频：duration 10、16:9、无图，正常渲染。
9. 图像编辑模板：没有素材时零请求；上传后点运行，`/v1/images/edits` 收到**同一请求**里的原始提示词（绑定自「文本提示」节点）+ `model=muse-image-2.0` + `images:[PNG data URL]` + `size:"auto"` + `clean_output:true` + `async:true` + `timeout:600`；结果卡显示实际输出「960×600」（mock 回执）。重复点击当前已激活的「图像编辑」标签后结果与 success 状态仍在。关闭可见的「纯净输出」开关并选 `9:16` 再运行：第二个请求带 `size:"9:16"`、`clean_output:false`、仍带同一参考图与提示词；开关文案变为「保留文案 · 不追加去字要求」。
10. 图生视频模板：上传首帧 → `/v1/videos` images=1、auto、duration 8 → 渲染。
11. 1221 保持停靠库；1120 自动折叠为竖轨并可展开为占位布局列，不盖节点。
12. 双击空白快速添加：自动聚焦可搜索、回车在光标处创建、Esc 关闭、撤销可移除。
13. 框选多选 → 整组拖动 → 撤销；`Ctrl+D` 复制选区；`Ctrl+C/V` 克隆节点及内部连线；删除/撤销/重做一致。
14. 拖已连接输入改接到另一兼容节点；非法落点还原；空白落点断开；全部可撤销重做。
15. `Ctrl+G` 打组 → 改标题 → 改色 → 拖分组标题移动全部成员 → 右下角缩放 → 解散保留节点 → 撤销重做完整。
16. 原生另存对话框（测试中仅把主进程 dialog 输出重定向到临时文件）导出：建议名 `灵感流水线.muse2api-flow.json`、2347 字节、4 节点 3 连线 1 分组；剥离运行态；错误格式文件 Toast 明确拒绝且画布不动；导入恢复节点/连线/分组/自定义标题与颜色；撤销回到空白、重做回导入结果；v2 存档重载恢复；再次断言几何。
17. 输出预览节点：库中存在「输出 → 输出预览」，添加后 5 节点 3 连线、无运行按钮、显示空态；`prompt.out.text → preview.in.text` 建立后预览立即镜像完整提示词；视频节点新增的 `out.video → preview.in.video` 紫色连线建立后先显示等待；点运行工作流后预览自动出现 `<video src=/v1/media/mock-video.mp4>`，`readyState=4`、`videoWidth×videoHeight=640×360`；再把 `image.out.image → preview.in.image`，生成的 mock 图 `naturalWidth>0` 并显示；存档含 preview 节点与三条入边（含一条 `type:"video"`）；重载后 5 节点 6 连线、文本/图像/视频预览与所有 socket 几何仍正确。
18. 空白模板显示空态；点「加载灵感流水线」确认后恢复 4 节点 3 连线。

端到端总请求记录（v2.1）：`chatStreams:[true,true,false,true,true]`、`imageTasks:2`、`imageEdits:2`（第一次 `size=auto,clean_output=true`；第二次 `size=9:16,clean_output=false`；两次均带参考图）、`videos:[{images:1,size:null,duration:8},{images:0,size:"16:9",duration:10},{images:1,size:null,duration:8},{images:1,size:null,duration:8}]`；`renderer errors:none`。

### 9.3 截图索引（`docs/design/screenshots/`，v2.1 最终轮重新生成）

| 文件 | 内容 |
|---|---|
| `canvas-01-pipeline-idle-1440.png` | v2 默认「灵感流水线」空闲：停靠库、石墨底、4 节点 3 线、88% |
| `canvas-02-chat-streaming-1440.png` | 对话节点 SSE 流式输出中（部分文字/光标/元信息） |
| `canvas-03-pipeline-complete-1440.png` | 整条流水线完成：对话结果 + 生成图 + 内嵌视频 |
| `canvas-04-image-edit-1440.png` | 图像编辑模板（v2.1）：停靠库新增「输出」组；图像节点显示可见的「纯净输出」开关；结果卡显示「输出 960×600」（mock 回执），重复点击当前模式保留结果 |
| `canvas-05-image-to-video-1440.png` | 图生视频模板：首帧绑定、运动提示、视频结果 |
| `canvas-06-narrow-1221.png` / `canvas-07-narrow-1120.png` | 1221 停靠库 67%；1120 自动竖轨 74% |
| `canvas-08-docked-library-open-1120.png` | 1120 手动展开库：真实占位列、Fit 重算（57%）、不遮挡 |
| `canvas-09-quick-add-1440.png` | 双击空白快速添加：搜索关键词「对话」过滤结果 |
| `canvas-10-marquee-multiselect-1440.png` | 框选进行中：蓝色矩形 + 两个选中节点 + 上下文工具条 |
| `canvas-11-multiselect-pasted-1440.png` | 多选复制粘贴后副本与保留的内部连线 |
| `canvas-12-groups-1440.png` | 分组框选中：标题条、成员计数、右下握把、上下文工具条（提示条已让位） |
| `canvas-13-imported-workflow-1440.png` | 从导出文件导入后的恢复结果：自定义标题「雨夜主提示」、紫罗兰强调查、分组标题/颜色 |
| `packaged-01-overview-1440.png` / `packaged-02-canvas-1440.png` | 2026-12-25 重新打包后的真实 exe 界面实拍；后者为包内默认画布（后端在线、账号徽标、撤销/重做工具条、节点库输入/生成/输出三组六项含「输出预览」） |
| `canvas-14-output-preview-1440.png` | v2.1 新增：真实生成流程后右侧「输出预览」节点自动显示上游文本 + 交付视频（测试为暂停在首帧的 mock 视频），紫色视频连线从「视频生成」输出端口精确接入 |

---

## 10. 已验证 / 未验证与边界

**已验证（真实执行）**
- **v2.4.1 最新**：新增「视频素材」节点；类型检查/构建 exit 0、**26 条画布 E2E + 20 截屏**、重新打包与逐字节完整性、打包版冒烟（节点库 7 项含视频素材）、新 exe 已恢复运行。真实付费证据沿用 v2.4 的 n=4 文案保真批、n=1 scoped-clean、真实画布 edit/extend；新节点未额外花费真实额度，详见 §5.7-C、§9.0-v2.4.1。
- v2.4 当时：类型检查、Vite 构建、后端新增参考保真 7 组+既有图像/视频提示词回归、桌面安全/持久化、**25 条画布 E2E**、重新打包与 asar/后端逐字节一致性、打包版冒烟、**真实打包版 n=4 文案保真批 + n=1 scoped-clean**、**真实打包版画布视频编辑+续拍**，详见 §5.7、§9.0-v2.4。
- v2.3 当时：类型检查、Vite 构建、`test_image_batch.py` 6 组与既有图像回归、**20 条画布 E2E**、缩放前后探针与指标、重新打包及 asar/后端逐字节一致性、打包版冒烟（CSS `will-change:auto`、批量控件、`n:9` 早拒）、**真实打包版上游文生图 n=2 与图生图 n=2**（各产出两张真实不同 2048×2048 文件）。先前轮次已完成类型检查、Vite 构建、v2.1 的18条画布E2E、真实打包版启动/后端/画布/两个 IPC 桥拦截、`test_image_edit_size.py` 等。
- 视觉实拍：1440 / 1221 / 1120；流式/完成/编辑/图生视频/快速添加/框选/复制/分组/导入；打包版实拍。

**未验证 / 已知限制（如实列出）**
- v2.4.1：视频素材节点只验证了本地 MP4（演示片 26,530 B）的真实 Electron 渲染/IndexedDB/发包字节和 mock 返回；没有为「视频素材→真实上游」再花一次真实视频额度，MOV/WebM/3GP 真付费未测。输出预览读取视频素材 data URL 由通用 video 端口逻辑覆盖（E2E 链式 preview 视频来自模型结果，没有单独对 videoAsset→preview 断言），不把它列为已单独实测。
- v2.4：参考保真靠提示词规则收敛而非视觉模型逐张质检，生成式重绘的极小包装字仍可能有近似/误笔；真实只复测 n=4 带文案与 n=1 无文案，不能外推为所有商品/语言 100% 服从。视频生视频的本地文件读取、IndexedDB 持久化、续拍发包与链式读回在 E2E 用本地夹具/mock 后端验证；真实付费只做了打包画布单参考 MP4 的 edit 与 extend，MOV/WebM/3GP 真付费、多视频混合、带音频参考的音频表现未测；extend 后 5 秒新内容未逐帧人工检查。详见 §5.7。
- v2.3：mock 画布 E2E 中的三/四张缩略图与批量编辑是本地夹具；真实上游只实测了文生图 n=2 与图生图 n=2（共4张），未对 n=3/4/6/8 全档逐一真实计费；批量是同一提示词/同一参考图生成多个独立变体，不保证彼此差异度或完全服从提示词（本次两张真实编辑一张浓橙、一张浅橙，属正常随机性）。真实部分失败/账号耗尽/上游超时走的是离线故障注入与协议单测，未在真实账号上故意耗尽额度验证；前端对部分失败的结果条、失败槽位由同一返回结构的离线/协议测试覆盖，没有把真实付费任务中途打断。缩放指标来自1440×900、默认四节点工作流、Windows Chromium 45.8.2 的实际截图，其他 DPI/超长画布/GPU 帧率未做基准；64% 的位图指标不单调已在 §5.6 说明。以下为 v2.1 轮次保留的边界，仍适用部分以最新说明为准。
- v2.1 轮次当时没有可用真实 Muse 账号走真实计费出图/出视频；其端到端使用真实 Electron 与真实 IPC/HTTP 路径对接本机 mock 后端，截图中的成品图/视频是本地夹具素材，按后端真实请求/响应契约验证。（v2.2 已补真实3K编辑，v2.3 已补真实批量文生图/图生图，见 §5.5、§5.6、§9.0。）
- 自动化端到端为控制成本用脚本直接驱动鼠标键盘，不等同于多人数天使用测评；截图已人工回读检查主要状态。
- 取消「导出」/「另存为」对话框静默无操作；该分支未单独自动化断言（成功路径已断言）。写盘失败（磁盘满/无权限）会返回错误并 Toast「导出失败」，未做故障注入。
- Esc 关闭进行中的连线已有实现，但 E2E 主要验证合法/非法/空白落点三种结束；纯键盘 Esc 分支未单独断言。
- 撤销上限 100 步；撤销不包含视口平移缩放；重做栈在任意新编辑后清空。执行工作流过程中撤销/重做按钮禁用。
- 导出不带生成结果、聊天历史与节点内临时上传的 `draftImage`；「图片素材」节点的上传资产随文件走。超大图片 data URL 写入 localStorage 可能触发配额上限，此时状态为「仅本次会话保存」，需导出工作流或减小素材保存；E2E 使用小夹具未触发配额上限。
- 导入上限 180MB 文本、最多 2000 节点/5000 边/500 分组；这是防御上限，正常创作远低于此。
- 真实磁盘上的原生保存对话框只验证了「导出成功路径（dialog 在主进程重定向到临时路径）」与「空内容拒绝」，未人工点击系统模态窗口按钮；打包版验证的是同一 IPC 的拒绝分支和界面上按钮存在。
- 画布仍是单个自动保存工作区：不支持同时打开多个命名标签页/多文档切换，但可通过导出多个工作流文件再导入切换；模板切换是整图替换并弹确认。
- 节点只能通过端口连线传递数据，没有跨节点的表达式、条件分支或循环执行（DAG 强制无环是有意设计）；「任意拓扑」指任意有向无环拓扑布局。
- 触屏手势、触控笔、macOS/Linux 包未在本次 Windows 环境验证。

---

## 11. 实现文件索引

| 文件 | 职责 |
|---|---|
| `desktop/src/canvas/model.ts` | 节点/端口/分组类型、常量、六种节点工厂（含 preview）、复制、输出取值、拓扑排序、成环校验、连接校验、模板、v1→v2 归一、导入导出文本、贝塞尔路径 |
| `desktop/src/canvas/CanvasNode.tsx` | 六类节点的表头/端口/语义标签/表单控件/运行按钮/状态行/错误框/标题内联编辑/输出预览体；图像编辑含纯净输出开关与结果尺寸说明；全部 `data-testid` 供真实 E2E 定位 |
| `desktop/src/canvas/CanvasGroup.tsx` | 分组框视图、双击重命名、标题拖动起点、右下握把 |
| `desktop/src/canvas/assets.ts` | 本地参考图读取与上限校验（data URL） |
| `desktop/src/pages/CanvasPage.tsx` | 核心：视口变换与 Fit、滚轮缩放锚点、抓手中键空格平移、节点拖拽、框选、多选、复制粘贴剪切、分组生成/缩放/移动/解散/复制、连线/改接/断线状态机、撤销重做快照、快捷键、自动保存、模板/导入确认、导出调用、拓扑执行器、对话 SSE、图像/视频轮询、结果回读 |
| `desktop/src/styles/canvas.css` | v1 原始规则 + 文末 v2 覆盖层（停靠布局、石墨皮肤、分组、快速添加、工具条、选中态等） |
| `desktop/src/lib/bridge.ts`、`desktop/electron/preload.cjs`、`desktop/electron/main.cjs` | 仅暴露 `exportWorkflowFile(suggestedName, content)` → `workflow:export`；主进程拥有保存对话框与写盘路径；既有 `media:data-url`、`api:stream` 继续服务 |
| `desktop/scripts/smoke-canvas.mjs` | 真实 Electron E2E（v2.4.4：26 条 PASS、20 张画布截图），含图生图参数/分辨率、批量文生图/图生图、视频素材与编辑专用视频生视频、旧续拍存档迁移、预览节点、响应式/分组/撤销/导入导出 |
| `desktop/scripts/smoke-packaged.mjs` | 真实打包 exe 冒烟（临时 profile）+ 3 张截图；门禁 `.canvas-world` 计算样式 `will-change=auto`、批量控件默认/选项、视频生视频实际切入后默认编辑、可切结尾续拍且出现可选参考图区域（绑定上游图未产出时显示等待）、后端 `n=9` 提前拒绝 |
| `desktop/scripts/probe-zoom-clarity.mjs` | v2.3 缩放清晰度探针（演示 profile）：同一构建注入/移除旧 `will-change:transform`，采集 64/86/116/156/210% 整屏 PNG 与节点 rect，供 `evidence/zoom/metrics.json` 计算 |
| `tests/test_image_batch.py` | v2.3 批量协议回归（6 组，假上游 + 真实 ffmpeg）：文生图/图生图/部分失败/全失败/同步/非法 n |
| `docs/design/evidence/zoom/`、`evidence/real-batch*-2026-12-25.json`、`evidence/package-v2.3-integrity.txt`、`evidence/packaged-smoke-v7.txt`、`evidence/canvas-e2e-v7.txt` | v2.3 可核验原始证据：缩放前后图与指标、真实两批成片元数据与哈希、包完整性、打包冒烟与画布 E2E 原文 |
| `tests/test_desktop_security.py` | 新增 `workflow:export` 主进程独占路径/大小上限/净化文件名/preload 仅转发字符串/桥类型断言 |
| `docs/design/research/` | 官方 ComfyUI 工作区截图与用户报告截图，作为设计对照 |

- **v2.1 已知边界**：新尺寸逻辑用真实参考+真实旧产物离线实测，并用 mock 验证前端提交；没有再次用真实账号发起计费生成。上游仍可能不服从提示词，后处理以等比 cover+居中裁切兜底，若上游无视目标方向会出现构图裁切较重（例如把横图硬裁成竖图），画质取决于上游生成的像素量。`keep original` 对不可读/超出 16–8192 的参考图在发请求前明确报错；ffmpeg 后处理失败保留原图并显示警告。`clean_output` 只控制是否自动追加去字条款，用户自己在提示词里写的要求始终按原样提交。视频预览为静态/可播放成片（依赖浏览器原生解码），不是逐帧编辑。
