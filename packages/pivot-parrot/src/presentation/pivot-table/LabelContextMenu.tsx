import React, { useRef } from 'react';
import { useClickOutside } from '../shared/useClickOutside';
import { useFixedPosition } from '../shared/useFixedPosition';
import { Icon } from '../shared/Icon';

export interface LabelContextMenuProps {
  x: number;
  y: number;
  fieldLabel: string;
  itemLabel: string;
  hasFilter: boolean;
  hasChildren?: boolean;
  onKeepOnly: () => void;
  onExclude: () => void;
  onClearFilter?: () => void;
  onExpandLevel?: () => void;
  onCollapseLevel?: () => void;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  onClose: () => void;
}

/**
 * Right-click menu on any row label or column member header:
 * Keep only "<item>", Exclude "<item>", Clear filter, plus level expand/collapse.
 */
export function LabelContextMenu({
  x,
  y,
  fieldLabel,
  itemLabel,
  hasFilter,
  hasChildren = false,
  onKeepOnly,
  onExclude,
  onClearFilter,
  onExpandLevel,
  onCollapseLevel,
  onExpandAll,
  onCollapseAll,
  onClose
}: LabelContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  useClickOutside(menuRef, onClose);
  useFixedPosition(menuRef, x, y, true);

  const shortItem = itemLabel.length > 26 ? `${itemLabel.slice(0, 25)}…` : itemLabel;

  return (
    <div
      ref={menuRef}
      role="menu"
      className="pivot-context-menu pp-menu"
      style={{ position: 'fixed', left: `${x}px`, top: `${y}px`, zIndex: 'var(--z-popover)' as any, minWidth: '200px' }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="pp-menu-title">{fieldLabel}</div>
      <button
        role="menuitem"
        className="pp-menu-item"
        onClick={() => { onKeepOnly(); onClose(); }}
      >
        <Icon name="filter" />
        <span>Keep only “{shortItem}”</span>
      </button>
      <button
        role="menuitem"
        className="pp-menu-item"
        onClick={() => { onExclude(); onClose(); }}
      >
        <Icon name="x" />
        <span>Exclude “{shortItem}”</span>
      </button>
      {hasFilter && onClearFilter && (
        <button
          role="menuitem"
          className="pp-menu-item"
          onClick={() => { onClearFilter(); onClose(); }}
        >
          <Icon name="refresh" />
          <span>Clear filter on {fieldLabel}</span>
        </button>
      )}
      {hasChildren && (onExpandLevel || onCollapseLevel) && (
        <div style={{ borderTop: '1px solid var(--border-color-light)', marginTop: '4px', paddingTop: '4px' }}>
          {onExpandLevel && (
            <button role="menuitem" className="pp-menu-item" onClick={() => { onExpandLevel(); onClose(); }}>
              <Icon name="chevron-down" />
              <span>Expand entire {fieldLabel}</span>
            </button>
          )}
          {onCollapseLevel && (
            <button role="menuitem" className="pp-menu-item" onClick={() => { onCollapseLevel(); onClose(); }}>
              <Icon name="chevron-right" />
              <span>Collapse entire {fieldLabel}</span>
            </button>
          )}
          {onExpandAll && (
            <button role="menuitem" className="pp-menu-item" onClick={() => { onExpandAll(); onClose(); }}>
              <Icon name="maximize" />
              <span>Expand all</span>
            </button>
          )}
          {onCollapseAll && (
            <button role="menuitem" className="pp-menu-item" onClick={() => { onCollapseAll(); onClose(); }}>
              <Icon name="minimize" />
              <span>Collapse all</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
