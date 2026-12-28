# v3.0 · 多图参考、实测阶段进度与无损预览下载

> 日期：2026-12-27 · 适用：Muse2API 后端 + Muse2API Studio Flow Canvas。  
> 方法：按用户指定 `/ai-reverse-skill` 做协议审计；`doctor.py` 结论 READY（FAIL=0，WARN=3）。目标是已有源码 + Muse 网页通道的 HTTP/浏览器输入协议，不是私有 TCP/壳题；未启动重型安装/未写技能包。运行期经验写外部 `$F:\SkillRuntime\ai-reverse-skill\data`。

## 1. 底层协议结论（已对照源码与测试）

### 1.1 图像：上游是多附件聊天输入，后端已能发送多张

1. 客户端 → 本机后端：`POST /v1/images/tasks` 或 `/v1/images/generations` 接受 `images[]`；`/v1/images/edits` 接受 JSON 的 `images[]` 或 multipart 重复 `image` / `image[]`（v3.0 同时接受 `images` / `images[]`）。`images` 与旧单图 `image/reference_image` 互斥。`_image_references` → `_reference_list` 汇总参考，单请求最多 `MAX_REFERENCE_IMAGES=10` 个，单个 ≤40 MiB，总 ≤100 MiB。
2. 本机后端 → 上游：`_prepare_reference_images` 校验并规整为 data URL；`_run_generation_locked` 把列表交给 `MuseEngine.generate(reference_images=...)`；`_attach_images` 把每张写入临时目录，逐个用 CDP `DOM.setFileInputFiles` 挂到 muse.ai 聊天输入框，等附件计数达到预期，再一次发送提示词。没有额外的上游结构化多图 JSON；上游能读取同一消息里的多张图片附件与提示词中的 `@Image1 / [图1]` 对照。
3. 缺口不在上传通道，而在提示词与画布：旧 `build_image_prompt` 对没有 @ 的多图不输出附件对照，并固定写「严格以参考图1中的主体为唯一依据」；画布图像节点只有一个端口和单图本地输入，`runImage` 只发送一张。结果导致多图能力实际上不可用/效果被单图措辞绑定。

**v3.0 修复**：`image_ref_count>1` 时强制 `_reference_legend` 与【多图参考要求】：每张都是实际创作素材、按 `@ImageN/[图N]` 对应、不得只用第一张/原样返回/草稿拼贴；单图仍用原【参考图保真要求】保持兼容。画布图像节点支持多图，见 §2。视频 `/v1/videos` 的 `images/videos/omni` 本就支持多图+多视频；v2.5.0 真实付费 2 图+1 视频已生成新成片，v3.0 复用同一指令与附件链路并补画布内 @ 映射。未把视频不支持的输入硬接。

**证据/边界**：`tests/test_image_multi_reference.py`、`test_async_images.py`、`test_reference_media.py`、`test_image_reference_fidelity.py`、`test_image_edit_size.py`、`test_video_omni_references.py` 离线验证；引擎真实多附件上传历史由现有协议与测试证实。上游每轮仍是生成式，是否准确保留每张图的小字/外观以样片为准。没有独立音频生成接口：`audios` 是参考素材；视频成片可含 AAC 音轨并由原生成物下载/播放。

### 1.2 进度：上游没有可证实的数值百分比/任务事件流

- `_wait_attachment` 每 0.6s 读取真实网页 DOM：附件卡片/视频占位、助手气泡数量、停止按钮、查看器 `<video>` 就绪等。旧版在 on_progress 只发 20/25/40 三档，随后冻结到完成；前端的轮询还要先 `await sleep(2500/3500)` 才查询，且批量图片只在终态一次性写入节点。
- 本次未发现可用的上游 `progress/think/elapsed` 数值协议证据；CDP 目前只取匹配请求响应，未利用上游 WebSocket/SSE 帧。因此**不编造「模型完成 73%」**。进度条标为「阶段进度 · 随实际生成事件更新」，数字是后端观测阶段里程碑，非上游计算百分比；等待原始模型生成期间保持真实阶段文案与本地计时。
- 后端 `_task_view` 统一给 `/v1/images/tasks/{id}`、`/v1/videos/{id}`、`/admin/tasks` 添加 `stage/stage_label/progress_mode:"observed_phases"/progress_at/heartbeat_at/elapsed_live`（处理中）。`store.update_task` 运行中进度单调不回退，避免失败换号/并行支路让进度条倒退。

| 里程碑 | 触发（真实信号） | 阶段码/展示 |
|---|---|---|
| 入队 0–<10 | 创建任务，等账号/浏览器 | `queued` 已入队，等待可用账号 |
| 12 | 取得账号、开始准备 | `preparing` 已分配账号，正在准备生成环境 |
| 18 | `_send` 确认已发提示词 | `prompt_sent` 提示词已发送，等待模型受理 |
| 25 | 页面出现停止按钮/模型受理 | `accepted` 模型已受理，正在理解素材与要求 |
| 40 | 出现新的助手回复气泡 | `generating` 模型正在生成内容 |
| 55 | 新视频占位卡/`videoWrapper` 出现（视频） | `rendering` 生成结果已出现，等待媒体就绪 |
| 62 | 新附件已有可读源/尺寸 | `rendering` 同上（更接近可提取） |
| 66 | 提取器开始读取原始附件 | `extracting` 正在读取原始图片/视频结果 |
| 78 / 88 | 取得原始字节 / 写盘完成 | `extracting` → `saved_raw` 原始结果已落到本机 |
| 92 | 进入后处理（ffmpeg/尺寸整理/元数据落库） | `finalizing` 正在保存成片与生成预览 |
| 100 | 任务终态 completed | `completed` 图片/视频已生成并保存 |

## 2. 多图参考入口在「图片素材」节点（按用户反馈调整）

