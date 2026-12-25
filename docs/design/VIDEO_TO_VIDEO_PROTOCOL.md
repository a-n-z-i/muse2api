# 视频生视频（参考视频编辑/续拍）协议分析与桌面画布接入 · 2026-12-25（v2.4.3：编辑原片 + 结尾续拍双模式）

## 结论

**Muse 上游与本机后端支持编辑和续拍；桌面画布在 v2.4.3 完整保留「编辑原片」与「结尾续拍」两种方式，默认编辑。**

- **Muse 上游 / 本机后端 API**：真实账号实测接受参考视频并按提示词处理。`/v1/videos` 的 `videos[]` 与 `video_mode:"edit" | "extend"` 可用（原项目已有能力，本轮未改）。`edit` 经真实 API 与打包版画布验证；`extend` 经真实打包版画布验证（参考 5 秒 + 续拍 5 秒 → 10 秒成片）。
- **桌面「创作画布」当前行为（v2.4.3）**：视频节点有「文生视频 / 图生视频 / 视频生视频」三个标签；进入视频生视频后提供 **「编辑原片 · 不续拍」**（`video_action=edit`，提交 `video_mode:"edit"`）与 **「结尾续拍 · 往下接」**（`videoAction=extend`，提交 `video_mode:"extend"`）切换，默认编辑，选择随节点自动保存、刷新后恢复。参考视频可本地上传（MP4/MOV/WebM/3GP，≤40 MiB、≤120 秒）、从 v2.4.1 新增的「视频素材 VIDEO IN」源节点经紫色「视频输出」接入，或接上游视频节点的紫色视频输出。画幅跟随原片；时长下拉框默认探测成参考片秒数，可手动改 4–30 秒：**编辑原片时表示最终成片时长；结尾续拍时表示新增续拍时长，最终成片 = 原片 + 续拍**。节点说明、按钮、状态与结果卡随方式切换。本地参考片字节存 IndexedDB，localStorage 只记 `draftVideoId`，刷新画布后自动恢复。
- **更正记录**：v2.4.2 曾误移除「结尾续拍」入口；用户指出从未要求删除后，v2.4.3 已完整恢复双模式并重新推送。v2.4.2 存档缺 `videoAction` 时归一为默认 `edit`，仍可手动切到续拍。

## 证据一：真实上游视频编辑成功

探针时间 2026-12-25 12:21:56（+08:00），通过运行中的新打包版真实后端 `127.0.0.1:18610` 提交，账号池真实账号 `768301c24b85` 执行。

- 参考素材：用真实图生图成片（桃橙背景两只玻璃杯）经本机 ffmpeg 做成 5 秒缓慢推近的 H.264 MP4，512×512、24fps、57,856 B，SHA-256 前 16 位见证据 JSON。参考视频只有画面、无音轨。
- 请求：`POST /v1/videos`

```json
{
  "model": "muse-video-2.0",
  "prompt": "把参考视频整体调成黑白电影风格：去除画面中的全部彩色，只保留黑白灰影调，适当提高明暗层次；严格保持参考视频里两只透明玻璃杯的主体、桌面与背景构图、缓慢推近的镜头运动与节奏不变。这是编辑参考视频，不是续拍，不要新增、替换或延续任何新场景。",
  "videos": ["data:video/mp4;base64,<参考视频字节>"],
  "video_mode": "edit",
  "duration": 5
}
```

- 受理：HTTP 200，`{"id":"task_e4d89c42c26e430791c2","task_id":"task_e4d89c42c26e430791c2","object":"video.task","status":"queued","progress":10}`。
- 轮询 `GET /v1/videos/task_e4d89c42c26e430791c2`：0s queued→processing/15 → 9.1s processing/40 → **45.3s completed/100**，`error` 为空，任务计时 `elapsed=44.8s`。
- 成片：`/v1/media/54c1fc5ee3184a4ab627cfce65ccdb8f.mp4`，**5,172,250 B，H.264 High，512×512，5.00 秒**，SHA-256 前 16 位 `4a48d7041a429dfa`，与输入参考视频哈希不同；ffmpeg 探测无音轨（输入本身无音轨，不据此判断带音轨参考的表现）。
- 内容核验（ffmpeg 解码取帧 + Pillow 统计）：

