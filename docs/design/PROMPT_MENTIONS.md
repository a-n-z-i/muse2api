# 图片素材操作补齐 + 提示词 @ 引用上传素材（v2.6.0）

> 版本：v2.6.0 · 2026-12-25 · 范围：Muse2API Studio Flow Canvas。后端协议与 v2.5.0 相同（`video_mode:"reference"`），本版只改画布交互与提交前转换。

## 1. 结论

1. **图片素材现在和视频素材一样有可见、可点的「替换」「移除」**。以前按钮在 DOM 里但被固定高度且 `overflow:hidden` 的预览区域裁掉，看不到也点不到；现已移到预览容器外。
2. **文本提示词 / 视频节点本地提示词输入 `@` 会自动弹出已上传的图片和视频**，带缩略图、文件名、类型、大小，支持输入名字筛选与键盘/鼠标选择。选择后编辑区插入可读的 `@文件名`（例如 `@playground-ref.png`），不是写死数字。
3. **提交时统一转换**：生成视频请求前，按本次请求真实附件顺序和媒体类型映射为 `@Image1`、`@Image2`… 与 `@Video1`、`@Video2`…——`n` 就是数字本身，**不带花括号**，不会出现 `@Image{1}`；可读文件名也不会留在最终提示词里。

## 2. 图片素材「替换 / 移除」

- **根因**：`AssetBody` 把 `.c-asset-actions` 放在 `.c-asset-preview` 内；预览固定 `height:132px; overflow:hidden`，图片自身 `height:100%` 占满，按钮排在图片之后被裁掉（`display:none` 都不是，Playwright `count()` 能看到但用户看不到）。视频素材的按钮一直在预览外部，所以正常可见。
- **修复**：图片预览只保留图片、角标、底部文件名/大小渐变条；`替换` / `移除` 移到 `.c-asset-preview` 之后的独立 `.c-asset-actions.c-image-asset-actions`，布局与视频素材一致。`data-testid` 保持 `asset-replace` / `asset-remove`，新增容器 `asset-actions`。
- **行为**：`替换` 打开同一隐藏文件输入（单选图片，沿用原格式/40 MiB 校验），选新图后预览与下游输出一起更新，旧草稿不残留；`移除` 清空 `asset`，回到上传拖放区，自动保存/导出同步；替换/移除进入撤销历史。

## 3. @ 引用：编辑时显示什么、存什么

### 3.1 可用位置

- **文本提示节点**的提示词输入：当它直接连接到一个视频生成节点的 `text` 输入时启用。框下提示 `@ 引用上传素材`，`textarea` 带 `aria-autocomplete="list"`。未连接视频节点、仅用于对话/生图的普通文本节点保持原输入行为，不改变旧用途。
- **视频生成节点本地提示词**：当文本输入未连接上游（显示本地草稿）时可输入 `@`。若已连接上游文本，视频节点只读显示上游提示词，此时应在上游「文本提示」节点里输入 @（本功能目标场景）。
- 其他本地输入（对话、图像编辑等）不做转换，避免给出无法兑现的 @ 编号承诺。

### 3.2 列表里出现哪些素材

| 来源 | 字段 | 类型 |
|---|---|---|
| 「图片素材」节点已上传图 | `asset` | 图片，橙色缩略 |
| 「视频素材」节点已上传视频 | `draftVideo`（IndexedDB 已回填 data URL） | 视频，紫色缩略 |
| 图像节点本地参考图 | `draftImage` | 图片 |
| 视频节点本地参考图/视频 | `draftImage` / `draftVideo` | 按 data URL 类型 |
| 视频节点「全能参考」托盘本地素材 | `omniRefs[]` | 图片或视频 |

