import { useState, useEffect, useCallback } from 'react';
import { BAS_BASE_URL, BAS_AUTH_HEADER } from '../config';
import { getCurrentSession } from './authManager';
import {
  DEFAULT_DISPATCHER_TAB_PERIODS,
  type DispatcherPeriodFilter,
  type DispatcherPeriodPreset,
  type DispatcherTabKey,
} from './deficitControl';

export type WorkstationSectionId =
  | 'header_bar'
  | 'alerts'
  | 'control_bar'
  | 'queue_strip'
  | 'roll_balance'
  | 'buffer_panel'
  | 'main_canvas'
  | 'next_curtain'
  | 'repair_panel';

export type QueueFlowDirection =
  | 'left_to_right'
  | 'bottom_to_top'
  | 'top_to_bottom'
  | 'wrap';

export type QueueDockPosition = 'top' | 'bottom' | 'left' | 'right';
export type QueueVisibilityMode = 'pinned' | 'auto_hide';

export type ScrollbarVisualMode = 'hidden' | 'thin_dark' | 'thin_accent';

export interface WidgetBoxConfig {
  id: string;
  order: number;
  colSpan: number;
  widthPct?: number;
  heightPx: number;
  offsetX?: number;
  offsetY?: number;
  zoom: number;
  fontScale: number;
  buttonScale: number;
  bgColor?: string;
  borderColor?: string;
  textColor?: string;
  accentColor?: string;
  borderWidthPx?: number;
  borderRadiusPx?: number;
  paddingPx?: number;
  hidden?: boolean;
}

export interface ElementCustomStyle {
  key: string;
  label?: string;
  offsetX?: number;        // Вільний зсув кнопки/елемента мишкою по горизонталі (px)
  offsetY?: number;        // Вільний зсув кнопки/елемента мишкою по вертикалі (px)
  order?: number;          // Порядок кнопки серед сусідніх елементів у рядку (-10 .. +10)
  scale?: number;          // Індивідуальний масштаб елемента (0.7 .. 1.6)
  hidden?: boolean;        // Приховати непотрібну кнопку або напис
  fontSizePx?: number;
  paddingX?: number;
  paddingY?: number;
  widthPx?: number;
  heightPx?: number;
  bgColor?: string;
  textColor?: string;
  borderColor?: string;
  borderRadiusPx?: number;
}

export interface WorkstationUILayoutConfig {
  gridColumns: number;
  gridStepPx: number;
  gridGapPx: number;
  splitRatioPercent: number;
  cardsPerRow: number;
  checklistColumns: number;
  singleOrderFocusMode: boolean;

  buttonScale: number;
  fontScale: number;
  dimensionTextScale: number;
  compactMode: boolean;
  fontFamily?: string;
  globalBgColor?: string;
  globalPanelColor?: string;
  globalTextColor?: string;
  globalAccentColor?: string;
  scrollbarMode: ScrollbarVisualMode;

  queueCardWidthPx: number;
  packCardWidthPx: number;
  drawerWidthPx: number;
  drawerPosition: 'right' | 'left';
  queueStripPosition: 'top' | 'bottom' | 'collapsed';
  queueDockPosition: QueueDockPosition;
  queueVisibilityMode: QueueVisibilityMode;
  queueAutoOpenOnCut: boolean;
  queueAutoCloseSeconds: number;
  queueFlowDirection: QueueFlowDirection;
  canvasHeightVh: number;
  stripRulerHeightPx: number;

  dispatcherTabPeriods?: Record<DispatcherTabKey, DispatcherPeriodFilter>;

  widgets: Record<string, WidgetBoxConfig>;
  elementStyles: Record<string, ElementCustomStyle>;

  sectionOrder: WorkstationSectionId[];
  hiddenSections: WorkstationSectionId[];
  updatedAt?: string;
}

export const SECTION_LABELS: Record<string, string> = {
  header_bar: '👨‍💼 Верхня шапка та навігація поста',
  alerts: '🚨 Центр сповіщень та оперативних рішень',
  control_bar: '🎛️ Пульт керування столом і фіксації плану',
  queue_strip: '📏 Стрічка / Стопка черги замовлень',
  roll_balance: '♻️ Баланс рулону та обрізки стелажа',
  buffer_panel: '📦 Буфер очікування полотен',
  main_canvas: '✂️ Основна робоча зона (Полотно / Активна штора / Черга)',
  next_curtain: '⏭️ Картка наступної штори',
  repair_panel: '🔧 Панель розбірки та дефектовки ремонтів',
};

