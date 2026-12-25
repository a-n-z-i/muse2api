# Muse2API Studio · UI/UX 规范与可点击原型

> 原型即真实 Electron 应用：`desktop/`。演示截图使用离线夹具（标题栏有「演示数据」标记），真实空库截图来自实际启动的桌面端 + 便携后端。演示数据只存在于 `desktop/src/lib/demo.ts`，真实模式不会加载。

## 1. 设计定标（形容词 → 可判定）

| 目标 | 可判定验收 | 实现 |
|---|---|---|
| 专业、沉浸、不廉价 | 深色底明度低且饱和度低；工作区页面仅 1 个品牌强调色（Iris）+ 1 个数据强调色（Cyan）；无大面积高饱和渐变 | 页面沿用 `#090d17` / `#0f1524` / `#19243a` 与强调 `#7c8cff`、`#45d6f5`；**Flow Canvas v2 另设中性石墨工作区**（舞台 `#0d0f14`、节点 `#151820`、边 `#2b303d`，高饱和色只做端口类型/状态的小面积识别，见 [`FLOW_CANVAS.md`](FLOW_CANVAS.md)），渐变只出现在品牌标识、头像与运行主按钮小面积高亮 |
| 像原生 Windows 桌面应用 | 自绘无边框标题栏 + Windows 控件；原生托盘与任务栏按钮；系统字体优先 | Segoe UI Variable / Segoe UI / Microsoft YaHei UI；Fluent UI v9；Electron 45 + 原生 Tray/Thumbar/Overlay/Progress |
| 信息密度高但不拥挤 | 4/8 间距基准；页面左右留白 30px；卡片间距 14–16px；正文 13–13.5px，行高 1.55–1.7 | 见 `desktop/src/styles/global.css` tokens |
| 层级明确 | 字号/字重至少 3 档：页标题 25/650、面板标题 14/650、正文 13.5/400、说明 11.5–12/400；数字用等宽 `tabular-nums` | `.page-title`、`.panel-title`、`.stat-value` 等 |
| 状态可读 | 所有列表覆盖：加载（Spinner/Skeleton 式占位）、空、正常、错误、禁用、处理中；按钮有 hover/pressed/disabled/loading | 每个页面都有空态与错误退路；Fluent 控件自带交互状态 |
| 对比度可访问 | 正文/关键说明 ≥ 4.5:1（WCAG AA） | 实测见下表；浅色主题首轮 tertiary=3.68、品牌主按钮白字=3.84 被打回，已分别加深为 `#667085` / `#5867ea` 后复测通过 |

### 关键对比度（WCAG 2.x 相对亮度计算）

| Token 对 | 对比度 | 结论 |
|---|---|---|
| 深色正文 `#edf1fb` / 表面 `#0f1524` | 16.11:1 | PASS |
| 深色次要 `#a9b4cf` / 表面 | 8.77:1 | PASS |
| 深色辅助 `#7885a1` / 表面 | 4.92:1 | PASS |
| 深色强调 `#9aa6ff` / 表面 | 8.04:1 | PASS |
| 深色成功 / 警告 / 危险 文本 | 10.31 / 11.84 / 7.45:1 | PASS |
| 深色主按钮白字 / `#5867ea` | 4.62:1 | PASS |
| 浅色正文 `#101828` / 白 | 17.75:1 | PASS |
| 浅色次要 `#475467` / 白 | 7.69:1 | PASS |
| 浅色辅助 `#667085` / 白 | 4.97:1 | PASS |
| 浅色强调 `#3f4dd4` / 白 | 6.51:1 | PASS |
| 浅色成功 `#087a53` / 白 | 5.36:1 | PASS |
| 浅色警告 `#8a5a12` / 白 | 5.91:1 | PASS |
| 浅色危险 `#b8324a` / 白 | 5.84:1 | PASS |
| 浅色数据色 `#0e7490` / 白 | 5.36:1 | PASS |

### 尺寸 / 圆角 / 阴影 / 动效

- 间距刻度：4 / 8 / 12 / 16 / 24 / 32 / 40；卡片内边距 16–18；页面标题与内容间距 22。
- 圆角：控件 8px（Fluent `borderRadiusMedium`）、卡片 14px、弹窗 16px、图标块 9–12px、Pill 999px。
- 阴影：卡片只做顶部 1px 内高光 + 大范围低透明度投影；弹窗/菜单使用独立浮层阴影；暗色不使用硬阴影。
- 动效：页面进入 240ms 位移淡入；媒体卡 hover 上浮 2px + 图片 1.035 倍缓慢缩放；支持 `prefers-reduced-motion` 时关闭；加载统一用旋转 Spinner。无大面积闪烁/发光。

## 2. 组件库使用（不重复造轮子）

| 功能 | 使用库 / 组件 |
|---|---|
| 主题与 Token | `@fluentui/react-components` 的 `FluentProvider`、`createDarkTheme` / `createLightTheme`、`webDarkTheme` 派生 |
| 按钮 / 图标按钮 / 开关 / Toggle | Fluent `Button`、`Switch`、`ToggleButton` |
| 输入 / 文本域 / 下拉 / 字段 | Fluent `Input`、`Textarea`、`Dropdown`、`Option`、`Field` |
| 标签页 / 徽标 / 进度条 / 加载 | Fluent `TabList`、`Tab`、`Badge`、`ProgressBar`、`Spinner` |
| 卡片 / 面板 | Fluent `Card` + 统一 `.panel` token 皮肤 |
| 弹窗 / 确认 / Toast / Tooltip | Fluent `Dialog*`、`Toast*`、`Toaster`、`useToastController`、`Tooltip` |
| 数据表 | Fluent `Table` 语义 + 自定义滚动容器与密度样式（`<table className="data-table">`） |
| 图标 | `lucide-react`（Lucide Icons，ISC）——全部是成熟的 SVG path 图标，没有手绘位图 |
| 自定义品牌标识 / 托盘 / 任务栏图标 | 品牌「M + 光点」由手写 **SVG path** 定义：`desktop/src/components/BrandMark.tsx` 与 `desktop/scripts/gen-icons.mjs` 同源；任务栏/托盘功能图标使用 `lucide-static` 的 SVG 重新着色栅格化，不手画像素图 |
| 字体 | 系统字体栈，无网络字体；等宽 `Cascadia Code / JetBrains Mono / Consolas` |
| 状态管理 / 数据 | `@tanstack/react-query` v5（轮询刷新、失效、缓存） |
| 窗口 | Electron 45：无边框 `BrowserWindow`、`Tray`、`setThumbarButtons`、`setOverlayIcon`、`setProgressBar` |

