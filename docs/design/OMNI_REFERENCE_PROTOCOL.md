# 视频生成「全能参考」协议与实现（v2.5.0）

> 版本：v2.5.0 · 2026-12-25 · 适用范围：Muse2API 原生后端 `POST /v1/videos`、Muse2API Studio Flow Canvas「视频生成」节点。  
> 结论：**支持。** 原生接口现在有明确的 `video_mode:"reference"`（别名 `omni` / `universal` / `全能参考` / `参考生成`）；桌面端视频生成节点新增第四个标签「全能参考」，一次可以上传多张参考图 + 多段参考视频，也可以从橙色图片端口、紫色视频端口接入素材，按 `@ImageN` / `@VideoN` 指定用途，生成一支全新的视频，不强制改写或续拍原片。

> **v2.6.0 交互增补（2026-12-25）**：画布现在支持在文本提示（直连视频）或视频节点本地提示词输入 `@`，列出已上传图片/视频并插入可读 `@文件名`；提交时才按真实附件转为 `@Image1/@Video1…`。全能参考会把这些被 @ 且尚未接线/入托盘的已上传素材自动追加进 `images[]/videos[]`，再按实际位置编号。协议/后端不变，详见 [`PROMPT_MENTIONS.md`](PROMPT_MENTIONS.md)。

## 1. 什么叫「全能参考」

| 维度 | 全能参考 `reference`（v2.5.0 新增） | 视频生视频 `edit` / `extend`（v2.4.x） | 图生视频 `image` |
|---|---|---|---|
| 输入角色 | 多张图、多段视频（后端还接受音频、文档）都是创作素材，分工由提示词决定 | 参考视频必须是底片：`edit` 直接修改它，`extend` 从结尾接着拍；图片只是附加参考 | 一张图固定作起始首帧 |
| 数量（桌面节点） | 端口各最多 1 张图 / 1 段视频 + 节点内本地多选多张图、多段视频；合计最多 10 个 | 参考视频 1 段 + 可选参考图 1 张 | 1 张首帧 |
| 成片时长 | 用户选择 4–30 秒，是期望的成片长度 | `edit` 所选即最终长度；`extend` 所选为新增长度（原片+续拍） | 用户选择 |
| 画幅 | 用户选择 16:9 / 9:16 / 1:1 / 3:4 / 4:3 / 21:9 | 跟随原片，不发送画幅 | 可选，含自动跟随 |
| 附件顺序 | 保持调用方顺序：`images` 在前、`videos` 在后（各类内部按上传顺序） | 参考视频强制排第 1 个附件当底片，图片排后 | 单图即首帧 |
| 上游提示 | 明确说明是全新创作，附件不是必须编辑/续拍的底片，@ 指向的每个素材都要实际使用 | 明确 `Edit @Video1, do not continue it` 或 `Continue seamlessly from the end of @Video1`；混合时附【混合参考要求】 | 首帧参考说明 |

典型用法：

- `@Image1` 的罐装商品作为主角，放进 `@Image2` 的暖橙桌面场景，按 `@Video1` 的缓慢推近镜头做一支新广告片。
- `@Image1`、`@Image2` 两个角色同框，动作节奏参考 `@Video1`，镜头运动参考 `@Video2`，生成一段新的双人短片。
- 只上传多张风格参考图做主题短片，或只上传多段视频提取动作、运镜、节奏，都可以；至少需要一份参考素材。

## 2. 协议分析：上游／后端已有什么，缺什么

