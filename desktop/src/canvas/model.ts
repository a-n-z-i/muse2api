/* Node-graph data model for Flow Canvas. Pure data + helpers, no React.
 *
 * Extending the canvas with a new node capability:
 *   1. add the type id to CanvasNodeType and its data interface to CanvasNode;
 *   2. describe its meta/ports/defaults in NODE_META / PORTS / createNode below;
 *   3. register its icon + body renderer in CanvasNode.tsx and (if runnable) its runner in CanvasPage.tsx.
 * Ports, type checking, cycle guard, topology, undo snapshots, autosave and import/export are generic. */

export type CanvasNodeType = 'prompt' | 'asset' | 'videoAsset' | 'chat' | 'image' | 'video' | 'preview';
export type PortType = 'text' | 'image' | 'video';
export const PORT_TYPE_LABEL: Record<PortType, string> = { text: '文本', image: '图像', video: '视频' };
export type RunStatus = 'idle' | 'running' | 'success' | 'error';

export interface RefAsset {
  id: string;
  name: string;
  size: number;
  mime: string;
  dataUrl: string;
}

/** A readable @ mention bound to one uploaded asset's stable id. Converted to @ImageN/@VideoN only at submission. */
export interface PromptMention {
  label: string;
  assetId: string;
  kind: 'image' | 'video';
  name: string;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  meta?: string;
  error?: boolean;
  streaming?: boolean;
}

export interface RunInfo {
  status: RunStatus;
  startedAt?: number;
  elapsed?: number;
  statusText?: string;
  taskId?: string;
  tokens?: number;
  error?: string;
  /** Live backend-observed phase progress (0–100) and label; updated while a task is running. */
  progress?: number;
  stageCode?: string;
  stageLabel?: string;
  /** v3.0.3 real upload probe from backend task.attachment_probe (request counts + engine confirmed mounts). */
  attachProbe?: AttachmentProbe;
}

export interface AttachmentProbe {
  schema?: string;
  endpoint?: string;
  model?: string;
  requested_video_mode?: string;
  effective_video_mode?: string;
  received?: number;
  kinds?: string[];
  inputs?: Array<{ index: number; kind: string; name?: string; mime?: string; bytes?: number; sha256_16?: string }>;
  expected?: number | null;
  mounted?: number;
  status?: string;
  complete?: boolean;
  sent?: boolean;
  /** v3.1.0: decoded media previews in composer (must equal mounted before send) and post-send bubble verification. */
  previews_ready?: number;
  sent_verified?: boolean;
  message_attachments?: number;
  message_images?: number;
  message_videos?: number;
  elapsed_s?: number;
  error?: string;
  files?: Array<{ index: number; mime: string; bytes: number; sha256_16: string }>;
  events?: Array<{ after_file: number; confirmed_mounted: number; confirmed_previews?: number; needed: number; elapsed_s: number }>;
}

export interface ImageResult {
  url: string;
  filename?: string;
  bytes?: number;
  taskId?: string;
  elapsed?: number;
  note?: string;
  width?: number;
  height?: number;
  /** Original batch slot (0-based) when one run produces several images. */
  batchIndex?: number;
  /** Native pixels returned by Muse before our exact-pixel post-processing. */
  upstreamWidth?: number;
  upstreamHeight?: number;
  sizeWarning?: string;
  /** Backend receipt: absolute text-clean-up was auto-suspended because the prompt explicitly asks for poster copy. */
  cleanOutputNote?: string;
}

export interface VideoResult {
  url: string;
  filename?: string;
  bytes?: number;
  taskId?: string;
  elapsed?: number;
  note?: string;
  /** Which video entry produced this clip; 'video' also records edit vs extend, 'omni' is 全能参考. */
  sourceMode?: 'text' | 'image' | 'video' | 'omni';
  videoAction?: 'edit' | 'extend';
}

interface NodeBase {
  id: string;
  x: number;
  y: number;
  run: RunInfo;
  /** User-defined title (double-click the node title to edit). Falls back to the type label. */
  label?: string;
  /** User-defined accent override from the node colour palette. Falls back to the type accent. */
  color?: string;
}

export interface PromptNode extends NodeBase { type: 'prompt'; text: string; mentions?: PromptMention[]; }
export interface AssetNode extends NodeBase { type: 'asset'; asset?: RefAsset; /** v3.0: multiple uploaded images from one 图片素材 node; `asset` mirrors the first for backward compatibility. */ assets?: RefAsset[]; }
/** Local reference-video source: the missing purple-output companion to 图片素材 for 视频生视频 / 输出预览. */
export interface VideoAssetNode extends NodeBase {
  type: 'videoAsset';
  draftVideo?: RefAsset;
  /** Autosave-safe IndexedDB key; the clip bytes are never written into localStorage or exported workflows. */
  draftVideoId?: string;
}
export interface ChatNode extends NodeBase {
  type: 'chat';
  model: string;
  stream: boolean;
  system: string;
  systemOpen: boolean;
  draft: string;
  messages: ChatMessage[];
}
export interface ImageNode extends NodeBase {
  type: 'image';
  model: string;
  mode: 'generate' | 'edit';
  size: string;
  /** Output pixels, independent from aspect ratio: 2k | 3k | 4k | original (edit only) | custom. */
  resolution: string;
  /** Custom pixel dimensions (strings so the two inputs stay editable); validated before submit. */
  customWidth: string;
  customHeight: string;
  /** Number of images requested per run (1..8). Text-to-image and image editing both support batches. */
  batchCount: number;
  /** All completed outputs of the latest batch run; `result` points at the currently selected one. */
  results?: ImageResult[];
  activeResultIndex?: number;
  batchFailures?: Array<{ index: number; error: string }>;
  /** Edit mode only: true (default) asks the backend to strip reference text/watermarks; false keeps poster copy. */
  cleanOutput: boolean;
  draftPrompt: string;
  /** Local prompt mentions bound to uploaded asset ids (v3.0 multi-image). */
  draftMentions?: PromptMention[];
  /**
   * Multi-image reference tray (v3.0). Runtime data URLs are kept in IndexedDB; autosave only stores draftImageIds.
   * Legacy single `draftImage` is migrated into this array on load.
   */
  draftImages?: RefAsset[];
  draftImageIds?: string[];
  draftImage?: RefAsset;
  result?: ImageResult;
}
export interface VideoNode extends NodeBase {
  type: 'video';
  model: string;
  /** text → 文生视频, image → 图生视频（首帧）, video → 视频生视频（编辑原片 / 结尾续拍）, omni → 全能参考（多图+多视频自由引用创作）. */
  mode: 'text' | 'image' | 'video' | 'omni';
  /** Used only in video mode: edit rewrites the reference clip, extend continues from its last frame. */
  videoAction?: 'edit' | 'extend';
  size: string;
  duration: string;
  draftPrompt: string;
  draftImage?: RefAsset;
  /** Locally uploaded reference video (kept in renderer memory + IndexedDB, never inline in localStorage). */
  draftVideo?: RefAsset;
  /** Small autosave/export-safe pointer to the IndexedDB draft; hydrated back into draftVideo on load. */
  draftVideoId?: string;
  /** 全能参考 local tray (runtime only): multiple local images and videos, ordered as uploaded. */
  omniRefs?: RefAsset[];
  /** Autosave-safe ids for omniRefs; bytes live in IndexedDB and are restored on load. */
  omniRefIds?: string[];
  /** Readable @ mentions in the local draftPrompt; resolved against this request's attachments at run time. */
  draftMentions?: PromptMention[];
  result?: VideoResult;
}