**自研范围：** 窗口外壳（标题栏 + 窗口按钮）、底部任务栏 StatusDock、品牌标识、页面布局与主题 Token，以及 **Flow Canvas 创作画布**的节点、端口、连线、节点库、缩放与执行编排（上游无符合该产品形态的现成图编辑库，全部自研，设计见 [`FLOW_CANVAS.md`](FLOW_CANVAS.md)）。其他常规可交互控件均来自 Fluent UI v9 或原生窗口控件。

## 3. 信息架构与原型路径

```text
自定义标题栏（品牌 / 当前页 / Fork 通道 / 后端状态 / 侧栏收起 / 刷新 / 主题 / 最小化·最大化·关闭）
┌────────────┬──────────────────────────────────────────────────────────────┐
│ 侧边栏      │  页面容器（可滚动，最大宽 1480，30px 留白）                      │
│ 工作台      │                                                              │
│  工作台总览  │  Overview  统计卡 ×4 → 欢迎条 → 任务动态 + 账号健康度 → 最新媒体   │
│  账号池 [n]  │  Accounts  汇总 → 搜索/筛选/排序 → 表格（开关/测试/额度/菜单）→ 导入弹窗 │
│  任务中心[n] │  Tasks     汇总 → 搜索/筛选 → 表格 → 任务详情弹窗（媒体预览/错误）  │
│  媒体库 [n]  │  Media     TabList 分类 → 响应式媒体网格 → 大图/视频预览 → 另存为    │
│ 创作与接入   │                                                              │
│  创作画布    │  Flow Canvas v2：顶部命令栏 + 停靠节点库（窄屏竖轨） + 无限点阵舞台 + 分组/框选多选/撤销重做 + 缩放控制；节点与连线承载对话/图片/视频 │
│  接入与 API  │  Integration Base URL + Key（遮罩/复制/轮换）+ 代码示例 + 端点 + 扩展 │
│ 系统        │  Settings  全局网络代理 → Fork 更新 → 排队 → 主题/后端 → 安全与隐私 │
│  设置与更新  │                                                              │
│ 我的 Fork 卡 │                                                              │
├────────────┴──────────────────────────────────────────────────────────────┤
│ 底部任务栏：后端状态 · 运行中任务 chips / 空闲 · Fork 标识 · 无第三方遥测 · 版本  │
└───────────────────────────────────────────────────────────────────────────┘
```

### 3.1 关键流程

