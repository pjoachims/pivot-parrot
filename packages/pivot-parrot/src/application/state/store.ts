import { createContext, useContext } from 'react';
import { create } from 'zustand';
import { devtools, persist, createJSONStorage } from 'zustand/middleware';
import type { PivotTableConfig, SortConfig, FieldSort, ValueConfig, Filter, CustomMetric, CustomFilter, CustomGrouping, PrimitiveValue, SavedViewStates } from '../../domain/models/types';
import { FieldKind } from '../../domain/models/types';
import type { FieldItem } from '../../domain/field/FieldItem';
import type { ColumnFolds } from '../../domain/pivot/columnFit';
import type { DataEngine } from '../../infrastructure/data-engines/DataEngine';
import { hashData } from '../../domain/query/utils/cache';
import { bigIntReplacer, bigIntReviver } from '../../domain/snapshot/json';
import {
  buildHandleDrop,
  buildHandleApplyFilter,
  buildHandleRemoveFilter,
  buildHandleCreateExpression,
  buildChangeAggregation,
  buildDeleteCustomExpression,
  buildRemoveFieldFromAllZones
} from './actions';
import { autoManageValuesField } from '../../application/utils/fieldUtils';
import { getFieldById } from '../../application/utils/getFieldById';
import type { SheetCells } from '../../domain/sheet/sheet';
import { DEFAULT_ROW_LAYOUT, type RowLayout } from '../utils/export';

/** A field's fetched unique values; truncated when the fetch hit its cap. */
export interface UniqueValues {
  values: (string | number | boolean | null)[];
  truncated: boolean;
}

export interface ChartConfig {
  type: 'bar' | 'line' | 'scatter' | 'treemap' | 'bar-line';
  xAxis?: string;
  yAxis?: string;
  groupBy?: string;
  _updateKey?: number;
  // ... other chart properties
}

interface PivotStore {
  // ==================== Config State ====================
  config: PivotTableConfig;
  executionConfig: PivotTableConfig | null;
  /** Earlier configs, newest last, for undo; and the ones undone, for redo. */
  configPast: PivotTableConfig[];
  configFuture: PivotTableConfig[];

  // ==================== Data State ====================
  dataHash: string | null;
  dataLoading: boolean;
  initComplete: boolean;
  /** Changes when init completes on a different engine or dataset, so the committed config runs again. */
  dataVersion: number;
  availableFields: FieldItem[];
  detectedTypes: Record<string, string | number>;
  uniqueValuesCache: Record<string, UniqueValues>;
  dialect: any | null;

  // ==================== Display State ====================
  sortConfig: SortConfig;
  /** columnPathKey of each column group the user collapsed; not persisted, like row expansion. */
  collapsedColumns: string[];
  /** columnPathKey of each column group the user opened, which folding to fit the column limit leaves open. */
  expandedColumns: string[];
  chartConfig: ChartConfig | null;

  // ==================== UI State ====================
  sidebarCollapsed: boolean;
  activeView: 'chart' | 'drilldown' | 'sql' | null;
  secondaryDisplayMode: 'hidden' | 'full' | 'split-below' | 'split-right';
  /** How the pivot result is shown: the pivot table, or a spreadsheet range next to the user's own cells. */
  mainView: 'table' | 'sheet';
  /** The user's sheet-mode cells by A1 address, as typed. */
  sheetCells: SheetCells;
  /** The sheet's report layout of the row labels (Compact, Outline, Tabular), also used by the table and CSV/XLSX export. */
  sheetLayout: RowLayout;
  /** Where row subtotals sit in Compact and Outline layouts (Tabular always places "<label> Total" below). */
  subtotalsPosition: 'top' | 'bottom';
  /** Keep the Grand Total row pinned at the bottom of the scroll viewport. */
  pinGrandTotal: boolean;
  /** The pivot rows shown open, by their expansion key (see rowKey); shared by the table and the sheet. */
  expanded: Record<string, boolean>;
  showChartDialog: boolean;
  showSQLTooltip: boolean;
  autoUpdate: boolean;

  // Field Options UI State
  searchQuery: string;
  openFolders: string[];  // field-list folder keys (fieldTree PATH_SEP-joined paths) shown open
  dragOverZone: string | null;
  insertionIndex: number | null;
  showSnapshots: boolean;
  showSqlDialog: boolean;

