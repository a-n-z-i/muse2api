import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Input, Option, Spinner, Tooltip } from '@fluentui/react-components';
import {
  CheckCircle2, Clock, Download, Eye, Film, Image as ImageIcon, LoaderCircle, RefreshCw, Search, Sparkles, Trash2, TriangleAlert, XCircle,
} from 'lucide-react';
import { api, desktop, getRuntimeBase, isDemoMode, mediaUrl } from '../lib/bridge';
import type { PageKey, TaskRecord } from '../lib/types';
import { formatFullTime, formatBytes, normalizeTaskStatus, TASK_STATUS_LABEL, taskDuration, timeAgo } from '../lib/format';
import { ConfirmDialog, EmptyState, PageHeader, PageLoader } from '../components/ui';
import { ToneBadge, type Tone } from '../components/ToneBadge';
import { useNotify } from '../components/ToastProvider';
import { UploadProbePanel } from '../canvas/CanvasNode';

const STATUS_FILTERS = [
  { value: 'all', label: '全部状态' }, { value: 'succeeded', label: '已完成' }, { value: 'processing', label: '生成中' },
  { value: 'queued', label: '排队中' }, { value: 'failed', label: '失败' },
];
const KIND_FILTERS = [{ value: 'all', label: '全部类型' }, { value: 'image', label: '图片' }, { value: 'video', label: '视频' }];
const STATUS_TONE: Record<string, Tone> = { succeeded: 'success', processing: 'info', queued: 'warning', failed: 'danger', unknown: 'muted' };

