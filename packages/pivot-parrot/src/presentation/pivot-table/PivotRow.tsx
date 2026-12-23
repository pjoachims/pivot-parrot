import { Icon } from '../shared/Icon';
import React from 'react';
import { SIGMA_VALUES_ID, type CellVisual } from '../../domain/models/types';
import type { RowLayout } from '../../application/utils/export';
import type { SelectionBounds } from './useTableSelection';

export interface MetricVisualRange {
  visual: CellVisual;
  min: number;
  max: number;
  maxAbs: number;
}

export interface LabelCellSpec {
  text: string;
  raw: unknown;
  fieldId: string | null;
  depth: number;
  isToggle?: boolean;
  toggleKey?: string;
  toggleOpen?: boolean;
  isRepeated?: boolean;
  isSubtotalLabel?: boolean;
}

export interface CellRenderOptions {
  rowIdx?: number;
  selectionBounds?: SelectionBounds | null;
  onCellMouseDown?: (rowIdx: number, colIdx: number, e: React.MouseEvent) => void;
  onCellMouseEnter?: (rowIdx: number, colIdx: number) => void;
  onCellDoubleClick?: (cellData: any) => void;
  visualRanges?: Map<string, MetricVisualRange> | null;
  isSubtotalRow?: boolean;
  isBoldRow?: boolean;
}

function visualStyleForCell(
  value: unknown,
  range: MetricVisualRange | undefined,
  isTotalCell: boolean
): React.CSSProperties | undefined {
  if (!range || range.visual === 'none' || isTotalCell) return undefined;
  const num = typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : Number(value);
  if (!Number.isFinite(num)) return undefined;

  if (range.visual === 'bars' && range.maxAbs > 0) {
    const pct = Math.min(100, Math.max(2, (Math.abs(num) / range.maxAbs) * 100));
    const barColor = num < 0
      ? 'color-mix(in srgb, var(--color-error) 22%, transparent)'
      : 'color-mix(in srgb, var(--color-accent) 22%, transparent)';
    return {
      backgroundImage: `linear-gradient(to left, ${barColor} ${pct.toFixed(1)}%, transparent ${pct.toFixed(1)}%)`,
      backgroundRepeat: 'no-repeat'
    };
  }

  if (range.visual === 'heatmap' && range.max > range.min) {
    const ratio = Math.min(1, Math.max(0, (num - range.min) / (range.max - range.min)));
    const pct = Math.round(4 + ratio * 30);
    return {
      backgroundColor: `color-mix(in srgb, var(--color-accent) ${pct}%, var(--surface-bg))`
    };
  }

  return undefined;
}

/**
 * Render data cells for a row
 */
