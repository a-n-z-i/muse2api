import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, CheckCircle2, ChevronDown, CircuitBoard, Clapperboard, Copy, Download, Eye, FileUp, Film, FolderPlus, GitFork, Hand,
  Image as ImageIcon, ImagePlus, Layers, LoaderCircle, MessageSquareText, MousePointer2, PanelLeftClose, PanelLeftOpen,
  Play, Plus, Scan, Search, Sparkles, Trash2, Type, Undo2, Ungroup, Redo2, Workflow, X, ZoomIn, ZoomOut,
} from 'lucide-react';
import { api, apiStream, desktop, getRuntimeBase, isDemoMode, mediaUrl } from '../lib/bridge';
import { createSseParser } from '../lib/sse';
import { useNotify } from '../components/ToastProvider';
import { ConfirmDialog } from '../components/ui';
import {
  MAX_REFERENCE_IMAGES, MAX_REFERENCE_TOTAL_BYTES, cacheReferenceAsset, cacheVideoAsset, pruneCachedVideoAssets,
  readCachedReferenceAsset, readCachedVideoAsset, readImageAsset, readVideoAsset,
} from '../canvas/assets';
import { CanvasNodeView, type NodeInputStates } from '../canvas/CanvasNode';
import { CanvasGroupView } from '../canvas/CanvasGroup';
import { activePromptMentions, collectMentionAssets, relinkPromptMentions, resolvePromptMentionsLenient } from '../canvas/mentions';
import '../styles/canvas.css';
import {
  EXPORT_FORMAT, GRAPH_VERSION, GROUP_COLOR_PRESETS, GROUP_MIN_H, GROUP_MIN_W, LIBRARY_ORDER, MAX_UNDO_STEPS,
  NODE_COLOR_PRESETS, NODE_META, NODE_WIDTH, PORTS, RUNNABLE_TYPES, STORAGE_KEY, TEMPLATES, canConnect, connectEdges,
  createGroupFromRect, createNode, createTemplate, duplicateNode, edgeMidpoint, edgePath, exportWorkflowText, freshRun,
  loadGraph, newId, nodeLabel, nodesInGroup, outputValue, outputValues, parseWorkflowText, saveGraph, topoOrder,
  type CanvasEdge, type CanvasGroup, type CanvasNode, type CanvasNodeType, type ChatMessage, type ChatNode, type GraphDoc,
  type ImageNode, type PortType, type PromptMention, type PromptNode, type RefAsset, type RunInfo, type TemplateId, type VideoNode,
} from '../canvas/model';

interface ViewState { x: number; y: number; zoom: number; }
interface PortPos { x: number; y: number; }
interface Connecting {
  /** Source OUTPUT port the preview wire is anchored to (for both fresh links and re-routed existing links). */
  node: string; port: string; type: PortType;
  mode: 'new' | 'reconnect';
  detached?: CanvasEdge;
  before?: Snapshot;
}
interface Snapshot { nodes: CanvasNode[]; edges: CanvasEdge[]; groups: CanvasGroup[]; name: string; }
interface ClipSelection { nodes: CanvasNode[]; edges: CanvasEdge[]; }
interface Marquee { x: number; y: number; w: number; h: number; }
interface QuickAdd { sx: number; sy: number; wx: number; wy: number; }
type SaveState = 'saved' | 'saving' | 'limited';
type CanvasMode = 'select' | 'hand';

const LIB_ICONS: Record<CanvasNodeType, typeof Type> = {
  prompt: Type, asset: ImagePlus, videoAsset: Film, chat: MessageSquareText, image: ImageIcon, video: Clapperboard, preview: Eye,
};
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;
const MAX_IMPORT_BYTES = 180 * 1024 * 1024;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

function loadBoot(): GraphDoc {
  return loadGraph() || createTemplate('pipeline');
}

function samePorts(a: Record<string, PortPos>, b: Record<string, PortPos>): boolean {
  const ak = Object.keys(a); const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  for (const k of ak) {
    if (!b[k] || Math.abs(a[k].x - b[k].x) > 0.05 || Math.abs(a[k].y - b[k].y) > 0.05) return false;
  }
  return true;
}