| 帧 | 平均饱和度（0–1） | 95 分位饱和度 | 平均明度 |
|---|---:|---:|---:|
| 参考视频 0.2s | 0.4982 | 0.6667 | 0.9632 |
| 输出 0.2s | 0.0383 | 0.0863 | 0.6553 |
| 输出 4.0s | 0.0405 | 0.0902 | 0.6573 |

  原片是明显桃橙彩色，输出两帧饱和度从约 0.50 降到约 0.04（仅编码噪声级残差），呈黑白灰影像。人工回看：0.2s 与 4.0s 两帧仍是同一对玻璃杯、同一桌面背景与构图，4.0s 比 0.2s 更接近主体，原有缓慢推近动作被保留，没有换场景或续拍新内容。

原始观测：[`evidence/real-video-edit-2026-12-25.json`](evidence/real-video-edit-2026-12-25.json)；解码帧：[`evidence/video-edit-frames/reference-0.2s.png`](evidence/video-edit-frames/reference-0.2s.png)、[`output-0.2s.png`](evidence/video-edit-frames/output-0.2s.png)、[`output-4.0s.png`](evidence/video-edit-frames/output-4.0s.png)。

## 证据二：v2.4 真实打包版画布（编辑原片 + 结尾续拍；双模式在 v2.4.3 完整保留）

在重新打包的 `Muse2API Studio.exe` 上以隔离的临时 Electron profile（由应用常规迁移只读带入真实账号，不打开用户真实画布存档）用 Playwright 驱动真实画布 UI。参考视频是同一段 5 秒、512×512、24fps、57,856 B 的桃橙玻璃杯推近片段；本地文件上传 → 节点预览就绪 → 时长下拉自动探测为 `5` 秒 → 选择方式 → 填写要求 → 点运行，全程未调用 API 旁路。这次实测同时验证了画布上的编辑与续拍两种方式；v2.4.3 已恢复双入口，截图与观测继续有效。证据：[`evidence/real-canvas-v2v-2026-12-25.json`](evidence/real-canvas-v2v-2026-12-25.json)。

| 项目 | 真实画布「编辑原片 · 不续拍」 | 真实画布「结尾续拍 · 往下接」 |
|---|---|---|
| 任务 | `task_f873e75ecca7450d9936` | `task_b8d7ba8f94d74adb8341` |
| 真实账号 | `768301c24b85` | `900d7c0c7ba5` |
| 画布节点状态 | `success`，`mode:video, videoAction:edit, duration:5` | `success`，`mode:video, videoAction:extend, duration:5` |
| 从点击到成功的墙钟 | **69 秒**（后端 `elapsed 64.4s`） | **71 秒**（后端 `elapsed 68.1s`） |
| 上游提示词实测 | 含 `Edit @Video1, do not continue it` /「不要接着它往下拍」；不含续拍句 | 含 `Continue seamlessly from the end of @Video1` /「接着…最后一帧无缝往下拍」；不含编辑句 |
| 输出 | `/v1/media/768f987db483427a9aa84019d8a48021.mp4`，1,722,073 B，H.264 High，**720×720、5 秒、24fps**，哈希与参考不同 | `/v1/media/8e290a8886344b2dbc65c0348be35b5d.mp4`，735,919 B，H.264 High，**720×720、10 秒、24fps**，哈希与参考不同 |
| 画面核验 | 0.2s / 4.0s 两帧均为暖金色夕阳调、两只透明玻璃杯仍居中在桌面，构图未换；参考原片为明亮桃橙，编辑确实生效 | 输出 10 秒 = 原参考 5 秒 + 新增约 5 秒；在 0.2s 与 2.5s 对输出与原参考同时间戳帧逐通道平均绝对差为 `[1.11,0.92,1.14]/255` 与 `[1.12,0.95,1.19]/255`，属重编码噪声级，说明前段保留原片；时长翻倍且哈希不同说明不是原样交付 |