  // Dialog States
  expressionDialog: {
    type: 'metric' | 'filter' | 'grouping';
    editing: CustomMetric | CustomFilter | CustomGrouping | null;
  } | null;
  derivedFieldDialog: {
    fieldName: string;
    fieldType: string;
    existingDerivedFields: string[];
    position?: { x: number; y: number };
  } | null;
  /** Each filter dialog opens beside the Filters pill of `anchorFieldId`; the dialog layer finds the pill. */
  filterDialog: {
    field: FieldItem;
    existingFilter: Filter | null;
    anchorFieldId: string;
  } | null;
  havingFilterDialog: {
    field: { name: string };
    existingFilter: Filter | null;
    anchorFieldId: string;
  } | null;
  snapshotNameDialog: boolean;

  // ==================== Split Pane State ====================
  splitPosition: number;
  isDragging: boolean;
  savedViewStates: SavedViewStates;

  // ==================== SQL Playground State ====================
  sqlQuery: string;

  // ==================== Drilldown State ====================
  drilldownSelectedColumns: Record<string, boolean>;

  // ==================== Query Progress State ====================
  queryProgress: {
    sql?: string;
    elapsed: number;
    type: 'pivot' | 'uniqueValues' | 'drilldown' | 'query';
  } | null;

  // ==================== SQL History State ====================
  sqlHistory: Array<{
    timestamp: string;
    sql: string;
    queryType?: string;
    sampleRows?: Record<string, PrimitiveValue>[];
    dtypes?: Record<string, string>;
    rowCount?: number;
  }>;

  // ==================== Config Actions ====================
  setConfig: (config: PivotTableConfig) => void;
  updateConfig: (partial: Partial<PivotTableConfig>) => void;
  commitConfig: () => void;
  resetConfig: () => void;
  undo: () => void;
  redo: () => void;
  clearHistory: () => void;

  // ==================== Data Actions ====================
  setDataLoading: (loading: boolean) => void;
  setInitComplete: (complete: boolean, dataChanged?: boolean) => void;
  setDataLoaded: (data: {
    hash: string;
    fields: FieldItem[];
    types: Record<string, string | number>;
  }) => void;
  setAvailableFields: (fields: FieldItem[]) => void;
  setDetectedTypes: (types: Record<string, string | number>) => void;
  setDialect: (dialect: any) => void;
  cacheUniqueValues: (field: string, unique: UniqueValues) => void;
  clearUniqueValuesCache: () => void;

  // ==================== Display Actions ====================
  setSort: (sort: SortConfig) => void;
  setRowFieldSort: (fieldId: string, sort: FieldSort | null) => void;
  setColFieldSort: (fieldId: string, sort: FieldSort | null) => void;
  setColumnFolds: (folds: ColumnFolds) => void;
  setChartConfig: (config: ChartConfig | null) => void;
  setSubtotalsPosition: (position: 'top' | 'bottom') => void;
  setPinGrandTotal: (pin: boolean) => void;
  updateValueOption: (index: number, patch: Partial<Pick<ValueConfig, 'showAs' | 'visual' | 'format'>>) => void;

  // ==================== UI Actions ====================
  toggleSidebar: () => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setActiveView: (view: 'chart' | 'drilldown' | 'sql' | null) => void;
  setSecondaryDisplayMode: (mode: 'hidden' | 'full' | 'split-below' | 'split-right') => void;
  setMainView: (view: 'table' | 'sheet') => void;
  setSheetCells: (cells: SheetCells) => void;
  setSheetLayout: (layout: RowLayout) => void;
  setExpanded: (expanded: Record<string, boolean>) => void;
  toggleExpanded: (key: string) => void;
  openChartDialog: () => void;
  closeChartDialog: () => void;
  setAutoUpdate: (autoUpdate: boolean) => void;
  setShowSQLTooltip: (show: boolean) => void;

  // Field Options UI Actions
  setSearchQuery: (query: string) => void;
  toggleFolder: (key: string) => void;
  setDragOverZone: (zone: string | null) => void;
  setInsertionIndex: (index: number | null) => void;
  setShowSnapshots: (show: boolean) => void;
  setShowSqlDialog: (show: boolean) => void;