- 只列出**本画布上仍上传着**的素材（`collectMentionAssets(nodes)`，按节点数组顺序，视频节点内按本地顺序），按 `RefAsset.id` 去重。已生成的结果视频/图片不是“上传素材”，不列入；上游生成的参考仍可通过端口使用。
- 显示顺序：图片组在前、视频组在后，保持各自相对顺序；每行缩略图 + 文件名 + `图片/视频 · 大小`。空列表提示「还没有上传图片或视频」，筛选无结果提示「没有匹配的上传素材」。
- **触发**：在可编辑提示词里输入 `@`，从最近的 `@` 到光标之间没有空白/换行/第二个 `@` 且不超过 60 字符时菜单打开；继续输入即按文件名（不区分大小写）、`图片/图像`、`视频`、资产 id 筛选；输入空格、Esc、失焦或选中后关闭。中文输入法组合输入期间不抢按键，组合结束再刷新筛选。
- **键盘**：`↑/↓` 循环高亮，`Enter` 或 `Tab` 选中，`Esc` 关闭；鼠标悬停高亮、点击选中。`onMouseDown` 阻止默认避免点选项时输入框先失焦。下拉菜单通过 React Portal 挂到 `document.body`（`position:fixed`、高 z-index），不会被节点圆角/舞台裁剪；空间不足时自动向上展开。组件 `MentionTextarea` 统一复用。
- 菜单底部固定写明「提交时自动转为 @ImageN / @VideoN」，选中的是已上传素材的稳定身份，不是编号。

### 3.3 编辑区插入的可读标签与元数据

- 选中一项后，把触发用的 `@query` 替换成可读标签 `@<文件名>` 并补一个尾随空格，光标移至空格后；例如选择 `playground-ref.png` 得 `@playground-ref.png `，选择 `reel-1.mp4` 得 `@reel-1.mp4 `。文件名过长/换行/制表符清洗，最长 72 字符；同名不同素材自动追加 `#2`、`#3`…；再次选择同一资产复用原标签。
- 每个标签同时记录一条 `PromptMention`：
  ```ts
  interface PromptMention { label: string;      // 编辑区可见标签，如 "@playground-ref.png"
                          assetId: string;      // RefAsset.id，稳定身份
                          kind: 'image' | 'video';
                          name: string; }       // 原文件名，仅用于显示/报错
  ```
  文本提示节点存 `mentions?: PromptMention[]`；视频节点本地草稿存 `draftMentions?: PromptMention[]`。编辑区可见 `node.text` / `node.draftPrompt` 仍是普通文本，方便继续编辑、统计字数、持久化与回读。
- 可读标签在编辑、自动保存、普通只读显示、重载期间都保持可读；v2.5.0 托盘的 `@ImageN/@VideoN` 标签按钮仍然直接插入规范 token，两者可混用：手动规范 token 原样透传，不二次转换。
- 用户删掉部分标签后，对应元数据若已不在文本中出现就不参与转换（不报错、也不影响其他标签）；再次输入同样文字可能自然匹配已有标签，属于同一引用的可编辑文本。`normalizeGraphData` 对 `mentions/draftMentions` 逐项校验：label 必须以 `@` 开头长度 2–110、assetId `[A-Za-z0-9_-]{3,80}`、kind 只允许 image/video，去重 label 与 assetId，最多 40 条；非法元数据丢弃，文本本身仍可编辑。复制/粘贴/撤销快照包含两字段。

## 4. 提交时如何转换（真正生效的位置）

转换只发生在 `CanvasPage.runVideo` 已确定**这次要提交的附件**之后：

1. 解析提示词：若来自上游文本节点，取该「文本提示」节点的 `mentions`；否则取视频节点 `draftMentions`。只取标签仍出现在最终文本里的活动引用。
2. 收集本次真实附件并同时建立与 `refs[]` / `videos[]` 下标对齐的稳定 id 表 `imageIds[]` / `videoIds[]`：
   - 图生视频：首帧图（上游图片素材 id 或本地 `draftImage.id`）。
   - 视频生视频 edit/extend：参考视频（上游视频素材 id 或本地 `draftVideo.id`）、可选参考图；上游生成物是媒体库结果没有 RefAsset id，只占附件位置。
   - 全能参考：橙色端口图、紫色端口视频（若为素材节点则记录其 RefAsset id）、本地 `omniRefs` 每项 id。