1. **传输层已具备多素材能力**：`VideoRequest` 接受 `images`、`videos`、`audios`、`files`（以及旧字段 `image`/`image_url`/`reference_image`）。`_reference_list` / `_video_references` 校验后统一按 `images → videos → audios → files` 汇总为参考素材列表，合计 `MAX_REFERENCE_IMAGES = 10`；图片数组本身也可混放视频、音频、文档，由 MIME／文件头识别。这里的字段名 `images` 是历史命名，实际是通用参考数组。
2. **引擎能逐个送入上游**：`_prepare_reference_images` 归一化本地文件／URL／data URL／base64；`MuseEngine._attach_images` 按顺序写入临时目录、逐个设置到页面附件输入并确认挂载数量，再统一提交提示词；上传的素材哈希会被排除，不会把刚上传的参考图/视频当作生成结果取回。大图会按 Muse 的 inline 预算压缩（仅图片），视频等非图片附件原样上传。
3. **上游支持官方 @ 语法**：提示词里用 `@Image1`、`@Image2`… 指代图片，`@Video1`、`@Video2`… 指代视频，`@Audio1`… 指代音频，编号按类型、按上传顺序独立计数；后端 `_reference_legend` 会列出附件对照，例如 `[图2] / @Image2 是第 2 个附件（图片）`。这不是前端字符串替换，而是发给模型的自然语言协议。
4. **缺口一：缺少明确的“只做参考、全新生成”模式。** 旧 `video_mode` 只有 `edit` / `extend`；不填时上游倾向把第一段视频当底片续写或按图片当首帧。把多段视频+多图直接塞进去，模型可能擅自编辑/续拍某个视频，或只沿用第一张图。全能参考必须改变系统指令和附件排序，不只是改 UI。
5. **缺口二：桌面画布只暴露单图、单视频。** 后端可收 10 个参考，但 Flow Canvas 视频节点只有「文生 / 图生 / 视频生视频」，参考图与参考视频各只能 1 个，也没有缩略图托盘、@ 编号提示、多选上传、移除重排和多素材持久化。用户无法在桌面端组合多份素材进行自由创作。

v2.5.0 同时补齐以上两处：后端增加确定性模式与提示词；桌面增加完整入口、请求体组装和本地草稿恢复。

## 3. 原生 API 契约

`POST /v1/videos`，JSON。示例：

```json
{
  "model": "muse-video-2.0",
  "prompt": "全新商品短片：@Image1 的深色罐装商品摆在 @Image2 的暖橙桌面上，@Video1 的推近节奏与光影作参考",
  "images": [{"url": "https://example.com/product.jpg"}, {"url": "https://example.com/scene.jpg"}],
  "videos": [{"url": "https://example.com/camera.mp4"}],
  "video_mode": "reference",
  "duration": 8,
  "aspect_ratio": "16:9"
}
```

- `images`、`videos` 每项可为 URL、Data URL、Base64 或 `{"url"/"video_url": ...}`；`audios` / `files` 同理，数量、大小、格式限制同 README「参考素材」一节：合计≤10、单个≤40 MiB、总≤100 MiB、视频≤120 秒（mp4/mov 预校验）。
- `video_mode`：`reference`（也接受 `omni`、`universal`、`全能参考`、`参考生成`，大小写/首尾空格不敏感）；`edit`、`extend` 原语义不变；省略时旧行为不变。
- 至少上传一份参考素材，否则路由在创建任务、占账号前返回 **400**：`全能参考至少需要上传一个参考素材（参考图、参考视频、音频或文档）`。
- `duration` 4–30 秒（越界按既有规则收紧）；`aspect_ratio` 或 `size` 使用既有六档，也可传像素尺寸由后端映射到最近比例。画幅与时长由本模式直接使用，不探测原片时长、不覆盖成片尺寸。
- 附件顺序保持调用方传入顺序；桌面端会把端口接入的参考放在本地上传之前。后端不把视频重排到最前（与 edit/extend 不同）。
- 返回仍为异步任务：先拿 `id`，轮询 `GET /v1/videos/{task_id}`，完成后 `status:"completed"`、`result.url` 指向 `/v1/media/...`；任务回执 `api_prompt` 可用于审计实际提示词。

**后端给上游的系统指令（要点）** `video_mode_instruction("reference", kinds)`：

> 这是全能参考视频创作任务：本次上传的参考图、参考视频、音频或文档都是可按用户提示自由调用的创作素材，不是必须直接编辑或续拍的底片，也不要默认沿用任何参考视频的原片时长或擅自续拍；请按用户提示分别调用 @Image1 / @Video1 / @Audio1 等指定素材（例如主体、人物、服装、商品、场景、构图、风格、动作、运镜、节奏、音频等），本次上传的所有素材都要实际参与，不得忽略、丢弃或只当作文字描述；仅使用本次上传的附件，严禁使用历史素材；除非用户明确要求，不要把参考素材原样当成本次成片返回。

开头另有「基于我本次上传的参考素材（N 张图片、M 段视频…）进行全能参考视频创作」与附件编号对照。当只传图片时不会追加「第一帧参考图」或「以第一张作为主要起始画面」；当同时有图片与视频时不会追加 edit/extend 的【混合参考要求】；纯文生视频、普通多图、edit/extend 的原提示词不受影响。

## 4. 桌面画布数据流与编号规则

