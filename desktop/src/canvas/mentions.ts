/* @ mention helpers for video prompts (v2.6.0).
 *
 * While editing, a selected reference is shown by a readable label such as `@商品图.png`.
 * The label is a stable pointer to RefAsset.id, never a hard-coded attachment number.
 * Only when a video node builds its actual request do we resolve ids to `@Image1` / `@Video1`
 * using that request's real attachments (numbers independently per media kind, no braces).
 * Pure functions here are shared by CanvasNode (picker/serialization) and CanvasPage (runVideo).
 */
import type { CanvasNode, PromptMention } from './model';

export interface MentionAsset {
  id: string;
  kind: 'image' | 'video';
  name: string;
  dataUrl: string;
  size: number;
  /** Which canvas node currently holds this uploaded asset (for diagnostics/labels). */
  nodeId: string;
}

export interface MentionTrigger { start: number; query: string; }

/** Find an unfinished `@query` immediately before the caret. A trailing space closes the picker. */
export function findMentionTrigger(value: string, caret: number): MentionTrigger | null {
  const pos = Math.max(0, Math.min(value.length, caret));
  const before = value.slice(0, pos);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  const query = before.slice(at + 1);
  if (query.length > 60 || /[\s\u3000@]/.test(query)) return null;
  return { start: at, query };
}

/** Filter picker rows by filename or media kind. Empty query lists every uploaded image + video. */
export function filterMentionAssets(assets: MentionAsset[], query: string): MentionAsset[] {
  const q = query.trim().toLowerCase();
  const ordered = [...assets.filter((a) => a.kind === 'image'), ...assets.filter((a) => a.kind === 'video')];
  if (!q) return ordered;
  return ordered.filter((a) => a.name.toLowerCase().includes(q) || (a.kind === 'image' ? '图片图像' : '视频').includes(q) || a.id.toLowerCase().includes(q));
}

/** All uploaded images/videos currently on the canvas, in node creation order and deduplicated by asset id. */
export function collectMentionAssets(nodes: CanvasNode[]): MentionAsset[] {
  const out: MentionAsset[] = [];
  const seen = new Set<string>();
  const add = (kind: 'image' | 'video', id: string, name: string, dataUrl: string, size: number, nodeId: string) => {
    const prefix = kind === 'image' ? 'data:image/' : 'data:video/';
    if (!id || seen.has(id) || !dataUrl.startsWith(prefix) || dataUrl.length > 60 * 1024 * 1024) return;
    seen.add(id);
    out.push({ id, kind, name: name || (kind === 'image' ? '图片' : '视频'), dataUrl, size: Number(size) || 0, nodeId });
  };
  for (const n of nodes) {
    if (n.type === 'asset') {
      const list = n.assets && n.assets.length ? n.assets : (n.asset ? [n.asset] : []);
      for (const a of list) if (a?.dataUrl) add('image', a.id, a.name, a.dataUrl, a.size, n.id);
    }
    else if (n.type === 'videoAsset' && n.draftVideo?.dataUrl) add('video', n.draftVideo.id, n.draftVideo.name, n.draftVideo.dataUrl, n.draftVideo.size, n.id);
    else if (n.type === 'image') {
      if (n.draftImage?.dataUrl) add('image', n.draftImage.id, n.draftImage.name, n.draftImage.dataUrl, n.draftImage.size, n.id);
      for (const r of n.draftImages || []) if (r.dataUrl) add('image', r.id, r.name, r.dataUrl, r.size, n.id);
    }
    else if (n.type === 'video') {
      if (n.draftImage?.dataUrl) add('image', n.draftImage.id, n.draftImage.name, n.draftImage.dataUrl, n.draftImage.size, n.id);
      if (n.draftVideo?.dataUrl) add('video', n.draftVideo.id, n.draftVideo.name, n.draftVideo.dataUrl, n.draftVideo.size, n.id);
      for (const r of n.omniRefs || []) {
        const kind = r.dataUrl.startsWith('data:video/') ? 'video' : 'image';
        add(kind, r.id, r.name, r.dataUrl, r.size, n.id);
      }
    }
  }
  return out;
}

