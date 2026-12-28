import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle, CheckCircle2, Clapperboard, Copy, Download, Eye, FileImage, Film, Image as ImageIcon, ImagePlus, LoaderCircle,
  Layers, MessageSquareText, Play, SendHorizontal, Settings2, Sparkles, Trash2, Type, Upload, X,
} from 'lucide-react';
import { formatBytes } from '../lib/format';
import { mediaUrl } from '../lib/bridge';
import { ACCEPTED_IMAGE_TYPES, ACCEPTED_VIDEO_TYPES } from './assets';
import {
  CHAT_MODELS, DEFAULT_IMAGE_RESOLUTION, IMAGE_BATCH_COUNTS, IMAGE_EDIT_SIZES, IMAGE_MODELS, IMAGE_RESOLUTIONS, IMAGE_SIZES, NODE_HEADER_H, NODE_META, NODE_WIDTH, PORTS, PORT_TYPE_LABEL, VIDEO_DURATIONS,
  fitImageResolution, imageCopyIntent, imageTargetSummary,
  OMNI_MAX_REFS, VIDEO_IMAGE_RATIOS, VIDEO_MODELS, VIDEO_RATIOS, VIDEO_V2V_RATIOS, durationLabel, ratioLabel, type CanvasNode, type CanvasNodeType, type ChatMessage,
  type ImageNode, type PromptNode, type AssetNode, type VideoAssetNode, type ChatNode, type VideoNode, type RefAsset, type RunStatus, type PromptMention, type AttachmentProbe,
} from './model';
import { collectMentionAssets, filterMentionAssets, findMentionTrigger, makeMentionLabel, type MentionAsset } from './mentions';

export interface BoundInput { connected: boolean; value: string; values?: string[]; sourceLabel: string; sourceType?: CanvasNodeType; status?: RunStatus; }
export interface NodeInputStates { text?: BoundInput; image?: BoundInput; video?: BoundInput; }

const ICONS: Record<CanvasNodeType, typeof Type> = {
  prompt: Type, asset: ImagePlus, videoAsset: Film, chat: MessageSquareText, image: ImageIcon, video: Clapperboard, preview: Eye,
};
/* Input sockets live in a compact labelled socket rail directly under the title bar; outputs sit on
 * the right edge at title-bar height — the same left-inputs / right-outputs reading order as ComfyUI. */
const portTop = (dir: 'in' | 'out', index: number) => (dir === 'out' ? NODE_HEADER_H / 2 : NODE_HEADER_H + 16 + index * 20);
const RUNNABLE = new Set<CanvasNodeType>(['chat', 'image', 'video']);
export interface UpdateOptions { coalesce?: string; }

interface Props {
  node: CanvasNode;
  nodes: CanvasNode[];
  inputs: NodeInputStates;
  selected: boolean;
  panOnly: boolean;
  now: number;
  onSelect: (id: string, additive: boolean) => void;
  onDragStart: (e: ReactPointerEvent, id: string) => void;
  onUpdate: (id: string, patch: Record<string, unknown> | ((n: CanvasNode) => Record<string, unknown>), options?: UpdateOptions) => void;
  onDelete: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRun: (id: string) => void;
  onStartConnect: (e: ReactPointerEvent, nodeId: string, portId: string, portType: string, direction: 'in' | 'out') => void;
  onPickFile: (file: File) => Promise<RefAsset | null>;
  onPickVideo: (file: File) => Promise<RefAsset | null>;
  onAddOmniRefs: (nodeId: string, files: File[], kind: 'image' | 'video') => Promise<void>;
  onAddImageRefs: (nodeId: string, files: File[]) => Promise<void>;
  onDownload: (url: string, filename?: string) => Promise<void>;
  /** True for video nodes and text prompts that directly feed a video node: show the @ picker for uploaded assets. */
  mentionsEnabled?: boolean;
}

export function CanvasNodeView(props: Props) {
  const { node, nodes, inputs, selected, panOnly, now, onSelect, onDragStart, onUpdate, onDelete, onDuplicate, onRun, onStartConnect } = props;
  const meta = NODE_META[node.type];
  const Icon = ICONS[node.type];
  const running = node.run.status === 'running';
  const ports = PORTS[node.type];
  const accent = node.color || meta.accent;
  const style = { '--node-accent': accent, width: NODE_WIDTH, left: node.x, top: node.y } as CSSProperties;
  const runnable = RUNNABLE.has(node.type);
  const defaultTitle = meta.label;
  const title = node.label?.trim() || defaultTitle;
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(title);
  const titleRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    if (!editingTitle) { setTitleDraft(title); return; }
    titleRef.current?.focus(); titleRef.current?.select();
  }, [editingTitle, title]);
  function beginTitleEdit() { if (running) return; setTitleDraft(title); setEditingTitle(true); }
  function commitTitle() {
    if (!editingTitle) return;
    setEditingTitle(false);
    const next = titleDraft.trim().slice(0, 40);
    const current = node.label?.trim() || '';
    if (next === current) return;
    onUpdate(node.id, { label: next && next !== defaultTitle ? next : undefined }, { coalesce: `label:${node.id}` });
  }

  return (
    <section
      className={`canvas-node node-${node.type}${selected ? ' is-selected' : ''}${running ? ' is-running' : ''}${node.run.status === 'error' ? ' has-error' : ''}`}
      style={style}
      data-testid={`canvas-node-${node.type}`}
      data-node-id={node.id}
      data-node-type={node.type}
      data-node-status={node.run.status}
      aria-label={`${meta.label}节点`}
      onPointerDown={(e) => { if (e.button === 0 && !panOnly) onSelect(node.id, e.shiftKey || e.ctrlKey || e.metaKey); }}
    >
      {ports.inputs.map((p, i) => (
        <button
          key={`in-${p.id}`} type="button" tabIndex={-1}
          className={`c-port in port-${p.type}${inputs[p.id]?.connected ? ' is-connected' : ''}`}
          style={{ top: portTop('in', i) }}
          data-port-key={`${node.id}:in:${p.id}`} data-port-dir="in" data-port-type={p.type} data-port-node={node.id} data-port-id={p.id}
          title={`${p.label} · ${PORT_TYPE_LABEL[p.type]}`} aria-label={`${meta.label} ${p.label}`}
          onPointerDown={inputs[p.id]?.connected ? (e) => onStartConnect(e, node.id, p.id, p.type, 'in') : undefined}
        />
      ))}
      {ports.outputs.map((p, i) => (
        <button
          key={`out-${p.id}`} type="button" tabIndex={-1}
          className={`c-port out port-${p.type}`}
          style={{ top: portTop('out', i) }}
          data-port-key={`${node.id}:out:${p.id}`} data-port-dir="out" data-port-type={p.type} data-port-node={node.id} data-port-id={p.id}
          title={`${p.label} · 拖动连线到下游节点`} aria-label={`${meta.label} ${p.label}`}
          onPointerDown={(e) => onStartConnect(e, node.id, p.id, p.type, 'out')}
        />
      ))}

      <header
        className="c-node-head"
        onPointerDown={(e) => { if (e.button === 0 && !panOnly && !(e.target as HTMLElement).closest('input, button')) onDragStart(e, node.id); }}
        title="拖动标题栏移动节点"
      >
        <span className="c-node-icon"><Icon size={15} strokeWidth={2} /></span>
        <div className="c-node-title-wrap">
          {editingTitle ? (
            <input
              ref={titleRef} className="c-node-title-input" value={titleDraft} maxLength={40} spellCheck={false} data-testid="node-title-input"
              onPointerDown={(e) => e.stopPropagation()} onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitTitle(); } else if (e.key === 'Escape') { e.preventDefault(); setEditingTitle(false); setTitleDraft(title); } }}
            />
          ) : (
            <span className="c-node-title" title="双击重命名节点" data-testid="node-title" onDoubleClick={(e) => { e.stopPropagation(); beginTitleEdit(); }}>{title}</span>
          )}
          <span className="c-node-kind">{meta.english}</span>
        </div>
        {running ? <span className="c-node-live"><LoaderCircle size={12} className="spin" /></span> : null}
        <div className="c-node-actions">
          <button type="button" className="c-node-act" title="复制节点（Ctrl+D）" aria-label={`复制${meta.label}节点`} data-testid={`node-duplicate-${node.type}`}
            onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onDuplicate(node.id); }}><Copy size={13} /></button>
          <button type="button" className="c-node-act danger" title="删除节点（Delete）" aria-label={`删除${meta.label}节点`} data-testid={`node-delete-${node.type}`}
            onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onDelete(node.id); }}><Trash2 size={13} /></button>
        </div>
      </header>

      {ports.inputs.map((p, i) => {
        const bound = inputs[p.id];
        return (
          <span key={`label-${p.id}`} className={`c-port-label in${bound?.connected ? ' is-connected' : ''}`} style={{ top: portTop('in', i) }}>
            <span className={`c-port-label-name port-${p.type}`}>{p.label}</span>
            {bound?.connected
              ? <span className="c-port-label-src" title={`来自「${bound.sourceLabel}」`}>← {bound.sourceLabel}</span>
              : <span className="c-port-label-src is-off">未连接</span>}
          </span>
        );
      })}
      {ports.outputs.map((p, i) => (
        <span key={`outlabel-${p.id}`} className={`c-port-label out port-${p.type}`} style={{ top: portTop('out', i) }}>{p.label}</span>
      ))}

      <div className={`c-node-body inputs-${Math.min(ports.inputs.length, 3)}`}>
        {node.type === 'prompt' ? <PromptBody node={node} nodes={nodes} onUpdate={onUpdate} mentionEditing={props.mentionsEnabled === true} /> : null}
        {node.type === 'asset' ? <AssetBody node={node} onUpdate={onUpdate} onPickFile={props.onPickFile} /> : null}
        {node.type === 'videoAsset' ? <VideoAssetBody node={node} onUpdate={onUpdate} onPickVideo={props.onPickVideo} /> : null}
        {node.type === 'chat' ? <ChatBody node={node} nodes={nodes} inputs={inputs} now={now} onUpdate={onUpdate} onRun={onRun} /> : null}
        {node.type === 'image' ? <ImageBody node={node} nodes={nodes} inputs={inputs} now={now} onUpdate={onUpdate} onRun={onRun} onPickFile={props.onPickFile} onAddImageRefs={props.onAddImageRefs} onDownload={props.onDownload} /> : null}
        {node.type === 'video' ? <VideoBody node={node} nodes={nodes} inputs={inputs} now={now} onUpdate={onUpdate} onRun={onRun} onPickFile={props.onPickFile} onPickVideo={props.onPickVideo} onAddOmniRefs={props.onAddOmniRefs} onDownload={props.onDownload} /> : null}
        {node.type === 'preview' ? <PreviewBody inputs={inputs} onDownload={props.onDownload} /> : null}

        {runnable && node.run.status === 'error' && node.run.error ? (
          <div className="c-error-box" role="alert" data-testid={`node-error-${node.type}`}><AlertTriangle size={13} /><span>{node.run.error}</span></div>
        ) : null}

        {node.type === 'image' || node.type === 'video' ? <RunButton node={node} now={now} onRun={onRun} /> : null}
        {runnable ? <StatusLine node={node} now={now} /> : null}
      </div>
    </section>
  );
}

/* ------------------------------ shared bits ------------------------------ */