```
图片素材节点(图片输出) ──橙线──▶ 视频节点[image]  ──┐
视频素材节点(视频输出) ──紫线──▶ 视频节点[video]  ──┤
节点内「添加参考图（可多选）」 ──▶ omniRefs(本地图片) ─┼─▶ runVideo(omni)
节点内「添加参考视频（可多选）」──▶ omniRefs(本地视频) ─┘        │
                                                                 ▼
POST /v1/videos  { images:[端口图, 本地图...], videos:[端口视频, 本地视频...],
                    video_mode:"reference", duration, size, prompt, model }
                                                                 │
                        /v1/videos/{task} 轮询 → /v1/media/*.mp4 ◀┘ → 结果卡 / 下游视频节点 / 输出预览
```

- **端口接入了什么**：橙色 `image` 端口有边就解析该上游输出（图片素材 data URL，或上游图像生成结果经回环 IPC 读回）；紫色 `video` 端口有边就解析上游视频素材/视频生成成片。上游未产出或读取失败会明确阻止，不会静默少发。端口边仍保持「每个输入一条」，多份本地素材在节点内托盘上传。
- **编号**：按类型独立计数，端口素材优先占位。若橙色端口有图，它是 `@Image1`，本地上传的第一张图是 `@Image2`；未接端口时本地第一张就是 `@Image1`。视频同理：紫色端口接入为 `@Video1`，本地第一段是 `@Video2`。移除任一份本地素材，后面的同类型编号自动顺延；端口素材不在托盘删除，要解除请断开连线。
- **卡片与 @ 插入**：每张本地图/每段本地视频有独立卡片、缩略预览（视频静帧由浏览器 `<video preload="metadata">` 显示）、名称、大小、颜色区分的 `@ImageN` 橙色标签 / `@VideoN` 紫色标签和 × 移除按钮。点标签把 `@ImageN ` / `@VideoN ` 插入节点本地 `draftPrompt` 末尾；若提示词来自上游文本节点（只读绑定），标签禁用，应在上游文本节点里直接写 @ 名称。后端按附件顺序独立编号，界面编号与实际请求一致。
- **计数与上限**：托盘显示 `已选 总数/10 · 图片 N · 视频 M`，包含端口素材。达到 10 后添加按钮禁用；一次多选超限的剩余文件不加入并提示。本地素材读取时校验格式、单文件≤40 MiB（视频还校验非空），累计超 100 MiB 的候选文件不加入并提示；视频格式 MP4/MOV/WebM/3GP，规范化 MIME 写入 data URL。运行前再次校验：零素材、仍缺失的本机缓存、超 10 个、本地总大小超限均给中文错误且不发请求；后端独立再校验一次。
- **请求体**：`model` 为节点模型（默认 `muse-video-2.0`），`prompt` 是解析后的提示词，`duration` 为数字（4–30，默认 8），`size` 为所选画幅（如 `16:9`），`video_mode:"reference"`。有图则带 `images:[...]`，有视频则带 `videos:[...]`，只上传一类时另一字段省略。全能参考不发送 `edit`/`extend`，不禁用画幅/时长下拉，不探测参考片时长覆盖用户选择。
- **结果**：成片由 `/v1/videos` 轮询得到并保存媒体库；结果记录 `sourceMode:"omni"`，结果卡注明「全能参考 · 耗时 · 大小」。成片可以接输出预览或下游视频节点的参考视频输入继续创作。
- **持久化**：本地图片与视频的字节都存在应用自己的 IndexedDB `muse2api_canvas_video_drafts/clips`（带 MIME 前缀二次校验，读回只信合法 `data:image/...` 或 `data:video/...`）；运行时节点 `omniRefs` 为完整数组，`serializeNodes` 自动保存前替换成 `omniRefIds`（仅 id 列表），导出工作流则剥离两者。载入画布时按 id 回填；找不到的缓存会提示并阻止运行，用户可移除后重传。图片素材节点自身的上传资产仍按原方式保存，与全能参考托盘的本地素材相互独立。把全能参考节点复制/粘贴时 id 列表随副本保留，两份节点共享同一缓存引用；撤销/重做基于完整快照，与数组字段兼容。
- **模式切换不破坏已有输入**：切去文生/图生/视频生视频不会删除 `omniRefs`；切回全能参考时素材仍在。旧节点存档没有 `mode:"omni"`、`omniRefs` 时按原行为加载。

## 5. 代码落点