  // Dialog Actions
  setExpressionDialog: (dialog: PivotStore['expressionDialog']) => void;
  setDerivedFieldDialog: (dialog: PivotStore['derivedFieldDialog']) => void;
  setFilterDialog: (dialog: PivotStore['filterDialog']) => void;
  setHavingFilterDialog: (dialog: PivotStore['havingFilterDialog']) => void;
  setSnapshotNameDialog: (show: boolean) => void;

  // ==================== Split Pane Actions ====================
  setSplitPosition: (position: number) => void;
  setIsDragging: (isDragging: boolean) => void;
  setSavedViewStates: (states: SavedViewStates) => void;
  updateSavedViewState: (view: 'chart' | 'drilldown' | 'sql', state: { mode: 'hidden' | 'full' | 'split-below' | 'split-right'; position: number }) => void;

  // ==================== SQL Playground Actions ====================
  setSQLQuery: (query: string) => void;

  // ==================== Drilldown Actions ====================
  setDrilldownSelectedColumns: (columns: Record<string, boolean>) => void;

  // ==================== Query Progress Actions ====================
  setQueryProgress: (progress: { sql?: string; elapsed: number; type: 'pivot' | 'uniqueValues' | 'drilldown' | 'query' } | null) => void;

  // ==================== SQL History Actions ====================
  addToSqlHistory: (sql: string, queryType?: string, sampleRows?: Record<string, PrimitiveValue>[], dtypes?: Record<string, string>, rowCount?: number) => void;
  clearSqlHistory: () => void;

  // ==================== Field Options Actions ====================
  handleDrop: (fieldName: string, sourceZone: string, targetZone: string | null, index?: number | null, sourceIndex?: number | null) => void;
  handleApplyFilter: (filter: any) => void;
  handleRemoveFilter: (fieldName: string) => void;
  handleCreateExpression: (data: { name: string; formula: string; format?: string }, type: string, editingId?: string) => string | null;
  changeAggregation: (index: number, aggregation: string) => void;
  handleAddDerivedFields: (sourceField: string, fields: any[]) => void;
  deleteCustomExpression: (expressionId: string, type: 'metric' | 'filter' | 'grouping') => void;
  removeFieldFromAllZones: (fieldId: string) => void;

  // Query-like actions (REST-style GETs)
  getFieldById: (fieldId: string, config?: PivotTableConfig) => FieldItem | null;

  // ==================== Complex Actions ====================
  loadData: (data: unknown, dataEngine: DataEngine) => Promise<void>;
  reset: () => void;
}

const defaultConfig: PivotTableConfig = {
  filters: [],
  rows: [],
  columns: [],
  values: [],
  customMetrics: [],
  customFilters: [],
  customGroupings: []
};

const initialState = {
  // Config
  config: defaultConfig,
  executionConfig: null,
  configPast: [],
  configFuture: [],

  // Data
  dataHash: null,
  dataLoading: false,
  initComplete: false,
  dataVersion: 0,
  availableFields: [],
  detectedTypes: {},
  uniqueValuesCache: {},
  dialect: null,

  // Display
  sortConfig: { valueKey: null, direction: 'desc' as const },
  collapsedColumns: [],
  expandedColumns: [],
  chartConfig: null,

  // UI
  sidebarCollapsed: false,
  activeView: null,
  secondaryDisplayMode: 'split-below' as const,
  mainView: 'table' as const,
  sheetCells: {},
  sheetLayout: DEFAULT_ROW_LAYOUT,
  subtotalsPosition: 'top' as const,
  pinGrandTotal: true,
  expanded: {},
  showChartDialog: false,
  showSQLTooltip: false,
  autoUpdate: true,

  // Field Options UI
  searchQuery: '',
  openFolders: [],
  dragOverZone: null,
  insertionIndex: null,
  showSnapshots: false,
  showSqlDialog: false,

  // Dialogs
  expressionDialog: null,
  derivedFieldDialog: null,
  filterDialog: null,
  havingFilterDialog: null,
  snapshotNameDialog: false,

  // Split Pane
  splitPosition: 50,
  isDragging: false,
  savedViewStates: {
    chart: { mode: 'split-right' as const, position: 50 },
    drilldown: { mode: 'split-below' as const, position: 60 },
    sql: { mode: 'split-below' as const, position: 60 }
  },

  // SQL Playground
  sqlQuery: '',

  // Drilldown
  drilldownSelectedColumns: {},

  // Query Progress
  queryProgress: null,

  // SQL History
  sqlHistory: []
};

