import React from 'react';
import { SIGMA_VALUES_ID, type SortConfig } from '../../domain/models/types';
import { usePivotStore } from '../../application/state/store';
import { columnPathKey } from '../../application/utils/cubeIndex';
import { showValuesAsShortLabel } from '../../domain/pivot/showValuesAs';
import { toMetricKey } from '../../domain/pivot/utils';
import type { RowLayout } from '../../application/utils/export';
import { Icon } from '../shared/Icon';

/**
 * Format a column header value based on field type
 */
export function formatHeaderValue(value, field, dialect, dtypes) {
  if (value === null || value === undefined || value === '') return '(Blank)';
  if (typeof value === 'boolean') return String(value);

  // Look up typeName from dtypes mapping, keyed by field name
  const fieldName = typeof field === 'string' ? field : (field?.id || field?.name);
  if (fieldName && dtypes && dtypes[fieldName] !== undefined && dialect && dialect.toDisplay) {
    const fieldTypeName = dtypes[fieldName];
    const formatted = dialect.toDisplay(value, fieldTypeName);
    return String(formatted);
  }

  // Fallback: convert to string
  const str = String(value);

  // Remove quotes from large DECIMAL values (e.g., "17604449022020080021205" -> 17604449022020080021205)
  if (str.startsWith('"') && str.endsWith('"')) {
    return str.slice(1, -1);
  }

  return str;
}

/**
 * The sort a click on a leaf header applies: descending, then ascending, then
 * off. With Σ Values in rows a leaf has no metric of its own, so it sorts by
 * the value already chosen in the Sort menu, or else the first value.
 */
function nextSortForLeaf(leaf, sortConfig: SortConfig, valueFields: string[]): SortConfig {
  const valueKey = leaf.metric ?? sortConfig.valueKey ?? valueFields[0] ?? null;
  const columnPath = leaf.columnPath?.length ? leaf.columnPath : undefined;
  const preserved: Partial<SortConfig> = {
    ...(sortConfig.rowSorts && Object.keys(sortConfig.rowSorts).length > 0 ? { rowSorts: sortConfig.rowSorts } : {}),
    ...(sortConfig.colSorts && Object.keys(sortConfig.colSorts).length > 0 ? { colSorts: sortConfig.colSorts } : {})
  };
  if (!isSortedBy(leaf, sortConfig)) return { valueKey, direction: 'desc', columnPath, ...preserved };
  if (sortConfig.direction === 'desc') return { valueKey, direction: 'asc', columnPath, ...preserved };
  return { valueKey: null, direction: 'desc', ...preserved };
}

function isSortedBy(leaf, sortConfig: SortConfig): boolean {
  if (!sortConfig.valueKey) return false;
  if (leaf.metric != null && leaf.metric !== sortConfig.valueKey) return false;
  return columnPathKey(leaf.columnPath ?? []) === columnPathKey(sortConfig.columnPath ?? []);
}

/** A header cell; a leaf's cell sorts the rows, a group's cell may carry its chevron. */
function HeaderCell({
  label,
  displayLabel = null,
  style,
  colSpan = 1,
  rowSpan = 1,
  leaf = null,
  columnName = '',
  sortConfig = null,
  onSort = null,
  chevron = null,
  onContextMenu = null
}) {
  const sorted = leaf && isSortedBy(leaf, sortConfig) ? sortConfig.direction : null;
  const name = leaf && [leaf.metric != null && leaf.label, columnName].filter(Boolean).join(', ');
  const shownText = displayLabel ?? label;
  return (
    <th
      style={style}
      colSpan={colSpan}
      rowSpan={rowSpan}
      aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
      onContextMenu={onContextMenu || undefined}
    >
      <div>
        {chevron}
        {leaf ? (
          <button type="button" className="pp-sort-header" aria-label={`Sort by ${name}`} onClick={() => onSort(leaf)}>
            {shownText}
            {sorted && <span aria-hidden="true">{sorted === 'asc' ? ' ↑' : ' ↓'}</span>}
          </button>
        ) : shownText}
      </div>
    </th>
  );
}

/**
 * Column Headers Component
 * Renders the complex hierarchical column headers for the pivot table,
 * supporting Compact (1 row-label column) and Outline/Tabular (one column per row field),
 * plus clickable filter/sort triggers on row and column dimension headers.
 */