/** A readable, stable label for one uploaded asset. Collisions with another asset get #2, #3… */
export function makeMentionLabel(asset: Pick<MentionAsset, 'id' | 'kind' | 'name'>, existing: PromptMention[]): string {
  const same = existing.find((m) => m.assetId === asset.id);
  if (same) return same.label;
  const clean = asset.name.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 72) || (asset.kind === 'image' ? '图片' : '视频');
  const base = `@${clean}`;
  let label = base;
  let suffix = 2;
  while (existing.some((m) => m.label === label && m.assetId !== asset.id)) label = `${base}#${suffix++}`;
  return label;
}

/** Mentions whose readable label still occurs in the visible prompt text (longest first for safe replacement). */
export function activePromptMentions(text: string, mentions: PromptMention[] | undefined): PromptMention[] {
  const used: PromptMention[] = [];
  const seen = new Set<string>();
  for (const m of mentions || []) {
    if (!m || seen.has(m.label) || !text.includes(m.label)) continue;
    seen.add(m.label);
    used.push(m);
  }
  return used.sort((a, b) => b.label.length - a.label.length);
}

/** Convert readable labels to canonical attachment tokens. Missing ids are reported, never guessed. */
export function resolvePromptMentions(text: string, mentions: PromptMention[] | undefined, tokenById: Map<string, string>): { text: string; used: PromptMention[]; missing: PromptMention[] } {
  const used = activePromptMentions(text, mentions);
  const missing = used.filter((m) => !tokenById.has(m.assetId));
  if (missing.length) return { text, used, missing };
  let out = text;
  for (const m of used) out = out.split(m.label).join(tokenById.get(m.assetId)!);
  return { text: out, used, missing: [] };
}

/** Normalize a displayed filename / @label for stale-metadata rebinding. */
function mentionNameKey(assetName: string): string {
  return assetName.normalize('NFC').trim().replace(/\s+/g, ' ').replace(/(?:#\d+)+$/, '').toLowerCase();
}

/**
 * v3.0.1 self-healing: a prompt mention stores the asset id from the moment it was picked. Replacing or re-uploading
 * the same file in 图片素材 creates a fresh RefAsset id, leaving the readable `@filename` label valid but its id stale.
 * Rebind active mentions to a uniquely named current uploaded asset (prefer one already attached) before resolving.
 */
export function relinkPromptMentions(text: string, mentions: PromptMention[] | undefined, assets: MentionAsset[], attachedIds: Set<string> = new Set()): { mentions: PromptMention[]; changed: boolean } {
  let changed = false;
  const active = new Set(activePromptMentions(text, mentions).map((m) => m.label));
  const out = (mentions || []).map((m) => {
    if (!active.has(m.label) || assets.some((a) => a.id === m.assetId && a.kind === m.kind)) return m;
    const keys = new Set([mentionNameKey(m.name || ''), mentionNameKey(m.label.replace(/^@/, ''))].filter(Boolean));
    let candidates = assets.filter((a) => a.kind === m.kind && keys.has(mentionNameKey(a.name)));
    if (!candidates.length) candidates = assets.filter((a) => a.kind === m.kind && keys.has(mentionNameKey(m.label.replace(/^@/, ''))));
    if (!candidates.length) return m;
    const chosen = candidates.find((a) => attachedIds.has(a.id)) || candidates[0];
    changed = true;
    return { ...m, assetId: chosen.id, kind: chosen.kind, name: chosen.name };
  });
  return { mentions: out, changed };
}

/**
 * Submission conversion that never blocks on stale/unavailable mentions. Valid mentions become @ImageN/@VideoN;
 * unavailable ones are degraded to plain filename text (drop the dangling @) while every real attachment still goes.
 */
export function resolvePromptMentionsLenient(text: string, mentions: PromptMention[] | undefined, tokenById: Map<string, string>): { text: string; used: PromptMention[]; resolved: PromptMention[]; unresolved: PromptMention[] } {
  const active = activePromptMentions(text, mentions);
  let out = text; const resolved: PromptMention[] = []; const unresolved: PromptMention[] = [];
  for (const m of active) {
    const token = tokenById.get(m.assetId);
    if (token) { out = out.split(m.label).join(token); resolved.push(m); }
    else { out = out.split(m.label).join((m.name || m.label.replace(/^@/, '')).trim()); unresolved.push(m); }
  }
  return { text: out, used: active, resolved, unresolved };
}