- **职责分离**：用户明确要求多图输入放在「图片素材」节点，不在图像生成节点里堆叠缩略图托盘。最终实现：`图片素材`节点（AssetNode）是唯一的本地多图上传/管理入口；图像生成节点不再有上传托盘、缩略图、预览复制，只保留一条紧凑的连接说明（如「已接入图片素材 · 3 张参考图将全部送入生成」）。
- **图片素材多图**：`AssetNode.assets?: RefAsset[]`，兼容旧 `asset`（运行时 `asset` 镜像第一张，保证旧 API/旧存档）。隐藏 file input `multiple`，一次可选多张 JPG/PNG/WebP/GIF/AVIF/HEIC，每张≤40MiB，最多10张；再次选/拖入追加；`替换`重新选择整组，`移除`清空回 dropzone。节点内自适应网格 tiles（每张 contain 完整显示、不裁切），角标「已载入 N 张素材」，底部汇总首文件名等与总大小；旧单图仍按原布局一张 tile。
- **一条橙线传整组**：模型 `outputValues(node,'image')` 输出 `assets[].dataUrl` 有序数组；`inputStates.image.values` 带整组值，`value` 仍为第一张 data URL（兼容端口预览/图生视频首帧）。图像生成节点的橙色端口只接一条，`runImage` 若上游是图片素材直接取全部（不拆成多条边、不重复预览）；上游若是生成式图像节点仍单张。图像生成/编辑请求 `images[]` 顺序=素材节点 tiles 顺序。@ 选择器与图像节点可读标签在提交前按实际附件映射为规范 `@ImageN`（无花括号）。
- **视频同步**：视频生成全能参考的橙色端口若接多图图片素材，也按整组追加到 `images[]` 后再接本地托盘；视频编辑/续拍的附加参考图同样兼容整组（后端一直支持多图数组且视频原片排首）。文字提示的 @ 可读引用仍会按目标真实附件自动纳入/映射。
- **持久化**：图片素材节点的上传资产沿用原工作流内联方式保存在节点 `assets`（自动保存/导出均保留，含多张），不再另设一套 IndexedDB 多图托盘；已移除的 `ImageRefTray` 不再渲染。旧 v3 草案的 `draftImages` 字段仅留作兼容读取，不是用户入口。缺图/未上传时图像编辑明确报错且零请求。

## 2.1 全局响应式 / 自适应 / 弹性 / 网格 / 容器查询

- `content-scroll` 设 `container-type:inline-size; container-name:workspace`；页面内容宽度自适应，不靠固定像素撑开。
- 页面头部 `.page-header` 采用 flex-wrap + 弹性主标题/自适应操作区；窄容器自动换行、按钮均分伸缩；`.page-container` min-width:0/max-width:100%。
- 工具栏 `.toolbar` 弹性换行，搜索框 `flex:1 1 220px`，窄屏占满一行；`.mini-stats` CSS Grid `repeat(auto-fit,minmax(min(150px,100%),1fr))`，窄到 132px 自动多行；`.detail-grid/.form-grid/.settings-grid` auto-fit 自适应网格。
- 表格卡片 `min-width:0;max-width:100%`，`.table-scroll` 自身横向滚动而非截断页面；`.data-table` 保持可读最小宽度，窄屏不挤压列。长提示词三行省略但可 title 完整；cell/kv 值 `overflow-wrap:anywhere`，按钮组可换行。
- 对话框 `DialogSurface` 最大宽高按视口 `calc(100vw/dvh - margin)`，body 可滚动、不越出屏幕；输入控件 max-width:100%。
- `@container workspace (max-width:980px)`、`(max-width:680px)` 分级调整 padding、操作区、统计网格、搜索框和 Dialog；保留 `@media` 降级与横屏矮视口媒体高度自适应；支持 `prefers-reduced-motion`。
- 画布节点本身沿用类型化端口 + 可缩放自由布局；素材 tiles、结果/预览媒体、任务/媒体卡片通过 grid/flex/contain 保持完整比例，不自造横向页面溢出。

## 3. 响应速度、阶段进度与实时结果

- **先查后等 + 自适应**：`runImage` 创建任务后立刻进入查询，250ms（刚提交）→450ms→750→1100ms；`runVideo` 250→500→850→1250ms。旧版是先固定睡 2500/3500ms 再首次查询，完成预览最坏多等一整个周期。
- **只在实际变化时写节点**：进度/阶段码/文案/账号不变则不 commitNodes，避免每个计时 tick 都触发 autosave。`CanvasPage` 端口测量 useLayoutEffect 增加 `[nodes, edges, groups, view, libraryOpen]` 依赖，不再随 400ms `now` 计时器每次全量布局测量。
- **图片批量实时呈现**：后端原本每张完成就更新 `task.images/progress`；前端现在轮询时读取 `current.images`，每出现新成片立即写入节点 `result/results/activeResultIndex`，同时 `run.status` 仍为 running，所以结果图与进度条可同屏显示，不必等最后一张。单图完成后同样立即显示；每张完成后无需再次提交。
- **视频阶段实时呈现**：`RunProgress` 绑定 `node.run.progress/stageLabel`，轮询响应一有阶段变化就更新，`now` 每400ms刷新已用秒数。视频仅终态有完整文件 URL，后端录像完全落盘并完成后立即呈现，延迟由最坏3.5s降到亚秒级；不伪造生成中的视频帧。任务中心每0.9s查询，同一组件显示进度条、真实阶段、百分比、实时已用秒数；详情也显示阶段进度。
- **实测（E2E v15 mock）**：批量图像慢场景观察到阶段 `[0,25,40,62,92]`，父任务仍 running 时前端已出现先完成的 `/v1/media/mock-edit-batch-*.png`；视频慢场景观察到阶段 `[2,15,18,40,66,90]`（mock 的 finalizing=92 在本轮 250ms 轮询采样中落在终态前最后可读值90；真实后端该步写92） 与阶段文案，完成即预览。整条工作流墙钟由 v14 的约8.7s降到此轮约2.9s（同机 mock，非上游云端提速承诺）。真实上游的等待仍由模型决定，本版优化的是本机检测、进度可见性与呈现延迟。

## 4. 预览完整、比例正常、下载原片