const HISTORY_LIMIT = 100;

function sameConfig(a: PivotTableConfig, b: PivotTableConfig): boolean {
  return a === b || JSON.stringify(a, bigIntReplacer) === JSON.stringify(b, bigIntReplacer);
}

// ==================== MULTI-INSTANCE SUPPORT ====================

/**
 * Context value holds both the store instance and the instanceKey
 * This allows components to access both the store and the key for other operations
 */
type PivotContextValue = {
  store: {
    <T>(selector: (state: PivotStore) => T): T;
    (): PivotStore;
    getState: () => PivotStore;
    setState: (partial: Partial<PivotStore> | ((state: PivotStore) => Partial<PivotStore>)) => void;
    subscribe: (listener: (state: PivotStore) => void) => () => void;
  };
  instanceKey: string;
  locale?: string;
  /** settings.enableSheetMode: the toolbar offers sheet mode. */
  sheetMode?: boolean;
};

/**
 * React Context to provide store instance and instanceKey to all components
 * Standard Zustand pattern for multi-instance support
 */
export const PivotStoreContext = createContext<PivotContextValue | null>(null);

/**
 * Factory function to create a new pivot store instance
 * Each Pivot component gets its own independent store
 * @param instanceKey - Unique key for this instance (used for localStorage, query locks, and DevTools naming)
 */
