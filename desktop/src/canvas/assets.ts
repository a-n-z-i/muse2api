import { newId, type RefAsset } from './model';

/** Must match engine.MAX_REFERENCE_* constants; tests/test_desktop_security.py guards them. */
export const MAX_REFERENCE_IMAGES = 10;
export const MAX_REFERENCE_FILE_BYTES = 40 * 1024 * 1024;
export const MAX_REFERENCE_TOTAL_BYTES = 100 * 1024 * 1024;
export const ACCEPTED_IMAGE_TYPES = 'image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif';
export const ACCEPTED_VIDEO_TYPES = 'video/mp4,video/quicktime,video/webm,video/3gpp,.mp4,.m4v,.mov,.webm,.3gp';

function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsDataURL(file);
  });
}

/** Reads one local image into memory only. It is sent to 127.0.0.1 inside a request, never uploaded elsewhere. */
export async function readImageAsset(file: File): Promise<RefAsset> {
  const name = file.name || 'image';
  if (file.type && !file.type.startsWith('image/')) throw new Error(`${name} 不是图片文件`);
  if (file.size > MAX_REFERENCE_FILE_BYTES) throw new Error(`${name} 超过 40 MiB 限制`);
  const dataUrl = await readAsDataURL(file);
  if (!dataUrl.startsWith('data:image/')) throw new Error(`无法读取图片「${name}」`);
  return {
    id: newId('asset'), name, size: file.size,
    mime: file.type || dataUrl.slice(5, dataUrl.indexOf(';')) || 'image/*', dataUrl,
  };
}

const VIDEO_MIME_ALIASES: Record<string, string> = {
  'video/mp4': 'video/mp4', 'video/x-m4v': 'video/mp4', 'video/m4v': 'video/mp4',
  'video/quicktime': 'video/quicktime', 'video/mov': 'video/quicktime',
  'video/webm': 'video/webm', 'video/3gpp': 'video/3gpp', 'video/3gp': 'video/3gpp',
};
const VIDEO_MIME_BY_EXT: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', '3gp': 'video/3gpp' };

function canonicalVideoMime(file: File): string {
  const declared = String(file.type || '').toLowerCase().split(';')[0].trim();
  if (VIDEO_MIME_ALIASES[declared]) return VIDEO_MIME_ALIASES[declared];
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  return VIDEO_MIME_BY_EXT[ext] || '';
}

/** Reads one local reference video for video-to-video. Bounded by the same 40 MiB single-attachment cap as the backend.
 *  Only mp4 / mov / webm / 3gp are accepted; the canonical MIME is written into the data URL so backend sniffing matches. */
export async function readVideoAsset(file: File): Promise<RefAsset> {
  const name = file.name || 'video';
  const mime = canonicalVideoMime(file);
  if (!mime) throw new Error(`${name} 不是受支持的视频（仅 MP4 / MOV / WebM / 3GP）`);
  if (file.size > MAX_REFERENCE_FILE_BYTES) throw new Error(`${name} 超过 40 MiB 限制，请先压缩或剪短视频`);
  if (!file.size) throw new Error(`视频「${name}」是空文件`);
  const raw = await readAsDataURL(file);
  const comma = raw.indexOf(',');
  if (!raw.startsWith('data:') || comma < 0 || !raw.slice(0, comma).endsWith(';base64')) throw new Error(`无法读取视频「${name}」`);
  return {
    id: newId('asset'), name, size: file.size, mime,
    dataUrl: `data:${mime};base64,${raw.slice(comma + 1)}`,
  };
}

/* Local reference clips are megabytes in size; localStorage autosave only stores their id. IndexedDB keeps the
 * actual data URL in this app's own renderer profile, so reload restores the uploaded clip without touching disk
 * paths or the network. Every helper is best-effort: failure leaves the clip usable for the current session. */
const VIDEO_DRAFT_DB = 'muse2api_canvas_video_drafts';
const VIDEO_DRAFT_STORE = 'clips';

function openVideoDraftDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open(VIDEO_DRAFT_DB, 1);
    req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains(VIDEO_DRAFT_STORE)) db.createObjectStore(VIDEO_DRAFT_STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

/** Cache any local reference asset (image or video) in IndexedDB so autosave only carries its id. */
export async function cacheReferenceAsset(asset: RefAsset): Promise<boolean> {
  try {
    const db = await openVideoDraftDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(VIDEO_DRAFT_STORE, 'readwrite');
        tx.objectStore(VIDEO_DRAFT_STORE).put({ id: asset.id, name: asset.name, size: asset.size, mime: asset.mime, dataUrl: asset.dataUrl }, asset.id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
        tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
      });
    } finally { db.close(); }
    return true;
  } catch (_) { return false; }
}

export async function cacheVideoAsset(asset: RefAsset): Promise<boolean> {
  return cacheReferenceAsset(asset);
}

export async function readCachedVideoAsset(id: string): Promise<RefAsset | null> {
  try {
    const db = await openVideoDraftDb();
    try {
      const row = await new Promise<any>((resolve, reject) => {
        const tx = db.transaction(VIDEO_DRAFT_STORE, 'readonly');
        const req = tx.objectStore(VIDEO_DRAFT_STORE).get(id);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
      });
      if (!row || typeof row !== 'object' || row.id !== id || typeof row.dataUrl !== 'string') return null;
      if (!/^data:video\/(mp4|quicktime|webm|3gpp);base64,/.test(row.dataUrl) || row.dataUrl.length > 60 * 1024 * 1024) return null;
      return { id: String(row.id), name: String(row.name || 'video'), size: Number(row.size) || 0, mime: String(row.mime || 'video/mp4'), dataUrl: row.dataUrl };
    } finally { db.close(); }
  } catch (_) { return null; }
}

/** Read back a cached omni-reference asset. The MIME prefix is re-validated, never trusting stored JSON blindly. */
export async function readCachedReferenceAsset(id: string): Promise<RefAsset | null> {
  try {
    const db = await openVideoDraftDb();
    try {
      const row = await new Promise<any>((resolve, reject) => {
        const tx = db.transaction(VIDEO_DRAFT_STORE, 'readonly');
        const req = tx.objectStore(VIDEO_DRAFT_STORE).get(id);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
      });
      if (!row || typeof row !== 'object' || row.id !== id || typeof row.dataUrl !== 'string') return null;
      const imageOk = /^data:image\/(jpeg|png|webp|gif|avif|heic|heif);base64,/.test(row.dataUrl);
      const videoOk = /^data:video\/(mp4|quicktime|webm|3gpp);base64,/.test(row.dataUrl);
      if ((!imageOk && !videoOk) || row.dataUrl.length > 60 * 1024 * 1024) return null;
      return { id: String(row.id), name: String(row.name || 'reference'), size: Number(row.size) || 0, mime: String(row.mime || ''), dataUrl: row.dataUrl };
    } finally { db.close(); }
  } catch (_) { return null; }
}

/** Best-effort removal when a local omni reference is deleted from its node. */
export async function removeCachedReferenceAsset(id: string): Promise<void> {
  try {
    const db = await openVideoDraftDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(VIDEO_DRAFT_STORE, 'readwrite');
        tx.objectStore(VIDEO_DRAFT_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('IndexedDB delete failed'));
        tx.onabort = () => reject(tx.error || new Error('IndexedDB delete aborted'));
      });
    } finally { db.close(); }
  } catch (_) { /* cache hygiene only */ }
}

/** Drop cached clips no canvas node refers to anymore. Called once per canvas load. */
export async function pruneCachedVideoAssets(keepIds: string[]): Promise<void> {
  try {
    const keep = new Set(keepIds);
    const db = await openVideoDraftDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(VIDEO_DRAFT_STORE, 'readwrite');
        const store = tx.objectStore(VIDEO_DRAFT_STORE);
        const req = store.getAllKeys();
        req.onsuccess = () => { for (const key of req.result || []) if (typeof key === 'string' && !keep.has(key)) store.delete(key); };
        req.onerror = () => reject(req.error || new Error('IndexedDB keys failed'));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('IndexedDB prune failed'));
        tx.onabort = () => reject(tx.error || new Error('IndexedDB prune aborted'));
      });
    } finally { db.close(); }
  } catch (_) { /* best-effort cache hygiene only */ }
}