3. **全能参考自动纳入被 @ 的上传素材**：若提示词引用了一个当前还没接线、也不在托盘里的已上传素材，把它的 data URL 追加进对应 `images[]`/`videos[]` 并记录 id；按提示词中首次出现顺序追加，同类内保持该顺序；已附着的同 id 不重复添加。之后再做「至少一个素材 / 合计≤10 / 本地与引用素材合计≤100 MiB」等完整校验。
4. 生成映射：`imageIds[i] → @Image${i + 1}`，`videoIds[j] → @Video${j + 1}`。**图片与视频各自从 1 开始独立计数**，与后端 `_reference_legend` 的 `@ImageN`/`@VideoN` 规则一致；编号是实际数组位置，不是文件选择顺序或画布坐标。
5. 用 `resolvePromptMentions` 把活动标签按长度降序精确替换为映射 token（先替换较长标签避免前缀误替换），写入请求 `prompt`；`result.note` 保存转换后的规范提示词。图片、视频的 data URL 字节原样提交，不改变 v2.5.0 排序或 `video_mode:"reference"`。
6. **缺失不猜测**：标签仍在文本里但对应 asset id 不在本次真实附件也没有可追加的上传素材（例如删除/替换了源素材、导入的工作流本地视频草稿没有字节）→ 本地校验失败，节点红框提示「提示词引用的素材「…」没有参与本次生成…」，不发请求、不自动改号、不把它悄悄当普通文字提交。全能参考可自动加入被引用的上传素材；其他视频方式请先接入对应端口或改成全能参考，也可以删除该 @ 引用。

示例（E2E v14 实测）：

| 阶段 | 提示词 |
|---|---|
| 编辑区（自动保存也如此） | `让 @playground-ref.png 走进 @reel-1.mp4 的镜头里，生成一支全新的商品短片` |
| `/v1/videos` 请求 `prompt` | `让 @Image1 走进 @Video1 的镜头里，生成一支全新的商品短片` |
| 同一请求附件 | `images:[playground-ref.png 的原始 PNG data URL]`、`videos:[reel-1.mp4 的原始 MP4 data URL]`、`video_mode:"reference"` |

这两个素材在上游「图片素材」「视频素材」节点中上传，**没有手工拖线接到视频节点，也没在 omniref 托盘再次上传**；仅靠在文本提示里 @ 它们，提交时自动追加进附件，所以 `@Image1/@Video1` 与后端收到的第 1 张图/第 1 段视频严格对应。第二个 E2E 场景：删除上游文本节点，在视频节点本地输入 `参考 @reel-1.mp4 的运镜与节奏，创作一支全新的短片` → 请求 `参考 @Video1 的运镜与节奏，创作一支全新的短片`，只有 `videos[0]`，省略 `images`。

**不改后端**：上游官方 @ 协议本就需要规范 `@ImageN/@VideoN`；前端此前只能手动写或点托盘标签，本版补的是自然输入、素材选择和提交时按真实身份映射。图片生成/聊天不是这次转换目标。

## 5. 代码落点