1. **首次启动**：无边框窗口 → 标题栏后端胶囊「启动中」→ 主进程拉起便携后端 → `/healthz` 200 →「后端在线」→ 总览显示空态引导「导入账号」。若失败显示错误页（重新启动后端 / 查看日志位置）。
2. **登录并导入（主路径）**：账号池 →「登录并导入」→ 内容区切换为「无痕登录 · 自动导入」专用界面：顶部可填可选账号标签 + 重试/取消；下方是嵌入原生的 `WebContentsView` 登录区（周围保留自定义标题栏/侧栏/底部任务栏）。内嵌页面加载 `https://muse.ai/`，用户登录后主进程自动捕获 HttpOnly Cookie；状态条实时显示 `hatch_sess 必需/已捕获`、`hatch_vml 可选/已捕获`、One-Tap 与总条数。成功 Toast + 自动刷新账号表格。全程内存无痕分区，取消/成功后立即销毁。备用入口：「手动粘贴」Fluent Dialog。
3. **账号操作**：表格行内 Switch 启停；Play 测试真实会话；Gauge 查询额度；`…` 菜单（Fluent UI `Menu` + `MenuPopover` Portal，脱离 `.table-card` / `.table-scroll` 的裁剪上下文并对接视口碰撞定位）保活 / 解除视频冷却 / 删除（确认弹窗）。长操作按钮进入 loading/disabled。
4. **任务跟踪**：任务中心每 4s 轮询；生成中显示 Spinner；详情弹窗展示完整提示词、耗时、失败原因、图片/视频预览；底部 StatusDock 同步显示正在生成/排队任务 chips。
5. **媒体库**：Tab 分类（全部 / 图片 / 视频）→ 点击卡片打开预览（视频按需加载，关闭即释放）→「另存为…」走主进程保存对话框（白名单 `/v1/media/*`）。
6. **创作画布（Flow Canvas v2）**：进入后默认展示「灵感流水线」：文本提示同时驱动图像生成（文生图 16:9）与视频生成的运动提示，图像生成输出连到视频的「起始首帧」；另有独立对话节点预填提问。画布为从 0 重写的自由节点工作区：节点库停靠在左侧占 240px（窗口内宽 ≤1160px 自动收成 62px 竖轨，点开为真实占位列并重新取景），不再是遮住画布的浮层；舞台无限平移（抓手 / 按住空格拖 / 中键拖），滚轮以光标为锚在 15%–400% 连续缩放，右下 − / 百分比（点击回 100%）/ ＋ / 适应画布。节点可在库中点击或拖入舞台、也可双击空白弹出搜索框回车创建；双击标题重命名，选中后在底部工具条改 6 种强调色、打组、复制、删除。从输出端口拖到同类型输入（文本青 `#55c8ff` / 图像橙 `#ffb35c`，类型不匹配、自连、成环被拒并说明原因）；已连接输入可拖起重接，非法落点还原、拖空白断开；悬停连线中点 × 或选中后 Delete 删除。空白拖拽框选多个节点，`Shift/Ctrl` 点选增减，`Ctrl+A` 全选；多选后整体拖动、`Ctrl+D` 复制、`Ctrl+C/X/V` 复制剪切粘贴（保留内部连线）、`Ctrl+G/Ctrl+Shift+G` 打组/解散；分组可双击改名、改色、拖标题移动全部成员、右下角改尺寸，解散不删节点。所有编辑最多 100 步撤销重做（`Ctrl+Z`、`Ctrl+Y/Ctrl+Shift+Z`）；节点/连线/分组改动 450ms 防抖自动保存为 v2 存档并显示「保存中…/已自动保存/仅本次会话保存」。顶部模板可切其余 5 套（替换前确认、可撤销），空白模板显示空态引导；导入导出为 `.muse2api-flow.json`（导出走原生另存对话框，导入校验后确认替换、可撤销）。每个节点自带运行按钮，右上「▶ 运行工作流」按拓扑顺序串行执行全部可运行节点。对话节点默认 SSE 流式（可关流式、可填角色提示词、`Ctrl+Enter` 发送、清空对话）；图像节点分文生图/图像编辑；视频节点分文生视频/图生视频；异步任务轮询后结果直接回写节点并刷新任务、媒体与状态。**v2.1 增补（2026-12-25）**：节点库分输入/生成/输出三组共 6 项，新增终端「输出预览」（可同时接文本/图像/视频，上游出结果即自动显示，无运行按钮）；视频生成新增紫色视频输出端口；图像编辑新增可见的「纯净输出」开关，可关闭后端自动去参考图文案/水印的隐藏条款；「保持参考图尺寸」由后端读取参考图原始宽高并强制输出同像素，结果卡显示实际输出宽高；重复点击当前模式标签不再清空已完成结果（切到另一模式仍按原设计清空）。完整规范、快捷键表与验收见 [`FLOW_CANVAS.md`](FLOW_CANVAS.md)。
7. **全局网络代理（用户代理）**：设置页左上「全局网络代理（用户代理）」→ 地址填入 `127.0.0.1:7897`（自动规范为 `http://127.0.0.1:7897`；支持 HTTP/SOCKS5/SOCKS5h，可选用户名/密码）→「保存并生效」→ 绿色「全局代理已启用」状态框显示当前出口、成功 Toast；「关闭代理（直连）」写空值并恢复直连。请求进行中按钮禁用并显示 Spinner，错误以红色 Toast 给出。
8. **设置与更新**：检查更新只读；若本地有未提交修改 → 黄色提示 + 更新按钮锁定；否则确认弹窗 → `POST /admin/update/upgrade {restart:true}` → 后端重启 → Electron 自动拉起 → 页面数据刷新。
9. **窗口关闭**：默认最小化到托盘并在首次提醒；右键托盘「退出 Muse2API Studio」真正退出并清理桌面端启动的后端进程。

### 3.2 七态覆盖

- **默认 / 悬停 / 按下 / 聚焦**：Fluent 控件原生 + `.nav-item:hover`、`.media-card:hover`、`.data-table tr:hover`；焦点可见性由 Fluent 与自定义窗口按钮 `:focus-visible` 保证。
- **禁用**：Switch/按钮/更新按钮在 busy、无更新、有未提交修改、演示模式等条件下禁用并保留可读说明。
- **加载**：启动屏 Spinner、页面 PageLoader、按钮内 tiny Spinner、表格处理中 Spinner、任务栏旋转图标。
- **错误**：查询错误空态 + 重试；表单内联错误（导入弹窗 Message/Field validationMessage）；操作失败 Toast + 刷新真实状态；后端启动失败整页错误。
- **空**：无账号 / 无任务 / 无媒体 / 无额度 / 无搜索结果 / 无活跃任务，各有图标 + 标题 + 说明 + 下一步按钮。

## 4. 自定义标题栏规范

- 高度 **48px**，背景 `--titlebar-bg` + `backdrop-filter: blur(20px) saturate(1.25)`，底边 1px `--border-subtle`。
- 结构：品牌区宽 228px（与侧栏同宽，侧栏收起时 72px）→ 1px 竖分隔 → 页面标题 + 英文面包屑 → 可拖拽中区（居中 Fork 通道胶囊）→ 右侧状态/工具 → 窗口控制组。
- 品牌标识 28×28 圆角 9px 渐变底 + 白色 SVG path 的 M + 光点；与托盘/应用图标完全同源。
- 拖拽：整个 `.titlebar` 设 `-webkit-app-region: drag`，内部按钮/状态/窗口控件设 `no-drag`；中区双击最大化/还原，并同步「还原/最大化」图标。
- 状态胶囊：演示（琥珀）、后端在线（绿）、启动中（琥珀）、异常/停止（红），11.5px/550，配 Lucide 图标，不单靠颜色。
- 窗口按钮：46×48px，透明；hover 中性色 12% 白；关闭按钮 hover `#E81123` 白字、pressed `#C50F1F`；使用原生 `minimize / toggleMaximize / close` IPC。关闭默认隐藏到托盘。
- 安全：标题栏交互只通过 `window.museDesktop.windowControls` 暴露的最小 IPC，无 Node 注入。

## 5. Windows 任务栏集成规范

- `app.setAppUserModelId('com.plfeng.muse2api.studio')`；`BrowserWindow` 使用 `icon.ico`（由 SVG 品牌或 `app` 生成多尺寸 ICO）。
- **缩略图工具栏（任务栏右键预览按钮）**：仪表盘 / 刷新数据 / 隐藏到托盘三枚 16px 图标，来自 Lucide SVG 重新着色；点击分别导航、刷新查询、隐藏窗口。
- **进度条**：`win.setProgressBar(progress)`；有生成中任务时按处理中数量与完成比例估算推进，空闲时 `-1` 清除。
- **覆盖徽标**：`win.setOverlayIcon(overlay48)` 在任务栏图标右下显示渐变圆 + 白色闪电，描述「N 个任务运行中」；空闲清除。
- **托盘提示**随状态更新：`Muse2API Studio · 本地服务在线 · 运行 N · 排队 N`。
- 关闭到托盘首次使用 `tray.displayBalloon` 提醒；退出时 `taskkill /PID <ownedBackend> /T /F` 仅清理桌面端自己启动的后端，绝不杀外部实例或用户浏览器。