- **根因**：`.c-result video` 用了 `object-fit:cover`，又同时 `width:100%;max-height:168px`，9:16/方形等非横屏会被放大裁切/比例异常；图片虽 contain 也在扁框里缩成黑边。`.c-preview-block img/video` 有高度上限；输入素材预览用 cover；任务详情有内联 maxHeight 360。节点结果/预览无下载按钮。
- **修复**：结果媒体统一放进 `.c-result-media`（flex 居中、overflow hidden 的圆角框），子 `img/video` 为 `width:auto;height:auto;max-width:100%;max-height:min(340px,52vh);object-fit:contain`，让浏览器按原始宽高比等比适配；视频不再 cover。批量/源素材/参考/omni/@缩略图改 contain 完整显示。`PreviewBody` 用 `.c-preview-media`，图片/视频最高 `min(520px,60vh)`/`min(460px,56vh)`，可完整放大竖屏且不出框。任务详情 `.result-media` 去掉内联 360，统一 `min(430px,62vh)` + 宽高 auto + contain。
- **直接下载原始结果**：新增 `DownloadOriginal` 按钮复用现有 Electron `desktop.saveMedia(apiPath, filename)` → preload → main `media:save`，由主进程从本机后端 `/v1/media/...` 取原始 bytes，经原生另存框写盘；不是截图、不是缩略图、不重编码。URL 先相对运行时 base 解析取 pathname（兼容 public_base 绝对 URL），只允许 `/v1/media/`；演示模式提示不可用。
- **按钮落点**：图像结果卡「下载原图」`image-download`；视频结果卡「下载原视频」`video-download`；输出预览图片/视频分别 `preview-download-image`/`preview-download-video`；任务中心行/详情下载；媒体库原有另存保留。批量图当前选中主图下载该张原图。

## 5. 验证记录

- **后端离线回归**：`tests/test_image_multi_reference.py` exit 0（单图旧保真措辞不变；3图生成提示含附件对照与【多图参考要求】、不得只用第一张；2图@模式；视频omni多图仍正常；阶段码表12/18/25/40/55/66/78/88/92/100、完成/失败文案）。既有 `test_muse_v2_models.py`、`test_reference_media.py`、`test_image_edit_size.py`、`test_image_reference_fidelity.py`、`test_async_images.py`、`test_video_omni_references.py`、`test_reference_limits.py` 全 exit 0；`py_compile app.py engine.py store.py` exit 0。
- **类型/构建**：`npm run typecheck` exit 0；`npm run build` 成功，最终 dist `index-D5_Ua3QD.js` 1,007.06 kB、`index-DLCcrw7k.css` 119.15 kB、index.html 766 B。
- **真实 Electron E2E v15**：[`evidence/canvas-e2e-v15.txt`](evidence/canvas-e2e-v15.txt) **exit 0、34 PASS、24 张画布截图、renderer errors none、CANVAS E2E PASS**。新增 §10f 实测：
  - 空白画布只有图片素材、图像生成、视频生成、输出预览；图像生成节点内 `image-ref-tray`/`ref-file-input`/`image-ref-grid` 均不存在。向图片素材的 `multiple` 文件输入一次选 `playground-ref.png + canvas-result.png + canvas-edit-result.png`，节点内3个tile按序显示且 data URL 逐字节等于三张fixture，`data-count=3`、文案「已载入3张素材」、汇总「playground-ref.png 等3张」、提示3张会一起送下游。一条橙线接图像节点后，生成节点只显示紧凑「3 张参考图」note，不重复预览。
  - 图像节点本地提示词用 @ 选择器插入3个可读文件名；生成模式请求 `/v1/images/tasks` 的 `prompt` 精确为 `融合 @Image1 的主角与 @Image2 的场景制作 @Image3 的产品海报`，`images[3]` 顺序/字节与素材节点相同，n=1/16:9/3k。
  - 切图像编辑、n=4、提交另一段可读 @ 提示；请求 `/v1/images/edits` 同样带3图、规范 @Image1..3。观察到进度条 `[0,25,40,62,92]`，在父任务仍处理中时已出现先完成的 `mock-edit-batch` 成片，完成后4张缩略图、running进度条消失。
  - 点击图像结果卡「下载原图」：stub 仅原生另存路径，主进程 `media:save` 真正写盘；probe `exists:true, actual:451990, expected:451990`，与原始 fixture `canvas-edit-result.png` `Buffer.equals` 为真，Toast「原始媒体已保存」。结果图与输出预览图 `naturalWidth/Height` 与渲染宽高比差<0.04、`objectFit=contain`、预览图完整在预览容器内；预览图下载按钮可见。
  - 视频节点慢场景（仅E2E marker）观察到进度 `[2,15,18,40,66,90]` 与真实阶段文案；完成即渲染视频并清进度条。结果视频 `objectFit=contain` 且宽高比与 `videoWidth/videoHeight` 一致；输出预览视频同样 contain/不越界；预览节点「下载原视频」实际写出 `muse-canvas-e2e-….original-video.mp4`，与原始 `reel-1.mp4` `Buffer.equals` 为真。
  - 整条工作流 mock 墙钟 v15 2602ms（v14 对应 8747ms；同机同mock，反映轮询/呈现改动，不代表上游模型速度承诺）。旧 v2.4–v2.6 的31条断言+新增3条=34全部通过；v2.6 `asset-replace` 仍真实经 file chooser 替换整组，新增 `asset-add-more` 为追加。
  - 实拍 [`canvas-26-multiref-live-preview-download-1440.png`](screenshots/canvas-26-multiref-live-preview-download-1440.png)：图片素材节点3宫格、三按钮；图像节点紧凑来源note；结果与最终预览视频/图片完整比例；下载按钮可见。
- **重新打包/真实 exe**：`npm run dist:dir` exit 0，[`evidence/package-v3.0-integrity.txt`](evidence/package-v3.0-integrity.txt) **INTEGRITY PASS**：exe 251,267,072 B mtime 2026-12-27 18:24:45；asar JS `index-D5_Ua3QD.js` 1,007,067 B sha256_16 `89f21768a437ac86`、CSS `index-DLCcrw7k.css` 119,151 B `06bb9744c28839c2`、index.html 766 B `1a54d8aa8006727d` 与 dist 逐字节一致；包内 app/engine/store 与源码一致并含多图参考要求、_task_stage/_task_view/observed_phases；bundle/CSS 含 asset-collage/asset-add-more、result-media/result-bar/download、run-progress、preview-media、container:workspace/inline-size/@container workspace。真实 exe [`packaged-smoke-v15.txt`](evidence/packaged-smoke-v15.txt) **exit 0、renderer errors none**：画布旧功能回归通过，图片素材替换/移除可命中，@ 菜单正常。新版本已启动：`Muse2API Studio.exe` PID 14492、后端 `pythonw.exe` PID 16488，`/healthz ok`、`/readyz ready accounts2`。
- **未验证**：本轮未再次调用真实付费生成；真实上游阶段触发时点/多图模型实际出片质量、真实长任务界面主观流畅度需真机样片与Profiler继续观测。