export const DEFAULT_WIDGETS_MAP: Record<string, WidgetBoxConfig> = {
  header_bar: {
    id: 'header_bar',
    order: 1,
    colSpan: 24,
    widthPct: 100,
    heightPx: 0,
    offsetX: 0,
    offsetY: 0,
    zoom: 1,
    fontScale: 1,
    buttonScale: 1,
  },
  alerts: {
    id: 'alerts',
    order: 2,
    colSpan: 24,
    widthPct: 100,
    heightPx: 0,
    offsetX: 0,
    offsetY: 0,
    zoom: 1,
    fontScale: 1,
    buttonScale: 1,
  },
  queue_strip: {
    id: 'queue_strip',
    order: 3,
    colSpan: 24,
    widthPct: 100,
    heightPx: 0,
    offsetX: 0,
    offsetY: 0,
    zoom: 1,
    fontScale: 1,
    buttonScale: 1,
  },
  control_bar: {
    id: 'control_bar',
    order: 4,
    colSpan: 24,
    widthPct: 100,
    heightPx: 0,
    offsetX: 0,
    offsetY: 0,
    zoom: 1,
    fontScale: 1,
    buttonScale: 1,
  },
  roll_balance: {
    id: 'roll_balance',
    order: 5,
    colSpan: 24,
    widthPct: 100,
    heightPx: 0,
    offsetX: 0,
    offsetY: 0,
    zoom: 1,
    fontScale: 1,
    buttonScale: 1,
  },
  repair_panel: {
    id: 'repair_panel',
    order: 6,
    colSpan: 24,
    widthPct: 100,
    heightPx: 0,
    offsetX: 0,
    offsetY: 0,
    zoom: 1,
    fontScale: 1,
    buttonScale: 1,
  },
  main_canvas: {
    id: 'main_canvas',
    order: 7,
    colSpan: 24,
    widthPct: 100,
    heightPx: 0,
    offsetX: 0,
    offsetY: 0,
    zoom: 1,
    fontScale: 1,
    buttonScale: 1,
  },
};

export const DEFAULT_UI_LAYOUT_CONFIG: WorkstationUILayoutConfig = {
  gridColumns: 24,
  gridStepPx: 5,
  gridGapPx: 10,
  splitRatioPercent: 67,
  cardsPerRow: 3,
  checklistColumns: 2,
  singleOrderFocusMode: false,
  buttonScale: 1.0,
  fontScale: 1.0,
  dimensionTextScale: 1.0,
  compactMode: false,
  fontFamily: 'Inter, system-ui, sans-serif',
  scrollbarMode: 'thin_dark',
  queueCardWidthPx: 260,
  packCardWidthPx: 340,
  drawerWidthPx: 410,
  drawerPosition: 'right',
  queueStripPosition: 'top',
  queueDockPosition: 'top',
  queueVisibilityMode: 'pinned',
  queueAutoOpenOnCut: false,
  queueAutoCloseSeconds: 4,
  queueFlowDirection: 'left_to_right',
  canvasHeightVh: 64,
  stripRulerHeightPx: 84,
  dispatcherTabPeriods: {
    pending: { ...DEFAULT_DISPATCHER_TAB_PERIODS.pending },
    in_production: { ...DEFAULT_DISPATCHER_TAB_PERIODS.in_production },
    deficit: { ...DEFAULT_DISPATCHER_TAB_PERIODS.deficit },
    ready: { ...DEFAULT_DISPATCHER_TAB_PERIODS.ready },
  },
  widgets: { ...DEFAULT_WIDGETS_MAP },
  elementStyles: {},
  sectionOrder: [
    'header_bar',
    'alerts',
    'queue_strip',
    'control_bar',
    'roll_balance',
    'repair_panel',
    'main_canvas',
  ],
  hiddenSections: [],
};

export interface ActiveCanvasWidgetMeta {
  id: string;
  title: string;
}

const BAS_ROUTING_KEY = 'UI_LAYOUT_CONFIGS';
const EVENT_NAME = 'dunes-ui-layout-changed';
const EDIT_MODE_EVENT = 'dunes-ui-edit-mode-changed';