## 6. 托盘图标规范

- 资产：`electron/assets/tray.ico`（16/20/24/32/40/48/64 多尺寸）+ `tray-32.png`；与标题栏品牌标识相同 SVG path 与渐变。
- 交互：单击显示/隐藏窗口（可见且聚焦时隐藏，否则显示并聚焦），双击显示；Windows 右键上下文菜单：
  - 标题「Muse2API Studio · v1.0.0」（禁用）
  - 动态状态「本地后端：在线 / 启动中 / 重启中 / 已停止 / 异常 / 演示模式」（禁用）
  - 显示主窗口 / 仪表盘 / 任务中心 / 账号池
  - 刷新数据 / 重启本地后端 / 设置与 Fork 更新
  - 退出 Muse2API Studio
- 菜单图标：仪表盘/任务/账号/刷新/电源均来自 Lucide SVG 着色栅格化，与界面图标一致。

## 7. 响应式与窗口尺寸

- 目标：Windows 10/11 桌面 1080p 及以上。默认窗口 **1440×900**，最小 **1080×700**；用户可自由调整到 1120 宽（已截图验证，导航/卡片自动收拢）。
- 断点：`≤1220px` 统计卡 4→2 列、总览/创作/设置双列→单列、隐藏标题栏居中 Fork 胶囊；`≤960px` 隐藏页面面包屑、欢迎条改纵向（应用最小宽度 1080，通常不会触发）；侧栏可手动收起为 72px 图标栏（状态持久化）。
- **Flow Canvas v2 创作画布专项**：画布不套用普通页面最大宽与留白，占满侧栏右侧全部内容区。工作区是 flex 两列：节点库是真实停靠列（240px），舞台是剩余宽度，互不覆盖；窗口内宽 `≤1160px` 默认折叠为 62px 竖轨（保留展开按钮，用户手动切换后本次会话不再被自动覆盖），点开时占位列恢复、Fit 自动重算。实测：1440×900 库 `x=228–468`、舞台 `x=468–1440`（972×766）、默认工作流适配 **88%**；1221×900 库 240px、舞台 `x=468–1221`（753×766）、适配 **67%**；1120×720 收轨 62px、舞台 `x=290–1120`（830×586）、适配 **74%**；1120 手动展开库后重新取景约 57%，节点缩小但不被遮挡。底部右侧工具坞 `right:14px`、左侧选中上下文条最多 300px、中间手势提示仅在无选中时显示，三者互不重叠。节点库 v2.1 共 6 项（含「输出预览」），1440×900 仍能完整显示三组和底部图例；实测新预览工作流 5 节点 5 连线自动 Fit 为 65%，节点库未遮挡舞台。
- 桌面应用不提供 375px 手机布局（非产品形态）；演示与真实模式在 1440 与 1120 宽度均完成截图观测。

## 8. 已发现并修正的设计问题（P2 迭代记录）

### 8.1 v1 表单式画布 → 节点画布的历史迭代（保留作记录；其中缩放范围、节点库形态等已被 v2 重写取代）

1. **浅色主题对比度不足**：首轮计算 tertiary 3.68:1、success 3.47:1、warning 3.64:1、danger 4.16:1；打回 P1 调整 Token → `#667085` / `#087a53` / `#8a5a12` / `#b8324a`，复算 4.97 / 5.36 / 5.91 / 5.84:1 全部 ≥ AA。
2. **深色主按钮白字对比度不足**：白字 on `#6676f5` 仅 3.84:1；主题 `colorBrandBackground` 调为 `#5867ea` → 4.62:1，hover/pressed 同步调整。
3. **用户对话气泡白字对比度**：原渐变偏亮；打回后改为更深的靛蓝渐变（`rgba(74,88,220,.96)` → `rgba(56,72,204,.97)`），与助手气泡层级更清晰。
4. **浅色截图浮出 Tooltip**：自动化点击主题按钮后鼠标悬停触发提示；重截时移开鼠标等待消失，避免遮挡标题栏。
5. **Flow Canvas 首轮预览：所有节点叠在同一处**。节点样式缺少世界坐标 `left/top`，所有卡片都落在原点。修复为节点根元素直接写入 `left: node.x, top: node.y` 并由世界层统一缩放后，节点与端口/连线对齐。
6. **Flow Canvas 演示/联调：流式回答空白**。演示桥 `apiStream` 把回答按 6 字一块直接回调，而画布统一用 SSE 解析器读取 `data: {...}`，导致气泡一直为空。修复为演示桥也输出与真实后端相同的 SSE 线格式（`choices[0].delta.content` + `[DONE]`），一条解析路径同时服务真实与演示模式，实测流式部分文字与完整回复均正常。
7. **Flow Canvas 模板菜单点不开/被遮**：菜单误带通用 `.canvas-ui` 类继承较低 z-index，被全屏空白层盖住；移除该类并明确模板菜单层级后，模板菜单可正常点开并弹替换确认（E2E 实测切换 文生图/图像编辑/图生视频/自由对话/空白 等模板渲染正常）。
8. **Flow Canvas 缺图提示残留遮挡**：早期截图里上一次「还差一点输入」的警告 Toast 仍压在结果卡右下角；E2E 在等待成功后先让瞬态 Toast 消退再截图，交付截图 `canvas-04` 已无残留。
9. **Flow Canvas 1120 最小窗口节点过小**：窄屏若仍展开节点库，Fit 只有 59%；改为 `≤1160px` 自动折叠节点库后重新适配，1120×720 提升到 73%，四个节点完整可读可操作。
10. **Flow Canvas 新节点压在旧图上**：节点库点击添加原先把新节点放在视野中心导致与默认图重叠；改为新节点排到既有图最右侧之后作为新列、纵向错开避让并自动重新取景，连线删除测试与窄屏适配均通过。