/** Terminal preview node: never runs or writes; mirrors whichever upstream text / image / video outputs are wired in. */
export interface PreviewNode extends NodeBase { type: 'preview'; }

export type CanvasNode = PromptNode | AssetNode | VideoAssetNode | ChatNode | ImageNode | VideoNode | PreviewNode;

export interface CanvasEdge {
  id: string;
  from: { node: string; port: string };
  to: { node: string; port: string };
  type: PortType;
}

/** A free-form visual group on the canvas. Membership is spatial: any node whose centre sits
 *  inside the rectangle moves with the group; deleting the group never deletes its nodes. */
export interface CanvasGroup {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
}

export interface GraphDoc {
  version: 2;
  name: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: CanvasGroup[];
}

export interface PortDef { id: string; type: PortType; label: string; }

export const GRAPH_VERSION = 2 as const;
export const EXPORT_FORMAT = 'muse2api.flowcanvas';
export const NODE_WIDTH = 316;
export const NODE_HEADER_H = 46;
export const STORAGE_KEY = 'muse2api_canvas_v1';
export const MAX_UNDO_STEPS = 100;
export const MIN_NODE_WIDTH = 240;
export const GROUP_MIN_W = 180;
export const GROUP_MIN_H = 110;

export const NODE_COLOR_PRESETS = [
  { value: '#55c8ff', label: '天蓝' },
  { value: '#b39bff', label: '紫罗兰' },
  { value: '#ff917d', label: '珊瑚' },
  { value: '#48d9ad', label: '薄荷' },
  { value: '#ffb35c', label: '琥珀' },
  { value: '#ff7da0', label: '玫瑰' },
];
export const GROUP_COLOR_PRESETS = [
  { value: '#6f8ff7', label: '靛蓝' },
  { value: '#4bb8a9', label: '青绿' },
  { value: '#e0a458', label: '琥珀' },
  { value: '#b085f5', label: '紫藤' },
  { value: '#e57386', label: '绯红' },
  { value: '#8a94a8', label: '石墨' },
];

export const PORTS: Record<CanvasNodeType, { inputs: PortDef[]; outputs: PortDef[] }> = {
  prompt: { inputs: [], outputs: [{ id: 'text', type: 'text', label: '文本输出' }] },
  asset: { inputs: [], outputs: [{ id: 'image', type: 'image', label: '图像输出' }] },
  videoAsset: { inputs: [], outputs: [{ id: 'video', type: 'video', label: '视频输出' }] },
  chat: { inputs: [{ id: 'text', type: 'text', label: '文本输入' }], outputs: [{ id: 'text', type: 'text', label: '文本输出' }] },
  image: {
    inputs: [{ id: 'text', type: 'text', label: '提示词输入' }, { id: 'image', type: 'image', label: '参考图输入' }],
    outputs: [{ id: 'image', type: 'image', label: '图像输出' }],
  },
  video: {
    inputs: [
      { id: 'text', type: 'text', label: '提示词输入' },
      { id: 'image', type: 'image', label: '参考图输入' },
      { id: 'video', type: 'video', label: '参考视频输入' },
    ],
    outputs: [{ id: 'video', type: 'video', label: '视频输出' }],
  },
  preview: {
    inputs: [{ id: 'text', type: 'text', label: '文本输入' }, { id: 'image', type: 'image', label: '图像输入' }, { id: 'video', type: 'video', label: '视频输入' }],
    outputs: [],
  },
};

export const NODE_META: Record<CanvasNodeType, { label: string; english: string; family: 'input' | 'model' | 'output'; blurb: string; accent: string; runnable: boolean }> = {
  prompt: { label: '文本提示', english: 'TEXT', family: 'input', blurb: '写灵感 / 提示词，输出文本', accent: '#55c8ff', runnable: false },
  asset: { label: '图片素材', english: 'IMAGE IN', family: 'input', blurb: '上传原图或首帧，输出图像', accent: '#ffb35c', runnable: false },
  videoAsset: { label: '视频素材', english: 'VIDEO IN', family: 'input', blurb: '上传参考视频，输出视频', accent: '#b39bff', runnable: false },
  chat: { label: '对话模型', english: 'CHAT', family: 'model', blurb: '多轮流式对话，输出回答文本', accent: '#b39bff', runnable: true },
  image: { label: '图像生成', english: 'IMAGE', family: 'model', blurb: '文生图 / 图像编辑', accent: '#ff917d', runnable: true },
  video: { label: '视频生成', english: 'VIDEO', family: 'model', blurb: '文生 / 图生 / 视频生视频 / 全能参考', accent: '#48d9ad', runnable: true },
  preview: { label: '输出预览', english: 'PREVIEW', family: 'output', blurb: '汇总文本 / 图像 / 视频成片', accent: '#8fb7ff', runnable: false },
};

export const LIBRARY_ORDER: CanvasNodeType[] = ['prompt', 'asset', 'videoAsset', 'chat', 'image', 'video', 'preview'];
export const RUNNABLE_TYPES: CanvasNodeType[] = LIBRARY_ORDER.filter((t) => NODE_META[t].runnable);

export const CHAT_MODELS = [{ value: 'muse-spark', label: 'muse-spark' }];
/** Both backend ids route to the same Muse Image 2 web channel; the canvas offers the canonical one only. */
export const IMAGE_MODELS = [{ value: 'muse-image-2.0', label: 'muse-image-2.0 · 网页自动路由' }];
export const VIDEO_MODELS = [{ value: 'muse-video-2.0', label: 'muse-video-2.0' }, { value: 'muse-video', label: 'muse-video' }];
export const IMAGE_SIZES = ['1:1', '16:9', '9:16', '4:3', '3:4'];
export const IMAGE_EDIT_SIZES = ['auto', ...IMAGE_SIZES];
export const DEFAULT_IMAGE_RESOLUTION = '3k';
export const IMAGE_RESOLUTIONS = [
  { value: '2k', label: '2K · 高清', longEdge: 2048 },
  { value: '3k', label: '3K · 超清（推荐）', longEdge: 3072 },
  { value: '4k', label: '4K · 超高清', longEdge: 4096 },
  { value: 'original', label: '原图像素 · 不放大（仅编辑）', longEdge: 0 },
  { value: 'custom', label: '自定义像素…', longEdge: 0 },
] as const;
export const IMAGE_RESOLUTION_VALUES: string[] = IMAGE_RESOLUTIONS.map((r) => r.value);
export const IMAGE_BATCH_COUNTS = [1, 2, 3, 4, 6, 8];
const imageTierPixels: Record<string, number> = { '1k': 1024, '2k': 2048, '3k': 3072, '4k': 4096, '6k': 6144, '8k': 8192 };

