import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { FolderKanban } from 'lucide-react';
import type { CanvasGroup } from './model';

interface Props {
  group: CanvasGroup;
  selected: boolean;
  dragging: boolean;
  memberCount: number;
  onSelect: (id: string) => void;
  onDragStart: (e: ReactPointerEvent, id: string) => void;
  onResizeStart: (e: ReactPointerEvent, id: string) => void;
  onRename: (id: string, title: string) => void;
}

/** Visual frame around related nodes. The frame itself never intercepts canvas pan/marquee gestures;
 *  only its title strip and the resize corner are interactive. Membership is spatial (see nodesInGroup). */
export function CanvasGroupView({ group, selected, dragging, memberCount, onSelect, onDragStart, onResizeStart, onRename }: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(group.title);
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => { if (!editing) setDraft(group.title); else { inputRef.current?.focus(); inputRef.current?.select(); } }, [editing, group.title]);
  function commit() {
    if (!editing) return;
    setEditing(false);
    const next = draft.trim().slice(0, 80) || '分组';
    if (next !== group.title) onRename(group.id, next);
  }
  const style = { left: group.x, top: group.y, width: group.width, height: group.height, '--group-color': group.color } as CSSProperties;
  return (
    <div
      className={`canvas-group${selected ? ' is-selected' : ''}${dragging ? ' is-dragging' : ''}`}
      style={style} data-testid="canvas-group" data-group-id={group.id} data-group-title={group.title}
    >
      <div
        className="c-group-head" data-testid="canvas-group-head"
        onPointerDown={(e) => { if (e.button === 0 && !(e.target as HTMLElement).closest('input')) onDragStart(e, group.id); }}
        title="拖动分组标题移动整组 · 双击标题重命名"
      >
        <FolderKanban size={13} />
        {editing ? (
          <input
            ref={inputRef} className="c-group-title-input" value={draft} maxLength={80} spellCheck={false} data-testid="group-title-input"
            onPointerDown={(e) => e.stopPropagation()} onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } else if (e.key === 'Escape') { e.preventDefault(); setEditing(false); setDraft(group.title); } }}
          />
        ) : (
          <span className="c-group-title" data-testid="group-title" onDoubleClick={(e) => { e.stopPropagation(); setEditing(true); }}>{group.title}</span>
        )}
        <span className="c-group-count">{memberCount} 个节点</span>
      </div>
      <button
        type="button" className="c-group-resize" aria-label="拖动调整分组大小" title="拖动调整分组大小" data-testid="canvas-group-resize"
        onPointerDown={(e) => { e.stopPropagation(); onSelect(group.id); onResizeStart(e, group.id); }}
      />
    </div>
  );
}