function StatusLine({ node, now }: { node: CanvasNode; now: number }) {
  const r = node.run;
  const seconds = r.status === 'running' ? Math.max(0, Math.floor((now - (r.startedAt || now)) / 1000)) : r.elapsed;
  if (r.status === 'running') {
    return <div className="c-status-line running" data-testid="node-status"><LoaderCircle size={12} className="spin" /><span>{r.statusText || '运行中…'}{seconds !== undefined ? ` · ${seconds}s` : ''}</span></div>;
  }
  if (r.status === 'error') {
    return <div className="c-status-line error" data-testid="node-status"><AlertTriangle size={12} /><span>执行失败{seconds !== undefined ? ` · ${seconds}s` : ''}</span></div>;
  }
  if (r.status === 'success') {
    const tokens = r.tokens ? ` · ${r.tokens} tokens（估算）` : '';
    return <div className="c-status-line success" data-testid="node-status"><CheckCircle2 size={12} /><span>已完成{tokens}{seconds !== undefined ? ` · ${seconds}s` : ''}</span></div>;
  }
  let label = '就绪';
  if (node.type === 'chat') label = `就绪 · ${node.model}`;
  if (node.type === 'image') label = `就绪 · ${node.mode === 'edit' ? '图像编辑' : '文生图'}`;
  if (node.type === 'video') label = `就绪 · ${node.mode === 'video' ? (node.videoAction === 'extend' ? '视频续拍' : '视频编辑') : node.mode === 'image' ? '图生视频' : node.mode === 'omni' ? '全能参考' : '文生视频'}`;
  return <div className="c-status-line idle" data-testid="node-status"><span className="c-status-dot" /><span>{label}</span></div>;
}

function RunButton({ node, now, onRun }: { node: CanvasNode; now: number; onRun: (id: string) => void }) {
  if (node.type !== 'image' && node.type !== 'video') return null;
  const running = node.run.status === 'running';
  const seconds = running ? Math.max(0, Math.floor((now - (node.run.startedAt || now)) / 1000)) : 0;
  const label = node.type === 'image'
    ? (running ? `MUSE 正在绘制… ${seconds}s` : node.mode === 'edit' ? '开始编辑图片' : '生成图片')
    : (running ? `MUSE 正在渲染… ${seconds}s` : node.mode === 'video' ? (node.videoAction === 'extend' ? '续拍视频' : '编辑视频') : node.mode === 'image' ? '图生视频' : node.mode === 'omni' ? '全能参考生成' : '生成视频');
  return (
    <button type="button" className="c-run-btn" onClick={(e) => { e.stopPropagation(); onRun(node.id); }} disabled={running}
      data-testid={`run-${node.type}`} onPointerDown={(e) => e.stopPropagation()}>
      {running ? <LoaderCircle size={15} className="spin" /> : node.type === 'image' ? <Sparkles size={15} /> : <Play size={15} />}
      <span>{label}</span>
    </button>
  );
}

function FieldLabel({ children }: { children: ReactNode }) { return <span className="c-field-label">{children}</span>; }

interface PickProps { onPickFile: (file: File) => Promise<RefAsset | null>; }

async function takePickedFile(file: File, onPickFile: Props['onPickFile'], setReading: (v: boolean) => void): Promise<RefAsset | null> {
  setReading(true);
  try { return await onPickFile(file); } finally { setReading(false); }
}

/* ------------------------------ @ mention textarea ------------------------------ */

interface MentionMenuState { start: number; query: string; left: number; top: number; width: number; above: boolean; }

/** Textarea with an @ picker for uploaded images/videos. Editing shows readable @filename labels; ids live in mentions[]. */
function MentionTextarea({ value, mentions, assets, onChange, placeholder, rows, className, testid, ariaLabel }: {
  value: string; mentions: PromptMention[]; assets: MentionAsset[];
  onChange: (text: string, mentions: PromptMention[]) => void;
  placeholder: string; rows: number; className: string; testid: string; ariaLabel?: string;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const [menu, setMenu] = useState<MentionMenuState | null>(null);
  const [active, setActive] = useState(0);
  const filtered = menu ? filterMentionAssets(assets, menu.query) : [];
  const filteredRef = useRef(filtered);
  filteredRef.current = filtered;
  useEffect(() => { if (active >= filtered.length) setActive(0); }, [active, filtered.length]);

  function refreshMenu(text: string, caret: number) {
    const trigger = findMentionTrigger(text, caret);
    const el = ref.current;
    if (!trigger || !el) { setMenu(null); return; }
    const rect = el.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, 300), 372);
    const left = Math.max(10, Math.min(rect.left, window.innerWidth - width - 10));
    const above = rect.bottom + 282 > window.innerHeight && rect.top > 286;
    const top = above ? rect.top - 6 : rect.bottom + 6;
    setMenu({ ...trigger, left, top, width, above });
    setActive(0);
  }

  function choose(asset: MentionAsset) {
    if (!menu) return;
    const label = makeMentionLabel(asset, mentions);
    const nextMentions = mentions.some((m) => m.assetId === asset.id) ? mentions : [...mentions, { label, assetId: asset.id, kind: asset.kind, name: asset.name.slice(0, 160) }];
    const caret = ref.current?.selectionStart ?? menu.start + 1 + menu.query.length;
    const end = Math.max(menu.start + 1, caret);
    const before = value.slice(0, menu.start);
    const after = value.slice(end);
    const next = `${before}${label} ${after}`;
    onChange(next, nextMentions);
    setMenu(null);
    const cursor = before.length + label.length + 1;
    requestAnimationFrame(() => { const el = ref.current; if (!el) return; el.focus(); el.setSelectionRange(cursor, cursor); });
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    if (!menu) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(null); return; }
    const rowsNow = filteredRef.current;
    if (!rowsNow.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % rowsNow.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i - 1 + rowsNow.length) % rowsNow.length); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(rowsNow[Math.min(active, rowsNow.length - 1)]); }
  }

  return (
    <div className="c-mention-wrap">
      <textarea
        ref={ref} className={className} rows={rows} value={value} placeholder={placeholder} spellCheck={false}
        data-testid={testid} aria-label={ariaLabel} aria-autocomplete="list" aria-expanded={Boolean(menu)}
        onFocus={(e) => refreshMenu(value, e.currentTarget.selectionStart)}
        onChange={(e) => {
          const next = e.target.value; const caret = e.currentTarget.selectionStart ?? next.length;
          onChange(next, mentions);
          if (!composingRef.current) refreshMenu(next, caret);
        }}
        onCompositionStart={() => { composingRef.current = true; }}
        onCompositionEnd={(e) => { composingRef.current = false; refreshMenu(e.currentTarget.value, e.currentTarget.selectionStart ?? value.length); }}
        onKeyDown={onKeyDown}
        onBlur={() => setMenu(null)}
      />
      {menu && typeof document !== 'undefined' ? createPortal(
        <div className={`c-mention-menu${menu.above ? ' is-above' : ''}`} style={{ left: menu.left, top: menu.top, width: menu.width }} data-testid="mention-menu" onMouseDown={(e) => e.preventDefault()}>
          <div className="c-mention-head"><span>@ 引用已上传素材</span><small>{menu.query ? `筛选「${menu.query}」` : '图片与视频'}</small></div>
          {filtered.length ? (
            <div className="c-mention-list" role="listbox" aria-label="上传的图片和视频">
              {filtered.map((a, i) => (
                <button type="button" key={a.id} role="option" aria-selected={i === active} className={`c-mention-option${i === active ? ' is-active' : ''}`}
                  data-testid={`mention-option-${a.kind}-${i + 1}`} data-asset-id={a.id} data-asset-kind={a.kind} data-asset-name={a.name}
                  onMouseEnter={() => setActive(i)} onClick={() => choose(a)}>
                  <span className={`c-mention-thumb is-${a.kind}`}>{a.kind === 'image' ? <img src={a.dataUrl} alt="" /> : <video src={a.dataUrl} muted playsInline preload="metadata" />}</span>
                  <span className="c-mention-copy"><b title={a.name}>{a.name}</b><small>{a.kind === 'image' ? '图片' : '视频'} · {formatBytes(a.size)}</small></span>
                  <span className={`c-mention-kind is-${a.kind}`}>{a.kind === 'image' ? <ImageIcon size={11} /> : <Film size={11} />}{a.kind === 'image' ? '图片' : '视频'}</span>
                </button>
              ))}
            </div>
          ) : <div className="c-mention-none" data-testid="mention-empty">{assets.length ? '没有匹配的上传素材' : '还没有上传图片或视频'}</div>}
          <div className="c-mention-foot">提交时自动转为 @ImageN / @VideoN</div>
        </div>, document.body) : null}
    </div>
  );
}

/* ------------------------------ prompt node ------------------------------ */

function PromptBody({ node, nodes, onUpdate, mentionEditing }: { node: PromptNode; nodes: CanvasNode[]; onUpdate: Props['onUpdate']; mentionEditing: boolean }) {
  const len = node.text.length;
  const mentionAssets = collectMentionAssets(nodes);
  return (
    <>
      <div className="c-label-row"><FieldLabel>灵感 / 提示词</FieldLabel><span className="c-count">{len} 字</span></div>
      {mentionEditing ? (
        <MentionTextarea
          value={node.text} mentions={node.mentions || []} assets={mentionAssets} rows={4} className="c-textarea c-prompt-main" testid="prompt-textarea"
          placeholder="写下画面、镜头、风格或任何想法…&#10;输入 @ 可引用已上传的图片或视频，提交时自动转为 @ImageN / @VideoN。"
          onChange={(text, mentions) => onUpdate(node.id, { text, mentions })}
        />
      ) : (
        <textarea className="c-textarea c-prompt-main" rows={4} value={node.text} placeholder="写下画面、镜头、风格或任何想法…&#10;这段文字会实时传给已连接的下游节点。"
          onChange={(e) => onUpdate(node.id, { text: e.target.value })} spellCheck={false} data-testid="prompt-textarea" />
      )}
      <div className="c-prompt-foot"><span className="c-live-dot" /><span>实时输出到下游</span><span className="c-prompt-foot-hint">{mentionEditing ? '@ 引用上传素材 · ' : ''}拖动右侧端口连线</span></div>
    </>
  );
}

/* ------------------------------ asset node ------------------------------ */

