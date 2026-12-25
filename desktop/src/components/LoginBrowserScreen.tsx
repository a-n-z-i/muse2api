import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Field, Input, Spinner } from '@fluentui/react-components';
import {
  CheckCircle2, Globe, Info, KeyRound, LoaderCircle, RefreshCw, ShieldCheck, TriangleAlert, X,
} from 'lucide-react';
import { desktop } from '../lib/bridge';
import type { LoginImportState } from '../lib/types';

const STATUS_META: Record<string, { label: string; tone: string; icon: ReactNode }> = {
  idle: { label: '未开始', tone: 'muted', icon: <Globe size={15} /> },
  opening: { label: '正在打开无痕会话', tone: 'warning', icon: <LoaderCircle size={15} className="spin" /> },
  waiting: { label: '等待登录', tone: 'info', icon: <Globe size={15} /> },
  importing: { label: '正在自动导入', tone: 'brand', icon: <LoaderCircle size={15} className="spin" /> },
  imported: { label: '导入成功', tone: 'success', icon: <CheckCircle2 size={15} /> },
  failed: { label: '需要处理', tone: 'danger', icon: <TriangleAlert size={15} /> },
  closed: { label: '已取消', tone: 'muted', icon: <X size={15} /> },
};

export function LoginBrowserScreen({ state, onCancel, onRetry }: {
  state: LoginImportState; onCancel: () => void; onRetry: () => void;
}) {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [label, setLabel] = useState('');
  const meta = STATUS_META[state.status] || STATUS_META.idle;
  const names = state.cookieNames || [];
  const hasSess = names.includes('hatch_sess');
  const hasVml = names.includes('hatch_vml');
  const hasOneTap = names.includes('__Host-hatch_one_tap');
  const busy = state.status === 'opening' || state.status === 'waiting' || state.status === 'importing';

  useEffect(() => {
    if (!desktop?.setLoginBounds) return undefined;
    const send = () => {
      const el = slotRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      desktop?.setLoginBounds({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });
    };
    send();
    const raf = requestAnimationFrame(send);
    const timer = window.setTimeout(send, 280);
    const ro = new ResizeObserver(send);
    if (slotRef.current) ro.observe(slotRef.current);
    window.addEventListener('resize', send);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(timer); ro.disconnect(); window.removeEventListener('resize', send); };
  }, []);

  return (
    <div className="login-screen" data-testid="login-screen">
      <div className="login-head">
        <div className="login-head-main">
          <div className="page-eyebrow">INCOGNITO ACCOUNT IMPORT</div>
          <h1 className="page-title">无痕登录 · 自动导入</h1>
          <p className="page-subtitle">
            在应用内嵌的临时无痕浏览器里登录 Muse。检测到核心 Cookie <span className="mono">hatch_sess</span> 后，桌面端会自动捕捉完整 Cookie 与真实有效期并写入本机账号池。
          </p>
        </div>
        <div className="login-head-actions">
          <Field label="账号标签（可选）">
            <Input
              value={label}
              onChange={(_e, d) => { setLabel(d.value); desktop?.setLoginLabel?.(d.value); }}
              placeholder="留空则自动命名"
              style={{ width: 196 }}
              disabled={state.status === 'importing' || state.status === 'imported'}
              data-testid="login-label"
            />
          </Field>
          {state.status === 'failed' ? (
            <Button appearance="secondary" icon={<RefreshCw size={15} />} onClick={onRetry} data-testid="login-retry">重试导入</Button>
          ) : null}
          <Button appearance="secondary" icon={<X size={15} />} onClick={onCancel} data-testid="login-cancel">取消登录</Button>
        </div>
      </div>

      <div className="login-browser-panel">
        <div className="login-browser-bar">
          <div className="login-browser-location">
            <span className="login-incognito-badge"><ShieldCheck size={13} />无痕会话</span>
            <span className="login-bar-sep" />
            <Globe size={13} />
            <span className="login-host mono">{state.urlHost || 'muse.ai'}</span>
            <span className="login-bar-note">内存分区 · 关闭即清除 · 不写入磁盘</span>
          </div>
          <span className={`login-status-pill tone-${meta.tone}`}>{meta.icon}{meta.label}</span>
        </div>

        <div className="login-status-strip" data-testid="login-status" data-status={state.status}>
          <div className="login-message">{state.message || '正在准备…'}</div>
          <div className="login-cookie-chips">
            <span className={`login-chip ${hasSess ? 'ok' : 'required'}`} title="唯一必需的导入 Cookie：看到聊天界面即说明登录会话已建立">hatch_sess {hasSess ? '已捕获' : '必需'}</span>
            <span className={`login-chip ${hasVml ? 'ok' : ''}`} title="可选：约 2 天的工作区租约；缺失不能判定未登录，后端会按约 2 天估算">hatch_vml {hasVml ? '已捕获' : '可选'}</span>
            {hasOneTap ? <span className="login-chip ok" title="One-Tap 静默免密续签凭据，约 90 天">One-Tap 已捕获</span> : null}
            {(state.cookieCount || 0) > 0 ? <span className="login-chip count">已读取 {state.cookieCount} 条</span> : null}
          </div>
        </div>

        {state.status === 'failed' && (state.error || state.message) ? (
          <div className="login-error-bar" data-testid="login-error"><TriangleAlert size={15} /><span>{state.error || state.message}</span></div>
        ) : null}

        <div className="login-browser-slot" ref={slotRef} data-testid="login-browser-slot">
          {state.status === 'imported' ? (
            <div className="login-slot-placeholder success"><CheckCircle2 size={34} /><div className="login-slot-title">账号已自动导入</div><div className="login-slot-desc">{state.account?.label ? `「${state.account.label}」` : ''}已写入本机账号池，无痕会话正在清理…</div></div>
          ) : state.status === 'failed' && !state.cookieCount ? (
            <div className="login-slot-placeholder error"><TriangleAlert size={34} /><div className="login-slot-title">登录页面暂时不可用</div><div className="login-slot-desc">{state.error || '请检查网络后点击「重试导入」，或取消后使用手动粘贴。'}</div></div>
          ) : (
            <div className="login-slot-placeholder">
              {busy ? <Spinner size="medium" /> : <Globe size={32} />}
              <div className="login-slot-title">{state.status === 'importing' ? '正在写入本地账号池…' : state.status === 'opening' ? '正在创建无痕浏览器…' : '正在加载登录页面…'}</div>
              <div className="login-slot-desc">内嵌浏览器会在这里显示 muse.ai 登录页，请直接在这个区域里操作。</div>
            </div>
          )}
        </div>
      </div>

      <div className="login-foot">
        <div className="login-foot-item"><Info size={14} /><span><b>什么算有效 Cookie：</b>只有 <span className="mono">hatch_sess</span> 是必需项；<span className="mono">hatch_vml</span>、<span className="mono">hatch_gw</span> 缺失不会阻止导入。其他 Muse Cookie（如 One-Tap <span className="mono">__Host-hatch_one_tap</span>、设备凭据）只要在无痕会话里存在也会一并保存。</span></div>
        <div className="login-foot-item"><KeyRound size={14} /><span><b>有效期怎么来：</b>每条 Cookie 的到期时间取自浏览器真实的 <span className="mono">expirationDate</span>。通常 <span className="mono">hatch_vml</span> 约 48 小时、<span className="mono">hatch_sess</span> 约 30 天、One-Tap 约 90 天；后端以 <span className="mono">hatch_vml</span> 到期时间作为实际有效期（取不到时按约 2 天估算），并受 <span className="mono">hatch_sess</span> 到期时间上限约束。导入成功仅表示登录态已保存，不等于会话已通过验证。</span></div>
      </div>
    </div>
  );
}