let inMemoryLayoutsMap: Record<string, WorkstationUILayoutConfig> = {};
let isSyncInFlight = false;
let hasSyncedFromBas = false;
let liveSaveTimer: ReturnType<typeof setTimeout> | null = null;

let globalEditMode = false;
let globalInspectorMode: 'widgets' | 'elements' = 'widgets';
let globalSelectedWidgetId: string | null = null;
let globalSelectedElementKey: string | null = null;
let globalActiveCanvasWidgets: ActiveCanvasWidgetMeta[] = [];

export function setGlobalActiveCanvasWidgets(list: ActiveCanvasWidgetMeta[]): void {
  const prevSig = globalActiveCanvasWidgets.map((w) => `${w.id}:${w.title}`).join('|');
  const nextSig = list.map((w) => `${w.id}:${w.title}`).join('|');
  if (prevSig === nextSig) return;
  globalActiveCanvasWidgets = list;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EDIT_MODE_EVENT));
  }
}

export function setGlobalUILayoutEditMode(
  enabled: boolean,
  mode?: 'widgets' | 'elements'
): void {
  globalEditMode = enabled;
  if (mode) globalInspectorMode = mode;
  if (!enabled) {
    globalSelectedWidgetId = null;
    globalSelectedElementKey = null;
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EDIT_MODE_EVENT));
  }
}

export function setGlobalSelectedWidget(widgetId: string | null): void {
  globalSelectedWidgetId = widgetId;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EDIT_MODE_EVENT));
  }
}

export function setGlobalSelectedElement(elementKey: string | null): void {
  globalSelectedElementKey = elementKey;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EDIT_MODE_EVENT));
  }
}

export function useUILayoutEditMode() {
  const [, setTick] = useState(0);

  useEffect(() => {
    const onChange = () => setTick((t) => t + 1);
    window.addEventListener(EDIT_MODE_EVENT, onChange);
    return () => window.removeEventListener(EDIT_MODE_EVENT, onChange);
  }, []);

  return {
    isEditMode: globalEditMode,
    inspectorMode: globalInspectorMode,
    selectedWidgetId: globalSelectedWidgetId,
    selectedElementKey: globalSelectedElementKey,
    activeCanvasWidgets: globalActiveCanvasWidgets,
    setEditMode: setGlobalUILayoutEditMode,
    setSelectedWidgetId: setGlobalSelectedWidget,
    setSelectedElementKey: setGlobalSelectedElement,
  };
}

function readLocalMap(): Record<string, WorkstationUILayoutConfig> {
  return inMemoryLayoutsMap;
}

function writeLocalMap(map: Record<string, WorkstationUILayoutConfig>): void {
  inMemoryLayoutsMap = map;
}

function scheduleSaveLayoutsToBas(map: Record<string, WorkstationUILayoutConfig>): void {
  if (!hasSyncedFromBas) return;
  if (liveSaveTimer) {
    clearTimeout(liveSaveTimer);
  }
  const snapshot = { ...map };
  liveSaveTimer = setTimeout(() => {
    liveSaveTimer = null;
    fetch(`${BAS_BASE_URL}/settings/routing?key=${BAS_ROUTING_KEY}`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(snapshot),
    }).catch((err) => {
      console.error('Помилка збереження розкладки UI в BAS:', err);
    });
  }, 500);
}

