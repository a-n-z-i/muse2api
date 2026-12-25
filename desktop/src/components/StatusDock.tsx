import { Clock, Film, Image as ImageIcon, LoaderCircle, ShieldCheck, GitBranch, HardDrive, FlaskConical } from 'lucide-react';
import type { AppInfo, BackendStatus, TaskRecord } from '../lib/types';

export function StatusDock({ info, backend, tasks, onNavigate }: {
  info: AppInfo | null; backend: BackendStatus | null; tasks: TaskRecord[]; onNavigate: (p: any) => void;
}) {
  const isDemo = Boolean(info?.isDemo);
  const state = backend?.state || info?.backendState || 'starting';
  const online = state === 'running' || state === 'demo';
  const base = (backend?.base || info?.backendBase || 'http://127.0.0.1:18610').replace(/^https?:\/\//, '');
  const running = tasks.filter((t) => ['processing', 'running'].includes(t.status));
  const queued = tasks.filter((t) => ['queued', 'pending'].includes(t.status));
  const shown = running.slice(0, 2);

  return (
    <footer className="status-dock" data-testid="status-dock">
      <div className="dock-group">
        <span className={`dock-dot ${isDemo ? 'warn' : online ? 'ok' : state === 'error' ? 'bad' : 'idle'}`} />
        {isDemo ? <FlaskConical size={12} /> : <HardDrive size={12} />}
        <span>{isDemo ? '演示数据 · 不连接后端' : <>本地后端 <span className="mono">{base}</span></>}</span>
      </div>
      <div className="dock-divider" />
      <div className="dock-group" style={{ minWidth: 0 }}>
        {running.length === 0 && queued.length === 0 ? (
          <><span className="dock-dot idle" /><span>任务栏空闲</span></>
        ) : (
          <>
            {shown.map((t) => (
              <button key={t.id} type="button" className="dock-chip coding" title={t.prompt || t.id} onClick={() => onNavigate('tasks')}>
                {t.kind === 'video' ? <Film size={11} /> : <ImageIcon size={11} />}
                <LoaderCircle size={11} className="spin" />
                <span className="t">{t.prompt || t.id}</span>
              </button>
            ))}
            {running.length > shown.length ? <span className="dock-chip coding">+{running.length - shown.length} 生成中</span> : null}
            {queued.length > 0 ? <button type="button" className="dock-chip" title="查看排队任务" onClick={() => onNavigate('tasks')}><Clock size={11} /><span>{queued.length} 个排队</span></button> : null}
          </>
        )}
      </div>
      <div className="dock-spacer" />
      <div className="dock-right">
        <span className="dock-item" title="更新只跟随你的 Fork 仓库"><GitBranch size={12} /><span className="mono">PLFENG/muse2api</span></span>
        <div className="dock-divider" />
        <span className="dock-item" title="已移除第三方 IP 回显与遥测；数据保存在本机"><ShieldCheck size={12} /><span>无第三方遥测</span></span>
        <div className="dock-divider" />
        <span className="dock-item mono" title={info?.repo?.url}>Studio v{info?.appVersion || '1.0.0'}</span>
      </div>
    </footer>
  );
}