## 6. 未做/边界

- 未取得上游数值型进度/完成 ETA，也未改动上游 CDP 抓帧通道；进度是后端观测阶段里程碑，非上游百分比。长时生成仍在 `generating` 阶段停留，但阶段文案、轮询与本地秒表真实更新，不会假报快完成。
- 视频在终态文件落盘前无法显示最终视频帧；只缩短完成检测与呈现延迟。图片批量可逐张实时显示。无独立音频生成任务，音频仅作为参考输入或视频内的 AAC 音轨，随视频播放与原始下载。
- 本轮 E2E 与单元测试使用 mock/离线，不消耗真实生成额度；多图成像质量的模型服从度、真实上游长任务各阶段触发时点仍以真实任务为准。


## v3.0.1 修复：提示词旧 @ 引用不再阻塞生成（2026-12-27）

- **用户截图症状**：图片素材节点已有3张图并接到视频全能参考，但运行报「提示词引用的素材『Gemini_Generated_Image_…jpeg』『小浣熊.png』没有参与本次生成」，预览显示上游失败。
- **根因**：v2.6/v3 的 `PromptMention` 保存的是选择 @ 时的 `RefAsset.id`。用户在图片素材节点重新上传、替换整组或移除后重建，即使文件名没变，新资产的 id 已不同；旧版只按 id 查找，直接报错阻止整个请求。提示词的可读 `@文件名` 本身仍有效，却被当作失效引用。
- **修复**：`relinkPromptMentions(text, mentions, assets, attachedIds)` 在每次提交前对仍在文本中的引用做自愈：id 精确存在则保留；否则按规范化文件名/可读标签匹配当前画布已上传的同类资产，优先已附着的当前素材，自动把元数据重绑到新 id 并参与附件映射。全能参考/图像生成继续自动纳入被引用的当前上传图；不能匹配的旧引用由 `resolvePromptMentionsLenient` 去掉悬空 `@`、保留文件名为普通文字，**不再抛错拦生成**。修复结果回写节点元数据与可读文本，后续不再重复失配。
- **参考图不丢**：附件组装顺序不变——端口/图片素材整组、本地 omni 托盘先全部进入 `images[]`，重绑后的被引用上传图去重追加；最终按真实附件数组生成 `@Image1…`。即使旧引用彻底找不到，当前图片素材节点的全部图片依然一起提交。
- **回归**：E2E v16（[`evidence/canvas-e2e-v16.txt`](evidence/canvas-e2e-v16.txt)）**exit 0、34 PASS、24图、renderer errors none、CANVAS E2E PASS**。新增断言：图像生成3图成功后真实点击图片素材「替换」重选同名3张，存档中3个 asset id 全部换新而提示词仍是旧可读标签；随后图像编辑提交自动重绑成功，请求 `images[3]` 仍包含当前全部3张的原字节并完成4张变体与下载。旧 v2.6 mention / v3.0 批量实时进度等全部续过。

**v3.0.1 打包/运行**：`npm run typecheck`/`npm run build` exit 0；`npm run dist:dir` exit 0；[`evidence/package-v3.0.1-integrity.txt`](evidence/package-v3.0.1-integrity.txt) **INTEGRITY PASS**：exe 251,267,072 B mtime 2026-12-27 19:15:00；asar `index-BNhXBJnp.js` 1,008,112 B sha256_16 `4868e1b1aa256df8`、`index-DLCcrw7k.css` 119,151 B `06bb9744c28839c2`、index.html 766 B `f7400309bd0b45d0` 与 dist 一致。新版本已启动：`Muse2API Studio.exe` PID 22348、`pythonw.exe` PID 15820，`/healthz ok`、`/readyz ready accounts:2`。


## v3.0.2 修复：3 张参考图 + 提示词，视频生成只送到 1 张（2026-12-27）

- **真实症状**：用户图片素材节点有 3 张图（角色/小浣熊/拱桥），视频生成后模型文字回复“实际只收到这一张附件，小浣熊和桥梁图没有随消息传进来”。
- **自下而上核查协议（`/ai-reverse-skill`）**：
  1. 本机应用 → `/v1/videos`：v3.0.1 `runVideo` 各标签收集逻辑不一致。`全能参考`、`视频生视频` 才读取整组；`图生视频` 走 `resolveReference()` 只取素材节点第一张 `asset.dataUrl`，不读 `assets[]`；`文生视频` 忽略橙线。因此当用户停在默认/图生视频标签时，前端请求体本就只有 `images:[第一张]`，模型并非凭空幻觉，它确实只收到一张。`@Image1/@Video2` 提示词不能弥补未上传的另外两张。
  2. 后端 → Muse 网页：用真实账号做**只上传不发送**独立探针（临时 profile/端口19333）：打开 `muse.ai/thread/new`，初始附件计数0、一个真实 `<input type=file multiple>`；对 `playground-ref.png + canvas-result.png + canvas-edit-result.png` 调用引擎 `_attach_images`，返回成功，输入框出现3个「移除附件」按钮（均在 composer root 内），3个 blob 预览图自然宽度132/141/141px，`_ATTACHED_COUNT_JS=3`。说明现有后端逐张 `DOM.setFileInputFiles` 在同一个小尺寸样本上确实累积为3个附件，不是简单“只能传一张”。耗时约十几秒，无提示词发送、无生成/额度消耗，临时 profile 已删。引擎补充日志：每次上传确认后打印真实 `attached_count/len(paths)`。
