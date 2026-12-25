import { useEffect, useState } from 'react';
import { Button, Tooltip } from '@fluentui/react-components';
import {
  Minus, Square, Copy, X, Sun, Moon, RefreshCw, PanelLeftClose, PanelLeftOpen, GitBranch, Activity, FlaskConical,
} from 'lucide-react';
import { BrandMark } from './BrandMark';
import { desktop } from '../lib/bridge';
import type { AppInfo, BackendStatus, PageKey } from '../lib/types';

const PAGE_META: Record<PageKey, { title: string; crumb: string }> = {
  overview: { title: '工作台总览', crumb: 'Overview' },
  accounts: { title: '账号池', crumb: 'Accounts' },
  tasks: { title: '任务中心', crumb: 'Tasks' },
  media: { title: '媒体库', crumb: 'Media' },
  canvas: { title: '创作画布', crumb: 'Canvas' },
  integration: { title: '接入与 API', crumb: 'Integration' },
  settings: { title: '设置与更新', crumb: 'Settings' },
};

export function TitleBar({ page, info, backendState, theme, onToggleTheme, onToggleSidebar, collapsed, onRefresh, refreshBusy }: {
  page: PageKey; info: AppInfo | null; backendState: string; theme: 'dark' | 'light';
  onToggleTheme: () => void; onToggleSidebar: () => void; collapsed: boolean; onRefresh: () => void; refreshBusy?: boolean;
}) {
  const [maximized, setMaximized] = useState(false);
  const meta = PAGE_META[page];
  const wc = desktop?.windowControls;

  useEffect(() => {
    let alive = true;
    wc?.isMaximized().then((v) => { if (alive) setMaximized(Boolean(v)); }).catch(() => {});
    const off = wc?.onMaximizedChange((v) => setMaximized(Boolean(v)));
    return () => { alive = false; off?.(); };
  }, [wc]);

  const isDemo = Boolean(info?.isDemo);
  const online = isDemo || backendState === 'running' || backendState === 'demo';
  const starting = backendState === 'starting' || backendState === 'restarting';
  const pillClass = isDemo ? 'demo' : online ? 'ok' : starting ? 'warn' : 'bad';
  const pillText = isDemo ? '演示数据' : online ? '后端在线' : starting ? '后端启动中' : backendState === 'error' ? '后端异常' : '后端已停止';

  const toggleMaximize = async () => {
    if (!wc) return;
    const v = await wc.toggleMaximize();
    setMaximized(Boolean(v));
  };

  return (
    <header className={`titlebar ${collapsed ? 'sidebar-collapsed' : ''}`} data-testid="titlebar">
      <div className="titlebar-brand">
        <span className="brand-mark"><BrandMark size={18} /></span>
        <div className="brand-text">
          <span className="brand-name">Muse2API</span>
          <span className="brand-sub">Studio</span>
        </div>
      </div>
      <div className="titlebar-sep" />
      <div className="titlebar-page">
        <span className="titlebar-page-title">{meta.title}</span>
        <span className="titlebar-crumb">/ {meta.crumb}</span>
      </div>
      <div className="titlebar-drag" onDoubleClick={toggleMaximize} aria-hidden="true">
        <span className="titlebar-channel" title="更新通道只跟随你的 Fork 仓库"><GitBranch size={12} /><span>Fork 通道 · PLFENG/muse2api</span></span>
      </div>
      <div className="titlebar-actions">
        <span className={`titlebar-pill ${pillClass}`} data-testid="backend-pill">
          {isDemo ? <FlaskConical size={12} /> : <Activity size={12} />}
          {pillText}
        </span>
        <Tooltip content={collapsed ? '展开侧栏' : '收起侧栏'} relationship="label">
          <Button className="titlebar-icon-btn" appearance="subtle" icon={collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />} onClick={onToggleSidebar} aria-label="切换侧栏" />
        </Tooltip>
        <Tooltip content="刷新全部数据" relationship="label">
          <Button className="titlebar-icon-btn" appearance="subtle" icon={<RefreshCw size={15} className={refreshBusy ? 'spin' : ''} />} onClick={onRefresh} aria-label="刷新全部数据" />
        </Tooltip>
        <Tooltip content={theme === 'dark' ? '切换到浅色' : '切换到深色'} relationship="label">
          <Button className="titlebar-icon-btn" appearance="subtle" icon={theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />} onClick={onToggleTheme} aria-label="切换主题" />
        </Tooltip>
      </div>
      <div className="window-controls">
        <button className="win-btn" type="button" aria-label="最小化" title="最小化" onClick={() => wc?.minimize()}><Minus size={15} strokeWidth={1.8} /></button>
        <button className="win-btn" type="button" aria-label={maximized ? '向下还原' : '最大化'} title={maximized ? '向下还原' : '最大化'} onClick={toggleMaximize}>{maximized ? <Copy size={13} strokeWidth={1.8} /> : <Square size={12.5} strokeWidth={1.8} />}</button>
        <button className="win-btn win-close" type="button" aria-label="关闭到托盘" title="关闭到托盘（右键托盘图标可退出）" onClick={() => wc?.close()}><X size={16} strokeWidth={1.8} /></button>
      </div>
    </header>
  );
}
