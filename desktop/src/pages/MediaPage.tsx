import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Spinner, Tab, TabList, Tooltip } from '@fluentui/react-components';
import { Download, Film, Image as ImageIcon, Images, Play, RefreshCw, Sparkles, Trash2, TriangleAlert } from 'lucide-react';
import { api, desktop, mediaUrl } from '../lib/bridge';
import type { MediaItem, PageKey } from '../lib/types';
import { formatBytes, formatFullTime, timeAgo } from '../lib/format';
import { ConfirmDialog, EmptyState, PageHeader, PageLoader } from '../components/ui';
import { useNotify } from '../components/ToastProvider';

export function MediaPage({ onNavigate }: { onNavigate?: (p: PageKey) => void }) {
  const notify = useNotify();
  const qc = useQueryClient();
  const [kind, setKind] = useState<'all' | 'image' | 'video'>('all');
  const [preview, setPreview] = useState<MediaItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MediaItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);

  const mediaQ = useQuery({ queryKey: ['media'], queryFn: () => api<{ media: MediaItem[]; count: number }>('/admin/media'), refetchInterval: 12000 });
  const all = useMemo(() => (mediaQ.data?.media || []).filter((m) => !m.name.startsWith('.')), [mediaQ.data]);
  const images = all.filter((m) => m.kind === 'image').length;
  const videos = all.filter((m) => m.kind === 'video').length;
  const list = kind === 'all' ? all : all.filter((m) => m.kind === kind);

  const refresh = () => { qc.invalidateQueries({ queryKey: ['media'] }); qc.invalidateQueries({ queryKey: ['status'] }); };

  async function confirmDelete() {
    if (!deleteTarget) return;
    const item = deleteTarget;
    setBusy(true);
    try {
      const res = await api<any>('/admin/media/delete', { method: 'POST', body: { names: [item.name] } });
      if ((res?.removed ?? 0) > 0 || res?.status === 'ok') notify('媒体文件已删除', 'success');
      else notify('文件不存在或已被删除', 'warning');
      setDeleteTarget(null);
      if (preview?.name === item.name) setPreview(null);
      refresh();
    } catch (e) { notify('删除失败', 'error', (e as Error).message); }
    finally { setBusy(false); }
  }

  async function download(item: MediaItem) {
    if (!desktop?.saveMedia) { notify('当前为演示模式，下载功能未启用', 'warning'); return; }
    setDownloading(item.name);
    try {
      const res = await desktop.saveMedia(item.url, item.name);
      if (res?.ok) notify('媒体文件已保存', 'success', res.path || undefined);
      else if (!res?.canceled) notify('保存失败', 'error', res?.error || '未知错误');
    } catch (e) { notify('保存失败', 'error', (e as Error).message); }
    finally { setDownloading(null); }
  }

  if (mediaQ.isLoading && !mediaQ.data) return <PageLoader label="正在扫描本地媒体库…" />;

  return (
    <div data-testid="page-media">
      <PageHeader
        eyebrow="LOCAL MEDIA LIBRARY"
        title="媒体库"
        subtitle="展示本机生成的图片与视频。视频只在打开预览时加载，关闭预览即释放播放器资源。"
        actions={<>
          <Button appearance="secondary" icon={<RefreshCw size={15} />} onClick={refresh}>刷新媒体</Button>
          <Button appearance="primary" icon={<Sparkles size={15} />} onClick={() => onNavigate?.('canvas')}>生成新媒体</Button>
        </>}
      />

      <div className="toolbar" style={{ justifyContent: 'space-between' }}>
        <TabList selectedValue={kind} onTabSelect={(_e, d) => setKind(d.value as any)}>
          <Tab value="all" icon={<Images size={15} />}>全部 <span className="mono" style={{ marginLeft: 4, opacity: 0.72 }}>{all.length}</span></Tab>
          <Tab value="image" icon={<ImageIcon size={15} />}>图片 <span className="mono" style={{ marginLeft: 4, opacity: 0.72 }}>{images}</span></Tab>
          <Tab value="video" icon={<Film size={15} />}>视频 <span className="mono" style={{ marginLeft: 4, opacity: 0.72 }}>{videos}</span></Tab>
        </TabList>
        <span className="toolbar-count">共 {all.length} 个文件 · 占用 {formatBytes(all.reduce((sum, m) => sum + (m.bytes || 0), 0))}</span>
      </div>

      {mediaQ.isError ? (
        <div className="panel"><EmptyState icon={<TriangleAlert size={24} />} title="媒体库加载失败" desc={(mediaQ.error as Error).message} action={<Button appearance="secondary" onClick={() => mediaQ.refetch()}>重试</Button>} /></div>
      ) : all.length === 0 ? (
        <div className="panel"><EmptyState icon={<Images size={26} />} title="媒体库还是空的" desc="在创作画布生成图片或视频后，结果会自动保存到本机 data/media 目录并出现在这里。" action={<Button appearance="primary" icon={<Sparkles size={15} />} onClick={() => onNavigate?.('canvas')}>去创作画布</Button>} /></div>
      ) : list.length === 0 ? (
        <div className="panel"><EmptyState icon={<Images size={26} />} title={kind === 'video' ? '还没有视频作品' : '还没有图片作品'} desc="切换到其他分类看看，或者现在就去生成一个。" action={<Button appearance="secondary" onClick={() => setKind('all')}>查看全部媒体</Button>} /></div>
      ) : (
        <div className="media-grid">
          {list.map((item) => (
            <div className="media-card" key={item.name} role="button" tabIndex={0} onClick={() => setPreview(item)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPreview(item); } }} aria-label={`预览 ${item.name}`} data-testid="media-card">
              <div className="media-thumb">
                <span className={`media-kind ${item.kind === 'video' ? 'video' : ''}`}>{item.kind === 'video' ? <Film size={11} /> : <ImageIcon size={11} />}{item.kind === 'video' ? '视频' : '图片'}</span>
                <img src={mediaUrl(item.thumbnail_url || item.url)} alt={item.demoLabel || item.name} loading="lazy" decoding="async" />
                {item.kind === 'video' ? <span className="media-play"><Play size={17} fill="currentColor" /></span> : null}
                <div className="media-delete" onClick={(e) => e.stopPropagation()}>
                  <Tooltip content="删除媒体" relationship="label"><Button appearance="subtle" size="small" icon={<Trash2 size={14} />} onClick={() => setDeleteTarget(item)} aria-label="删除媒体" /></Tooltip>
                </div>
              </div>
              <div className="media-meta">
                <div className="media-name" title={item.name}>{item.demoLabel || item.name}</div>
                <div className="media-sub"><span>{timeAgo(item.mtime)}</span><span className="mono">{formatBytes(item.bytes)}</span></div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={Boolean(preview)} onOpenChange={(_e, d) => { if (!d.open) setPreview(null); }}>
        <DialogSurface className="preview-dialog">
          <div className="preview-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>{preview?.kind === 'video' ? <Film size={16} style={{ color: 'var(--cyan)', flex: '0 0 auto' }} /> : <ImageIcon size={16} style={{ color: 'var(--purple)', flex: '0 0 auto' }} />}<span className="preview-title">{preview?.demoLabel || preview?.name}</span></div>
            <Button appearance="subtle" size="small" onClick={() => setPreview(null)}>关闭</Button>
          </div>
          <div className="preview-stage">
            {preview ? (preview.kind === 'video' ? <video key={preview.name} src={mediaUrl(preview.url)} poster={preview.thumbnail_url ? mediaUrl(preview.thumbnail_url) : undefined} controls autoPlay playsInline /> : <img key={preview.name} src={mediaUrl(preview.url)} alt={preview.name} />) : null}
          </div>
          <div className="preview-foot">
            <span className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{preview?.name}</span>
            <span style={{ flex: '0 0 auto' }}>{formatBytes(preview?.bytes)} · {formatFullTime(preview?.mtime)}</span>
            <Button appearance="secondary" size="small" icon={downloading === preview?.name ? <Spinner size="tiny" /> : <Download size={14} />} onClick={() => preview && download(preview)} disabled={downloading === preview?.name}>另存为…</Button>
          </div>
        </DialogSurface>
      </Dialog>

      <ConfirmDialog open={Boolean(deleteTarget)} title="删除媒体文件" danger confirmLabel="永久删除" loading={busy}
        message={<>确定永久删除「<b style={{ color: 'var(--text-primary)' }}>{deleteTarget?.demoLabel || deleteTarget?.name}</b>」？文件与缩略图缓存会被移除，此操作不可撤销。</>}
        onCancel={() => setDeleteTarget(null)} onConfirm={confirmDelete} />
    </div>
  );
}