- **修复**：`runVideo` 统一从橙线源收集：若上游是图片素材节点，读取其 `assets[]` 整组原字节/id。图生视频标签下：1张仍按首帧普通图生视频；≥2张自动使用 `video_mode:"reference"` 并提交全部图片，不丢第一张以外内容，结果标全能参考；由 @ 引用额外上传图同样自动升级。视频生视频 edit/extend 在参考视频之后附整组图片；全能参考端口图数量按整组 N 计数（托盘显示 @Image1…@ImageN，本地图从 @Image{N+1} 续编）。`文生视频` 继续严格纯文字，不受仍连着的橙线影响，避免旧工作流被暗改。前端其他标签若只希望纯文本请切文生视频或断开橙线。
- **提示词与路由一致**：只有实际进入 `images[]` 的图片才映射 @Image1..N；显式 `@Video1` 等保持后端排序。多图统一经一次 `/v1/videos` 发出，等待实际附件挂载计数达标后才发送提示词。
- **回归**：E2E v17 新增 §10g：图片素材一次上传3张、仅一条橙线接视频；点「图生视频」显示“已接入3张参考图…全部一起送入”，运行后 `captured.videos` 唯一请求 `video_mode:"reference"` 且 `images[3]` 与三张原图逐字节、顺序一致，结果 caption 标全能参考；切「全能参考」托盘显示 `已选3/10·图片3` 和 `@Image1…@Image3`。全套 exit 0 / **35 PASS** / 24 图 / renderer errors none（[`evidence/canvas-e2e-v17.txt`](evidence/canvas-e2e-v17.txt)）；真实只上传探针原始记录见 [`evidence/asset-composer-probe-v3.0.2.txt`](evidence/asset-composer-probe-v3.0.2.txt)；打包见证据。

**v3.0.2 打包/运行**：typecheck/build exit 0；`npm run dist:dir` exit 0；[`evidence/package-v3.0.2-integrity.txt`](evidence/package-v3.0.2-integrity.txt) **INTEGRITY PASS**：exe 251,267,072 B mtime 2026-12-27 19:35:56；asar `index-DxYXjBKN.js` 1,009,865 B sha256_16 `f39f94d97eefa188`、CSS `index-DLCcrw7k.css` 119,151 B `06bb9744c28839c2`、index.html 766 B `a4fedcb7b9add52b` 与 dist 一致；engine/app py_compile exit0，相关离线测试通过。


## v3.0.3 上传探针：看请求收到几张、Muse 输入框真正挂载几张（2026-12-28）

- **目的**：不再用模型文字或仅请求体长度猜测。探针贯穿「桌面 → `/v1/videos` → 引擎逐张 `DOM.setFileInputFiles` → Muse composer 实测」。
- **后端数据**：每个视频任务新增 `attachment_probe`（`schema:"muse.attach-probe.v1"`），随任务查询/管理任务列表返回并实时更新，节点进度与任务中心详情都能看到。仅记录计数、MIME、字节数、SHA-256 前16位、事件与时间，不存 base64/提示词密钥。
  - 请求侧（`_request_attach_probe`）：`received` 为后端实际解码的参考素材总数；`inputs[]` 按提交顺序记录 `{index,kind,mime,bytes,sha256_16}`；`requested_video_mode`/`effective_video_mode`；初始 `status:"queued", mounted:0`。
  - 引擎侧（`MuseEngine._attach_images(on_probe=...)`）：`expected` 为后端最终要上传的个数（图片可能经 inline 预算压缩，`files[]` 记录实际要上传的 MIME/字节/哈希）；每上传一张确认后追加 `events[{after_file, confirmed_mounted, needed, elapsed_s}]`，`mounted` 直接来自真实页面 `_ATTACHED_COUNT_JS`（输入框内“移除附件”数量）；`complete:true` 只在 `attached_count >= expected` 后发出；提示词确认发送后 `status:"sent", sent:true`；被上游拒收/超时/异常分别标记 `rejected/timeout/failed` 并附 `error`，不会把只挂载1张写成成功3张。
  - 线程传递：`_queue_image`/video worker → `_run_generation` → `_run_generation_locked`（以及并行分支）→ `engine.generate(on_probe=...)` → `_attach_images`/`_generate_attached`；探针异常被吞掉不影响生成。
- **前端显示**：视频节点结果/进度下方新增「上传探针」面板（`data-testid="video-upload-probe"`，`data-received/expected/mounted/complete/sent`）；任务中心点开某条任务详情同样显示（`task-upload-probe`）。面板标题给出判定：例如 `✅ 上游输入框确认挂载 3/3 个，提示词已发送`；若有压缩，会同时列「请求体实收」原图与「实际上传」的哈希/大小，便于辨别。未结束时显示 `已挂载 1/3，仍在逐个上传…`；失败显示红色原因。探针保存在任务状态并随最终成功结果保留（页面刷新后任务详情仍可查；画布运行结果 `run.attachProbe` 也可回显）。
- **如何自行验证**：运行一次多图视频，观察节点底部上传探针。`请求到达后端 3 / 期望引擎挂载 3 / 上游已确认 3`，三行“上传后实测 1/1、2/2、3/3”，最终 `status=sent` 才表示 Muse 输入框当时确实同时挂着三张且提示词已发送；若模型仍声称只收到一张，但探针是3/3已发送，就是上游模型理解/回复问题而非本机漏传，应把任务 ID 与探针记录交给上游排查；若探针 mounted<received / rejected，就是上传链路真实丢图，可直接定位到第几张。后端同时保留日志 `参考素材已逐个挂载到 Muse 输入框：N/N 个`。
- **离线自动化**：[`tests/test_attachment_probe.py`](../tests/test_attachment_probe.py) exit 0：请求探针3张哈希/字节正确且无原文；模拟输入框逐张挂载回调显示1→2→3，final complete3/3；第二张被拒时 `status=rejected, complete=false, mounted=1, error` 不误报。既有 concurrency/滚动冷却/参考素材/omni/security 回归 exit 0。E2E v18 的全新视频3图场景等待 mock 输出完整探针并断言面板为 received3/expected3/mounted3/complete/sent，三行逐张实测1/1、2/2、3/3；截图 `canvas-27-video-upload-probe-1440.png`（真实打包结果见下）。
- **真实探针参考**：此前真实账号只上传不发送记录 [`asset-composer-probe-v3.0.2.txt`](evidence/asset-composer-probe-v3.0.2.txt) 显示 Muse 新会话计数0→3、3个移除按钮/3个独立预览；新结构化探针只在后台按实际挂载计数记录，不改变上传逻辑、不消耗额外额度。