| 层 | 文件 | 改动 |
|---|---|---|
| 后端模式/提示 | [`app.py`](../../app.py) | `_VIDEO_OMNI_REFERENCE_MODES`、`is_video_omni_reference_mode`；`video_mode_instruction` 全能参考分支；`build_video_prompt` 全能参考开头与不套用旧默认/混合要求；`create_video` 零参考 400 |
| 节点模型/持久化 | [`desktop/src/canvas/model.ts`](../../desktop/src/canvas/model.ts) | `mode` 加 `omni`、`VideoResult.sourceMode` 加 `omni`；`omniRefs/omniRefIds`；`serializeNodes` 仅存 id、`nodesForExport` 剥离、`normalizeGraphData` 白名单清洗/限制 10 |
| 本地缓存 | [`desktop/src/canvas/assets.ts`](../../desktop/src/canvas/assets.ts) | 通用 `cacheReferenceAsset`、`readCachedReferenceAsset`（MIME 校验）、`removeCachedReferenceAsset`；原视频函数兼容委托 |
| 运行/接收/恢复 | [`desktop/src/pages/CanvasPage.tsx`](../../desktop/src/pages/CanvasPage.tsx) | `addOmniRefs` 多文件读取/限额/缓存；启动 hydration 与 prune 保留 id；`runVideo` 的 `fromOmni` 收集、校验、请求、状态/结果标签 |
| 界面 | [`desktop/src/canvas/CanvasNode.tsx`](../../desktop/src/canvas/CanvasNode.tsx)、[`desktop/src/styles/canvas.css`](../../desktop/src/styles/canvas.css) | 第四标签、`OmniReferenceTray`、绑定卡/本地卡、@ 标签插入、移除重排、计数、说明、空/忙/错误态；`.c-omni-*` 样式 |
| 测试 | [`tests/test_video_omni_references.py`](../../tests/test_video_omni_references.py)、[`desktop/scripts/smoke-canvas.mjs`](../../desktop/scripts/smoke-canvas.mjs)、[`desktop/scripts/smoke-packaged.mjs`](../../desktop/scripts/smoke-packaged.mjs) | 路由/提示回归；E2E §10d；打包冒烟全能参考标签/托盘 |
| 文档 | [`README.md`](../../README.md)、[`desktop/README.md`](../../desktop/README.md)、[`FLOW_CANVAS.md`](FLOW_CANVAS.md)、本文件 | API、画布说明、验收证据 |

## 6. 验证记录

### 6.1 离线路由与提示词回归（零真实额度）

`venv\Scripts\python.exe tests\test_video_omni_references.py` → **exit 0**：

- 别名 `reference`/`omni`/`universal`/`全能参考`/`参考生成`/带空格大小写均识别；普通 `edit/extend/text/None` 不误判。
- 真实 `/v1/videos` 路由 + 假 worker：2 图 + 2 视频 → `reference_images == [IMG1, IMG2, VID1, VID2]`；任务 `api_prompt` 含全能参考、`2 张图片、2 段视频`、四行附件对照（图1/2 为附件1/2，视频1/2 为附件3/4）、明确的使命说明、时长 12 秒、16:9；不含 edit/extend 的继续/不续拍指令，也不含旧【混合参考要求】。
- 别名 + 两图 + 音频：顺序 `[IMG1, IMG2, AUD]`，提示词为全能参考且不出现强制首帧/图生视频措辞。两段视频单独使用走全能参考，不出现 edit/extend 指令。
- 零参考 → HTTP 400 并带中文原因，任务数不增加。
- 既有 `test_muse_v2_models.py`、`test_reference_media.py`、`test_video_mixed_references.py` 均 exit 0；后二者确认普通多图/单视频/混合 edit/extend 旧提示词未改。

### 6.2 真实 Electron E2E（mock 后端，零真实额度）

`npm run smoke:canvas` v13 → [`canvas-e2e-v13.txt`](evidence/canvas-e2e-v13.txt)：**exit 0、28 PASS、21 张画布截图、renderer errors none、CANVAS E2E PASS**。新增 §10d 实测：