export function renderCells(
  vals,
  leafColumns,
  styles,
  formatValue,
  rowMetric = null,
  node = null,
  rowFields = null,
  colFields = null,
  onCellContextMenu = null,
  options: CellRenderOptions = {}
) {
  const isGrandTotalRow = node && node.groupLabel === 'Grand Total';
  const {
    rowIdx = -1,
    selectionBounds = null,
    onCellMouseDown,
    onCellMouseEnter,
    onCellDoubleClick,
    visualRanges = null,
    isSubtotalRow = false,
    isBoldRow = false
  } = options;

  return leafColumns.map((leaf, i) => {
    const isGrandTotalCell = isGrandTotalRow || leaf.isGrandTotal;
    const isSubtotalCell = leaf.isSubtotal && !leaf.isGrandTotal;

    let cellStyle: React.CSSProperties;
    if (isSubtotalCell) {
      if (isGrandTotalRow || isBoldRow) {
        cellStyle = { ...styles.dataCell, ...styles.subtotalCell, fontWeight: '600' };
      } else {
        cellStyle = { ...styles.dataCell, ...styles.subtotalCell };
      }
    } else if (isGrandTotalCell) {
      cellStyle = { ...styles.dataCell, ...styles.grandTotalCell, fontWeight: '600' };
    } else if (isBoldRow) {
      cellStyle = { ...styles.dataCell, fontWeight: '600' };
    } else {
      cellStyle = styles.dataCell;
    }

    const value = vals?.[leaf.valueIndex];
    const valueKey = rowMetric || leaf.metric;
    const formattedValue = formatValue(value, valueKey);

    const visualStyle = valueKey && visualRanges
      ? visualStyleForCell(value, visualRanges.get(valueKey), Boolean(isGrandTotalCell || isSubtotalCell || isSubtotalRow))
      : undefined;

    // Rectangular selection state
    const isSelected = Boolean(
      selectionBounds &&
      rowIdx >= selectionBounds.r0 &&
      rowIdx <= selectionBounds.r1 &&
      i >= selectionBounds.c0 &&
      i <= selectionBounds.c1
    );

    const cellPayload = { node, leaf, value, rowFields, colFields };

    const handleContextMenu = (e: React.MouseEvent) => {
      if (onCellContextMenu && value !== null && value !== undefined) {
        e.preventDefault();
        onCellContextMenu(e, cellPayload);
      }
    };

    const handleDoubleClick = () => {
      if (onCellDoubleClick && value !== null && value !== undefined) {
        onCellDoubleClick(cellPayload);
      }
    };

    return (
      <td
        key={i}
        className={`pivot-data-cell${isSelected ? ' pp-cell-selected' : ''}`}
        data-sel-top={isSelected && rowIdx === selectionBounds!.r0 ? '1' : undefined}
        data-sel-bottom={isSelected && rowIdx === selectionBounds!.r1 ? '1' : undefined}
        data-sel-left={isSelected && i === selectionBounds!.c0 ? '1' : undefined}
        data-sel-right={isSelected && i === selectionBounds!.c1 ? '1' : undefined}
        style={{
          ...cellStyle,
          ...visualStyle,
          cursor: onCellContextMenu ? 'cell' : 'default'
        }}
        onContextMenu={handleContextMenu}
        onDoubleClick={handleDoubleClick}
        onMouseDown={onCellMouseDown && rowIdx >= 0 ? (e) => onCellMouseDown(rowIdx, i, e) : undefined}
        onMouseEnter={onCellMouseEnter && rowIdx >= 0 ? () => onCellMouseEnter(rowIdx, i) : undefined}
      >
        {formattedValue}
      </td>
    );
  });
}

/**
 * PivotRow Component
 * Renders a single pivot table row across Compact, Outline, and Tabular layouts.
 */