- 真实帧联系表：[`evidence/real-canvas-v2v-frames/contact-sheet.png`](evidence/real-canvas-v2v-frames/contact-sheet.png)；原参考同时间戳帧 `reference-0.2s.png`、`reference-2.5s.png` 也在同目录。
- 真实打包画布截图：[`screenshots/canvas-20-real-video-edit-packaged-1440.png`](../screenshots/canvas-20-real-video-edit-packaged-1440.png)（编辑原片）、[`screenshots/canvas-21-real-video-extend-packaged-1440.png`](../screenshots/canvas-21-real-video-extend-packaged-1440.png)（结尾续拍）。两张截图里的参考预览与结果卡播放器均为真实 Muse 返回，双模式在 v2.4.3 仍然有效。v2.4.3 当前打包界面另见 [`screenshots/packaged-02-canvas-1440.png`](../screenshots/packaged-02-canvas-1440.png)（真实新 exe 切到结尾续拍状态）。
- 这次编辑的成片是 720×720（上游把 512×512 参考自动升到 720 级），说明未指定画幅时跟随原片构图/方向，但输出像素由上游决定、不保证与输入同像素。ffmpeg 探测这次两条成片均含音轨流（本次未做音频内容分析）。
- 边界：续拍输出后 5 秒为 Muse 新生成，但隔离 profile 用完即清理，只保留前 2.5 秒内两帧与原参考对照；后段未逐帧人工检查具体动作。该功能在 v2.4.3 已恢复保留；本轮未重新花真实额度重跑续拍。链式「上游视频节点输出 → 下游视频节点参考输入」以及本地视频重载恢复由真实 Electron + 本机 mock 后端的 E2E 验证（请求体字节与上传参考一致），没有为链式场景再花第二次真实视频额度。

## 证据三：协议链路（源码位置）

1. **入口与字段**：[`app.py`](../../app.py) `VideoRequest`（约 L654）：`prompt/model/duration/seconds/video_mode/size/aspect_ratio/resolution/timeout` 与 `image/images/videos/audios/files/reference_image`；`/v1/videos` 与 `/v1/videos/generations` 共用 `create_video`（约 L2661）。受理返回 HTTP 200 `video.task`，不是图片任务的 202。
2. **素材顺序与校验**：`_video_references`（约 L846）经 `_reference_list` 汇总，顺序为图片/旧单图字段在前，再 `videos`、`audios`、`files`；单项可为 URL、Data URL/Base64 或对象。`_prepare_reference_images` 调引擎 `_normalize_image`：按 MIME/文件头识别图片、视频、音频、文档；视频支持 mp4/mov/webm/3gp，须能读出有效时长且 ≤120 秒；单个 ≤40 MiB、合计 ≤100 MiB、每次最多 10 个附件。
3. **编辑/续拍语义由提示词承载**：上游不是可传二进制指令的 REST 参数，而是网页对话式生成。`videos_first`（约 L1659）在 `video_mode` 为 `edit/restyle/编辑` 时把视频素材排到附件第一位；`video_mode_instruction`（约 L1645）只在附件含视频时追加：
   - `edit / restyle / 编辑` → 「这是视频编辑任务：直接编辑 @Video1（[视频1]），不要接着它往下拍（Edit @Video1, do not continue it）；按下面的要求修改，场景、动作、镜头运动和节奏跟随 @Video1」；
   - `extend / continue / 续拍 / 延长` → 「这是视频续拍任务：接着 @Video1（[视频1]）的最后一帧无缝往下拍（Continue seamlessly from the end of @Video1）…」；
   - 不填 → 不追加用途句，按用户提示词理解。
   `build_video_prompt`（约 L1690）同时把 `@Video1 / [视频1] / @Image1 / [图1]` 与第几个附件的对照写进提示词；有视频时不再套用「单张图生视频」措辞。
4. **附件上传与结果隔离**：`create_video` 把参考素材列表交给 `_run_generation(..., reference_images=refs)`；引擎 `generate` → `_attach_images`（`engine.py` 约 L2981）按 MIME 写临时文件并通过 CDP `DOM.setFileInputFiles` 逐个交给 Muse 输入框，确认附件计数增长；图片才做内联预算压缩，视频走原文件上传。`_generate_attached`（约 L3120）对 `expect="video"` 只认新生成的视频附件，且用上传文件 SHA-256 排除「把刚上传的参考视频误当成品」；找不到新成片会继续等待或报错，不会把参考视频原样交付。
5. **画出参数**：时长最终收紧到 4–30 秒（默认 6）；`duration/seconds` 同时写入编辑提示，本次请求 5 秒，真实输出也正好 5.00 秒。`aspect_ratio/size` 未传时不写画幅约束，编辑结果跟随参考画面；本次输出保持参考的 512×512，没有默认放大到720p。任务超时：≤12 秒至少 420 秒、13–20 秒600 秒、21–30 秒840 秒。

## 三种模式对照

