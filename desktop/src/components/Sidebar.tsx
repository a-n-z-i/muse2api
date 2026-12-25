import { Button, Tooltip } from '@fluentui/react-components';
import { LayoutDashboard, Users, ListChecks, Images, Workflow, Code2, Settings, GitBranch } from 'lucide-react';
import type { ReactElement } from 'react';
import type { PageKey } from '../lib/types';

interface NavItem { key: PageKey; label: string; icon: ReactElement; count?: number; hot?: boolean; }
interface NavGroup { label: string; items: NavItem[]; }

export function Sidebar({ page, onNavigate, collapsed, accountCount, tasksTotal, activeTasks, mediaCount }: {
  page: PageKey; onNavigate: (p: PageKey) => void; collapsed: boolean;
  accountCount: number; tasksTotal: number; activeTasks: number; mediaCount: number;
}) {
  const groups: NavGroup[] = [
    {
      label: '工作台',
      items: [
        { key: 'overview', label: '工作台总览', icon: <LayoutDashboard size={17} strokeWidth={1.9} /> },
        { key: 'accounts', label: '账号池', icon: <Users size={17} strokeWidth={1.9} />, count: accountCount },
        { key: 'tasks', label: '任务中心', icon: <ListChecks size={17} strokeWidth={1.9} />, count: activeTasks > 0 ? activeTasks : tasksTotal, hot: activeTasks > 0 },
        { key: 'media', label: '媒体库', icon: <Images size={17} strokeWidth={1.9} />, count: mediaCount },
      ],
    },
    {
      label: '创作与接入',
      items: [
        { key: 'canvas', label: '创作画布', icon: <Workflow size={17} strokeWidth={1.9} /> },
        { key: 'integration', label: '接入与 API', icon: <Code2 size={17} strokeWidth={1.9} /> },
      ],
    },
  ];

  return (
    <aside className="sidebar" data-testid="sidebar">
      <div className="nav-scroll">
        {groups.map((group) => (
          <div className="nav-group" key={group.label}>
            <div className="nav-group-label">{group.label}</div>
            {group.items.map((item) => {
              const active = page === item.key;
              return (
                <Tooltip key={item.key} content={collapsed ? item.label : ''} relationship="label" positioning="after" withArrow>
                  <Button
                    appearance="subtle"
                    className={`nav-item ${active ? 'active' : ''}`}
                    data-testid={`nav-${item.key}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => onNavigate(item.key)}
                    icon={item.icon}
                  >
                    <span className="nav-label">{item.label}</span>
                    {item.count !== undefined && item.count > 0 ? <span className={`nav-count ${item.hot ? 'hot' : ''}`}>{item.count}</span> : null}
                  </Button>
                </Tooltip>
              );
            })}
          </div>
        ))}
      </div>
      <div className="sidebar-footer">
        <div className="nav-group" style={{ marginBottom: 10 }}>
          <div className="nav-group-label">系统</div>
          <Tooltip content={collapsed ? '设置与更新' : ''} relationship="label" positioning="after" withArrow>
            <Button
              appearance="subtle"
              className={`nav-item ${page === 'settings' ? 'active' : ''}`}
              data-testid="nav-settings"
              aria-current={page === 'settings' ? 'page' : undefined}
              onClick={() => onNavigate('settings')}
              icon={<Settings size={17} strokeWidth={1.9} />}
            >
              <span className="nav-label">设置与更新</span>
            </Button>
          </Tooltip>
        </div>
        <div className="fork-card" title="更新只跟随你的 Fork 仓库 PLFENG/muse2api">
          <div className="fork-card-head"><GitBranch size={15} strokeWidth={2} /><span>我的 Fork 通道</span></div>
          <div className="fork-card-repo">PLFENG/muse2api</div>
          <div className="fork-card-note">仅从此仓库检查更新<br />不向原上游推送或合并</div>
        </div>
      </div>
    </aside>
  );
}