function AssetBody({ node, onUpdate, onPickFile }: { node: AssetNode; onUpdate: Props['onUpdate']; onPickFile: Props['onPickFile'] }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const replaceModeRef = useRef(false);
  const running = node.run.status === 'running' || reading;
  const refs = node.assets && node.assets.length ? node.assets : (node.asset ? [node.asset] : []);
  const totalBytes = refs.reduce((sum, r) => sum + (Number(r.size) || 0), 0);

  async function accept(files: FileList | File[] | null, replace = false) {
    if (running || !files || !files.length) return;
    const incoming = Array.from(files);
    if (incoming.length === 1 && !incoming[0]) return;
    setReading(true);
    try {
      const next = replace ? [] : [...refs];
      for (const file of incoming) {
        if (next.length >= OMNI_MAX_REFS) break;
        const picked = await onPickFile(file);
        if (picked && !next.some((r) => r.id === picked.id)) next.push(picked);
      }
      if (next.length !== refs.length || incoming.length === 1 || replace) onUpdate(node.id, { assets: next, asset: next[0] });
    } finally { setReading(false); }
  }

  return (
    <>
      <input ref={inputRef} type="file" accept={ACCEPTED_IMAGE_TYPES} multiple hidden data-testid="asset-file-input" data-multiple="true"
        onChange={(e) => { const files = e.target.files; const replace = replaceModeRef.current; replaceModeRef.current = false; if (files) void accept(files, replace); e.currentTarget.value = ''; }} />
      {refs.length ? (
        <>
          <div className={`c-asset-collage${refs.length > 1 ? ' is-multi' : ''}`} data-testid="asset-preview" data-count={refs.length} onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={(e) => { e.preventDefault(); setDragOver(false); void accept(e.dataTransfer.files); }}>
            <div className="c-asset-tiles" style={{ gridTemplateColumns: `repeat(${Math.min(refs.length, refs.length === 1 ? 1 : 2)}, minmax(0, 1fr))` }}>
              {refs.map((r, i) => (
                <div className="c-asset-tile" key={r.id} data-testid={`asset-tile-${i}`}>
                  <img src={r.dataUrl} alt={r.name} />
                  {i === 0 ? <span className="c-asset-badge">{refs.length > 1 ? `已载入 ${refs.length} 张素材` : '已载入素材'}</span> : null}
                </div>
              ))}
            </div>
            <div className="c-asset-meta">
              <span className="c-asset-name" title={refs.map((r) => r.name).join('、')}>{refs.length === 1 ? refs[0].name : `${refs[0].name} 等 ${refs.length} 张`}</span>
              <span className="c-asset-size" data-testid="asset-total-size">{formatBytes(totalBytes)}</span>
            </div>
          </div>
          {/* Same visible 替换 / 移除 controls as 视频素材. Kept outside the preview so they are never clipped. */}
          <div className="c-asset-actions c-image-asset-actions" data-testid="asset-actions">
            <button type="button" className="c-mini-btn" onClick={() => { replaceModeRef.current = false; inputRef.current?.click(); }} disabled={running || refs.length >= OMNI_MAX_REFS} data-testid="asset-add-more"><ImagePlus size={12} />添加</button>
            <button type="button" className="c-mini-btn" onClick={() => { replaceModeRef.current = true; inputRef.current?.click(); }} disabled={running} data-testid="asset-replace"><Upload size={12} />替换</button>
            <button type="button" className="c-mini-btn danger" onClick={() => onUpdate(node.id, { asset: undefined, assets: undefined })} disabled={running} data-testid="asset-remove"><X size={12} />移除</button>
          </div>
          <div className="c-asset-multi-hint" data-testid="asset-multi-hint">{refs.length > 1 ? `${refs.length} 张图片会按顺序一起送入下游，每张独立作参考` : '可一次选择多张；再次上传/拖入会追加，最多 10 张'}</div>
        </>
      ) : (
        <button type="button" className={`c-dropzone${dragOver ? ' is-over' : ''}`} disabled={reading}
          onClick={() => inputRef.current?.click()} data-testid="asset-dropzone"
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); void accept(e.dataTransfer.files); }}>
          {reading ? <LoaderCircle size={22} className="spin" /> : <FileImage size={22} />}
          <span className="c-drop-title">{reading ? '正在读取图片…' : '点击上传，或把多张图片拖到这里'}</span>
          <span className="c-drop-hint">JPG / PNG / WebP / GIF / AVIF / HEIC · 单张 ≤ 40 MB · 可多选<br />多图统一由本节点输出，接到下游即可一起作参考</span>
        </button>
      )}
      <div className="c-prompt-foot"><span className={refs.length ? 'c-live-dot' : 'c-idle-dot'} /><span>{refs.length ? (refs.length > 1 ? `${refs.length} 张素材已就绪，可从右侧端口一起输出` : '素材已就绪，可接入图像编辑或图生视频') : '上传后从右侧端口输出图像'}</span></div>
      {refs.length ? <div className="c-status-line success"><CheckCircle2 size={12} /><span>{refs.length > 1 ? `${refs.length} 张图片就绪 · 多图参考` : '素材就绪 · 可从右侧端口连出'}</span></div> : null}
    </>
  );
}

/* ------------------------------ video asset node ------------------------------ */

function VideoAssetBody({ node, onUpdate, onPickVideo }: { node: VideoAssetNode; onUpdate: Props['onUpdate']; onPickVideo: Props['onPickVideo'] }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const clip = node.draftVideo;

  async function accept(files: FileList | File[] | null) {
    if (reading || !files || !files.length) return;
    setReading(true);
    try {
      const asset = await onPickVideo(files[0]);
      if (asset) onUpdate(node.id, { draftVideo: asset, draftVideoId: asset.id });
    } finally { setReading(false); }
  }

  return (
    <>
      <input ref={inputRef} type="file" accept={ACCEPTED_VIDEO_TYPES} hidden data-testid="video-asset-file-input"
        onChange={(e) => { const files = e.target.files; if (files) void accept(files); e.currentTarget.value = ''; }} />
      {clip?.dataUrl ? (
        <>
          <div className="c-asset-preview c-video-asset-preview" data-testid="video-asset-preview">
            <video src={clip.dataUrl} controls muted playsInline preload="metadata" data-testid="video-asset-preview-el" />
            <span className="c-asset-badge">已载入视频素材</span>
          </div>
          <div className="c-video-asset-info" data-testid="video-asset-info"><span className="c-asset-name" title={clip.name}>{clip.name}</span><span className="c-asset-size">{formatBytes(clip.size)}</span></div>
          <div className="c-asset-actions">
            <button type="button" className="c-mini-btn" onClick={() => inputRef.current?.click()} disabled={reading} data-testid="video-asset-replace"><Upload size={12} />替换</button>
            <button type="button" className="c-mini-btn danger" onClick={() => onUpdate(node.id, { draftVideo: undefined, draftVideoId: undefined })} disabled={reading} data-testid="video-asset-remove"><X size={12} />移除</button>
          </div>
        </>
      ) : (
        <button type="button" className={`c-dropzone${dragOver ? ' is-over' : ''}`} disabled={reading}
          onClick={() => inputRef.current?.click()} data-testid="video-asset-dropzone"
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); void accept(e.dataTransfer.files); }}>
          {reading ? <LoaderCircle size={22} className="spin" /> : <Clapperboard size={22} />}
          <span className="c-drop-title">{reading ? '正在读取视频…' : '点击上传，或把视频拖到这里'}</span>
          <span className="c-drop-hint">MP4 / MOV / WebM / 3GP · 单段 ≤ 40 MB · 时长 ≤ 120 秒<br />仅在本机处理，字节存入浏览器草稿库</span>
        </button>
      )}
      <div className="c-prompt-foot"><span className={clip?.dataUrl ? 'c-live-dot' : 'c-idle-dot'} /><span>{clip?.dataUrl ? '视频素材已就绪，可接入视频生视频或输出预览' : '上传后从右侧紫色端口输出视频'}</span></div>
      {clip?.dataUrl ? <div className="c-status-line success"><CheckCircle2 size={12} /><span>视频素材就绪 · 可从「视频输出」端口连出</span></div> : null}
    </>
  );
}

/* ------------------------------ bound prompt / local fallback ------------------------------ */

function BoundPrompt({ input, onUpdate, nodeId, draft, placeholder, mention }: {
  input: BoundInput; onUpdate: Props['onUpdate']; nodeId: string; draft: string; placeholder: string;
  mention?: { assets: MentionAsset[]; mentions: PromptMention[]; onChange: (text: string, mentions: PromptMention[]) => void };
}) {
  if (!input.connected) {
    if (mention) {
      return <MentionTextarea value={draft} mentions={mention.mentions} assets={mention.assets} onChange={mention.onChange}
        className="c-textarea c-draft" rows={3} placeholder={placeholder} testid="draft-prompt" ariaLabel="本地提示词，输入 @ 引用已上传的图片或视频" />;
    }
    return <textarea className="c-textarea c-draft" rows={2} value={draft} placeholder={placeholder}
      onChange={(e) => onUpdate(nodeId, { draftPrompt: e.target.value })} data-testid="draft-prompt" spellCheck={false} />;
  }
  const ready = Boolean(input.value.trim());
  return (
    <div className={`c-bound${ready ? '' : ' is-waiting'}`} data-testid="bound-prompt" title={ready ? input.value : '等待上游文本输出'}>
      <div className="c-bound-head"><span className="c-dot port-text" /><span>来自 · {input.sourceLabel}</span><span className="c-bound-live">{ready ? '已接入' : '等待上游'}</span></div>
      <div className="c-bound-text">{ready ? input.value : '上游文本节点还没有内容；填写或运行上游后会自动传入。'}</div>
    </div>
  );
}

/* ------------------------------ reference image (bound or local) ------------------------------ */

function RefImageInput({ node, input, onUpdate, onPickFile, label }: { node: ImageNode | VideoNode; input?: BoundInput; onUpdate: Props['onUpdate']; onPickFile: Props['onPickFile']; label: string }) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const running = node.run.status === 'running' || reading;
  const bound = Boolean(input?.connected);
  const preview = bound ? (input?.value ? mediaUrl(input.value) : '') : node.draftImage?.dataUrl || '';
  const caption = bound ? `来自 · ${input?.sourceLabel || '上游'}` : '本地上传';

  async function accept(files: FileList | File[] | null) {
    if (running || !files || !files.length) return;
    const asset = await takePickedFile(files[0], onPickFile, setReading);
    if (asset) onUpdate(node.id, { draftImage: asset });
  }

  return (
    <div className="c-ref-wrap">
      <input ref={inputRef} type="file" accept={ACCEPTED_IMAGE_TYPES} hidden data-testid="ref-file-input"
        onChange={(e) => { const files = e.target.files; if (files) void accept(files); e.currentTarget.value = ''; }} />
      {preview ? (
        <div className="c-ref-preview" data-testid="bound-ref-preview">
          <img src={preview} alt={label} />
          <span className="c-ref-caption"><ImageIcon size={11} />{label} · {caption}</span>
          {!bound ? <button type="button" className="c-ref-remove" title="移除这张参考图" aria-label="移除参考图" onClick={() => onUpdate(node.id, { draftImage: undefined })} disabled={running}><X size={12} /></button> : null}
          {!bound ? <button type="button" className="c-ref-replace" onClick={() => inputRef.current?.click()} disabled={running}><Upload size={11} />替换</button> : null}
        </div>
      ) : bound ? (
        <div className="c-ref-waiting" data-testid="bound-ref-waiting"><LoaderCircle size={15} className={running ? 'spin' : ''} /><span>等待「{input?.sourceLabel || '上游'}」输出{label}…</span></div>
      ) : (
        <button type="button" className={`c-dropzone compact${dragOver ? ' is-over' : ''}`} onClick={() => inputRef.current?.click()} disabled={reading} data-testid="ref-dropzone"
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); void accept(e.dataTransfer.files); }}>
          {reading ? <LoaderCircle size={18} className="spin" /> : <ImagePlus size={18} />}
          <span className="c-drop-title">{reading ? '正在读取图片…' : `连接左侧图像端口，或上传${label}`}</span>
          <span className="c-drop-hint">单张 ≤ 40 MB · 按原图送入本机后端</span>
        </button>
      )}
    </div>
  );
}

/* ------------------------------ v3.0 multi-image reference tray ------------------------------ */