- 空白画布放置图片素材、视频素材、视频生成三节点；视频节点四标签「文生/图生/视频生视频/全能参考」，第四标签选中，运行按钮「全能参考生成」、空闲状态「就绪 · 全能参考」、托盘空态计数 0/10、说明文字含「多张参考图 + 多段参考视频」，默认 16:9，时长改 10 秒。
- 图片素材→橙色端口、视频素材→紫色端口后托盘显示绑定 `@Image1`/`@Video1`；本地一次选两张 PNG 得 `@Image2/@Image3`，一次选三段 MP4 得 `@Video2/@Video3/@Video4`，点 × 删除第三段后剩 `@Video2/@Video3`，计数最终 `已选 6/10 · 图片 3 · 视频 3`。
- 点 `@Image2`、`@Video2` 缩略图标签，提示词末尾自动追加对应文字；填完整提示词运行，唯一请求：`model:"muse-video-2.0"`、`prompt` 完全一致、`duration:10`、`size:"16:9"`、`video_mode:"reference"`；`images[3]` 字节级等于 [端口上传的编辑结果图、本地 playground-ref.png、本地 canvas-result.png]，`videos[3]` 字节级等于 [端口视频素材 reel-2.mp4、本地 reel-1.mp4、本地 reel-2.mp4]；成片渲染并标「全能参考」。
- 自动保存的视频节点 `mode:"omni"`、`omniRefIds.length==4`、没有 `omniRefs` 运行时数组、节点 JSON 无本地图片/视频 data URL。刷新后 IndexedDB 回填，模式、两路端口绑定、本地两图两视频（含图片自然宽度>0）、计数 6/10、成片全部恢复；已删除的第三段视频不复活。
- 运行末尾 captured requests 视频序列含 `{"images":3,"size":"16:9","duration":10}`；旧 v2.4.4 视频生视频 edit/extend 与参考图、v2.4.1 视频素材→节点内参考图等 26 条旧断言继续通过。

### 6.3 重新打包与真实 exe 冒烟

- `npm run typecheck` exit 0；`npm run build` 成功：`desktop/dist/assets/index-DcVoiyJa.js` 983,675 B、`index-BthEFG9g.css` 106,753 B、index.html 766 B。
- `npm run dist:dir` exit 0；[`package-v2.5.0-integrity.txt`](evidence/package-v2.5.0-integrity.txt) **INTEGRITY PASS**：exe 251,267,072 B；asar 的 JS/CSS/index.html 与构建产物逐字节一致；main/preload 与源码一致；包内 `app.py` 与源码一致且含 `_VIDEO_OMNI_REFERENCE_MODES`、`is_video_omni_reference_mode`、`全能参考视频创作任务`、`不是必须直接编辑或续拍的底片`、`所有素材都要实际参与`；bundle 含 `video-mode-reference`、`omni-reference-tray`、`omni-image-file-input`、`omni-video-file-input`、`omni-tag-image-`、`omni-ref-count`、`video-omni-note`、`全能参考生成` 等；CSS 含 `.c-omni-tray/.c-omni-grid/.c-omni-tag/.c-omni-add/.c-omni-note`；`.canvas-world{…will-change:auto…}`。
- [`packaged-smoke-v13.txt`](evidence/packaged-smoke-v13.txt) **exit 0、renderer errors none**：真实新 exe 的第四标签 `video-mode-reference` 选中；真实节点托盘可见，绑定上游图像显示 `@Image1` 等待态，计数 `已选 1/10 · 图片 1 · 视频 0`；两个添加按钮可见且两个隐藏文件输入都有 `multiple`；运行按钮「全能参考生成」、空闲状态「全能参考」；切回视频生视频后仍为结尾续拍并有可选参考图区域。截图 [`packaged-04-canvas-omni-1440.png`](screenshots/packaged-04-canvas-omni-1440.png)、[`packaged-02-canvas-1440.png`](screenshots/packaged-02-canvas-1440.png)。

### 6.4 真实付费上游复核（一次调用）