/** Same long-edge rule as backend `_image_tier_dimensions`: e.g. 3K + 3:4 => 2304×3072. */
export function fitImageResolution(longEdge: number, ratioW: number, ratioH: number): { width: number; height: number } {
  if (ratioW >= ratioH) {
    return { width: longEdge, height: Math.max(16, Math.round((longEdge * ratioH / ratioW) / 8) * 8) };
  }
  return { width: Math.max(16, Math.round((longEdge * ratioW / ratioH) / 8) * 8), height: longEdge };
}

/** Human-readable exact target for the node; pixels are authoritative, never a KB estimate. */
export function imageTargetSummary(node: Pick<ImageNode, 'mode' | 'size' | 'resolution' | 'customWidth' | 'customHeight'>): string {
  const resolution = node.resolution || DEFAULT_IMAGE_RESOLUTION;
  if (resolution === 'custom') {
    const w = Number(node.customWidth); const h = Number(node.customHeight);
    const ok = [w, h].every((v) => Number.isInteger(v) && v >= 16 && v <= 8192);
    return ok ? `自定义 ${w}×${h} px` : '输入整数宽高 16–8192 px';
  }
  if (resolution === 'original') return '原图像素（不放大）';
  const longEdge = imageTierPixels[resolution] || 3072;
  const ratio = /^(\d+):(\d+)$/.exec(node.size || '');
  if (ratio) {
    const target = fitImageResolution(longEdge, Number(ratio[1]), Number(ratio[2]));
    return `${target.width}×${target.height} px`;
  }
  return node.mode === 'edit' && node.size === 'auto' ? `原比例 · 长边${longEdge}px` : `${longEdge}px`;
}
export const VIDEO_RATIOS = ['16:9', '9:16', '1:1', '3:4', '4:3', '21:9'];
export const VIDEO_IMAGE_RATIOS = ['auto', ...VIDEO_RATIOS];
export const VIDEO_DURATIONS = ['4', '5', '6', '8', '10', '15', '20', '30'];
export const durationLabel = (v: string) => `${v} 秒`;
export const ratioLabel = (v: string) => (v === 'auto' ? '自动跟随' : v);
/** Video-to-video follows the reference clip's own frame and rhythm; only edit/extend choice is exposed. */
export const VIDEO_V2V_RATIOS = ['auto'];
/** Backend also caps all reference attachments at 10 per request; assets.ts mirrors the same guard. */
export const OMNI_MAX_REFS = 10;

/* Client mirror of app.py image_copy_intent(), used only for a live heads-up under the clean-output switch.
 * The backend remains authoritative and returns the effective policy on every task/receipt. */
const COPY_TOKEN_SRC = '(?:文案|广告语|广告词|标语|口号|卖点|促销语|标题|题字|落款|花字|艺术字|海报字|字样|排版|字体|文字内容|说明文字|文字|文本|徽标|品牌标志|(?<![A-Za-z])(?:slogan|logo|headline|typography|lettering|copywriting|poster\\s*copy|caption|text\\s*overlay|text)(?![A-Za-z]))';
const COPY_NEGATED_ZH_SRC = '(?:不要|不需要|不添加|不加|不必|不用|不保留|不显示|不出现|不含|不带|别|禁止|避免|去掉|去除|清除|删除|移除|抹掉|抹去|擦除|擦掉|消除|免去|不改|不改动|不更改|不修改|别改|别修改|没有|无|零)(?:加|添加|出现|保留|带有|包含|含|带)?[^，,。；;！!？?\\n并而且但同再+＋]{0,10}?' + COPY_TOKEN_SRC;
const COPY_NEGATED_EN_SRC = '(?<![A-Za-z])(?:without|no|not|avoid|remove|delete|strip|don\'t|do\\s+not)(?:\\s+(?:any|all|the|a|an|watermarks?|and|or|signatures?|logos?|overlays?|existing|adding|extra|including|include))*\\s+' + COPY_TOKEN_SRC;
export function imageCopyIntent(prompt: string | undefined): boolean {
  let scrubbed = String(prompt || '');
  scrubbed = scrubbed.replace(new RegExp(COPY_NEGATED_EN_SRC, 'gi'), (m) => ' '.repeat(m.length));
  scrubbed = scrubbed.replace(new RegExp(COPY_NEGATED_ZH_SRC, 'g'), (m) => ' '.repeat(m.length));
  return new RegExp(COPY_TOKEN_SRC, 'i').test(scrubbed);
}