function ImageRefTray({ node, inputs, onUpdate, onAddImageRefs }: {
  node: ImageNode; inputs: NodeInputStates; onUpdate: Props['onUpdate']; onAddImageRefs: Props['onAddImageRefs'];
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [reading, setReading] = useState(false);
  const running = node.run.status === 'running';
  const refs = (node.draftImages || []).filter((r) => /^data:image\//.test(r.dataUrl || ''));
  const bound = Boolean(inputs.image?.connected);
  const boundUrl = bound && inputs.image?.value ? mediaUrl(inputs.image.value) : '';
  const total = refs.length + (bound ? 1 : 0);
  const missing = (node.draftImageIds || []).filter((id) => !refs.some((r) => r.id === id)).length;
  async function accept(files: FileList | File[] | null) {
    if (running || reading || !files || !files.length) return;
    setReading(true);
    try { await onAddImageRefs(node.id, Array.from(files)); } finally { setReading(false); }
  }
  function removeLocal(id: string) {
    if (running) return;
    const left = refs.filter((r) => r.id !== id);
    onUpdate(node.id, { draftImages: left, draftImageIds: left.map((r) => r.id) });
  }
  return (
    <div className="c-image-ref-tray" data-testid="image-ref-tray">
      <input ref={inputRef} type="file" accept={ACCEPTED_IMAGE_TYPES} multiple hidden data-testid="ref-file-input" data-multiple="true"
        onChange={(e) => { const files = e.target.files; if (files) void accept(files); e.currentTarget.value = ''; }} />
      <div className="c-image-ref-head"><span>参考图（可多选）</span><span className="c-image-ref-count" data-testid="image-ref-count">已选 {total}/{OMNI_MAX_REFS}{bound ? ' · 含端口 1 张' : ''}</span></div>
      {bound ? (
        boundUrl ? (
          <div className="c-ref-preview c-image-ref-bound" data-testid="bound-ref-preview">
            <img src={boundUrl} alt="来自上游的参考图" />
            <span className="c-ref-caption"><ImageIcon size={11} />@Image1 · 来自 · {inputs.image?.sourceLabel || '上游'}</span>
          </div>
        ) : <div className="c-ref-waiting" data-testid="bound-ref-waiting"><LoaderCircle size={15} className={running ? 'spin' : ''} /><span>等待「{inputs.image?.sourceLabel || '上游'}」输出参考图…</span></div>
      ) : null}
      {refs.length ? (
        <div className="c-image-ref-grid" data-testid="image-ref-grid">
          {refs.map((r, i) => {
            const n = i + (bound ? 2 : 1);
            return (
              <div className="c-image-ref-card" key={r.id} data-testid={`image-ref-card-${n}`}>
                <div className="c-image-ref-thumb">
                  <img src={r.dataUrl} alt={r.name} />
                  <span className="c-ref-token">@Image{n}</span>
                  <button type="button" className="c-ref-remove" data-testid={`image-ref-remove-${n}`} title={`移除参考图「${r.name}」`} aria-label="移除参考图" disabled={running} onClick={() => removeLocal(r.id)}><X size={11} /></button>
                </div>
                <span className="c-image-ref-name" title={r.name}>{r.name}</span>
                <span className="c-image-ref-size">{formatBytes(r.size)}</span>
              </div>
            );
          })}
        </div>
      ) : !bound ? (
        <button type="button" className="c-dropzone compact" onClick={() => inputRef.current?.click()} disabled={reading || running} data-testid="image-ref-dropzone">
          {reading ? <LoaderCircle size={18} className="spin" /> : <ImagePlus size={18} />}
          <span className="c-drop-title">{reading ? '正在读取图片…' : '点击一次选择一张或多张参考图'}</span>
          <span className="c-drop-hint">JPG / PNG / WebP / GIF / AVIF / HEIC · 单张 ≤40 MB</span>
        </button>
      ) : null}
      {missing > 0 ? <div className="c-omni-warning" data-testid="image-ref-missing">有 {missing} 张本地上传参考图未能从缓存恢复，请移除后重新上传。</div> : null}
      <div className="c-image-ref-actions">
        <button type="button" className="c-omni-add is-image" data-testid="image-ref-add" disabled={running || reading || total >= OMNI_MAX_REFS} onClick={() => inputRef.current?.click()}>
          {reading ? <LoaderCircle size={12} className="spin" /> : <ImagePlus size={12} />}<span>{reading ? '正在读取参考图…' : (refs.length ? '继续添加参考图（可多选）' : '添加参考图（可多选）')}</span>
        </button>
        <span className="c-image-ref-hint">按上述顺序送入 images[]{bound ? '：端口图 @Image1，本地顺延' : ''}</span>
      </div>
    </div>
  );
}

/* ------------------------------ reference video (bound or local) ------------------------------ */

function RefVideoInput({ node, input, onUpdate, onPickVideo, label, onProbeDuration }: {
  node: VideoNode; input?: BoundInput; onUpdate: Props['onUpdate']; onPickVideo: Props['onPickVideo']; label: string;
  onProbeDuration?: (seconds: number) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const running = node.run.status === 'running' || reading;
  const bound = Boolean(input?.connected);
  const preview = bound ? (input?.value ? mediaUrl(input.value) : '') : node.draftVideo?.dataUrl || '';
  const caption = bound ? `来自 · ${input?.sourceLabel || '上游'}` : '本地上传';

  async function accept(files: FileList | File[] | null) {
    if (running || !files || !files.length) return;
    setReading(true);
    try {
      const asset = await onPickVideo(files[0]);
      if (asset) onUpdate(node.id, { draftVideo: asset, draftVideoId: asset.id });
    } finally { setReading(false); }
  }

  return (
    <div className="c-ref-wrap">
      <input ref={inputRef} type="file" accept={ACCEPTED_VIDEO_TYPES} hidden data-testid="video-ref-file-input"
        onChange={(e) => { const files = e.target.files; if (files) void accept(files); e.currentTarget.value = ''; }} />
      {preview ? (
        <div className="c-ref-preview c-video-ref-preview" data-testid="bound-video-ref-preview">
          <video src={preview} controls muted playsInline preload="metadata" data-testid="video-ref-preview-el"
            onLoadedMetadata={(e) => onProbeDuration?.(e.currentTarget.duration)} />
          <span className="c-ref-caption"><Clapperboard size={11} />{label} · {caption}</span>
          {!bound ? <button type="button" className="c-ref-remove" title="移除这段参考视频" aria-label="移除参考视频"
            onClick={() => onUpdate(node.id, { draftVideo: undefined, draftVideoId: undefined })} disabled={running}><X size={12} /></button> : null}
          {!bound ? <button type="button" className="c-ref-replace" onClick={() => inputRef.current?.click()} disabled={running}><Upload size={11} />替换</button> : null}
        </div>
      ) : bound ? (
        <div className="c-ref-waiting" data-testid="bound-video-ref-waiting"><LoaderCircle size={15} className={running ? 'spin' : ''} /><span>等待「{input?.sourceLabel || '上游'}」输出参考视频…</span></div>
      ) : (
        <button type="button" className={`c-dropzone compact${dragOver ? ' is-over' : ''}`} onClick={() => inputRef.current?.click()} disabled={reading} data-testid="video-ref-dropzone"
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); void accept(e.dataTransfer.files); }}>
          {reading ? <LoaderCircle size={18} className="spin" /> : <Clapperboard size={18} />}
          <span className="c-drop-title">{reading ? '正在读取视频…' : `连接左侧视频端口，或上传${label}`}</span>
          <span className="c-drop-hint">MP4 / MOV / WebM / 3GP · ≤ 40 MB · 时长 ≤ 120 秒</span>
        </button>
      )}
    </div>
  );
}

/* ------------------------------ v2.5.0 全能参考 multi-reference tray ------------------------------ */