### 8.2 v2 从 0 重写轮（2026-12-24 晚，ComfyUI 式自由节点画布）

11. **端口坐标键冲突（P0 根因）**：v1 用 `节点:端口名` 登记坐标，「对话」「图像」节点同名输入/输出（`text`、`image`）互相覆盖，线接到错误端口。按 E02 P2 打回 P0 重定模型：键改为 `节点:方向:端口名`，E2E 用 `getBoundingClientRect` 对照每条线首尾与对应 socket，三个方向偏移全部 `0px`。
12. **节点库浮层遮挡舞台**：旧版绝对定位 left:16px 压住节点与连线，窄屏靠折叠躲避仍治标不治本。v2 改为 flex 停靠列，舞台从库右边界开始；实测 1440 库 right=468、舞台 left=468，1120 展开亦不重叠。
13. **视觉语言偏离工具型画布**：旧版蓝紫渐变/发光过重。v2 仅重做 `.canvas-shell` 作用域为中性石墨：舞台 `#0d0f14`、库 `#11141b`、节点 `#151820`、边 `#2b303d`、选中亮边 `#d3dae6`，类型色只出现在图标、端口、语义标签和细线；其余页面主题 token 不变。
14. **交互能力缺口**：v1 无多选、框选、分组、撤销重做、断线重连、导入导出；v2 全部实现并由真实 Electron E2E 17 条 PASS 覆盖（详见 FLOW_CANVAS.md §9）。
15. **底部工具条互相压字（P2 截图审查发现）**：分组/多选时左侧上下文条与居中的手势提示条在 1440 宽重叠，提示文字从工具条底下透出。打回 P1：有选中节点或分组时隐藏手势提示，仅保留上下文操作条；复跑 E2E 重截 `canvas-12-groups-1440.png` 确认干净无重叠。

### 8.3 v2.1 图生图真实生效与输出预览（2026-12-25）

16. **P0 实证定位**：用户真实运行 `task_387a735bc43449afb48a` 日志显示 `POST /v1/images/edits` 202→completed、取回 1464×625；`tasks.json` 的 `api_prompt` 含原始「生成a+亚马逊海报」与参考图说明、`size:null`；只读解码画布存档得上游上传参考图实为 1280×1706 竖图。结论：参考图与 prompt 一起到达后端且被使用，但 `auto` 前端省略、后端无尺寸指令，输出变横版；旧后端还无条件追加「彻底去除参考图所有文字/水印/输出无字画面」，覆盖了海报文案意图；重复点已激活模式标签会清空结果。
17. **修复与界面反馈**：编辑请求显式 `size=auto`/固定比例、`clean_output`、参考图、原始 prompt 同一 JSON；模型下拉去掉同义重复项，只保留真实生效的 `muse-image-2.0 · 网页自动路由`；后端解析参考图精确宽高→强提示→内置 ffmpeg 等比 cover 后精确裁切兜底；结果卡显示实际输出宽高，失败则显示黄色尺寸警告不谎报；新增可见的「纯净输出 · 自动去除参考图文案/水印」开关（默认开=兼容旧行为，关=不追加隐藏去字条款，用户提示词始终原样提交）；当前模式标签点击幂等，切换另一模式仍清旧结果。
18. **输出预览节点**：库新增「输出 → 输出预览」第六项（Eye 图标、蓝色强调），三路输入文本/图像/视频可同时接；上游文本即时显示，图像/视频完成后自动显示播放，运行中显示等待、失败显示原因，无运行按钮不产生请求；视频节点新增紫色视频输出端口，连线类型校验/曲线命中/撤销/自动保存/导入导出全链路支持。E2E 实测 5 节点三路预览、视频 readyState4/640×360、重载恢复全部通过，截图 `canvas-14-output-preview-1440.png`。

### 8.4 账号池有效期双时钟（2026-12-25）

19. **「会话只剩2天」是误读短租约（P0 逆向定位）**：真实 `accounts.json` 只读核对（未输出 Cookie 值）显示两账号 `hatch_sess` 登录会话分别剩29.47/29.56天、`hatch_vml` 工作区租约剩1.99/1.56天；旧 `expiryLabel` 取后端 `expires_at=min(vml,sess)` 把48h自动续租的租约显示为主「会话有效期」，造成30天只剩2天的观感。修复：`desktop/src/lib/format.ts` 新增 `leaseLabel`、`expiryLabel` 主读 `sess_expires_at` 并对≥10天整天向上取整（29.47→剩30天，自然递减）；`AccountsPage.tsx` 主徽标显示登录会话，副行「登录会话至 01-23 21:02 · 免密✓自动续」，另起中性副行「工作区租约 剩1.99天 · 自动续租」；排序按登录会话到期；旧 `admin.html` 同步。后端真实时间戳与 `expires_at` 操作语义不变，没有把48h租约改成/伪造成30天。验证截图 `packaged-03-accounts-expiry-1440.png`：真实打包版两行均显示「剩30天」，副行分别为登录会话至01/23与工作区租约剩1.45/1.42天自动续租。

### 8.5 账号池真实额度（2026-12-25）

