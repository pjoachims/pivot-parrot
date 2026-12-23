import React, { useState, useRef, useMemo, useCallback, memo } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { styles } from './styles';
import { createFormatValue, createFormatRowLabel } from '../../application/utils/formatters';
import { ColumnHeaders, formatHeaderValue } from './ColumnHeaders';
import { fieldDisplayName } from '../../domain/field/fieldDisplayName';
import { PivotRow, renderCells, type LabelCellSpec, type MetricVisualRange } from './PivotRow';
import PivotDisplayHeader from './PivotDisplayHeader';
import { FilterBar } from './FilterBar';
import { HeaderFieldMenu } from './HeaderFieldMenu';
import { LabelContextMenu } from './LabelContextMenu';
import { ContextMenu } from '../shared/ContextMenu';
import { ChevronContextMenu } from '../shared/ChevronContextMenu';
import { Icon } from '../shared/Icon';
import { useExpansionState } from '../../application/hooks/useExpansionState';
import { useColumnCollapse, type ColumnCollapse } from '../../application/hooks/useColumnCollapse';
import { rowKey } from '../../application/utils/treeOperations';
import { useContextMenus } from '../../application/hooks/useContextMenus';
import { usePivotStore } from '../../application/state/store';
import { SIGMA_VALUES_ID, type CellVisual, type Filter, type PrimitiveValue } from '../../domain/models/types';
import { toMetricKey } from '../../domain/pivot/utils';
import { displayTotals } from '../../application/utils/displayTotals';
import { computeLeafColumns } from '../../application/utils/columnHelpers';
import { useTableSelection } from './useTableSelection';

const ROW_HEIGHT = 25; // Single source of truth for row height

interface PivotDisplayProps {
  data: any;
  cubeResults: any;
  dtypes?: Record<string, any>;
  dataEngine?: any;
  rowFields: string[];
  detectedTypes?: Record<string, any>;
  derivedFieldsMap?: Record<string, any>;
  availableFields?: any[];
  config?: any;
  stickyHeaders?: boolean;
  isRefreshing?: boolean;
  title?: string;
  locale?: string;
  onDrilldown?: ((filters: any, sql: string) => void) | null;
  onOpenSQL?: (() => void) | null;
}

interface FlatRow {
  kind: 'node' | 'subtotal-bottom';
  node: any;
  depth: number;
  key: string;
  isOpen: boolean;
  hasKids: boolean;
  labelCells?: Array<LabelCellSpec | null>;
}

interface AncestorEntry {
  depth: number;
  text: string;
  raw: unknown;
  fieldId: string | null;
  key: string;
  placed: boolean;
}

// The table lives in its own component so its hooks never sit behind the empty-data return.
const PivotDisplay = memo(function PivotDisplay(props: PivotDisplayProps) {
  if (!props.data?.columnConfig || !props.data.rowGroups) {
    return <div style={styles.empty}>No data to display</div>;
  }
  return <PivotTable {...props} />;
});

