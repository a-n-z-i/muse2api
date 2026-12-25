import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, FluentProvider, Spinner } from '@fluentui/react-components';
import { FolderOpen, RefreshCw, ShieldAlert, TriangleAlert } from 'lucide-react';
import { api, desktop, setRuntimeBase } from './lib/bridge';
import type { AdminStatus, AppInfo, BackendStatus, LoginImportState, MediaItem, PageKey, TaskRecord } from './lib/types';
import { studioDarkTheme, studioLightTheme } from './theme';
import { ToastProvider, useNotify } from './components/ToastProvider';
import { BrandMark } from './components/BrandMark';
import { TitleBar } from './components/TitleBar';
import { Sidebar } from './components/Sidebar';
import { StatusDock } from './components/StatusDock';
import { LoginBrowserScreen } from './components/LoginBrowserScreen';
import { OverviewPage } from './pages/OverviewPage';
import { AccountsPage } from './pages/AccountsPage';
import { TasksPage } from './pages/TasksPage';
import { MediaPage } from './pages/MediaPage';
import { CanvasPage } from './pages/CanvasPage';
import { IntegrationPage } from './pages/IntegrationPage';
import { SettingsPage } from './pages/SettingsPage';
import './styles/global.css';

const PAGES: PageKey[] = ['overview', 'accounts', 'tasks', 'media', 'canvas', 'integration', 'settings'];
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 1500 },
    mutations: { retry: 0 },
  },
});

function fallbackDemoInfo(): AppInfo {
  return {
    name: 'Muse2API Studio', appVersion: '1.0.0', electron: 'browser-preview', chrome: 'preview', node: 'preview',
    isDemo: true, isPackaged: false, platform: 'win32', backendBase: 'http://127.0.0.1:18610', backendOwned: false,
    backendState: 'demo', backendError: '', backendLogPath: '', closeToTray: true, keyAvailable: false, projectRoot: '',
    repo: { slug: 'PLFENG/muse2api', url: 'https://github.com/PLFENG/muse2api', branch: 'main' },
    updateSource: 'PLFENG/muse2api', telemetry: { ipify: false, analytics: false, autoUpdate: false },
  };
}

export function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try { return localStorage.getItem('muse2api_studio_theme') === 'light' ? 'light' : 'dark'; } catch (_) { return 'dark'; }
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('muse2api_studio_theme', theme); } catch (_) {}
  }, [theme]);

  return (
    <QueryClientProvider client={queryClient}>
      <FluentProvider theme={theme === 'dark' ? studioDarkTheme : studioLightTheme} style={{ height: '100%', background: 'transparent' }}>
        <ToastProvider>
          <Studio theme={theme} onThemeChange={setTheme} />
        </ToastProvider>
      </FluentProvider>
    </QueryClientProvider>
  );
}