export function PivotRow({
  node,
  depth,
  rowKey,
  rowKind = 'node',
  labelCells = null,
  layout = { form: 'compact' } as RowLayout,
  subtotalsPosition = 'top',
  expanded,
  toggle,
  rowFields,
  formatRowLabel,
  showRowSubtotals,
  styles,
  leafColumns,
  formatValue,
  virtualStart,
  rowHeight,
  colFields,
  rowIdx = -1,
  selectionBounds = null,
  onCellMouseDown = null,
  onCellMouseEnter = null,
  onCellContextMenu = null,
  onCellDoubleClick = null,
  onChevronContextMenu = null,
  onLabelContextMenu = null,
  visualRanges = null
}: {
  node: any;
  depth: number;
  rowKey: string;
  rowKind?: 'node' | 'subtotal-bottom';
  labelCells?: Array<LabelCellSpec | null> | null;
  layout?: RowLayout;
  subtotalsPosition?: 'top' | 'bottom';
  expanded: Record<string, boolean>;
  toggle: (key: string) => void;
  rowFields: string[];
  formatRowLabel: (value: any, fieldName: string | null) => string;
  showRowSubtotals: boolean;
  styles: Record<string, React.CSSProperties>;
  leafColumns: any[];
  formatValue: (value: any, valueKey: string | null) => string;
  virtualStart: number;
  rowHeight: number;
  colFields: string[];
  rowIdx?: number;
  selectionBounds?: SelectionBounds | null;
  onCellMouseDown?: ((rowIdx: number, colIdx: number, e: React.MouseEvent) => void) | null;
  onCellMouseEnter?: ((rowIdx: number, colIdx: number) => void) | null;
  onCellContextMenu?: ((e: React.MouseEvent, cellData: any) => void) | null;
  onCellDoubleClick?: ((cellData: any) => void) | null;
  onChevronContextMenu?: ((e: React.MouseEvent, data: any) => void) | null;
  onLabelContextMenu?: ((e: React.MouseEvent, data: { fieldId: string; rawValue: unknown; displayLabel: string; depth: number; hasKids: boolean }) => void) | null;
  visualRanges?: Map<string, MetricVisualRange> | null;
}) {
  const hasKids = node.children && node.children.length > 0;
  const isOpen = !!expanded[rowKey];
  const isLeaf = node.values && !hasKids;
  const isGrand = node.groupLabel === 'Grand Total';

  const valuesInRows = rowFields && rowFields.some(f => f === SIGMA_VALUES_ID);
  const valuesIndex = rowFields ? rowFields.indexOf(SIGMA_VALUES_ID) : -1;
  const isBottomSubtotal = rowKind === 'subtotal-bottom';
  const isTopSubtotalRow = !isBottomSubtotal && Boolean(node.subtotals && hasKids);

  const fieldName = rowFields && rowFields[depth] ? rowFields[depth] : null;
  const isMetricRow = valuesInRows && depth === valuesIndex;
  const displayLabel = fieldName && !isMetricRow
    ? formatRowLabel(node.label, fieldName)
    : (node.groupLabel || node.label || node.date || '(no label)');

  // Extract metric from row path when values are in rows
  let rowMetric = null;
  if (valuesInRows && valuesIndex >= 0 && node.path && node.path.length > valuesIndex) {
    rowMetric = node.path[valuesIndex];
  }

  // Decide cell values and row emphasis for this row
  let cellValues = node.values;
  let isVisualSubtotal = false;
  if (isBottomSubtotal) {
    cellValues = showRowSubtotals ? node.subtotals : null;
    isVisualSubtotal = true;
  } else if (isTopSubtotalRow) {
    if (layout.form === 'tabular') {
      // In Tabular mode, a collapsed group row shows its values on a clean detail row
      // so collapsed rows don't merge into a green block with "<label> Total" or Grand Total.
      cellValues = showRowSubtotals ? node.subtotals : null;
      isVisualSubtotal = false;
    } else if (subtotalsPosition === 'bottom' && isOpen) {
      cellValues = null;
      isVisualSubtotal = false;
    } else {
      cellValues = showRowSubtotals ? node.subtotals : null;
      isVisualSubtotal = Boolean(showRowSubtotals);
    }
  } else if (!isLeaf && !node.subtotals) {
    cellValues = null;
  }

  const rowStyle = isGrand
    ? styles.grandTotalRow
    : (isVisualSubtotal
        ? styles.subtotalRow
        : (isLeaf ? styles.detailRow : styles.groupRow));

  const renderLabelColumns = () => {
    // Multi-column Outline / Tabular mode
    if (layout.form !== 'compact' && labelCells && labelCells.length > 0) {
      const lastColIdx = labelCells.length - 1;
      return labelCells.map((spec, colIdx) => {
        const isLast = colIdx === lastColIdx;
        const cellStyle: React.CSSProperties = {
          ...styles.groupLabel,
          boxShadow: isLast
            ? styles.groupLabel.boxShadow
            : 'inset 1px 0 0 0 var(--border-color-light), inset 0 1px 0 0 var(--border-color-light)',
          ...(spec?.isSubtotalLabel ? { fontWeight: 600 } : { fontWeight: 'normal' }),
          ...(spec?.isRepeated ? { color: 'var(--text-muted)' } : {})
        };

        const canFilterLabel = Boolean(
          spec &&
          !spec.isSubtotalLabel &&
          spec.fieldId &&
          spec.fieldId !== SIGMA_VALUES_ID &&
          onLabelContextMenu
        );

        return (
          <td
            key={`lbl-${colIdx}`}
            style={cellStyle}
            onContextMenu={canFilterLabel && spec ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              onLabelContextMenu!(e, {
                fieldId: spec.fieldId!,
                rawValue: spec.raw,
                displayLabel: spec.text,
                depth: spec.depth,
                hasKids: Boolean(spec.isToggle)
              });
            } : undefined}
          >
            {spec?.isToggle && spec.toggleKey ? (
              <button
                className="pp-expand-btn"
                style={styles.expandButton}
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(spec.toggleKey!);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (onChevronContextMenu) {
                    onChevronContextMenu(e, { depth: spec.depth, fieldName: spec.fieldId, isOpen: Boolean(spec.toggleOpen) });
                  }
                }}
                aria-label={spec.toggleOpen ? `Collapse ${spec.text}` : `Expand ${spec.text}`}
              >
                <Icon name={spec.toggleOpen ? 'chevron-down' : 'chevron-right'} style={{ pointerEvents: 'none' }} />
              </button>
            ) : spec?.isRepeated ? (
              <span aria-hidden="true" style={{ display: 'inline-block', width: '19px', flexShrink: 0 }} />
            ) : null}
            <span style={styles.groupText}>{spec?.text ?? ''}</span>
          </td>
        );
      });
    }

    // Compact mode (single indented column)
    const labelText = isBottomSubtotal ? `${displayLabel} Total` : displayLabel;
    const labelStyle: React.CSSProperties = {
      ...styles.groupLabel,
      paddingLeft: `${12 + depth * 20}px`,
      ...(isBottomSubtotal ? { fontWeight: '600' } : isTopSubtotalRow && !isGrand ? { fontWeight: 'normal' } : {})
    };
    const canFilterLabel = Boolean(
      !isBottomSubtotal &&
      !isGrand &&
      !isMetricRow &&
      fieldName &&
      fieldName !== SIGMA_VALUES_ID &&
      onLabelContextMenu
    );

    return (
      <td
        style={labelStyle}
        onContextMenu={canFilterLabel ? (e) => {
          e.preventDefault();
          e.stopPropagation();
          onLabelContextMenu!(e, {
            fieldId: fieldName!,
            rawValue: node.label,
            displayLabel,
            depth,
            hasKids
          });
        } : undefined}
      >
        {!isBottomSubtotal && hasKids && (
          <button
            className="pp-expand-btn"
            style={styles.expandButton}
            onClick={(e) => {
              e.stopPropagation();
              toggle(rowKey);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (onChevronContextMenu) {
                onChevronContextMenu(e, { depth, fieldName, isOpen });
              }
            }}
            aria-label={isOpen ? `Collapse ${displayLabel}` : `Expand ${displayLabel}`}
          >
            <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} style={{ pointerEvents: 'none' }} />
          </button>
        )}
        <span style={styles.groupText}>{labelText}</span>
      </td>
    );
  };

  return (
    <tr
      key={rowKey}
      style={{
        ...rowStyle,
        height: `${rowHeight}px`,
        transform: `translateY(${virtualStart}px)`
      }}
    >
      {renderLabelColumns()}
      {renderCells(
        cellValues,
        leafColumns,
        styles,
        formatValue,
        rowMetric,
        node,
        rowFields,
        colFields,
        onCellContextMenu,
        {
          rowIdx,
          selectionBounds,
          onCellMouseDown,
          onCellMouseEnter,
          onCellDoubleClick,
          visualRanges,
          isSubtotalRow: isVisualSubtotal,
          isBoldRow: isBottomSubtotal
        }
      )}
    </tr>
  );
}