export function TasksPage({ onNavigate }: { onNavigate?: (p: PageKey) => void }) {
  const notify = useNotify();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState('all');
  const [detail, setDetail] = useState<TaskRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TaskRecord | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const tasksQ = useQuery({ queryKey: ['tasks'], queryFn: () => api<{ tasks: TaskRecord[] }>('/admin/tasks?limit=200'), refetchInterval: 900 });
  const all = tasksQ.data?.tasks || [];

  const refresh = () => qc.invalidateQueries({ queryKey: ['tasks'] });

  const counts = useMemo(() => {
    const c = { succeeded: 0, processing: 0, queued: 0, failed: 0 };
    for (const t of all) { const s = normalizeTaskStatus(t.status); if (s in c) c[s as keyof typeof c] += 1; }
    return c;
  }, [all]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((t) => {
      const s = normalizeTaskStatus(t.status);
      if (statusFilter !== 'all' && s !== statusFilter) return false;
      if (kindFilter !== 'all' && t.kind !== kindFilter) return false;
      if (q && !`${t.id} ${t.prompt || ''} ${t.account || ''} ${t.error || ''}`.toLowerCase().includes(q)) return false;
      return true;
    }).sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  }, [all, search, statusFilter, kindFilter]);

  const activeCount = counts.processing + counts.queued;

  async function downloadTask(task: TaskRecord) {
    const url = task.result?.url;
    if (!url) return;
    if (isDemoMode() || !desktop?.saveMedia) { notify('当前为演示模式，下载功能未启用', 'warning'); return; }
    try {
      const parsed = new URL(url, getRuntimeBase());
      if (!parsed.pathname.startsWith('/v1/media/')) throw new Error('只能保存本机生成的原始媒体');
      const res = await desktop.saveMedia(parsed.pathname, task.result?.filename || decodeURIComponent(parsed.pathname.split('/').pop() || 'media.bin'));
      if (res?.ok) notify('原始媒体已保存', 'success', res.path || undefined);
      else if (!res?.canceled) notify('保存失败', 'error', res?.error || '未知错误');
    } catch (e) { notify('保存失败', 'error', (e as Error).message); }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await api(`/admin/tasks/${encodeURIComponent(deleteTarget.id)}`, { method: 'DELETE' });
      notify('任务记录已删除', 'success');
      setDeleteTarget(null);
      if (detail?.id === deleteTarget.id) setDetail(null);
      refresh();
    } catch (e) { notify('删除失败', 'error', (e as Error).message); }
    finally { setBusy(false); }
  }

  async function clearAll() {
    setBusy(true);
    try {
      const res = await api<any>('/admin/tasks/clear', { method: 'POST', body: { keep: 0 } });
      notify(`已清空 ${res?.removed ?? 0} 条任务记录`, 'success');
      setClearOpen(false);
      refresh();
    } catch (e) { notify('清空失败', 'error', (e as Error).message); }
    finally { setBusy(false); }
  }

  if (tasksQ.isLoading && !tasksQ.data) return <PageLoader label="正在读取任务记录…" />;

  return (
    <div data-testid="page-tasks">
      <PageHeader
        eyebrow="GENERATION QUEUE"
        title="任务中心"
        subtitle="实时跟踪每一个对话、生图与视频任务。任务记录只保存在本机，完成后的媒体位于媒体库。"
        actions={<>
          <Button appearance="secondary" icon={<RefreshCw size={15} />} onClick={refresh}>刷新</Button>
          <Tooltip content={activeCount > 0 ? '还有任务在运行或排队，暂不能清空记录' : '清空已结束的任务记录（不删除媒体文件）'} relationship="label">
            <Button appearance="secondary" icon={<Trash2 size={15} />} disabled={all.length === 0 || activeCount > 0} onClick={() => setClearOpen(true)}>清空记录</Button>
          </Tooltip>
          <Button appearance="primary" icon={<Sparkles size={15} />} onClick={() => onNavigate?.('canvas')}>新建创作</Button>
        </>}
      />

      <div className="mini-stats">
        <div className="mini-stat"><span className="mini-stat-icon"><Clock size={16} /></span><div><div className="mini-stat-val">{all.length}</div><div className="mini-stat-label">全部任务</div></div></div>
        <div className="mini-stat success"><span className="mini-stat-icon"><CheckCircle2 size={16} /></span><div><div className="mini-stat-val">{counts.succeeded}</div><div className="mini-stat-label">已完成</div></div></div>
        <div className="mini-stat cyan"><span className="mini-stat-icon"><LoaderCircle size={16} /></span><div><div className="mini-stat-val">{counts.processing}</div><div className="mini-stat-label">生成中</div></div></div>
        <div className="mini-stat warning"><span className="mini-stat-icon"><Clock size={16} /></span><div><div className="mini-stat-val">{counts.queued}</div><div className="mini-stat-label">排队中</div></div></div>
        <div className="mini-stat danger"><span className="mini-stat-icon"><XCircle size={16} /></span><div><div className="mini-stat-val">{counts.failed}</div><div className="mini-stat-label">失败</div></div></div>
      </div>

      <div className="toolbar">
        <Input className="search-input" contentBefore={<Search size={15} />} placeholder="搜索任务 ID、提示词、账号或错误…" value={search} onChange={(_e, d) => setSearch(d.value)} aria-label="搜索任务" />
        <Dropdown selectedOptions={[statusFilter]} value={STATUS_FILTERS.find((s) => s.value === statusFilter)?.label} onOptionSelect={(_e, d) => setStatusFilter(d.optionValue || 'all')} style={{ minWidth: 124 }}>
          {STATUS_FILTERS.map((s) => <Option key={s.value} value={s.value}>{s.label}</Option>)}
        </Dropdown>
        <Dropdown selectedOptions={[kindFilter]} value={KIND_FILTERS.find((s) => s.value === kindFilter)?.label} onOptionSelect={(_e, d) => setKindFilter(d.optionValue || 'all')} style={{ minWidth: 116 }}>
          {KIND_FILTERS.map((s) => <Option key={s.value} value={s.value}>{s.label}</Option>)}
        </Dropdown>
        <div className="spacer" />
        <span className="toolbar-count">显示 {filtered.length} / {all.length} 条任务</span>
      </div>

      <div className="panel table-card">
        {tasksQ.isError ? (
          <EmptyState icon={<TriangleAlert size={24} />} title="任务记录加载失败" desc={(tasksQ.error as Error).message} action={<Button appearance="secondary" onClick={() => tasksQ.refetch()}>重试</Button>} />
        ) : all.length === 0 ? (
          <EmptyState icon={<Sparkles size={26} />} title="还没有生成任务" desc="在创作画布提交一张图片或一段视频，这里会实时显示排队、生成进度与结果。" action={<Button appearance="primary" icon={<Sparkles size={15} />} onClick={() => onNavigate?.('canvas')}>去创作画布</Button>} />
        ) : filtered.length === 0 ? (
          <EmptyState icon={<Search size={24} />} title="没有符合条件的任务" desc="试试其他关键词，或把筛选条件调回全部。" action={<Button appearance="secondary" onClick={() => { setSearch(''); setStatusFilter('all'); setKindFilter('all'); }}>清空筛选</Button>} />
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr><th>任务</th><th>提示词</th><th>状态</th><th>耗时</th><th>创建时间</th><th style={{ textAlign: 'right' }}>结果 / 操作</th></tr>
              </thead>
              <tbody>
                {filtered.map((task) => {
                  const s = normalizeTaskStatus(task.status);
                  const active = s === 'processing' || s === 'queued';
                  return (
                    <tr key={task.id} data-testid="task-row">
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div className={`row-icon ${task.kind === 'video' ? 'video' : 'image'}`} style={{ width: 32, height: 32, flexBasis: 32, borderRadius: 9 }}>{task.kind === 'video' ? <Film size={15} /> : <ImageIcon size={15} />}</div>
                          <div className="cell-stack">
                            <span className="cell-title mono" style={{ fontSize: 12 }}>{task.id}</span>
                            <span className="cell-sub">{task.kind === 'video' ? '视频' : '图片'} · {task.account || '未分配'} · 第 {task.attempt || 1} 次</span>
                          </div>
                        </div>
                      </td>
                      <td><div className="prompt-cell" title={task.prompt}>{task.prompt || '（无提示词）'}</div></td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>{s === 'processing' ? <Spinner size="extra-tiny" /> : null}<ToneBadge tone={STATUS_TONE[s] || 'muted'} dot>{TASK_STATUS_LABEL[s] || task.status}</ToneBadge></div>
                        {active ? (
                          <div className="task-live-progress" data-testid="task-row-progress">
                            <div className="task-live-track"><i style={{ width: `${Math.max(3, Math.min(100, Number(task.progress) || 0))}%` }} /></div>
                            <span>{task.stage_label || (s === 'queued' ? '等待可用账号…' : '正在准备任务…')} · {Number(task.progress) || 0}%</span>
                          </div>
                        ) : null}
                      </td>
                      <td><span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{taskDuration(task)}</span></td>
                      <td><div className="cell-stack"><span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{formatFullTime(task.created_at)}</span><span className="cell-sub">{timeAgo(task.created_at)}</span></div></td>
                      <td>
                        <div className="cell-actions">
                          {task.error ? <Tooltip content={task.error} relationship="label"><span style={{ color: 'var(--danger)', fontSize: 11.5, maxWidth: 130, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block' }}>{task.error}</span></Tooltip> : null}
                          {task.result?.url ? <Tooltip content="下载原始生成文件" relationship="label"><Button appearance="subtle" size="small" icon={<Download size={15} />} onClick={() => { void downloadTask(task); }} aria-label="下载原始生成文件" data-testid="task-row-download" /></Tooltip> : null}
                          <Tooltip content="查看任务详情" relationship="label"><Button appearance="subtle" size="small" icon={<Eye size={15} />} onClick={() => setDetail(task)} aria-label="查看任务详情" /></Tooltip>
                          <Tooltip content={active ? '运行中的任务不能删除' : '删除任务记录'} relationship="label"><Button appearance="subtle" size="small" icon={<Trash2 size={15} />} disabled={active} onClick={() => setDeleteTarget(task)} aria-label="删除任务记录" /></Tooltip>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div style={{ marginTop: 12, fontSize: 11.5, color: 'var(--text-tertiary)', display: 'flex', alignItems: 'center', gap: 6 }}>
        <LoaderCircle size={13} /> 任务列表每 0.9 秒同步真实阶段进度；完成、成片落盘后立即可预览和下载原始文件。
      </div>

      <Dialog open={Boolean(detail)} onOpenChange={(_e, d) => { if (!d.open) setDetail(null); }}>
        <DialogSurface style={{ maxWidth: 760, width: 'min(760px, 92vw)' }}>
          <DialogBody>
            <DialogTitle style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{detail?.kind === 'video' ? <Film size={17} /> : <ImageIcon size={17} />}任务详情 <span className="mono" style={{ fontSize: 12, color: 'var(--text-tertiary)', fontWeight: 400 }}>#{detail?.id}</span></DialogTitle>
            {detail ? (
              <DialogContent>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
                  <ToneBadge tone={STATUS_TONE[normalizeTaskStatus(detail.status)] || 'muted'} dot>{TASK_STATUS_LABEL[normalizeTaskStatus(detail.status)] || detail.status}</ToneBadge>
                  <span className="muted" style={{ fontSize: 12 }}>{detail.kind === 'video' ? '视频任务' : '图片任务'} · {detail.account || '未分配'} · 第 {detail.attempt || 1} 次尝试</span>
                </div>
                {normalizeTaskStatus(detail.status) === 'processing' || normalizeTaskStatus(detail.status) === 'queued' ? (
                  <div className="task-detail-progress" data-testid="task-detail-progress">
                    <div className="task-live-track"><i style={{ width: `${Math.max(3, Math.min(100, Number(detail.progress) || 0))}%` }} /></div>
                    <span>{detail.stage_label || '正在同步任务阶段…'} · {Number(detail.progress) || 0}% · 已用时 {Math.round(Number(detail.elapsed_live) || Number(taskDuration(detail)) || 0)} 秒</span>
                  </div>
                ) : null}
                <UploadProbePanel probe={detail.attachment_probe} testid="task-upload-probe" />
                <div style={{ fontSize: 12, color: 'var(--text-tertiary)', marginBottom: 6 }}>提示词</div>
                <div style={{ padding: '11px 13px', borderRadius: 10, background: 'rgba(148,163,210,.05)', border: '1px solid var(--border-subtle)', fontSize: 13, lineHeight: 1.7, color: 'var(--text-primary)', whiteSpace: 'pre-wrap', userSelect: 'text' }}>{detail.prompt || '（无提示词）'}</div>
                <div className="detail-grid">
                  <div className="kv"><div className="kv-label">创建时间</div><div className="kv-value" style={{ fontFamily: 'var(--font-ui)' }}>{formatFullTime(detail.created_at)}</div></div>
                  <div className="kv"><div className="kv-label">总耗时</div><div className="kv-value">{taskDuration(detail)}</div></div>
                  {detail.result?.bytes ? <div className="kv"><div className="kv-label">结果大小</div><div className="kv-value">{formatBytes(detail.result.bytes)}</div></div> : null}
                  {detail.result?.url ? <div className="kv"><div className="kv-label">结果地址</div><div className="kv-value">{detail.result.url}</div></div> : null}
                </div>
                {detail.error ? <div style={{ padding: '10px 12px', borderRadius: 10, background: 'var(--danger-soft)', border: '1px solid rgba(255,125,144,.24)', color: 'var(--danger)', fontSize: 12.5, lineHeight: 1.65, marginBottom: 12, userSelect: 'text' }}><b>失败原因：</b>{detail.error}</div> : null}
                {detail.result?.url ? (
                  <div className="result-media">
                    {detail.kind === 'video' ? <video src={mediaUrl(detail.result.url)} controls playsInline /> : <img src={mediaUrl(detail.result.url)} alt="任务结果预览" />}
                  </div>
                ) : null}
              </DialogContent>
            ) : null}
            <DialogActions>
              {detail?.result?.url ? <Button appearance="primary" icon={<Download size={15} />} onClick={() => detail && void downloadTask(detail)} data-testid="task-detail-download">下载原始文件</Button> : null}
              <Button appearance="secondary" onClick={() => setDetail(null)}>关闭</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>

      <ConfirmDialog open={Boolean(deleteTarget)} title="删除任务记录" danger confirmLabel="删除记录" loading={busy}
        message={<>确定删除任务 <span className="mono">#{deleteTarget?.id}</span> 的记录？已生成的媒体文件会保留在媒体库中。</>}
        onCancel={() => setDeleteTarget(null)} onConfirm={confirmDelete} />
      <ConfirmDialog open={clearOpen} title="清空全部任务记录" danger confirmLabel="清空记录" loading={busy}
        message={<>确定清空当前全部 {all.length} 条已结束的任务记录？已生成的媒体文件不会被删除，但任务历史无法恢复。</>}
        onCancel={() => setClearOpen(false)} onConfirm={clearAll} />
    </div>
  );
}
