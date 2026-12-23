import React, { useRef, useState } from 'react';
import { getAvailableAggregationsByTier } from '../../../../domain/query/sql/aggregations';
import { Arrow } from '../../../../domain/types/ArrowTypes';
import { Icon } from '../../../shared/Icon';
import { useClickOutside } from '../../../shared/useClickOutside';
import { useFixedPosition } from '../../../shared/useFixedPosition';
import { SHOW_VALUES_AS_OPTIONS, showValuesAsShortLabel } from '../../../../domain/pivot/showValuesAs';
import type { CellVisual, ShowValuesAs } from '../../../../domain/models/types';

function ValueOptionsPopover({
  anchorRect,
  fieldLabel,
  valueField,
  basicOptions,
  advancedOptions,
  showAs,
  visual,
  onAggregationChange,
  onOptionChange,
  onEdit,
  onMoveToZone,
  onClose
}: {
  anchorRect: DOMRect;
  fieldLabel: string;
  valueField: any;
  basicOptions: Array<{ value: string; label: string }>;
  advancedOptions: Array<{ value: string; label: string }>;
  showAs: ShowValuesAs;
  visual: CellVisual;
  onAggregationChange?: (agg: string) => void;
  onOptionChange?: (patch: { showAs?: ShowValuesAs; visual?: CellVisual }) => void;
  onEdit?: () => void;
  onMoveToZone?: (targetZone: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, onClose);
  useFixedPosition(ref, anchorRect.right + 6, anchorRect.top, true);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={`Options for ${fieldLabel}`}
      className="pp-menu"
      style={{
        position: 'fixed',
        left: `${anchorRect.right + 6}px`,
        top: `${anchorRect.top}px`,
        zIndex: 'var(--z-popover)' as any,
        width: '236px',
        padding: '8px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px'
      }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {valueField.isCustom ? (
        onEdit && (
          <button
            type="button"
            className="pp-btn pp-btn--sm pp-btn--block"
            onClick={() => { onEdit(); onClose(); }}
          >
            <Icon name="pencil" />
            Edit custom metric
          </button>
        )
      ) : (
        onAggregationChange && (
          <div className="pp-field">
            <label className="pp-label">Summarize By</label>
            <select
              aria-label={`Aggregation for ${fieldLabel}`}
              className="pp-select pp-select--sm"
              value={valueField.aggregation}
              onChange={(e) => onAggregationChange(e.target.value)}
            >
              {basicOptions.length > 0 && (
                <optgroup label="Basic">
                  {basicOptions.map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </optgroup>
              )}
              {advancedOptions.length > 0 && (
                <optgroup label="Advanced">
                  {advancedOptions.map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
        )
      )}

      {onOptionChange && (
        <>
          <div className="pp-field">
            <label className="pp-label">Show Values As</label>
            <select
              aria-label="Show Values As"
              className="pp-select pp-select--sm"
              value={showAs}
              onChange={(e) => onOptionChange({ showAs: e.target.value as ShowValuesAs })}
            >
              {SHOW_VALUES_AS_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>
          <div className="pp-field">
            <label className="pp-label">Cell Visual</label>
            <div className="pp-seg" role="group" aria-label="Cell visual">
              {([
                { value: 'none', label: 'None' },
                { value: 'bars', label: 'Bars' },
                { value: 'heatmap', label: 'Heatmap' }
              ] as const).map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={visual === opt.value}
                  onClick={() => onOptionChange({ visual: opt.value })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {onMoveToZone && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', paddingTop: '6px', borderTop: '1px solid var(--border-color-light)' }}>
          <span className="pp-hint" style={{ marginRight: 'auto' }}>Move:</span>
          {(['rows', 'columns', 'filters'] as const).map(z => (
            <button
              key={z}
              type="button"
              className="pp-btn pp-btn--quiet pp-btn--sm"
              style={{ height: '20px', padding: '0 5px', fontSize: 'var(--text-xs)' }}
              onClick={() => { onMoveToZone(z); onClose(); }}
            >
              {z[0].toUpperCase() + z.slice(1)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ValueItem({
  valueField,
  label,
  fieldLabel,
  index,
  zone = 'values',
  onDragStart,
  onDragEnd,
  onAggregationChange,
  onOptionChange,
  onEdit,
  onMoveToZone,
  detectedTypes = {},
  dialect = null,
  ...props
}) {
  const containerRef = useRef(null);
  const [optionsAnchor, setOptionsAnchor] = useState<DOMRect | null>(null);

  const showAs: ShowValuesAs = valueField.showAs || 'normal';
  const visual: CellVisual = valueField.visual || 'none';
  const hasDisplayMod = showAs !== 'normal' || visual !== 'none';
  const showAsSuffix = showValuesAsShortLabel(showAs);
  const fullLabel = showAsSuffix ? `${label} (${showAsSuffix})` : label;

  const dragId = valueField.isCustom
    ? valueField.field
    : `${String(valueField.aggregation).toUpperCase()}_${valueField.field}`;

  const handleDragStart = (e) => {
    e.currentTarget.classList.add('dragging');
    onDragStart?.(e, dragId, zone, index);
  };

  const handleDragEnd = (e) => {
    e.currentTarget.classList.remove('dragging');
    onDragEnd?.(e);
  };

  const fieldTypeName = detectedTypes[valueField.field];
  const fieldTypeInfo = Arrow[fieldTypeName];
  const { basic: basicOptions, advanced: advancedOptions } = getAvailableAggregationsByTier(fieldTypeInfo, dialect);

  const togglePopover = (e: React.MouseEvent) => {
    e.stopPropagation();
    const target = (containerRef.current as HTMLElement | null) || (e.currentTarget as HTMLElement);
    setOptionsAnchor(prev => (prev ? null : target.getBoundingClientRect()));
  };

  return (
    <div
      ref={containerRef}
      className="pp-chip zone-field"
      draggable="true"
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onContextMenu={(e) => {
        e.preventDefault();
        togglePopover(e);
      }}
      {...props}
    >
      <span className="pp-chip__label" title={fullLabel}>{fullLabel}</span>
      <button
        type="button"
        className="pp-icon-btn pp-icon-btn--sm"
        title="Aggregation, Show Values As & cell visuals"
        aria-label={`Options for ${fieldLabel}`}
        aria-expanded={Boolean(optionsAnchor)}
        style={hasDisplayMod ? { color: 'var(--color-accent)' } : undefined}
        onClick={togglePopover}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <Icon name="chevron-down" />
      </button>
      {optionsAnchor && (
        <ValueOptionsPopover
          anchorRect={optionsAnchor}
          fieldLabel={fieldLabel}
          valueField={valueField}
          basicOptions={basicOptions}
          advancedOptions={advancedOptions}
          showAs={showAs}
          visual={visual}
          onAggregationChange={onAggregationChange ? (agg) => onAggregationChange(index, agg) : undefined}
          onOptionChange={onOptionChange ? (patch) => onOptionChange(index, patch) : undefined}
          onEdit={valueField.isCustom && onEdit ? () => onEdit(valueField) : undefined}
          onMoveToZone={onMoveToZone ? (targetZone) => onMoveToZone(dragId, targetZone) : undefined}
          onClose={() => setOptionsAnchor(null)}
        />
      )}
    </div>
  );
}