- **对象**：刚重新打包并启动的 v2.5.0 exe 所托管的本机后端 `127.0.0.1:18610`，使用本机已存认证 API Key，走公开 `POST /v1/videos`；只提交一次真实任务（消耗一次视频额度），没有绕过排队/账号池/冷却逻辑。
- **输入**：`model:"muse-video-2.0"`、`video_mode:"reference"`、`duration:8`、`aspect_ratio:"16:9"`。`images:[@Image1 深色罐装商品商品图（JPEG 1280×1706）, @Image2 暖橙双杯场景图（JPEG 512×512，取自参考视频 0.3s 帧）]`，`videos:[@Video1 橙底两只透明玻璃杯缓慢推近的参考视频（MP4 5.00s，720×720）]`。提示要求全新 8 秒商品广告：@Image1 商品作主角从开场清晰可见，@Image2 的暖橙背景、米色桌面和透明玻璃杯为场景陪衬，@Video1 的镜头推近节奏与暖色光影作参考，明确不是续拍或局部编辑。
- **回执**：HTTP 200 接单，任务 `task_6f13e78a966d4a0db9e5`；轮询约 102.8 秒后 `completed`、`progress:100`、`error:null`，`elapsed` 约 100.7 秒。结果 `result.url:/v1/media/8a78e50ece084fe981b8d917a785c476.mp4`，**5,611,084 B**，落盘于本机应用数据 `data/media/8a78e50ece084fe981b8d917a785c476.mp4`，SHA-256 `34c1f8c057d2b88302e6935c1eefc197ed7549c49c7a9817a34ca9887f5884b9`。
- **请求确已按新模式组装**：任务 `api_prompt` 长度 927，含「基于我本次上传的参考素材（2 张图片、1 段视频）进行全能参考视频创作」、附件对照 `[图1] / @Image1 是第 1 个附件（图片），[图2] / @Image2 是第 2 个附件（图片），[视频1] / @Video1 是第 3 个附件（视频）`、「不是必须直接编辑或续拍的底片」「本次上传的所有素材都要实际参与」、`生成一个16:9宽屏横屏视频`、`时长严格为 8 秒`，以及原始创作提示。没有 edit/extend 的继续/不续拍句，没有旧「视频为底片」的混合要求。
- **成片规格（独立 ffmpeg 探测）**：MP4，视频 H.264 High yuv420p **1280×720、24 fps**，音频 AAC LC 48000 Hz 双声道（约189 kb/s），总码率约5611 kb/s，**Duration 00:00:08.00**。输入视频只有5秒方形；成片是8秒16:9且带新音频，说明时长与画幅按全能参考请求生效，没有沿用参考片5秒，也不是把上传素材原样返回。
- **逐帧目视（抽帧 0.2 / 1.5 / 3.0 / 4.5 / 6.0 / 7.5 秒）**：六个时间点都能看到 `@Image1` 的深色玻璃罐装商品——黑色旋盖、深色罐身、白色标签与深色汉字版式，从第一帧起就是左侧前景主角；背景和桌面是 `@Image2`/`@Video1` 的暖橙渐变与米色桌面，右侧两只透明玻璃水杯全程存在；随着时间罐子与杯子在画面中的占比/位置渐变，镜头缓慢推近重新构图，符合商品广告提示。多张参考图不是只用了第一张：商品来自图1，橙底双杯场景来自图2/视频，输出把二者组合成新的画面。真实样片为这一组明确、互相兼容的素材与指令；不能外推到任意素材冲突、复杂人物相似度或极小文字逐字还原。
- **证据**：[`real-video-omni-reference-2026-12-25.json`](evidence/real-video-omni-reference-2026-12-25.json)（提示词、参考规格与 SHA-256、提交响应、最终回执、api_prompt 检查、输出探测与观察，无密钥）；抽帧联系表 [`real-video-omni-reference-artifacts/contact-sheet.png`](evidence/real-video-omni-reference-artifacts/contact-sheet.png)；同目录保存单帧、两张参考图、参考视频及原始成片哈希记录。用户可直接在运行中的应用「媒体库 → 视频」看到这次真实成片（它是本次测试消耗一次额度生成的真实任务）。

## 7. 已知边界

- 参考素材的实际采用程度由生成模型决定。系统指令要求按 @ 使用全部素材，但模型对复杂分工、多人换脸相似度、极小文字还原、精确镜头复刻不保证完全服从；「请求确实带上且上游实际用了参考图」需以真实样片逐帧确认，不能只看 HTTP 200。
- 上游网页对多附件有自身排序/默认主素材习惯；后端通过显式模式提示降低歧义，但真实输出时长、比例与分辨率最终以上游返回为准（节点说明已写明）。
- 桌面托盘支持图片与视频多份上传；音频、文档仍仅在原生 API 支持，画布暂无对应素材输入节点。一次请求总数、单文件、总字节与视频时长限额前后端各校验一次，端口绑定素材的具体字节数由后端在准备附件时计入总大小。
- 本地草稿缓存是浏览器 IndexedDB，不是永久素材库：应用数据目录被清除、隐私模式或无缓存写入权限时会提示本次可直接运行但刷新后需重新上传；导出工作流不携带本地素材字节。
- 未真实付费遍历所有画幅、时长到 30 秒的长视频、多段视频组合、音频/文档参与或失败重试；这些只做了离线路由/提示/模拟任务验证。真实复核范围见 §6.4，不把未观察的事实当已确认。