export function CanvasPage() {
  const notify = useNotify();
  const qc = useQueryClient();
  const bootRef = useRef<GraphDoc | null>(null);
  if (!bootRef.current) bootRef.current = loadBoot();
  const boot = bootRef.current;

  const [nodes, setNodesState] = useState<CanvasNode[]>(boot.nodes);
  const [edges, setEdgesState] = useState<CanvasEdge[]>(boot.edges);
  const [groups, setGroupsState] = useState<CanvasGroup[]>(boot.groups || []);
  const [workflowName, setWorkflowName] = useState(boot.name);
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const groupsRef = useRef(groups);
  const workflowNameRef = useRef(workflowName);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const selectedIdsRef = useRef(selectedNodeIds);
  selectedIdsRef.current = selectedNodeIds;
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [view, setViewState] = useState<ViewState>({ x: 250, y: 28, zoom: 0.92 });
  const viewRef = useRef(view);
  const [portPositions, setPortPositions] = useState<Record<string, PortPos>>({});
  const portPositionsRef = useRef(portPositions);
  portPositionsRef.current = portPositions;
  const [connecting, setConnecting] = useState<Connecting | null>(null);
  const connectingRef = useRef(connecting);
  connectingRef.current = connecting;
  const [connectCursor, setConnectCursor] = useState<PortPos>({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const [canvasMode, setCanvasMode] = useState<CanvasMode>('select');
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const spaceRef = useRef(false);
  const [marquee, setMarquee] = useState<Marquee | null>(null);
  const marqueeRef = useRef<{ sx: number; sy: number; cx: number; cy: number; additive: boolean } | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(() => (typeof window === 'undefined' ? true : window.innerWidth > 1160));
  const libraryUserToggledRef = useRef(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [pendingTemplate, setPendingTemplate] = useState<TemplateId | null>(null);
  const [pendingImport, setPendingImport] = useState<GraphDoc | null>(null);
  const [quickAdd, setQuickAdd] = useState<QuickAdd | null>(null);
  const [quickQuery, setQuickQuery] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [now, setNow] = useState(() => Date.now());
  const [workflowRunning, setWorkflowRunning] = useState(false);
  const workflowRunningRef = useRef(false);
  const [fitTick, setFitTick] = useState(0);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const dragNodeRef = useRef<{ ids: string[]; sx: number; sy: number; origins: Record<string, { x: number; y: number }>; moved: boolean; snapshot: Snapshot } | null>(null);
  const dragGroupRef = useRef<{ id: string; sx: number; sy: number; ox: number; oy: number; ow: number; oh: number; origins: Record<string, { x: number; y: number }>; moved: boolean; snapshot: Snapshot; mode: 'move' | 'resize' } | null>(null);
  const panRef = useRef<{ sx: number; sy: number; vx: number; vy: number } | null>(null);
  const mountedRef = useRef(true);
  const pastRef = useRef<Snapshot[]>([]);
  const futureRef = useRef<Snapshot[]>([]);
  const [, bumpHistory] = useState(0);
  const clipboardRef = useRef<ClipSelection | null>(null);
  const pasteCountRef = useRef(0);
  const nodeHeightsRef = useRef<Record<string, number>>({});
  const lastCoalesceRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });

  /* ------------------------------ state commits ------------------------------ */

  const commitNodes = useCallback((nextOrUpdater: CanvasNode[] | ((prev: CanvasNode[]) => CanvasNode[])) => {
    const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(nodesRef.current) : nextOrUpdater;
    nodesRef.current = next;
    setNodesState(next);
  }, []);
  const commitEdges = useCallback((nextOrUpdater: CanvasEdge[] | ((prev: CanvasEdge[]) => CanvasEdge[])) => {
    const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(edgesRef.current) : nextOrUpdater;
    edgesRef.current = next;
    setEdgesState(next);
  }, []);
  const commitGroups = useCallback((nextOrUpdater: CanvasGroup[] | ((prev: CanvasGroup[]) => CanvasGroup[])) => {
    const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(groupsRef.current) : nextOrUpdater;
    groupsRef.current = next;
    setGroupsState(next);
  }, []);
  const commitName = useCallback((name: string) => { workflowNameRef.current = name; setWorkflowName(name); }, []);
  const applyView = useCallback((nextOrUpdater: ViewState | ((prev: ViewState) => ViewState)) => {
    const next = typeof nextOrUpdater === 'function' ? nextOrUpdater(viewRef.current) : nextOrUpdater;
    viewRef.current = next;
    setViewState(next);
  }, []);

  /* ------------------------------ undo / redo history ------------------------------ */

  // State updates are immutable, so snapshots can safely share unchanged node objects by reference.
  const takeSnapshot = useCallback((): Snapshot => ({ nodes: nodesRef.current, edges: edgesRef.current, groups: groupsRef.current, name: workflowNameRef.current }), []);
  const restoreSnapshot = useCallback((s: Snapshot) => {
    nodesRef.current = s.nodes; setNodesState(s.nodes);
    edgesRef.current = s.edges; setEdgesState(s.edges);
    groupsRef.current = s.groups; setGroupsState(s.groups);
    workflowNameRef.current = s.name; setWorkflowName(s.name);
  }, []);
  const pushPast = useCallback((snapshot?: Snapshot) => {
    pastRef.current.push(snapshot || takeSnapshot());
    if (pastRef.current.length > MAX_UNDO_STEPS) pastRef.current.shift();
    futureRef.current = [];
    lastCoalesceRef.current = { key: '', at: 0 };
    bumpHistory((v) => v + 1);
  }, [takeSnapshot]);
  const respondToHistory = useCallback(() => {
    const liveNodes = new Set(nodesRef.current.map((n) => n.id));
    const liveGroups = new Set(groupsRef.current.map((g) => g.id));
    setSelectedNodeIds((prev) => prev.filter((id) => liveNodes.has(id)));
    setSelectedGroupId((prev) => (prev && liveGroups.has(prev) ? prev : null));
    setSelectedEdgeId((prev) => (prev && edgesRef.current.some((e) => e.id === prev) ? prev : null));
    setConnecting(null); setTemplateOpen(false); setQuickAdd(null); setPendingTemplate(null); setPendingImport(null);
    bumpHistory((v) => v + 1);
  }, []);
  const undo = useCallback(() => {
    if (workflowRunningRef.current || nodesRef.current.some((n) => n.run.status === 'running')) { notify('正在运行，暂不能撤销', 'info', '等待当前节点结束后再撤销，避免打断生成任务'); return; }
    const prev = pastRef.current.pop(); if (!prev) return;
    futureRef.current.push(takeSnapshot());
    restoreSnapshot(prev); respondToHistory();
  }, [notify, restoreSnapshot, respondToHistory, takeSnapshot]);
  const redo = useCallback(() => {
    if (workflowRunningRef.current || nodesRef.current.some((n) => n.run.status === 'running')) { notify('正在运行，暂不能重做', 'info', '等待当前节点结束后再重做'); return; }
    const next = futureRef.current.pop(); if (!next) return;
    pastRef.current.push(takeSnapshot());
    restoreSnapshot(next); respondToHistory();
  }, [notify, restoreSnapshot, respondToHistory, takeSnapshot]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      dragNodeRef.current = null;
      document.body.classList.remove('canvas-node-dragging');
    };
  }, []);

  // The node library is docked in the layout (never over the canvas). At narrow desktop widths it folds
  // to an icon rail automatically until the user makes an explicit choice in this session.
  useEffect(() => {
    const onResize = () => { if (!libraryUserToggledRef.current) setLibraryOpen(window.innerWidth > 1160); };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!nodes.some((n) => n.run.status === 'running')) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 400);
    return () => window.clearInterval(timer);
  }, [nodes]);

  /* ------------------------------ persistence ------------------------------ */

  useEffect(() => {
    setSaveState('saving');
    const timer = window.setTimeout(() => {
      const ok = saveGraph({ version: GRAPH_VERSION, name: workflowName, nodes: nodesRef.current, edges: edgesRef.current, groups: groupsRef.current });
      setSaveState(ok ? 'saved' : 'limited');
    }, 450);
    return () => window.clearTimeout(timer);
  }, [nodes, edges, groups, workflowName]);

  /* ------------------------------ viewport ------------------------------ */

  const zoomAt = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const stage = stageRef.current; if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const px = clientX !== undefined ? clientX - rect.left : rect.width / 2;
    const py = clientY !== undefined ? clientY - rect.top : rect.height / 2;
    const v = viewRef.current;
    const z = clampZoom(v.zoom * factor);
    if (z === v.zoom) return;
    const wx = (px - v.x) / v.zoom; const wy = (py - v.y) / v.zoom;
    applyView({ x: px - wx * z, y: py - wy * z, zoom: z });
  }, [applyView]);

  const fitView = useCallback(() => {
    const stage = stageRef.current; if (!stage) return;
    const ns = nodesRef.current;
    const gs = groupsRef.current;
    const sw = stage.clientWidth; const sh = stage.clientHeight;
    if (!ns.length && !gs.length) { applyView({ x: Math.round(sw * 0.5), y: 76, zoom: 1 }); return; }
    let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
    for (const n of ns) {
      const el = stage.querySelector<HTMLElement>(`.canvas-node[data-node-id="${n.id}"]`);
      const w = el?.offsetWidth || NODE_WIDTH; const h = el?.offsetHeight || 280;
      minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + w); maxY = Math.max(maxY, n.y + h);
    }
    for (const g of gs) {
      minX = Math.min(minX, g.x); minY = Math.min(minY, g.y);
      maxX = Math.max(maxX, g.x + g.width); maxY = Math.max(maxY, g.y + g.height);
    }
    const bw = Math.max(1, maxX - minX); const bh = Math.max(1, maxY - minY);
    // The stage is the real uncovered canvas, so framing only has to respect slim visual padding.
    const padLeft = 22; const padRight = 22; const padTop = 24; const padBottom = 60;
    const availW = Math.max(160, sw - padLeft - padRight);
    const availH = Math.max(160, sh - padTop - padBottom);
    const zoom = Math.min(availW / bw, availH / bh, 1.02);
    const x = padLeft + (availW - bw * zoom) / 2 - minX * zoom;
    const y = padTop + (availH - bh * zoom) / 2 - minY * zoom;
    applyView({ x: Math.round(x), y: Math.round(y), zoom: Math.round(zoom * 1000) / 1000 });
  }, [applyView]);

  // First paint, dock toggle and explicit template loads: wait one frame so node heights are measurable.
  useEffect(() => {
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => fitView()));
    return () => cancelAnimationFrame(raf);
  }, [fitView, fitTick, libraryOpen]);

  useEffect(() => {
    const el = stageRef.current; if (!el) return undefined;
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      if (!e.ctrlKey && target?.closest('.canvas-ui, .c-chat-thread, .c-textarea, .c-result, select')) return;
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-delta * 0.0014), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  useLayoutEffect(() => {
    const stage = stageRef.current; if (!stage) return;
    const sr = stage.getBoundingClientRect(); const v = viewRef.current;
    const next: Record<string, PortPos> = {};
    stage.querySelectorAll<HTMLElement>('[data-port-key]').forEach((el) => {
      const key = el.dataset.portKey; if (!key) return;
      const r = el.getBoundingClientRect();
      next[key] = {
        x: Math.round(((r.left + r.width / 2 - sr.left - v.x) / v.zoom) * 100) / 100,
        y: Math.round(((r.top + r.height / 2 - sr.top - v.y) / v.zoom) * 100) / 100,
      };
    });
    const heights: Record<string, number> = {};
    stage.querySelectorAll<HTMLElement>('.canvas-node[data-node-id]').forEach((el) => { const id = el.dataset.nodeId; if (id) heights[id] = el.offsetHeight; });
    nodeHeightsRef.current = heights;
    setPortPositions((prev) => (samePorts(prev, next) ? prev : next));
  }, [nodes, edges, groups, view, libraryOpen]);

  /* ------------------------------ input resolution ------------------------------ */

  const inputStates = useMemo(() => {
    const map: Record<string, NodeInputStates> = {};
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const node of nodes) {
      const state: NodeInputStates = {};
      for (const p of PORTS[node.type].inputs) {
        const edge = edges.find((e) => e.to.node === node.id && e.to.port === p.id);
        if (!edge) continue;
        const src = byId.get(edge.from.node);
        state[p.id] = {
          connected: true,
          value: src ? outputValue(src, edge.from.port) : '',
          values: src ? outputValues(src, edge.from.port) : [],
          sourceLabel: src ? nodeLabel(src, nodes) : '未知节点',
          sourceType: src?.type,
          status: src?.run.status,
        };
      }
      map[node.id] = state;
    }
    return map;
  }, [nodes, edges]);

  /* ------------------------------ node actions ------------------------------ */

  const updateNode = useCallback((id: string, patch: Record<string, unknown> | ((n: CanvasNode) => Record<string, unknown>), options?: { coalesce?: string }) => {
    const target = nodesRef.current.find((n) => n.id === id);
    if (!target) return;
    const p = typeof patch === 'function' ? patch(target) : patch;
    // Typing bursts (same field within 700ms) collapse into one undo step; distinct controls get their own.
    const key = options?.coalesce || `patch:${id}:${Object.keys(p).sort().join(',')}`;
    const at = Date.now();
    const last = lastCoalesceRef.current;
    if (!(last.key === key && at - last.at < 700)) pushPast();
    lastCoalesceRef.current = { key, at };
    commitNodes((prev) => prev.map((n) => (n.id === id ? ({ ...n, ...p } as CanvasNode) : n)));
  }, [commitNodes, pushPast]);

  const deleteNodes = useCallback((ids: string[]) => {
    if (!ids.length) return;
    const idSet = new Set(ids);
    const live = nodesRef.current.filter((n) => idSet.has(n.id));
    if (!live.length) return;
    pushPast();
    if (dragNodeRef.current && dragNodeRef.current.ids.some((id) => idSet.has(id))) { dragNodeRef.current = null; document.body.classList.remove('canvas-node-dragging'); }
    commitNodes((prev) => prev.filter((n) => !idSet.has(n.id)));
    commitEdges((prev) => prev.filter((e) => !idSet.has(e.from.node) && !idSet.has(e.to.node)));
    setSelectedNodeIds((prev) => prev.filter((id) => !idSet.has(id)));
    setSelectedEdgeId((prev) => (prev && edgesRef.current.some((e) => e.id === prev) ? prev : null));
    setSelectedGroupId(null);
  }, [commitEdges, commitNodes, pushPast]);

  const deleteNode = useCallback((id: string) => deleteNodes([id]), [deleteNodes]);

  const duplicateNodes = useCallback((ids: string[]): string[] => {
    const idSet = new Set(ids);
    const originals = nodesRef.current.filter((n) => idSet.has(n.id));
    if (!originals.length) return [];
    pushPast();
    let dx = 40; let dy = 42; let guard = 0;
    while (guard < 14 && originals.some((n) => nodesRef.current.some((m) => Math.abs(m.x - (n.x + dx)) < 16 && Math.abs(m.y - (n.y + dy)) < 16))) { dx += 34; dy += 34; guard += 1; }
    const mapping = new Map<string, string>();
    const copies = originals.map((n) => { const c = duplicateNode(n, n.x + dx, n.y + dy); mapping.set(n.id, c.id); return c; });
    const internal = edgesRef.current.filter((e) => mapping.has(e.from.node) && mapping.has(e.to.node)).map((e) => ({
      ...e, id: newId('e'), from: { node: mapping.get(e.from.node)!, port: e.from.port }, to: { node: mapping.get(e.to.node)!, port: e.to.port },
    }));
    commitNodes((prev) => [...prev, ...copies]);
    if (internal.length) commitEdges((prev) => [...prev, ...internal]);
    setSelectedNodeIds(copies.map((c) => c.id)); setSelectedGroupId(null); setSelectedEdgeId(null); setQuickAdd(null);
    return copies.map((c) => c.id);
  }, [commitEdges, commitNodes, pushPast]);
  const duplicateNodeById = useCallback((id: string) => { duplicateNodes([id]); }, [duplicateNodes]);

  const addNode = useCallback((type: CanvasNodeType, drop?: { x: number; y: number }) => {
    const stage = stageRef.current; if (!stage) return;
    const v = viewRef.current;
    const existing = nodesRef.current;
    let wx: number; let wy: number;
    if (drop) {
      wx = drop.x - NODE_WIDTH / 2; wy = drop.y - 70;
    } else if (!existing.length) {
      wx = (stage.clientWidth * 0.5 - v.x) / v.zoom - NODE_WIDTH / 2; wy = (stage.clientHeight * 0.42 - v.y) / v.zoom - 140;
    } else {
      // Click-to-add parks the new node as a fresh column to the right of the current graph, then re-frames it.
      wx = Math.max(...existing.map((m) => m.x + NODE_WIDTH)) + 48;
      wy = Math.min(...existing.map((m) => m.y)) + ((existing.length % 3) * 28);
    }
    let guard = 0;
    while (guard < 24 && existing.some((m) => Math.abs(m.x - wx) < NODE_WIDTH - 8 && Math.abs(m.y - wy) < 90)) { wy += 64; guard += 1; }
    pushPast();
    const node = createNode(type, wx, wy);
    commitNodes((prev) => [...prev, node]);
    setSelectedNodeIds([node.id]); setSelectedGroupId(null); setSelectedEdgeId(null); setQuickAdd(null);
    if (!drop) setFitTick((n) => n + 1);
  }, [commitNodes, pushPast]);

  const pickFile = useCallback(async (file: File): Promise<RefAsset | null> => {
    try { return await readImageAsset(file); }
    catch (e) { notify('图片未载入', 'warning', (e as Error).message); return null; }
  }, [notify]);

  const pickVideoFile = useCallback(async (file: File): Promise<RefAsset | null> => {
    try {
      const asset = await readVideoAsset(file);
      const cached = await cacheVideoAsset(asset);
      if (!cached) notify('参考视频已载入', 'warning', '本机草稿缓存写入失败：这次可以直接运行，但刷新画布后需要重新选择该视频');
      return asset;
    } catch (e) { notify('视频未载入', 'warning', (e as Error).message); return null; }
  }, [notify]);

  /** 全能参考：一次可选多张图片或多个视频，逐个校验大小、缓存到 IndexedDB，并按选择顺序追加到节点。 */
  const addOmniRefs = useCallback(async (nodeId: string, files: File[], kind: 'image' | 'video'): Promise<void> => {
    const target = nodesRef.current.find((n) => n.id === nodeId);
    if (!target || target.type !== 'video' || !files.length) return;
    const boundCount = edgesRef.current.filter((e) => e.to.node === nodeId && (e.to.port === 'image' || e.to.port === 'video')).length;
    const refs: RefAsset[] = [...(target.omniRefs || [])];
    let totalBytes = refs.reduce((sum, r) => sum + (Number(r.size) || 0), 0);
    let added = 0;
    for (const file of files) {
      if (refs.length + boundCount >= MAX_REFERENCE_IMAGES) {
        notify('参考素材已达上限', 'warning', `包括端口接入的素材在内，每次最多 ${MAX_REFERENCE_IMAGES} 个；超出的文件未加入`);
        break;
      }
      let asset: RefAsset;
      try {
        asset = kind === 'image' ? await readImageAsset(file) : await readVideoAsset(file);
      } catch (e) {
        notify(kind === 'image' ? '参考图未载入' : '参考视频未载入', 'warning', (e as Error).message);
        continue;
      }
      if (totalBytes + asset.size > MAX_REFERENCE_TOTAL_BYTES) {
        notify('参考素材超出总大小', 'warning', `「${asset.name}」未加入：所有参考素材合计不能超过 ${MAX_REFERENCE_TOTAL_BYTES / (1024 * 1024)} MiB`);
        continue;
      }
      refs.push(asset);
      totalBytes += asset.size;
      added += 1;
      const cached = await cacheReferenceAsset(asset);
      if (!cached) notify('参考素材已加入', 'warning', `「${asset.name}」本次可直接使用，但本机草稿缓存写入失败，刷新画布后需要重新上传`);
    }
    if (added) updateNode(nodeId, { omniRefs: refs, omniRefIds: refs.map((r) => r.id) });
  }, [notify, updateNode]);

  /** 图像节点多图参考（v3.0）：一次选多张；图片字节进 IndexedDB，自动保存只留 draftImageIds。 */
  const addImageRefs = useCallback(async (nodeId: string, files: File[]): Promise<void> => {
    const target = nodesRef.current.find((n) => n.id === nodeId);
    if (!target || target.type !== 'image' || !files.length) return;
    const boundCount = edgesRef.current.filter((e) => e.to.node === nodeId && e.to.port === 'image').length;
    const refs: RefAsset[] = [...(target.draftImages || [])];
    let totalBytes = refs.reduce((sum, r) => sum + (Number(r.size) || 0), 0);
    let added = 0;
    for (const file of files) {
      if (refs.length + boundCount >= MAX_REFERENCE_IMAGES) {
        notify('参考图已达上限', 'warning', `包括橙色端口接入的参考图在内，每次最多 ${MAX_REFERENCE_IMAGES} 张；超出的图片未加入`);
        break;
      }
      let asset: RefAsset;
      try { asset = await readImageAsset(file); }
      catch (e) { notify('参考图未载入', 'warning', (e as Error).message); continue; }
      if (totalBytes + asset.size > MAX_REFERENCE_TOTAL_BYTES) {
        notify('参考图超出总大小', 'warning', `「${asset.name}」未加入：所有参考素材合计不能超过 ${MAX_REFERENCE_TOTAL_BYTES / (1024 * 1024)} MiB`);
        continue;
      }
      refs.push(asset); totalBytes += asset.size; added += 1;
      const cached = await cacheReferenceAsset(asset);
      if (!cached) notify('参考图已加入', 'warning', `「${asset.name}」本次可直接使用，但本机草稿缓存写入失败，刷新画布后需要重新上传`);
    }
    if (added) updateNode(nodeId, { draftImages: refs, draftImageIds: refs.map((r) => r.id) });
  }, [notify, updateNode]);

  /** Save the original generated bytes through the existing main-process media:save bridge (native Save dialog). */
  const downloadOriginal = useCallback(async (url: string, filename?: string): Promise<void> => {
    if (isDemoMode() || !desktop?.saveMedia) { notify('当前为演示模式，下载功能未启用', 'warning'); return; }
    try {
      const parsed = new URL(url, getRuntimeBase());
      if (!parsed.pathname.startsWith('/v1/media/')) throw new Error('只能下载本机生成的原始媒体文件');
      const name = filename || decodeURIComponent(parsed.pathname.split('/').pop() || 'media.bin');
      const res = await desktop.saveMedia(parsed.pathname, name);
      if (res?.ok) notify('原始媒体已保存', 'success', res.path || undefined);
      else if (!res?.canceled) notify('保存失败', 'error', res?.error || '未知错误');
    } catch (e) { notify('保存失败', 'error', (e as Error).message); }
  }, [notify]);

  // Local reference clips and 全能参考 assets live in IndexedDB (too large for localStorage). Hydrate them back by saved ids.
  useEffect(() => {
    let cancelled = false;
    const keep: string[] = [];
    for (const n of nodesRef.current) {
      if (n.type === 'image') {
        for (const r of n.draftImages || []) keep.push(r.id);
        for (const id of n.draftImageIds || []) keep.push(id);
        if (n.draftImage?.id) keep.push(n.draftImage.id);
      }
      if (n.type === 'video' || n.type === 'videoAsset') {
        if (n.draftVideo?.id) keep.push(n.draftVideo.id);
        if (n.draftVideoId) keep.push(n.draftVideoId);
      }
      if (n.type === 'video') {
        for (const r of n.omniRefs || []) keep.push(r.id);
        for (const id of n.omniRefIds || []) keep.push(id);
      }
    }
    void pruneCachedVideoAssets(keep);
    for (const pending of nodesRef.current) {
      if ((pending.type !== 'video' && pending.type !== 'videoAsset') || !pending.draftVideoId || pending.draftVideo?.dataUrl) continue;
      const nodeId = pending.id; const key = pending.draftVideoId;
      void readCachedVideoAsset(key).then((asset) => {
        if (cancelled) return;
        commitNodes((prev) => prev.map((n) => {
          if (n.id !== nodeId || (n.type !== 'video' && n.type !== 'videoAsset') || n.draftVideo?.dataUrl || n.draftVideoId !== key) return n;
          return asset ? { ...n, draftVideo: asset, draftVideoId: asset.id } : { ...n, draftVideoId: undefined };
        }));
      });
    }
    for (const pending of nodesRef.current) {
      if (pending.type !== 'video') continue;
      const wanted = Array.isArray(pending.omniRefIds) ? [...new Set(pending.omniRefIds)] : [];
      if (!wanted.length) continue;
      const have = new Set((pending.omniRefs || []).map((r) => r.id));
      if (wanted.every((id) => have.has(id))) continue;
      const nodeId = pending.id;
      void Promise.all(wanted.map((id) => readCachedReferenceAsset(id))).then((rows) => {
        if (cancelled) return;
        commitNodes((prev) => prev.map((n) => {
          if (n.id !== nodeId || n.type !== 'video') return n;
          const currentIds = Array.isArray(n.omniRefIds) ? n.omniRefIds : [];
          const merged = new Map((n.omniRefs || []).map((r) => [r.id, r]));
          rows.forEach((row, i) => { const id = wanted[i]; if (row && currentIds.includes(id)) merged.set(id, row); });
          const omniRefs = currentIds.map((id) => merged.get(id)).filter((r): r is RefAsset => Boolean(r));
          return { ...n, omniRefs };
        }));
      });
    }
    for (const pending of nodesRef.current) {
      if (pending.type !== 'image') continue;
      const wanted = Array.isArray(pending.draftImageIds) ? [...new Set(pending.draftImageIds)] : [];
      if (!wanted.length) continue;
      const have = new Set((pending.draftImages || []).map((r) => r.id));
      if (wanted.every((id) => have.has(id))) continue;
      const nodeId = pending.id;
      void Promise.all(wanted.map((id) => readCachedReferenceAsset(id))).then((rows) => {
        if (cancelled) return;
        commitNodes((prev) => prev.map((n) => {
          if (n.id !== nodeId || n.type !== 'image') return n;
          const currentIds = Array.isArray(n.draftImageIds) ? n.draftImageIds : [];
          const merged = new Map((n.draftImages || []).map((r) => [r.id, r]));
          rows.forEach((row, i) => { const id = wanted[i]; if (row && row.dataUrl.startsWith('data:image/') && currentIds.includes(id)) merged.set(id, row); });
          const draftImages = currentIds.map((id) => merged.get(id)).filter((r): r is RefAsset => Boolean(r));
          return { ...n, draftImages };
        }));
      });
    }
    return () => { cancelled = true; };
  }, [commitNodes]);

  const onSelectNode = useCallback((id: string, additive: boolean) => {
    setSelectedGroupId(null); setSelectedEdgeId(null); setQuickAdd(null);
    setSelectedNodeIds((prev) => {
      if (additive) return prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      return prev.length === 1 && prev[0] === id ? prev : [id];
    });
  }, []);
  const selectGroup = useCallback((id: string) => {
    setSelectedNodeIds([]); setSelectedEdgeId(null); setQuickAdd(null); setSelectedGroupId(id);
  }, []);

  /* ------------------------------ selection operations ------------------------------ */

  const clearSelection = useCallback(() => { setSelectedNodeIds([]); setSelectedGroupId(null); setSelectedEdgeId(null); }, []);

  const applyAccentToSelection = useCallback((color?: string) => {
    const ids = new Set(selectedIdsRef.current); if (!ids.size) return;
    pushPast();
    commitNodes((prev) => prev.map((n) => {
      if (!ids.has(n.id)) return n;
      const { color: _old, ...rest } = n as CanvasNode & { color?: string };
      return (color ? { ...rest, color } : rest) as CanvasNode;
    }));
  }, [commitNodes, pushPast]);

  const deleteGroup = useCallback((id?: string) => {
    const gid = id || selectedGroupId; if (!gid || !groupsRef.current.some((g) => g.id === gid)) return;
    pushPast();
    commitGroups((prev) => prev.filter((g) => g.id !== gid));
    setSelectedGroupId((cur) => (cur === gid ? null : cur));
  }, [commitGroups, pushPast, selectedGroupId]);

  const renameGroup = useCallback((id: string, title: string) => {
    const g = groupsRef.current.find((x) => x.id === id); if (!g || g.title === title) return;
    pushPast();
    commitGroups((prev) => prev.map((x) => (x.id === id ? { ...x, title } : x)));
  }, [commitGroups, pushPast]);

  const recolorGroup = useCallback((color: string) => {
    const gid = selectedGroupId; if (!gid) return;
    pushPast();
    commitGroups((prev) => prev.map((g) => (g.id === gid ? { ...g, color } : g)));
  }, [commitGroups, pushPast, selectedGroupId]);

  const groupSelection = useCallback(() => {
    const ids = new Set(selectedIdsRef.current); if (!ids.size) return;
    const stage = stageRef.current; if (!stage) return;
    const sr = stage.getBoundingClientRect(); const v = viewRef.current;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const id of ids) {
      const el = stage.querySelector<HTMLElement>(`.canvas-node[data-node-id="${id}"]`); if (!el) continue;
      const r = el.getBoundingClientRect();
      const left = (r.left - sr.left - v.x) / v.zoom; const top = (r.top - sr.top - v.y) / v.zoom;
      const right = left + r.width / v.zoom; const bottom = top + r.height / v.zoom;
      minX = Math.min(minX, left); minY = Math.min(minY, top); maxX = Math.max(maxX, right); maxY = Math.max(maxY, bottom);
    }
    if (!Number.isFinite(minX)) return;
    pushPast();
    const index = groupsRef.current.length;
    const group = createGroupFromRect({ x: minX - 26, y: minY - 50, width: maxX - minX + 52, height: maxY - minY + 74 }, `分组 ${index + 1}`, index);
    commitGroups((prev) => [...prev, group]);
    setSelectedNodeIds([]); setSelectedEdgeId(null); setSelectedGroupId(group.id);
    notify('已创建分组', 'success', `「${group.title}」包含 ${ids.size} 个节点；拖动标题栏移动整组，双击标题重命名`);
  }, [commitGroups, notify, pushPast]);

  const duplicateGroup = useCallback((id: string) => {
    const g = groupsRef.current.find((x) => x.id === id); if (!g) return;
    const members = nodesInGroup(g, nodesRef.current, nodeHeightsRef.current);
    pushPast();
    const dx = 44, dy = 46;
    const mapping = new Map<string, string>();
    const copies = members.map((n) => { const c = duplicateNode(n, n.x + dx, n.y + dy); mapping.set(n.id, c.id); return c; });
    const internal = edgesRef.current.filter((e) => mapping.has(e.from.node) && mapping.has(e.to.node)).map((e) => ({ ...e, id: newId('e'), from: { node: mapping.get(e.from.node)!, port: e.from.port }, to: { node: mapping.get(e.to.node)!, port: e.to.port } }));
    const copyGroup: CanvasGroup = { ...g, id: newId('g'), title: g.title, x: g.x + dx, y: g.y + dy };
    if (copies.length) commitNodes((prev) => [...prev, ...copies]);
    if (internal.length) commitEdges((prev) => [...prev, ...internal]);
    commitGroups((prev) => [...prev, copyGroup]);
    setSelectedNodeIds([]); setSelectedEdgeId(null); setSelectedGroupId(copyGroup.id);
  }, [commitEdges, commitGroups, commitNodes, pushPast]);

  /* ------------------------------ clipboard (internal) ------------------------------ */

  const copySelection = useCallback(() => {
    const ids = new Set(selectedIdsRef.current); if (!ids.size) return false;
    const ns = nodesRef.current.filter((n) => ids.has(n.id));
    const es = edgesRef.current.filter((e) => ids.has(e.from.node) && ids.has(e.to.node)).map((e) => ({ ...e, from: { ...e.from }, to: { ...e.to } }));
    clipboardRef.current = { nodes: ns, edges: es }; pasteCountRef.current = 0;
    return true;
  }, []);
  const pasteClipboard = useCallback(() => {
    const clip = clipboardRef.current; if (!clip || !clip.nodes.length) return;
    pushPast();
    pasteCountRef.current += 1;
    const off = 36 * pasteCountRef.current;
    const mapping = new Map<string, string>();
    const copies = clip.nodes.map((n) => {
      // Pasting is a deep clone at its current location; pasted copies keep full config but start with fresh runtime state.
      const c = duplicateNode(n, n.x + off, n.y + off); mapping.set(n.id, c.id); return c;
    });
    const es = clip.edges.map((e) => ({ ...e, id: newId('e'), from: { node: mapping.get(e.from.node)!, port: e.from.port }, to: { node: mapping.get(e.to.node)!, port: e.to.port } }));
    commitNodes((prev) => [...prev, ...copies]); if (es.length) commitEdges((prev) => [...prev, ...es]);
    setSelectedNodeIds(copies.map((c) => c.id)); setSelectedGroupId(null); setSelectedEdgeId(null);
  }, [commitEdges, commitNodes, pushPast]);
  const cutSelection = useCallback(() => { if (copySelection()) deleteNodes(selectedIdsRef.current); }, [copySelection, deleteNodes]);

  /* ------------------------------ node / group dragging ------------------------------ */

  const startNodeDrag = useCallback((e: ReactPointerEvent, id: string) => {
    if (e.button !== 0) return;
    if (spaceRef.current || canvasMode === 'hand') return; // let the event bubble to the stage pan handler
    e.stopPropagation(); e.preventDefault();
    const n = nodesRef.current.find((x) => x.id === id); if (!n) return;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (additive) { onSelectNode(id, true); return; }
    const current = selectedIdsRef.current;
    const ids = current.includes(id) ? current.slice() : [id];
    setSelectedNodeIds(ids); setSelectedGroupId(null); setSelectedEdgeId(null); setQuickAdd(null);
    const origins: Record<string, { x: number; y: number }> = {};
    nodesRef.current.forEach((node) => { if (ids.includes(node.id)) origins[node.id] = { x: node.x, y: node.y }; });
    dragNodeRef.current = { ids, sx: e.clientX, sy: e.clientY, origins, moved: false, snapshot: takeSnapshot() };
    document.body.classList.add('canvas-node-dragging');
  }, [canvasMode, onSelectNode, takeSnapshot]);

  const startGroupDrag = useCallback((e: ReactPointerEvent, id: string) => {
    if (e.button !== 0) return;
    if (spaceRef.current || canvasMode === 'hand') return;
    e.stopPropagation(); e.preventDefault();
    const g = groupsRef.current.find((x) => x.id === id); if (!g) return;
    setSelectedNodeIds([]); setSelectedEdgeId(null); setSelectedGroupId(id); setQuickAdd(null);
    const origins: Record<string, { x: number; y: number }> = {};
    nodesInGroup(g, nodesRef.current, nodeHeightsRef.current).forEach((n) => { origins[n.id] = { x: n.x, y: n.y }; });
    dragGroupRef.current = { id, sx: e.clientX, sy: e.clientY, ox: g.x, oy: g.y, ow: g.width, oh: g.height, origins, moved: false, snapshot: takeSnapshot(), mode: 'move' };
    setActiveGroupId(id);
    document.body.classList.add('canvas-node-dragging');
  }, [canvasMode, takeSnapshot]);

  const startGroupResize = useCallback((e: ReactPointerEvent, id: string) => {
    if (e.button !== 0) return;
    if (spaceRef.current || canvasMode === 'hand') return;
    e.preventDefault();
    const g = groupsRef.current.find((x) => x.id === id); if (!g) return;
    dragGroupRef.current = { id, sx: e.clientX, sy: e.clientY, ox: g.x, oy: g.y, ow: g.width, oh: g.height, origins: {}, moved: false, snapshot: takeSnapshot(), mode: 'resize' };
    setActiveGroupId(id);
    document.body.classList.add('canvas-node-dragging');
  }, [canvasMode, takeSnapshot]);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const z = viewRef.current.zoom;
      const dn = dragNodeRef.current;
      if (dn) {
        const dx = Math.round((e.clientX - dn.sx) / z); const dy = Math.round((e.clientY - dn.sy) / z);
        if (dx !== 0 || dy !== 0) dn.moved = true;
        if (!dn.moved) return;
        commitNodes((prev) => prev.map((n) => (dn.origins[n.id] ? { ...n, x: dn.origins[n.id].x + dx, y: dn.origins[n.id].y + dy } : n)));
        return;
      }
      const dg = dragGroupRef.current; if (!dg) return;
      if (dg.mode === 'move') {
        const dx = Math.round((e.clientX - dg.sx) / z); const dy = Math.round((e.clientY - dg.sy) / z);
        if (dx !== 0 || dy !== 0) dg.moved = true;
        if (!dg.moved) return;
        commitGroups((prev) => prev.map((g) => (g.id === dg.id ? { ...g, x: dg.ox + dx, y: dg.oy + dy } : g)));
        commitNodes((prev) => prev.map((n) => (dg.origins[n.id] ? { ...n, x: dg.origins[n.id].x + dx, y: dg.origins[n.id].y + dy } : n)));
      } else {
        const dw = Math.round((e.clientX - dg.sx) / z); const dh = Math.round((e.clientY - dg.sy) / z);
        if (dw !== 0 || dh !== 0) dg.moved = true;
        if (!dg.moved) return;
        commitGroups((prev) => prev.map((g) => (g.id === dg.id ? { ...g, width: Math.max(GROUP_MIN_W, dg.ow + dw), height: Math.max(GROUP_MIN_H, dg.oh + dh) } : g)));
      }
    };
    const up = () => {
      const dn = dragNodeRef.current;
      if (dn) { dragNodeRef.current = null; document.body.classList.remove('canvas-node-dragging'); if (dn.moved) pushPast(dn.snapshot); }
      const dg = dragGroupRef.current;
      if (dg) { dragGroupRef.current = null; setActiveGroupId(null); document.body.classList.remove('canvas-node-dragging'); if (dg.moved) pushPast(dg.snapshot); }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
  }, [commitGroups, commitNodes, pushPast]);

  /* ------------------------------ pan / marquee ------------------------------ */

  function onStagePointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 && e.button !== 1) return;
    const target = e.target as HTMLElement;
    const forcePan = e.button === 1 || (e.button === 0 && (spaceRef.current || canvasMode === 'hand'));
    if (forcePan) {
      e.preventDefault(); setQuickAdd(null); setTemplateOpen(false);
      panRef.current = { sx: e.clientX, sy: e.clientY, vx: viewRef.current.x, vy: viewRef.current.y };
      setPanning(true);
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
      return;
    }
    if (e.button !== 0) return;
    if (target.closest('.canvas-node, .canvas-ui, .c-edge-hit, .c-edge-x, .canvas-group')) return;
    setQuickAdd(null); setTemplateOpen(false);
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (!additive) { setSelectedNodeIds([]); setSelectedGroupId(null); setSelectedEdgeId(null); }
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left; const sy = e.clientY - rect.top;
    marqueeRef.current = { sx, sy, cx: sx, cy: sy, additive };
    setMarquee({ x: sx, y: sy, w: 0, h: 0 });
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
  }
  function onStagePointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const p = panRef.current;
    if (p) { applyView({ ...viewRef.current, x: p.vx + e.clientX - p.sx, y: p.vy + e.clientY - p.sy }); return; }
    const m = marqueeRef.current; if (!m) return;
    const rect = e.currentTarget.getBoundingClientRect();
    m.cx = e.clientX - rect.left; m.cy = e.clientY - rect.top;
    setMarquee({ x: Math.min(m.sx, m.cx), y: Math.min(m.sy, m.cy), w: Math.abs(m.cx - m.sx), h: Math.abs(m.cy - m.sy) });
  }
  function endStageGesture(e: ReactPointerEvent<HTMLDivElement>) {
    let handled = false;
    if (panRef.current) { panRef.current = null; setPanning(false); handled = true; }
    const m = marqueeRef.current;
    if (m) {
      marqueeRef.current = null; setMarquee(null); handled = true;
      if (Math.abs(m.cx - m.sx) >= 3 || Math.abs(m.cy - m.sy) >= 3) {
        const sr = e.currentTarget.getBoundingClientRect();
        const left = sr.left + Math.min(m.sx, m.cx); const right = sr.left + Math.max(m.sx, m.cx);
        const top = sr.top + Math.min(m.sy, m.cy); const bottom = sr.top + Math.max(m.sy, m.cy);
        const hits = nodesRef.current.filter((n) => {
          const el = e.currentTarget.querySelector<HTMLElement>(`.canvas-node[data-node-id="${n.id}"]`); if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.right >= left && r.left <= right && r.bottom >= top && r.top <= bottom;
        }).map((n) => n.id);
        setSelectedNodeIds((prev) => (m.additive ? Array.from(new Set([...prev, ...hits])) : hits));
        setSelectedGroupId(null); setSelectedEdgeId(null);
      }
    }
    if (handled) { try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) { /* noop */ } }
  }
  function cancelStageGesture(e: ReactPointerEvent<HTMLDivElement>) {
    if (panRef.current) { panRef.current = null; setPanning(false); }
    marqueeRef.current = null; setMarquee(null);
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) { /* noop */ }
  }

  /* ------------------------------ connecting / reconnect ------------------------------ */

  const startConnect = useCallback((e: ReactPointerEvent, nodeId: string, portId: string, portType: string, direction: 'in' | 'out' = 'out') => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    setSelectedNodeIds([]); setSelectedGroupId(null); setSelectedEdgeId(null); setQuickAdd(null);
    if (direction === 'in') {
      const edge = edgesRef.current.find((x) => x.to.node === nodeId && x.to.port === portId);
      if (!edge) return;
      const before = takeSnapshot();
      const pos = portPositionsRef.current[`${edge.from.node}:out:${edge.from.port}`] || { x: 0, y: 0 };
      commitEdges((prev) => prev.filter((x) => x.id !== edge.id));
      setConnectCursor(pos);
      setConnecting({ node: edge.from.node, port: edge.from.port, type: edge.type, mode: 'reconnect', detached: edge, before });
      return;
    }
    const pos = portPositionsRef.current[`${nodeId}:out:${portId}`] || { x: 0, y: 0 };
    setConnectCursor(pos);
    setConnecting({ node: nodeId, port: portId, type: portType as PortType, mode: 'new' });
  }, [commitEdges, takeSnapshot]);

  const cancelConnect = useCallback(() => {
    const c = connectingRef.current;
    if (c?.mode === 'reconnect' && c.detached) {
      commitEdges((prev) => (prev.some((e) => e.id === c.detached!.id) ? prev : [...prev, c.detached!]));
    }
    setConnecting(null);
  }, [commitEdges]);

  useEffect(() => {
    if (!connecting) return undefined;
    const move = (ev: PointerEvent) => {
      const stage = stageRef.current; if (!stage) return;
      const rect = stage.getBoundingClientRect(); const v = viewRef.current;
      setConnectCursor({ x: (ev.clientX - rect.left - v.x) / v.zoom, y: (ev.clientY - rect.top - v.y) / v.zoom });
    };
    const up = (ev: PointerEvent) => {
      const c = connectingRef.current; if (!c) return;
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const target = el?.closest<HTMLElement>('[data-port-dir="in"]');
      setConnecting(null);
      const reconnect = c.mode === 'reconnect' && c.detached;
      if (!target) {
        // Dragging a plugged input away and releasing on blank space is an explicit disconnect (one undo step).
        if (reconnect && c.before) pushPast(c.before);
        return;
      }
      const toNode = target.dataset.portNode || ''; const toPort = target.dataset.portId || '';
      const verdict = canConnect(nodesRef.current, edgesRef.current, c.node, c.port, toNode, toPort);
      if (!verdict.ok) {
        if (reconnect) commitEdges((prev) => (prev.some((e) => e.id === c.detached!.id) ? prev : [...prev, c.detached!]));
        notify('无法连接', 'warning', verdict.reason);
        return;
      }
      if (reconnect && c.before) pushPast(c.before); else pushPast();
      const next = connectEdges(edgesRef.current, c.node, c.port, toNode, toPort, c.type);
      commitEdges(next);
      setSelectedEdgeId(next[next.length - 1]?.id || null); setSelectedNodeIds([]); setSelectedGroupId(null);
    };
    const cancel = () => cancelConnect();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel); };
  }, [connecting, commitEdges, cancelConnect, notify, pushPast]);

  const deleteEdge = useCallback((id: string) => {
    if (!edgesRef.current.some((e) => e.id === id)) return;
    pushPast();
    commitEdges((prev) => prev.filter((e) => e.id !== id));
    setSelectedEdgeId((cur) => (cur === id ? null : cur));
  }, [commitEdges, pushPast]);

  /* ------------------------------ templates / import / export ------------------------------ */

  function applyTemplate(id: TemplateId) {
    const doc = createTemplate(id);
    pushPast();
    commitNodes(doc.nodes); commitEdges(doc.edges); commitGroups(doc.groups); commitName(doc.name);
    setSelectedNodeIds([]); setSelectedGroupId(null); setSelectedEdgeId(null); setConnecting(null); setPendingTemplate(null); setTemplateOpen(false);
    lastCoalesceRef.current = { key: '', at: 0 };
    setFitTick((n) => n + 1);
  }
  function requestTemplate(id: TemplateId) { setTemplateOpen(false); setPendingTemplate(id); }

  async function exportWorkflow() {
    try {
      const text = exportWorkflowText({ version: GRAPH_VERSION, name: workflowNameRef.current, nodes: nodesRef.current, edges: edgesRef.current, groups: groupsRef.current });
      const safe = (workflowNameRef.current || 'workflow').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '') || 'workflow';
      const filename = `${safe}.muse2api-flow.json`;
      if (desktop?.exportWorkflowFile) {
        // Desktop: native Save dialog + main-process write. Cancelling is silent.
        const res = await desktop.exportWorkflowFile({ suggestedName: filename, content: text });
        if (res?.canceled) return;
        if (!res?.ok) { notify('导出失败', 'error', res?.error || '无法写入工作流文件'); return; }
        notify('工作流已导出', 'success', res.path || filename);
        return;
      }
      // Browser fallback (e.g. vite preview during UI development).
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = filename; a.style.display = 'none';
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2500);
      notify('工作流已导出', 'success', filename);
    } catch (err) { notify('导出失败', 'error', (err as Error).message || '无法生成工作流文件'); }
  }

  async function onImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) { notify('导入失败', 'error', '文件超过 180 MB 上限'); return; }
    let text = '';
    try { text = await file.text(); } catch (_) { notify('导入失败', 'error', '无法读取所选文件'); return; }
    const result = parseWorkflowText(text);
    if (!result.ok) { notify('导入失败', 'error', result.error); return; }
    if (result.doc) setPendingImport(result.doc);
  }

  function confirmImport() {
    const doc = pendingImport; if (!doc) return;
    pushPast();
    commitNodes(doc.nodes); commitEdges(doc.edges); commitGroups(doc.groups); commitName(doc.name);
    setSelectedNodeIds([]); setSelectedGroupId(null); setSelectedEdgeId(null); setConnecting(null); setPendingImport(null); setTemplateOpen(false);
    lastCoalesceRef.current = { key: '', at: 0 };
    setFitTick((n) => n + 1);
    notify('工作流已导入', 'success', `${doc.name} · ${doc.nodes.length} 个节点 / ${doc.edges.length} 条连线 / ${doc.groups.length} 个分组；可用 Ctrl+Z 撤销`);
  }

  /* ------------------------------ canvas mode + keyboard shortcuts ------------------------------ */

  function setMode(mode: CanvasMode) { setCanvasMode(mode); setQuickAdd(null); }
  function toggleLibrary(open: boolean) { libraryUserToggledRef.current = true; setLibraryOpen(open); }

  useEffect(() => {
    const typingTarget = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase(); const mod = e.ctrlKey || e.metaKey; const typing = typingTarget(e.target);
      if (e.key === 'Escape') {
        if (connectingRef.current) { cancelConnect(); return; }
        if (quickAdd) { setQuickAdd(null); return; }
        if (templateOpen) { setTemplateOpen(false); return; }
        return;
      }
      if (typing) return;
      if (e.code === 'Space') { e.preventDefault(); if (!spaceRef.current) { spaceRef.current = true; setSpaceHeld(true); } return; }
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && k === 'y') { e.preventDefault(); redo(); return; }
      if (mod && k === 'a') { e.preventDefault(); setSelectedGroupId(null); setSelectedEdgeId(null); setSelectedNodeIds(nodesRef.current.map((n) => n.id)); return; }
      if (mod && k === 'g') { e.preventDefault(); if (e.shiftKey) { if (selectedGroupId) deleteGroup(); } else groupSelection(); return; }
      if (mod && k === 'd') { e.preventDefault(); if (selectedIdsRef.current.length) duplicateNodes(selectedIdsRef.current); else if (selectedGroupId) duplicateGroup(selectedGroupId); return; }
      if (mod && k === 'c') { e.preventDefault(); copySelection(); return; }
      if (mod && k === 'x') { e.preventDefault(); cutSelection(); return; }
      if (mod && k === 'v') { e.preventDefault(); pasteClipboard(); return; }
      if (mod) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (pendingTemplate || pendingImport) return;
        if (selectedIdsRef.current.length) { e.preventDefault(); deleteNodes(selectedIdsRef.current); }
        else if (selectedGroupId) { e.preventDefault(); deleteGroup(); }
        else if (selectedEdgeId) { e.preventDefault(); deleteEdge(selectedEdgeId); }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => { if (e.code === 'Space') { spaceRef.current = false; setSpaceHeld(false); } };
    const onBlur = () => { spaceRef.current = false; setSpaceHeld(false); };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => { window.removeEventListener('keydown', onKeyDown); window.removeEventListener('keyup', onKeyUp); window.removeEventListener('blur', onBlur); };
  });

  /* ------------------------------ execution ------------------------------ */

  function isStillRunning(id: string, startedAt: number): boolean {
    return mountedRef.current && nodesRef.current.some((n) => n.id === id && n.run.status === 'running' && n.run.startedAt === startedAt);
  }

  function markRunning(id: string, startedAt: number, statusText: string) {
    setNow(Date.now());
    commitNodes((prev) => prev.map((n) => {
      if (n.id !== id) return n;
      const { result: _drop, results: _dropBatch, activeResultIndex: _dropActive, batchFailures: _dropFailures, ...rest } = n as CanvasNode & { result?: unknown; results?: unknown; activeResultIndex?: unknown; batchFailures?: unknown };
      return { ...rest, run: { status: 'running', startedAt, statusText } } as CanvasNode;
    }));
  }

  function failRun(id: string, startedAt: number, message: string) {
    const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    commitNodes((prev) => prev.map((n) => (n.id === id ? { ...n, run: { status: 'error', startedAt, elapsed, statusText: '执行失败', error: message } } : n)));
  }

  function markInvalid(id: string, message: string) {
    commitNodes((prev) => prev.map((n) => (n.id === id ? { ...n, run: { status: 'error', elapsed: 0, statusText: '缺少输入', error: message } } : n)));
    notify('还差一点输入', 'warning', message);
  }

  function latestSource(nodeId: string, portId: string): { node: CanvasNode; value: string } | null {
    const edge = edgesRef.current.find((e) => e.to.node === nodeId && e.to.port === portId);
    if (!edge) return null;
    const src = nodesRef.current.find((n) => n.id === edge.from.node);
    return src ? { node: src, value: outputValue(src, edge.from.port) } : null;
  }

  function resolvePromptText(node: ImageNode | VideoNode, what: string): string {
    const incoming = edgesRef.current.find((e) => e.to.node === node.id && e.to.port === 'text');
    if (incoming) {
      const src = latestSource(node.id, 'text');
      const val = src?.value.trim() || '';
      if (!val) {
        const srcLabel = src ? nodeLabel(src.node, nodesRef.current) : '上游文本节点';
        throw new Error(`上游「${srcLabel}」还没有可用的文本输出，请先填写或运行上游节点`);
      }
      return val;
    }
    const local = node.draftPrompt.trim();
    if (!local) throw new Error(`请填写${what}，或从左侧连接一个文本提示节点`);
    return local;
  }

  /** Mention metadata travels with the visible prompt: an upstream 文本提示 node's own map, or the video node's local draft. */
  function promptMentionsFor(node: ImageNode | VideoNode): PromptMention[] {
    const incoming = edgesRef.current.find((e) => e.to.node === node.id && e.to.port === 'text');
    if (incoming) {
      const src = nodesRef.current.find((n) => n.id === incoming.from.node);
      return src?.type === 'prompt' ? (src.mentions || []) : [];
    }
    return node.draftMentions || [];
  }

  /** Persist self-healed mention ids and remove dangling @ markers from the stored readable prompt. */
  function persistMentionRepair(node: ImageNode | VideoNode, updated: PromptMention[], unresolved: PromptMention[], visibleAfter: string) {
    const dead = new Set(unresolved.map((m) => m.label));
    const cleaned = updated.filter((m) => !dead.has(m.label));
    const incoming = edgesRef.current.find((e) => e.to.node === node.id && e.to.port === 'text');
    const src = incoming ? nodesRef.current.find((n) => n.id === incoming.from.node) : null;
    if (incoming && src?.type === 'prompt') {
      commitNodes((prev) => prev.map((n) => (n.id === src.id && n.type === 'prompt' ? { ...n, text: visibleAfter, mentions: cleaned } : n)));
    } else if (!incoming && (node.type === 'image' || node.type === 'video')) {
      commitNodes((prev) => prev.map((n) => (n.id === node.id && (n.type === 'image' || n.type === 'video') ? { ...n, draftPrompt: visibleAfter, draftMentions: cleaned } : n)));
    }
  }

  /** Stable asset id for an attachment coming from an uploaded 图片素材 / 视频素材 port; generated upstream media has no uploaded id. */
  function uploadedAssetIdAtInput(nodeId: string, port: 'image' | 'video'): string {
    const incoming = edgesRef.current.find((e) => e.to.node === nodeId && e.to.port === port);
    const src = nodesRef.current.find((n) => n.id === incoming?.from.node);
    if (port === 'image' && src?.type === 'asset' && src.asset?.dataUrl) return src.asset.id;
    if (port === 'video' && src?.type === 'videoAsset' && src.draftVideo?.dataUrl) return src.draftVideo.id;
    return '';
  }

  async function asReferenceDataUrl(url: string): Promise<string> {
    const v = url.trim(); if (!v) throw new Error('上游图像为空');
    if (v.startsWith('data:')) return v;
    if (isDemoMode()) return v;
    const reader = desktop?.readMediaDataUrl;
    if (!reader) throw new Error('当前环境无法读取上游图像，请改用图片素材节点上传本地图片');
    let pathname = '';
    try { pathname = new URL(v, 'http://127.0.0.1').pathname; } catch (_) { throw new Error('上游图像地址无效'); }
    if (!pathname.startsWith('/v1/media/')) throw new Error('上游图像不是本机媒体库文件，无法作为参考图');
    const res = await reader(pathname);
    if (!res?.ok || !res.dataUrl) throw new Error(res?.error || '读取上游图像失败');
    return res.dataUrl;
  }

  async function resolveReference(node: ImageNode | VideoNode, what: string): Promise<string> {
    const incoming = edgesRef.current.find((e) => e.to.node === node.id && e.to.port === 'image');
    if (incoming) {
      const src = latestSource(node.id, 'image');
      const val = src?.value.trim() || '';
      if (!val) {
        const srcLabel = src ? nodeLabel(src.node, nodesRef.current) : '上游图像节点';
        throw new Error(`上游「${srcLabel}」还没有输出图像，请先运行上游节点`);
      }
      return asReferenceDataUrl(val);
    }
    if (node.draftImage?.dataUrl) return node.draftImage.dataUrl;
    throw new Error(node.type === 'image'
      ? '图像编辑需要参考原图：请连接左侧「图像」端口，或在节点内上传一张图片'
      : '图生视频需要起始首帧：请连接左侧「图像」端口，或在节点内上传一张图片');
  }

  async function asVideoReferenceDataUrl(url: string): Promise<string> {
    const v = url.trim(); if (!v) throw new Error('上游视频为空');
    if (v.startsWith('data:video/')) return v;
    if (isDemoMode()) return v;
    const reader = desktop?.readMediaVideoDataUrl;
    if (!reader) throw new Error('当前环境无法读取上游视频，请改用本地上传参考视频');
    let pathname = '';
    try { pathname = new URL(v, 'http://127.0.0.1').pathname; } catch (_) { throw new Error('上游视频地址无效'); }
    if (!pathname.startsWith('/v1/media/')) throw new Error('上游视频不是本机媒体库文件，无法作为参考视频');
    const res = await reader(pathname);
    if (!res?.ok || !res.dataUrl) throw new Error(res?.error || '读取上游视频失败');
    return res.dataUrl;
  }

  async function resolveVideoReference(node: VideoNode): Promise<string> {
    const incoming = edgesRef.current.find((e) => e.to.node === node.id && e.to.port === 'video');
    if (incoming) {
      const src = latestSource(node.id, 'video');
      const val = src?.value.trim() || '';
      if (!val) {
        const srcLabel = src ? nodeLabel(src.node, nodesRef.current) : '上游视频节点';
        if (src?.node.run.status === 'running') throw new Error(`上游「${srcLabel}」正在生成视频，请等它完成后再运行本节点`);
        if (src?.node.run.status === 'error') throw new Error(`上游「${srcLabel}」执行失败，还没有可用的视频输出`);
        throw new Error(`上游「${srcLabel}」还没有输出视频，请先运行上游节点，或在本节点上传参考视频`);
      }
      return asVideoReferenceDataUrl(val);
    }
    if (node.draftVideo?.dataUrl) return node.draftVideo.dataUrl;
    throw new Error('视频生视频需要参考视频：请连接左侧「视频」端口，或在节点内上传一段 MP4 / MOV / WebM / 3GP 视频');
  }

  async function runChat(snapshot: ChatNode, started: number, id: string): Promise<boolean> {
    const upstream = latestSource(id, 'text')?.value.trim() || '';
    const userText = snapshot.draft.trim() || upstream;
    if (!userText) { markInvalid(id, '请输入对话内容，或连接一个已填写内容的文本提示节点'); return false; }
    const model = snapshot.model; const stream = snapshot.stream;
    const history = snapshot.messages.filter((m) => !m.error && !m.streaming && m.content.trim());
    const nextHistory: ChatMessage[] = [...history, { role: 'user', content: userText }];
    const payloadMessages: { role: string; content: string }[] = [];
    const sys = snapshot.system.trim(); if (sys) payloadMessages.push({ role: 'system', content: sys });
    for (const m of nextHistory) payloadMessages.push({ role: m.role, content: m.content });
    setNow(Date.now());
    commitNodes((prev) => prev.map((n) => {
      if (n.id !== id || n.type !== 'chat') return n;
      return { ...n, draft: '', messages: nextHistory, run: { status: 'running', startedAt: started, statusText: stream ? '正在建立流式连接…' : 'Muse 正在思考…' } } as CanvasNode;
    }));
    const appendAssistant = (msg: ChatMessage) => commitNodes((prev) => prev.map((n) => {
      if (n.id !== id || n.type !== 'chat') return n;
      return { ...n, messages: [...n.messages, msg] } as CanvasNode;
    }));
    try {
      if (stream) {
        let full = ''; let usage: { total_tokens?: number } | null = null; let streamError = ''; let pending = false; let timer: number | null = null;
        const flush = () => {
          pending = false; timer = null;
          if (!isStillRunning(id, started)) return;
          commitNodes((prev) => prev.map((n) => {
            if (n.id !== id || n.type !== 'chat') return n;
            const msgs = [...n.messages]; const last = msgs[msgs.length - 1];
            if (last?.streaming) msgs[msgs.length - 1] = { ...last, content: full };
            return { ...n, messages: msgs, run: { ...n.run, statusText: `正在接收流式回复 · ${full.length} 字` } } as CanvasNode;
          }));
        };
        appendAssistant({ role: 'assistant', content: '', meta: `${model} · 流式 SSE`, streaming: true });
        const parser = createSseParser((data) => {
          if (data === '[DONE]') return;
          let ev: any; try { ev = JSON.parse(data); } catch (_) { return; }
          if (ev?.error) { streamError = String(ev.error?.message || ev.error || '流式响应返回错误'); return; }
          const delta = ev?.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta) {
            full += delta;
            if (!pending) { pending = true; timer = window.setTimeout(flush, 40); }
          }
          if (typeof ev?.usage?.total_tokens === 'number') usage = ev.usage;
        });
        await apiStream('/v1/chat/completions', { method: 'POST', timeoutMs: 310000, body: { model, messages: payloadMessages, stream: true } }, (chunk) => parser.push(chunk));
        parser.flush();
        if (timer !== null) { window.clearTimeout(timer); timer = null; }
        if (!isStillRunning(id, started)) return false;
        if (streamError) throw new Error(streamError);
        if (!full.trim()) throw new Error('后端返回了空的流式回复，请检查账号会话状态或稍后重试');
        const elapsed = Math.max(1, Math.round((Date.now() - started) / 1000));
        const tokens = usage?.total_tokens;
        const meta = `${model} · SSE 流式${tokens ? ` · ${tokens} tokens` : ''}`;
        commitNodes((prev) => prev.map((n) => {
          if (n.id !== id || n.type !== 'chat') return n;
          const msgs = [...n.messages]; const last = msgs[msgs.length - 1];
          if (last?.streaming) msgs[msgs.length - 1] = { ...last, content: full, meta, streaming: false };
          return { ...n, messages: msgs, run: { status: 'success', startedAt: started, elapsed, tokens, statusText: '流式回复完成' } } as CanvasNode;
        }));
      } else {
        const res = await api<any>('/v1/chat/completions', { method: 'POST', timeoutMs: 310000, body: { model, messages: payloadMessages, stream: false } });
        if (!isStillRunning(id, started)) return false;
        const content = String(res?.choices?.[0]?.message?.content ?? res?.choices?.[0]?.text ?? '');
        if (!content.trim()) throw new Error('后端返回了空回复，请检查账号会话状态或稍后重试');
        const elapsed = Math.max(1, Math.round((Date.now() - started) / 1000));
        const tokens = typeof res?.usage?.total_tokens === 'number' ? res.usage.total_tokens : undefined;
        commitNodes((prev) => prev.map((n) => {
          if (n.id !== id || n.type !== 'chat') return n;
          const msgs = [...n.messages, { role: 'assistant' as const, content, meta: `${model}${tokens ? ` · ${tokens} tokens` : ''}` }];
          return { ...n, messages: msgs, run: { status: 'success', startedAt: started, elapsed, tokens, statusText: '对话完成' } } as CanvasNode;
        }));
      }
      return true;
    } catch (e) {
      if (!isStillRunning(id, started)) return false;
      const message = (e as Error).message || '对话请求失败';
      const elapsed = Math.max(1, Math.round((Date.now() - started) / 1000));
      commitNodes((prev) => prev.map((n) => {
        if (n.id !== id || n.type !== 'chat') return n;
        const msgs = [...n.messages]; const last = msgs[msgs.length - 1];
        if (last?.role === 'assistant' && last.streaming) {
          if (last.content) msgs[msgs.length - 1] = { ...last, streaming: false, error: true, meta: `${last.meta || model} · 已中断` };
          else msgs[msgs.length - 1] = { role: 'assistant', content: `请求失败：${message}`, error: true, meta: `${model} · 请求失败` };
        } else msgs.push({ role: 'assistant', content: `请求失败：${message}`, error: true, meta: `${model} · 请求失败` });
        return { ...n, messages: msgs, run: { status: 'error', startedAt: started, elapsed, error: message, statusText: '对话失败' } } as CanvasNode;
      }));
      return false;
    }
  }

  async function runImage(snapshot: ImageNode, started: number, id: string): Promise<boolean> {
    const editing = snapshot.mode === 'edit';
    let prompt = ''; let refs: string[] = []; let resolution = ''; let batchCount = 1;
    const imageIds: string[] = [];
    let mentionSource: PromptMention[] = []; let usedMentions: PromptMention[] = [];
    try {
      prompt = resolvePromptText(snapshot, editing ? '编辑要求' : '画面提示词');
      mentionSource = promptMentionsFor(snapshot);
      usedMentions = activePromptMentions(prompt, mentionSource);
      // v3.0: multi-image input lives in the 图片素材 source node. Its orange output carries the whole ordered batch.
      const imageEdge = edgesRef.current.find((e) => e.to.node === id && e.to.port === 'image');
      const imageSource = nodesRef.current.find((n) => n.id === imageEdge?.from.node);
      if (imageEdge) {
        if (imageSource?.type === 'asset') {
          const picks = imageSource.assets && imageSource.assets.length ? imageSource.assets : (imageSource.asset ? [imageSource.asset] : []);
          if (!picks.length) throw new Error(`上游「${nodeLabel(imageSource, nodesRef.current)}」还没有输出图像（还没有上传图片），请先在图片素材节点上传`);
          for (const r of picks) { refs.push(r.dataUrl); imageIds.push(r.id); }
        } else {
          refs.push(await resolveReference(snapshot, '参考原图'));
          imageIds.push(uploadedAssetIdAtInput(id, 'image'));
        }
      }
      const localImages = Array.isArray(snapshot.draftImages) ? snapshot.draftImages.filter((r) => /^data:image\//.test(r.dataUrl || '')) : [];
      const legacy = !localImages.length && snapshot.draftImage?.dataUrl?.startsWith('data:image/') ? [snapshot.draftImage] : [];
      for (const r of [...localImages, ...legacy]) { refs.push(r.dataUrl); imageIds.push(r.id); }
      // v3.0.1 self-healing mentions: re-uploaded/replaced files have new ids but the same readable filename.
      // Rebind stale ids to the current uploaded asset, then auto-include every referenced uploaded image.
      let linkedChanged = false; let unresolvedMentions: PromptMention[] = []; let visibleAfter = prompt;
      if (usedMentions.length) {
        const registry = collectMentionAssets(nodesRef.current);
        const linked = relinkPromptMentions(prompt, mentionSource, registry, new Set(imageIds.filter(Boolean)));
        if (linked.changed) { linkedChanged = true; mentionSource = linked.mentions; usedMentions = activePromptMentions(prompt, mentionSource); }
        const ordered = [...usedMentions].sort((a, b) => prompt.indexOf(a.label) - prompt.indexOf(b.label));
        for (const m of ordered) {
          if (m.kind !== 'image' || imageIds.includes(m.assetId)) continue;
          const asset = registry.find((a) => a.id === m.assetId && a.kind === 'image');
          if (!asset) continue;
          refs.push(asset.dataUrl); imageIds.push(asset.id);
        }
      }
      if (refs.length > MAX_REFERENCE_IMAGES) throw new Error(`参考图最多 ${MAX_REFERENCE_IMAGES} 张（当前 ${refs.length} 张）；请移除多余端口、本地图片或 @ 引用`);
      if (editing && !refs.length) throw new Error('图像编辑至少需要一张参考图：请连接参考图端口、上传参考图，或在提示词中用 @ 引用已上传的图片');
      const tokenById = new Map<string, string>();
      imageIds.forEach((assetId, i) => { if (assetId) tokenById.set(assetId, `@Image${i + 1}`); });
      if (usedMentions.length) {
        const resolved = resolvePromptMentionsLenient(prompt, mentionSource, tokenById);
        unresolvedMentions = resolved.unresolved;
        for (const m of unresolvedMentions) visibleAfter = visibleAfter.split(m.label).join((m.name || m.label.replace(/^@/, '')).trim());
        prompt = resolved.text;
        if (linkedChanged || unresolvedMentions.length) persistMentionRepair(snapshot, mentionSource, unresolvedMentions, visibleAfter);
      }
      const mode = snapshot.resolution || '3k';
      if (mode === 'custom') {
        const rawW = String(snapshot.customWidth ?? '').trim(); const rawH = String(snapshot.customHeight ?? '').trim();
        const w = Number(rawW); const h = Number(rawH);
        if (!/^\d+$/.test(rawW) || !/^\d+$/.test(rawH) || !Number.isInteger(w) || !Number.isInteger(h) || w < 16 || w > 8192 || h < 16 || h > 8192) {
          throw new Error('自定义分辨率需填写整数像素：宽和高各在 16–8192 之间');
        }
        resolution = `${w}x${h}`;
      } else {
        resolution = mode;
      }
      batchCount = Number(snapshot.batchCount ?? 1);
      if (!Number.isInteger(batchCount) || batchCount < 1 || batchCount > 8) throw new Error('批量张数需为 1–8 的整数');
    } catch (e) { markInvalid(id, (e as Error).message); return false; }
    markRunning(id, started, batchCount > 1 ? `正在提交批量 ${batchCount} 张${editing ? '编辑' : '生成'}任务…` : (refs.length ? `正在提交 ${refs.length} 张参考图的${editing ? '编辑' : '生成'}任务…` : '正在提交图片任务…'));
    try {
      const body: Record<string, unknown> = { model: snapshot.model, prompt, timeout: 600, n: batchCount };
      const customPixels = /^\d+x\d+$/.test(resolution);
      body.resolution = resolution;
      if (snapshot.size && snapshot.size !== 'auto' && !customPixels) body.size = snapshot.size;
      let created: any;
      if (editing) {
        body.size = customPixels ? 'auto' : (snapshot.size || 'auto');
        body.clean_output = snapshot.cleanOutput !== false;
        body.images = refs; body.async = true;
        created = await api<any>('/v1/images/edits', { method: 'POST', body, timeoutMs: 60000 });
      } else {
        // Reference-conditioned generation uses the same async task endpoint; no images key at all remains pure text-to-image.
        if (refs.length) body.images = refs;
        created = await api<any>('/v1/images/tasks', { method: 'POST', body, timeoutMs: 40000 });
      }
      const taskId = String(created?.id || created?.task_id || '');
      if (!taskId) throw new Error('后端没有返回任务 ID');
      if (!isStillRunning(id, started)) return false;
      let current = created;
      let lastPhaseKey = ''; let lastPartialKey = '';
      const deadline = Date.now() + (batchCount > 1 ? batchCount * 12 * 60 * 1000 : 15 * 60 * 1000);
      const metaToResult = (m: any, i: number, withElapsed: boolean): NonNullable<ImageNode['results']>[number] => {
        const slot = Number.isInteger(m.index) ? Number(m.index) : i;
        const warning = typeof m.size_warning === 'string' ? m.size_warning : undefined;
        return {
          url: String(m.url), filename: typeof m.filename === 'string' ? m.filename : undefined, bytes: Number(m.bytes ?? m.size) || undefined, taskId, note: prompt,
          width: Number(m.width) || undefined, height: Number(m.height) || undefined,
          upstreamWidth: Number(m.upstream_width) || undefined, upstreamHeight: Number(m.upstream_height) || undefined,
          sizeWarning: warning, batchIndex: slot,
          ...(withElapsed ? { elapsed: Math.max(1, Math.round((Date.now() - started) / 1000)) } : {}),
        };
      };
      while (!['completed', 'succeeded', 'success'].includes(String(current.status))) {
        if (current.status === 'failed') throw new Error(current.error || (editing ? '图像编辑失败' : '图片生成失败'));
        if (Date.now() > deadline) throw new Error('等待超过 15 分钟，请到任务中心查看结果，不要重复提交');
        if (!isStillRunning(id, started)) return false;
        const wait = Math.max(0, Math.floor((Date.now() - started) / 1000));
        const total = Math.max(1, Number(current.n) || batchCount);
        const doneCount = Number(current.completed_count ?? (Array.isArray(current.images) ? current.images.length : 0)) || 0;
        // v3.0 live results: each completed batch item is already final on disk and exposed in task.images.
        // Show it immediately instead of waiting for the last sibling; single-item tasks only send images on completion.
        if (total > 1 && Array.isArray(current.images) && current.images.length) {
          const partial = current.images.filter((m: any) => m && m.url).map((m: any, i: number) => metaToResult(m, i, false));
          const key = partial.map((r: any) => r.url).join('|');
          if (partial.length && key !== lastPartialKey) {
            lastPartialKey = key;
            commitNodes((prev) => prev.map((n) => {
              if (n.id !== id || n.type !== 'image' || !isStillRunning(id, started)) return n;
              const active = partial.find((r: any) => r.batchIndex === (n.activeResultIndex ?? 0)) || partial[partial.length - 1];
              return { ...n, result: active, results: partial, activeResultIndex: active.batchIndex ?? 0 };
            }));
          }
        }
        const progress = Math.max(0, Math.min(99, Number(current.progress) || 0));
        const stage = String(current.stage_label || '').trim() || (total > 1 && doneCount ? `已完成 ${doneCount}/${total} 张，正在绘制第 ${Math.min(total, doneCount + 1)} 张` : '正在生成');
        const statusText = total > 1 ? `${stage} · 已完成 ${doneCount}/${total} 张` : stage;
        const phaseKey = `${progress}|${statusText}|${current.stage || ''}`;
        if (phaseKey !== lastPhaseKey) {
          lastPhaseKey = phaseKey;
          commitNodes((prev) => prev.map((n) => (n.id === id && n.run.status === 'running' && n.run.startedAt === started
            ? { ...n, run: { ...n.run, progress, stageCode: String(current.stage || 'processing'), stageLabel: statusText, statusText, taskId } } : n)));
        }
        // Adaptive local polling: fast for responsive previews, relaxed for long jobs; never sleeps before the first query.
        const delay = wait < 5 ? 250 : wait < 20 ? 450 : wait < 60 ? 750 : 1100;
        await sleep(delay);
        if (!isStillRunning(id, started)) return false;
        current = await api<any>(`/v1/images/tasks/${encodeURIComponent(taskId)}`, { timeoutMs: 30000 });
      }
      if (!isStillRunning(id, started)) return false;
      const item = Array.isArray(current.data) ? current.data[0] : null;
      const total = Math.max(1, Number(current.n) || batchCount);
      const metas: any[] = total > 1
        ? (Array.isArray(current.images) && current.images.length ? current.images : (Array.isArray(current.data) ? current.data : []))
        : [item || (Array.isArray(current.images) ? current.images[0] : null)];
      if (!metas.length || metas.some((m) => !m || !m.url)) throw new Error('任务已完成，但没有返回全部图片地址');
      const elapsed = Math.max(1, Math.round((Date.now() - started) / 1000));
      const results: NonNullable<ImageNode['results']> = metas.map((m, i) => metaToResult(m, i, total === 1));
      const failures = (Array.isArray(current.failures) ? current.failures : []).map((f: any, i: number) => ({ index: Number.isInteger(f?.index) ? f.index : i, error: String(f?.error || f?.message || '生成失败').slice(0, 300) }));
      const firstActive = results.find((r) => r.batchIndex === 0) || results[0];
      const cleanNote = editing && current?.clean_output_effective === false && current?.clean_output_reason === 'copy_requested_conflict'
        ? '检测到文案需求：后端已自动停用绝对去字，保留海报文字与商品包装标签' : undefined;
      if (cleanNote) for (const r of results) r.cleanOutputNote = cleanNote;
      const doneText = total > 1
        ? `批量完成 ${results.length}/${total} 张${failures.length ? ` · ${failures.length} 张失败` : ''}`
        : (editing ? '图像编辑完成' : '图片生成完成');
      commitNodes((prev) => prev.map((n) => (n.id === id ? { ...n, result: firstActive, results, activeResultIndex: firstActive.batchIndex ?? 0, batchFailures: failures, run: { status: 'success', startedAt: started, elapsed, taskId, statusText: doneText, progress: 100 } } : n)));
      qc.invalidateQueries({ queryKey: ['media'] }); qc.invalidateQueries({ queryKey: ['tasks'] }); qc.invalidateQueries({ queryKey: ['status'] });
      return true;
    } catch (e) {
      if (!isStillRunning(id, started)) return false;
      failRun(id, started, (e as Error).message || (editing ? '图像编辑失败' : '图片生成失败'));
      return false;
    }
  }

  async function runVideo(snapshot: VideoNode, started: number, id: string): Promise<boolean> {
    const mode = snapshot.mode;
    const fromImage = mode === 'image';
    const fromVideo = mode === 'video';
    const fromOmni = mode === 'omni';
    // 视频生视频两种方式：edit 直接改写原片（时长=最终成片时长）；extend 从原片结尾续拍（成片=原片+新增）。
    const action: 'edit' | 'extend' = snapshot.videoAction === 'extend' ? 'extend' : 'edit';
    const what = fromVideo ? (action === 'extend' ? '续拍要求' : '编辑要求') : fromImage ? '运动描述' : fromOmni ? '创作提示词' : '视频提示词';
    const failLabel = fromVideo ? (action === 'extend' ? '视频续拍失败' : '视频编辑失败') : fromImage ? '图生视频失败' : fromOmni ? '全能参考生成失败' : '视频生成失败';
    let prompt = ''; let refs: string[] = []; let videos: string[] = [];
    // Auto multi-reference: a 图片素材 node can carry several images through one orange wire. Any video mode that
    // receives such a batch (or several named uploaded refs) is sent as video_mode="reference" so no image is dropped.
    let effectiveOmni = fromOmni;
    // Stable uploaded-asset ids aligned with refs[]/videos[]. Only used to turn readable @ mentions into canonical tokens.
    const imageIds: string[] = []; const videoIds: string[] = [];
    // Ordered display names for the actual attachments (images first, then videos) sent to /v1/videos as reference_labels.
    let referenceLabels: string[] = [];
    let mentionSource: PromptMention[] = []; let usedMentions: PromptMention[] = [];
    try {
      prompt = resolvePromptText(snapshot, what);
      mentionSource = promptMentionsFor(snapshot);
      usedMentions = activePromptMentions(prompt, mentionSource);
      const mentionRegistry = collectMentionAssets(nodesRef.current);
      let linkedChanged = false; let reconciled = false;
      // Rebind readable @filename mentions whose stored RefAsset id is stale after 图片素材 was replaced/re-uploaded.
      const healMentions = () => {
        if (reconciled || !usedMentions.length) return;
        reconciled = true;
        const attached = new Set([...imageIds, ...videoIds].filter(Boolean));
        const linked = relinkPromptMentions(prompt, mentionSource, mentionRegistry, attached);
        if (linked.changed) { mentionSource = linked.mentions; usedMentions = activePromptMentions(prompt, mentionSource); linkedChanged = true; }
      };
      const boundImageEdge = edgesRef.current.find((e) => e.to.node === id && e.to.port === 'image');
      const boundImageSource = nodesRef.current.find((n) => n.id === boundImageEdge?.from.node);
      const boundAssetPics = boundImageSource?.type === 'asset'
        ? (boundImageSource.assets?.length ? boundImageSource.assets : (boundImageSource.asset ? [boundImageSource.asset] : [])) : [];
      if (fromImage) {
        if (boundImageEdge && boundImageSource?.type === 'asset') {
          if (!boundAssetPics.length) throw new Error(`上游「${nodeLabel(boundImageSource, nodesRef.current)}」还没有输出图像（还没有上传图片），请先在图片素材节点上传`);
          for (const r of boundAssetPics) { refs.push(r.dataUrl); imageIds.push(r.id); }
          if (boundAssetPics.length > 1) effectiveOmni = true;
        } else {
          refs = [await resolveReference(snapshot, '起始首帧')];
          imageIds.push(uploadedAssetIdAtInput(id, 'image') || snapshot.draftImage?.id || '');
        }
      }
      if (fromVideo) {
        videos = [await resolveVideoReference(snapshot)];
        videoIds.push(uploadedAssetIdAtInput(id, 'video') || snapshot.draftVideo?.id || '');
        // 视频生视频也可以同时带参考图（橙色「参考图输入」或节点内本地上传的 draftImage）。
        // 之前这里只收 videos，导致接了「图片素材」的橙色线后图片根本没有进入请求体；现在一并送入 images[]。
        const boundImage = edgesRef.current.some((e) => e.to.node === id && e.to.port === 'image');
        if (boundImage || snapshot.draftImage?.dataUrl) {
          const _edge = edgesRef.current.find((e) => e.to.node === id && e.to.port === 'image');
          const _src = nodesRef.current.find((n) => n.id === _edge?.from.node);
          if (boundImage && _src?.type === 'asset') {
            for (const r of (_src.assets?.length ? _src.assets : (_src.asset ? [_src.asset] : []))) { refs.push(r.dataUrl); imageIds.push(r.id); }
          } else {
            refs = [await resolveReference(snapshot, '参考图')];
            imageIds.push(uploadedAssetIdAtInput(id, 'image') || snapshot.draftImage?.id || '');
          }
        }
      }
      if (fromOmni) {
        // 全能参考：橙色图片端口/紫色视频端口（若接线）排在前面，随后按节点内素材托盘的添加顺序依次送入。
        const local = Array.isArray(snapshot.omniRefs) ? snapshot.omniRefs : [];
        const wanted = Array.isArray(snapshot.omniRefIds) ? snapshot.omniRefIds : [];
        const missing = wanted.filter((key) => !local.some((r) => r.id === key));
        if (missing.length) throw new Error(`有 ${missing.length} 个本地参考素材尚未从本机缓存恢复，请稍候片刻重试，或移除后重新上传`);
        const boundImage = edgesRef.current.some((e) => e.to.node === id && e.to.port === 'image');
        const boundVideo = edgesRef.current.some((e) => e.to.node === id && e.to.port === 'video');
        if (boundImage) {
          const _edge = edgesRef.current.find((e) => e.to.node === id && e.to.port === 'image');
          const _src = nodesRef.current.find((n) => n.id === _edge?.from.node);
          if (_src?.type === 'asset' && ((_src.assets?.length || 0) > 0 || _src.asset)) {
            for (const r of (_src.assets?.length ? _src.assets : [_src.asset!])) {
              if (!refs.includes(r.dataUrl)) { refs.push(r.dataUrl); imageIds.push(r.id); }
            }
          } else { refs.push(await resolveReference(snapshot, '参考图')); imageIds.push(uploadedAssetIdAtInput(id, 'image')); }
        }
        if (boundVideo) { videos.push(await resolveVideoReference(snapshot)); videoIds.push(uploadedAssetIdAtInput(id, 'video')); }
        for (const r of local) {
          if (/^data:image\//.test(r.dataUrl)) { refs.push(r.dataUrl); imageIds.push(r.id); }
          else if (/^data:video\//.test(r.dataUrl)) { videos.push(r.dataUrl); videoIds.push(r.id); }
        }
        // v2.6.0: an @ mention of another uploaded canvas asset (not wired/local yet) opts it into this omni request.
        // Extras are appended in first-appearance order within their media kind; canonical numbers come from the real arrays.
        const localBytes = local.reduce((sum, r) => sum + (Number(r.size) || 0), 0);
        let extraBytes = 0;
        if (usedMentions.length) {
          healMentions();
          const registry = mentionRegistry;
          const byTextOrder = [...usedMentions].sort((a, b) => prompt.indexOf(a.label) - prompt.indexOf(b.label));
          for (const mention of byTextOrder) {
            if (imageIds.includes(mention.assetId) || videoIds.includes(mention.assetId)) continue;
            const asset = registry.find((a) => a.id === mention.assetId);
            if (!asset) continue; // reported below with the readable name, never silently renumbered
            if (asset.kind === 'video') { videos.push(asset.dataUrl); videoIds.push(asset.id); }
            else { refs.push(asset.dataUrl); imageIds.push(asset.id); }
            extraBytes += asset.size;
          }
        }
        if (!refs.length && !videos.length) throw new Error('全能参考至少需要一张参考图或一段参考视频：请上传素材，或连接图片素材/视频素材后再运行');
        if (refs.length + videos.length > MAX_REFERENCE_IMAGES) throw new Error(`全能参考素材合计最多 ${MAX_REFERENCE_IMAGES} 个（当前 ${refs.length} 张图 + ${videos.length} 段视频，含提示词 @ 自动纳入的上传素材）；请断开多余端口、移除部分素材或删除多余的 @ 引用`);
        if (localBytes + extraBytes > MAX_REFERENCE_TOTAL_BYTES) throw new Error(`本地与提示词引用的参考素材合计超过 ${MAX_REFERENCE_TOTAL_BYTES / (1024 * 1024)} MiB，请移除或压缩部分素材`);
      }
      // Non-omni tabs: explicitly named uploaded refs are appended too. With multiple images (or any ref in 文生视频)
      // the request is promoted to the same full-reference protocol instead of silently using only the first picture.
      if (!fromOmni && usedMentions.length) {
        healMentions();
        const ordered = [...usedMentions].sort((a, b) => prompt.indexOf(a.label) - prompt.indexOf(b.label));
        for (const mention of ordered) {
          if (imageIds.includes(mention.assetId) || videoIds.includes(mention.assetId)) continue;
          const asset = mentionRegistry.find((a) => a.id === mention.assetId);
          if (!asset) continue;
          if (asset.kind === 'video') { videos.push(asset.dataUrl); videoIds.push(asset.id); }
          else { refs.push(asset.dataUrl); imageIds.push(asset.id); }
          if (fromImage) effectiveOmni = true;
        }
      }
      if (!fromOmni && effectiveOmni && refs.length + videos.length > MAX_REFERENCE_IMAGES) {
        throw new Error(`参考素材合计最多 ${MAX_REFERENCE_IMAGES} 个（当前 ${refs.length} 张图 + ${videos.length} 段视频）；请断开多余端口、移除部分素材或删除多余的 @ 引用`);
      }
      // Editing shows readable labels; only now, against this request's actual attachments, emit @Image1/@Video1…
      const tokenById = new Map<string, string>();
      imageIds.forEach((assetId, i) => { if (assetId) tokenById.set(assetId, `@Image${i + 1}`); });
      videoIds.forEach((assetId, i) => { if (assetId) tokenById.set(assetId, `@Video${i + 1}`); });
      if (usedMentions.length) {
        healMentions();
        const rawVisible = prompt;
        const resolved = resolvePromptMentionsLenient(prompt, mentionSource, tokenById);
        prompt = resolved.text;
        if (linkedChanged || resolved.unresolved.length) {
          let visibleAfter = rawVisible;
          for (const m of resolved.unresolved) visibleAfter = visibleAfter.split(m.label).join((m.name || m.label.replace(/^@/, '')).trim());
          persistMentionRepair(snapshot, mentionSource, resolved.unresolved, visibleAfter);
        }
      }
      // Keep human-readable attachment names (灭霸.png / 小浣熊.png / …) in the upstream legend and upload probe.
      // Without them @Image1/@Image2 are anonymous numbers and the model can drift to the text-only appearance.
      const nameById = new Map<string, string>();
      for (const a of mentionRegistry) if (a.id && a.name) nameById.set(a.id, a.name);
      const labelOf = (assetId: string) => (assetId && nameById.get(assetId)) || '';
      referenceLabels = [...imageIds.map(labelOf), ...videoIds.map(labelOf)];
    } catch (e) { markInvalid(id, (e as Error).message); return false; }
    markRunning(id, started, fromVideo
      ? (action === 'extend' ? '正在提交视频续拍任务…' : '正在提交视频编辑任务…')
      : fromImage ? (effectiveOmni ? `正在提交 ${refs.length} 张参考图的全能参考任务…` : '正在提交图生视频任务…') : effectiveOmni ? '正在提交全能参考任务…' : '正在创建视频任务…');
    try {
      const body: Record<string, unknown> = { model: snapshot.model, prompt, duration: Number(snapshot.duration) || 8 };
      // Video-to-video omits size so the output keeps the reference clip's own frame; edit/extend is explicit.
      if (!fromVideo && snapshot.size && snapshot.size !== 'auto') body.size = snapshot.size;
      if (refs.length) body.images = refs;
      if (videos.length || fromVideo) body.videos = videos;
      if (referenceLabels.some(Boolean)) body.reference_labels = referenceLabels;
      if (fromVideo) body.video_mode = action;
      if (effectiveOmni) body.video_mode = 'reference';
      const created = await api<any>('/v1/videos', { method: 'POST', body, timeoutMs: 60000 });
      const taskId = String(created?.id || created?.task_id || '');
      if (!taskId) throw new Error('后端没有返回视频任务 ID');
      if (!isStillRunning(id, started)) return false;
      let current = created;
      const deadline = Date.now() + 20 * 60 * 1000;
      let lastPhaseKey = '';
      while (!['succeeded', 'completed', 'success'].includes(String(current.status))) {
        if (current.status === 'failed') throw new Error(current.error || failLabel);
        if (Date.now() > deadline) throw new Error('等待超过 20 分钟，请到任务中心查看结果，不要重复提交');
        if (!isStillRunning(id, started)) return false;
        const wait = Math.max(0, Math.floor((Date.now() - started) / 1000));
        const progress = Math.max(0, Math.min(99, Number(current.progress) || 0));
        const label = String(current.stage_label || '').trim() || `任务 ${taskId.slice(0, 12)} · ${current.status || '处理中'}`;
        const attachProbe = current.attachment_probe || created.attachment_probe;
        const phaseKey = `${progress}|${label}|${current.stage || ''}|${current.account || ''}|${attachProbe?.status || ''}|${attachProbe?.mounted ?? ''}|${attachProbe?.events?.length || 0}`;
        if (phaseKey !== lastPhaseKey) {
          lastPhaseKey = phaseKey;
          commitNodes((prev) => prev.map((n) => (n.id === id && n.run.status === 'running' && n.run.startedAt === started
            ? { ...n, run: { ...n.run, progress, stageCode: String(current.stage || 'processing'), stageLabel: label, statusText: label, taskId, attachProbe: attachProbe || n.run.attachProbe } } : n)));
        }
        // Poll immediately first, then adapt: 250ms while fresh, still sub-second/minimal local traffic for long renders.
        const delay = wait < 3 ? 250 : wait < 15 ? 500 : wait < 45 ? 850 : 1250;
        await sleep(delay);
        if (!isStillRunning(id, started)) return false;
        current = await api<any>(`/v1/videos/${encodeURIComponent(taskId)}`, { timeoutMs: 30000 });
      }
      if (!isStillRunning(id, started)) return false;
      const url = current?.result?.url || current?.url || current?.output?.[0]?.url || '';
      const bytes = current?.result?.bytes || current?.bytes;
      if (!url) throw new Error('任务已完成，但没有返回视频地址');
      const elapsed = Math.max(1, Math.round((Date.now() - started) / 1000));
      const doneLabel = fromVideo ? (action === 'extend' ? '视频续拍完成' : '视频编辑完成') : effectiveOmni ? '全能参考生成完成' : fromImage ? '图生视频完成' : '视频生成完成';
      const result: NonNullable<VideoNode['result']> = { url, filename: typeof current?.result?.filename === 'string' ? current.result.filename : undefined, bytes, taskId, elapsed, note: prompt, sourceMode: effectiveOmni ? 'omni' : mode, ...(fromVideo ? { videoAction: action } : {}) };
      const finalProbe = current.attachment_probe || created.attachment_probe;
      commitNodes((prev) => prev.map((n) => (n.id === id ? { ...n, result, run: { status: 'success', startedAt: started, elapsed, taskId, statusText: doneLabel, progress: 100, attachProbe: finalProbe || n.run.attachProbe } } : n)));
      qc.invalidateQueries({ queryKey: ['media'] }); qc.invalidateQueries({ queryKey: ['tasks'] }); qc.invalidateQueries({ queryKey: ['status'] });
      return true;
    } catch (e) {
      if (!isStillRunning(id, started)) return false;
      failRun(id, started, (e as Error).message || failLabel);
      return false;
    }
  }

  async function runNode(id: string): Promise<boolean> {
    const snapshot = nodesRef.current.find((n) => n.id === id);
    if (!snapshot || snapshot.run.status === 'running') return false;
    const started = Date.now();
    if (snapshot.type === 'prompt' || snapshot.type === 'asset' || snapshot.type === 'videoAsset' || snapshot.type === 'preview') return true;
    if (snapshot.type === 'chat') return runChat(snapshot, started, id);
    if (snapshot.type === 'image') return runImage(snapshot, started, id);
    if (snapshot.type === 'video') return runVideo(snapshot, started, id);
    return true;
  }

  async function runWorkflow() {
    if (workflowRunningRef.current || workflowRunning) return;
    const queue = topoOrder(nodesRef.current, edgesRef.current).filter((n) => RUNNABLE_TYPES.includes(n.type));
    if (!queue.length) { notify('画布中还没有可运行的节点', 'warning', '从左侧节点库添加「对话模型」「图像生成」或「视频生成」'); return; }
    workflowRunningRef.current = true; setWorkflowRunning(true);
    let ok = 0; let failed = 0;
    try {
      for (const item of queue) {
        const current = nodesRef.current.find((n) => n.id === item.id);
        if (!current || current.run.status === 'running') continue;
        const success = await runNode(item.id);
        const after = nodesRef.current.find((n) => n.id === item.id);
        if (success) ok += 1;
        else if (after?.run.status === 'error') failed += 1;
      }
    } finally {
      workflowRunningRef.current = false; setWorkflowRunning(false);
      // Result cards grow when media / replies arrive: re-frame the finished graph once everything is painted.
      window.setTimeout(() => requestAnimationFrame(() => fitView()), 90);
    }
    notify(failed ? `工作流执行完毕：${ok} 个完成，${failed} 个未通过` : `工作流执行完毕：${ok} 个节点已输出`, failed ? 'warning' : 'success', failed ? '未通过的节点已在画布上标出原因，修正后重试即可' : '所有生成结果与对话输出已写回对应节点');
  }

  /* ------------------------------ drag from library / double-click quick add ------------------------------ */

  function onStageDragOver(e: ReactDragEvent<HTMLDivElement>) {
    if (Array.from(e.dataTransfer.types).includes('application/x-muse-node')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
  }
  function onStageDrop(e: ReactDragEvent<HTMLDivElement>) {
    const type = e.dataTransfer.getData('application/x-muse-node') as CanvasNodeType;
    if (!type || !LIBRARY_ORDER.includes(type)) return;
    e.preventDefault();
    const stage = stageRef.current; if (!stage) return;
    const rect = stage.getBoundingClientRect(); const v = viewRef.current;
    addNode(type, { x: (e.clientX - rect.left - v.x) / v.zoom, y: (e.clientY - rect.top - v.y) / v.zoom });
  }
  function onStageDoubleClick(e: ReactMouseEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (target.closest('.canvas-node, .canvas-ui, .canvas-group, .c-edge-hit, .c-edge-x, button, input, textarea, select')) return;
    const stage = e.currentTarget; const rect = stage.getBoundingClientRect(); const v = viewRef.current;
    const sx = e.clientX - rect.left; const sy = e.clientY - rect.top;
    const menuW = 232; const menuH = 294;
    setTemplateOpen(false); setQuickQuery('');
    setQuickAdd({
      sx: Math.max(10, Math.min(sx, rect.width - menuW - 10)), sy: Math.max(10, Math.min(sy, rect.height - menuH - 10)),
      wx: (sx - v.x) / v.zoom, wy: (sy - v.y) / v.zoom,
    });
  }

  /* ------------------------------ derived render data ------------------------------ */

  const runningCount = nodes.filter((n) => n.run.status === 'running').length;
  const runnableCount = nodes.filter((n) => RUNNABLE_TYPES.includes(n.type)).length;
  const busy = workflowRunning || runningCount > 0;
  const selectedNodes = nodes.filter((n) => selectedNodeIds.includes(n.id));
  const selectedGroup = selectedGroupId ? groups.find((g) => g.id === selectedGroupId) || null : null;
  const selectedAccent = selectedNodes.length ? (selectedNodes[0].color || NODE_META[selectedNodes[0].type].accent) : '#7c8cff';
  const canUndo = pastRef.current.length > 0; const canRedo = futureRef.current.length > 0;
  const edgeColor: Record<PortType, string> = { text: '#55c8ff', image: '#ffb35c', video: '#b39bff' };
  const quickTerm = quickQuery.trim().toLowerCase();
  const quickItems = LIBRARY_ORDER.filter((type) => { const m = NODE_META[type]; return !quickTerm || m.label.includes(quickTerm) || m.english.toLowerCase().includes(quickTerm) || m.blurb.includes(quickTerm) || type.includes(quickTerm); });

  useEffect(() => {
    if (!quickAdd) return undefined;
    const raf = requestAnimationFrame(() => quickInputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [quickAdd]);

  return (
    <div className={`canvas-shell${panning ? ' is-panning' : ''}${connecting ? ' is-connecting' : ''}${spaceHeld || canvasMode === 'hand' ? ' is-hand' : ''}`} data-testid="page-canvas">
      <header className="canvas-topbar" data-testid="canvas-topbar">
        <div className="canvas-brand">
          <span className="canvas-brand-icon"><Workflow size={19} strokeWidth={2} /></span>
          <div className="canvas-brand-copy">
            <span className="canvas-eyebrow">FLOW CANVAS</span>
            <h1 className="canvas-title">创作画布</h1>
          </div>
        </div>
        <div className="canvas-doc-meta">
          <span className="canvas-doc-name" data-testid="canvas-name">{workflowName}</span>
          <span className="canvas-meta-chip" title="节点数量"><CircuitBoard size={12} /><b>{nodes.length}</b> 节点</span>
          <span className="canvas-meta-chip" title="连线数量"><GitFork size={12} /><b>{edges.length}</b> 连线</span>
          {groups.length ? <span className="canvas-meta-chip" title="分组数量"><FolderPlus size={12} /><b>{groups.length}</b> 分组</span> : null}
        </div>
        <div className="canvas-top-spacer" />
        <button type="button" className="c-top-icon" data-testid="canvas-undo" disabled={!canUndo || busy} onClick={undo} title="撤销（Ctrl+Z）" aria-label="撤销"><Undo2 size={15} /></button>
        <button type="button" className="c-top-icon" data-testid="canvas-redo" disabled={!canRedo || busy} onClick={redo} title="重做（Ctrl+Y / Ctrl+Shift+Z）" aria-label="重做"><Redo2 size={15} /></button>
        <div className={`canvas-save canvas-save-${saveState}`} data-testid="canvas-save-state" title={saveState === 'limited' ? '图片数据过大，超出浏览器本地存储上限；本次会话内仍可正常使用' : '工作流自动保存在本机，重新打开应用后会恢复'}>
          {saveState === 'saving' ? <LoaderCircle size={13} className="spin" /> : saveState === 'limited' ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}
          <span>{saveState === 'saving' ? '保存中…' : saveState === 'limited' ? '仅本次会话保存' : '已自动保存'}</span>
        </div>
        <div className="canvas-template-wrap">
          <button type="button" className="c-top-btn" data-testid="canvas-template-btn" disabled={busy} title="切换示例工作流" aria-haspopup="menu" aria-expanded={templateOpen} onClick={() => { setTemplateOpen((v) => !v); setQuickAdd(null); }}>
            <Layers size={14} /><span>模板</span><ChevronDown size={13} className={templateOpen ? 'rot-open' : ''} />
          </button>
          {templateOpen ? (
            <>
              <div className="canvas-menu-backdrop" onPointerDown={() => setTemplateOpen(false)} />
              <div className="canvas-template-menu" role="menu" data-testid="canvas-template-menu">
                <div className="canvas-menu-title">工作流模板</div>
                {TEMPLATES.map((tpl) => (
                  <button key={tpl.id} type="button" role="menuitem" className="canvas-template-item" data-testid={`template-${tpl.id}`} onClick={() => requestTemplate(tpl.id)}>
                    <span className="canvas-template-item-name">{tpl.name}<em>{tpl.tag}</em></span>
                    <span className="canvas-template-item-desc">{tpl.desc}</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </div>
        <input ref={importInputRef} type="file" accept=".json,application/json" hidden data-testid="canvas-import-input" onChange={onImportFile} />
        <button type="button" className="c-top-btn" data-testid="canvas-import-btn" disabled={busy} title="从 .json 工作流文件导入（替换当前画布，可撤销）" onClick={() => { setQuickAdd(null); setTemplateOpen(false); importInputRef.current?.click(); }}>
          <FileUp size={14} /><span className="c-top-label">导入</span>
        </button>
        <button type="button" className="c-top-btn" data-testid="canvas-export-btn" title="把当前工作流导出为 .json 文件" onClick={exportWorkflow}>
          <Download size={14} /><span className="c-top-label">导出</span>
        </button>
        <button type="button" className="c-top-btn c-run-primary" data-testid="canvas-run-all" disabled={busy || runnableCount === 0} onClick={() => { void runWorkflow(); }} title="按连线顺序运行全部可运行节点">
          {busy ? <LoaderCircle size={14} className="spin" /> : <Play size={14} fill="currentColor" />}
          <span>{busy ? (workflowRunning ? `工作流运行中${runningCount > 1 ? ` · ${runningCount}` : ''}` : `节点运行中 · ${runningCount}`) : '运行工作流'}</span>
        </button>
      </header>

      <div className={`canvas-workspace${libraryOpen ? ' is-library-open' : ' is-library-collapsed'}`}>
        <aside className={`canvas-library${libraryOpen ? '' : ' is-collapsed'}`} data-testid="canvas-library">
          {libraryOpen ? (
            <>
              <div className="canvas-library-head">
                <div className="canvas-library-heading">
                  <span className="canvas-library-title">节点库</span>
                  <span className="canvas-library-eyebrow">NODES</span>
                </div>
                <button type="button" className="canvas-library-collapse" aria-label="收起节点库" title="收起节点库" data-testid="canvas-library-collapse" onClick={() => toggleLibrary(false)}><PanelLeftClose size={15} /></button>
              </div>
              <div className="canvas-library-sub">点击添加，或拖入画布</div>
              <div className="canvas-library-group-title">输入</div>
              <div className="canvas-library-list">
                {LIBRARY_ORDER.filter((type) => NODE_META[type].family === 'input').map((type) => {
                  const meta = NODE_META[type]; const Icon = LIB_ICONS[type];
                  return (
                    <button key={type} type="button" className={`canvas-library-item lib-${type}`} data-testid={`canvas-add-${type}`} title={`添加${meta.label}节点`}
                      style={{ '--lib-accent': meta.accent } as CSSProperties}
                      onClick={() => addNode(type)} draggable
                      onDragStart={(e) => { e.dataTransfer.setData('application/x-muse-node', type); e.dataTransfer.effectAllowed = 'copy'; }}>
                      <span className="canvas-library-icon"><Icon size={15} strokeWidth={2} /></span>
                      <span className="canvas-library-copy"><span className="canvas-library-name">{meta.label}</span><span className="canvas-library-desc">{meta.blurb}</span></span>
                      <Plus size={13} className="canvas-library-plus" />
                    </button>
                  );
                })}
              </div>
              <div className="canvas-library-group-title">生成</div>
              <div className="canvas-library-list">
                {LIBRARY_ORDER.filter((type) => NODE_META[type].family === 'model').map((type) => {
                  const meta = NODE_META[type]; const Icon = LIB_ICONS[type];
                  return (
                    <button key={type} type="button" className={`canvas-library-item lib-${type}`} data-testid={`canvas-add-${type}`} title={`添加${meta.label}节点`}
                      style={{ '--lib-accent': meta.accent } as CSSProperties}
                      onClick={() => addNode(type)} draggable
                      onDragStart={(e) => { e.dataTransfer.setData('application/x-muse-node', type); e.dataTransfer.effectAllowed = 'copy'; }}>
                      <span className="canvas-library-icon"><Icon size={15} strokeWidth={2} /></span>
                      <span className="canvas-library-copy"><span className="canvas-library-name">{meta.label}</span><span className="canvas-library-desc">{meta.blurb}</span></span>
                      <Plus size={13} className="canvas-library-plus" />
                    </button>
                  );
                })}
              </div>
              <div className="canvas-library-group-title">输出</div>
              <div className="canvas-library-list">
                {LIBRARY_ORDER.filter((type) => NODE_META[type].family === 'output').map((type) => {
                  const meta = NODE_META[type]; const Icon = LIB_ICONS[type];
                  return (
                    <button key={type} type="button" className={`canvas-library-item lib-${type}`} data-testid={`canvas-add-${type}`} title={`添加${meta.label}节点`}
                      style={{ '--lib-accent': meta.accent } as CSSProperties}
                      onClick={() => addNode(type)} draggable
                      onDragStart={(e) => { e.dataTransfer.setData('application/x-muse-node', type); e.dataTransfer.effectAllowed = 'copy'; }}>
                      <span className="canvas-library-icon"><Icon size={15} strokeWidth={2} /></span>
                      <span className="canvas-library-copy"><span className="canvas-library-name">{meta.label}</span><span className="canvas-library-desc">{meta.blurb}</span></span>
                      <Plus size={13} className="canvas-library-plus" />
                    </button>
                  );
                })}
              </div>
              <div className="canvas-library-legend">
                <span><i className="c-dot port-text" />文本流</span>
                <span><i className="c-dot port-image" />图像流</span>
                <span><i className="c-dot port-video" />视频流</span>
              </div>
            </>
          ) : (
            <div className="canvas-rail">
              <button type="button" className="canvas-library-expand" aria-label="展开节点库" title="展开节点库" data-testid="canvas-library-expand" onClick={() => toggleLibrary(true)}><PanelLeftOpen size={18} /><span>节点</span></button>
              <div className="canvas-rail-legend"><i className="c-dot port-text" /><i className="c-dot port-image" /><i className="c-dot port-video" /></div>
            </div>
          )}
        </aside>

        <div
          ref={stageRef}
          className={`canvas-stage${panning ? ' is-panning' : ''}${connecting ? ' is-connecting' : ''}`}
          data-testid="canvas-stage"
          onPointerDown={onStagePointerDown} onPointerMove={onStagePointerMove} onPointerUp={endStageGesture} onPointerCancel={cancelStageGesture}
          onDoubleClick={onStageDoubleClick} onDragOver={onStageDragOver} onDrop={onStageDrop}
        >
          <div className="canvas-atmosphere" aria-hidden="true" />
          <div className="canvas-grid" aria-hidden="true" style={{
            backgroundSize: `${24 * view.zoom}px ${24 * view.zoom}px, ${120 * view.zoom}px ${120 * view.zoom}px`,
            backgroundPosition: `${view.x}px ${view.y}px, ${view.x}px ${view.y}px`,
          }} />

          <div className="canvas-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`, transformOrigin: '0 0' }}>
            {groups.map((g) => (
              <CanvasGroupView key={g.id} group={g} selected={selectedGroupId === g.id} dragging={activeGroupId === g.id}
                memberCount={nodesInGroup(g, nodes, nodeHeightsRef.current).length}
                onSelect={selectGroup} onDragStart={startGroupDrag} onResizeStart={startGroupResize} onRename={renameGroup} />
            ))}
            <svg className="canvas-edges" width={1} height={1} aria-hidden="true">
              {edges.map((e) => {
                const a = portPositions[`${e.from.node}:out:${e.from.port}`]; const b = portPositions[`${e.to.node}:in:${e.to.port}`];
                if (!a || !b) return null;
                const d = edgePath(a.x, a.y, b.x, b.y); const mid = edgeMidpoint(a.x, a.y, b.x, b.y);
                const target = nodes.find((n) => n.id === e.to.node);
                const active = target?.run.status === 'running';
                return (
                  <g key={e.id} className={`c-edge-group type-${e.type}${selectedEdgeId === e.id ? ' is-selected' : ''}${active ? ' is-active' : ''}`} data-testid="canvas-edge" data-edge-id={e.id} data-edge-type={e.type}
                    data-from-node={e.from.node} data-from-port={e.from.port} data-to-node={e.to.node} data-to-port={e.to.port} style={{ '--edge-color': edgeColor[e.type] } as CSSProperties}>
                    <path className="c-edge-glow" d={d} />
                    <path className="c-edge-line" d={d} />
                    {active ? <path className="c-edge-flow" d={d} /> : null}
                    <path className="c-edge-hit" d={d} onPointerDown={(ev) => { ev.stopPropagation(); setSelectedEdgeId(e.id); setSelectedNodeIds([]); setSelectedGroupId(null); setQuickAdd(null); }} />
                    <g className="c-edge-x" transform={`translate(${mid.x}, ${mid.y})`} onPointerDown={(ev) => { ev.stopPropagation(); deleteEdge(e.id); }} role="button" aria-label="删除这条连线">
                      <circle r={10} /><path d="M -3.2 -3.2 L 3.2 3.2 M 3.2 -3.2 L -3.2 3.2" />
                    </g>
                  </g>
                );
              })}
              {connecting ? (() => {
                const a = portPositions[`${connecting.node}:out:${connecting.port}`];
                if (!a) return null;
                return <path className={`c-edge-preview type-${connecting.type}`} d={edgePath(a.x, a.y, connectCursor.x, connectCursor.y)} style={{ stroke: edgeColor[connecting.type] }} />;
              })() : null}
            </svg>

            {nodes.map((node) => {
              const mentionEditing = node.type === 'video' || node.type === 'image' || (node.type === 'prompt' && edges.some((e) => e.from.node === node.id && e.from.port === 'text' && nodes.some((n) => n.id === e.to.node && (n.type === 'video' || n.type === 'image') && e.to.port === 'text')));
              return (
              <CanvasNodeView
                key={node.id} node={node} nodes={nodes} inputs={inputStates[node.id] || {}} selected={selectedNodeIds.includes(node.id)} now={now} panOnly={spaceHeld || canvasMode === 'hand'}
                onSelect={onSelectNode} onDragStart={startNodeDrag} onUpdate={updateNode} onDelete={deleteNode} onDuplicate={duplicateNodeById}
                onRun={(id) => { void runNode(id); }} onStartConnect={startConnect} onPickFile={pickFile} onPickVideo={pickVideoFile} onAddOmniRefs={addOmniRefs} onAddImageRefs={addImageRefs} onDownload={downloadOriginal}
                mentionsEnabled={mentionEditing}
              />
              );
            })}
          </div>

          {nodes.length === 0 ? (
            <div className="canvas-empty canvas-ui" data-testid="canvas-empty" onPointerDown={(e) => e.stopPropagation()}>
              <div className="canvas-empty-orb"><Workflow size={30} strokeWidth={1.6} /></div>
              <div className="canvas-empty-title">画布还是空的</div>
              <div className="canvas-empty-desc">从左侧节点库点击或拖入节点，双击画布空白处也能快速添加。<br />把文本、图片、对话与生成模型用端口连起来，或先加载一套示例工作流。</div>
              <div className="canvas-empty-actions">
                <button type="button" className="c-top-btn c-run-primary" data-testid="canvas-empty-template" onClick={() => requestTemplate('pipeline')}><Sparkles size={14} /><span>加载「灵感流水线」</span></button>
                <button type="button" className="c-top-btn" data-testid="canvas-empty-add" onClick={() => addNode('prompt')}><Plus size={14} /><span>添加第一个节点</span></button>
              </div>
            </div>
          ) : null}

          {quickAdd ? (
            <>
              <div className="canvas-quick-backdrop canvas-ui" onPointerDown={(e) => { e.stopPropagation(); setQuickAdd(null); }} />
              <div className="canvas-quickadd canvas-ui" data-testid="canvas-quickadd" style={{ left: quickAdd.sx, top: quickAdd.sy }} onPointerDown={(e) => e.stopPropagation()}>
                <div className="canvas-quickadd-head"><Search size={13} /><input ref={quickInputRef} value={quickQuery} onChange={(e) => setQuickQuery(e.target.value)} placeholder="搜索节点并回车添加…" data-testid="canvas-quickadd-search" spellCheck={false}
                  onKeyDown={(e) => { if (e.key === 'Enter' && quickItems[0]) { e.preventDefault(); addNode(quickItems[0], { x: quickAdd.wx, y: quickAdd.wy }); } else if (e.key === 'Escape') { e.preventDefault(); setQuickAdd(null); } }} /></div>
                <div className="canvas-quickadd-list">
                  {quickItems.length ? quickItems.map((type) => { const meta = NODE_META[type]; const Icon = LIB_ICONS[type]; return (
                    <button key={type} type="button" className="canvas-quickadd-item" data-testid={`quickadd-${type}`} style={{ '--lib-accent': meta.accent } as CSSProperties} onClick={() => addNode(type, { x: quickAdd.wx, y: quickAdd.wy })}>
                      <span className="canvas-library-icon"><Icon size={15} strokeWidth={2} /></span><span className="canvas-library-copy"><span className="canvas-library-name">{meta.label}</span><span className="canvas-library-desc">{meta.blurb}</span></span>
                    </button>); }) : <div className="canvas-quickadd-empty">没有匹配的节点</div>}
                </div>
                <div className="canvas-quickadd-foot">Enter 添加第一个 · Esc 关闭</div>
              </div>
            </>
          ) : null}

          {selectedNodes.length || selectedGroup ? null : (
            <div className="canvas-hints canvas-ui" onPointerDown={(e) => e.stopPropagation()}>
              <MousePointer2 size={12} /><span>拖空白框选</span><i>·</i><span>中键 / 空格拖动平移</span><i>·</i><span>滚轮缩放</span><i>·</i><span>拖端口连线 / 重连</span><i>·</i><span>Ctrl+Z 撤销</span>
            </div>
          )}

          <div className="canvas-dock canvas-ui" onPointerDown={(e) => e.stopPropagation()}>
            <div className="canvas-mode-toggle" role="group" aria-label="画布工具">
              <button type="button" className={canvasMode === 'select' ? 'is-active' : ''} data-testid="canvas-mode-select" aria-pressed={canvasMode === 'select'} title="选择 / 框选模式（拖空白框选多个节点）" onClick={() => setMode('select')}><MousePointer2 size={14} /></button>
              <button type="button" className={canvasMode === 'hand' ? 'is-active' : ''} data-testid="canvas-mode-hand" aria-pressed={canvasMode === 'hand'} title="抓手模式（只平移画布，不改动节点）" onClick={() => setMode('hand')}><Hand size={14} /></button>
            </div>
            <div className="canvas-zoom" data-testid="canvas-zoom">
              <button type="button" aria-label="缩小画布" title="缩小" data-testid="canvas-zoom-out" onClick={() => zoomAt(0.86)}><ZoomOut size={14} /></button>
              <button type="button" className="canvas-zoom-value" title="重置为 100%" data-testid="canvas-zoom-value" onClick={() => zoomAt(1 / view.zoom)}>{Math.round(view.zoom * 100)}%</button>
              <button type="button" aria-label="放大画布" title="放大" data-testid="canvas-zoom-in" onClick={() => zoomAt(1.16)}><ZoomIn size={14} /></button>
              <span className="canvas-zoom-sep" />
              <button type="button" aria-label="适应画布" title="适应画布（Fit）" data-testid="canvas-fit" onClick={fitView}><Scan size={14} /></button>
            </div>
          </div>

          {marquee ? <div className="canvas-marquee" data-testid="canvas-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} /> : null}

          {selectedGroup ? (
            <div className="canvas-selection-pill canvas-ui" onPointerDown={(e) => e.stopPropagation()} data-testid="canvas-selection-pill">
              <span className="canvas-selection-dot" style={{ background: selectedGroup.color }} />
              <span className="canvas-selection-name" data-testid="selection-label">{selectedGroup.title}</span>
              <span className="canvas-selection-note">{nodesInGroup(selectedGroup, nodes, nodeHeightsRef.current).length} 个节点</span>
              <span className="canvas-swatch-divider" />
              <div className="canvas-swatches" data-testid="group-colors">
                {GROUP_COLOR_PRESETS.map((c) => (
                  <button key={c.value} type="button" className={`c-swatch${selectedGroup.color === c.value ? ' is-active' : ''}`} style={{ '--sw': c.value } as CSSProperties} title={`分组颜色：${c.label}`} aria-label={`分组颜色：${c.label}`} data-testid={`group-color-${c.value}`} onClick={() => recolorGroup(c.value)} />
                ))}
              </div>
              <button type="button" title="复制分组及其节点（Ctrl+D）" data-testid="selection-duplicate" onClick={() => duplicateGroup(selectedGroup.id)}><Copy size={12} />复制</button>
              <button type="button" className="danger" title="解散分组，保留其中节点（Delete）" data-testid="selection-ungroup" onClick={() => deleteGroup()}><Ungroup size={12} />解散</button>
            </div>
          ) : selectedNodes.length ? (
            <div className="canvas-selection-pill canvas-ui" onPointerDown={(e) => e.stopPropagation()} data-testid="canvas-selection-pill">
              <span className="canvas-selection-dot" style={{ background: selectedAccent }} />
              <span className="canvas-selection-name" data-testid="selection-label">{selectedNodes.length === 1 ? nodeLabel(selectedNodes[0], nodes) : `已选 ${selectedNodes.length} 个节点`}</span>
              <span className="canvas-swatch-divider" />
              <div className="canvas-swatches" data-testid="node-colors">
                <button type="button" className={`c-swatch c-swatch-reset${selectedNodes.every((n) => !n.color) ? ' is-active' : ''}`} title="恢复类型默认色" aria-label="恢复类型默认色" data-testid="node-color-default" onClick={() => applyAccentToSelection(undefined)}><X size={10} /></button>
                {NODE_COLOR_PRESETS.map((c) => (
                  <button key={c.value} type="button" className={`c-swatch${selectedNodes.every((n) => n.color === c.value) ? ' is-active' : ''}`} style={{ '--sw': c.value } as CSSProperties} title={`节点颜色：${c.label}`} aria-label={`节点颜色：${c.label}`} data-testid={`node-color-${c.value}`} onClick={() => applyAccentToSelection(c.value)} />
                ))}
              </div>
              <button type="button" title="把选中节点打组（Ctrl+G）" data-testid="selection-group" onClick={groupSelection}><FolderPlus size={12} />打组</button>
              <button type="button" title="复制选中节点（Ctrl+D）" data-testid="selection-duplicate" onClick={() => duplicateNodes(selectedNodeIds)}><Copy size={12} />复制</button>
              <button type="button" className="danger" title="删除选中节点（Delete）" data-testid="selection-delete" onClick={() => deleteNodes(selectedNodeIds)}><Trash2 size={12} />删除</button>
            </div>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        open={pendingTemplate !== null} title="切换工作流模板？"
        message={<><b>{pendingTemplate ? TEMPLATES.find((tpl) => tpl.id === pendingTemplate)?.name : ''}</b> 会替换当前画布上的 {nodes.length} 个节点、{edges.length} 条连线{groups.length ? `和 ${groups.length} 个分组` : ''}。替换后可用 Ctrl+Z 撤销；已经生成的媒体仍保留在媒体库。</>}
        confirmLabel="替换当前画布" cancelLabel="保留当前画布" onConfirm={() => { if (pendingTemplate) applyTemplate(pendingTemplate); }} onCancel={() => setPendingTemplate(null)}
      />
      <ConfirmDialog
        open={pendingImport !== null} title="导入工作流并替换当前画布？"
        message={<><b>{pendingImport?.name}</b> 包含 {pendingImport?.nodes.length || 0} 个节点、{pendingImport?.edges.length || 0} 条连线、{pendingImport?.groups.length || 0} 个分组，将替换当前画布。导入后可用 Ctrl+Z 撤销；已经生成的媒体仍保留在媒体库。</>}
        confirmLabel="导入并替换" cancelLabel="取消" onConfirm={confirmImport} onCancel={() => setPendingImport(null)}
      />
    </div>
  );
}
