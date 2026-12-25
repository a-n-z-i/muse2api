import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Dropdown, Field, Input, Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Option, ProgressBar, Spinner, Switch, Textarea, Tooltip,
} from '@fluentui/react-components';
import {
  Eye, Gauge, KeyRound, LogIn, MoreHorizontal, Play, Power, Search, ShieldCheck, Trash2, TriangleAlert, UserPlus, Users, Zap,
} from 'lucide-react';
import { api, desktop, isDemoMode } from '../lib/bridge';
import type { Account, AccountStats } from '../lib/types';
import { expiryLabel, formatCooldown, formatFullTime, formatTime, leaseLabel, timeAgo } from '../lib/format';
import { ConfirmDialog, EmptyState, PageHeader, PageLoader } from '../components/ui';
import { ToneBadge, type Tone } from '../components/ToneBadge';
import { useNotify } from '../components/ToastProvider';

const FILTERS = [
  { value: 'all', label: '全部状态' }, { value: 'healthy', label: '可用' }, { value: 'error', label: '异常' },
  { value: 'unchecked', label: '未检测' }, { value: 'disabled', label: '已禁用' },
];
const SORTS = [
  { value: 'default', label: '默认顺序' }, { value: 'recent', label: '最近使用' }, { value: 'expiry', label: '即将过期' }, { value: 'quota', label: '周用量从高到低' },
];
const avatarTone = ['', 'v1', 'v2', 'v3', 'v4'];
const initials = (label: string) => label.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || 'M';
const expiryTone: Record<string, Tone> = { ok: 'success', warn: 'warning', bad: 'danger', muted: 'muted' };