| 模式 | API 写法 | 素材位置 | 真实证据强度 |
|---|---|---|---|
| 文生视频 | 不传素材 | 无附件 | 既有功能/既有测试 |
| 图生视频 | 传 `images` 或旧单图字段，不传视频 | 图片→首帧/参考 | 既有功能/既有测试 |
| **视频编辑（画布唯一保留）** | `videos`/`images` 内含视频，`video_mode:"edit"` | 编辑时视频自动排第一，仍可带参考图 | **真实上游成功：黑白化与暖金色调两次；画布继续只发 edit** |
| **视频续拍（画布保留 `extend`）** | 含视频，`video_mode:"extend"` | 视频第一 | v2.4 真实打包版画布：参考 5 秒 + 续拍 5 秒 → 10 秒；v2.4.3 E2E/打包冒烟覆盖切到续拍、请求载荷、成片与状态持久化；单测 `tests/test_muse_v2_models.py` 通过 |
| 不指定 | 含视频，不传 `video_mode` | 按传入顺序 | 用途交给模型理解，结果更不可控，不建议依赖 |

纯协议提示回归：`python tests/test_muse_v2_models.py` exit 0，7 组 PASS（模型别名、时长4–30、六画幅、@Image/@Video/@Audio、edit/extend 提示与视频优先排序、分档超时、长中文语音分段规则）。

## 桌面画布接入实现（当前 v2.4.3：编辑 + 续拍）

- [`desktop/src/canvas/model.ts`](../../desktop/src/canvas/model.ts)：`VideoNode.mode` 扩为 `'text' | 'image' | 'video'`，保留 `videoAction?: 'edit' | 'extend'`（默认 `edit`）、`draftVideo?: RefAsset`（运行时）、`draftVideoId?: string`（自动保存用）；`normalizeGraphData` 将旧存档归一为 `'extend'` 或默认 `'edit'`，v2.4.2 缺该字段的存档自动成为默认编辑，仍可手动切换续拍。`VideoResult.videoAction` 如实记录编辑或续拍，结果卡显示「编辑原片 / 续拍原片」。紫色 `video` 输入与 `preview` 的视频输入同类型；`serializeNodes` 写存档前移除 `draftVideo.dataUrl` 只留 id，`nodesForExport` 两者都剥离。
- [`desktop/src/canvas/assets.ts`](../../desktop/src/canvas/assets.ts)：`readVideoAsset` 只接受 mp4/mov/webm/3gp（含 MIME 别名 `video/x-m4v`、`video/mov` 归一），40 MiB 上限、Base64 data URL；IndexedDB `muse2api_canvas_video_drafts/clips` 保存大视频草稿，读取时再次校验前缀/大小；下次加载画布清理无节点引用的孤儿草稿。
- [`desktop/src/canvas/CanvasNode.tsx`](../../desktop/src/canvas/CanvasNode.tsx)：`VideoBody` 三个标签 + 视频生视频二级切换 `video-action-edit` / `video-action-extend`（`aria-pressed`，运行中禁用）；`RefVideoInput` 本地 `<video>` 预览、替换/移除、拖放、自动探测时长；输入端口最多 3 行并修好第三行标签被标签页压住的布局；`video-v2v-note` 在编辑时写明「不续拍；时长是最终成片时长」，在续拍时写明「原片保留在前；所选时长是新增的续拍时长（最终成片 = 原片 + 续拍）」；`RunButton`「编辑视频/续拍视频」、`StatusLine`「视频编辑/视频续拍」、空态/占位/结果卡均按 action 切换。
- [`desktop/src/pages/CanvasPage.tsx`](../../desktop/src/pages/CanvasPage.tsx)：`runVideo` 在 video 模式解析参考视频（本地 draftVideo 或上游 `video` 端口）并发送 `{model,prompt,duration,videos:[dataURL],video_mode:action}`，**不带 `size`/`images`**；`action` 来自当前节点的 `videoAction`，提交 `edit` 或 `extend`，结果记录同一 `videoAction`。`asVideoReferenceDataUrl`/`resolveVideoReference` 处理上游未运行、运行中、失败、空地址并给出明确中文原因；挂载时从 IndexedDB 回填 draftVideo。
- [`desktop/electron/main.cjs`](../../desktop/electron/main.cjs)、[`preload.cjs`](../../desktop/electron/preload.cjs)、[`src/lib/bridge.ts`](../../desktop/src/lib/bridge.ts)：`media:video-data-url` / `readMediaVideoDataUrl`，只允许本机媒体库 `/v1/media/`、禁止 `..`/查询串/重定向、仅视频 MIME 白名单、声明或实际大小超过 40 MiB 即拒绝。`tests/test_desktop_security.py` 已加守卫；本版未改动该边界。
- **E2E（mock 后端，真实 Electron/主进程 IPC）**：当前 [`evidence/canvas-e2e-v11.txt`](evidence/canvas-e2e-v11.txt) **exit 0、26 PASS、20 张画布截图、`renderer errors: none`**。覆盖本地上传→编辑、自动时长、两个 action 按钮与说明、`videos[]` 与原 MP4 逐字节一致、无 size/images、结果渲染编辑后新片、localStorage 不含 `data:video`、自动保存 `videoAction:'edit'`、reload 由 IndexedDB 恢复预览/模式/action/结果、点结尾续拍后按钮/状态/说明切换、再次 POST 的 `video_mode:'extend'`、参考字节一致、续拍成片渲染、节点与结果 `extend` 持久化、上游续拍成片→下游视频输入→回读后第二次编辑（下游默认 edit 且仍可切 extend）。历史 v2.4 的 v8（25 PASS，首次覆盖编辑+续拍）、v2.4.1 的 v9（26 PASS）保留作追溯。
- **打包 / 真实画布**：重新打包 v2.4.3 后 [`evidence/package-v2.4.3-integrity.txt`](evidence/package-v2.4.3-integrity.txt) 核对 asar JS/CSS、main/preload、包内后端与验证源码一致；[`evidence/packaged-smoke-v11.txt`](evidence/packaged-smoke-v11.txt) 在真实 exe 中切入视频生视频，确认默认编辑、两个 action 按钮都在、点击结尾续拍后 `aria-pressed`、说明、按钮与状态均切换为续拍。真实付费 edit/extend 证据见上节；v2.4.3 是对误移除的恢复并补时长说明，未改后端，也未再消耗真实额度重跑付费探针。
- **v2.4.1 视频素材节点（保留）**：`videoAsset` 节点（`VideoAssetNode { draftVideo?, draftVideoId? }`，紫色 `video` 输出）仍在 [`model.ts`](../../desktop/src/canvas/model.ts)、[`CanvasNode.tsx`](../../desktop/src/canvas/CanvasNode.tsx) `VideoAssetBody`、[`CanvasPage.tsx`](../../desktop/src/pages/CanvasPage.tsx) 的图标/IndexedDB 回填；节点库与快速添加保持 7 项。点击/拖入本地视频显示原生预览、文件名/大小、替换/移除；紫色视频输出拖到视频生视频「参考视频输入」，节点自动出现绑定预览、标注「来自 · 视频素材」、自动探测时长。字节只存 IndexedDB，localStorage 只记 `draftVideoId`。v2.4.3 E2E 中该链路继续通过。