let idSeq = 0;
export function newId(prefix = 'n'): string {
  idSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${idSeq}_${Math.random().toString(36).slice(2, 6)}`;
}

export function freshRun(): RunInfo { return { status: 'idle' }; }

export function createNode(type: CanvasNodeType, x: number, y: number): CanvasNode {
  const base = { id: newId(), x: Math.round(x), y: Math.round(y), run: freshRun() };
  switch (type) {
    case 'prompt': return { ...base, type, text: '' };
    case 'asset': return { ...base, type };
    case 'videoAsset': return { ...base, type };
    case 'chat': return { ...base, type, model: 'muse-spark', stream: true, system: '', systemOpen: false, draft: '', messages: [] };
    case 'image': return { ...base, type, model: 'muse-image-2.0', mode: 'generate', size: '16:9', resolution: DEFAULT_IMAGE_RESOLUTION, customWidth: '3072', customHeight: '1728', batchCount: 1, cleanOutput: true, draftPrompt: '' };
    case 'video': return { ...base, type, model: 'muse-video-2.0', mode: 'text', videoAction: 'edit', size: '16:9', duration: '8', draftPrompt: '' };
    case 'preview': return { ...base, type };
  }
}

/** Clone a node's configuration at a new spot. Runtime output/history is intentionally cleared. */
export function duplicateNode(node: CanvasNode, x: number, y: number, forcedId?: string): CanvasNode {
  const copy = JSON.parse(JSON.stringify(node)) as CanvasNode;
  copy.id = forcedId || newId();
  copy.x = Math.round(x);
  copy.y = Math.round(y);
  copy.run = freshRun();
  if (copy.type === 'chat') { copy.messages = []; copy.systemOpen = false; }
  if (copy.type === 'image' || copy.type === 'video') delete copy.result;
  return copy;
}

/** Output value carried by a node's output port. Text nodes output trimmed text; image nodes output a URL or data URL. */
export function outputValue(node: CanvasNode | undefined, port?: string): string {
  if (!node) return '';
  switch (node.type) {
    case 'prompt': return (port === 'text' || !port) ? node.text.trim() : '';
    case 'asset': return (port === 'image' || !port) ? (node.asset?.dataUrl || '') : '';
    case 'videoAsset': return (port === 'video' || !port) ? (node.draftVideo?.dataUrl || '') : '';
    case 'chat': {
      if (port && port !== 'text') return '';
      if (node.run.status !== 'success') return '';
      for (let i = node.messages.length - 1; i >= 0; i -= 1) {
        const m = node.messages[i];
        if (m.role === 'assistant' && !m.error && m.content.trim()) return m.content.trim();
      }
      return '';
    }
    case 'image': return (port === 'image' || !port) ? (node.result?.url || '') : '';
    case 'video': return (port === 'video' || !port) ? (node.run.status === 'success' ? (node.result?.url || '') : '') : '';
    default: return '';
  }
}

/** All uploaded images emitted by one 图片素材 node (v3.0 multi-image). Other nodes emit their single output value. */
export function outputValues(node: CanvasNode | undefined, port?: string): string[] {
  if (!node) return [];
  if (node.type === 'asset' && (port === 'image' || !port)) {
    const list = (node.assets && node.assets.length ? node.assets : (node.asset ? [node.asset] : [])).map((a) => a.dataUrl).filter(Boolean);
    return list.length ? list : (outputValue(node, port) ? [outputValue(node, port)] : []);
  }
  const one = outputValue(node, port);
  return one ? [one] : [];
}

/** The user-facing name of a node: custom title first, otherwise type label (+ ordinal among same type). */
export function nodeLabel(node: CanvasNode, nodes: CanvasNode[] = []): string {
  const custom = typeof node.label === 'string' ? node.label.trim() : '';
  if (custom) return custom;
  const same = nodes.filter((n) => n.type === node.type);
  const base = NODE_META[node.type].label;
  if (same.length <= 1) return base;
  const idx = same.findIndex((n) => n.id === node.id);
  return `${base} ${String(idx >= 0 ? idx + 1 : 1).padStart(2, '0')}`;
}

export function topoOrder(nodes: CanvasNode[], edges: CanvasEdge[]): CanvasNode[] {
  const ids = new Set(nodes.map((n) => n.id));
  const indeg = new Map<string, number>();
  const out = new Map<string, string[]>();
  nodes.forEach((n) => { indeg.set(n.id, 0); out.set(n.id, []); });
  edges.forEach((e) => {
    if (!ids.has(e.from.node) || !ids.has(e.to.node)) return;
    indeg.set(e.to.node, (indeg.get(e.to.node) || 0) + 1);
    out.get(e.from.node)!.push(e.to.node);
  });
  const queue = nodes.filter((n) => (indeg.get(n.id) || 0) === 0).map((n) => n.id);
  const order: CanvasNode[] = [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  while (queue.length) {
    const id = queue.shift()!;
    const n = byId.get(id);
    if (n) order.push(n);
    for (const to of out.get(id) || []) {
      indeg.set(to, (indeg.get(to) || 1) - 1);
      if (indeg.get(to) === 0) queue.push(to);
    }
  }
  // Defensive: malformed legacy docs with a cycle still run every node once.
  if (order.length < nodes.length) for (const n of nodes) if (!order.includes(n)) order.push(n);
  return order;
}

export function createsCycle(fromNode: string, toNode: string, edges: CanvasEdge[]): boolean {
  if (fromNode === toNode) return true;
  const seen = new Set<string>();
  const stack = [toNode];
  while (stack.length) {
    const cur = stack.pop()!;
    if (cur === fromNode) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const e of edges) if (e.from.node === cur) stack.push(e.to.node);
  }
  return false;
}

export interface ConnectVerdict { ok: boolean; reason?: string; }

/** Validate a typed link between any output port and any input port. Self links and directed cycles are refused
 *  so every executable workflow keeps a well-defined topological order; all DAG shapes (fan-out, fan-in,
 *  parallel branches, disconnected islands, backwards/upwards screen positions) are allowed. */
export function canConnect(nodes: CanvasNode[], edges: CanvasEdge[], fromNodeId: string, fromPort: string, toNodeId: string, toPort: string): ConnectVerdict {
  if (fromNodeId === toNodeId) return { ok: false, reason: '不能把节点连接到自身' };
  const from = nodes.find((n) => n.id === fromNodeId);
  const to = nodes.find((n) => n.id === toNodeId);
  if (!from || !to) return { ok: false, reason: '节点不存在' };
  const outPort = PORTS[from.type].outputs.find((p) => p.id === fromPort);
  const inPort = PORTS[to.type].inputs.find((p) => p.id === toPort);
  if (!outPort || !inPort) return { ok: false, reason: '端口不存在' };
  if (outPort.type !== inPort.type) {
    return { ok: false, reason: `类型不匹配：${PORT_TYPE_LABEL[outPort.type]}输出不能接到${PORT_TYPE_LABEL[inPort.type]}输入` };
  }
  if (createsCycle(fromNodeId, toNodeId, edges)) return { ok: false, reason: '这条连线会形成循环，节点图必须保持单向流动' };
  return { ok: true };
}

/** A single input port holds at most one link: connecting a new source replaces the old one. */
export function connectEdges(edges: CanvasEdge[], fromNodeId: string, fromPort: string, toNodeId: string, toPort: string, type: PortType): CanvasEdge[] {
  const cleaned = edges.filter((e) => !(e.to.node === toNodeId && e.to.port === toPort));
  return [...cleaned, { id: newId('e'), from: { node: fromNodeId, port: fromPort }, to: { node: toNodeId, port: toPort }, type }];
}

/* ------------------------------ groups ------------------------------ */

function roundRect(v: number): number { return Math.round(v); }

export function createGroupFromRect(rect: { x: number; y: number; width: number; height: number }, title: string, index: number): CanvasGroup {
  const color = GROUP_COLOR_PRESETS[index % GROUP_COLOR_PRESETS.length].value;
  return {
    id: newId('g'), title: title.slice(0, 80), color,
    x: roundRect(rect.x), y: roundRect(rect.y),
    width: Math.max(GROUP_MIN_W, roundRect(rect.width)), height: Math.max(GROUP_MIN_H, roundRect(rect.height)),
  };
}

/** Spatial membership, mirroring ComfyUI groups: a node belongs while its centre lies inside the frame. */
export function nodesInGroup(group: CanvasGroup, nodes: CanvasNode[], heights?: Record<string, number>): CanvasNode[] {
  const h = (n: CanvasNode) => heights?.[n.id] || 280;
  return nodes.filter((n) => {
    const cx = n.x + NODE_WIDTH / 2;
    const cy = n.y + h(n) / 2;
    return cx >= group.x && cx <= group.x + group.width && cy >= group.y && cy <= group.y + group.height;
  });
}

/* ------------------------------ templates ------------------------------ */

export type TemplateId = 'pipeline' | 'text2image' | 'editImage' | 'image2video' | 'chat' | 'blank';

export const TEMPLATES: { id: TemplateId; name: string; desc: string; tag: string }[] = [
  { id: 'pipeline', name: '灵感流水线', desc: '灵感 → 对话 / 图像 → 视频，四种节点全览', tag: '推荐' },
  { id: 'text2image', name: '文生图', desc: '一段提示词直接生成图片', tag: '图片' },
  { id: 'editImage', name: '图像编辑', desc: '图片素材 + 编辑要求 → 改图', tag: '图片' },
  { id: 'image2video', name: '图生视频', desc: '参考图作为首帧 + 运动描述 → 视频', tag: '视频' },
  { id: 'chat', name: '自由对话', desc: '文本提示接入多轮流式对话', tag: '对话' },
  { id: 'blank', name: '空白画布', desc: '从零开始搭建自己的工作流', tag: '新建' },
];

function edge(from: CanvasNode, fromPort: string, to: CanvasNode, toPort: string, type: PortType): CanvasEdge {
  return { id: newId('e'), from: { node: from.id, port: fromPort }, to: { node: to.id, port: toPort }, type };
}

export function createTemplate(id: TemplateId): GraphDoc {
  const doc = (name: string, nodes: CanvasNode[], edges: CanvasEdge[]): GraphDoc => ({ version: GRAPH_VERSION, name, nodes, edges, groups: [] });
  if (id === 'blank') return doc('未命名画布', [], []);

  if (id === 'text2image') {
    const prompt = createNode('prompt', 0, 36) as PromptNode;
    prompt.text = '极光下的玻璃香水瓶，冰岛黑沙滩，产品摄影，柔光箱反射，细腻水珠，高级冷色调';
    const image = createNode('image', 372, 20) as ImageNode;
    image.size = '16:9';
    return doc('文生图', [prompt, image], [edge(prompt, 'text', image, 'text', 'text')]);
  }

  if (id === 'editImage') {
    const asset = createNode('asset', 0, 12) as AssetNode;
    const prompt = createNode('prompt', 0, 280) as PromptNode;
    prompt.text = '把背景换成日落时的海边，保留中央主体、商品细节和原有光线方向';
    const image = createNode('image', 372, 96) as ImageNode;
    image.mode = 'edit';
    image.size = 'auto';
    return doc('图像编辑', [asset, prompt, image], [edge(prompt, 'text', image, 'text', 'text'), edge(asset, 'image', image, 'image', 'image')]);
  }

  if (id === 'image2video') {
    const asset = createNode('asset', 0, 12) as AssetNode;
    const prompt = createNode('prompt', 0, 280) as PromptNode;
    prompt.text = '让画面中的主体缓慢旋转，背景光斑轻轻流动，镜头轻微推近，电影感运镜';
    const video = createNode('video', 372, 80) as VideoNode;
    video.mode = 'image';
    video.size = 'auto';
    video.duration = '8';
    return doc('图生视频', [asset, prompt, video], [edge(prompt, 'text', video, 'text', 'text'), edge(asset, 'image', video, 'image', 'image')]);
  }

  if (id === 'chat') {
    const prompt = createNode('prompt', 0, 36) as PromptNode;
    prompt.text = '你好，先帮我写一句关于「本地优先 AI 创作工作台」的品牌口号，要求简短有力。';
    const chat = createNode('chat', 372, 20) as ChatNode;
    return doc('自由对话', [prompt, chat], [edge(prompt, 'text', chat, 'text', 'text')]);
  }

  // Flagship default: one reusable idea drives text-to-image, and that still becomes the first frame of a video.
  // A standalone chat node underneath can be run on its own or wired into the same idea.
  const prompt = createNode('prompt', 0, 24) as PromptNode;
  prompt.text = '雨夜霓虹下的未来城市，一只戴着透明宇航头盔的橘猫漂浮在街角，镜头缓慢推近，电影感光影，细节丰富';
  const chat = createNode('chat', 0, 288) as ChatNode;
  chat.draft = '用三个镜头描述这只雨夜里的宇航橘猫。';
  const image = createNode('image', 372, 122) as ImageNode;
  image.mode = 'generate';
  image.size = '16:9';
  const video = createNode('video', 744, 58) as VideoNode;
  video.mode = 'image';
  video.size = 'auto';
  video.duration = '8';
  return doc('灵感流水线', [chat, prompt, image, video], [
    edge(prompt, 'text', image, 'text', 'text'),
    edge(prompt, 'text', video, 'text', 'text'),
    edge(image, 'image', video, 'image', 'image'),
  ]);
}

/* ------------------------------ persistence ------------------------------ */

/** Runtime-only progress must not survive a reload as a stuck spinner. */
export function serializeNodes(nodes: CanvasNode[]): CanvasNode[] {
  return nodes.map((n) => {
    let out: CanvasNode = n;
    if (out.run.status === 'running') {
      const idle = { ...out, run: freshRun() } as CanvasNode;
      if (idle.type === 'chat') {
        idle.messages = idle.messages.map((m) => (m.streaming ? { ...m, streaming: false, meta: `${m.meta || idle.model} · 上次运行未完成` } : m));
      }
      out = idle;
    }
    if (out.type === 'image') {
      // v3.0 multi-image references can be many megabytes; keep bytes in IndexedDB and autosave ids only.
      if (Array.isArray(out.draftImages) && out.draftImages.length) {
        const { draftImages, ...rest } = out;
        out = { ...rest, draftImageIds: draftImages.map((r) => r.id) } as ImageNode;
      }
      if (out.draftImage?.dataUrl) {
        // Legacy single local reference (old autosave): preserve original small-inline behaviour.
        out = { ...out } as ImageNode;
      }
    }
    if (out.type === 'video' || out.type === 'videoAsset') {
      // A 5 MB clip becomes ~7 MB as a data URL, which would blow localStorage quota. Same for many omni refs:
      // keep every runtime byte in IndexedDB (assets.ts) and persist only the tiny ids in autosave.
      if (out.type === 'video' && Array.isArray(out.omniRefs) && out.omniRefs.length) {
        const { omniRefs, ...rest } = out;
        out = { ...rest, omniRefIds: omniRefs.map((r) => r.id) } as VideoNode;
      }
      if (out.draftVideo?.dataUrl) {
        const { draftVideo, ...rest } = out;
        out = { ...rest, draftVideoId: draftVideo.id } as VideoNode;
      }
    }
    return out;
  });
}

/** Workflow files carry the graph definition, not session-local state: statuses, generated results, chat transcripts
 *  and transient inline draft images are stripped. Durable inputs travel with the file: prompt text, uploaded
 *  「图片素材」node assets, selected models/ratios/durations, custom titles/colours and groups. */
export function nodesForExport(nodes: CanvasNode[]): CanvasNode[] {
  return nodes.map((n) => {
    const out = { ...n, run: freshRun() } as CanvasNode & { result?: unknown; draftImage?: unknown; draftImages?: unknown; draftImageIds?: unknown; draftMentions?: unknown; draftVideo?: unknown; draftVideoId?: unknown; omniRefs?: unknown; omniRefIds?: unknown };
    delete out.result; delete out.draftImage; delete out.draftImages; delete out.draftImageIds; delete out.draftMentions; delete out.draftVideo; delete out.draftVideoId; delete out.omniRefs; delete out.omniRefIds;
    if (out.type === 'image') { delete out.results; delete out.activeResultIndex; delete out.batchFailures; }
    if (out.type === 'chat') { out.messages = []; out.systemOpen = false; }
    return out;
  });
}

export function saveGraph(doc: GraphDoc): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: GRAPH_VERSION, name: doc.name, nodes: serializeNodes(doc.nodes), edges: doc.edges, groups: doc.groups || [] }));
    return true;
  } catch (_) {
    return false;
  }
}

function normalizeRun(run: any): RunInfo {
  if (!run || typeof run !== 'object') return freshRun();
  const status: RunStatus = run.status === 'success' || run.status === 'error' ? run.status : 'idle';
  return {
    status,
    elapsed: typeof run.elapsed === 'number' ? run.elapsed : undefined,
    statusText: typeof run.statusText === 'string' ? run.statusText : undefined,
    taskId: typeof run.taskId === 'string' ? run.taskId : undefined,
    tokens: typeof run.tokens === 'number' ? run.tokens : undefined,
    error: typeof run.error === 'string' ? run.error : undefined,
    progress: typeof run.progress === 'number' ? run.progress : undefined,
    stageCode: typeof run.stageCode === 'string' ? run.stageCode : undefined,
    stageLabel: typeof run.stageLabel === 'string' ? run.stageLabel : undefined,
    attachProbe: run.attachProbe && typeof run.attachProbe === 'object' && run.attachProbe.schema === 'muse.attach-probe.v1' ? run.attachProbe : undefined,
  };
}

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
function safeColor(value: any): string | undefined {
  return typeof value === 'string' && HEX_COLOR.test(value) ? value.toLowerCase() : undefined;
}

function sanitizeMentions(value: any): PromptMention[] {
  if (!Array.isArray(value)) return [];
  const out: PromptMention[] = [];
  for (const raw of value.slice(0, 40)) {
    if (!raw || typeof raw !== 'object') continue;
    const label = typeof raw.label === 'string' ? raw.label.replace(/[\r\n\t]+/g, ' ').trim() : '';
    if (!label.startsWith('@') || label.length < 2 || label.length > 110) continue;
    if (typeof raw.assetId !== 'string' || !/^[A-Za-z0-9_-]{3,80}$/.test(raw.assetId)) continue;
    if (raw.kind !== 'image' && raw.kind !== 'video') continue;
    if (out.some((m) => m.label === label || m.assetId === raw.assetId)) continue;
    out.push({ label, assetId: raw.assetId, kind: raw.kind, name: typeof raw.name === 'string' ? raw.name.slice(0, 160) : '' });
  }
  return out;
}

/** Validate + migrate any v1/v2 graph document (localStorage autosave or imported workflow file). Never trusts external JSON. */
export function normalizeGraphData(data: any): GraphDoc | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (data.version !== 1 && data.version !== 2) return null;
  if (!Array.isArray(data.nodes) || !Array.isArray(data.edges)) return null;
  if (data.format !== undefined && data.format !== EXPORT_FORMAT) return null;
  const nodes: CanvasNode[] = [];
  const validTypes = new Set<CanvasNodeType>(LIBRARY_ORDER);
  for (const rawNode of data.nodes.slice(0, 2000)) {
    if (!rawNode || typeof rawNode !== 'object' || typeof rawNode.id !== 'string' || !validTypes.has(rawNode.type)) continue;
    if (nodes.some((n) => n.id === rawNode.id)) continue;
    const x = Number(rawNode.x); const y = Number(rawNode.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const defaults = createNode(rawNode.type, x, y) as any;
    const merged = { ...defaults, ...rawNode, id: rawNode.id, x, y, run: normalizeRun(rawNode.run) } as CanvasNode & { label?: any; color?: any };
    if (typeof merged.label === 'string' && merged.label.trim()) merged.label = merged.label.trim().slice(0, 40); else delete merged.label;
    const color = safeColor(merged.color); if (color) merged.color = color; else delete merged.color;
    if (merged.type === 'prompt') {
      if (typeof merged.text !== 'string') merged.text = '';
      const mentions = sanitizeMentions(merged.mentions);
      if (mentions.length) merged.mentions = mentions; else delete merged.mentions;
    }
    if (merged.type === 'chat') {
      merged.messages = Array.isArray(merged.messages)
        ? merged.messages.filter((m: any) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string').map((m: any) => ({ role: m.role, content: m.content, meta: typeof m.meta === 'string' ? m.meta : undefined, error: m.error === true ? true : undefined, streaming: false }))
        : [];
      merged.draft = typeof merged.draft === 'string' ? merged.draft : '';
      merged.system = typeof merged.system === 'string' ? merged.system : '';
      merged.systemOpen = merged.systemOpen === true;
      merged.stream = merged.stream !== false;
      merged.model = typeof merged.model === 'string' && merged.model ? merged.model : defaults.model;
    }
      if (merged.type === 'image' || merged.type === 'video') {
      if (typeof merged.draftPrompt !== 'string') merged.draftPrompt = '';
      if (merged.run.status !== 'success') {
        delete merged.result;
        if (merged.type === 'image') { delete merged.results; delete merged.activeResultIndex; delete merged.batchFailures; }
      }
      if (merged.draftImage && (typeof merged.draftImage !== 'object' || typeof merged.draftImage.dataUrl !== 'string' || !merged.draftImage.dataUrl.startsWith('data:image/'))) delete merged.draftImage;
    }
    if (merged.type === 'image') {
      merged.cleanOutput = merged.cleanOutput !== false;
      // Multi-image references: validate runtime data URLs, migrate legacy single draftImage, persist ids only.
      const imgRuntime: RefAsset[] = [];
      const acceptImage = (raw: any) => {
        if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !/^[A-Za-z0-9_-]{3,80}$/.test(raw.id) || typeof raw.dataUrl !== 'string') return;
        if (!/^data:image\/(jpeg|png|webp|gif|avif|heic|heif);base64,/.test(raw.dataUrl) || raw.dataUrl.length > 60 * 1024 * 1024) return;
        if (imgRuntime.some((r) => r.id === raw.id)) return;
        imgRuntime.push({ id: raw.id, name: typeof raw.name === 'string' ? raw.name.slice(0, 160) : 'image', size: Number(raw.size) || 0, mime: typeof raw.mime === 'string' ? raw.mime : '', dataUrl: raw.dataUrl });
      };
      if (merged.draftImage && typeof merged.draftImage === 'object') acceptImage(merged.draftImage);
      if (Array.isArray(merged.draftImages)) for (const raw of (merged.draftImages as any[]).slice(0, 10)) acceptImage(raw);
      delete merged.draftImage;
      const rawImgIds = Array.isArray(merged.draftImageIds) ? merged.draftImageIds : [];
      const imgIds: string[] = [];
      for (const id of [...imgRuntime.map((r) => r.id), ...rawImgIds]) {
        if (typeof id === 'string' && /^[A-Za-z0-9_-]{3,80}$/.test(id) && !imgIds.includes(id)) imgIds.push(id);
        if (imgIds.length >= 10) break;
      }
      if (imgRuntime.length) merged.draftImages = imgRuntime.slice(0, 10); else delete merged.draftImages;
      if (imgIds.length) merged.draftImageIds = imgIds; else delete merged.draftImageIds;
      const imgMentions = sanitizeMentions(merged.draftMentions);
      if (imgMentions.length) merged.draftMentions = imgMentions; else delete merged.draftMentions;
      if (!IMAGE_MODELS.some((m) => m.value === merged.model)) merged.model = defaults.model;
      // Legacy saved nodes had no resolution: migrate them to the high-quality default rather than
      // silently keeping the old low preset. "original" is only meaningful for reference editing.
      if (!IMAGE_RESOLUTION_VALUES.includes(merged.resolution) || (merged.mode === 'generate' && merged.resolution === 'original')) merged.resolution = defaults.resolution;
      for (const key of ['customWidth', 'customHeight'] as const) {
        const n = Number(merged[key]);
        merged[key] = Number.isInteger(n) && n >= 16 && n <= 8192 ? String(n) : defaults[key];
      }
      const count = Number(rawNode.batchCount ?? merged.batchCount);
      merged.batchCount = Number.isInteger(count) && count >= 1 && count <= 8 ? count : 1;
      if (Array.isArray(merged.results)) {
        merged.results = merged.results
          .filter((r: any) => r && typeof r === 'object' && typeof r.url === 'string' && r.url.startsWith('/v1/media/'))
          .map((r: any, i: number) => ({ ...r, batchIndex: Number.isInteger(r.batchIndex) && r.batchIndex >= 0 ? r.batchIndex : i }));
        if (!merged.results.length) delete merged.results;
      } else delete merged.results;
      if (merged.results) {
        const active = Number(merged.activeResultIndex);
        merged.activeResultIndex = merged.results.some((r: ImageResult) => r.batchIndex === active) ? active : merged.results[0].batchIndex;
        merged.result = merged.results.find((r: ImageResult) => r.batchIndex === merged.activeResultIndex) || merged.results[0];
      } else delete merged.activeResultIndex;
      if (Array.isArray(merged.batchFailures)) {
        merged.batchFailures = merged.batchFailures.filter((f: any) => f && Number.isInteger(f.index) && f.index >= 0).map((f: any) => ({ index: f.index, error: String(f.error || '生成失败').slice(0, 300) }));
        if (!merged.batchFailures.length) delete merged.batchFailures;
      } else delete merged.batchFailures;
    }
    if (merged.type === 'asset') {
      const valid = (a: any) => a && typeof a === 'object' && typeof a.id === 'string' && /^[A-Za-z0-9_-]{3,80}$/.test(a.id) && typeof a.dataUrl === 'string' && a.dataUrl.startsWith('data:image/') && a.dataUrl.length <= 60 * 1024 * 1024;
      const out: RefAsset[] = [];
      for (const a of [...(Array.isArray(merged.assets) ? merged.assets : []), ...(valid(merged.asset) ? [merged.asset] : [])]) {
        if (valid(a) && !out.some((r) => r.id === a.id) && out.length < 10) out.push({ id: a.id, name: typeof a.name === 'string' ? a.name.slice(0, 160) : 'image', size: Number(a.size) || 0, mime: typeof a.mime === 'string' ? a.mime : '', dataUrl: a.dataUrl });
      }
      if (out.length) { merged.assets = out; merged.asset = out[0]; } else { delete merged.assets; delete merged.asset; }
    }
    if (merged.type === 'videoAsset') {
      const cached = merged.draftVideo;
      if (cached && typeof cached === 'object' && typeof cached.dataUrl === 'string'
          && /^data:video\/(mp4|quicktime|webm|3gpp);base64,/.test(cached.dataUrl) && cached.dataUrl.length <= 60 * 1024 * 1024) {
        merged.draftVideoId = typeof cached.id === 'string' && cached.id ? cached.id.slice(0, 80) : merged.draftVideoId;
      } else {
        delete merged.draftVideo;
      }
      if (typeof merged.draftVideoId !== 'string' || !/^[A-Za-z0-9_-]{3,80}$/.test(merged.draftVideoId)) delete merged.draftVideoId;
    }
    if (merged.type === 'video') {
      if (!['text', 'image', 'video', 'omni'].includes(merged.mode)) merged.mode = 'text';
      merged.videoAction = merged.videoAction === 'extend' ? 'extend' : 'edit';
      if (!VIDEO_MODELS.some((m) => m.value === merged.model)) merged.model = defaults.model;
      if (!VIDEO_IMAGE_RATIOS.includes(merged.size)) merged.size = defaults.size;
      if (!VIDEO_DURATIONS.includes(String(merged.duration))) merged.duration = defaults.duration;
      const cached = merged.draftVideo;
      if (cached && typeof cached === 'object' && typeof cached.dataUrl === 'string'
          && /^data:video\/(mp4|quicktime|webm|3gpp);base64,/.test(cached.dataUrl) && cached.dataUrl.length <= 60 * 1024 * 1024) {
        merged.draftVideoId = typeof cached.id === 'string' && cached.id ? cached.id.slice(0, 80) : merged.draftVideoId;
      } else {
        delete merged.draftVideo;
      }
      if (typeof merged.draftVideoId !== 'string' || !/^[A-Za-z0-9_-]{3,80}$/.test(merged.draftVideoId)) delete merged.draftVideoId;
      // 全能参考多素材：运行时数组需逐项校验 MIME/size；自动保存只有 id 列表，由 IndexedDB 回填。
      const omniRuntime: RefAsset[] = [];
      if (Array.isArray(merged.omniRefs)) {
        for (const raw of (merged.omniRefs as any[]).slice(0, OMNI_MAX_REFS)) {
          if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !/^[A-Za-z0-9_-]{3,80}$/.test(raw.id) || typeof raw.dataUrl !== 'string') continue;
          if (!/^data:(image\/|video\/(mp4|quicktime|webm|3gpp);base64,)/.test(raw.dataUrl) || raw.dataUrl.length > 60 * 1024 * 1024) continue;
          if (omniRuntime.some((r) => r.id === raw.id)) continue;
          omniRuntime.push({ id: raw.id, name: typeof raw.name === 'string' ? raw.name.slice(0, 160) : 'reference', size: Number(raw.size) || 0, mime: typeof raw.mime === 'string' ? raw.mime : '', dataUrl: raw.dataUrl });
        }
      }
      const rawOmniIds = Array.isArray(merged.omniRefIds) ? merged.omniRefIds : [];
      const omniIds: string[] = [];
      for (const id of [...(omniRuntime.length ? omniRuntime.map((r) => r.id) : []), ...rawOmniIds]) {
        if (typeof id === 'string' && /^[A-Za-z0-9_-]{3,80}$/.test(id) && !omniIds.includes(id)) omniIds.push(id);
        if (omniIds.length >= OMNI_MAX_REFS) break;
      }
      if (omniRuntime.length) merged.omniRefs = omniRuntime; else delete merged.omniRefs;
      if (omniIds.length) merged.omniRefIds = omniIds; else delete merged.omniRefIds;
      const draftMentions = sanitizeMentions(merged.draftMentions);
      if (draftMentions.length) merged.draftMentions = draftMentions; else delete merged.draftMentions;
    }
    nodes.push(merged);
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges: CanvasEdge[] = [];
  for (const rawEdge of data.edges.slice(0, 5000)) {
    if (!rawEdge || typeof rawEdge.id !== 'string' || !rawEdge.from || !rawEdge.to) continue;
    if (typeof rawEdge.from.node !== 'string' || typeof rawEdge.from.port !== 'string' || typeof rawEdge.to.node !== 'string' || typeof rawEdge.to.port !== 'string') continue;
    if (rawEdge.type !== 'text' && rawEdge.type !== 'image' && rawEdge.type !== 'video') continue;
    const fromNode = byId.get(rawEdge.from.node); const toNode = byId.get(rawEdge.to.node);
    if (!fromNode || !toNode || fromNode.id === toNode.id) continue;
    const outPort = PORTS[fromNode.type].outputs.find((p) => p.id === rawEdge.from.port && p.type === rawEdge.type);
    const inPort = PORTS[toNode.type].inputs.find((p) => p.id === rawEdge.to.port && p.type === rawEdge.type);
    if (!outPort || !inPort) continue;
    if (edges.some((e) => e.to.node === rawEdge.to.node && e.to.port === rawEdge.to.port)) continue;
    if (edges.some((e) => e.id === rawEdge.id)) continue;
    edges.push({ id: rawEdge.id, from: { node: rawEdge.from.node, port: rawEdge.from.port }, to: { node: rawEdge.to.node, port: rawEdge.to.port }, type: rawEdge.type });
  }
  const groups: CanvasGroup[] = [];
  if (Array.isArray(data.groups)) {
    for (const rawGroup of data.groups.slice(0, 500)) {
      if (!rawGroup || typeof rawGroup !== 'object' || typeof rawGroup.id !== 'string' || groups.some((g) => g.id === rawGroup.id)) continue;
      const x = Number(rawGroup.x); const y = Number(rawGroup.y); const width = Number(rawGroup.width); const height = Number(rawGroup.height);
      if (![x, y, width, height].every(Number.isFinite) || width < GROUP_MIN_W || height < GROUP_MIN_H) continue;
      if (width > 20000 || height > 20000) continue;
      const title = typeof rawGroup.title === 'string' && rawGroup.title.trim() ? rawGroup.title.trim().slice(0, 80) : '分组';
      groups.push({ id: rawGroup.id, title, x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height), color: safeColor(rawGroup.color) || GROUP_COLOR_PRESETS[groups.length % GROUP_COLOR_PRESETS.length].value });
    }
  }
  return { version: GRAPH_VERSION, name: typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 80) : '未命名画布', nodes, edges, groups };
}

export function loadGraph(): GraphDoc | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return normalizeGraphData(JSON.parse(raw));
  } catch (_) {
    return null;
  }
}

export function exportWorkflowText(doc: GraphDoc): string {
  const payload = {
    format: EXPORT_FORMAT, version: GRAPH_VERSION, exportedAt: new Date().toISOString(), app: 'Muse2API Studio',
    name: doc.name, nodes: nodesForExport(doc.nodes), edges: doc.edges, groups: doc.groups || [],
  };
  return JSON.stringify(payload, null, 2);
}

export interface ImportResult { ok: boolean; doc?: GraphDoc; error?: string; }

export function parseWorkflowText(text: string): ImportResult {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: '文件内容为空' };
  let data: any;
  try { data = JSON.parse(text); } catch (_) { return { ok: false, error: '不是有效的 JSON 文件，请选择由「导出」生成的 .json 工作流' }; }
  if (!data || typeof data !== 'object') return { ok: false, error: '文件不是有效的 Muse2API 工作流' };
  if (data.format !== undefined && data.format !== EXPORT_FORMAT) return { ok: false, error: '文件格式不受支持：不是 Muse2API Flow Canvas 工作流' };
  if (data.version !== 1 && data.version !== 2) return { ok: false, error: '工作流版本不受支持（需要 version 1 或 2）' };
  const doc = normalizeGraphData(data);
  if (!doc) return { ok: false, error: '工作流内容校验失败：需要合法的 nodes / edges 数据结构' };
  return { ok: true, doc };
}

export function edgePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = x2 - x1;
  const bend = Math.max(46, Math.min(220, Math.abs(dx) * 0.46));
  // Forward links use a clean horizontal-tangent S curve. Backwards loops bow out on both sides
  // so a link that points left still visibly leaves the output and arrives at the input.
  if (dx >= 0) return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
  const bow = Math.max(64, Math.min(180, -dx * 0.32));
  return `M ${x1} ${y1} C ${x1 + bow} ${y1}, ${x2 - bow} ${y2}, ${x2} ${y2}`;
}

export function edgeMidpoint(x1: number, y1: number, x2: number, y2: number): { x: number; y: number } {
  const dx = x2 - x1;
  const bend = dx >= 0 ? Math.max(46, Math.min(220, Math.abs(dx) * 0.46)) : Math.max(64, Math.min(180, -dx * 0.32));
  const p1x = x1 + bend; const p2x = x2 - bend;
  return { x: 0.125 * x1 + 0.375 * p1x + 0.375 * p2x + 0.125 * x2, y: 0.5 * y1 + 0.5 * y2 };
}