export function sanitizeUILayoutConfig(
  raw?: Partial<WorkstationUILayoutConfig> | null
): WorkstationUILayoutConfig {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_UI_LAYOUT_CONFIG,
      widgets: { ...DEFAULT_WIDGETS_MAP },
      elementStyles: {},
    };
  }

  const clamp = (val: number | undefined, min: number, max: number, def: number) => {
    if (typeof val !== 'number' || isNaN(val)) return def;
    return Math.max(min, Math.min(max, val));
  };

  const validSections = DEFAULT_UI_LAYOUT_CONFIG.sectionOrder;
  const rawOrder = Array.isArray(raw.sectionOrder) ? raw.sectionOrder : [];
  const mergedOrder: WorkstationSectionId[] = [
    ...rawOrder.filter((s): s is WorkstationSectionId => validSections.includes(s)),
    ...validSections.filter((s) => !rawOrder.includes(s)),
  ];

  const mergedWidgets: Record<string, WidgetBoxConfig> = {};
  Object.keys(DEFAULT_WIDGETS_MAP).forEach((k) => {
    mergedWidgets[k] = { ...DEFAULT_WIDGETS_MAP[k] };
  });

  if (raw.widgets && typeof raw.widgets === 'object') {
    Object.entries(raw.widgets).forEach(([k, w]) => {
      if (!w || typeof w !== 'object') return;
      const base = mergedWidgets[k] || {
        id: k,
        order: 10,
        colSpan: 24,
        widthPct: 100,
        heightPx: 0,
        offsetX: 0,
        offsetY: 0,
        zoom: 1,
        fontScale: 1,
        buttonScale: 1,
      };
      const colSpanVal =
        typeof w.colSpan === 'number' && !isNaN(w.colSpan)
          ? Math.round(clamp(w.colSpan, 4, 24, base.colSpan))
          : typeof w.widthPct === 'number' && !isNaN(w.widthPct)
          ? Math.round(clamp((w.widthPct / 100) * 24, 4, 24, base.colSpan))
          : base.colSpan;
      const derivedWidthPct = Math.round((colSpanVal / 24) * 100);

      mergedWidgets[k] = {
        ...base,
        ...w,
        id: k,
        order: typeof w.order === 'number' ? w.order : base.order,
        colSpan: colSpanVal,
        widthPct: derivedWidthPct,
        heightPx: Math.round(clamp(w.heightPx, 0, 1800, base.heightPx)),
        offsetX: 0,
        offsetY: 0,
        zoom: Number(clamp(w.zoom, 0.7, 1.5, base.zoom).toFixed(2)),
        fontScale: Number(clamp(w.fontScale, 0.75, 1.8, base.fontScale).toFixed(2)),
        buttonScale: Number(clamp(w.buttonScale, 0.75, 1.8, base.buttonScale).toFixed(2)),
      };
    });
  }

  const validDirections: QueueFlowDirection[] = [
    'left_to_right',
    'bottom_to_top',
    'top_to_bottom',
    'wrap',
  ];
  const queueFlowDirection: QueueFlowDirection = validDirections.includes(
    raw.queueFlowDirection as QueueFlowDirection
  )
    ? (raw.queueFlowDirection as QueueFlowDirection)
    : 'left_to_right';

  const validScrollbarModes: ScrollbarVisualMode[] = [
    'hidden',
    'thin_dark',
    'thin_accent',
  ];
  const scrollbarMode: ScrollbarVisualMode = validScrollbarModes.includes(
    raw.scrollbarMode as ScrollbarVisualMode
  )
    ? (raw.scrollbarMode as ScrollbarVisualMode)
    : 'thin_dark';

  const validDockPositions: QueueDockPosition[] = ['top', 'bottom', 'left', 'right'];
  const queueDockPosition: QueueDockPosition = validDockPositions.includes(
    raw.queueDockPosition as QueueDockPosition
  )
    ? (raw.queueDockPosition as QueueDockPosition)
    : raw.queueStripPosition === 'bottom'
    ? 'bottom'
    : 'top';

  const queueVisibilityMode: QueueVisibilityMode =
    raw.queueVisibilityMode === 'auto_hide' || raw.queueVisibilityMode === 'pinned'
      ? raw.queueVisibilityMode
      : raw.queueStripPosition === 'collapsed'
      ? 'auto_hide'
      : 'pinned';

  const rawCloseSec = Number(raw.queueAutoCloseSeconds);
  const queueAutoCloseSeconds =
    Number.isFinite(rawCloseSec) && rawCloseSec >= 0 && rawCloseSec <= 30
      ? Math.round(rawCloseSec)
      : 4;

  const validPeriodPresets: DispatcherPeriodPreset[] = [
    'today',
    '3d',
    '7d',
    '14d',
    '30d',
    'all',
    'custom',
  ];
  const rawPeriods =
    raw.dispatcherTabPeriods && typeof raw.dispatcherTabPeriods === 'object'
      ? raw.dispatcherTabPeriods
      : {};
  const sanitizeTabPeriod = (tab: DispatcherTabKey): DispatcherPeriodFilter => {
    const entry = (rawPeriods as any)[tab];
    const fallback = DEFAULT_DISPATCHER_TAB_PERIODS[tab];
    if (!entry || typeof entry !== 'object') return { ...fallback };
    const preset: DispatcherPeriodPreset = validPeriodPresets.includes(entry.preset)
      ? entry.preset
      : fallback.preset;
    return {
      preset,
      ...(typeof entry.from === 'string' && entry.from.trim() ? { from: entry.from.trim() } : {}),
      ...(typeof entry.to === 'string' && entry.to.trim() ? { to: entry.to.trim() } : {}),
    };
  };
  const dispatcherTabPeriods: Record<DispatcherTabKey, DispatcherPeriodFilter> = {
    pending: sanitizeTabPeriod('pending'),
    in_production: sanitizeTabPeriod('in_production'),
    deficit: sanitizeTabPeriod('deficit'),
    ready: sanitizeTabPeriod('ready'),
  };

  return {
    gridColumns: 24,
    gridStepPx: Math.round(clamp(raw.gridStepPx, 1, 50, 5)),
    gridGapPx: Math.round(clamp(raw.gridGapPx, 0, 32, 10)),
    splitRatioPercent: Math.round(clamp(raw.splitRatioPercent, 25, 85, 67)),
    cardsPerRow: Math.round(clamp(raw.cardsPerRow, 1, 6, 3)),
    checklistColumns: Math.round(clamp(raw.checklistColumns, 1, 4, 2)),
    singleOrderFocusMode: Boolean(raw.singleOrderFocusMode ?? false),
    buttonScale: Number(clamp(raw.buttonScale, 0.8, 1.7, 1.0).toFixed(2)),
    fontScale: Number(clamp(raw.fontScale, 0.8, 1.7, 1.0).toFixed(2)),
    dimensionTextScale: Number(clamp(raw.dimensionTextScale, 0.85, 1.8, 1.0).toFixed(2)),
    compactMode: Boolean(raw.compactMode ?? false),
    fontFamily: raw.fontFamily || DEFAULT_UI_LAYOUT_CONFIG.fontFamily,
    globalBgColor: raw.globalBgColor,
    globalPanelColor: raw.globalPanelColor,
    globalTextColor: raw.globalTextColor,
    globalAccentColor: raw.globalAccentColor,
    scrollbarMode,
    queueCardWidthPx: Math.round(clamp(raw.queueCardWidthPx, 160, 380, 260)),
    packCardWidthPx: Math.round(clamp(raw.packCardWidthPx, 240, 540, 340)),
    drawerWidthPx: Math.round(clamp(raw.drawerWidthPx, 280, 640, 410)),
    drawerPosition: raw.drawerPosition === 'left' ? 'left' : 'right',
    queueStripPosition:
      raw.queueStripPosition === 'bottom' || raw.queueStripPosition === 'collapsed'
        ? raw.queueStripPosition
        : 'top',
    queueDockPosition,
    queueVisibilityMode,
    queueAutoOpenOnCut: Boolean(raw.queueAutoOpenOnCut ?? false),
    queueAutoCloseSeconds,
    queueFlowDirection,
    canvasHeightVh: Math.round(clamp(raw.canvasHeightVh, 35, 88, 64)),
    stripRulerHeightPx: Math.round(clamp(raw.stripRulerHeightPx, 52, 180, 84)),
    dispatcherTabPeriods,
    widgets: mergedWidgets,
    elementStyles:
      raw.elementStyles && typeof raw.elementStyles === 'object' ? raw.elementStyles : {},
    sectionOrder: mergedOrder,
    hiddenSections: Array.isArray(raw.hiddenSections) ? raw.hiddenSections : [],
    updatedAt: raw.updatedAt,
  };
}