20. **「当前计划 0% / 周用量 24h视频0」不是可用的真实额度信息（P0 观察）**：本机真实账号旧缓存 `quota` 只有 `raw/weekly_used_pct:0/found:true/checked_at`，缺 `plan/weekly_reset/extra_*`，桌面端用 `q.plan || '当前计划'` 显示占位名，进度0%且脚注把本地视频计数与上游周额度拼在一起。对账号 `900d7c0c7ba5` 重新调用真实上游额度面板（7.6s）得到逐字文本：`使用情况 / 免费版 / 周限额重置时间:12月29日 / 已使用 0% / 额外的使用额度 / 从不过期 / 已使用 0%(剩余 10 亿个词元)`；旧 `_parse_quota` 只识别 `用量/使用量`、`免费计划/Free plan`、`周上限...重置`、`额外的符元/令牌`，因此仅碰巧得到周已用0%，其余全部丢弃。
21. **解析修复（P1）**：`engine.py::_parse_quota` 新增真实简体方言：起始节「使用情况/使用情況」；计划后缀「版」（仍兼容旧 plan/計劃/计划/方案）；重置格式「周限额重置时间:…」；额外额度标题「额外的使用额度」；到期「从不过期/從不過期」。返回 `weekly_remaining_pct = 100 - weekly_used_pct`。旧原始文本已是事实来源：`app.py::_accounts_with_parsed_quota` 在 `/admin/accounts` 返回前按当前解析器重算缓存字段并清掉菜单前缀，不改 `checked_at`、不触发额外浏览器访问、不把读取失败升格为 found。
22. **真实展示（P1）**：`AccountsPage.tsx` 额度卡主行显示真实计划「免费版」+「已用 0%」；进度条按已用比例；下行「周剩余 100% · 12月29日重置」；额外额度行「额外额度 剩余 10 亿个词元 · 已用 0% · 从不过期」；脚注「实时读取于 X 前 · 本地24h视频 0」。`types.ts` 增加 `weekly_remaining_pct/extra_expires`，`global.css` 增加 `.quota-plan/.quota-extra/.quota-cell-meta`。旧 `admin.html` 自动受益于后端字段修复。两真实账号已通过新后端（运行于重新打包的 exe）各实时刷新一次，均保存同一组真实字段与新的 `checked_at`。

### 8.6 画布图片节点：按像素选分辨率（v2.2，2026-12-25）

23. **用户症状**：写「3k画质」仍只出1280×1706，界面没有真正可选的输出分辨率，结果只强调KB/MB文件大小。真实任务证据见 FLOW_CANVAS §5.5。
24. **视觉/交互**：图像节点在模型+画幅比例下方新增一行：左侧下拉「输出分辨率 · 按像素」（2K高清 / 3K超清推荐默认 / 4K超高清 / 原图不放大仅编辑 / 自定义像素），右侧橙粉描边等宽目标框实时显示精确W×H px。默认3K不再用低清预设；编辑自动跟随原图比例时框内「原比例 · 长边3072px」，固定比例直接显示如`2304×3072 px`。自定义展开暗色面板显示宽、高两个数字输入（16–8192），即时校验并在提交前拦截非法值。结果卡为主显示「输出 W×H px」，不显示粗体文件KB；需要插值放大时增加透明说明「上游原图 W×H 等比放大」。

## 9. 交付物索引

- 设计规范：`docs/design/UIUX.md`（本文件）
- 截图目录：`docs/design/screenshots/`
  - `01-overview-dark-1440.png` 总览（演示数据）
  - `02-accounts-dark-1440.png` 账号池
  - `03-import-dialog-dark-1440.png` 导入账号弹窗
  - `04-tasks-dark-1440.png` 任务中心
  - `05-task-detail-dark-1440.png` 任务详情
  - `06-media-dark-1440.png` 媒体库
  - `07-media-preview-dark-1440.png` 媒体预览
  - `09-integration-dark-1440.png` 接入与 API
  - `10-settings-dark-1440.png` 设置与更新
  - `proxy-01-global-proxy-settings.png` 真实 Electron + 实际 `.env` 全局代理 `http://127.0.0.1:7897` 的设置页（绿色已启用出口状态、代理地址/用户名/密码三字段、保存与关闭按钮、生效范围/优先级说明、Fork 更新通道）
  - `11-overview-light-1440.png` 浅色主题
  - `12-overview-dark-1120.png` 1120 宽响应式
  - `13-account-menu-dark-1440.png` 账号池最后一行「更多操作」菜单（1440×900，Portal 渲染、完整显示“立即保活会话 / 删除账号”）
  - `14-account-menu-dark-1120.png` 最小窗口 1120×700 下最后一行菜单（仍在视口内、不被表格卡片裁切）
  - `canvas-01-pipeline-idle-1440.png` v2 创作画布 · 默认「灵感流水线」空闲态（停靠节点库展开 240px、石墨底、四节点三连线、88% 适配、已自动保存）
  - `canvas-02-chat-streaming-1440.png` v2 · 对话节点流式输出中（部分回答 + 流式光标与元信息）
  - `canvas-03-pipeline-complete-1440.png` v2 · 整条流水线完成（对话结果 + 生成图 + 内嵌视频，节点均标已完成）
  - `canvas-04-image-edit-1440.png` v2 · 图像编辑模板（上传素材绑定参考图口，编辑结果与来源说明）
  - `canvas-05-image-to-video-1440.png` v2 · 图生视频模板（首帧绑定「起始首帧」，视频结果渲染）
  - `canvas-06-narrow-1221.png` v2 · 1221×900（停靠库 240px、67% 适配、全部节点在舞台内）
  - `canvas-07-narrow-1120.png` v2 · 1120×720 最小窗口（节点库自动折叠为 62px 竖轨、74% 适配、四节点完整可见）
  - `canvas-08-docked-library-open-1120.png` v2 · 1120 手动展开节点库：真实占位列、Fit 重算约 57%、不覆盖节点
  - `canvas-09-quick-add-1440.png` v2 · 双击空白快速添加：搜索「对话」实时过滤结果浮窗
  - `canvas-10-marquee-multiselect-1440.png` v2 · 框选进行中：蓝色选框 + 两节点选中态 + 底部上下文工具条
  - `canvas-11-multiselect-pasted-1440.png` v2 · 多选复制粘贴后的副本与保留的内部连线
  - `canvas-12-groups-1440.png` v2 · 分组框选中：标题条、成员数、右下握把、改色/复制/解散上下文条（手势提示已让位，无重叠）
  - `canvas-13-imported-workflow-1440.png` v2 · 导入导出的工作流后恢复：自定义标题「雨夜主提示」、紫罗兰强调色、分组标题与琥珀色
  - `real-01-overview-empty-1440.png` / `real-02-accounts-empty.png` / `real-03-tasks-empty.png` / `real-04-media-empty.png` / `real-06-integration.png` / `real-07-settings.png` 真实 Electron + 真实后端（非演示）的空态、接入与设置页
  - `packaged-01-overview-1440.png` 重新打包后的 `Muse2API Studio.exe` 真实启动实拍（临时 userData 隔离，后端自托管在线）
  - `packaged-02-canvas-1440.png` 重新打包后的 exe 内实拍 · 默认 v2 创作画布（停靠库、撤销/重做/模板/导入/导出/运行新工具栏、四节点三连线 88%、后端在线、账号徽标 2）