## 调用方式

**画布**：创作画布 → 输入组加「视频素材」节点并上传本地视频（或在视频节点内直接上传，或接上游视频输出）→ 加「视频生成」节点 → 第三标签「视频生视频」→ 选择「编辑原片 · 不续拍」或「结尾续拍 · 往下接」→ 把「视频素材」的紫色「视频输出」拖到「参考视频输入」→ 写清修改要求或接下来发生什么。时长默认跟随原片并可手动改：编辑时是最终成片长度，续拍时是原片之后新增的时长（成片=原片+续拍）→ 点「编辑视频」或「续拍视频」。成品自动存媒体库，可直接拖给输出预览或再喂给下游视频节点。

**本机 API**：带本机 API Key 调 `POST http://127.0.0.1:18610/v1/videos`（示例见上），轮询 `GET /v1/videos/{id}`，`completed` 后取 `url` 或 `/v1/videos/{id}/content`。`videos` 可以是 `data:video/mp4;base64,...`、URL 或 `{ "video_url": "..." }`；`video_mode` 明确写 `edit` 或 `extend`；桌面画布按所选方式发送对应值。

## 未验证 / 边界

- 真实已验证：`edit`（黑白化 API 原片与暖金色调画布本地上传两条）、`extend`（v2.4 打包版画布本地上传，5秒原片→10秒成片；v2.4.3 已恢复双入口）；参考均为单一视频、无自备音轨、未额外混参考图。v2.4.3 未再消耗真实额度重跑，双模式界面/请求由真实 Electron E2E 与真实新 exe 冒烟复核。未真实验证多段视频混合、参考视频+参考图换人换装、带音轨参考的音频表现、MOV/WebM/3GP 真付费上传、额度不足错误文案；这些仅由协议/单测/离线 E2E 支持，不当作已观察事实。
- 视频生视频仍是 Muse 网页助手驱动的生成式编辑，不保证逐像素保留，也不能保证每次输出同像素（画布编辑把 512 输入输出为 720×720）。本案例的色调变化、主体/构图保留与续拍时长是实际输出观察，不代表所有提示词或素材都同样稳定。每次真实调用消耗一次视频生成额度。