export function applyUILayoutCssVariables(config: WorkstationUILayoutConfig): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--ui-grid-cols', String(config.gridColumns));
  root.style.setProperty('--ui-split-ratio', `${config.splitRatioPercent}%`);
  root.style.setProperty('--ui-cards-per-row', String(config.cardsPerRow));
  root.style.setProperty('--ui-checklist-cols', String(config.checklistColumns));
  root.style.setProperty('--ui-btn-scale', String(config.buttonScale));
  root.style.setProperty('--ui-font-scale', String(config.fontScale));
  root.style.setProperty('--ui-dim-scale', String(config.dimensionTextScale));
  root.style.setProperty('--ui-queue-card-w', `${config.queueCardWidthPx}px`);
  root.style.setProperty('--ui-pack-card-w', `${config.packCardWidthPx}px`);
  root.style.setProperty('--ui-drawer-w', `${config.drawerWidthPx}px`);
  root.style.setProperty('--ui-canvas-h', `${config.canvasHeightVh}vh`);
  root.style.setProperty('--ui-ruler-h', `${config.stripRulerHeightPx}px`);
  root.style.setProperty(
    '--ui-font-family',
    config.fontFamily || 'Inter, system-ui, sans-serif'
  );
  root.setAttribute('data-scrollbar-mode', config.scrollbarMode || 'thin_dark');
  if (config.globalBgColor) {
    root.style.setProperty('--ui-global-bg', config.globalBgColor);
  } else {
    root.style.removeProperty('--ui-global-bg');
  }
}