**v3.0.3 打包/真实 exe**：`npm run typecheck`/`npm run build` exit0；`npm run dist:dir` exit0；[`evidence/package-v3.0.3-integrity.txt`](evidence/package-v3.0.3-integrity.txt) **INTEGRITY PASS**：exe mtime 2026-12-28 13:10:27；asar `index-Dq9m_nrV.js` 1,013,909 B `ab9a5808b2152f53`、`index-CkkckbEq.css` 121,685 B `57334f8e132cdb04`、index.html 766 B `1367ce514394628d` 与 dist一致；包内含 `attachment_probe`、`上传探针`、`video-upload-probe`、`.c-upload-probe`、后端 `_request_attach_probe`/`muse.attach-probe.v1`/`on_probe`。[`packaged-smoke-v16.txt`](evidence/packaged-smoke-v16.txt) exit0、renderer errors none，旧功能冒烟续过。E2E v18（[`evidence/canvas-e2e-v18.txt`](evidence/canvas-e2e-v18.txt)）exit0、35 PASS、25 张截图（新增 canvas-27 探针实拍）、renderer errors none。


## v3.0.4 定位：3/3 张确实送进 Muse，人物不像参考图是「文字 brief 与附件外观冲突」

> 对应真实任务 `task_d420baed0c1e456e9416`（2026-12-28 13:16:44 提交，13:24:20 完成，30 秒成片 `45bc977051f941cd946c998042f9b9c0.mp4`）。

### 证据链（不是猜测）

1. **发送链路正常**：任务 `attachment_probe` 记录 `received=3`、`expected=3`、`mounted=3`、`complete=true`、`sent=true`、`status="sent"`；逐张事件 `1/1 → 2/2 → 3/3`。请求侧哈希前 16 位依次 `675a1a0d6a5432c9`（`灭霸.png`，3,598,702 B PNG）、`8226f729fcd4579e`（`小浣熊.png`，1,399,819 B PNG）、`f42736e7f0d794f2`（`Gemini_Generated_Image_a97a2d6947fa7283.jpeg`，697,339 B JPEG）。
2. **用户实际选的图就是这三张**：从 Electron 本地存储日志还原的当时画布自动保存 `muse2api_canvas_v1` 中，图片素材节点 `assets[]` 的名字、字节数、SHA-256 前 16 位与探针 `inputs[]` 三项一一对应。三张原图分别是：灭霸角色卡（白袍多视角、纯白底）、粉色小浣熊/水獭角色卡（黑皮背心黑皮裤、纯白底）、夜晚梅江桥实景（白色拱桥、球形路灯、红黄防撞柱、蓝色路面标线）。它们是 12-27 用户用图像任务生成的「原创角色」参考图（`task_7fa20097367849069e61`→`8b111af6….png`、`task_eb9944f11aa9475fb1d2`→`fd19324c….jpg`）。
3. **文字 brief 写的却是另一套角色**：`data/tasks.json` 的 `prompt`/`api_prompt` 明确写「第一主角@Image1 阿川，**原创**成年男性角色，身高两米，**黑色短发略带银丝**，穿**象牙白色现代东方长风衣**…刺绣『梅州欢迎您』」「第二主角@Image2 阿栗，**原创拟人化水獭角色**，**栗棕色**毛发、**深蓝色牛仔背心**…」「@Image3 作为唯一环境参考图，保持梅江桥…」。文字里的外貌、物种、服装与 @Image1/@Image2 附件画面完全不同。
4. **成片正好印证**：用随包 ffmpeg 抽帧（`E:\TMP\vid45_frames\sheet.jpg`、`E:\TMP\vid2e_frames\sheet.jpg`，两次真实 30 秒任务同样结果）可见成片里是**黑短发中年男性**穿象牙白刺绣长风衣、**棕色水獭**穿深蓝牛仔背心；背景严格还原了 @Image3 实拍梅江桥的白拱、球形路灯、红黄柱与蓝色路面标线。即模型对「与文字一致的 @Image3」照搬，对「与文字冲突的 @Image1/@Image2」按文字另画了新人。
5. **包装层丢失了可读文件名**：画布把 `@灭霸.png/@小浣熊.png/@Gemini_….jpeg` 在提交前转成匿名的 `@Image1/@Image2/@Image3`，后端附件对照只写「第 1 个附件（图片）」；提示词包装只写「各附件的用途以用户提示中的 @ 指定和下面的描述为准」，没有规定文字外观与参考图冲突时谁优先。模型于是把「原创角色+详细外貌文字」当成外观依据，把参考图只当成泛泛素材。

**结论**：不是漏传、不是只上传一张、不是顺序错位；上传链路 3/3 已证实。根因是 **用户提示词与参考图互相矛盾，且应用没有「参考图外观优先」的硬规则、还丢了附件原名**。用户要的是参考图角色，就必须让参考图压过文字。

### v3.0.4 修复

- **参考图外观最高优先级（后端）**：所有带图片附件的视频请求（含全能参考、自动升级的图生视频、视频编辑/续拍附加参考图）在用户 brief 之前追加 `【参考图外观最高优先级】`：@ImageN 被指定为人物/角色/主体/服装/场景时，画面是外观与身份唯一依据，直接沿用附件实际画出的脸型五官、年龄感、肤色/毛发色、发型、物种、体型、服装款式配色、配饰、刺绣文字图案、场景结构；文字中不同的外貌/身份/服装/体型，以及「原创角色/重新设计/全新形象」等冲突描述一律忽略，角色名字只当称呼，文字仅安排动作、表演、表情、镜头、时长、光线、氛围；不得照文字另造新人或替换角色；只有用户明确点名要改 @ImageN 某一处特征时才改该处，其余与参考图一致。纯视频/纯文字请求不加此条。
- **附件原名不再丢**：`VideoRequest.reference_labels` 可选数组（外部 OpenAI 兼容客户端可省略），桌面画布在 `runVideo` 按实际上传顺序（图片组 `imageIds` 在前、视频组 `videoIds` 在后）从已上传资产注册表取原始文件名随请求提交；后端 `_clean_reference_labels` 去控制符/去前导 `@`/截 80 字，`_reference_legend` 输出 `[图1] / @Image1（用户原文引用名：灭霸.png） 是第 1 个附件（图片）`；编辑/续拍时 `video_reference_labels` 跟随 `video_reference_order` 同步重排（视频排第 1，图片别名随实际附件位置移动）。无标签调用方图例与 v3.0.3 完全一致。
- **探针显示真实附件名**：`_request_attach_probe` 的 `inputs[]` 每项新增 `name`，视频节点与任务中心「上传探针 · 请求体实收」逐条显示 `入站 #1 灭霸.png`，下次一眼就能看出实际送的是哪张图；不存 base64/密钥。
- **画布提示同步**：全能参考说明与多图接入 note 新增「外观规则：角色长相等外观以参考图附件为准；文字里若写了不同外貌或「原创角色」，不会覆盖参考图，想换新造型请先在图片素材节点换图。」`data-testid="video-ref-priority"`；探针附件名 `.c-probe-name` 自适应省略不溢出。
- **边界**：这是提示词/协议层的硬规则强化与可观测性修复，不改变也不伪造上游 Muse 视频模型的生成结果；上游对「参考图优先」的服从度需用下一次真实任务抽帧核验。若想要「黑短发阿川 + 棕色水獭阿栗」，需在图片素材节点上传对应新角色图替换 `灭霸.png/小浣熊.png`；若想保留 `灭霸.png/小浣熊.png` 长相，请删除 brief 里「原创/黑色短发/棕色水獭」等冲突外观描写后重跑。