- 源码入口：`desktop/src/App.tsx`、`desktop/src/components/*`、`desktop/src/pages/*`、`desktop/electron/main.cjs`、`desktop/electron/preload.cjs`
- **创作画布（Flow Canvas v2，本轮从 0 重写）**：`desktop/src/pages/CanvasPage.tsx`（视口变换/Fit/光标锚点缩放、节点与分组拖拽、框选多选、复制粘贴剪切、分组、连线/重连/断开状态机、100 步撤销重做、快捷键、模板、拓扑执行引擎、450ms 自动保存、命令栏/停靠节点库/连线 SVG/空态/快速添加）、`desktop/src/canvas/model.ts`（节点/端口/分组/模板/连线校验/v1→v2 归一/导出剥离与导入校验）、`desktop/src/canvas/CanvasNode.tsx`（五类节点视图、语义端口标签、绑定条、结果卡、状态行）、`desktop/src/canvas/CanvasGroup.tsx`（分组框）、`desktop/src/canvas/assets.ts`（本地图片读取与上限）、`desktop/src/styles/canvas.css`（画布专属样式 + v2 石墨覆盖层）；流式、回读与导出走 `desktop/src/lib/sse.ts`、`desktop/src/lib/bridge.ts`、`desktop/electron/main.cjs`（`api:stream`、`media:data-url`、`workflow:export`）与 `preload.cjs`。完整规范见 [`FLOW_CANVAS.md`](FLOW_CANVAS.md)。旧 `PlaygroundPage.tsx`、`ReferenceImagePicker.tsx`、`smoke-playground.mjs` 已删除。
- 图标生成：`desktop/scripts/gen-icons.mjs`；演示海报与示例视频：`desktop/public/demo/*`
- **内嵌无痕登录界面**：`desktop/src/components/LoginBrowserScreen.tsx`。截图 `login-01-incognito-frame-1440.png` 为自动化测试在本地模拟登录等待阶段截取的**主渲染层框架**；真正的登录页面由 Electron 原生 `WebContentsView` 作为独立合成层叠放在下方槽位（Playwright 的主页面截图不包含该原生层，实际桌面窗口中可见模拟/真实 Muse 页面）。测试同时读取 `webContents.getAllWebContents()` 确认登录 URL 已加载。规范：登录页头 24px 标题、无痕胶囊徽标、状态胶囊、Cookie 规则提示双行说明；有效 Cookie 与有效期规则见 [`../embedded-login-import.md`](../embedded-login-import.md)。
- **全局用户代理设置面板**：`desktop/src/pages/SettingsPage.tsx` + `desktop/src/styles/global.css`（`.proxy-current`, `.proxy-fields`, `.proxy-rules`）。深色/浅色共用 token：主操作唯一（Iris 渐变「保存并生效」），危险/重置动作「关闭代理（直连）」为次级描边；启用状态用 success 绿 + 出口地址等宽字体；三字段在 1440 宽面板内按「代理地址 + 用户名」首行、可选密码次行排列，避免右侧截断；说明区 11.5px/1.65 行高，明确生效范围、账号独立代理优先、回环例外与不回退直连。截图 `proxy-01-global-proxy-settings.png` 为真实配置文件（`http://127.0.0.1:7897`）下的 1440×900 主渲染层实截，无 console/page error。

## 10. 已验证 / 限制