| 文件 | 改动 |
|---|---|
| `desktop/src/canvas/mentions.ts`（新） | 纯函数：`findMentionTrigger`、`filterMentionAssets`、`collectMentionAssets`、`makeMentionLabel`、`activePromptMentions`、`resolvePromptMentions`（含 missing 报告）及类型 |
| `desktop/src/canvas/model.ts` | `PromptMention`；`PromptNode.mentions`、`VideoNode.draftMentions`；`sanitizeMentions` 接入 `normalizeGraphData`；自动保存与导出沿用节点字段 |
| `desktop/src/canvas/CanvasNode.tsx` | `MentionTextarea`（受控 textarea + Portal 列表 + 键盘/鼠标/IME）、`PromptBody` 在直连视频时启用、`BoundPrompt` 为视频本地草稿传 mention 上下文；`AssetBody` 将替换/移除移到预览外 |
| `desktop/src/pages/CanvasPage.tsx` | `promptMentionsFor`、`uploadedAssetIdAtInput`；`runVideo` 对齐 id 表、全能参考追加被引用上传素材、按实际附件生成 `@ImageN/@VideoN`、缺失阻止；向视频节点及直连视频的文本节点传 `mentionsEnabled` |
| `desktop/src/styles/canvas.css` | `.c-mention-*` 菜单/行/缩略图/类型徽标/底部提示；`.c-image-asset-actions` 间距 |
| `desktop/scripts/smoke-canvas.mjs` | v14 新增 §10e：图片按钮命中测试+真实替换/移除/重传；@ 下拉、筛选、Enter、标签、自动保存元数据、提交转换、请求字节、重载、本地提示词与纯视频引用 |
| `desktop/scripts/smoke-packaged.mjs` | 真实 exe：文本提示 aria autocomplete；临时上传图片后检查替换/移除可命中、输入 @ 真正弹出 `playground-ref.png` 行并截图；清理临时节点/提示词后保留原工作流截图 |

## 6. 验证

### 6.1 真实 Electron E2E v14（mock 后端，零真实额度）

`npm run smoke:canvas` → [`evidence/canvas-e2e-v14.txt`](evidence/canvas-e2e-v14.txt)：**exit 0、31 PASS、23 张画布截图、renderer errors none、CANVAS E2E PASS**。新增实测：

- **图片素材按钮**：上传后 `asset-replace`、`asset-remove` 有非零尺寸、`elementFromPoint` 命中按钮本身（不再被裁剪）；真实点击替换弹出文件选择器，改选 `canvas-result.png` 后预览/文件名切换；点移除预览消失、回到 dropzone；再上传 `playground-ref.png` 正常。视频素材原按钮继续可见可点。
- **@ 列表**：连接文本提示→视频节点后输入 `让 @`，Portal 菜单真实可见，列 2 行：`playground-ref.png`（图片，`<img>` 缩略图）在前、`reel-1.mp4`（视频，`<video>` 缩略图）在后，底部含转换说明。改输入 `让 @play` 剩 1 行图片；按 Enter 后输入框为 `让 @playground-ref.png `。再输入 `@reel` 剩 1 行视频，Enter 后为 `让 @playground-ref.png 走进 @reel-1.mp4 `。完整可读提示词填入后没有残留菜单。
- **提交才转换**：自动保存节点 `text` 仍是带文件名的可读文本；`mentions` 长度 2，第一项 `assetId===图片素材节点.asset.id, kind:image, label:@playground-ref.png`，第二项 `assetId===视频素材节点.draftVideoId, kind:video, label:@reel-1.mp4`。点视频节点运行：唯一 `/v1/videos` 请求 `prompt==='让 @Image1 走进 @Video1 的镜头里，生成一支全新的商品短片'`，无 `@Image{`、无文件名；`video_mode:'reference'`、`duration:8`、`size:'16:9'`；`images[0]` 与上传 PNG 原始字节的 data URL 完全相同、`videos[0]` 与上传 MP4 的 data URL 完全相同，成片渲染并标全能参考。
- **重载**：刷新后文本提示输入框仍是可读标签文本，自动保存的 `mentions` 两项标签/顺序保留（normalize 不清除合法元数据）。
- **本地提示词**：删除上游文本节点后视频节点出现本地输入框；输入 `参考 @reel` 同样弹出并筛选到 `reel-1.mp4`，Enter 插入 `@reel-1.mp4 `；最终运行请求 `prompt==='参考 @Video1 的运镜与节奏，创作一支全新的短片'`，只有 `videos[0]`（与上传视频字节一致），没有 `images`；自动保存 `draftPrompt` 可读、`draftMentions` 一项指向视频资材 id。v2.5.0 全能参考 3 图+3 视频绑定/本地托盘、旧视频生视频、编辑/批量/导入导出/响应式等全部旧断言继续通过。