export function createPivotStore(instanceKey: string = 'default') {
  const isDev = typeof process !== 'undefined' && process.env.NODE_ENV === 'development';

  return create<PivotStore>()(
    devtools(
      persist(
        (rawSet, get) => {
      // Every change to config is one undo step, whichever action makes it.
      const set: typeof rawSet = (partial: any, replace?: any, action?: any) =>
        rawSet((state: PivotStore) => {
          const next = typeof partial === 'function' ? partial(state) : partial;
          if (!next?.config || sameConfig(next.config, state.config)) return next;
          return {
            ...next,
            configPast: [...state.configPast, state.config].slice(-HISTORY_LIMIT),
            configFuture: []
          };
        }, replace, action);

      // An undone config also closes the dialogs, which may belong to a field it no longer holds.
      const restore = (config: PivotTableConfig, configPast: PivotTableConfig[], configFuture: PivotTableConfig[], action: string) =>
        rawSet({ config, configPast, configFuture, filterDialog: null, havingFilterDialog: null, expressionDialog: null }, false, action);

      return {
      ...initialState,

      // ==================== Config Actions ====================
      setConfig: (config) =>
        set({ config: autoManageValuesField(config) }, false, 'setConfig'),

      updateConfig: (partial) =>
        set(
          (state) => ({
            config: autoManageValuesField({ ...state.config, ...partial })
          }),
          false,
          'updateConfig'
        ),

      commitConfig: () =>
        set(
          (state) => ({ executionConfig: state.config }),
          false,
          'commitConfig'
        ),

      resetConfig: () =>
        set({ config: defaultConfig, executionConfig: null }, false, 'resetConfig'),

      undo: () => {
        const { config, configPast, configFuture } = get();
        if (!configPast.length) return;
        restore(configPast[configPast.length - 1], configPast.slice(0, -1), [config, ...configFuture], 'undo');
      },

      redo: () => {
        const { config, configPast, configFuture } = get();
        if (!configFuture.length) return;
        restore(configFuture[0], [...configPast, config], configFuture.slice(1), 'redo');
      },

      clearHistory: () =>
        rawSet({ configPast: [], configFuture: [] }, false, 'clearHistory'),

      // ==================== Data Actions ====================
      setDataLoading: (loading) =>
        set({ dataLoading: loading }, false, 'setDataLoading'),

      setInitComplete: (complete, dataChanged = false) =>
        set(
          (state) => ({ initComplete: complete, dataVersion: state.dataVersion + (dataChanged ? 1 : 0) }),
          false,
          'setInitComplete'
        ),

      setDataLoaded: ({ hash, fields, types }) =>
        set(
          {
            dataHash: hash,
            dataLoading: false,
            availableFields: fields,
            detectedTypes: types
          },
          false,
          'setDataLoaded'
        ),

      setAvailableFields: (fields) =>
        set({ availableFields: fields }, false, 'setAvailableFields'),

      setDetectedTypes: (types) =>
        set({ detectedTypes: types }, false, 'setDetectedTypes'),

      setDialect: (dialect) =>
        set({ dialect }, false, 'setDialect'),

      cacheUniqueValues: (field, unique) =>
        set(
          (state) => ({
            uniqueValuesCache: {
              ...state.uniqueValuesCache,
              [field]: unique
            }
          }),
          false,
          'cacheUniqueValues'
        ),

      clearUniqueValuesCache: () =>
        set({ uniqueValuesCache: {} }, false, 'clearUniqueValuesCache'),

      // ==================== Display Actions ====================
      setSort: (sortConfig) =>
        set({ sortConfig }, false, 'setSort'),

      setRowFieldSort: (fieldId, fieldSort) =>
        set((state) => {
          const nextRowSorts = { ...(state.sortConfig.rowSorts || {}) };
          if (fieldSort) {
            nextRowSorts[fieldId] = fieldSort;
          } else {
            delete nextRowSorts[fieldId];
          }
          const nextSort: SortConfig = {
            valueKey: state.sortConfig.valueKey,
            direction: state.sortConfig.direction,
            ...(state.sortConfig.columnPath ? { columnPath: state.sortConfig.columnPath } : {}),
            ...(Object.keys(nextRowSorts).length > 0 ? { rowSorts: nextRowSorts } : {}),
            ...(state.sortConfig.colSorts && Object.keys(state.sortConfig.colSorts).length > 0 ? { colSorts: state.sortConfig.colSorts } : {})
          };
          return { sortConfig: nextSort };
        }, false, 'setRowFieldSort'),

      setColFieldSort: (fieldId, fieldSort) =>
        set((state) => {
          const nextColSorts = { ...(state.sortConfig.colSorts || {}) };
          if (fieldSort) {
            nextColSorts[fieldId] = fieldSort;
          } else {
            delete nextColSorts[fieldId];
          }
          const nextSort: SortConfig = {
            valueKey: state.sortConfig.valueKey,
            direction: state.sortConfig.direction,
            ...(state.sortConfig.columnPath ? { columnPath: state.sortConfig.columnPath } : {}),
            ...(state.sortConfig.rowSorts && Object.keys(state.sortConfig.rowSorts).length > 0 ? { rowSorts: state.sortConfig.rowSorts } : {}),
            ...(Object.keys(nextColSorts).length > 0 ? { colSorts: nextColSorts } : {})
          };
          return { sortConfig: nextSort };
        }, false, 'setColFieldSort'),

      setColumnFolds: ({ collapsed, expanded }) =>
        set({ collapsedColumns: collapsed, expandedColumns: expanded }, false, 'setColumnFolds'),

      setChartConfig: (chartConfig) =>
        set({ chartConfig }, false, 'setChartConfig'),

      setSubtotalsPosition: (subtotalsPosition) =>
        set({ subtotalsPosition }, false, 'setSubtotalsPosition'),

      setPinGrandTotal: (pinGrandTotal) =>
        set({ pinGrandTotal }, false, 'setPinGrandTotal'),

      updateValueOption: (index, patch) =>
        set((state) => {
          if (index < 0 || index >= state.config.values.length) return {};
          const nextValues = state.config.values.map((v, i) => (i === index ? { ...v, ...patch } : v));
          return { config: { ...state.config, values: nextValues } };
        }, false, 'updateValueOption'),

      // ==================== UI Actions ====================
      toggleSidebar: () =>
        set(
          (state) => ({ sidebarCollapsed: !state.sidebarCollapsed }),
          false,
          'toggleSidebar'
        ),

      setSidebarCollapsed: (collapsed) =>
        set({ sidebarCollapsed: collapsed }, false, 'setSidebarCollapsed'),

      setActiveView: (view) =>
        set({ activeView: view }, false, 'setActiveView'),

      setMainView: (view) =>
        set({ mainView: view }, false, 'setMainView'),

      setSheetCells: (cells) =>
        set({ sheetCells: cells }, false, 'setSheetCells'),

      setSheetLayout: (layout) =>
        set({ sheetLayout: layout }, false, 'setSheetLayout'),

      setExpanded: (expanded) =>
        set({ expanded }, false, 'setExpanded'),

      toggleExpanded: (key) =>
        set((state) => ({ expanded: { ...state.expanded, [key]: !state.expanded[key] } }), false, 'toggleExpanded'),

      setSecondaryDisplayMode: (mode) =>
        set({ secondaryDisplayMode: mode }, false, 'setSecondaryDisplayMode'),

      openChartDialog: () =>
        set({ showChartDialog: true }, false, 'openChartDialog'),

      closeChartDialog: () =>
        set({ showChartDialog: false }, false, 'closeChartDialog'),

      setShowSQLTooltip: (show) =>
        set({ showSQLTooltip: show }, false, 'setShowSQLTooltip'),

      setAutoUpdate: (autoUpdate) =>
        set({ autoUpdate }, false, 'setAutoUpdate'),

      // Field Options UI Actions
      setSearchQuery: (query) =>
        set({ searchQuery: query }, false, 'setSearchQuery'),

      toggleFolder: (key) =>
        set(state => ({
          openFolders: state.openFolders.includes(key)
            ? state.openFolders.filter(k => k !== key)
            : [...state.openFolders, key]
        }), false, 'toggleFolder'),

      setDragOverZone: (zone) =>
        set({ dragOverZone: zone }, false, 'setDragOverZone'),

      setInsertionIndex: (index) =>
        set({ insertionIndex: index }, false, 'setInsertionIndex'),

      setShowSnapshots: (show) =>
        set({ showSnapshots: show }, false, 'setShowSnapshots'),

      setShowSqlDialog: (show) =>
        set({ showSqlDialog: show }, false, 'setShowSqlDialog'),

      // Dialog Actions
      setExpressionDialog: (dialog) =>
        set({ expressionDialog: dialog }, false, 'setExpressionDialog'),

      setDerivedFieldDialog: (dialog) =>
        set({ derivedFieldDialog: dialog }, false, 'setDerivedFieldDialog'),

      setFilterDialog: (dialog) =>
        set({ filterDialog: dialog }, false, 'setFilterDialog'),

      setHavingFilterDialog: (dialog) =>
        set({ havingFilterDialog: dialog }, false, 'setHavingFilterDialog'),


      setSnapshotNameDialog: (show) =>
        set({ snapshotNameDialog: show }, false, 'setSnapshotNameDialog'),

      // ==================== Split Pane Actions ====================
      setSplitPosition: (position) =>
        set({ splitPosition: position }, false, 'setSplitPosition'),

      setIsDragging: (isDragging) =>
        set({ isDragging }, false, 'setIsDragging'),

      setSavedViewStates: (states) =>
        set({ savedViewStates: states }, false, 'setSavedViewStates'),

      updateSavedViewState: (view, state) =>
        set(
          (s) => ({
            savedViewStates: {
              ...s.savedViewStates,
              [view]: state
            }
          }),
          false,
          'updateSavedViewState'
        ),

      // ==================== SQL Playground Actions ====================
      setSQLQuery: (query) =>
        set({ sqlQuery: query }, false, 'setSQLQuery'),

      // ==================== Drilldown Actions ====================
      setDrilldownSelectedColumns: (columns) =>
        set({ drilldownSelectedColumns: columns }, false, 'setDrilldownSelectedColumns'),

      // ==================== Query Progress Actions ====================
      setQueryProgress: (progress) =>
        set({ queryProgress: progress }, false, 'setQueryProgress'),

      // ==================== SQL History Actions ====================
      addToSqlHistory: (sql, queryType = 'query', sampleRows, dtypes, rowCount) =>
        set(
          (state) => ({
            sqlHistory: [
              {
                timestamp: new Date().toISOString(),
                sql,
                queryType,
                sampleRows,
                dtypes,
                rowCount
              },
              ...state.sqlHistory
            ].slice(0, 20) // Keep last 20 entries
          }),
          false,
          'addToSqlHistory'
        ),

      clearSqlHistory: () =>
        set({ sqlHistory: [] }, false, 'clearSqlHistory'),

      // ==================== Field Options Actions ====================
      handleDrop: (fieldName, sourceZone, targetZone, index = null, sourceIndex = null) => {
        const state = get();
        const dropHandler = buildHandleDrop(state.config, state.availableFields, state.detectedTypes);
        const result = dropHandler(fieldName, sourceZone, targetZone, index, sourceIndex);

        const updates: Partial<PivotStore> = { config: result.config };

        const opened = (result.shouldOpenFilterDialog || result.shouldOpenHavingDialog) && result.fieldName
          ? getFieldById(result.fieldName, state.availableFields, result.config)
          : null;
        if (opened) {
          const dialog = { existingFilter: null, anchorFieldId: result.fieldName };
          if (result.shouldOpenHavingDialog) updates.havingFilterDialog = { ...dialog, field: { name: opened.id } };
          else updates.filterDialog = { ...dialog, field: opened };
        }

        set(updates, false, 'handleDrop');
      },

      handleApplyFilter: (filter) => {
        const state = get();
        const newConfig = buildHandleApplyFilter(state.config, filter);
        set({ config: newConfig }, false, 'handleApplyFilter');
      },

      handleRemoveFilter: (fieldName) => {
        const state = get();
        const newConfig = buildHandleRemoveFilter(state.config, fieldName);
        set({ config: newConfig }, false, 'handleRemoveFilter');
      },

      handleCreateExpression: (data, type, editingId) => {
        const state = get();
        // derivedFieldsMap is empty since derived fields are already included in availableFields
        const result = buildHandleCreateExpression(
          state.config,
          state.availableFields,
          {},  // derivedFieldsMap - not needed as derived fields are in availableFields
          data,
          type,
          editingId
        );

        if (editingId) {
          set({ config: result }, false, 'handleCreateExpression:update');
          return null;
        } else {
          set({ config: result.config }, false, 'handleCreateExpression:create');
          return result.newExpressionId;
        }
      },

      changeAggregation: (index, aggregation) => {
        const state = get();
        const newConfig = buildChangeAggregation(state.config, index, aggregation);
        set({ config: newConfig }, false, 'changeAggregation');
      },

      handleAddDerivedFields: (sourceField, fields) => {
        const state = get();

        // Create FieldItems for the new derived fields
        const newFieldItems = fields.map(field => ({
          id: field.id,
          name: field.label || field.id,
          dtype: field.derivation_type === 'time_bucket' ? 'timestamp' : 'int64',
          originalType: null,
          kind: FieldKind.DERIVED_FIELD,
          sourceField: sourceField,
          aggregation: null,
          formula: field.sql,
          format: null,
          derivation_type: field.derivation_type
        }));

        // Add to availableFields (avoid duplicates)
        const existingIds = new Set(state.availableFields.map(f => f.id));
        const fieldsToAdd = newFieldItems.filter(f => !existingIds.has(f.id));
        const newAvailableFields = [...state.availableFields, ...fieldsToAdd];

        set({
          availableFields: newAvailableFields
        }, false, 'handleAddDerivedFields');
      },

      deleteCustomExpression: (expressionId, type) => {
        const state = get();
        const newConfig = buildDeleteCustomExpression(state.config, expressionId, type);
        set({ config: newConfig }, false, 'deleteCustomExpression');
      },

      removeFieldFromAllZones: (fieldId) => {
        const state = get();
        const newConfig = buildRemoveFieldFromAllZones(state.config, fieldId);
        set({ config: newConfig }, false, 'removeFieldFromAllZones');
      },

      // Query-like actions (REST-style GETs)
      getFieldById: (fieldId, config) => {
        const state = get();
        // Use provided config or fall back to store's config
        const configToUse = config || state.config;
        return getFieldById(fieldId, state.availableFields, configToUse);
      },

      // ==================== Complex Actions ====================
      loadData: async (data: unknown, dataEngine: DataEngine) => {
        set({ dataLoading: true, initComplete: false }, false, 'loadData:start');

        try {
          // Check if data changed. The engine must ALSO confirm it holds this
          // dataset: stores are cached per instanceKey and outlive engines
          // (remount/HMR recreates the engine, disposal closes the old one),
          // so a store-only check can skip loading into a fresh, empty engine.
          const newDataHash = hashData(data);
          if (get().dataHash === newDataHash && dataEngine.loadedDataHash === newDataHash) {
            set({ dataLoading: false }, false, 'loadData:unchanged');
            // Don't set initComplete here - let caller set it after config is applied
            return;
          }

          // Initialize engine
          await dataEngine.init();

          // Load data based on type
          if (data instanceof Uint8Array) {
            // Raw Arrow IPC bytes (from Streamlit/Python)
            await dataEngine.loadArrowBytes(data, 'pivot_data');
          } else if (data && typeof data === 'object' && 'numRows' in data) {
            // Arrow Table object
            await dataEngine.loadArrow(data, 'pivot_data');
          } else if (typeof data === 'string') {
            // CSV string
            await dataEngine.loadCSV(data, 'pivot_data');
          } else if (data instanceof ArrayBuffer) {
            // CSV buffer
            await dataEngine.loadCSV(data as any, 'pivot_data');
          } else if (Array.isArray(data)) {
            // JSON array
            const { dataToCSV } = await import('../../domain/query/utils/csv');
            const csvText = dataToCSV(data);
            await dataEngine.loadCSV(csvText, 'pivot_data');
          }

          // Get available fields from engine (handles Arrow type mapping)
          const fieldItems = await dataEngine.getAvailableFields();
          const schema = await dataEngine.getSchema('pivot_data');
          const types = dataEngine.detectFieldTypes(schema);
          const dialect = dataEngine.getDialect();

          // Mark the engine as holding this dataset (see guard above)
          dataEngine.loadedDataHash = newDataHash;

          // Update all data state atomically
          // Note: Don't set initComplete here - caller will set it after applying config
          set(
            {
              dataHash: newDataHash,
              dataLoading: false,
              availableFields: fieldItems,
              detectedTypes: types,
              dialect
            },
            false,
            'loadData:complete'
          );
        } catch (error) {
          set({ dataLoading: false, initComplete: false }, false, 'loadData:error');
          throw error;
        }
      },

      reset: () =>
        rawSet({ ...initialState }, false, 'reset')
      };
      },
      {
        name: `pivot-preferences-${instanceKey}`,
        // A sort column's members can be BigInt, which plain JSON cannot write.
        storage: createJSONStorage(() => localStorage, { replacer: bigIntReplacer, reviver: bigIntReviver }),
        // Only persist UI preferences, not data or calculations
        partialize: (state) => ({
          // Layout & UI preferences
          sidebarCollapsed: state.sidebarCollapsed,
          savedViewStates: state.savedViewStates,
          secondaryDisplayMode: state.secondaryDisplayMode,
          splitPosition: state.splitPosition,

          // Display preferences
          sortConfig: state.sortConfig,

          // Drilldown column preferences
          drilldownSelectedColumns: state.drilldownSelectedColumns

          // Explicitly NOT persisted:
          // - config (comes from Streamlit/props)
          // - dataHash, dataLoading, availableFields, detectedTypes (derived from data)
          // - cubeResults, sqlQuery (ephemeral query results)
          // - queryProgress, isDragging, showChartDialog (runtime UI state)
          // - chartConfig (depends on current data)
        }),
        version: 1
      }
    ),
    {
      name: `PivotStore-${instanceKey}`,
      enabled: isDev && typeof window !== 'undefined'
    }
  )
  );
}