export function ColumnHeaders({
  data,
  leafColumns,
  rowFields,
  rowFieldLabels,
  colFieldLabels,
  colFieldIds = [],
  config = {} as any,
  layout = { form: 'compact' } as RowLayout,
  title,
  styles,
  dialect,
  dtypes,
  collapse,
  onGroupContextMenu = null,
  onOpenFieldMenu = null,
  onColumnMemberContextMenu = null
}) {
  const sortConfig = usePivotStore((s) => s.sortConfig);
  const setSort = usePivotStore((s) => s.setSort);
  const setRowFieldSort = usePivotStore((s) => s.setRowFieldSort);

  const onSort = (leaf) => setSort(nextSortForLeaf(leaf, sortConfig, data.columnConfig.valueFields || []));
  const formatMember = (member, d) => formatHeaderValue(member, data.columnConfig.colFields[d], dialect, dtypes);
  const columnName = (leaf) => leaf.columnPath?.length
    ? leaf.columnPath.map(formatMember).join(' / ')
    : leaf.isGrandTotal ? 'Grand Total' : '';

  // Map metric key -> Show Values As short suffix for display in metric headers
  const metricSuffixByKey = new Map<string, string>();
  if (config?.values) {
    for (const v of config.values) {
      const suf = showValuesAsShortLabel(v.showAs);
      if (suf) metricSuffixByKey.set(toMetricKey(v), suf);
    }
  }

  const formatMetricHeader = (label: string, metricKey?: string | null) => {
    if (!metricKey) return label;
    const suf = metricSuffixByKey.get(metricKey);
    return suf ? `${label} (${suf})` : label;
  };

  const activeFilters = new Set<string>((config?.filters || []).map((f: any) => f.field));

  // Laid out from the data, not the config: a new config shows the previous data until its results arrive.
  // When values are in rows, we don't need an extra row for metric names
  const { colFields: dimFields, valuesIndex, valuesInRows } = data.columnConfig;
  const numHeaderRows = valuesInRows
    ? Math.max(dimFields.length, 1)  // Just dimension rows
    : Math.max(dimFields.length + 1, 1);  // Dimensions + metric row
  // The header row of the metric names; column fields after Σ Values sit one row lower
  const metricRow = valuesIndex >= 0 ? valuesIndex : dimFields.length;
  const rowOfDim = (d) => (valuesInRows || d < metricRow ? d : d + 1);

  const headerRows = [];
  for (let rowIdx = 0; rowIdx < numHeaderRows; rowIdx++) {
    headerRows.push([]);
  }

  const entriesOf = (leaf) => {
    const path = leaf.columnPath ?? leaf.path ?? [];
    const entries = path.map((member, d) => ({
      row: rowOfDim(d),
      dim: d,
      value: member,
      dims: path.slice(0, d + 1),
      metric: !valuesInRows && d >= metricRow ? leaf.metric : null,
      group: d + 1 < dimFields.length ? path.slice(0, d + 1) : null
    }));
    if (!valuesInRows) {
      entries.push({ row: metricRow, value: leaf.label || leaf.metric, dims: path.slice(0, metricRow), metric: leaf.metric, group: null, fixedLabel: true, isMetricHeader: true });
    }
    return entries.sort((a, b) => a.row - b.row);
  };
  const mergeKeyOf = (entry, suffix = '') => `${columnPathKey(entry.dims)}|${entry.metric ?? ''}${suffix}`;

  leafColumns.forEach((leaf) => {
    if (leaf.isGrandTotal) {
      if (valuesInRows || numHeaderRows === 1) {
        headerRows[0].push({ value: leaf.label || leaf.value || 'Total', rowSpan: numHeaderRows, isGrandTotal: true, fixedLabel: true, isMetricHeader: !valuesInRows, leaf });
      } else {
        for (let r = 0; r < numHeaderRows - 1; r++) {
          headerRows[r].push({ value: 'Grand Total', mergeKey: 'grand-total', isGrandTotal: true, fixedLabel: true });
        }
        headerRows[numHeaderRows - 1].push({ value: leaf.label || leaf.metric, isGrandTotal: true, fixedLabel: true, isMetricHeader: true, leaf });
      }
      return;
    }

    const entries = entriesOf(leaf);
    entries.forEach((entry, i) => {
      const isLast = i === entries.length - 1;
      const nextRow = isLast ? numHeaderRows : entries[i + 1].row;
      const subtotalBelow = leaf.isSubtotal && nextRow > entry.row + 1;
      const isLeafCell = isLast && !subtotalBelow;
      headerRows[entry.row].push({
        value: entry.value,
        dim: entry.dim,
        // A collapsed group's cells stretch over the rows its hidden members had
        rowSpan: leaf.isCollapsed ? nextRow - entry.row : 1,
        mergeKey: isLeafCell ? null : mergeKeyOf(entry),
        group: entry.group,
        fixedLabel: entry.fixedLabel,
        isMetricHeader: entry.isMetricHeader,
        metricKey: entry.metric,
        ...(isLeafCell && { leaf })
      });
      // A subtotal names itself in the rows its members would take
      if (subtotalBelow) {
        headerRows[entry.row + 1].push({
          value: 'Subtotal',
          rowSpan: nextRow - entry.row - 1,
          isSubtotal: true,
          fixedLabel: true,
          mergeKey: isLast ? null : mergeKeyOf(entry, '|subtotal'),
          ...(isLast && { leaf })
        });
      }
    });
  });

  // Neighbouring cells of one group (same path) merge into one spanning cell
  const mergedRows = headerRows.map(row => {
    const merged = [];
    row.forEach(cell => {
      const rowSpan = cell.rowSpan ?? 1;
      const last = merged[merged.length - 1];
      if (cell.mergeKey && last?.mergeKey === cell.mergeKey && last.rowSpan === rowSpan) {
        last.colSpan += 1;
      } else {
        merged.push({ ...cell, colSpan: 1, rowSpan });
      }
    });
    return merged;
  });

  const isMultiColRows = layout.form !== 'compact' && rowFields && rowFields.length > 0;
  const realRowFieldIds = (rowFields || []).filter(f => f !== SIGMA_VALUES_ID);
  const realColFields = colFieldIds
    .map((id, idx) => ({ id, label: colFieldLabels[idx] || id }))
    .filter(c => Boolean(c.id && c.id !== SIGMA_VALUES_ID));
  const showMultiColColumnBar = isMultiColRows && realColFields.length > 0;
  const totalHeaderRowSpan = numHeaderRows + (showMultiColColumnBar ? 1 : 0);

  // Cycle label sort A->Z -> Z->A -> off when clicking a dedicated row field header name
  const cycleRowLabelSort = (fieldId: string) => {
    const cur = sortConfig.rowSorts?.[fieldId];
    if (!cur || cur.mode !== 'label') {
      setRowFieldSort(fieldId, { mode: 'label', direction: 'asc' });
    } else if (cur.direction === 'asc') {
      setRowFieldSort(fieldId, { mode: 'label', direction: 'desc' });
    } else {
      setRowFieldSort(fieldId, null);
    }
  };

  const renderColFieldSlot = (idx: number, showLeftDivider = true) => {
    const fieldId = colFieldIds[idx] || '';
    const isReal = Boolean(fieldId && fieldId !== SIGMA_VALUES_ID);
    const fieldLabel = isReal ? (colFieldLabels[idx] || '') : '';
    const isFiltered = isReal && activeFilters.has(fieldId);
    const colSort = isReal ? sortConfig.colSorts?.[fieldId] : undefined;
    const isActive = isFiltered || Boolean(colSort);

    return (
      <div key={idx} style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: '3px',
        ...(showLeftDivider && fieldLabel ? { borderLeft: '1px solid var(--border-color-light)', paddingLeft: '8px' } : {})
      }}>
        {fieldLabel && (
          <>
            <div style={{ ...styles.rowFieldsHierarchy, borderTop: 'none', paddingTop: 0 }} title={fieldLabel}>
              {fieldLabel}
            </div>
            {isReal && onOpenFieldMenu && (
              <button
                type="button"
                className={`pp-hdr-trigger${isActive ? ' is-active' : ''}`}
                aria-label={`Sort and filter ${fieldLabel}`}
                title={`Sort & filter ${fieldLabel}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenFieldMenu({
                    fieldIds: [fieldId],
                    initialFieldId: fieldId,
                    axis: 'col',
                    anchorRect: e.currentTarget.getBoundingClientRect()
                  });
                }}
              >
                <Icon name={isFiltered ? 'filter' : 'chevron-down'} style={{ width: 11, height: 11 }} />
              </button>
            )}
          </>
        )}
      </div>
    );
  };

  const renderRowHeaderCells = () => {
    if (!isMultiColRows) {
      const anyRowActive = realRowFieldIds.some(fid => activeFilters.has(fid) || Boolean(sortConfig.rowSorts?.[fid]));
      const anyRowFiltered = realRowFieldIds.some(fid => activeFilters.has(fid));
      return (
        <th style={{ ...styles.headerCell, ...styles.rowLabelHeader }} rowSpan={numHeaderRows}>
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'auto 1fr',
            gridTemplateRows: `repeat(${numHeaderRows}, 1fr)`,
            gap: '8px',
            height: '100%'
          }}>
            {/* Left column: Spans all rows, flex inside for title top + row fields bottom */}
            <div style={{
              gridRow: '1 / -1',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: title ? 'space-between' : 'flex-end'
            }}>
              {title && <span style={styles.rowLabelsTitle}>{title}</span>}
              {rowFields && rowFields.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <div style={{ ...styles.rowFieldsHierarchy, borderTop: 'none', paddingTop: 0 }} title={rowFieldLabels.join(' \\ ')}>
                    {rowFieldLabels.join(' \\ ')}
                  </div>
                  {realRowFieldIds.length > 0 && onOpenFieldMenu && (
                    <button
                      type="button"
                      className={`pp-hdr-trigger${anyRowActive ? ' is-active' : ''}`}
                      aria-label={`Sort and filter ${rowFieldLabels.join(', ')}`}
                      title="Sort & filter row labels"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenFieldMenu({
                          fieldIds: realRowFieldIds,
                          initialFieldId: realRowFieldIds[0],
                          axis: 'row',
                          anchorRect: e.currentTarget.getBoundingClientRect()
                        });
                      }}
                    >
                      <Icon name={anyRowFiltered ? 'filter' : 'chevron-down'} style={{ width: 11, height: 11 }} />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Right column: Column fields, one per grid row */}
            {Array.from({ length: numHeaderRows }).map((_, idx) => renderColFieldSlot(idx))}
          </div>
        </th>
      );
    }

    // Outline / Tabular: one clean dedicated header <th> per row field (no column labels mixed inside!)
    return rowFields.map((fieldId, idx) => {
      const label = rowFieldLabels[idx] || fieldId;
      const isLastRowCol = idx === rowFields.length - 1;
      const isSigma = fieldId === SIGMA_VALUES_ID;
      const fieldSort = !isSigma ? sortConfig.rowSorts?.[fieldId] : undefined;
      const isFiltered = !isSigma && activeFilters.has(fieldId);
      const isActive = isFiltered || Boolean(fieldSort);
      const thStyle: React.CSSProperties = {
        ...styles.headerCell,
        ...styles.rowLabelHeader,
        minWidth: '120px',
        verticalAlign: 'bottom',
        boxShadow: isLastRowCol
          ? styles.rowLabelHeader.boxShadow
          : 'inset 1px 0 0 0 var(--border-color-light), inset 0 1px 0 0 var(--border-color-light), inset 0 -1px 0 0 var(--border-color-medium)'
      };

      const fieldControl = (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px', width: '100%' }}>
          {!isSigma ? (
            <button
              type="button"
              className="pp-sort-header"
              style={{ fontWeight: 600, fontSize: 'var(--text-sm)', textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}
              title={`Click to sort ${label} by label`}
              aria-label={`Sort ${label} by label`}
              onClick={() => cycleRowLabelSort(fieldId)}
            >
              {label}
              {fieldSort && (
                <span aria-hidden="true" style={{ color: 'var(--color-accent)', marginLeft: '3px' }}>
                  {fieldSort.direction === 'asc' ? '↑' : '↓'}
                </span>
              )}
            </button>
          ) : (
            <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{label}</span>
          )}
          {!isSigma && onOpenFieldMenu && (
            <button
              type="button"
              className={`pp-hdr-trigger${isActive ? ' is-active' : ''}`}
              aria-label={`Sort and filter ${label}`}
              title={`Sort & filter ${label}`}
              onClick={(e) => {
                e.stopPropagation();
                onOpenFieldMenu({
                  fieldIds: [fieldId],
                  initialFieldId: fieldId,
                  axis: 'row',
                  anchorRect: e.currentTarget.getBoundingClientRect()
                });
              }}
            >
              <Icon name={isFiltered ? 'filter' : 'chevron-down'} style={{ width: 11, height: 11 }} />
            </button>
          )}
        </div>
      );

      return (
        <th
          key={`row-hdr-${fieldId}-${idx}`}
          style={thStyle}
          rowSpan={totalHeaderRowSpan}
          aria-sort={fieldSort?.mode === 'label' ? (fieldSort.direction === 'asc' ? 'ascending' : 'descending') : undefined}
        >
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: title && idx === 0 ? 'space-between' : 'flex-end', height: '100%' }}>
            {title && idx === 0 && <span style={styles.rowLabelsTitle}>{title}</span>}
            {fieldControl}
          </div>
        </th>
      );
    });
  };

  return (
    <>
      {showMultiColColumnBar && (
        <tr key="col-fields-bar" style={styles.headerRow}>
          {renderRowHeaderCells()}
          <th
            colSpan={Math.max(1, leafColumns.length)}
            style={{
              ...styles.headerCell,
              textAlign: 'left',
              background: 'var(--surface-subtle)',
              padding: '3px 8px',
              fontWeight: 500
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {realColFields.map((cf, i) => {
                const isFiltered = activeFilters.has(cf.id);
                const colSort = sortConfig.colSorts?.[cf.id];
                const isActive = isFiltered || Boolean(colSort);
                return (
                  <React.Fragment key={cf.id}>
                    {i > 0 && <span style={{ color: 'var(--text-disabled)', fontSize: 'var(--text-xs)' }}>/</span>}
                    <button
                      type="button"
                      className={`pp-col-field-pill${isActive ? ' is-active' : ''}`}
                      aria-label={`Sort and filter ${cf.label}`}
                      title={`Sort & filter ${cf.label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenFieldMenu?.({
                          fieldIds: [cf.id],
                          initialFieldId: cf.id,
                          axis: 'col',
                          anchorRect: e.currentTarget.getBoundingClientRect()
                        });
                      }}
                    >
                      <span>{cf.label}</span>
                      {colSort && (
                        <span aria-hidden="true" style={{ color: 'var(--color-accent)' }}>
                          {colSort.direction === 'asc' ? '↑' : '↓'}
                        </span>
                      )}
                      <Icon name={isFiltered ? 'filter' : 'chevron-down'} style={{ width: 11, height: 11 }} />
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </th>
        </tr>
      )}
      {mergedRows.map((mergedRow, rowIdx) => {
        const isFirstRow = rowIdx === 0;
        return (
          <tr key={rowIdx} style={styles.headerRow}>
            {isFirstRow && !showMultiColColumnBar && renderRowHeaderCells()}
            {mergedRow.map((h, i) => {
              let headerStyle = h.isGrandTotal ? { ...styles.headerCell, ...styles.grandTotalHeader} :
                                h.isSubtotal ? { ...styles.headerCell, ...styles.subtotalHeader } :
                                { ...styles.headerCell, ...styles.mainHeader };

              // Add bold bottom border to headers that reach the last row
              if (rowIdx + (h.rowSpan || 1) === mergedRows.length) {
                headerStyle = {
                  ...headerStyle,
                  boxShadow: 'inset 1px 0 0 0 var(--border-color-light), inset 0 1px 0 0 var(--border-color-light), inset 0 -1px 0 0 var(--border-color-medium)'
                };
              }

              const label = h.fixedLabel ? h.value : formatMember(h.value, h.dim);
              const displayLabel = h.isMetricHeader
                ? formatMetricHeader(label, h.leaf?.metric ?? h.metricKey)
                : label;
              const group = h.group && collapse.canCollapse(h.group) ? h.group : null;
              const groupCollapsed = group && collapse.isCollapsed(group);
              const chevron = group && (
                <button
                  type="button"
                  className="pp-expand-btn"
                  style={styles.expandButton}
                  aria-expanded={!groupCollapsed}
                  aria-label={`${groupCollapsed ? 'Expand' : 'Collapse'} ${label}`}
                  onClick={() => collapse.toggle(group)}
                  onContextMenu={(e) => {
                    if (!onGroupContextMenu) return;
                    e.preventDefault();
                    e.stopPropagation();
                    onGroupContextMenu(e, group);
                  }}
                >
                  <Icon name={groupCollapsed ? 'chevron-right' : 'chevron-down'} style={{ pointerEvents: 'none' }} />
                </button>
              );

              const colFieldId = !h.fixedLabel && typeof h.dim === 'number' ? dimFields[h.dim] : null;
              const handleColMemberContextMenu = colFieldId && onColumnMemberContextMenu
                ? (e: React.MouseEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onColumnMemberContextMenu(e, {
                      fieldId: colFieldId,
                      rawValue: h.value,
                      displayLabel: label,
                      group
                    });
                  }
                : null;

              return (
                <HeaderCell
                  key={`${rowIdx}-${i}`}
                  label={label}
                  displayLabel={displayLabel}
                  style={headerStyle}
                  colSpan={h.colSpan}
                  rowSpan={h.rowSpan}
                  leaf={h.leaf ?? null}
                  columnName={h.leaf ? columnName(h.leaf) : ''}
                  sortConfig={sortConfig}
                  onSort={onSort}
                  chevron={chevron}
                  onContextMenu={handleColMemberContextMenu}
                />
              );
            })}
          </tr>
        );
      })}
    </>
  );
}
