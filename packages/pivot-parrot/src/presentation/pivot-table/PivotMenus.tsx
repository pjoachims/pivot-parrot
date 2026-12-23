import React from 'react';
import { toMetricKey, toMetricLabel } from '../../domain/pivot/utils';
import { fieldDisplayName } from '../../domain/field/fieldDisplayName';
import { SIGMA_VALUES_ID, type FieldSort, type SortConfig } from '../../domain/models/types';

/**
 * Sort Menu - Global value sort plus per-field label/value sorting for row and column dimensions.
 */
export function SortMenu({
  data,
  config,
  sortConfig,
  onSortChange,
  availableFields = []
}: {
  data: any;
  config: any;
  sortConfig: SortConfig;
  onSortChange: (next: SortConfig) => void;
  availableFields?: any[];
}) {
  const withPreservedFieldSorts = (base: SortConfig): SortConfig => ({
    ...base,
    ...(sortConfig.rowSorts && Object.keys(sortConfig.rowSorts).length > 0 ? { rowSorts: sortConfig.rowSorts } : {}),
    ...(sortConfig.colSorts && Object.keys(sortConfig.colSorts).length > 0 ? { colSorts: sortConfig.colSorts } : {})
  });

  const handleValueChange = (e) => {
    const valueKey = e.target.value;
    onSortChange(withPreservedFieldSorts(valueKey
      ? { valueKey, direction: sortConfig.direction, ...(sortConfig.columnPath ? { columnPath: sortConfig.columnPath } : {}) }
      : { valueKey: null, direction: sortConfig.direction }));
  };

  const handleDirectionChange = (e) => {
    onSortChange(withPreservedFieldSorts({
      valueKey: sortConfig.valueKey,
      direction: e.target.value,
      ...(sortConfig.columnPath ? { columnPath: sortConfig.columnPath } : {})
    }));
  };

  const updateFieldSort = (axis: 'row' | 'col', fieldId: string, encoded: string) => {
    const mapKey = axis === 'row' ? 'rowSorts' : 'colSorts';
    const nextMap: Record<string, FieldSort> = { ...(sortConfig[mapKey] || {}) };
    if (!encoded) {
      delete nextMap[fieldId];
    } else if (encoded === 'label:asc' || encoded === 'label:desc') {
      nextMap[fieldId] = { mode: 'label', direction: encoded === 'label:asc' ? 'asc' : 'desc' };
    } else if (encoded.startsWith('val:')) {
      const [, dir, ...rest] = encoded.split(':');
      nextMap[fieldId] = { mode: 'value', direction: dir === 'asc' ? 'asc' : 'desc', valueKey: rest.join(':') };
    }
    const next: SortConfig = {
      valueKey: sortConfig.valueKey,
      direction: sortConfig.direction,
      ...(sortConfig.columnPath ? { columnPath: sortConfig.columnPath } : {}),
      ...(axis === 'row'
        ? (Object.keys(nextMap).length > 0 ? { rowSorts: nextMap } : {})
        : (sortConfig.rowSorts && Object.keys(sortConfig.rowSorts).length > 0 ? { rowSorts: sortConfig.rowSorts } : {})),
      ...(axis === 'col'
        ? (Object.keys(nextMap).length > 0 ? { colSorts: nextMap } : {})
        : (sortConfig.colSorts && Object.keys(sortConfig.colSorts).length > 0 ? { colSorts: sortConfig.colSorts } : {}))
    };
    onSortChange(next);
  };

  const encodeFieldSort = (fs?: FieldSort): string => {
    if (!fs) return '';
    if (fs.mode === 'label') return `label:${fs.direction}`;
    if (fs.mode === 'value' && fs.valueKey) return `val:${fs.direction}:${fs.valueKey}`;
    return '';
  };

  const columnPath = sortConfig.valueKey && sortConfig.columnPath?.length ? sortConfig.columnPath : null;
  const columnLabel = `In column: ${columnPath ? columnPath.map(m => (m === null || m === '' ? '(Blank)' : String(m))).join(' / ') : 'Grand Total'}`;

  const valueFields = data?.columnConfig?.valueFields || [];

  // Create mapping from metric keys to labels using config.values
  const metricLabels: Record<string, string> = {};
  if (config?.values) {
    config.values.forEach(v => {
      const key = toMetricKey(v);
      const label = toMetricLabel(v);
      metricLabels[key] = label;
    });
  }

  const rowFields: string[] = (config?.rows || []).map((f: any) => (typeof f === 'string' ? f : f.id)).filter((f: string) => f !== SIGMA_VALUES_ID);
  const colFields: string[] = (config?.columns || []).map((f: any) => (typeof f === 'string' ? f : f.id)).filter((f: string) => f !== SIGMA_VALUES_ID);
  const hasAnySort = Boolean(
    sortConfig.valueKey ||
    (sortConfig.rowSorts && Object.keys(sortConfig.rowSorts).length > 0) ||
    (sortConfig.colSorts && Object.keys(sortConfig.colSorts).length > 0)
  );

  return (
    <div className="pp-menu" style={{ minWidth: '264px', maxWidth: '340px', paddingBottom: 'var(--space-3)' }} onClick={(e) => e.stopPropagation()}>
      <div className="pp-menu-title" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span>Sort Rows</span>
        {hasAnySort && (
          <button
            type="button"
            className="pp-btn pp-btn--quiet pp-btn--sm"
            style={{ height: '18px', padding: '0 4px', fontSize: 'var(--text-xs)' }}
            onClick={() => onSortChange({ valueKey: null, direction: 'desc' })}
          >
            Reset all
          </button>
        )}
      </div>
      <div className="pp-row" style={{ padding: 'var(--space-1) var(--space-3) 0' }}>
        <div className="pp-field">
          <label className="pp-label">Value</label>
          <select className="pp-select" value={sortConfig.valueKey || ''} onChange={handleValueChange}>
            <option value="">None</option>
            {valueFields.map((valueKey, idx) => (
              <option key={idx} value={valueKey}>
                {metricLabels[valueKey] || valueKey}
              </option>
            ))}
          </select>
        </div>
        <div className="pp-field">
          <label className="pp-label">Direction</label>
          <select
            className="pp-select"
            value={sortConfig.direction}
            onChange={handleDirectionChange}
            disabled={!sortConfig.valueKey}
          >
            <option value="desc">↓ Desc</option>
            <option value="asc">↑ Asc</option>
          </select>
        </div>
      </div>
      <div className="pp-label" title={columnLabel} style={{ padding: 'var(--space-2) var(--space-3) 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {columnLabel}
      </div>
      {columnPath && (
        <div style={{ padding: 'var(--space-1) var(--space-3) 0' }}>
          <button
            type="button"
            className="pp-btn pp-btn--quiet pp-btn--sm"
            onClick={() => onSortChange(withPreservedFieldSorts({ valueKey: sortConfig.valueKey, direction: sortConfig.direction }))}
          >
            Use Grand Total
          </button>
        </div>
      )}

      {(rowFields.length > 0 || colFields.length > 0) && (
        <div style={{ marginTop: 'var(--space-2)', paddingTop: 'var(--space-2)', borderTop: '1px solid var(--border-color-light)' }}>
          {rowFields.length > 0 && (
            <>
              <div className="pp-menu-title" style={{ paddingTop: '2px' }}>Row Labels</div>
              <div style={{ padding: '0 var(--space-3)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {rowFields.map(fid => (
                  <div key={fid} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="pp-label pp-truncate" style={{ flex: '0 1 92px' }} title={fieldDisplayName(fid, config, availableFields)}>
                      {fieldDisplayName(fid, config, availableFields)}
                    </span>
                    <select
                      aria-label={`Sort ${fieldDisplayName(fid, config, availableFields)}`}
                      className="pp-select pp-select--sm"
                      style={{ flex: 1 }}
                      value={encodeFieldSort(sortConfig.rowSorts?.[fid])}
                      onChange={(e) => updateFieldSort('row', fid, e.target.value)}
                    >
                      <option value="">Default</option>
                      <option value="label:asc">Label A → Z</option>
                      <option value="label:desc">Label Z → A</option>
                      {valueFields.map(vk => (
                        <React.Fragment key={vk}>
                          <option value={`val:desc:${vk}`}>{metricLabels[vk] || vk} ↓</option>
                          <option value={`val:asc:${vk}`}>{metricLabels[vk] || vk} ↑</option>
                        </React.Fragment>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </>
          )}

          {colFields.length > 0 && (
            <>
              <div className="pp-menu-title" style={{ marginTop: rowFields.length > 0 ? '8px' : '2px', paddingTop: '2px' }}>Column Labels</div>
              <div style={{ padding: '0 var(--space-3)', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {colFields.map(fid => (
                  <div key={fid} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="pp-label pp-truncate" style={{ flex: '0 1 92px' }} title={fieldDisplayName(fid, config, availableFields)}>
                      {fieldDisplayName(fid, config, availableFields)}
                    </span>
                    <select
                      aria-label={`Sort ${fieldDisplayName(fid, config, availableFields)}`}
                      className="pp-select pp-select--sm"
                      style={{ flex: 1 }}
                      value={encodeFieldSort(sortConfig.colSorts?.[fid])}
                      onChange={(e) => updateFieldSort('col', fid, e.target.value)}
                    >
                      <option value="">Label A → Z (default)</option>
                      <option value="label:desc">Label Z → A</option>
                      {valueFields.map(vk => (
                        <React.Fragment key={vk}>
                          <option value={`val:desc:${vk}`}>{metricLabels[vk] || vk} ↓</option>
                          <option value={`val:asc:${vk}`}>{metricLabels[vk] || vk} ↑</option>
                        </React.Fragment>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