function OmniReferenceTray({ node, inputs, running, onUpdate, onAddOmniRefs }: {
  node: VideoNode; inputs: NodeInputStates; running: boolean; onUpdate: Props['onUpdate']; onAddOmniRefs: Props['onAddOmniRefs'];
}) {
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const [reading, setReading] = useState<'image' | 'video' | null>(null);
  const refs = node.omniRefs || [];
  const localImages = refs.filter((r) => /^data:image\//.test(r.dataUrl));
  const localVideos = refs.filter((r) => /^data:video\//.test(r.dataUrl));
  const boundImage = Boolean(inputs.image?.connected);
  const boundImageCount = boundImage ? Math.max(1, inputs.image?.values?.length || 1) : 0;
  const boundVideo = Boolean(inputs.video?.connected);
  const total = refs.length + boundImageCount + (boundVideo ? 1 : 0);
  const wanted = node.omniRefIds || [];
  const missing = wanted.filter((id) => !refs.some((r) => r.id === id)).length;
  const busy = running || Boolean(reading);
  const promptLocked = Boolean(inputs.text?.connected) || running;
  const imageStart = boundImageCount + 1;
  const videoStart = boundVideo ? 2 : 1;
  function insertToken(token: string) {
    if (promptLocked) return;
    const cur = node.draftPrompt || '';
    const sep = cur && !/\s$/.test(cur) ? ' ' : '';
    onUpdate(node.id, { draftPrompt: `${cur}${sep}${token} ` });
  }
  async function accept(kind: 'image' | 'video', files: FileList | File[] | null) {
    if (busy || !files || !files.length) return;
    setReading(kind);
    try { await onAddOmniRefs(node.id, Array.from(files), kind); } finally { setReading(null); }
  }
  function removeLocal(id: string) {
    if (running) return;
    const left = refs.filter((r) => r.id !== id);
    onUpdate(node.id, { omniRefs: left, omniRefIds: left.map((r) => r.id) });
  }
  const tokenTitle = promptLocked ? '提示词来自上游文本节点：请在上游文本里输入对应的 @ 名称' : '点击插入到创作提示词';
  return (
    <div className="c-omni-tray" data-testid="omni-reference-tray">
      <div className="c-omni-head"><span>参考素材</span><span className="c-omni-count" data-testid="omni-ref-count">已选 {total}/{OMNI_MAX_REFS} · 图片 {localImages.length + boundImageCount} · 视频 {localVideos.length + (boundVideo ? 1 : 0)}</span></div>
      <input ref={imageInputRef} type="file" accept={ACCEPTED_IMAGE_TYPES} multiple hidden data-testid="omni-image-file-input"
        onChange={(e) => { const files = e.target.files; if (files) void accept('image', files); e.currentTarget.value = ''; }} />
      <input ref={videoInputRef} type="file" accept={ACCEPTED_VIDEO_TYPES} multiple hidden data-testid="omni-video-file-input"
        onChange={(e) => { const files = e.target.files; if (files) void accept('video', files); e.currentTarget.value = ''; }} />
      {boundImage || boundVideo ? (
        <div className="c-omni-bound-list">
          {boundImage ? (
            <div className={`c-omni-bound${inputs.image?.value ? '' : ' is-waiting'}`} data-testid="omni-bound-image">
              <button type="button" className="c-omni-tag port-image" data-testid="omni-tag-image-1" disabled={promptLocked} title={tokenTitle} onClick={() => insertToken('@Image1')}>{boundImageCount > 1 ? `@Image1…@Image${boundImageCount}` : '@Image1'}</button>
              <span className="c-omni-bound-copy"><b>← {inputs.image?.sourceLabel || '上游图像'}</b><small>{inputs.image?.value ? `端口参考图 · ${boundImageCount} 张 · 全部已接入` : '等待上游输出图像…'}</small></span>
            </div>
          ) : null}
          {boundVideo ? (
            <div className={`c-omni-bound${inputs.video?.value ? '' : ' is-waiting'}`} data-testid="omni-bound-video">
              <button type="button" className="c-omni-tag port-video" data-testid="omni-tag-video-1" disabled={promptLocked} title={tokenTitle} onClick={() => insertToken('@Video1')}>@Video1</button>
              <span className="c-omni-bound-copy"><b>← {inputs.video?.sourceLabel || '上游视频'}</b><small>{inputs.video?.value ? '端口参考视频 · 已接入' : '等待上游输出视频…'}</small></span>
            </div>
          ) : null}
        </div>
      ) : null}
      {refs.length ? (
        <div className="c-omni-grid">
          {localImages.map((r, i) => {
            const n = i + imageStart;
            return (
              <div className="c-omni-card is-image" key={r.id} data-testid={`omni-image-${n}`}>
                <div className="c-omni-thumb">
                  <img src={r.dataUrl} alt={r.name} />
                  <button type="button" className="c-omni-tag is-image" data-testid={`omni-tag-image-${n}`} disabled={promptLocked} title={tokenTitle} onClick={() => insertToken(`@Image${n}`)}>{`@Image${n}`}</button>
                  <button type="button" className="c-omni-remove" data-testid={`omni-remove-image-${n}`} title={`移除参考图「${r.name}」`} aria-label="移除参考图" disabled={running} onClick={() => removeLocal(r.id)}><X size={11} /></button>
                </div>
                <span className="c-omni-name" title={r.name}>{r.name}</span>
                <span className="c-omni-size">{formatBytes(r.size)}</span>
              </div>
            );
          })}
          {localVideos.map((r, i) => {
            const n = i + videoStart;
            return (
              <div className="c-omni-card is-video" key={r.id} data-testid={`omni-video-${n}`}>
                <div className="c-omni-thumb">
                  <video src={r.dataUrl} muted playsInline preload="metadata" />
                  <button type="button" className="c-omni-tag is-video" data-testid={`omni-tag-video-${n}`} disabled={promptLocked} title={tokenTitle} onClick={() => insertToken(`@Video${n}`)}>{`@Video${n}`}</button>
                  <button type="button" className="c-omni-remove" data-testid={`omni-remove-video-${n}`} title={`移除参考视频「${r.name}」`} aria-label="移除参考视频" disabled={running} onClick={() => removeLocal(r.id)}><X size={11} /></button>
                </div>
                <span className="c-omni-name" title={r.name}>{r.name}</span>
                <span className="c-omni-size">{formatBytes(r.size)}</span>
              </div>
            );
          })}
        </div>
      ) : !boundImage && !boundVideo ? (
        <div className="c-omni-empty" data-testid="omni-empty">还没有参考素材。可一次选择多张图片或多段视频，也可把左侧「图片素材」「视频素材」接到上方端口。</div>
      ) : null}
      {missing > 0 ? <div className="c-omni-warning" role="status" data-testid="omni-missing-warning">有 {missing} 个本地上传素材未能从本机缓存恢复，请移除后重新上传。</div> : null}
      <div className="c-omni-add-row">
        <button type="button" className="c-omni-add is-image" data-testid="omni-add-images" disabled={running || reading === 'video' || total >= OMNI_MAX_REFS} onClick={() => imageInputRef.current?.click()}>
          {reading === 'image' ? <LoaderCircle size={12} className="spin" /> : <ImagePlus size={12} />}<span>{reading === 'image' ? '正在读取图片…' : '添加参考图（可多选）'}</span>
        </button>
        <button type="button" className="c-omni-add is-video" data-testid="omni-add-videos" disabled={running || reading === 'image' || total >= OMNI_MAX_REFS} onClick={() => videoInputRef.current?.click()}>
          {reading === 'video' ? <LoaderCircle size={12} className="spin" /> : <Film size={12} />}<span>{reading === 'video' ? '正在读取视频…' : '添加参考视频（可多选）'}</span>
        </button>
      </div>
    </div>
  );
}

/* ------------------------------ chat node ------------------------------ */

function Bubbles({ messages, running, statusText }: { messages: ChatMessage[]; running: boolean; statusText?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, [messages, running]);
  if (!messages.length && !running) {
    return (
      <div className="c-chat-empty" data-testid="chat-empty">
        <span className="c-chat-empty-icon"><MessageSquareText size={19} /></span>
        <span className="c-chat-empty-title">等待一段对话</span>
        <span className="c-chat-empty-desc">运行节点后，Muse 的回答会实时出现在这里；回答文本还能继续传给下游节点。</span>
      </div>
    );
  }
  return (
    <div className="c-chat-thread" ref={ref} data-testid="canvas-chat-thread">
      {messages.map((m, i) => (
        <div key={i} className={`c-bubble ${m.role}${m.streaming ? ' streaming' : ''}`} data-testid="canvas-chat-message" data-role={m.role}
          style={m.error ? { borderColor: 'rgba(255,125,144,.32)', color: '#ffb1be' } : undefined}>
          <div className="c-bubble-text">{m.content}{m.streaming ? (m.content ? <span className="stream-caret" aria-hidden="true" /> : <span className="c-stream-wait"><LoaderCircle size={11} className="spin" />建立流式连接，等待首个片段…</span>) : null}</div>
          {m.meta ? <div className="c-bubble-meta">{m.meta}{m.streaming && m.content ? ` · ${m.content.length} 字` : ''}</div> : null}
        </div>
      ))}
      {running && !messages.some((m) => m.streaming) ? (
        <div className="c-bubble assistant c-thinking" data-testid="canvas-chat-thinking"><LoaderCircle size={12} className="spin" /><span>{statusText || 'Muse 正在思考…'}</span></div>
      ) : null}
    </div>
  );
}

function ChatBody({ node, nodes, inputs, onUpdate, onRun }: { node: ChatNode; nodes: CanvasNode[]; inputs: NodeInputStates; now: number; onUpdate: Props['onUpdate']; onRun: Props['onRun'] }) {
  const running = node.run.status === 'running';
  const bound = inputs.text;
  return (
    <>
      <div className="c-chat-controls">
        <select className="c-select" aria-label="对话模型" value={node.model} disabled={running} data-testid="chat-model"
          onChange={(e) => onUpdate(node.id, { model: e.target.value })}>
          {CHAT_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label} · 文本 / 代码</option>)}
        </select>
        <button type="button" role="switch" aria-checked={node.stream} aria-label="流式输出（SSE）" disabled={running}
          className={`c-switch${node.stream ? ' is-on' : ''}`} data-testid="chat-stream-toggle"
          onClick={() => onUpdate(node.id, { stream: !node.stream })}>
          <span className="c-switch-track"><span className="c-switch-knob" /></span>
          <span>{node.stream ? 'SSE 流式' : '完整返回'}</span>
        </button>
      </div>
      {node.systemOpen ? (
        <div className="c-system-box">
          <div className="c-label-row"><FieldLabel>角色设定（系统提示词）</FieldLabel><button type="button" className="c-link-btn" onClick={() => onUpdate(node.id, { systemOpen: false })}>收起</button></div>
          <textarea className="c-textarea c-system-input" rows={2} value={node.system} disabled={running} data-testid="chat-system-input"
            placeholder="例如：你是一位擅长视觉创意的导演，回答简洁、可执行。" onChange={(e) => onUpdate(node.id, { system: e.target.value })} />
        </div>
      ) : (
        <button type="button" className={`c-system-toggle${node.system.trim() ? ' is-set' : ''}`} disabled={running} data-testid="chat-system-toggle"
          onClick={() => onUpdate(node.id, { systemOpen: true })}>
          <Settings2 size={12} /><span>{node.system.trim() ? '角色提示词 · 已设置' : '角色提示词（可选）'}</span>
        </button>
      )}
      <Bubbles messages={node.messages} running={running} statusText={node.run.statusText} />
      {bound?.connected ? (
        <div className={`c-bound c-bound-chat${bound.value.trim() ? '' : ' is-waiting'}`} data-testid="chat-bound-input">
          <div className="c-bound-head"><span className="c-dot port-text" /><span>来自 · {bound.sourceLabel}</span><span className="c-bound-live">{bound.value.trim() ? '已接入' : '等待上游'}</span></div>
          <div className="c-bound-text">{bound.value.trim() || '上游文本节点还没有内容。'}</div>
        </div>
      ) : null}
      <div className="c-chat-composer">
        <textarea className="c-textarea c-chat-input" rows={1} value={node.draft} disabled={running} data-testid="chat-input"
          placeholder={bound?.connected ? `输入将覆盖上游文本（${bound.sourceLabel}）…` : '输入消息，Ctrl+Enter 发送…'}
          onChange={(e) => onUpdate(node.id, { draft: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!running) onRun(node.id); } }} />
        <button type="button" className="c-send-btn" disabled={running} data-testid="chat-send" title="发送 / 运行对话节点" aria-label="发送对话"
          onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onRun(node.id); }}>
          {running ? <LoaderCircle size={15} className="spin" /> : <SendHorizontal size={15} />}
        </button>
      </div>
      <div className="c-chat-foot">
        <span>{bound?.connected ? '留空则使用上游文本；手写内容优先' : '支持多轮上下文 · Ctrl+Enter 发送'}</span>
        <button type="button" className="c-link-btn" disabled={running || !node.messages.length} data-testid="chat-clear"
          onClick={() => onUpdate(node.id, { messages: [], run: { status: 'idle' } })}>清空对话</button>
      </div>
    </>
  );
}

/* ------------------------------ v3.0.3 upload probe (request → upstream composer) ------------------------------ */

export function UploadProbePanel({ probe, testid = 'upload-probe' }: { probe?: AttachmentProbe; testid?: string }) {
  if (!probe || !probe.schema) return null;
  const inputs = Array.isArray(probe.inputs) ? probe.inputs : [];
  const files = Array.isArray(probe.files) ? probe.files : [];
  const events = Array.isArray(probe.events) ? probe.events : [];
  const received = Number(probe.received ?? inputs.length) || 0;
  const expected = Number(probe.expected ?? 0) || 0;
  const mounted = Number(probe.mounted ?? 0) || 0;
  if (!received && !expected && !files.length) return null;
  const status = String(probe.status || 'queued');
  const failed = ['failed', 'rejected', 'timeout', 'incomplete'].includes(status);
  const ok = Boolean(probe.sent || probe.complete) && !failed;
  const target = expected || received;
  const tone = failed ? 'is-error' : ok ? 'is-ok' : 'is-live';
  const verdict = failed ? `上传异常：${probe.error || status}`
    : probe.sent ? `✅ 上游输入框确认挂载 ${mounted}/${target} 个，提示词已发送`
      : probe.complete ? `✅ 上游输入框确认挂载 ${mounted}/${target} 个，等待发送提示词`
        : mounted >= target && target > 0 ? `已确认 ${mounted}/${target}，等待最终校验`
          : mounted > 0 ? `已挂载 ${mounted}/${target}，仍在逐个上传…`
            : `请求已受理：${received} 个参考素材，等待浏览器上传确认…`;
  const kindLabel = (kind?: string) => kind === 'image' ? '图片' : kind === 'video' ? '视频' : kind === 'audio' ? '音频' : kind === 'document' ? '文档' : '素材';
  return (
      <div className={`c-upload-probe ${tone}`} data-testid={testid} data-status={status} data-received={received} data-expected={expected} data-mounted={mounted} data-previews-ready={probe.previews_ready ?? ''} data-complete={probe.complete ? 'true' : 'false'} data-sent={probe.sent ? 'true' : 'false'}>
      <div className="c-upload-probe-head"><span><strong>上传探针</strong> · {probe.effective_video_mode || probe.requested_video_mode || 'auto'}</span><b>{ok ? '证据已确认' : failed ? '异常' : '采样中…'}</b></div>
      <div className="c-upload-probe-verdict" data-testid={`${testid}-verdict`}>{verdict}</div>
      <div className="c-upload-probe-counts" data-testid={`${testid}-counts`}><span>请求到达后端 <b>{received}</b></span><span>期望引擎挂载 <b>{expected || '…'}</b></span><span>上游已确认 <b>{mounted}</b></span>{probe.previews_ready !== undefined ? <span>预览已就绪 <b>{probe.previews_ready}</b></span> : null}{probe.message_attachments !== undefined ? <span>发送后消息实带 <b>{probe.message_attachments}</b></span> : null}</div>
      {inputs.length ? (
        <div className="c-upload-probe-section">
          <div className="c-upload-probe-label">请求体实收（后端解码校验）</div>
          {inputs.map((it) => (
            <div className="c-upload-probe-row" key={`in-${it.index}`} data-testid={`${testid}-request-${it.index}`}>
              <span className="c-probe-seq">入站 #{it.index + 1}</span>{it.name ? <span className="c-probe-name" title={`本次实际上传的附件名：${it.name}`}>{it.name}</span> : null}<span>{it.kind === 'image' ? '图' : it.kind === 'video' ? '影' : '素'}</span><span>{it.mime || it.kind}</span><span>{formatBytes(Number(it.bytes) || 0)}</span><code>#{it.sha256_16 || '—'}</code>
            </div>
          ))}
        </div>
      ) : null}
      {files.length ? (
        <div className="c-upload-probe-section">
          <div className="c-upload-probe-label">实际上传到 Muse 输入框（逐个挂载后实测）</div>
          {files.map((f, i) => {
            const ev = events[i] || events.find((e) => e.after_file === f.index);
            return (
              <div className="c-upload-probe-row" key={`up-${f.index}`} data-testid={`${testid}-uploaded-${f.index}`}>
                <span className="c-probe-seq">上传 #{i + 1}</span><span>{kindLabel(f.mime?.startsWith('image/') ? 'image' : f.mime?.startsWith('video/') ? 'video' : undefined)}</span><span>{f.mime}</span><span>{formatBytes(Number(f.bytes) || 0)}</span><code>#{f.sha256_16}</code>
                <em>{ev ? `上传后实测 ${ev.confirmed_mounted}/${ev.needed}${ev.confirmed_previews !== undefined ? ` · 预览 ${ev.confirmed_previews}` : ''}` : '等待实测确认'}</em>
              </div>
            );
          })}
        </div>
      ) : <div className="c-upload-probe-wait">浏览器尚未开始挂载；真正上传后这里会逐张显示“上传后实测 N/期望”。</div>}
      {probe.error ? <div className="c-upload-probe-error">{probe.error}</div> : null}
      <div className="c-upload-probe-foot">探针只记录数量、MIME、字节数、哈希前16位与挂载事件，不保存图片内容/密钥。</div>
    </div>
  );
}