### 6.2 重新打包、真实 exe 冒烟

- `npm run typecheck` exit 0；`npm run build` 成功：`desktop/dist/assets/index-BPa8XF2y.js` **992,708 B**、`index-DzTFEpnq.css` **109,088 B**、`index.html` 766 B。
- `npm run dist:dir` exit 0；[`evidence/package-v2.6.0-integrity.txt`](evidence/package-v2.6.0-integrity.txt) **INTEGRITY PASS**：exe 251,267,072 B（mtime 2026-12-25 18:14:54）；asar 的 JS sha256_16 `8c80a63fd42e4663`、CSS `3f7720a0f2260555`、index.html `7b95a77046c8ce13` 与构建产物逐字节一致；main/preload 与源码一致；包内 `app.py` 与 v2.5.0 相同且含全能参考模式/提示词；bundle 含 `asset-actions`、`c-mention-menu`、`c-mention-option`、`c-mention-wrap`、`aria-autocomplete`、`mention-option-`、`提交时自动转为`、`draftMentions`、`c-image-asset-actions`；CSS 含 `.c-mention-menu/.c-mention-option/.c-mention-thumb/.c-mention-kind/.c-mention-foot/.c-image-asset-actions`；`.canvas-world` 仍 `will-change:auto`。

- [`evidence/packaged-smoke-v14.txt`](evidence/packaged-smoke-v14.txt) **exit 0、renderer errors none、5 张打包截图**。真实新 exe 中默认四节点工作流的文本提示（直连视频）`aria-autocomplete=list`；全能参考标签/托盘原回归继续通过。随后在真实 exe 里临时添加图片素材节点并上传 `playground-ref.png`：`asset-replace` / `asset-remove` 都有实际宽高、`elementFromPoint` 命中按钮且文案分别为「替换」「移除」；点击已 fit 的文本提示、在末尾输入 ` @`，Portal `mention-menu` 真实弹出，唯一选项 `data-asset-kind=image, data-asset-name=playground-ref.png`，显示图片徽标/文件名/大小与底部「提交时自动转为 @ImageN / @VideoN」；已保存截图 [`packaged-05-mention-picker-1440.png`](screenshots/packaged-05-mention-picker-1440.png)（同时可见右侧图片素材卡片下方的替换/移除）。探针结束 Esc 关闭、恢复原提示词并删除临时素材节点后，原 `packaged-02-canvas-1440.png` 四节点工作流截图/旧断言保持通过。新实例 exe PID 24836、后端 `pythonw.exe` PID 13328；`/healthz ok`、`/readyz {"status":"ready","accounts":2,"browser_running":false}`。

### 6.3 仍成立的边界

- 本功能是**视频生成前的提示词/素材编排**，不新增后端字段；`@ImageN/@VideoN` 的最终语义仍是上游按附件使用参考素材，模型实际采用程度以样片为准（v2.5.0 一次真实两图+一视频成片证据仍适用）。v2.6.0 没有再次消耗真实视频额度。
- 菜单只列本画布仍上传的素材。生成结果、已移除的素材、刷新后缓存恢复失败的本地素材不会出现在可选列表；已选标签引用失效时提交前明确报错。聊天/图片生成不执行此转换。
- 菜单定位在打开时按 textarea 视口矩形计算，固定浮层不随画布缩放平移实时追踪；移动画布、滚轮或缩放期间先按 Esc/失焦关闭，再次输入 @ 会按新位置重新打开。
- 导出工作流会保留可读提示词与 mention 元数据 id，但既有规则仍剥离视频素材本地草稿字节与全能参考本地素材字节；导入到另一环境后若引用的本地视频不存在，会按缺失规则报错，需要重新上传素材。图片素材节点的资产本身仍随工作流导出，可继续匹配其 id。