/**
 * Hook to access the pivot store for the current instance
 * Must be used within a component wrapped by PivotStoreContext.Provider
 */
export function usePivotStore<T>(selector: (state: PivotStore) => T): T {
  const context = useContext(PivotStoreContext);
  if (!context) {
    throw new Error('usePivotStore must be used within a Pivot component');
  }
  return context.store(selector as any);
}

/**
 * Hook to get the instanceKey for the current pivot
 * Useful for passing to queries and other instance-specific operations
 */
export function usePivotInstanceKey(): string {
  const context = useContext(PivotStoreContext);
  if (!context) {
    throw new Error('usePivotInstanceKey must be used within a Pivot component');
  }
  return context.instanceKey;
}

/** settings.enableSheetMode, for the toolbar's Table/Sheet switch. */
export function usePivotSheetModeEnabled(): boolean {
  return useContext(PivotStoreContext)?.sheetMode ?? false;
}

/** The pivot's settings.locale, for components the locale prop does not reach. */
export function usePivotLocale(): string {
  return useContext(PivotStoreContext)?.locale ?? 'en-US';
}

/**
 * No-op function for backward compatibility
 * Previously cleared cached store instances, but stores are no longer cached
 * Each Pivot component creates its own independent store
 */
export function clearStoreInstances() {
  // No-op: stores are not cached anymore
}
