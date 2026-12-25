import type { ReactNode } from 'react';
import { Badge } from '@fluentui/react-components';

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'brand' | 'muted' | 'purple';

const map: Record<Tone, { color: 'success' | 'warning' | 'danger' | 'informative' | 'brand' | 'subtle' | 'important'; appearance: 'tint' | 'ghost' }> = {
  success: { color: 'success', appearance: 'tint' },
  warning: { color: 'warning', appearance: 'tint' },
  danger: { color: 'danger', appearance: 'tint' },
  info: { color: 'informative', appearance: 'tint' },
  brand: { color: 'brand', appearance: 'tint' },
  muted: { color: 'subtle', appearance: 'tint' },
  purple: { color: 'important', appearance: 'tint' },
};

export function ToneBadge({ tone = 'muted', children, dot = false, className = '' }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  const m = map[tone] || map.muted;
  return (
    <Badge appearance={m.appearance} color={m.color} size="small" className={`tone-badge ${className}`} style={{ fontWeight: 600, letterSpacing: 0.1 }}>
      {dot ? <span aria-hidden="true" style={{ width: 5, height: 5, borderRadius: '50%', background: 'currentColor', display: 'inline-block', marginRight: 5, flex: '0 0 5px' }} /> : null}
      {children}
    </Badge>
  );
}