- 已验证（v2.1 最终轮，2026-12-25 09:05–09:20）：真实 Electron 45.8.2（开发与重新打包 exe）均正常启动并退出清理；`tsc --noEmit` exit 0；Vite 构建 exit 0（`dist/assets/index-BQey5z_C.css 98.51 kB`、`dist/assets/index-CHek251P.js 943.41 kB`）；画布 E2E **18 条 PASS、`renderer errors: none`、`CANVAS E2E PASS`**；后端新增 `tests/test_image_edit_size.py` exit 0，真实 ffmpeg 将参考图对应的输出精确处理为 `480×320`，五个固定比例、显式 WxH、异步任务回执与 `clean_output` 正反路径均通过。打包 exe 冒烟 exit 0：`isPackaged=true`、`backendState=running`、`owned=true`；`/healthz ok`、真实账号 2、`browser_running=false`；包内画布文档名「灵感流水线」、四节点三连线、缩放 88%、节点库 **6 项含「输出预览」**；停靠库与舞台零重叠；两个 IPC 桥拒绝分支通过；**打包后端对 `size=auto` + 不可读参考图在创建任务前返回 400「无法读取参考图尺寸…」**（证明新后端已入包）；`renderer errors: none`；退出后 18610 端口释放。截图 `packaged-01-overview-1440.png`、`packaged-02-canvas-1440.png`。
- 打包产物实测（2026-12-25 09:15 重新打包，`Muse2API Studio.exe` **251,267,072 字节**）：`resources/app.asar` 内 `electron/main.cjs`（48,492 B，SHA-256 前16 `edb8ded097f73226`）、`preload.cjs`（3,581 B，`49c48bd4ec1eed1d`）、`dist/assets/index-CHek251P.js`（943,412 B，`86e78d826872c4bb`）、`dist/assets/index-BQey5z_C.css`（98,516 B，`677e2712ae276092`）与最新构建逐字节一致；`resources/backend/app.py`（**195,170 B，`101d5a6ebcfa31c5`**）与仓库修复版逐字节一致，其余 `engine.py/store.py/proxy.py/config.py/admin.html/version.json` 与仓库一致。
- 生命周期实测（`desktop/scripts/smoke-lifecycle.mjs`）：默认 `closeToTray=true`；触发标题栏关闭后 `BrowserWindow.isVisible()=[false]` 且后端端口仍打开（证明 Tray 已创建、关闭到托盘生效）；经 IPC 重启后端后 `state=running, owned=true` 且健康检查通过；轮换 API Key 后主进程遇 401 自动重读 `.env` 并用新 Key 重试，`/admin/status` 返回 200；经 `quitApp` 退出后占用的 18610 端口释放（桌面端启动的后端已清理）。`smoke-packaged.mjs` 验证打包可执行文件自托管后端并正常退出。
- 内嵌无痕登录导入实测（`desktop/scripts/smoke-login-import.mjs`，本地模拟登录页，不访问真实 muse.ai）：登录完成前不导入；捕获包括 HttpOnly `hatch_sess`、`hatch_vml`、`hatch_gw`、`hatch_native_auth_device`、`__Host-hatch_one_tap` 共 6 条，后端清理一次性握手 Cookie 后存 5 条；`sess_days=30.00`、`vml_hours=48.00`、`expires_estimated=false`、`one_tap_ready=true`；导入后登录视图/无痕会话清零；取消不新增账号；只下发 `hatch_gw + hatch_vml`（无 `hatch_sess`）时保持等待且不导入；主渲染层无错误。界面框架截图已加入交付物。
- 全局用户代理实测（`desktop/scripts/smoke-user-proxy.mjs` + `tests/test_user_proxy.py`）：本机实际代理 `127.0.0.1:7897` 可达 GitHub raw 版本文件（200）与 Muse 会话接口（未登录 401）；真实 Electron + 真实后端从 `.env` 读取并显示 `http://127.0.0.1:7897`，真实 `/admin/update/check?force=true` 经该代理返回 200、`check_error=""`；带认证的本地转发代理测试（开发版与打包 exe 均 PASS）中，代理先返回 407，后端 `git ls-remote/fetch` 经本地中继完成上游认证并出现 `CONNECT github.com:443`、`CONNECT raw.githubusercontent.com:443`，仅经代理可达的假域名 `muse.test` 登录页经 Electron `app.on('login')` 回填认证后 `GET /login`、`POST /api/login` 成功并自动导入 4 条 Cookie，设置页读取/保存/保留密码成功且无渲染错误。后端测试另覆盖 HTTP/SOCKS 解析、认证不回显、`.env` 幂等、运行时立即生效、直连恢复、参考素材经代理与公网地址校验。
- 账号行「更多操作」菜单修复实测（`desktop/scripts/check-account-menu.mjs`，离线演示数据）：旧实现用自定义 `<details>` 绝对定位在 `.table-card { overflow:hidden }` + `.table-scroll` 内，最后一行向下展开时被卡片边界裁切/紧贴卡片底边；改为 Fluent `MenuPopover` Portal 后，1440×900 菜单矩形 `x=1257,y=765,bottom=841≤900`，1120×700 为 `x=927,y=557,bottom=633≤700`，均 `outsideCard=true` 且完全位于视口内；两项动作文本完整，点击「删除账号」打开确认弹窗、取消正常关闭，点击「立即保活会话」后菜单关闭，Escape 可关闭，主渲染层无 console/page error。截图见 `13/14-account-menu-*.png`。
- 创作画布 v2.1 端到端实测（`desktop/scripts/smoke-canvas.mjs` → `npm run smoke:canvas`，真实 Electron + 仅本机 127.0.0.1:18610 的 mock 后端 + 临时 userData）：**exit 0 / 18 条 PASS / `renderer errors: none` / `CANVAS E2E PASS`**。v2.1 新增断言：编辑模式同一请求内 prompt（绑定自上游文本）+ 参考 PNG data URL + `size:"auto"` + `clean_output:true` + model + async/timeout 全部到位；结果卡显示实际 `输出 960×600`；重复点击当前模式标签保留结果；关闭纯净开关、选 `9:16` 的第二次请求带 `clean_output:false`、`size:"9:16"` 且参考图与提示词未丢失；预览节点从库添加、无运行按钮、文本即时镜像、视频/图像生成后自动显示且播放器 `readyState=4, 640×360`、紫色 video 连线与 autosave/reload 恢复全部通过。其余既有能力覆盖见 [`FLOW_CANVAS.md`](FLOW_CANVAS.md) §9.2。原始输出归档 [`evidence/canvas-e2e-v5.txt`](evidence/canvas-e2e-v5.txt)。
- 未验证 / 限制：没有用真实 Muse 账号在修复后再次发起计费生成；v2.1 后端用真实参考图字节、真实旧生成文件和内置 ffmpeg 离线验证精确输出，E2E 用 mock 验证前端提交/预览/回执。旧真实任务日志与文件证明旧版 `auto` 失效且输出横版；新版上游对强约束提示词的服从度未实测，若仍偏离目标方向，后处理以保证精确尺寸为优先做等比 cover + 居中裁切，构图可能被裁掉较多。ffmpeg 不可用/失败时保留上游原图并回传 warning，不谎报尺寸。画布仍为单个自动保存工作区；撤销不含视口操作且上限 100 步；导出不携带生成结果/聊天记录/临时 `draftImage`；localStorage 配额不足提示仅本次会话保存。`tests/test_proxy_status_receipt.py`、`tests/test_release_integration.py` 在默认 GBK 管道下需 `PYTHONUTF8=1`；旧 `tests/test_admin_layout.py` 依赖 PATH 中 chromium/google-chrome 未作为门禁。
