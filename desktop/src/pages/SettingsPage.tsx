import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Dropdown, Field, Input, Option, Spinner, Tooltip } from '@fluentui/react-components';
import {
  CheckCircle2, Clock, FolderOpen, GitBranch, Globe, HardDrive, Info, Palette, RefreshCw, Save, ShieldCheck, TriangleAlert,
} from 'lucide-react';
import { api, desktop } from '../lib/bridge';
import type { AdminStatus, AppInfo, BackendStatus, KeepaliveStatus, UpdateStatus, UserProxyInfo } from '../lib/types';
import { formatFullTime, timeAgo } from '../lib/format';
import { ConfirmDialog, PageHeader, Panel } from '../components/ui';
import { ToneBadge } from '../components/ToneBadge';
import { useNotify } from '../components/ToastProvider';

const FORK_URL = 'https://github.com/PLFENG/muse2api';

export function SettingsPage({ info, backend, theme, onThemeChange, onChanged }: {
  info: AppInfo | null; backend: BackendStatus | null; theme: 'dark' | 'light'; onThemeChange: (t: 'dark' | 'light') => void; onChanged: () => void;
}) {
  const notify = useNotify();
  const qc = useQueryClient();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [upgrading, setUpgrading] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [queueInput, setQueueInput] = useState('');
  const [savingQueue, setSavingQueue] = useState(false);
  const [proxyServer, setProxyServer] = useState('');
  const [proxyUser, setProxyUser] = useState('');
  const [proxyPass, setProxyPass] = useState('');
  const [savingProxy, setSavingProxy] = useState(false);

  const statusQ = useQuery({ queryKey: ['status'], queryFn: () => api<AdminStatus>('/admin/status'), refetchInterval: 8000 });
  const updateQ = useQuery({ queryKey: ['update'], queryFn: () => api<UpdateStatus>('/admin/update/check?force=true'), refetchInterval: false, retry: false, staleTime: 0 });
  const queueQ = useQuery({ queryKey: ['generation-queue'], queryFn: () => api<{ queue_timeout: number }>('/admin/generation-queue') });
  const keepaliveQ = useQuery({ queryKey: ['keepalive'], queryFn: () => api<KeepaliveStatus>('/admin/keepalive/status'), refetchInterval: 15000 });
  const proxyQ = useQuery({ queryKey: ['user-proxy'], queryFn: () => api<UserProxyInfo>('/admin/proxy'), refetchInterval: false });

  useEffect(() => { if (queueQ.data && queueInput === '') setQueueInput(String(queueQ.data.queue_timeout ?? 3600)); }, [queueQ.data]);
  useEffect(() => { if (queueQ.data) setQueueInput(String(queueQ.data.queue_timeout ?? 3600)); }, [queueQ.data?.queue_timeout]);
  useEffect(() => {
    const p = proxyQ.data;
    if (!p) return;
    setProxyServer(p.server || '');
    setProxyUser(p.username || '');
    setProxyPass('');
  }, [proxyQ.data?.server, proxyQ.data?.username, proxyQ.data?.has_password]);

  const u = updateQ.data;
  const isDemo = Boolean(info?.isDemo);
  const state = backend?.state || info?.backendState || 'starting';
  const checking = updateQ.isFetching;
  const dirty = Boolean(u?.local_dirty);
  const canUpgrade = Boolean(u && u.has_update && !dirty && !u.check_error && !u.managed_deployment && !isDemo);
  const updateTone = !u ? 'muted' : u.check_error ? 'danger' : dirty ? 'warning' : u.has_update ? 'brand' : u.up_to_date === true ? 'success' : 'warning';
  const updateText = !u ? '尚未检查' : u.check_error ? '检查失败' : dirty ? '本地有未提交修改' : u.has_update ? '有可用更新' : u.up_to_date === true ? '已是最新' : '状态待确认';
  const localVersion = u?.local_version || '—';

  async function checkUpdate() {
    const res = await updateQ.refetch();
    if (res.data?.check_error) notify('更新检查未完成', 'warning', res.data.check_error);
    else if (res.data) notify(res.data.has_update ? 'Fork 仓库有新的提交' : '当前已是最新版本', res.data.has_update ? 'info' : 'success', `更新源：${res.data.repo_url}`);
  }

  async function doUpgrade() {
    if (!canUpgrade) return;
    setUpgrading(true);
    try {
      const res = await api<any>('/admin/update/upgrade', { method: 'POST', body: { restart: true }, timeoutMs: 180000 });
      setUpgradeOpen(false);
      notify(res?.message || '已从 Fork 更新', 'success', '后端会自动重启，桌面端会在就绪后刷新数据');
      window.setTimeout(() => { onChanged(); }, 2600);
    } catch (e) {
      const msg = (e as Error).message;
      if (/HTTP 0|无法连接|Failed|fetch/i.test(msg) || (e as any).status === 0) {
        setUpgradeOpen(false);
        notify('更新请求已发出，后端可能正在重启', 'info', '请稍候查看顶部后端状态，就绪后数据会自动刷新');
        window.setTimeout(() => onChanged(), 3000);
      } else notify('自动更新未执行', 'error', msg);
    } finally { setUpgrading(false); }
  }

  async function restartBackend() {
    if (!desktop?.restartBackend || isDemo) return;
    setRestarting(true);
    try {
      const res = await desktop.restartBackend();
      notify(res?.state === 'running' ? '本地后端已重启' : '本地后端正在重启', res?.state === 'running' ? 'success' : 'info', res?.error || undefined);
      onChanged();
    } catch (e) { notify('重启后端失败', 'error', (e as Error).message); }
    finally { setRestarting(false); }
  }

  async function saveQueue() {
    const n = Number(queueInput);
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) { notify('排队时限需要是不小于 0 的整数（秒）', 'warning'); return; }
    setSavingQueue(true);
    try {
      const res = await api<any>('/admin/generation-queue', { method: 'PUT', body: { queue_timeout: n } });
      setQueueInput(String(res?.queue_timeout ?? n));
      notify('排队时限已保存', 'success');
      qc.invalidateQueries({ queryKey: ['generation-queue'] }); qc.invalidateQueries({ queryKey: ['status'] });
    } catch (e) { notify('保存失败', 'error', (e as Error).message); }
    finally { setSavingQueue(false); }
  }

  async function saveUserProxy(clear = false) {
    const server = clear ? '' : proxyServer.trim();
    if (!clear && !server) { notify('请填写代理地址，例如 127.0.0.1:7897；如需关闭全局代理请点击「关闭代理（直连）」', 'warning'); return; }
    setSavingProxy(true);
    try {
      const body: Record<string, unknown> = clear ? { server: '' } : { server, username: proxyUser.trim() };
      if (!clear && proxyPass) body.password = proxyPass;
      const res = await api<UserProxyInfo & { message?: string }>('/admin/proxy', { method: 'PUT', body });
      setProxyServer(res.server || '');
      setProxyUser(res.username || '');
      setProxyPass('');
      notify(res.enabled ? '全局代理已保存并生效' : '已关闭全局代理，恢复直连', 'success', res.message || undefined);
      qc.invalidateQueries({ queryKey: ['user-proxy'] });
      qc.invalidateQueries({ queryKey: ['update'] });
      qc.invalidateQueries({ queryKey: ['status'] });
    } catch (e) {
      notify('全局代理保存失败', 'error', (e as Error).message);
    } finally { setSavingProxy(false); }
  }

  return (
    <div data-testid="page-settings">
      <PageHeader eyebrow="PREFERENCES & UPDATE" title="设置与更新" subtitle="全局网络代理、桌面外观、本地后端、任务排队配置，以及只跟随你的 Fork 仓库的更新通道。" />

      <div className="settings-grid">
        <div className="stack">
          <Panel
            title="全局网络代理（用户代理）"
            icon={<Globe size={16} />}
            subtitle="Muse 请求、生成浏览器、内嵌登录与更新检查默认统一从你的代理出口"
            actions={<ToneBadge tone={proxyQ.data?.enabled ? 'success' : 'muted'} dot>{proxyQ.data?.enabled ? '全局代理已启用' : '未启用 · 直连'}</ToneBadge>}
          >
            {proxyQ.data?.enabled ? (
              <div className="proxy-current">
                <Globe size={14} />
                <span>当前全局出口：<b className="mono">{proxyQ.data.server}</b>{proxyQ.data.username ? <> · 用户 <span className="mono">{proxyQ.data.username}</span></> : null}{proxyQ.data.has_password ? ' · 已保存认证密码' : ''}</span>
              </div>
            ) : null}
            <div className="proxy-fields">
              <div className="proxy-field-main">
                <Field label="代理地址" hint="示例：127.0.0.1:7897；未写协议默认 HTTP，也支持 socks5://；留空保存即直连">
                  <Input value={proxyServer} onChange={(_e, d) => setProxyServer(d.value)} placeholder="127.0.0.1:7897" disabled={savingProxy || proxyQ.isLoading} data-testid="proxy-server" />
                </Field>
              </div>
              <div className="proxy-field-small">
                <Field label="用户名（可选）">
                  <Input value={proxyUser} onChange={(_e, d) => setProxyUser(d.value)} placeholder="无认证可留空" disabled={savingProxy || proxyQ.isLoading} data-testid="proxy-username" />
                </Field>
              </div>
              <div className="proxy-field-small">
                <Field label="密码（可选）" hint={proxyQ.data?.has_password ? '已保存；留空保持不变' : '无认证可留空'}>
                  <Input type="password" value={proxyPass} onChange={(_e, d) => setProxyPass(d.value)} placeholder={proxyQ.data?.has_password ? '••••••••' : ''} disabled={savingProxy || proxyQ.isLoading} data-testid="proxy-password" autoComplete="new-password" />
                </Field>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 9, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
              <Button appearance="primary" icon={savingProxy ? <Spinner size="tiny" /> : <Save size={15} />} onClick={() => saveUserProxy(false)} disabled={savingProxy || proxyQ.isLoading} data-testid="save-proxy">{savingProxy ? '保存中…' : '保存并生效'}</Button>
              <Button appearance="secondary" onClick={() => saveUserProxy(true)} disabled={savingProxy || proxyQ.isLoading || !proxyQ.data?.enabled} data-testid="clear-proxy">关闭代理（直连）</Button>
              {proxyQ.isFetching ? <Spinner size="tiny" /> : null}
              {proxyQ.isError ? <span style={{ fontSize: 11.5, color: 'var(--danger)' }}>读取代理设置失败：{(proxyQ.error as Error)?.message}</span> : null}
            </div>
            <div className="proxy-rules">
              <div><CheckCircle2 size={13} /><span><b>生效范围：</b>Muse 会话续签 / 保活 / 额度查询、Chromium 生成与对话页面、远程参考素材下载、内嵌无痕登录浏览器、Fork 更新检查（<span className="mono">git ls-remote/fetch</span> 与版本文件）。</span></div>
              <div><CheckCircle2 size={13} /><span><b>优先级：</b>账号池里为单个账号单独配置的代理优先于全局代理；其余账号与全局请求都走这里配置的代理。本机 <span className="mono">127.0.0.1</span> 桌面端 ↔ 后端 ↔ CDP 回环通信不走代理。</span></div>
              <div><Info size={13} /><span>保存后立即写入本机 <span className="mono">.env</span>（<span className="mono">MUSE2API_USER_PROXY</span>）并更新运行时；新请求/新页面上下文立即生效，正在运行的任务会在下一次建立连接时切换。代理不可用时不会静默回退直连。</span></div>
            </div>
          </Panel>

          <Panel title="Fork 更新通道" icon={<GitBranch size={16} />} subtitle="只检查并只从你的 Fork 拉取更新，不向原上游推送或合并" actions={<Button appearance="secondary" size="small" icon={checking ? <Spinner size="tiny" /> : <RefreshCw size={14} />} onClick={checkUpdate} disabled={checking} data-testid="check-update">{checking ? '检查中…' : '检查更新'}</Button>}>
            <div className="update-source">
              <div className="update-source-icon"><GitBranch size={18} /></div>
              <div className="update-source-main"><div className="update-source-name">{u?.repo_url || FORK_URL}</div><div className="update-source-sub">分支 <span className="mono">{u?.repo_ref || 'main'}</span> · 唯一更新源 · {u?.repo_url && u.repo_url !== FORK_URL ? '来源异常' : '已锁定为 PLFENG/muse2api'}</div></div>
              <ToneBadge tone={updateTone as any} dot>{updateText}</ToneBadge>
            </div>
            <div className="kv-grid">
              <div className="kv"><div className="kv-label">本地版本 / 提交</div><div className="kv-value">v{localVersion} · {u?.local_sha || '—'}</div></div>
              <div className="kv"><div className="kv-label">Fork 远端版本 / 提交</div><div className="kv-value">{u?.remote_version ? `v${u.remote_version}` : '未读取到'} · {u?.remote_sha || '—'}</div></div>
              <div className="kv"><div className="kv-label">检查时间</div><div className="kv-value" style={{ fontFamily: 'var(--font-ui)' }}>{u?.checked_at ? `${formatFullTime(u.checked_at)}（${timeAgo(u.checked_at)}）` : '—'}</div></div>
              <div className="kv"><div className="kv-label">本地工作区</div><div className="kv-value" style={{ fontFamily: 'var(--font-ui)', color: dirty ? 'var(--warning)' : undefined }}>{dirty ? '有未提交修改（已锁定自动更新）' : '干净'}</div></div>
            </div>
            {u?.check_error ? <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '9px 11px', borderRadius: 9, background: 'var(--warning-soft)', color: 'var(--warning)', fontSize: 12, lineHeight: 1.6, marginBottom: 12 }}><TriangleAlert size={15} style={{ flex: '0 0 auto', marginTop: 2 }} /><span>检查提示：{u.check_error}。这不影响本地服务使用；可稍后重试。</span></div> : null}
            {dirty ? <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '9px 11px', borderRadius: 9, background: 'var(--warning-soft)', color: 'var(--warning)', fontSize: 12, lineHeight: 1.6, marginBottom: 12 }}><Info size={15} style={{ flex: '0 0 auto', marginTop: 2 }} /><span>检测到本地有未提交的修改（包括你正在调整的界面/后端代码）。为防止覆盖你的工作，自动更新已锁定；提交并推送到自己的 Fork 后再回来拉取即可。</span></div> : null}
            {u?.has_update && !dirty && !u.check_error ? (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>远端更新亮点</div>
                <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--text-tertiary)', fontSize: 12, lineHeight: 1.75 }}>{(u.highlights || []).slice(0, 3).map((h, i) => <li key={i}>{h}</li>)}</ul>
              </div>
            ) : null}
            <div style={{ display: 'flex', gap: 9, alignItems: 'center', flexWrap: 'wrap' }}>
              <Tooltip content={dirty ? '先提交并推送本地修改，自动更新不会覆盖你的工作' : !u?.has_update ? '当前没有可安装的更新' : '从 PLFENG/muse2api 快进更新并重启后端'} relationship="label">
                <Button appearance="primary" icon={<GitBranch size={15} />} disabled={!canUpgrade || upgrading} onClick={() => setUpgradeOpen(true)} data-testid="upgrade-button">从 Fork 更新并重启</Button>
              </Tooltip>
              <Button appearance="subtle" icon={<ShieldCheck size={15} />} onClick={() => { if (desktop?.openExternal) desktop.openExternal(FORK_URL); }}>打开我的 Fork 仓库</Button>
            </div>
            <div className="dialog-hint" style={{ marginTop: 10 }}>更新流程：只读检查 → 确认本地无改动 → <span className="mono">git fetch</span> → 校验目标提交 → <span className="mono">git merge --ff-only</span>。任何一步失败都不会改动代码；不再提供运行时 push 或强制覆盖式 tarball 回退。</div>
          </Panel>

          <Panel title="排队与生成时限" icon={<Clock size={16} />} subtitle="控制请求在队列中等待的最长时间">
            <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <Field label="排队时限（秒）" hint="0 表示不限制；默认 3600 秒">
                <Input type="number" min={0} value={queueInput} onChange={(_e, d) => setQueueInput(d.value)} style={{ width: 170 }} disabled={savingQueue} />
              </Field>
              <Button appearance="secondary" icon={savingQueue ? <Spinner size="tiny" /> : <Save size={15} />} onClick={saveQueue} disabled={savingQueue || queueQ.isLoading || queueInput === String(queueQ.data?.queue_timeout ?? '')}>{savingQueue ? '保存中…' : '保存设置'}</Button>
            </div>
            <div style={{ marginTop: 12, fontSize: 11.5, color: 'var(--text-tertiary)', lineHeight: 1.7 }}>实际生成执行时限：视频 <b style={{ color: 'var(--text-secondary)' }}>{statusQ.data?.config?.video_timeout ?? 600} 秒</b> · 图片 <b style={{ color: 'var(--text-secondary)' }}>{statusQ.data?.config?.image_timeout ?? 240} 秒</b> · 对话 <b style={{ color: 'var(--text-secondary)' }}>{statusQ.data?.config?.chat_timeout ?? 300} 秒</b>。<br />排队计时与生成计时分开统计，排队超时不会覆盖真实生成结果。</div>
          </Panel>

          <Panel title="安全与隐私" icon={<ShieldCheck size={16} />} subtitle="本次改造后的实际行为（可在源码中复核）">
            <div className="security-list">
              <div className="security-item"><CheckCircle2 size={15} /><span><b>更新源已锁定</b>：只跟随你自己的 <span className="mono">PLFENG/muse2api</span>，代码中不再保留原上游仓库地址。</span></div>
              <div className="security-item"><CheckCircle2 size={15} /><span><b>已审计移除的风险面</b>：运行时 <span className="mono">/admin/repo/push</span>、GitHub 令牌持久化、把原作者写入本地 Git 身份、强制 checkout / tarball 覆盖式更新。更新只用公开 Fork，不内置任何 GitHub 密钥。</span></div>
              <div className="security-item"><CheckCircle2 size={15} /><span><b>已移除第三方 IP 回显</b>：代理检测只访问 <span className="mono">muse.ai</span> 自己的会话接口，不再请求 <span className="mono">api.ipify.org</span> 或任何遥测端点。</span></div>
              <div className="security-item"><CheckCircle2 size={15} /><span><b>桌面端最小权限</b>：<span className="mono">contextIsolation</span> + <span className="mono">sandbox</span>，无 Node 注入；渲染层只能通过白名单 IPC 访问本机后端，CSP 禁止远程脚本。</span></div>
              <div className="security-item"><CheckCircle2 size={15} /><span><b>密钥只在本机</b>：API Key 保存在被 Git 忽略的 <span className="mono">.env</span>，不入库、不进入更新请求、桌面端不下载远程字体或脚本。</span></div>
            </div>
          </Panel>
        </div>

        <div className="stack">
          <Panel title="外观与桌面集成" icon={<Palette size={16} />} subtitle="统一的标题栏、底部任务栏与托盘视觉">
            <Field label="界面主题">
              <Dropdown selectedOptions={[theme]} value={theme === 'dark' ? '深色 · Midnight Graphite' : '浅色 · Daybreak'} onOptionSelect={(_e, d) => onThemeChange((d.optionValue as 'dark' | 'light') || 'dark')} style={{ width: 260 }}>
                <Option value="dark">深色 · Midnight Graphite</Option><Option value="light">浅色 · Daybreak</Option>
              </Dropdown>
            </Field>
            <div className="kv-grid" style={{ marginTop: 14 }}>
              <div className="kv"><div className="kv-label">自定义标题栏</div><div className="kv-value" style={{ fontFamily: 'var(--font-ui)' }}>无边框 · 可拖拽 · 窗口控制</div></div>
              <div className="kv"><div className="kv-label">Windows 任务栏</div><div className="kv-value" style={{ fontFamily: 'var(--font-ui)' }}>快捷按钮 · 进度 · 运行徽标</div></div>
              <div className="kv"><div className="kv-label">托盘图标</div><div className="kv-value" style={{ fontFamily: 'var(--font-ui)' }}>单击切换 · 右键菜单 · 气泡提示</div></div>
              <div className="kv"><div className="kv-label">关闭按钮行为</div><div className="kv-value" style={{ fontFamily: 'var(--font-ui)' }}>{info?.closeToTray === false ? '直接退出应用' : '最小化到托盘'}</div></div>
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', lineHeight: 1.7 }}>界面组件来自 Microsoft Fluent UI v9，图标来自 Lucide；应用图标、托盘图标与品牌标识由同一套 SVG path 生成，保持跨位置一致。</div>
          </Panel>

          <Panel title="本地后端与运行环境" icon={<HardDrive size={16} />} subtitle="桌面端会自动启动并托管便携 Python 后端" actions={<Button appearance="secondary" size="small" icon={restarting ? <Spinner size="tiny" /> : <RefreshCw size={14} />} onClick={restartBackend} disabled={restarting || isDemo || !desktop}>{restarting ? '重启中…' : '重启后端'}</Button>}>
            <div className="kv-grid">
              <div className="kv"><div className="kv-label">后端状态</div><div className="kv-value" style={{ fontFamily: 'var(--font-ui)' }}>{isDemo ? '演示模式' : state === 'running' ? '在线 · 运行中' : state}</div></div>
              <div className="kv"><div className="kv-label">进程归属</div><div className="kv-value" style={{ fontFamily: 'var(--font-ui)' }}>{isDemo ? '不启动后端' : backend?.owned ? '由桌面端启动并托管' : '复用已存在的外部实例'}</div></div>
              <div className="kv"><div className="kv-label">本地地址</div><div className="kv-value">{backend?.base || info?.backendBase || 'http://127.0.0.1:18610'}</div></div>
              <div className="kv"><div className="kv-label">CDP 端口 / 并发</div><div className="kv-value">19210 · 后端默认配置</div></div>
              <div className="kv" style={{ gridColumn: '1 / -1' }}><div className="kv-label">项目目录</div><div className="kv-value" title={info?.projectRoot}>{info?.projectRoot || '—'}</div></div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Button appearance="secondary" icon={<FolderOpen size={15} />} onClick={() => desktop?.openLogs()} disabled={isDemo || !desktop}>打开后端日志位置</Button>
            </div>
            <div style={{ marginTop: 12, fontSize: 11.5, color: 'var(--text-tertiary)', lineHeight: 1.7 }}>保活守护：{keepaliveQ.data?.running ? '正在执行' : '空闲'} · 上次运行 {keepaliveQ.data?.last_run ? `${timeAgo(keepaliveQ.data.last_run)}，刷新 ${keepaliveQ.data.last_result?.refreshed_count ?? 0} 个账号` : '暂无记录'}。</div>
          </Panel>

          <Panel title="关于 Muse2API Studio" icon={<Info size={16} />} subtitle="本地优先的 AI 创作工作台">
            <div className="kv-grid">
              <div className="kv"><div className="kv-label">桌面端版本</div><div className="kv-value">v{info?.appVersion || '1.0.0'}</div></div>
              <div className="kv"><div className="kv-label">后端版本</div><div className="kv-value">v{localVersion}</div></div>
              <div className="kv"><div className="kv-label">Electron / Chromium</div><div className="kv-value">{info?.electron || '—'} / {String(info?.chrome || '').split('.')[0] || '—'}</div></div>
              <div className="kv"><div className="kv-label">界面组件</div><div className="kv-value" style={{ fontFamily: 'var(--font-ui)' }}>Fluent UI v9 · Lucide Icons</div></div>
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', lineHeight: 1.7 }}>Muse2API Studio 是本地桌面外壳，核心生成能力来自你 Fork 的 muse2api 后端。应用不内置分析 SDK、不发心跳、不做远程配置；只有你主动点击「检查更新」或「从 Fork 更新」时才会访问你的 Fork 仓库。</div>
          </Panel>
        </div>
      </div>

      <ConfirmDialog open={upgradeOpen} title="从我的 Fork 更新并重启" confirmLabel="更新并重启后端" loading={upgrading}
        message={<><div>将从 <b style={{ color: 'var(--text-primary)' }}>{u?.repo_url || FORK_URL}</b> 的 <span className="mono">{u?.repo_ref || 'main'}</span> 分支安装最新提交 <span className="mono">{u?.remote_sha || '—'}</span>。</div><div style={{ marginTop: 8 }}>只会执行快进合并，不会覆盖未提交修改；更新完成后本地后端会自动重启，桌面端随后刷新数据。</div></>}
        onCancel={() => setUpgradeOpen(false)} onConfirm={doUpgrade} />
    </div>
  );
}