/* ------------------------------ live progress + original-result download ------------------------------ */

function RunProgress({ run, now, testid }: { run: CanvasNode['run']; now: number; testid: string }) {
  if (run.status !== 'running') return null;
  const progress = Math.max(0, Math.min(100, Number(run.progress) || 0));
  const seconds = Math.max(0, Math.floor((now - (run.startedAt || now)) / 1000));
  return (
    <div className="c-run-progress" data-testid={testid} data-progress={progress} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
      <div className="c-run-progress-head"><span>{run.stageLabel || run.statusText || '生成中'}</span><b>{progress > 0 ? `${progress}%` : '…'}</b></div>
      <div className="c-run-progress-track"><i style={{ width: `${Math.max(3, progress)}%` }} data-testid={`${testid}-bar`} /></div>
      <div className="c-run-progress-foot"><span>已用时 {seconds} 秒</span><span>阶段进度 · 随实际生成事件更新</span></div>
    </div>
  );
}

function DownloadOriginal({ url, filename, onDownload, testid, label = '下载原图' }: { url: string; filename?: string; onDownload: Props['onDownload']; testid: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  async function save() {
    if (busy || !url) return;
    setBusy(true);
    try { await onDownload(url, filename); } finally { setBusy(false); }
  }
  return <button type="button" className="c-download-btn" data-testid={testid} onClick={(e) => { e.stopPropagation(); void save(); }} disabled={busy} title="直接保存后端生成的原始媒体文件（非缩略图、非截图）"><Download size={11} />{busy ? '保存中…' : label}</button>;
}

/* ------------------------------ image node ------------------------------ */

function ImageBody({ node, nodes, inputs, now, onUpdate, onRun, onPickFile, onAddImageRefs, onDownload }: { node: ImageNode; nodes: CanvasNode[]; inputs: NodeInputStates; now: number; onUpdate: Props['onUpdate']; onRun: Props['onRun']; onPickFile: Props['onPickFile']; onAddImageRefs: Props['onAddImageRefs']; onDownload: Props['onDownload'] } & PickProps) {
  const running = node.run.status === 'running';
  const sizes = node.mode === 'edit' ? IMAGE_EDIT_SIZES : IMAGE_SIZES;
  const resolution = node.resolution || DEFAULT_IMAGE_RESOLUTION;
  const resolutions = IMAGE_RESOLUTIONS.filter((r) => r.value !== 'original' || node.mode === 'edit');
  const batchCount = Math.max(1, Number(node.batchCount) || 1);
  const batchResults = node.results?.length ? node.results : (node.result ? [node.result] : []);
  const result = batchResults.find((r) => r.batchIndex === node.activeResultIndex) || node.result || batchResults[0];
  const resultSlots = Array.from({ length: Math.max(batchCount, batchResults.length) }, (_, i) => batchResults.find((r) => (r.batchIndex ?? 0) === i));
  const failures = node.batchFailures || [];
  const cleanOutput = node.cleanOutput !== false;
  const effectivePrompt = inputs.text?.connected ? inputs.text.value : node.draftPrompt;
  const copyConflict = node.mode === 'edit' && cleanOutput && imageCopyIntent(effectivePrompt);
  const cleanNotice = copyConflict
    ? (result?.cleanOutputNote && result.note === effectivePrompt ? result.cleanOutputNote : '检测到文案需求：提交时后端会自动停用绝对去字，保留海报文字与商品包装标签')
    : (result?.cleanOutputNote && result.note === effectivePrompt ? result.cleanOutputNote : '');
  function changeRatio(size: string) {
    const patch: Record<string, unknown> = { size };
    // "original pixels" only makes sense while following the reference aspect; a fixed ratio switches back to high-res 3K.
    if (node.mode === 'edit' && size !== 'auto' && resolution === 'original') patch.resolution = DEFAULT_IMAGE_RESOLUTION;
    onUpdate(node.id, patch);
  }
  function changeResolution(value: string) {
    const patch: Record<string, unknown> = { resolution: value };
    if (value === 'original') patch.size = 'auto';
    if (value === 'custom') {
      const ratio = /^(\d+):(\d+)$/.exec(node.size || '');
      if (ratio) {
        const current = IMAGE_RESOLUTIONS.find((r) => r.value === resolution);
        const target = fitImageResolution(current?.longEdge || 3072, Number(ratio[1]), Number(ratio[2]));
        patch.customWidth = String(target.width); patch.customHeight = String(target.height);
      }
    }
    onUpdate(node.id, patch);
  }
  function switchMode(mode: 'generate' | 'edit') {
    if (running || node.mode === mode) return;
    onUpdate(node.id, {
      mode,
      size: mode === 'edit' ? 'auto' : (node.size === 'auto' ? '16:9' : node.size),
      resolution: mode === 'generate' && resolution === 'original' ? DEFAULT_IMAGE_RESOLUTION : resolution,
      result: undefined,
      results: undefined,
      activeResultIndex: undefined,
      batchFailures: undefined,
      run: { status: 'idle' },
    });
  }
  return (
    <>
      <div className="c-segment" role="tablist" aria-label="图像生成模式">
        <button type="button" role="tab" aria-selected={node.mode === 'generate'} disabled={running} data-testid="image-mode-generate"
          className={node.mode === 'generate' ? 'is-active' : ''} onClick={() => switchMode('generate')}><Sparkles size={13} />文生图</button>
        <button type="button" role="tab" aria-selected={node.mode === 'edit'} disabled={running} data-testid="image-mode-edit"
          className={node.mode === 'edit' ? 'is-active' : ''} onClick={() => switchMode('edit')}><ImagePlus size={13} />图像编辑</button>
      </div>
      <div className="c-field-row cols-2">
        <label className="c-field"><FieldLabel>模型</FieldLabel><select className="c-select" value={node.model} disabled={running} data-testid="image-model" onChange={(e) => onUpdate(node.id, { model: e.target.value })}>{IMAGE_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></label>
        <label className="c-field"><FieldLabel>画幅比例</FieldLabel><select className="c-select" value={node.size} disabled={running} data-testid="image-size" onChange={(e) => changeRatio(e.target.value)}>{sizes.map((s) => <option key={s} value={s}>{s === 'auto' ? '跟随原图比例' : s}</option>)}</select></label>
      </div>
      <div className="c-field-row cols-2 c-resolution-row">
        <label className="c-field"><FieldLabel>输出分辨率 · 按像素</FieldLabel><select className="c-select" value={resolution} disabled={running} data-testid="image-resolution" onChange={(e) => changeResolution(e.target.value)}>{resolutions.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select></label>
        <div className="c-field"><FieldLabel>目标像素</FieldLabel><div className={`c-res-target${resolution === 'custom' ? ' is-custom' : ''}`} data-testid="image-target-size" title={resolution === 'original' ? '保持参考图原始像素，不放大' : resolution === 'custom' ? '自定义宽×高（像素）' : '长边决定 K 档，短边按画幅比例自动计算；最终文件按此精确像素输出'}>{imageTargetSummary(node)}</div></div>
      </div>
      {resolution === 'custom' ? <div className="c-field-row cols-2 c-custom-res-row">
        <label className="c-field"><FieldLabel>宽（像素）</FieldLabel><input className="c-input c-res-input" type="number" inputMode="numeric" min={16} max={8192} step={1} value={node.customWidth} disabled={running} data-testid="image-custom-width" onChange={(e) => onUpdate(node.id, { customWidth: e.target.value })} placeholder="16–8192" /></label>
        <label className="c-field"><FieldLabel>高（像素）</FieldLabel><input className="c-input c-res-input" type="number" inputMode="numeric" min={16} max={8192} step={1} value={node.customHeight} disabled={running} data-testid="image-custom-height" onChange={(e) => onUpdate(node.id, { customHeight: e.target.value })} placeholder="16–8192" /></label>
      </div> : null}
      <div className="c-field-row cols-2 c-batch-row">
        <label className="c-field"><FieldLabel>批量张数</FieldLabel><select className="c-select" value={batchCount} disabled={running} data-testid="image-batch-count" title="一次运行连续生成多张变体；每张都是独立生成，会逐张计入消耗" onChange={(e) => onUpdate(node.id, { batchCount: Number(e.target.value) })}>{IMAGE_BATCH_COUNTS.map((n) => <option key={n} value={n}>{n === 1 ? '1 张 · 单张' : `${n} 张 · 批量`}</option>)}</select></label>
        <div className="c-field"><FieldLabel>本次输出</FieldLabel><div className={`c-batch-plan${batchCount > 1 ? ' is-batch' : ''}`} data-testid="image-batch-summary" title="批量逐张处理；前面的成片会保留，若中途失败不会丢弃已完成图片">{batchCount === 1 ? '单张 · 1 次生成' : `批量 ${batchCount} 张 · 逐张出图`}</div></div>
      </div>
      <div className="c-prompt-slot">
        <div className="c-label-row"><FieldLabel>{node.mode === 'edit' ? '编辑要求' : '画面提示词'}</FieldLabel><span className="c-label-note">{inputs.text?.connected ? '上游文本优先' : '本地输入'}</span></div>
        <BoundPrompt input={inputs.text || { connected: false, value: '', sourceLabel: '' }} nodeId={node.id} draft={node.draftPrompt} onUpdate={onUpdate}
          placeholder={node.mode === 'edit' ? '描述要如何修改图片…（未连接文本节点时使用）' : '描述主体、光线、材质与构图…（未连接文本节点时使用）'}
          mention={{ assets: collectMentionAssets(nodes), mentions: node.draftMentions || [], onChange: (draftPrompt, draftMentions) => onUpdate(node.id, { draftPrompt, draftMentions }) }} />
      </div>
      <div className="c-ref-section" data-testid="image-ref-section">
          {inputs.image?.connected ? (
            <div className="c-ref-linked-note" data-testid="image-ref-linked-note"><ImageIcon size={13} /><span>已接入图片素材「{inputs.image.sourceLabel || '上游'}」 · <b>{Math.max(1, inputs.image.values?.length || 1)} 张参考图</b>将全部送入生成</span></div>
          ) : (
            <div className="c-ref-linked-note is-empty" data-testid="image-ref-linked-empty"><ImageIcon size={13} /><span>{node.mode === 'edit' ? '请把左侧「图片素材」节点的橙色图像输出接到上方「参考图输入」' : '想做多图参考？在左侧「图片素材」节点一次上传多张，再把橙色输出接到上方参考图输入'}</span></div>
          )}
          {node.mode === 'edit' ? (<>
          <button type="button" role="switch" aria-checked={cleanOutput} disabled={running} data-testid="image-clean-toggle"
            className={`c-switch c-clean-toggle${cleanOutput ? ' is-on' : ''}`}
            title={cleanOutput ? '已开启：只清除叠加在画面上的水印、签名与广告角标，商品包装上的标签/条码保留。提示词明确要加文案时后端会自动停用去字，避免把标签抹掉。' : '已关闭：只提交你的提示词和尺寸要求，不追加去水印要求。'}
            onClick={() => onUpdate(node.id, { cleanOutput: !cleanOutput })}>
            <span className="c-switch-track"><span className="c-switch-knob" /></span>
            <span>{cleanOutput ? '纯净输出 · 仅去叠加水印，保留商品标签' : '保留文案 · 不追加去字要求'}</span>
          </button>
          {cleanNotice ? <div className="c-clean-notice" role="status" data-testid="image-clean-notice"><AlertTriangle size={11} /><span>{cleanNotice}</span></div> : null}
          </>) : null}
        </div>
      {result ? (
        <div className="c-result" data-testid="image-result">
          <div className={`c-result-media${running ? ' is-live' : ''}`} data-testid="image-result-media">
            <img src={mediaUrl(result.url)} alt={result.note || '生成的图片'} data-testid="image-result-img" decoding="async" />
            {running ? <span className="c-result-live-badge"><LoaderCircle size={11} className="spin" />绘制中 · 已出 {batchResults.length}/{Math.max(batchCount, batchResults.length)} 张</span> : null}
          </div>
          <div className="c-result-bar"><div className="c-result-caption"><CheckCircle2 size={12} /><span>{running ? '本批已成片已实时显示' : '已保存到媒体库'}{result.width && result.height ? ` · 输出 ${result.width}×${result.height} px` : ''}{result.upstreamWidth && result.upstreamHeight && result.width && result.height && (result.upstreamWidth !== result.width || result.upstreamHeight !== result.height) ? ` · 上游原图 ${result.upstreamWidth}×${result.upstreamHeight} 等比放大` : ''}{result.elapsed !== undefined ? ` · ${result.elapsed}s` : ''}</span></div><DownloadOriginal url={result.url} filename={result.filename} onDownload={onDownload} testid="image-download" label="下载原图" /></div>
          {running ? <RunProgress run={node.run} now={now} testid="image-run-progress" /> : null}
          {resultSlots.length > 1 ? (
            <div className="c-batch-gallery" data-testid="image-batch-gallery">
              {resultSlots.map((r, i) => r ? (
                <button key={i} type="button" className={`c-batch-thumb${(r.batchIndex ?? 0) === (result.batchIndex ?? 0) && r.url === result.url ? ' is-active' : ''}`} data-testid={`image-batch-thumb-${i}`} title={`查看第 ${i + 1} 张${r.width && r.height ? ` · ${r.width}×${r.height} px` : ''}`} onClick={() => onUpdate(node.id, { result: r, activeResultIndex: r.batchIndex ?? i })}>
                  <img src={mediaUrl(r.url)} alt={`批量结果第 ${i + 1} 张`} /><span className="c-batch-index">{i + 1}</span>
                </button>
              ) : (() => {
                const failed = failures.find((f) => f.index === i);
                return <div key={i} className={`c-batch-slot${failed ? ' is-failed' : ' is-missing'}`} data-testid={`image-batch-missing-${i}`} title={failed ? `第 ${i + 1} 张失败：${failed.error}` : `第 ${i + 1} 张未生成`}><AlertTriangle size={12} /><span>{failed ? '失败' : '未生成'}</span><b>{i + 1}</b></div>;
              })())}
            </div>
          ) : null}
          {batchResults.length > 1 || batchCount > 1 ? <div className={`c-batch-result-meta${failures.length ? ' is-partial' : ''}`} data-testid="image-batch-status">{`本次完成 ${batchResults.length}/${Math.max(batchCount, batchResults.length)} 张`}{failures.length ? ` · ${failures.length} 张中途失败已保留前面的成片` : ''}{node.run.elapsed !== undefined ? ` · 总用时 ${node.run.elapsed}s` : ''}</div> : null}
          {result.sizeWarning ? <div className="c-result-warning" role="status" data-testid="image-size-warning"><AlertTriangle size={11} /><span>{result.sizeWarning}</span></div> : null}
        </div>
      ) : running ? (
        <div className="c-result-wait is-live" data-testid="image-progress"><span className="c-result-wait-icon"><LoaderCircle size={24} className="spin" /></span><span className="c-result-wait-title">MUSE 正在绘制画面</span><span className="c-result-wait-desc">{node.run.statusText || '正在提交任务…'}<br />已等待 {Math.max(0, Math.floor((now - (node.run.startedAt || now)) / 1000))} 秒 · 出图即实时显示</span><RunProgress run={node.run} now={now} testid="image-run-progress" /></div>
      ) : node.run.status === 'error' ? null : (
        <div className="c-result-wait" data-testid="image-empty"><span className="c-result-wait-icon"><ImageIcon size={22} /></span><span className="c-result-wait-title">准备生成第一张图片</span><span className="c-result-wait-desc">{node.mode === 'edit' ? '连接图片素材或上传参考原图，写下修改要求后运行。' : '写好画面提示词后点击下方按钮；也可以从上游客串接提示词。'}</span></div>
      )}
    </>
  );
}

/* ------------------------------ video node ------------------------------ */

function VideoBody({ node, nodes, inputs, now, onUpdate, onRun, onPickFile, onPickVideo, onAddOmniRefs, onDownload }: { node: VideoNode; nodes: CanvasNode[]; inputs: NodeInputStates; now: number; onUpdate: Props['onUpdate']; onRun: Props['onRun']; onPickFile: Props['onPickFile']; onPickVideo: Props['onPickVideo']; onAddOmniRefs: Props['onAddOmniRefs']; onDownload: Props['onDownload'] } & PickProps) {
  const running = node.run.status === 'running';
  const mode = node.mode;
  const fromImage = mode === 'image';
  const fromVideo = mode === 'video';
  const fromOmni = mode === 'omni';
  const mentionAssets = collectMentionAssets(nodes);
  const boundImageCount = inputs.image?.connected ? Math.max(1, inputs.image.values?.length || 1) : 0;
  const multiBoundNote = boundImageCount > 1
    ? `已接入「${inputs.image?.sourceLabel || '图片素材'}」的 ${boundImageCount} 张参考图：将按 @Image1…@Image${boundImageCount} 全部一起送入本次生成，不会只取第一张；角色外观以参考图为准，冲突的文字描述不会覆盖参考图。`
    : `已接入「${inputs.image?.sourceLabel || '图片素材'}」的 1 张参考图，将随本次生成一起送入。`;
  const action: 'edit' | 'extend' = node.videoAction === 'extend' ? 'extend' : 'edit';
  const ratios = fromVideo ? VIDEO_V2V_RATIOS : fromImage ? VIDEO_IMAGE_RATIOS : VIDEO_RATIOS;
  const durationValue = String(node.duration);
  const durations = VIDEO_DURATIONS.includes(durationValue) ? VIDEO_DURATIONS : [...VIDEO_DURATIONS, durationValue].sort((a, b) => Number(a) - Number(b));
  const result = node.result;
  function switchMode(next: VideoNode['mode']) {
    if (running || node.mode === next) return;
    onUpdate(node.id, {
      mode: next,
      size: next === 'text' || next === 'omni' ? (node.size === 'auto' ? '16:9' : node.size) : 'auto',
      result: undefined,
      run: { status: 'idle' },
    });
  }
  function probeDuration(seconds: number) {
    if (!fromVideo || !Number.isFinite(seconds) || seconds <= 0) return;
    // Output duration follows the uploaded/upstream reference clip by default; the user can still change it.
    const rounded = String(Math.min(30, Math.max(4, Math.round(seconds))));
    if (rounded !== String(node.duration)) onUpdate(node.id, { duration: rounded });
  }
  const promptLabel = fromOmni ? '创作提示词 · 用 @ 引用素材' : fromVideo ? (action === 'extend' ? '续拍内容' : '编辑要求') : fromImage ? '运动描述' : '画面提示词';
  const promptPlaceholder = fromOmni
    ? '输入 @ 自动列出已上传的图片和视频，选中后用文件名作临时引用，提交时自动转为 @Image1/@Image2…、@Video1/@Video2…。例如：让 @主角.png 走进 @场景.jpg，沿用 @运镜.mp4 的节奏生成全新短片…（未连接文本节点时使用）'
    : fromVideo
    ? (action === 'extend'
      ? '描述接下来要发生什么，例如：镜头继续缓慢推近，主体保持一致，不重复原片已有内容…（未连接文本节点时使用）'
      : '描述要如何修改参考视频，例如：整体改为黑白电影风格，保留主体、构图与镜头运动，不要续拍…（未连接文本节点时使用）')
    : fromImage ? '描述首帧画面接下来如何运动…（未连接文本节点时使用）' : '描述镜头运动、主体动作、氛围与时长…（未连接文本节点时使用）';
  return (
    <>
      <div className="c-segment" role="tablist" aria-label="视频生成模式">
        <button type="button" role="tab" aria-selected={mode === 'text'} disabled={running} data-testid="video-mode-text"
          className={mode === 'text' ? 'is-active' : ''} onClick={() => switchMode('text')}><Sparkles size={13} />文生视频</button>
        <button type="button" role="tab" aria-selected={mode === 'image'} disabled={running} data-testid="video-mode-image"
          className={mode === 'image' ? 'is-active' : ''} onClick={() => switchMode('image')}><Clapperboard size={13} />图生视频</button>
        <button type="button" role="tab" aria-selected={fromVideo} disabled={running} data-testid="video-mode-video"
          className={fromVideo ? 'is-active' : ''} onClick={() => switchMode('video')}><Film size={13} />视频生视频</button>
        <button type="button" role="tab" aria-selected={fromOmni} disabled={running} data-testid="video-mode-reference"
          className={fromOmni ? 'is-active' : ''} onClick={() => switchMode('omni')} title="上传多张参考图 + 多段参考视频，按提示自由引用创作新视频"><Layers size={13} />全能参考</button>
      </div>
      {fromOmni ? (
        <div className="c-ref-section c-omni-section" data-testid="video-omni-section">
          <OmniReferenceTray node={node} inputs={inputs} running={running} onUpdate={onUpdate} onAddOmniRefs={onAddOmniRefs} />
          <div className="c-v2v-note c-omni-note" data-testid="video-omni-note">全能参考：可混合上传多张参考图 + 多段参考视频（含端口接入合计最多 10 个）。点击素材上的 @ImageN / @VideoN 标签可插入提示词，用它指定谁当主角/商品/场景、谁提供动作/运镜/节奏；模型按你的提示创作一支新视频，不强制续拍或改写原视频。时长与画幅由上方下拉选择，成片时长以实际上游返回为准。<b className="c-ref-priority" data-testid="video-ref-priority">外观规则：角色长相等外观以参考图附件为准；文字里若写了不同外貌或「原创角色」，不会覆盖参考图，想换新造型请先在图片素材节点换图。</b></div>
        </div>
      ) : fromVideo ? (
        <div className="c-segment c-video-action" role="group" aria-label="视频生视频方式">
          <button type="button" aria-pressed={action === 'edit'} disabled={running} data-testid="video-action-edit"
            className={action === 'edit' ? 'is-active' : ''} onClick={() => onUpdate(node.id, { videoAction: 'edit' })}>编辑原片 · 不续拍</button>
          <button type="button" aria-pressed={action === 'extend'} disabled={running} data-testid="video-action-extend"
            className={action === 'extend' ? 'is-active' : ''} onClick={() => onUpdate(node.id, { videoAction: 'extend' })}>结尾续拍 · 往下接</button>
        </div>
      ) : null}
      <div className="c-field-row cols-3">
        <label className="c-field"><FieldLabel>模型</FieldLabel><select className="c-select" value={node.model} disabled={running} data-testid="video-model" onChange={(e) => onUpdate(node.id, { model: e.target.value })}>{VIDEO_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></label>
        <label className="c-field"><FieldLabel>画幅</FieldLabel><select className="c-select" value={ratios.includes(node.size) ? node.size : 'auto'} disabled={running || (fromVideo && ratios.length === 1)} data-testid="video-size" onChange={(e) => onUpdate(node.id, { size: e.target.value })}>{ratios.map((s) => <option key={s} value={s}>{fromVideo && s === 'auto' ? '跟随原片' : ratioLabel(s)}</option>)}</select></label>
        <label className="c-field"><FieldLabel>时长</FieldLabel><select className="c-select" value={durationValue} disabled={running} data-testid="video-duration" onChange={(e) => onUpdate(node.id, { duration: e.target.value })}>{durations.map((s) => <option key={s} value={s}>{durationLabel(s)}</option>)}</select></label>
      </div>
      <div className="c-prompt-slot">
        <div className="c-label-row"><FieldLabel>{promptLabel}</FieldLabel><span className="c-label-note">{inputs.text?.connected ? '上游文本优先' : '本地输入'}</span></div>
        <BoundPrompt input={inputs.text || { connected: false, value: '', sourceLabel: '' }} nodeId={node.id} draft={node.draftPrompt} onUpdate={onUpdate} placeholder={promptPlaceholder}
          mention={{ assets: mentionAssets, mentions: node.draftMentions || [], onChange: (draftPrompt, draftMentions) => onUpdate(node.id, { draftPrompt, draftMentions }) }} />
      </div>
      {fromVideo ? (
        <>
          <div className="c-ref-section">
            <div className="c-label-row"><FieldLabel>参考视频</FieldLabel><span className="c-label-note">{inputs.video?.connected ? '来自上游视频' : '本地上传'}</span></div>
            <RefVideoInput node={node} input={inputs.video} onUpdate={onUpdate} onPickVideo={onPickVideo} label="参考视频" onProbeDuration={probeDuration} />
            <div className="c-v2v-note" data-testid="video-v2v-note">{action === 'extend'
              ? '接着参考视频最后一帧无缝续拍，原片保留在前；所选时长是新增的续拍时长（最终成片 = 原片 + 续拍），默认取原片秒数，可手动调整。'
              : '按编辑要求直接改写参考视频，不续拍；画幅、构图与节奏跟随原片；时长是最终成片时长，默认取原片，可手动调整。'}</div>
          </div>
          <div className="c-ref-section c-video-image-ref" data-testid="video-image-ref-section">
            <div className="c-label-row"><FieldLabel>参考图（可选）</FieldLabel><span className="c-label-note">{inputs.image?.connected ? `来自 · ${inputs.image.sourceLabel || '上游图像'}` : node.draftImage?.dataUrl ? '本地上传' : '可接图片素材或本地上传'}</span></div>
            {boundImageCount > 1 ? <div className="c-ref-linked-note" data-testid="video-v2v-multi-note"><ImageIcon size={13} /><span>{multiBoundNote}</span></div> : <RefImageInput node={node} input={inputs.image} onUpdate={onUpdate} onPickFile={onPickFile} label="参考图" />}
            <div className="c-v2v-note" data-testid="video-image-note">连了图片素材或在这里上传，会随本次请求一起送入：作为主体、人物、商品、场景或风格参考，与参考视频同时生效；参考图里的外观优先于文字描述。不用也可以留空。</div>
          </div>
        </>
      ) : fromImage ? (
        <div className="c-ref-section"><div className="c-label-row"><FieldLabel>起始首帧</FieldLabel><span className="c-label-note">{inputs.image?.connected ? '来自上游图像' : '本地上传'}</span></div>
          {boundImageCount > 1 ? <div className="c-ref-linked-note" data-testid="video-multi-ref-auto"><Layers size={13} /><span>{multiBoundNote} 已自动按「全能参考」提交全部图片。</span></div> : <RefImageInput node={node} input={inputs.image} onUpdate={onUpdate} onPickFile={onPickFile} label="起始首帧" />}
        </div>
      ) : null}
      {result ? (
        <div className="c-result" data-testid="video-result">
          <div className="c-result-media is-video" data-testid="video-result-media"><video src={mediaUrl(result.url)} controls playsInline preload="metadata" data-testid="video-result-el" /></div>
          <div className="c-result-bar"><div className="c-result-caption"><CheckCircle2 size={12} /><span>已保存到媒体库{result.sourceMode === 'video' ? ` · ${result.videoAction === 'extend' ? '续拍原片' : '编辑原片'}` : result.sourceMode === 'omni' ? ' · 全能参考' : ''}{result.elapsed !== undefined ? ` · ${result.elapsed}s` : ''}{result.bytes ? ` · ${formatBytes(result.bytes)}` : ''}</span></div><DownloadOriginal url={result.url} filename={result.filename} onDownload={onDownload} testid="video-download" label="下载原视频" /></div>
        </div>
      ) : running ? (
        <div className="c-result-wait is-live" data-testid="video-progress"><span className="c-result-wait-icon"><LoaderCircle size={24} className="spin" /></span><span className="c-result-wait-title">{fromOmni ? 'MUSE 正在按多元素材创作' : fromVideo ? 'MUSE 正在处理参考视频' : 'MUSE 正在渲染视频'}</span><span className="c-result-wait-desc">{node.run.statusText || '正在创建视频任务…'}<br />已等待 {Math.max(0, Math.floor((now - (node.run.startedAt || now)) / 1000))} 秒 · 成片就绪即自动显示</span><RunProgress run={node.run} now={now} testid="video-run-progress" /></div>
      ) : node.run.status === 'error' ? null : (
        <div className="c-result-wait" data-testid="video-empty"><span className="c-result-wait-icon"><Clapperboard size={22} /></span><span className="c-result-wait-title">{fromOmni ? '准备全能参考创作' : fromVideo ? `准备${action === 'extend' ? '续拍' : '编辑'}参考视频` : '准备生成第一段视频'}</span><span className="c-result-wait-desc">{fromOmni ? '用「添加参考图/参考视频」一次选多张、多段，或把图片素材/视频素材接到上方端口；在提示词里用 @Image1、@Video1 指定用途后运行。' : fromVideo ? `连接上游生成的视频或上传参考视频，写下${action === 'extend' ? '续拍' : '修改'}要求后运行；成品可继续接到下一个视频节点。` : fromImage ? '连接上游生成的图片或上传首帧，写下运动描述后运行。' : '写下镜头与动作描述后点击下方按钮，成品会自动保存到媒体库。'}</span></div>
      )}
      <UploadProbePanel probe={node.run.attachProbe} testid="video-upload-probe" />
    </>
  );
}

/* ------------------------------ terminal output preview ------------------------------ */

function PreviewBody({ inputs, onDownload }: { inputs: NodeInputStates; onDownload: Props['onDownload'] }) {
  const slots = ([
    { kind: 'video' as const, label: '视频', input: inputs.video },
    { kind: 'image' as const, label: '图像', input: inputs.image },
    { kind: 'text' as const, label: '文本', input: inputs.text },
  ]).filter((slot) => slot.input?.connected);
  if (!slots.length) {
    return (
      <div className="c-preview-empty" data-testid="preview-empty">
        <span className="c-preview-empty-icon"><Eye size={20} /></span>
        <span className="c-preview-empty-title">等待接入上游输出</span>
        <span className="c-preview-empty-desc">把文本、图像或视频输出拖到这里：上游一有结果，这里立即显示成片，不需要再点运行。</span>
      </div>
    );
  }
  return (
    <div className="c-preview-body" data-testid="preview-body">
      {slots.map(({ kind, label, input }) => {
        const source = input!;
        const value = (source.value || '').trim();
        if (!value) {
          const waiting = source.status === 'running';
          const failed = source.status === 'error';
          return (
            <div key={kind} className={`c-preview-wait${failed ? ' is-error' : ''}`} data-testid={`preview-${kind}-wait`}>
              {waiting ? <LoaderCircle size={13} className="spin" /> : failed ? <AlertTriangle size={13} /> : <Eye size={13} />}
              <span>{failed ? `上游「${source.sourceLabel}」执行失败，暂无${label}输出` : waiting ? `「${source.sourceLabel}」运行中，完成后自动显示${label}` : `等待「${source.sourceLabel}」输出${label}…`}</span>
            </div>
          );
        }
        if (kind === 'video') {
          return (
            <div key={kind} className="c-preview-block" data-preview-kind="video">
              <div className="c-preview-media is-video"><video src={mediaUrl(value)} controls playsInline preload="metadata" data-testid="preview-video" aria-label={`${source.sourceLabel} 输出的视频`} /></div>
              <div className="c-preview-meta"><Clapperboard size={11} /><span>来自 · {source.sourceLabel}</span><DownloadOriginal url={value} onDownload={onDownload} testid="preview-download-video" label="下载原视频" /></div>
            </div>
          );
        }
        if (kind === 'image') {
          return (
            <div key={kind} className="c-preview-block" data-preview-kind="image">
              <div className="c-preview-media"><img src={mediaUrl(value)} alt={`${source.sourceLabel} 输出的图像`} data-testid="preview-image" decoding="async" /></div>
              <div className="c-preview-meta"><ImageIcon size={11} /><span>来自 · {source.sourceLabel}</span><DownloadOriginal url={value} onDownload={onDownload} testid="preview-download-image" label="下载原图" /></div>
            </div>
          );
        }
        return (
          <div key={kind} className="c-preview-text-card" data-preview-kind="text">
            <div className="c-preview-meta"><Type size={11} /><span>来自 · {source.sourceLabel}</span></div>
            <div className="c-preview-text" data-testid="preview-text">{source.value}</div>
          </div>
        );
      })}
    </div>
  );
}
