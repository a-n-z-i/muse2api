import { useQuery } from '@tanstack/react-query';
import { Button, ProgressBar, Spinner } from '@fluentui/react-components';
import {
  Activity, ArrowUpRight, Clock, Film, HeartPulse, Image as ImageIcon, Images, Play, Sparkles, Users,
} from 'lucide-react';
import { api, mediaUrl } from '../lib/bridge';
import type { Account, AdminStatus, AppInfo, MediaItem, PageKey, TaskRecord } from '../lib/types';
import { formatTime, normalizeTaskStatus, TASK_STATUS_LABEL, timeAgo } from '../lib/format';
import { EmptyState, Panel, PageHeader, PageLoader, StatCard } from '../components/ui';
import { ToneBadge, type Tone } from '../components/ToneBadge';

const taskTone: Record<string, Tone> = { succeeded: 'success', processing: 'info', queued: 'warning', failed: 'danger', unknown: 'muted' };
const avatarTone = ['', 'v1', 'v2', 'v3', 'v4'];
const initials = (label: string) => label.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || 'M';

export function OverviewPage({ info, onNavigate }: { info: AppInfo | null; onNavigate: (p: PageKey) => void }) {
  const statusQ = useQuery({ queryKey: ['status'], queryFn: () => api<AdminStatus>('/admin/status'), refetchInterval: 6000 });
  const tasksQ = useQuery({ queryKey: ['tasks'], queryFn: () => api<{ tasks: TaskRecord[] }>('/admin/tasks?limit=200'), refetchInterval: 4000 });
  const mediaQ = useQuery({ queryKey: ['media'], queryFn: () => api<{ media: MediaItem[]; count: number }>('/admin/media'), refetchInterval: 10000 });

  if (statusQ.isLoading && !statusQ.data) return <PageLoader label="正在汇总本地工作台…" />;

  const status = statusQ.data;
  const tasks = tasksQ.data?.tasks || status?.tasks || [];
  const media = (mediaQ.data?.media || []).filter((m) => !m.name.startsWith('.'));
  const accounts = status?.accounts || [];
  const stats = status?.stats || { total: 0, enabled: 0, disabled: 0, healthy: 0, error: 0, expiring: 0, expired: 0 };
  const processing = tasks.filter((t) => ['processing', 'running'].includes(t.status)).length;
  const queued = tasks.filter((t) => ['queued', 'pending'].includes(t.status)).length;
  const videos = media.filter((m) => m.kind === 'video').length;
  const images = media.filter((m) => m.kind === 'image').length;
  const latestTasks = [...tasks].sort((a, b) => (b.created_at || 0) - (a.created_at || 0)).slice(0, 5);
  const usageAccounts = accounts.filter((a) => a.enabled && a.quota?.found).slice(0, 4);
  const accountById = new Map(accounts.map((a) => [a.id, a]));

  return (
    <div data-testid="page-overview">
      <PageHeader
        eyebrow="LOCAL-FIRST WORKSPACE"
        title="工作台总览"
        subtitle="你的账号、生成任务与媒体资产，全部收拢在这一个本机工作台里。"
        actions={
          <>
            <Button appearance="secondary" icon={<ArrowUpRight size={15} />} onClick={() => onNavigate('integration')}>接入与 API</Button>
            <Button appearance="primary" icon={<Sparkles size={15} />} onClick={() => onNavigate('canvas')}>开始创作</Button>
          </>
        }
      />

      <div className="welcome-banner">
        <div className="welcome-main">
          <div className="welcome-icon"><Sparkles size={19} /></div>
          <div>
            <div className="welcome-title">{accounts.length > 0 ? '本地工作台已就绪，专注创作就好' : '欢迎使用 Muse2API Studio'}</div>
            <div className="welcome-desc">{accounts.length > 0 ? `当前有 ${stats.healthy} 个可用账号；${processing + queued > 0 ? `${processing + queued} 个任务正在处理中。` : '任务队列空闲，随时可以开始新的创作。'}` : '先导入一个已登录 Muse 的账号 Cookie，然后就可以在创作画布测试对话、图片和视频。'}</div>
          </div>
        </div>
        <div className="welcome-actions">
          {accounts.length === 0 ? <Button appearance="primary" icon={<Users size={15} />} onClick={() => onNavigate('accounts')}>导入账号</Button> : <Button appearance="secondary" onClick={() => onNavigate('accounts')}>管理账号池</Button>}
        </div>
      </div>

      <div className="stat-grid">
        <StatCard label="可用账号" value={stats.healthy} unit={`/ ${stats.enabled} 已启用`} tone="success" icon={<Users size={18} />}
          sub={<><span>共 {stats.total} 个账号</span>{stats.error > 0 ? <><span className="dot" /> <span className="neg">{stats.error} 个异常</span></> : null}</>} />
        <StatCard label="活跃任务" value={processing + queued} unit="进行中" tone="cyan" icon={<Activity size={18} />}
          sub={<><span className="pos">{processing} 个生成中</span><span className="dot" /><span>{queued} 个排队</span></>} />
        <StatCard label="媒体资产" value={media.length} unit="个文件" tone="purple" icon={<Images size={18} />}
          sub={<><span>视频 {videos}</span><span className="dot" /><span>图片 {images}</span></>} />
        <StatCard label="本地服务" value={<>{status?.browser_running ? '就绪' : '空闲'}</>} tone="accent" icon={<HeartPulse size={18} />}
          sub={<><span>浏览器引擎 {status?.browser_running ? '运行中' : '按需启动'}</span><span className="dot" /><span>127.0.0.1:{status?.config?.port || 18610}</span></>} />
      </div>

      <div className="overview-grid">
        <Panel
          title="任务动态" icon={<Clock size={16} />} subtitle="最近提交的生成任务与实时状态"
          actions={<Button appearance="subtle" size="small" onClick={() => onNavigate('tasks')}>查看全部 <ArrowUpRight size={13} /></Button>}
          bodyStyle={{ paddingTop: 8 }}
        >
          {latestTasks.length === 0 ? (
            <EmptyState icon={<Sparkles size={24} />} title="还没有任务" desc="去创作画布提交第一个对话或生成任务，你会在这里看到进度与结果。" action={<Button appearance="primary" size="small" icon={<Sparkles size={14} />} onClick={() => onNavigate('canvas')}>去创作画布</Button>} />
          ) : (
            <div className="row-list">
              {latestTasks.map((task) => {
                const s = normalizeTaskStatus(task.status);
                const account = task.account ? accountById.get(task.account) : undefined;
                return (
                  <div className="row-item" key={task.id} data-testid="overview-task-row">
                    <div className={`row-icon ${task.kind === 'video' ? 'video' : 'image'}`}>{task.kind === 'video' ? <Film size={17} /> : <ImageIcon size={17} />}</div>
                    <div className="row-main">
                      <div className="row-title" title={task.prompt}>{task.prompt || '（无提示词的生成任务）'}</div>
                      <div className="row-meta">
                        <span className="mono">#{task.id}</span><span className="dot" />
                        <span>{task.kind === 'video' ? '视频' : '图片'}</span><span className="dot" />
                        <span>{account?.label || (task.account ? task.account : '未分配账号')}</span><span className="dot" />
                        <span>{timeAgo(task.created_at)}</span>
                      </div>
                    </div>
                    <div className="row-side">
                      {s === 'processing' ? <Spinner size="extra-tiny" /> : null}
                      <ToneBadge tone={taskTone[s] || 'muted'} dot>{TASK_STATUS_LABEL[s] || task.status}</ToneBadge>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel
          title="账号池健康度" icon={<Users size={16} />} subtitle="周用量来自最近一次额度查询"
          actions={<Button appearance="subtle" size="small" onClick={() => onNavigate('accounts')}>管理账号 <ArrowUpRight size={13} /></Button>}
        >
          {accounts.length === 0 ? (
            <EmptyState icon={<Users size={24} />} title="还没有账号" desc="从浏览器复制 Cookie 或通过扩展导入，账号池会自动显示在这里。" action={<Button appearance="primary" size="small" icon={<Users size={14} />} onClick={() => onNavigate('accounts')}>导入账号</Button>} />
          ) : usageAccounts.length === 0 ? (
            <div className="muted" style={{ fontSize: 12.5, padding: '10px 0' }}>暂无可显示额度数据的账号。到账号池点击「查询额度」获取最新用量。</div>
          ) : (
            <div className="usage-list">
              {usageAccounts.map((acc, i) => {
                const pct = Number(acc.quota?.weekly_used_pct ?? 0);
                const color = pct >= 85 ? 'error' : pct >= 65 ? 'warning' : 'success';
                return (
                  <div className="usage-row" key={acc.id}>
                    <div className="usage-head">
                      <div className="usage-name"><span className={`avatar sm ${avatarTone[i % avatarTone.length]}`}>{initials(acc.label)}</span><span className="ellipsis">{acc.label}</span></div>
                      <span className="usage-pct">{acc.quota?.plan || 'Pro'} · {pct}%</span>
                    </div>
                    <ProgressBar value={Math.min(1, Math.max(0, pct / 100))} color={color} shape="rounded" aria-label={`${acc.label} 周用量`} />
                    <div className="usage-foot">
                      <span>{acc.proxy?.server ? '代理出口' : '默认网络'} · {acc.quota?.checked_at ? `${timeAgo(acc.quota.checked_at)}查询` : '已缓存'}</span>
                      <span>24h 视频 {acc.video_24h_count ?? 0} 条</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {accounts.length > 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 16, paddingTop: 13, borderTop: '1px solid var(--border-subtle)', fontSize: 11.5, color: 'var(--text-tertiary)' }}>
              <span><span className="dock-dot ok" style={{ display: 'inline-block', marginRight: 5 }} />可用 {stats.healthy}</span>
              <span><span className="dock-dot bad" style={{ display: 'inline-block', marginRight: 5 }} />异常 {stats.error}</span>
              <span><span className="dock-dot warn" style={{ display: 'inline-block', marginRight: 5 }} />已禁用 {stats.disabled}</span>
              <span style={{ marginLeft: 'auto' }}>最近刷新 {formatTime(Math.floor(Date.now() / 1000))}</span>
            </div>
          ) : null}
        </Panel>
      </div>

      <Panel
        title="最新媒体" icon={<Images size={16} />} subtitle="最近生成的图片与视频，点击进入媒体库查看"
        actions={<Button appearance="subtle" size="small" onClick={() => onNavigate('media')}>打开媒体库 <ArrowUpRight size={13} /></Button>}
      >
        {media.length === 0 ? (
          <EmptyState icon={<Images size={24} />} title="还没有媒体资产" desc="生成的图片和视频会自动保存在本地媒体库，不会离开你的电脑。" />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 13 }}>
            {media.slice(0, 4).map((item) => (
              <div className="media-card" key={item.name} role="button" tabIndex={0} onClick={() => onNavigate('media')} onKeyDown={(e) => { if (e.key === 'Enter') onNavigate('media'); }}>
                <div className="media-thumb">
                  <span className={`media-kind ${item.kind === 'video' ? 'video' : ''}`}>{item.kind === 'video' ? <Film size={11} /> : <ImageIcon size={11} />}{item.kind === 'video' ? '视频' : '图片'}</span>
                  <img src={mediaUrl(item.thumbnail_url || item.url)} alt={item.demoLabel || item.name} loading="lazy" />
                  {item.kind === 'video' ? <span className="media-play"><Play size={17} fill="currentColor" /></span> : null}
                </div>
                <div className="media-meta">
                  <div className="media-name">{item.demoLabel || item.name}</div>
                  <div className="media-sub"><span>{timeAgo(item.mtime)}</span><span className="mono">{(item.bytes / 1024 / 1024).toFixed(item.bytes > 1024 * 1024 ? 1 : 2)} MB</span></div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