export function getWorkstationUILayout(
  tableId?: string,
  employeeId?: string
): WorkstationUILayoutConfig {
  const session = getCurrentSession();
  const effTableId =
    tableId || localStorage.getItem('dunes_active_cutting_table_id') || 'table-1';
  const effEmpId = employeeId || session.employee.id || 'default';

  const map = readLocalMap();
  const personalKey = `${effTableId}__${effEmpId}`;
  const tableDefaultKey = `${effTableId}__default`;

  if (map[personalKey]) return sanitizeUILayoutConfig(map[personalKey]);
  if (map[tableDefaultKey]) return sanitizeUILayoutConfig(map[tableDefaultKey]);
  return sanitizeUILayoutConfig(null);
}

export async function syncUILayoutsFromBas(): Promise<
  Record<string, WorkstationUILayoutConfig>
> {
  if (isSyncInFlight) return readLocalMap();
  isSyncInFlight = true;
  try {
    const response = await fetch(
      `${BAS_BASE_URL}/settings/routing?key=${BAS_ROUTING_KEY}`,
      { headers: { Authorization: BAS_AUTH_HEADER } }
    );
    if (response.ok) {
      const data = await response.json();
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        writeLocalMap(data);
        hasSyncedFromBas = true;
        window.dispatchEvent(new CustomEvent(EVENT_NAME));
        return data;
      }
      hasSyncedFromBas = true;
    }
  } catch {
  } finally {
    isSyncInFlight = false;
  }
  return readLocalMap();
}

export function previewWorkstationUILayout(
  tableId: string,
  employeeId: string,
  config: WorkstationUILayoutConfig
): void {
  const clean = sanitizeUILayoutConfig(config);
  const map = { ...readLocalMap(), [`${tableId}__${employeeId}`]: clean };
  writeLocalMap(map);
  applyUILayoutCssVariables(clean);
  window.dispatchEvent(
    new CustomEvent(EVENT_NAME, { detail: { tableId, employeeId, config: clean } })
  );
}

export async function saveWorkstationUILayoutToBas(
  tableId: string,
  employeeId: string,
  config: WorkstationUILayoutConfig,
  saveAsTableDefault = false
): Promise<void> {
  const clean: WorkstationUILayoutConfig = {
    ...sanitizeUILayoutConfig(config),
    updatedAt: new Date().toISOString(),
  };

  const targetKey = saveAsTableDefault
    ? `${tableId}__default`
    : `${tableId}__${employeeId}`;

  const updatedMap = {
    ...readLocalMap(),
    [targetKey]: clean,
    [`${tableId}__${employeeId}`]: clean,
  };

  const response = await fetch(
    `${BAS_BASE_URL}/settings/routing?key=${BAS_ROUTING_KEY}`,
    {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(updatedMap),
    }
  );

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(errText || `Помилка збереження інтерфейсу в BAS: HTTP ${response.status}`);
  }

  writeLocalMap(updatedMap);
  hasSyncedFromBas = true;
  applyUILayoutCssVariables(clean);
  window.dispatchEvent(
    new CustomEvent(EVENT_NAME, { detail: { tableId, employeeId, config: clean } })
  );
}