### v3.0.4 验证与交付

- **离线回归**：新增 [`tests/test_video_reference_authority.py`](../../tests/test_video_reference_authority.py) exit 0：全能参考 3 图带 `reference_labels` 时 legend 按附件顺序含三个原名、外观优先条款位于用户 brief 之前、任务/探针 `inputs[].name` 正确且无 base64；edit 视频+2 图时视频排第 1 且别名重排对齐；无 labels 调用方 legend 与旧版逐字一致；标签清洗（换行/制表/前导@/超长/非字符串/非列表）不抛错；纯视频请求不加图片外观条款。既有 `test_video_omni_references.py`、`test_attachment_probe.py`、`test_video_mixed_references.py`、`test_reference_limits.py`、`test_reference_media.py`、`test_image_multi_reference.py` 全部 exit 0；`py_compile app.py engine.py store.py` exit 0。
- **前端**：`npm run typecheck` exit 0；`npm run build` exit 0（`dist/assets/index-BSxW3jqP.js` 1,014,593 B、`index-ZOj38C4B.css` 121,968 B）。真实 Electron E2E v19 [`evidence/canvas-e2e-v19.txt`](evidence/canvas-e2e-v19.txt) exit 0、`renderer errors: none`、`CANVAS E2E PASS`（35 PASS 全续过；旧 v18 同项全通过）。截图更新见 `docs/design/screenshots/canvas-27-video-upload-probe-1440.png` 等。
- **打包**：[`evidence/package-v3.0.4-integrity.txt`](evidence/package-v3.0.4-integrity.txt) **INTEGRITY PASS**：exe 251,267,072 B mtime 2026-12-28 14:13:11；asar 内 `index-BSxW3jqP.js` sha256_16 `105cee614d5213d7`、`index-ZOj38C4B.css` `7a4bc3793db1b6e0` 与 dist 逐字节一致；包内 `resources/backend/app.py` 与源码一致（含 `_clean_reference_labels`、`_VIDEO_IMAGE_AUTHORITY`、`video_reference_labels`、`用户原文引用名`）。
- **打包版真实 exe 冒烟**：[`evidence/packaged-smoke-v17.txt`](evidence/packaged-smoke-v17.txt) exit 0、`packaged renderer errors: none`：打包版自托管后端 `/healthz` ok、六账号/媒体/画布/全能参考/@选择器/安全 IPC 全部续过，退出后后端回收成功。
- **真实付费验证**：本轮未自动提交新的真实生成任务；下次用更新后的应用重跑同一工作流，先看探针「入站 #1 灭霸.png / #2 小浣熊.png / #3 Gemini_….jpeg」，成片人物应沿用灭霸/粉红小浣熊角色卡外观；若上游仍不服从，请保留任务 ID，以便继续升级约束（例如将参考图作为首帧/图生视频或更换模式）。


## v3.1.0 修复：上传 3 张只发出去 2 张 — 发送门禁从「按钮数」升级为「预览就绪 + 发送后消息实带校验」

> 对应反馈：2026-12-28 14:23 真实任务 `task_a51e2e50c22f46b4930b`（14:28 失败）。模型只返回文字称安全检查拦截，用户反馈「上传了 3 个图片实际上只收到 2 个图片」。

### 根因（真实 Muse 输入框逐帧探针）

1. **旧门禁只数「移除附件」按钮**：`_ATTACHED_COUNT_JS` 查 composer 里 `aria-label` 含「移除附件/Remove attachment」的按钮个数。`_attach_images` 每交一个文件后只看这个数字是否达到期望，最后固定 `sleep(0.5)` 就返回去点发送。
2. **按钮先出现，预览后落地**：用用户本次的真实三张原图（`8b111af6….png` 3,598,702 B、`fd19324c….jpg` 1,399,819 B、`f42736e7f0d794f2` 即 `bridge_ref.jpg` 697,339 B）在真实 `muse.ai/thread/new` 输入框用更新后的引擎 JS 探针实测（只上传、不发送，不耗生成额度；完整回显见 [`evidence/attach-readiness-probe-v3.1.0.txt`](evidence/attach-readiness-probe-v3.1.0.txt)）：
   - 第 1 张：`15ms mounted=1 ready_images=0` → `152ms mounted=1 ready_images=0` → `288ms mounted=1 ready_images=1`；
   - 第 2 张：`81ms mounted=2 ready_images=1` → `212ms mounted=2 ready_images=1` → `333ms mounted=2 ready_images=2`；
   - 第 3 张：`6ms mounted=3 ready_images=2` → `150ms mounted=3 ready_images=3`；
   - 最终 `{"mounted":3,"ready_images":3,"ready_videos":0,"tiles":3}`。
   即第 3 个「移除附件」按钮已经出现时，真正完成解码加载的预览仍只有 2 个；第 3 个约 0.13–0.33 秒后才就绪。旧探针在这个瞬间就会记 `mounted=3` 并报「已挂载 3/3」。真实任务 `task_a51e2e50c22f46b4930b` 的事件 `0.093s→1/1、0.672s→2/2、1.875s→3/3` 正是按钮数；最后仅固定等 0.5s 就发送，慢一点或浏览器卡顿时会把「按钮已点 3 个、实际只带 2 个媒体」的消息发出去。
