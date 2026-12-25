import type { CSSProperties, ReactNode } from 'react';
import {
  Button, Card, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Spinner,
} from '@fluentui/react-components';

export function PageHeader({ eyebrow, title, subtitle, actions }: { eyebrow?: string; title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div className="page-header-main">
        {eyebrow ? <div className="page-eyebrow">{eyebrow}</div> : null}
        <h1 className="page-title">{title}</h1>
        {subtitle ? <p className="page-subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

export function StatCard({ label, value, unit, icon, sub, tone = 'accent' }: {
  label: string; value: ReactNode; unit?: string; icon: ReactNode; sub?: ReactNode; tone?: 'accent' | 'success' | 'cyan' | 'purple' | 'warning' | 'danger';
}) {
  return (
    <Card className={`stat-card stat-tone-${tone}`}>
      <div className="stat-card-top">
        <span className="stat-label">{label}</span>
        <span className="stat-icon">{icon}</span>
      </div>
      <div className="stat-value">{value}{unit ? <small>{unit}</small> : null}</div>
      {sub ? <div className="stat-sub">{sub}</div> : null}
    </Card>
  );
}

export function Panel({ title, subtitle, icon, actions, children, className = '', footer, bodyStyle }: {
  title?: ReactNode; subtitle?: ReactNode; icon?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; footer?: ReactNode; bodyStyle?: CSSProperties;
}) {
  return (
    <Card className={`panel ${className}`}>
      {title ? (
        <div className="panel-header">
          <div className="panel-title-wrap">
            <h2 className="panel-title">{icon}{title}</h2>
            {subtitle ? <p className="panel-sub">{subtitle}</p> : null}
          </div>
          {actions ? <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>{actions}</div> : null}
        </div>
      ) : null}
      <div className="panel-body" style={bodyStyle}>{children}</div>
      {footer ? <div className="panel-footer">{footer}</div> : null}
    </Card>
  );
}

export function EmptyState({ icon, title, desc, action }: { icon: ReactNode; title: string; desc?: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-state-icon">{icon}</div>
      <div className="empty-state-title">{title}</div>
      {desc ? <div className="empty-state-desc">{desc}</div> : null}
      {action ? <div className="empty-state-actions">{action}</div> : null}
    </div>
  );
}

export function PageLoader({ label = '正在读取本地数据…' }: { label?: string }) {
  return <div className="page-loader"><Spinner size="small" /><span>{label}</span></div>;
}

export function ConfirmDialog({ open, title, message, confirmLabel = '确认', cancelLabel = '取消', danger = false, loading = false, onConfirm, onCancel }: {
  open: boolean; title: string; message: ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean; loading?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(_e, data) => { if (!data.open && !loading) onCancel(); }}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent><div style={{ color: 'var(--text-secondary)', fontSize: 13, lineHeight: 1.7 }}>{message}</div></DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onCancel} disabled={loading}>{cancelLabel}</Button>
            <Button appearance="primary" className={danger ? 'danger-btn' : ''} onClick={onConfirm} disabled={loading}
              icon={loading ? <Spinner size="tiny" /> : undefined}>
              {loading ? '处理中…' : confirmLabel}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