function Studio({ theme, onThemeChange }: { theme: 'dark' | 'light'; onThemeChange: (t: 'dark' | 'light') => void }) {
  const qc = useQueryClient();
  const notify = useNotify();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [backend, setBackend] = useState<BackendStatus | null>(null);
  const [page, setPage] = useState<PageKey>(() => {
    try {
      const saved = localStorage.getItem('muse2api_studio_page');
      if (saved === 'playground') return 'canvas';
      return saved && PAGES.includes(saved as PageKey) ? (saved as PageKey) : 'overview';
    } catch (_) { return 'overview'; }
  });
  const [collapsed, setCollapsed] = useState<boolean>(() => { try { return localStorage.getItem('muse2api_studio_sidebar') === 'collapsed'; } catch (_) { return false; } });
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [login, setLogin] = useState<LoginImportState>({ status: 'idle' });
  const loginVisible = ['opening', 'waiting', 'importing', 'failed', 'imported'].includes(login.status);
  const loginActiveRef = useRef(false);
  loginActiveRef.current = loginVisible;
  const prevBackendState = useRef<string>('');

  useEffect(() => {
    if (desktop?.getInfo) {
      desktop.getInfo().then((i) => {
        setInfo(i);
        setRuntimeBase(i.backendBase);
        setBackend({ state: i.backendState, base: i.backendBase, owned: i.backendOwned, error: i.backendError, port: Number((i.backendBase.match(/:(\d+)/) || [])[1] || 18610), isDemo: i.isDemo });
        if (i.login && ['opening', 'waiting', 'importing', 'failed', 'imported'].includes(i.login.status)) setLogin(i.login);
      }).catch((e) => {
        setInfo(fallbackDemoInfo());
        notify('读取桌面桥接信息失败', 'error', (e as Error).message);
      });
    } else {
      setInfo(fallbackDemoInfo());
      setBackend({ state: 'demo', base: 'http://127.0.0.1:18610', owned: false, error: '', port: 18610, isDemo: true });
    }
  }, []);

  useEffect(() => {
    if (!desktop) return undefined;
    const offStatus = desktop.onBackendStatus((s) => {
      setBackend(s);
      setInfo((prev) => prev ? { ...prev, backendState: s.state, backendBase: s.base, backendOwned: s.owned, backendError: s.error } : prev);
      const prev = prevBackendState.current;
      prevBackendState.current = s.state;
      if (s.state === 'running' && prev !== 'running') {
        // 后端首次就绪、重启或从 Fork 更新后重启：刷新全部页面数据。
        window.setTimeout(() => qc.invalidateQueries(), 150);
      }
    });
    const offNav = desktop.onNavigate((route) => { if (PAGES.includes(route as PageKey)) navigate(route as PageKey); });
    const offRefresh = desktop.onRefresh(() => { refreshAll(); });
    const offLogin = desktop.onLoginImportState((s) => {
      setLogin(s);
      if (s.status === 'imported') {
        notify(`已自动导入账号「${s.account?.label || 'Muse 账号'}」`, 'success', `共捕获 ${s.cookieCount ?? s.account?.cookie_count ?? 0} 条 Cookie · 核心 hatch_sess 已就绪，已写入本机账号池`);
        qc.invalidateQueries({ queryKey: ['accounts'] });
        qc.invalidateQueries({ queryKey: ['status'] });
      } else if (s.status === 'failed') {
        notify('自动导入需要处理', 'error', s.error || s.message || '请重试或取消登录');
      }
    });
    return () => { offStatus?.(); offNav?.(); offRefresh?.(); offLogin?.(); };
  }, []);

  useEffect(() => {
    if (login.status !== 'imported') return undefined;
    const timer = window.setTimeout(() => setLogin((prev) => (prev.status === 'imported' ? { status: 'idle' } : prev)), 2600);
    return () => window.clearTimeout(timer);
  }, [login.status]);

  useEffect(() => {
    try { localStorage.setItem('muse2api_studio_page', page); } catch (_) {}
  }, [page]);
  useEffect(() => {
    try { localStorage.setItem('muse2api_studio_sidebar', collapsed ? 'collapsed' : 'expanded'); } catch (_) {}
  }, [collapsed]);

  const isDemo = Boolean(info?.isDemo);
  const backendState = backend?.state || info?.backendState || 'starting';
  const ready = isDemo || backendState === 'running';

  const statusQ = useQuery({ queryKey: ['status'], queryFn: () => api<AdminStatus>('/admin/status'), enabled: ready, refetchInterval: 6000 });
  const tasksQ = useQuery({ queryKey: ['tasks'], queryFn: () => api<{ tasks: TaskRecord[] }>('/admin/tasks?limit=200'), enabled: ready, refetchInterval: 4000 });
  const mediaQ = useQuery({ queryKey: ['media'], queryFn: () => api<{ media: MediaItem[]; count: number }>('/admin/media'), enabled: ready, refetchInterval: 10000 });

  const tasks = tasksQ.data?.tasks || [];
  const processing = tasks.filter((t) => ['processing', 'running'].includes(t.status)).length;
  const queued = tasks.filter((t) => ['queued', 'pending'].includes(t.status)).length;
  const media = (mediaQ.data?.media || []).filter((m) => !m.name.startsWith('.'));
  const accountsTotal = statusQ.data?.stats?.total ?? 0;

  // Native Windows taskbar: progress bar + overlay badge driven by real queue state.
  useEffect(() => {
    if (!desktop) return;
    if (!ready) { desktop.updateTaskbar({ active: 0, queued: 0 }); return; }
    const progress = processing > 0 ? Math.min(0.94, 0.12 + Math.min(1, processing) * 0.18 + (tasks.length > 0 ? (tasks.filter((t) => ['succeeded', 'failed'].includes(t.status)).length / tasks.length) * 0.55 : 0)) : 0;
    desktop.updateTaskbar({ active: processing, queued, progress });
  }, [processing, queued, tasks.length, ready]);

  const navigate = useCallback((p: PageKey) => {
    if (loginActiveRef.current) return;
    if (!PAGES.includes(p)) return;
    setPage(p);
    try { localStorage.setItem('muse2api_studio_page', p); } catch (_) {}
    const scroller = document.querySelector('.content-scroll');
    if (scroller) scroller.scrollTop = 0;
  }, []);

  const refreshAll = useCallback(() => {
    setRefreshBusy(true);
    qc.invalidateQueries();
    window.setTimeout(() => setRefreshBusy(false), 650);
  }, [qc]);

  const title = PAGES.includes(page) ? page : 'overview';

  return (
    <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''}`} data-testid="app-shell">
      <TitleBar page={title} info={info} backendState={backendState} theme={theme} onToggleTheme={() => onThemeChange(theme === 'dark' ? 'light' : 'dark')} onToggleSidebar={() => setCollapsed((v) => !v)} collapsed={collapsed} onRefresh={refreshAll} refreshBusy={refreshBusy} />

      {!ready ? (
        <div className="app-body">
          <div className="content-scroll">
            <BootState info={info} backend={backend} backendState={backendState} onRetry={async () => { try { const s = await desktop?.restartBackend(); if (s) setBackend(s); } catch (e) { notify('重启后端失败', 'error', (e as Error).message); } }} />
          </div>
        </div>
      ) : (
        <div className="app-body">
          <Sidebar page={title} onNavigate={navigate} collapsed={collapsed} accountCount={accountsTotal} tasksTotal={tasks.length} activeTasks={processing + queued} mediaCount={media.length} />
          <main className={`content-scroll${title === 'canvas' && !loginVisible ? ' content-canvas' : ''}`} data-testid="content-scroll">
            {loginVisible ? (
              <div className="page-container login-page">
                <LoginBrowserScreen
                  state={login}
                  onCancel={() => { desktop?.cancelLoginImport().catch(() => {}); }}
                  onRetry={() => { desktop?.retryLoginImport().catch(() => {}); }}
                />
              </div>
            ) : statusQ.isError && !statusQ.data ? (
              <div className="page-container"><div className="panel"><div className="empty-state"><div className="empty-state-icon" style={{ color: 'var(--danger)', background: 'var(--danger-soft)', borderColor: 'rgba(255,125,144,.24)' }}><TriangleAlert size={26} /></div><div className="empty-state-title">本地后端暂时没有响应</div><div className="empty-state-desc">{(statusQ.error as Error)?.message || '请稍后重试'}<br />数据会在后端恢复后自动重新加载。</div><div className="empty-state-actions"><Button appearance="primary" icon={<RefreshCw size={15} />} onClick={() => statusQ.refetch()}>重试连接</Button></div></div></div></div>
            ) : title === 'canvas' ? (
              <CanvasPage />
            ) : (
              <div className="page-container" key={title}>
                {title === 'overview' ? <OverviewPage info={info} onNavigate={navigate} /> : null}
                {title === 'accounts' ? <AccountsPage /> : null}
                {title === 'tasks' ? <TasksPage onNavigate={navigate} /> : null}
                {title === 'media' ? <MediaPage onNavigate={navigate} /> : null}
                {title === 'integration' ? <IntegrationPage info={info} /> : null}
                {title === 'settings' ? <SettingsPage info={info} backend={backend} theme={theme} onThemeChange={onThemeChange} onChanged={() => { qc.invalidateQueries(); refreshAll(); }} /> : null}
              </div>
            )}
          </main>
        </div>
      )}

      <StatusDock info={info} backend={backend} tasks={tasks} onNavigate={navigate} />
    </div>
  );
}

function BootState({ info, backend, backendState, onRetry }: { info: AppInfo | null; backend: BackendStatus | null; backendState: string; onRetry: () => void }) {
  const failed = backendState === 'error' || backendState === 'stopped';
  const error = backend?.error || info?.backendError || '';
  return (
    <div className="boot-screen">
      <div className="boot-mark"><BrandMark size={38} /></div>
      <div className="boot-title">{failed ? '本地后端没有启动成功' : '正在启动本地工作台'}</div>
      {failed ? (
        <>
          <div className="boot-desc" style={{ color: 'var(--text-secondary)', userSelect: 'text' }}>{error || '桌面端正在自动重试启动本地 Python 后端；如果持续失败，可以查看后端日志定位原因。'}</div>
          <div className="boot-error">
            <div style={{ display: 'flex', gap: 9, alignItems: 'flex-start', padding: '11px 13px', borderRadius: 11, background: 'var(--danger-soft)', border: '1px solid rgba(255,125,144,.22)', color: 'var(--danger)', fontSize: 12.5, lineHeight: 1.65 }}><TriangleAlert size={16} style={{ flex: '0 0 auto', marginTop: 2 }} /><span>请确认项目目录包含便携 Python 环境 <span className="mono">venv\Scripts\python.exe</span>，且 18610 端口未被其他程序占用。</span></div>
          </div>
        </>
      ) : (
        <>
          <div className="boot-desc">正在加载本地 Python 后端与便携 Chromium 环境。首次启动通常只需要几秒钟。</div>
          <Spinner size="small" label="正在等待 /healthz 就绪…" />
        </>
      )}
      <div style={{ display: 'flex', gap: 9, marginTop: 8 }}>
        <Button appearance="primary" icon={<RefreshCw size={15} />} onClick={onRetry}>重新启动后端</Button>
        <Button appearance="secondary" icon={<FolderOpen size={15} />} onClick={() => desktop?.openLogs()}>查看后端日志位置</Button>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 20, fontSize: 11.5, color: 'var(--text-tertiary)' }}><ShieldAlert size={13} /> 桌面端只管理本机服务，不会上传任何遥测数据。</div>
    </div>
  );
}

export default App;