3. **旧探针在点发送瞬间就写 `sent=true`**，没有核对发送后用户消息气泡里到底有几个附件。因此即使少图，也会显示绿色「上游输入框确认挂载 3/3，提示词已发送」并进入等待生成；从回看线程最终显示 3 个缩略图无法反推点击发送那一刻已经 3 个都就绪。
4. **与 v3.0.4 的外观规则无关**：文字已改为不冲突的「@Image1 原创成年男性角色…@Image2 原创角色…」，但上游模型仍在提交阶段只拿到不足的媒体（或安全拦截）；本次修的是本机发送链路的就绪竞态与可核验性，不把上游安全检查说成已解决。

### v3.1.0 修复

- **逐附件双条件就绪**（[`engine.py`](../../engine.py)）：新增 `_ATTACHMENT_STATE_JS`，逐个附件 tile（`origin-center` 包裹层）同时统计 `mounted`（移除附件按钮数）、`ready_images`（`img.complete && naturalWidth>0` 的图片预览数）、`ready_videos`（`readyState>=1 || videoWidth>0`）。每交第 k 个文件必须同时满足 `mounted>=k` 且 `ready_images>=已提交图片数`、`ready_videos>=已提交视频数` 才进入下一个；全部完成后再留 0.6s 提交窗口并复查不回退。只加载完 2/3 预览时继续等，不会再把「3 个按钮、2 个实体」当成可发送。兼容旧单测纯数字桩（无 `origin-center` tile 的裸按钮视作已就绪），真实 Muse DOM 走严格模式。CDP 断开等异常不再被吞，临时目录照常清理。
- **探针新增第二组真相**：`attachment_probe.previews_ready` 为已解码预览总数；每个 `events[i]` 新增 `confirmed_previews`；`events` 仍保留 `confirmed_mounted`。上传异常信息改为「挂载 N/M，预览就绪 R/V」。视频节点/任务中心面板新增「预览已就绪 N」徽标，逐张行显示「上传后实测 N/N · 预览 K」。
- **发送后核对已持久化用户气泡**（比 composer 更权威）：新增 `_SENT_USER_ATTACHMENTS_JS` 找到最新 `.chat-user-bubble` 所在的 `.group/msg` 消息组，统计气泡外实际渲染的 `img`/`video` 媒体附件数；`_wait_sent_user_attachments` 点击发送后最多等 12s，直到消息实带媒体数 ≥ 已上传视觉素材总数、图片数 ≥ 期望图片数。成功写 `status:"sent", sent:true, sent_verified:true, message_attachments:N, message_images:N, message_videos:N`；若仍少图，立即把探针标为 `status:"incomplete", sent_verified:false, complete:false, message_attachments` 并抛出 `MuseSentAttachmentMismatch`（不换号重试、不让缺图消息进入长时间等待、绝不记成 3/3 已发送）。前端把 `incomplete` 按红色异常显示，并新增「发送后消息实带 N」徽标。
- **适用范围**：图片、视频、混合参考素材都经过上传门禁；线上图片任务发送后也执行气泡校验；纯文字/无视觉附件的旧内部测试调用保持原 `sent` 行为。

### v3.1.0 验证与交付

- **新增离线回归** [`tests/test_attachment_readiness.py`](../../tests/test_attachment_readiness.py) exit 0：模拟 mounted 先增而 preview 落后两轮，必须等到预览 `1→2→3` 全部就绪才返回，事件 `confirmed_previews=[1,2,3]`、`previews_ready=3`；预览永远卡在 1/3 时不返回、不发送、清理临时目录并报「预览就绪 1/3」；发送后气泡只有 2/3 时抛 `MuseSentAttachmentMismatch`、探针 `incomplete/sent_verified=false/message_attachments=2`，不进入媒体等待；气泡实带 3/3 时 `sent_verified=true/message_attachments=3` 并正常进入等待；无 upload 期望的旧调用保持原样。
- **既有引擎回归**：`test_attachment_probe.py`、`test_reference_media.py`、`test_reference_media_hardening.py`（真实 Chromium 上传、CDP 异常清理、断连重试）、`test_media_selection.py`（真实 Chromium 多图上传）、`test_full_image_viewer.py`、`test_image_inline_budget.py`、`test_video_reference_authority.py`、`test_video_omni_references.py`、`test_video_mixed_references.py`、`test_reference_limits.py`、`test_image_multi_reference.py` 全部 exit 0；`py_compile engine.py app.py` exit 0。
- **真实 Muse 探针**：见上文与 [`evidence/attach-readiness-probe-v3.1.0.txt`](evidence/attach-readiness-probe-v3.1.0.txt)，新 `_ATTACHMENT_STATE_JS` 在真实 `muse.ai/thread/new` 三张原图上输出 `mounted=3, ready_images=2` → `mounted=3, ready_images=3`，证明新等待条件确实能挡住「按钮3/预览2」的半就绪窗口。
- **前端/打包**：`npm run typecheck` exit 0；`npm run build` exit 0（`index-XXKdNqoX.js` 1,014,971 B、`index-ZOj38C4B.css` 121,968 B）。Electron E2E v20 [`evidence/canvas-e2e-v20.txt`](evidence/canvas-e2e-v20.txt) exit 0、`renderer errors: none`、`CANVAS E2E PASS`。重新打包 `dist:dir` exit 0，[`evidence/package-v3.1.0-integrity.txt`](evidence/package-v3.1.0-integrity.txt) **INTEGRITY PASS**：asar JS sha256_16 `17e7d70800d64794`、CSS `7a4bc3793db1b6e0` 与 dist 一致，包内 `resources/backend/engine.py` 与源码一致并含 `MuseSentAttachmentMismatch`/`_ATTACHMENT_STATE_JS`/`_SENT_USER_ATTACHMENTS_JS`/`sent_verified`/`previews_ready` 等标记；[`evidence/packaged-smoke-v18.txt`](evidence/packaged-smoke-v18.txt) exit 0、`packaged renderer errors: none`、后端退出回收成功。
- **真实付费验证**：本轮没有自动重跑真实视频生成；请用已重启的新版本重跑同一工作流。上传探针应显示 `mounted=3 / 预览已就绪=3 / 发送后消息实带=3 / sent_verified=true`；若仍出现 `incomplete`，探针会直接告诉你是挂载少、预览少还是发送后气泡少，可把任务 ID 与探针截图/数据发我继续定位。