function PivotTable({
  data,
  cubeResults,
  dtypes = {},
  dataEngine = null,
  rowFields,
  detectedTypes = {},
  derivedFieldsMap = {},
  availableFields = [],
  config = {},
  stickyHeaders = true,
  isRefreshing = false,
  title = '',
  locale = 'en-US',
  onDrilldown = null,
  onOpenSQL = null
}: PivotDisplayProps) {
  const parentRef = useRef<HTMLDivElement>(null);

  // Display layout & actions from store
  const sheetLayout = usePivotStore((s) => s.sheetLayout);
  const subtotalsPosition = usePivotStore((s) => s.subtotalsPosition);
  const pinGrandTotal = usePivotStore((s) => s.pinGrandTotal);
  const handleApplyFilter = usePivotStore((s) => s.handleApplyFilter);
  const handleRemoveFilter = usePivotStore((s) => s.handleRemoveFilter);
  const updateConfig = usePivotStore((s) => s.updateConfig);

  // Expansion state management
  const { expanded, toggle, foldLevel, unfoldLevel, foldAll, unfoldAll } = useExpansionState({ data });

  const columnCollapse = useColumnCollapse(data.columnConfig.groups, data.columnFit);
  const [columnGroupMenu, setColumnGroupMenu] = useState<{ x: number; y: number; group: unknown[] } | null>(null);
  const [headerFieldMenu, setHeaderFieldMenu] = useState<{
    fieldIds: string[];
    initialFieldId?: string;
    axis: 'row' | 'col';
    anchorRect: DOMRect;
  } | null>(null);
  const [labelContextMenu, setLabelContextMenu] = useState<{
    x: number;
    y: number;
    axis: 'row' | 'col';
    fieldId: string;
    rawValue: unknown;
    displayLabel: string;
    depth?: number;
    hasKids?: boolean;
    group?: unknown[] | null;
  } | null>(null);

  // Context menu management
  const {
    cellContextMenu,
    chevronContextMenu,
    handleCellContextMenu,
    handleChevronContextMenu,
    handleDrilldown,
    triggerDrilldown,
    closeCellContextMenu,
    closeChevronContextMenu
  } = useContextMenus({
    availableFields,
    derivedFieldsMap,
    config,
    dataEngine,
    onDrilldown,
    dtypes
  });

  const colFields: string[] = config.columns || [];
  const rowFieldLabels = useMemo(
    () => (rowFields || []).map(f => fieldDisplayName(f, config, availableFields)),
    [rowFields, config, availableFields]
  );
  const colFieldLabels = useMemo(
    () => (config.columns || []).map((f: string) => fieldDisplayName(f, config, availableFields)),
    [config, availableFields]
  );

  // Initialize formatters with current config and locale
  const dialect = dataEngine?.getDialect();
  const formatValue = useMemo(() => createFormatValue(config, locale, dtypes, dialect), [config, locale, dtypes, dialect]);
  const formatRowLabel = useMemo(() => createFormatRowLabel(null, detectedTypes, dtypes, dialect), [detectedTypes, dtypes, dialect]);

  const { rowSubtotals: showRowSubtotals, colSubtotals: showColSubtotals, grandTotalRow: showGrandTotalRow, grandTotalCol: showGrandTotalCol } = displayTotals(config);
  const leafColumns = useMemo(
    () => computeLeafColumns(data, showGrandTotalCol, showColSubtotals),
    [data, showGrandTotalCol, showColSubtotals]
  );

  const labelColCount = sheetLayout.form !== 'compact' && rowFields && rowFields.length > 0 ? rowFields.length : 1;
  const valuesInRows = Boolean(rowFields && rowFields.includes(SIGMA_VALUES_ID));
  const rowValuesIndex = rowFields ? rowFields.indexOf(SIGMA_VALUES_ID) : -1;

  // Flatten tree into visible rows for Compact, Outline, or Tabular layout
  const flattenedRows = useMemo<FlatRow[]>(() => {
    const flat: FlatRow[] = [];
    const form = sheetLayout.form;
    const repeatLabels = form !== 'compact' && sheetLayout.repeatLabels;

    const getDisplayLabel = (node: any, depth: number): string => {
      const fieldName = rowFields && rowFields[depth] ? rowFields[depth] : null;
      const isMetricRow = valuesInRows && depth === rowValuesIndex;
      return fieldName && !isMetricRow
        ? formatRowLabel(node.label, fieldName)
        : (node.groupLabel || node.label || node.date || '(no label)');
    };

    if (form === 'compact') {
      const flattenCompact = (node: any, depth = 0) => {
        const key = rowKey(node);
        const isOpen = !!expanded[key];
        const kids = node.children || [];
        const hasKids = kids.length > 0;

        if (config.showNullGroups === false && (node.groupLabel === '(null)' || node.groupLabel === null)) return;

        flat.push({ kind: 'node', node, depth, key, isOpen, hasKids });

        if (isOpen && hasKids) {
          kids.forEach((child: any) => flattenCompact(child, depth + 1));
          if (subtotalsPosition === 'bottom' && showRowSubtotals && node.subtotals) {
            flat.push({ kind: 'subtotal-bottom', node, depth, key: `${key}::total`, isOpen: false, hasKids: false });
          }
        }
      };

      data.rowGroups.forEach((group: any) => flattenCompact(group, 0));
      return flat;
    }

    if (form === 'outline') {
      const flattenOutline = (node: any, depth: number, ancestors: AncestorEntry[]) => {
        const key = rowKey(node);
        const isOpen = !!expanded[key];
        const kids = node.children || [];
        const hasKids = kids.length > 0;

        if (config.showNullGroups === false && (node.groupLabel === '(null)' || node.groupLabel === null)) return;

        const text = getDisplayLabel(node, depth);
        const fieldId = rowFields[depth] || null;
        const cells: Array<LabelCellSpec | null> = Array(labelColCount).fill(null);
        if (repeatLabels) {
          ancestors.forEach(a => {
            cells[a.depth] = { text: a.text, raw: a.raw, fieldId: a.fieldId, depth: a.depth, isRepeated: true };
          });
        }
        cells[depth] = {
          text,
          raw: node.label,
          fieldId,
          depth,
          isToggle: hasKids,
          toggleKey: key,
          toggleOpen: isOpen
        };

        flat.push({ kind: 'node', node, depth, key, isOpen, hasKids, labelCells: cells });

        if (isOpen && hasKids) {
          const self: AncestorEntry = { depth, text, raw: node.label, fieldId, key, placed: true };
          const nextAncestors = [...ancestors, self];
          kids.forEach((child: any) => flattenOutline(child, depth + 1, nextAncestors));
          if (subtotalsPosition === 'bottom' && showRowSubtotals && node.subtotals) {
            const subCells: Array<LabelCellSpec | null> = Array(labelColCount).fill(null);
            if (repeatLabels) {
              ancestors.forEach(a => {
                subCells[a.depth] = { text: a.text, raw: a.raw, fieldId: a.fieldId, depth: a.depth, isRepeated: true };
              });
            }
            subCells[depth] = {
              text: `${text} Total`,
              raw: node.label,
              fieldId,
              depth,
              isSubtotalLabel: true
            };
            flat.push({ kind: 'subtotal-bottom', node, depth, key: `${key}::total`, isOpen: false, hasKids: false, labelCells: subCells });
          }
        }
      };

      data.rowGroups.forEach((group: any) => flattenOutline(group, 0, []));
      return flat;
    }

    // Tabular layout: open parents place their label + toggle on their first descendant row,
    // and emit a bold "<label> Total" row below their children when subtotals are shown.
    const flattenTabular = (node: any, depth: number, ancestors: AncestorEntry[]) => {
      const key = rowKey(node);
      const isOpen = !!expanded[key];
      const kids = node.children || [];
      const hasKids = kids.length > 0;

      if (config.showNullGroups === false && (node.groupLabel === '(null)' || node.groupLabel === null)) return;

      const text = getDisplayLabel(node, depth);
      const fieldId = rowFields[depth] || null;

      if (!hasKids || !isOpen) {
        const cells: Array<LabelCellSpec | null> = Array(labelColCount).fill(null);
        ancestors.forEach(a => {
          if (!a.placed) {
            cells[a.depth] = {
              text: a.text,
              raw: a.raw,
              fieldId: a.fieldId,
              depth: a.depth,
              isToggle: true,
              toggleKey: a.key,
              toggleOpen: true
            };
            a.placed = true;
          } else if (repeatLabels) {
            cells[a.depth] = {
              text: a.text,
              raw: a.raw,
              fieldId: a.fieldId,
              depth: a.depth,
              isRepeated: true
            };
          }
        });
        cells[depth] = {
          text,
          raw: node.label,
          fieldId,
          depth,
          isToggle: hasKids,
          toggleKey: key,
          toggleOpen: isOpen
        };
        flat.push({ kind: 'node', node, depth, key, isOpen, hasKids, labelCells: cells });
        return;
      }

      const self: AncestorEntry = { depth, text, raw: node.label, fieldId, key, placed: false };
      const nextAncestors = [...ancestors, self];
      kids.forEach((child: any) => flattenTabular(child, depth + 1, nextAncestors));

      if (showRowSubtotals && node.subtotals) {
        const subCells: Array<LabelCellSpec | null> = Array(labelColCount).fill(null);
        if (repeatLabels) {
          ancestors.forEach(a => {
            subCells[a.depth] = { text: a.text, raw: a.raw, fieldId: a.fieldId, depth: a.depth, isRepeated: true };
          });
        }
        subCells[depth] = {
          text: `${text} Total`,
          raw: node.label,
          fieldId,
          depth,
          isSubtotalLabel: true
        };
        flat.push({ kind: 'subtotal-bottom', node, depth, key: `${key}::total`, isOpen: false, hasKids: false, labelCells: subCells });
      }
    };

    data.rowGroups.forEach((group: any) => flattenTabular(group, 0, []));
    return flat;
  }, [data.rowGroups, expanded, config.showNullGroups, sheetLayout, subtotalsPosition, showRowSubtotals, rowFields, labelColCount, valuesInRows, rowValuesIndex, formatRowLabel]);

  // Compute per-metric visual ranges (Data Bars / Heatmap) across visible leaf cells
  const visualRanges = useMemo<Map<string, MetricVisualRange> | null>(() => {
    const activeVisuals = new Map<string, CellVisual>();
    for (const v of (config?.values || [])) {
      if (v.visual && v.visual !== 'none') {
        activeVisuals.set(toMetricKey(v), v.visual);
      }
    }
    if (activeVisuals.size === 0) return null;

    const ranges = new Map<string, MetricVisualRange>();
    activeVisuals.forEach((visual, key) => {
      ranges.set(key, { visual, min: Infinity, max: -Infinity, maxAbs: 0 });
    });

    for (const row of flattenedRows) {
      if (row.kind !== 'node' || row.hasKids || !row.node.values) continue;
      const rowMetric = valuesInRows && rowValuesIndex >= 0 && row.node.path?.length > rowValuesIndex
        ? row.node.path[rowValuesIndex]
        : null;
      for (const leaf of leafColumns) {
        if (leaf.isSubtotal || leaf.isGrandTotal) continue;
        const metricKey = rowMetric || leaf.metric;
        const entry = metricKey ? ranges.get(metricKey) : undefined;
        if (!entry) continue;
        const raw = row.node.values[leaf.valueIndex];
        const num = typeof raw === 'number' ? raw : typeof raw === 'bigint' ? Number(raw) : Number(raw);
        if (!Number.isFinite(num)) continue;
        if (num < entry.min) entry.min = num;
        if (num > entry.max) entry.max = num;
        const abs = Math.abs(num);
        if (abs > entry.maxAbs) entry.maxAbs = abs;
      }
    }
    return ranges;
  }, [config?.values, flattenedRows, leafColumns, valuesInRows, rowValuesIndex]);

  // When values in rows: grandTotal is array of {metric, values} objects
  // When values in columns: grandTotal is simple array of values
  const isMultiMetricGrandTotal = Array.isArray(data.grandTotal) &&
    data.grandTotal.length > 0 &&
    data.grandTotal[0]?.metric;

  const grandTotalRowCount = showGrandTotalRow && data.grandTotal
    ? (isMultiMetricGrandTotal ? data.grandTotal.length : 1)
    : 0;

  const hasRealRows = rowFields && rowFields.length > 0 && rowFields.some(f => f !== SIGMA_VALUES_ID);
  const hasRealCols = data.columnConfig.colFields && data.columnConfig.colFields.length > 0 && data.columnConfig.colFields.some((f: string) => f !== SIGMA_VALUES_ID);
  const isJustValues = !hasRealRows && !hasRealCols && data.grandTotal;
  const usePinnedFooter = pinGrandTotal && showGrandTotalRow && Boolean(data.grandTotal) && !isJustValues;

  // Set up virtualizer - include Grand Total row(s) in tbody only when NOT pinned in tfoot
  const rowVirtualizer = useVirtualizer({
    count: flattenedRows.length + (usePinnedFooter ? 0 : grandTotalRowCount),
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10
  });

  // Lookup cell values for rectangular selection stats & clipboard copy
  const getSelectionCell = useCallback((rowIdx: number, colIdx: number) => {
    const leaf = leafColumns[colIdx];
    if (!leaf) return { raw: null, formatted: '' };

    if (rowIdx >= flattenedRows.length) {
      const gtIdx = rowIdx - flattenedRows.length;
      if (isMultiMetricGrandTotal && data.grandTotal?.[gtIdx]) {
        const gtRow = data.grandTotal[gtIdx];
        const raw = gtRow.values?.[leaf.valueIndex];
        return { raw, formatted: formatValue(raw, gtRow.metric) };
      }
      if (!isMultiMetricGrandTotal && gtIdx === 0 && Array.isArray(data.grandTotal)) {
        const raw = data.grandTotal[leaf.valueIndex];
        return { raw, formatted: formatValue(raw, leaf.metric) };
      }
      return { raw: null, formatted: '' };
    }

    const row = flattenedRows[rowIdx];
    if (!row) return { raw: null, formatted: '' };
    const { node, hasKids, isOpen, kind } = row;
    const rowMetric = valuesInRows && rowValuesIndex >= 0 && node.path?.length > rowValuesIndex
      ? node.path[rowValuesIndex]
      : null;

    let vals = node.values;
    if (kind === 'subtotal-bottom') {
      vals = showRowSubtotals ? node.subtotals : null;
    } else if (node.subtotals && hasKids) {
      vals = (subtotalsPosition === 'bottom' && isOpen && sheetLayout.form !== 'tabular')
        ? null
        : (showRowSubtotals ? node.subtotals : null);
    }
    const raw = vals?.[leaf.valueIndex];
    return { raw, formatted: formatValue(raw, rowMetric || leaf.metric) };
  }, [flattenedRows, leafColumns, data.grandTotal, isMultiMetricGrandTotal, formatValue, valuesInRows, rowValuesIndex, showRowSubtotals, subtotalsPosition, sheetLayout.form]);

  const selection = useTableSelection(
    getSelectionCell,
    flattenedRows.length + grandTotalRowCount,
    leafColumns.length
  );

  // Quick label filtering helpers (Keep only / Exclude)
  const handleKeepOnly = useCallback((fieldId: string, rawValue: unknown) => {
    if (rawValue === null || rawValue === undefined || rawValue === '' || rawValue === '(null)') {
      handleApplyFilter({ field: fieldId, type: 'null', isNot: false });
      return;
    }
    handleApplyFilter({ field: fieldId, type: 'one_of', selectedValues: [rawValue as PrimitiveValue], isNot: false });
  }, [handleApplyFilter]);

  const handleExclude = useCallback((fieldId: string, rawValue: unknown) => {
    if (rawValue === null || rawValue === undefined || rawValue === '' || rawValue === '(null)') {
      handleApplyFilter({ field: fieldId, type: 'null', isNot: true });
      return;
    }
    const existing: Filter | undefined = (config.filters || []).find((f: Filter) => f.field === fieldId);
    if (existing?.type === 'one_of' && existing.isNot && Array.isArray(existing.selectedValues)) {
      const next = existing.selectedValues.some(v => String(v) === String(rawValue))
        ? existing.selectedValues
        : [...existing.selectedValues, rawValue as PrimitiveValue];
      handleApplyFilter({ field: fieldId, type: 'one_of', selectedValues: next, isNot: true });
      return;
    }
    if (existing?.type === 'one_of' && !existing.isNot && Array.isArray(existing.selectedValues) && existing.selectedValues.length > 1) {
      const next = existing.selectedValues.filter(v => String(v) !== String(rawValue));
      if (next.length > 0) {
        handleApplyFilter({ field: fieldId, type: 'one_of', selectedValues: next, isNot: false });
        return;
      }
    }
    handleApplyFilter({ field: fieldId, type: 'one_of', selectedValues: [rawValue as PrimitiveValue], isNot: true });
  }, [config.filters, handleApplyFilter]);

  const statNumberFmt = useMemo(
    () => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }),
    [locale]
  );

  const renderGrandTotalRows = (isPinned: boolean, virtualTransform?: (gtIdx: number) => number) => {
    if (!showGrandTotalRow || !data.grandTotal) return null;

    if (isMultiMetricGrandTotal) {
      return data.grandTotal.map((gtRow: any, gtIdx: number) => {
        const rowIdx = flattenedRows.length + gtIdx;
        const bottomOffset = isPinned ? (data.grandTotal.length - 1 - gtIdx) * ROW_HEIGHT : 0;
        return (
          <tr
            key={`grand-total-${gtRow.metric}`}
            className={isPinned ? 'pp-pinned-grand-total' : undefined}
            style={{
              ...styles.grandTotalRow,
              height: `${ROW_HEIGHT}px`,
              ...(isPinned
                ? { position: 'sticky', bottom: `${bottomOffset}px`, zIndex: 90 }
                : { transform: `translateY(${virtualTransform?.(gtIdx) ?? 0}px)` })
            }}
          >
            <td colSpan={labelColCount} style={{ ...styles.groupLabel, background: 'var(--surface-emphasis)', fontWeight: '600', ...(isPinned ? { boxShadow: 'inset 1px 0 0 0 var(--border-color-light), inset 0 1px 0 0 var(--border-color-medium), inset -1px 0 0 0 var(--border-color-medium)' } : {}) }}>
              <span style={styles.groupText}>Grand Total - {gtRow.metricLabel}</span>
            </td>
            {renderCells(
              gtRow.values,
              leafColumns,
              styles,
              formatValue,
              gtRow.metric,
              { groupLabel: 'Grand Total' },
              rowFields,
              colFields,
              onDrilldown ? handleCellContextMenu : null,
              {
                rowIdx,
                selectionBounds: selection.bounds,
                onCellMouseDown: selection.handleCellMouseDown,
                onCellMouseEnter: selection.handleCellMouseEnter,
                onCellDoubleClick: onDrilldown ? triggerDrilldown : undefined
              }
            )}
          </tr>
        );
      });
    }

    const rowIdx = flattenedRows.length;
    return (
      <tr
        key="grand-total"
        className={isPinned ? 'pp-pinned-grand-total' : undefined}
        style={{
          ...styles.grandTotalRow,
          height: `${ROW_HEIGHT}px`,
          ...(isPinned
            ? { position: 'sticky', bottom: 0, zIndex: 90 }
            : { transform: `translateY(${virtualTransform?.(0) ?? 0}px)` })
        }}
      >
        <td colSpan={labelColCount} style={{ ...styles.groupLabel, background: 'var(--surface-emphasis)', fontWeight: '600', ...(isPinned ? { boxShadow: 'inset 1px 0 0 0 var(--border-color-light), inset 0 1px 0 0 var(--border-color-medium), inset -1px 0 0 0 var(--border-color-medium)' } : {}) }}>
          <span style={styles.groupText}>Grand Total</span>
        </td>
        {renderCells(
          data.grandTotal,
          leafColumns,
          styles,
          formatValue,
          null,
          { groupLabel: 'Grand Total' },
          rowFields,
          colFields,
          onDrilldown ? handleCellContextMenu : null,
          {
            rowIdx,
            selectionBounds: selection.bounds,
            onCellMouseDown: selection.handleCellMouseDown,
            onCellMouseEnter: selection.handleCellMouseEnter,
            onCellDoubleClick: onDrilldown ? triggerDrilldown : undefined
          }
        )}
      </tr>
    );
  };

  return (<div style={styles.container}>
    {/* Top Bar */}
    <PivotDisplayHeader
      data={data}
      cubeResults={cubeResults}
      config={config}
      locale={locale}
      dtypes={dtypes}
      dialect={dialect}
      onOpenSQL={onOpenSQL}
    />

    {/* Stale-while-revalidate hairline loading bar */}
    {isRefreshing && <div className="pp-refresh-bar" role="progressbar" aria-label="Updating pivot table" />}

    {/* Inline active-filter strip */}
    <FilterBar
      filters={config.filters || []}
      config={config}
      availableFields={availableFields}
      onEditFilter={(fieldId, anchorRect) => {
        const isCol = colFields.includes(fieldId);
        setHeaderFieldMenu({
          fieldIds: [fieldId],
          initialFieldId: fieldId,
          axis: isCol ? 'col' : 'row',
          anchorRect
        });
      }}
      onRemoveFilter={handleRemoveFilter}
      onClearAll={() => updateConfig({ filters: [] })}
    />

    <div style={{ padding: '8px', flex: 1, width: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      <ColumnFitNotice collapse={columnCollapse} groupName={group => group.map((m, d) => formatHeaderValue(m, data.columnConfig.colFields[d], dialect, dtypes)).join(' / ')} />
      <div ref={parentRef} style={styles.wrapper}>
        <div style={{ position: 'relative' }}>
          <table style={styles.table}>
          <thead style={{
            display: 'table-header-group',
            ...(stickyHeaders && {
              position: 'sticky',
              top: 0,
              zIndex: 100,
              background: 'var(--surface-bg)'
            })
          }}>
            <ColumnHeaders
              data={data}
              leafColumns={leafColumns}
              rowFields={rowFields || []}
              rowFieldLabels={rowFieldLabels}
              colFieldLabels={colFieldLabels}
              colFieldIds={colFields}
              config={config}
              layout={sheetLayout}
              title={title}
              styles={styles}
              dialect={dialect}
              dtypes={dtypes}
              collapse={columnCollapse}
              onGroupContextMenu={(e, group) => setColumnGroupMenu({ x: e.clientX, y: e.clientY, group })}
              onOpenFieldMenu={(menu) => setHeaderFieldMenu(menu)}
              onColumnMemberContextMenu={(e, info) => {
                setLabelContextMenu({
                  x: e.clientX,
                  y: e.clientY,
                  axis: 'col',
                  fieldId: info.fieldId,
                  rawValue: info.rawValue,
                  displayLabel: info.displayLabel,
                  group: info.group
                });
              }}
            />
          </thead>
          <tbody>
            {isJustValues ? (
              <tr style={styles.grandTotalRow}>
                <td style={styles.groupLabel}><span style={styles.groupText}>Total</span></td>
                {renderCells(data.grandTotal, leafColumns, styles, formatValue, null)}
              </tr>
            ) : (
              <>
                {rowVirtualizer.getVirtualItems().map((virtualRow, index) => {
                  const isGrandTotalRow = virtualRow.index >= flattenedRows.length;
                  const transformOffset = virtualRow.start - (index * ROW_HEIGHT);

                  if (isGrandTotalRow && !usePinnedFooter && showGrandTotalRow && data.grandTotal) {
                    const grandTotalIndex = virtualRow.index - flattenedRows.length;

                    if (isMultiMetricGrandTotal && data.grandTotal[grandTotalIndex]) {
                      const gtRow = data.grandTotal[grandTotalIndex];
                      return (
                        <tr
                          key={`grand-total-${gtRow.metric}`}
                          style={{
                            ...styles.grandTotalRow,
                            height: `${ROW_HEIGHT}px`,
                            transform: `translateY(${transformOffset}px)`
                          }}
                        >
                          <td colSpan={labelColCount} style={{ ...styles.groupLabel, fontWeight: '600' }}>
                            <span style={styles.groupText}>Grand Total - {gtRow.metricLabel}</span>
                          </td>
                          {renderCells(
                            gtRow.values,
                            leafColumns,
                            styles,
                            formatValue,
                            gtRow.metric,
                            { groupLabel: 'Grand Total' },
                            rowFields,
                            colFields,
                            onDrilldown ? handleCellContextMenu : null,
                            {
                              rowIdx: virtualRow.index,
                              selectionBounds: selection.bounds,
                              onCellMouseDown: selection.handleCellMouseDown,
                              onCellMouseEnter: selection.handleCellMouseEnter,
                              onCellDoubleClick: onDrilldown ? triggerDrilldown : undefined
                            }
                          )}
                        </tr>
                      );
                    } else if (!isMultiMetricGrandTotal && grandTotalIndex === 0) {
                      return (
                        <tr
                          key="grand-total"
                          style={{
                            ...styles.grandTotalRow,
                            height: `${ROW_HEIGHT}px`,
                            transform: `translateY(${transformOffset}px)`
                          }}
                        >
                          <td colSpan={labelColCount} style={{ ...styles.groupLabel, fontWeight: '600' }}>
                            <span style={styles.groupText}>Grand Total</span>
                          </td>
                          {renderCells(
                            data.grandTotal,
                            leafColumns,
                            styles,
                            formatValue,
                            null,
                            { groupLabel: 'Grand Total' },
                            rowFields,
                            colFields,
                            onDrilldown ? handleCellContextMenu : null,
                            {
                              rowIdx: virtualRow.index,
                              selectionBounds: selection.bounds,
                              onCellMouseDown: selection.handleCellMouseDown,
                              onCellMouseEnter: selection.handleCellMouseEnter,
                              onCellDoubleClick: onDrilldown ? triggerDrilldown : undefined
                            }
                          )}
                        </tr>
                      );
                    }
                  }

                  const rowData = flattenedRows[virtualRow.index];
                  if (!rowData) return null;
                  const { node, depth, key, kind, labelCells } = rowData;
                  return (
                    <PivotRow
                      key={key}
                      node={node}
                      depth={depth}
                      rowKey={key}
                      rowKind={kind}
                      labelCells={labelCells}
                      layout={sheetLayout}
                      subtotalsPosition={subtotalsPosition}
                      expanded={expanded}
                      toggle={toggle}
                      rowFields={rowFields}
                      formatRowLabel={formatRowLabel}
                      showRowSubtotals={showRowSubtotals}
                      styles={styles}
                      leafColumns={leafColumns}
                      formatValue={formatValue}
                      virtualStart={transformOffset}
                      rowHeight={ROW_HEIGHT}
                      colFields={colFields}
                      rowIdx={virtualRow.index}
                      selectionBounds={selection.bounds}
                      onCellMouseDown={selection.handleCellMouseDown}
                      onCellMouseEnter={selection.handleCellMouseEnter}
                      onCellContextMenu={onDrilldown ? handleCellContextMenu : null}
                      onCellDoubleClick={onDrilldown ? triggerDrilldown : null}
                      onChevronContextMenu={handleChevronContextMenu}
                      onLabelContextMenu={(e, info) => {
                        setLabelContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          axis: 'row',
                          fieldId: info.fieldId,
                          rawValue: info.rawValue,
                          displayLabel: info.displayLabel,
                          depth: info.depth,
                          hasKids: info.hasKids
                        });
                      }}
                      visualRanges={visualRanges}
                    />
                  );
                })}

                {/* Spacer row to extend table height for virtualized scrolling */}
                <tr style={{
                  height: `${Math.max(0, rowVirtualizer.getTotalSize() - (rowVirtualizer.getVirtualItems().length * ROW_HEIGHT))}px`,
                  visibility: 'hidden',
                  pointerEvents: 'none'
                }}>
                  <td colSpan={leafColumns.length + labelColCount}></td>
                </tr>

                {/* Pinned Grand Total row(s) — stay in tbody for DOM parity while sticking to viewport bottom */}
                {usePinnedFooter && renderGrandTotalRows(true)}
              </>
            )}
          </tbody>
          </table>
        </div>
      </div>
    </div>

    {/* Excel-style Selection Status Bar */}
    {selection.bounds && selection.stats && (selection.stats.cells > 1 || selection.stats.numbers > 0) && (
      <div className="pp-status-bar" role="status" aria-label="Selection summary">
        <div className="pp-status-bar__stats">
          <span>Count: <strong>{selection.stats.count}</strong></span>
          {selection.stats.numbers > 0 && (
            <>
              <span>Sum: <strong>{statNumberFmt.format(selection.stats.sum)}</strong></span>
              {selection.stats.average !== null && (
                <span>Avg: <strong>{statNumberFmt.format(selection.stats.average)}</strong></span>
              )}
              {selection.stats.min !== null && selection.stats.numbers > 1 && (
                <span>Min: <strong>{statNumberFmt.format(selection.stats.min)}</strong></span>
              )}
              {selection.stats.max !== null && selection.stats.numbers > 1 && (
                <span>Max: <strong>{statNumberFmt.format(selection.stats.max)}</strong></span>
              )}
            </>
          )}
        </div>
        <div className="pp-status-bar__actions">
          <button
            type="button"
            className="pp-btn pp-btn--quiet pp-btn--sm"
            style={{ height: '20px', padding: '0 6px', fontSize: 'var(--text-xs)' }}
            onClick={() => void selection.copySelection()}
            title="Copy selected range as HTML table & TSV (⌘C / Ctrl+C)"
          >
            <Icon name="copy" style={{ width: 12, height: 12 }} />
            {selection.copiedNotice ? 'Copied!' : 'Copy'}
          </button>
          <button
            type="button"
            className="pp-icon-btn pp-icon-btn--sm"
            aria-label="Clear cell selection"
            title="Clear selection (Esc)"
            onClick={selection.clearSelection}
          >
            <Icon name="x" style={{ width: 11, height: 11 }} />
          </button>
        </div>
      </div>
    )}

    {/* Header Field Filter & Sort Menu */}
    {headerFieldMenu && (
      <HeaderFieldMenu
        fieldIds={headerFieldMenu.fieldIds}
        initialFieldId={headerFieldMenu.initialFieldId}
        axis={headerFieldMenu.axis}
        anchorRect={headerFieldMenu.anchorRect}
        config={config}
        availableFields={availableFields}
        cubeResults={cubeResults}
        dataEngine={dataEngine}
        onClose={() => setHeaderFieldMenu(null)}
      />
    )}

    {/* Row/Column Label Right-Click Menu (Keep Only / Exclude / Expand) */}
    {labelContextMenu && (
      <LabelContextMenu
        x={labelContextMenu.x}
        y={labelContextMenu.y}
        fieldLabel={fieldDisplayName(labelContextMenu.fieldId, config, availableFields)}
        itemLabel={labelContextMenu.displayLabel}
        hasFilter={(config.filters || []).some((f: Filter) => f.field === labelContextMenu.fieldId)}
        hasChildren={Boolean(labelContextMenu.hasKids || labelContextMenu.group)}
        onKeepOnly={() => handleKeepOnly(labelContextMenu.fieldId, labelContextMenu.rawValue)}
        onExclude={() => handleExclude(labelContextMenu.fieldId, labelContextMenu.rawValue)}
        onClearFilter={() => handleRemoveFilter(labelContextMenu.fieldId)}
        onExpandLevel={labelContextMenu.axis === 'row' && labelContextMenu.depth !== undefined
          ? () => unfoldLevel(labelContextMenu.depth!)
          : labelContextMenu.group
            ? () => columnCollapse.unfoldLevel(labelContextMenu.group!.length)
            : undefined}
        onCollapseLevel={labelContextMenu.axis === 'row' && labelContextMenu.depth !== undefined
          ? () => foldLevel(labelContextMenu.depth!)
          : labelContextMenu.group
            ? () => columnCollapse.foldLevel(labelContextMenu.group!.length)
            : undefined}
        onExpandAll={labelContextMenu.axis === 'row' ? unfoldAll : columnCollapse.unfoldAll}
        onCollapseAll={labelContextMenu.axis === 'row' ? foldAll : columnCollapse.foldAll}
        onClose={() => setLabelContextMenu(null)}
      />
    )}

    {/* Cell Context Menu */}
    {cellContextMenu && (
      <ContextMenu
        x={cellContextMenu.x}
        y={cellContextMenu.y}
        onClose={closeCellContextMenu}
        onDrilldown={handleDrilldown}
      />
    )}

    {/* Chevron Context Menu */}
    {chevronContextMenu && (
      <ChevronContextMenu
        x={chevronContextMenu.x}
        y={chevronContextMenu.y}
        onClose={closeChevronContextMenu}
        onFoldLevel={() => foldLevel(chevronContextMenu.depth)}
        onUnfoldLevel={() => unfoldLevel(chevronContextMenu.depth)}
        onFoldAll={foldAll}
        onUnfoldAll={unfoldAll}
        levelName={chevronContextMenu.fieldName || `Level ${chevronContextMenu.depth + 1}`}
      />
    )}
    {columnGroupMenu && (
      <ChevronContextMenu
        x={columnGroupMenu.x}
        y={columnGroupMenu.y}
        onClose={() => setColumnGroupMenu(null)}
        onFoldLevel={() => columnCollapse.foldLevel(columnGroupMenu.group.length)}
        onUnfoldLevel={() => columnCollapse.unfoldLevel(columnGroupMenu.group.length)}
        onFoldAll={columnCollapse.foldAll}
        onUnfoldAll={columnCollapse.unfoldAll}
        levelName={fieldDisplayName(data.columnConfig.colFields[columnGroupMenu.group.length - 1], config, availableFields)}
      />
    )}
  </div>);
}

/** Why column groups show folded that the user did not collapse, or why one did not open. */
export function ColumnFitNotice({ collapse, groupName }: { collapse: ColumnCollapse; groupName: (group: unknown[]) => string }) {
  const { autoCollapsed, refused, limit } = collapse;
  if (!refused && autoCollapsed.length === 0) return null;
  const folded = autoCollapsed.length === 1 ? '1 column group' : `${autoCollapsed.length} column groups`;
  return (
    <div role="status" style={styles.notice}>
      {refused
        ? `${groupName(refused)} cannot open: the table would have more than ${limit} columns. Collapse another column group first.`
        : `${folded} collapsed to fit the ${limit}-column limit. Expand them one at a time.`}
    </div>
  );
}

export default PivotDisplay;