export function AccountsPage() {
  const notify = useNotify();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('default');
  const [importOpen, setImportOpen] = useState(false);
  const [loginStarting, setLoginStarting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [keepaliveBusy, setKeepaliveBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Account | null>(null);

  const accountsQ = useQuery({ queryKey: ['accounts'], queryFn: () => api<{ accounts: Account[]; stats: AccountStats }>('/admin/accounts'), refetchInterval: 8000 });
  const accounts = accountsQ.data?.accounts || [];
  const stats = accountsQ.data?.stats;

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['accounts'] });
    qc.invalidateQueries({ queryKey: ['status'] });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = accounts.filter((a) => {
      if (filter === 'healthy' && !(a.enabled && a.ok === true)) return false;
      if (filter === 'error' && a.ok !== false) return false;
      if (filter === 'disabled' && a.enabled) return false;
      if (filter === 'unchecked' && !(a.enabled && (a.ok === null || a.ok === undefined))) return false;
      if (!q) return true;
      return `${a.label} ${a.id} ${a.note || ''} ${a.proxy?.server || ''}`.toLowerCase().includes(q);
    });
    list = [...list].sort((a, b) => {
      if (sort === 'recent') return (b.last_used || 0) - (a.last_used || 0);
      if (sort === 'expiry') return ((a.sess_expires_at || a.expires_at) || Infinity) - ((b.sess_expires_at || b.expires_at) || Infinity);
      if (sort === 'quota') return (b.quota?.weekly_used_pct ?? -1) - (a.quota?.weekly_used_pct ?? -1);
      return 0;
    });
    return list;
  }, [accounts, search, filter, sort]);

  async function runAction(acc: Account, action: string) {
    const key = `${acc.id}:${action}`;
    if (busy) return;
    setBusy(key);
    try {
      if (action === 'toggle') {
        await api(`/admin/accounts/${acc.id}`, { method: 'PATCH', body: { enabled: !acc.enabled } });
        notify(acc.enabled ? '账号已禁用' : '账号已启用', 'success');
      } else if (action === 'test') {
        const res = await api<any>(`/admin/accounts/${acc.id}/test`, { method: 'POST', timeoutMs: 180000 });
        notify(res?.ok ? '账号测试通过' : '账号测试未通过', res?.ok ? 'success' : 'warning', res?.message || undefined);
      } else if (action === 'keepalive') {
        const res = await api<any>(`/admin/accounts/${acc.id}/keepalive`, { method: 'POST', timeoutMs: 120000 });
        notify(res?.ok ? '会话保活成功，到期时间已刷新' : '会话保活未成功', res?.ok ? 'success' : 'warning', res?.error || res?.message || undefined);
      } else if (action === 'quota') {
        const res = await api<any>(`/admin/accounts/${acc.id}/quota`, { method: 'POST', timeoutMs: 120000 });
        if (res?.found) notify(`额度已刷新：${res.plan || '当前计划'}，周用量 ${res.weekly_used_pct ?? '?'}%`, 'success');
        else notify('没有读到额度数据，可能页面结构已变化或会话已失效', 'warning');
      } else if (action === 'clear-cooldown') {
        await api(`/admin/accounts/${acc.id}/clear-cooldown`, { method: 'POST' });
        notify('已解除该账号的视频冷却', 'success');
      }
      refresh();
    } catch (e) {
      notify('操作失败', 'error', (e as Error).message);
      refresh();
    } finally {
      setBusy(null);
    }
  }

  async function keepaliveAll() {
    if (keepaliveBusy) return;
    setKeepaliveBusy(true);
    try {
      const res = await api<any>('/admin/accounts/keepalive?force=true', { method: 'POST', timeoutMs: 300000 });
      if (res?.status === 'busy') notify('保活任务正在后台执行，请稍后刷新查看', 'warning');
      else notify(`已保活 ${res?.refreshed_count ?? 0} 个账号，跳过 ${res?.skipped_count ?? 0} 个`, 'success');
      refresh();
    } catch (e) {
      notify('一键保活失败', 'error', (e as Error).message);
    } finally {
      setKeepaliveBusy(false);
    }
  }

  async function startLoginImport() {
    if (isDemoMode()) {
      notify('演示模式不连接真实账号；可用「手动粘贴」体验导入流程', 'info');
      setImportOpen(true);
      return;
    }
    if (!desktop?.startLoginImport) {
      notify('当前环境不支持内嵌无痕浏览器，请使用「手动粘贴」', 'warning');
      setImportOpen(true);
      return;
    }
    if (loginStarting) return;
    setLoginStarting(true);
    try {
      const res = await desktop.startLoginImport({});
      if (!res?.ok) notify('无法打开无痕登录浏览器', 'error', res?.error || undefined);
    } catch (e) {
      notify('无法打开无痕登录浏览器', 'error', (e as Error).message);
    } finally {
      setLoginStarting(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    const acc = deleteTarget;
    setBusy(`${acc.id}:delete`);
    try {
      await api(`/admin/accounts/${acc.id}`, { method: 'DELETE' });
      notify(`已删除账号「${acc.label}」`, 'success');
      setDeleteTarget(null);
      refresh();
    } catch (e) {
      notify('删除失败', 'error', (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (accountsQ.isLoading && !accountsQ.data) return <PageLoader label="正在读取账号池…" />;

  return (
    <div data-testid="page-accounts">
      <PageHeader
        eyebrow="ACCOUNT POOL"
        title="账号池"
        subtitle="集中管理 Muse 会话、有效期、周用量与代理出口。所有 Cookie 仅保存在本机 data 目录。"
        actions={<>
          <Button appearance="secondary" icon={keepaliveBusy ? <Spinner size="tiny" /> : <Zap size={15} />} onClick={keepaliveAll} disabled={keepaliveBusy || accounts.length === 0}>{keepaliveBusy ? '保活中…' : '全部保活'}</Button>
          <Button appearance="secondary" icon={<KeyRound size={15} />} onClick={() => setImportOpen(true)} data-testid="open-manual-import">手动粘贴</Button>
          <Button appearance="primary" icon={loginStarting ? <Spinner size="tiny" /> : <LogIn size={15} />} onClick={startLoginImport} disabled={loginStarting} data-testid="open-import">{loginStarting ? '正在打开无痕浏览器…' : '登录并导入'}</Button>
        </>}
      />

      <div className="mini-stats" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
        <div className="mini-stat"><span className="mini-stat-icon"><Users size={16} /></span><div><div className="mini-stat-val">{stats?.total ?? accounts.length}</div><div className="mini-stat-label">全部账号</div></div></div>
        <div className="mini-stat success"><span className="mini-stat-icon"><ShieldCheck size={16} /></span><div><div className="mini-stat-val">{stats?.healthy ?? 0}</div><div className="mini-stat-label">可用账号</div></div></div>
        <div className="mini-stat danger"><span className="mini-stat-icon"><TriangleAlert size={16} /></span><div><div className="mini-stat-val">{(stats?.error ?? 0) + (stats?.expired ?? 0)}</div><div className="mini-stat-label">异常 / 已过期</div></div></div>
        <div className="mini-stat"><span className="mini-stat-icon"><Power size={16} /></span><div><div className="mini-stat-val">{stats?.disabled ?? 0}</div><div className="mini-stat-label">已禁用</div></div></div>
      </div>

      <div className="toolbar">
        <Input className="search-input" contentBefore={<Search size={15} />} placeholder="搜索标签、ID、备注或代理…" value={search} onChange={(_e, d) => setSearch(d.value)} aria-label="搜索账号" />
        <Dropdown selectedOptions={[filter]} value={FILTERS.find((f) => f.value === filter)?.label} onOptionSelect={(_e, d) => setFilter(d.optionValue || 'all')} style={{ minWidth: 126 }} aria-label="按状态筛选">
          {FILTERS.map((f) => <Option key={f.value} value={f.value}>{f.label}</Option>)}
        </Dropdown>
        <Dropdown selectedOptions={[sort]} value={SORTS.find((s) => s.value === sort)?.label} onOptionSelect={(_e, d) => setSort(d.optionValue || 'default')} style={{ minWidth: 162 }} aria-label="排序">
          {SORTS.map((s) => <Option key={s.value} value={s.value}>{s.label}</Option>)}
        </Dropdown>
        <div className="spacer" />
        <span className="toolbar-count">显示 {filtered.length} / {accounts.length} 个账号</span>
        <Tooltip content="刷新账号池" relationship="label"><Button appearance="subtle" icon={<KeyRound size={15} />} onClick={refresh} aria-label="刷新账号池" /></Tooltip>
      </div>

      <div className="panel table-card">
        {accountsQ.isError ? (
          <EmptyState icon={<TriangleAlert size={24} />} title="账号池加载失败" desc={(accountsQ.error as Error).message} action={<Button appearance="secondary" onClick={() => accountsQ.refetch()}>重试</Button>} />
        ) : accounts.length === 0 ? (
          <EmptyState icon={<Users size={26} />} title="账号池还是空的" desc="点击「登录并导入」会在应用内打开无痕浏览器；登录 Muse 后会自动捕获 Cookie 和真实有效期并写入账号池。也可以手动粘贴 Cookie 或使用浏览器扩展。" action={<><Button appearance="primary" icon={<LogIn size={15} />} onClick={startLoginImport} disabled={loginStarting}>登录并导入第一个账号</Button><Button appearance="secondary" icon={<KeyRound size={15} />} onClick={() => setImportOpen(true)}>手动粘贴 Cookie</Button></>} />
        ) : filtered.length === 0 ? (
          <EmptyState icon={<Search size={24} />} title="没有符合条件的账号" desc="换一个关键词，或者把状态筛选调回「全部状态」。" action={<Button appearance="secondary" onClick={() => { setSearch(''); setFilter('all'); }}>清空筛选</Button>} />
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>账号</th><th>状态</th><th>会话有效期</th><th>周用量</th><th>最近使用</th><th style={{ textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((acc, i) => {
                  const exp = expiryLabel(acc);
                  const lease = leaseLabel(acc);
                  const statusTone: Tone = !acc.enabled ? 'muted' : acc.ok === true ? 'success' : acc.ok === false ? 'danger' : 'warning';
                  const statusText = !acc.enabled ? '已禁用' : acc.ok === true ? '可用' : acc.ok === false ? '异常' : '未检测';
                  const q = acc.quota;
                  const pct = q?.weekly_used_pct;
                  const remainingPct = q?.weekly_remaining_pct ?? (pct != null ? Math.max(0, Math.round((100 - Number(pct)) * 100) / 100) : null);
                  const hasExtra = q?.extra_left != null || q?.extra_used_pct != null;
                  return (
                    <tr key={acc.id} data-testid="account-row">
                      <td>
                        <div className="cell-account">
                          <span className={`avatar ${avatarTone[i % avatarTone.length]}`}>{initials(acc.label)}</span>
                          <div className="cell-stack" style={{ minWidth: 0 }}>
                            <span className="cell-title" title={acc.label}>{acc.label}</span>
                            <span className="cell-sub mono" title={`${acc.id} · ${acc.note || ''}`}>{acc.id}{acc.note ? ` · ${acc.note}` : ''}</span>
                            <span className="cell-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>{acc.proxy?.server ? `代理 ${acc.proxy.server}` : '默认网络'}{acc.proxy_status?.checked_at ? ` · ${acc.proxy_status?.proxy_reachable ? '已连通' : '未通过'}` : ''}</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 5 }}>
                          <ToneBadge tone={statusTone} dot>{statusText}</ToneBadge>
                          {acc.enabled && (acc.video_cooldown_left || 0) > 0 ? <ToneBadge tone="warning">冷却 {formatCooldown(acc.video_cooldown_left)}</ToneBadge> : null}
                          {acc.essential_ok === false ? <ToneBadge tone="danger">缺核心 Cookie</ToneBadge> : null}
                        </div>
                      </td>
                      <td>
                        <div className="cell-stack">
                          <span
                            data-testid="account-session-expiry"
                            title={acc.sess_expires_at
                              ? `登录会话 hatch_sess 到期：${formatTime(acc.sess_expires_at)}${acc.one_tap_ready ? '\nOne-Tap 免密续签令牌已就绪：剩余不足 15 天时自动续成新的 30 天' : '\n未检测到可用 One-Tap 免密续签令牌'}`
                              : '未记录 hatch_sess 到期时间'}
                          ><ToneBadge tone={expiryTone[exp.tone]}>{exp.text}</ToneBadge></span>
                          <span className="cell-sub" data-testid="account-session-detail">
                            {acc.sess_expires_at
                              ? `登录会话至 ${formatTime(acc.sess_expires_at)}${acc.one_tap_ready ? ' · 免密✓自动续' : ' · 无免密续签'}`
                              : (acc.one_tap_ready ? '免密续签已就绪' : '未记录登录会话期限')}
                          </span>
                          <span
                            className="cell-sub"
                            data-testid="account-lease-expiry"
                            title="hatch_vml 是约 48 小时的工作区租约，由 /api/session 在使用或保活时自动续租；它不是登录会话的失效时间。"
                          >工作区租约 {lease.text}{acc.expires_estimated ? '（估算）' : ''}{acc.vml_expires_at || acc.expires_at ? ' · 自动续租' : ''}</span>
                        </div>
                      </td>
                      <td>
                        {q?.found ? (
                          <div className="quota-cell" data-testid="quota-cell">
                            <div className="quota-cell-head">
                              <span className="quota-plan" data-testid="quota-plan" title={`上游设置面板返回的计划：${q.plan || '未标注'}`}>{q.plan || '实时额度'}</span>
                              <span className="mono" data-testid="quota-weekly-used" title="上游设置面板：本周额度已使用百分比">{pct != null ? `已用 ${pct}%` : '—'}</span>
                            </div>
                            <ProgressBar value={Math.min(1, Math.max(0, Number(pct || 0) / 100))} color={pct != null && pct >= 85 ? 'error' : pct != null && pct >= 65 ? 'warning' : 'success'} shape="rounded" aria-label="周额度已用百分比" />
                            <div className="quota-cell-foot">
                              <span data-testid="quota-weekly-remaining">{remainingPct != null ? `周剩余 ${remainingPct}%` : '周额度'}{q.weekly_reset ? ` · ${q.weekly_reset}重置` : ''}</span>
                            </div>
                            {hasExtra ? (
                              <div className="quota-extra" data-testid="quota-extra" title="上游设置面板「额外的使用额度」的真实返回值">
                                <span className="quota-extra-label">额外额度</span>
                                <span className="quota-extra-value">{q.extra_left || '已启用'}{q.extra_used_pct != null ? ` · 已用 ${q.extra_used_pct}%` : ''}{q.extra_expires === 'never' ? ' · 从不过期' : ''}</span>
                              </div>
                            ) : null}
                            <div className="quota-cell-foot quota-cell-meta">
                              <span data-testid="quota-checked-at" title={q.checked_at ? `最近一次从上游设置面板成功读取：${formatFullTime(q.checked_at)}` : '尚未读取'}>{q.checked_at ? `实时读取于 ${timeAgo(q.checked_at)}` : '尚未实时读取'}</span>
                              <span title="仅统计本应用本地最近24小时成功生成的视频，不是上游剩余额度">{`本地24h视频 ${acc.video_24h_count ?? 0}`}</span>
                            </div>
                          </div>
                        ) : (
                          <div className="cell-stack">
                            <span className="muted" style={{ fontSize: 12 }}>尚未读取真实额度</span>
                            <span className="cell-sub">点右侧仪表图标查询上游设置面板</span>
                            <span className="cell-sub" title="仅统计本应用本地最近24小时成功生成的视频，不是上游剩余额度">本地24h视频 {acc.video_24h_count ?? 0} 条</span>
                          </div>
                        )}
                      </td>
                      <td><span className="mono" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{timeAgo(acc.last_used)}</span></td>
                      <td>
                        <div className="cell-actions">
                          <Tooltip content={acc.enabled ? '点击禁用' : '点击启用'} relationship="label">
                            <Switch checked={acc.enabled} onChange={() => runAction(acc, 'toggle')} disabled={busy !== null} aria-label="启用或禁用账号" />
                          </Tooltip>
                          <Tooltip content="测试 Muse 会话" relationship="label">
                            <Button appearance="subtle" size="small" icon={busy === `${acc.id}:test` ? <Spinner size="extra-tiny" /> : <Play size={14} />} onClick={() => runAction(acc, 'test')} disabled={busy !== null} aria-label="测试账号" />
                          </Tooltip>
                          <Tooltip content="查询额度" relationship="label">
                            <Button appearance="subtle" size="small" icon={busy === `${acc.id}:quota` ? <Spinner size="extra-tiny" /> : <Gauge size={14} />} onClick={() => runAction(acc, 'quota')} disabled={busy !== null} aria-label="查询额度" />
                          </Tooltip>
                          <Tooltip content="更多操作" relationship="label">
                            <Menu>
                              <MenuTrigger disableButtonEnhancement>
                                <Button appearance="subtle" size="small" icon={<MoreHorizontal size={16} />} aria-label="更多操作" disabled={busy !== null} data-testid="account-more" />
                              </MenuTrigger>
                              <MenuPopover>
                                <MenuList>
                                  <MenuItem icon={<Zap size={14} />} onClick={() => runAction(acc, 'keepalive')} data-testid="account-keepalive">立即保活会话</MenuItem>
                                  {(acc.video_cooldown_left || 0) > 0 ? <MenuItem icon={<Power size={14} />} onClick={() => runAction(acc, 'clear-cooldown')}>解除视频冷却</MenuItem> : null}
                                  <MenuItem icon={<Trash2 size={14} />} onClick={() => setDeleteTarget(acc)} className="more-menu-danger" data-testid="account-delete">删除账号</MenuItem>
                                </MenuList>
                              </MenuPopover>
                            </Menu>
                          </Tooltip>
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
        <ShieldCheck size={13} /> 「登录并导入」使用应用内一次性无痕会话，关闭即清除；账号 Cookie 与 API Key 仅保存在本机，代理检测只访问 muse.ai，不调用第三方 IP 回显服务。
      </div>

      <ImportDialog open={importOpen} onClose={() => setImportOpen(false)} onDone={(res) => { setImportOpen(false); refresh(); notify(`成功导入 ${res?.count || 1} 个账号`, res?.warning ? 'warning' : 'success', res?.warning || undefined); }} />
      <ConfirmDialog open={Boolean(deleteTarget)} title="删除账号" danger confirmLabel="确认删除" loading={busy === `${deleteTarget?.id}:delete`}
        message={<>确定删除账号「<b style={{ color: 'var(--text-primary)' }}>{deleteTarget?.label}</b>」？其 Cookie、额度缓存和调度状态将一并移除，此操作不可撤销。</>}
        onCancel={() => setDeleteTarget(null)} onConfirm={confirmDelete} />
    </div>
  );
}

function ImportDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (res: any) => void }) {
  const [label, setLabel] = useState('');
  const [raw, setRaw] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setError('');
    const text = raw.trim();
    if (!text) { setError('请先粘贴 Cookie 字符串或 JSON'); return; }
    let body: any = { label: label.trim(), cookie_header: text };
    if (text.startsWith('{')) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && parsed.cookies && typeof parsed.cookies === 'object' && !Array.isArray(parsed.cookies)) {
          body = { label: label.trim() || parsed.label || '', cookies: parsed.cookies, expires: parsed.expires || {} };
        }
      } catch (_) { setError('粘贴的内容像 JSON，但解析失败。请检查引号与括号是否完整。'); return; }
    }
    setBusy(true);
    try {
      const res = await api<any>('/admin/accounts', { method: 'POST', body, timeoutMs: 120000 });
      setLabel(''); setRaw('');
      onDone(res);
    } catch (e) {
      setError((e as Error).message || '导入失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(_e, d) => { if (!d.open && !busy) { setError(''); onClose(); } }}>
      <DialogSurface style={{ maxWidth: 600 }}>
        <DialogBody>
          <DialogTitle>手动粘贴 Cookie（备用）</DialogTitle>
          <DialogContent>
            <div className="dialog-form">
              <div className="dialog-hint">推荐直接使用「登录并导入」自动捕获。这里作为备用：粘贴从浏览器扩展导出的 JSON，或开发者工具复制的 Cookie 请求头；只需包含核心 <span className="mono">hatch_sess</span>，Cookie 只会提交给本机后端。</div>
              <Field label="账号标签（可选）" hint="用于在账号池和任务记录里辨认，例如：Muse 主号">
                <Input value={label} onChange={(_e, d) => setLabel(d.value)} placeholder="例如：Muse 主号 · 创作" disabled={busy} data-testid="import-label" />
              </Field>
              <Field label="Cookie 或 JSON" required validationMessage={error || undefined} validationState={error ? 'error' : 'none'}>
                <Textarea rows={7} resize="vertical" value={raw} onChange={(_e, d) => { setRaw(d.value); if (error) setError(''); }} placeholder={'hatch_sess=eyJ...; hatch_vml=...\n\n或：{"label":"主号","cookies":{"hatch_sess":"..."}}'} disabled={busy} data-testid="import-cookie" />
              </Field>
              <div className="dialog-code">扩展导入格式：{'{ "label": "主号", "cookies": { "hatch_sess": "…" }, "expires": { "hatch_sess": 1767… } }'}</div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 11.5, color: 'var(--text-tertiary)' }}><Eye size={13} /> 导入完成后建议点击「测试」确认会话真实有效。</div>
            </div>
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={() => { setError(''); onClose(); }} disabled={busy}>取消</Button>
            <Button appearance="primary" icon={busy ? <Spinner size="tiny" /> : <UserPlus size={15} />} onClick={submit} disabled={busy}>{busy ? '正在导入…' : '导入账号'}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