export async function resetWorkstationUILayoutInBas(
  tableId: string,
  employeeId: string
): Promise<WorkstationUILayoutConfig> {
  const current = { ...readLocalMap() };
  delete current[`${tableId}__${employeeId}`];

  const response = await fetch(`${BAS_BASE_URL}/settings/routing?key=${BAS_ROUTING_KEY}`, {
    method: 'POST',
    headers: {
      Authorization: BAS_AUTH_HEADER,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(current),
  });
  if (!response.ok) {
    throw new Error(`Помилка скидання інтерфейсу в BAS: HTTP ${response.status}`);
  }

  writeLocalMap(current);
  const fallback = getWorkstationUILayout(tableId, employeeId);
  applyUILayoutCssVariables(fallback);
  window.dispatchEvent(
    new CustomEvent(EVENT_NAME, { detail: { tableId, employeeId, config: fallback } })
  );

  return fallback;
}

export function useWorkstationUILayout(tableId?: string, employeeId?: string) {
  const session = getCurrentSession();
  const effTableId =
    tableId || localStorage.getItem('dunes_active_cutting_table_id') || 'table-1';
  const effEmpId = employeeId || session.employee.id || 'default';

  const [layout, setLayout] = useState<WorkstationUILayoutConfig>(() =>
    getWorkstationUILayout(effTableId, effEmpId)
  );

  useEffect(() => {
    const current = getWorkstationUILayout(effTableId, effEmpId);
    setLayout(current);
    applyUILayoutCssVariables(current);
  }, [effTableId, effEmpId]);

  useEffect(() => {
    const handleUpdate = () => {
      const fresh = getWorkstationUILayout(effTableId, effEmpId);
      setLayout(fresh);
      applyUILayoutCssVariables(fresh);
    };
    window.addEventListener(EVENT_NAME, handleUpdate);
    return () => window.removeEventListener(EVENT_NAME, handleUpdate);
  }, [effTableId, effEmpId]);

  const updateLiveLayout = useCallback(
    (patch: Partial<WorkstationUILayoutConfig>) => {
      const next = sanitizeUILayoutConfig({
        ...layout,
        ...patch,
        updatedAt: new Date().toISOString(),
      });
      setLayout(next);
      previewWorkstationUILayout(effTableId, effEmpId, next);
      scheduleSaveLayoutsToBas(readLocalMap());
    },
    [layout, effTableId, effEmpId]
  );

  const updateWidgetConfig = useCallback(
    (widgetId: string, patch: Partial<WidgetBoxConfig>) => {
      const existing = layout.widgets[widgetId] ||
        DEFAULT_WIDGETS_MAP[widgetId] || {
          id: widgetId,
          order: 10,
          colSpan: 24,
          widthPct: 100,
          heightPx: 0,
          offsetX: 0,
          offsetY: 0,
          zoom: 1,
          fontScale: 1,
          buttonScale: 1,
        };

      const nextPatch = { ...patch };
      if (typeof nextPatch.colSpan === 'number') {
        nextPatch.colSpan = Math.max(4, Math.min(24, Math.round(nextPatch.colSpan)));
        nextPatch.widthPct = Math.round((nextPatch.colSpan / 24) * 100);
      } else if (typeof nextPatch.widthPct === 'number') {
        nextPatch.colSpan = Math.max(4, Math.min(24, Math.round((nextPatch.widthPct / 100) * 24)));
        nextPatch.widthPct = Math.round((nextPatch.colSpan / 24) * 100);
      }

      const nextWidgets = {
        ...layout.widgets,
        [widgetId]: { ...existing, ...nextPatch, offsetX: 0, offsetY: 0, id: widgetId },
      };
      updateLiveLayout({ widgets: nextWidgets });
    },
    [layout.widgets, updateLiveLayout]
  );

  const updateElementStyle = useCallback(
    (elementKey: string, patch: Partial<ElementCustomStyle> | null) => {
      const nextStyles = { ...layout.elementStyles };
      if (patch === null) {
        delete nextStyles[elementKey];
      } else {
        const cur = nextStyles[elementKey] || { key: elementKey };
        nextStyles[elementKey] = { ...cur, ...patch, key: elementKey };
      }
      updateLiveLayout({ elementStyles: nextStyles });
    },
    [layout.elementStyles, updateLiveLayout]
  );

  return {
    layout,
    tableId: effTableId,
    employeeId: effEmpId,
    updateLiveLayout,
    updateWidgetConfig,
    updateElementStyle,
  };
}
