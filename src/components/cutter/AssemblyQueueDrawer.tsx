import React, { useEffect, useRef, useState, useMemo } from 'react';
import type { ProductionOrder, FabricCutTaskItem } from '../../types/domain';
import {
  useWorkstationUILayout,
  DEFAULT_WIDGETS_MAP,
  type QueueDockPosition,
  type QueueVisibilityMode,
} from '../../utils/uiLayoutManager';
import { getPrimaryOrderNumber, getSecondaryBasNumber } from '../../utils/orderNumberHelper';

export interface EnrichedDrawerOrder extends ProductionOrder {
  tableQueueRank: number;
  tablePrevOrderNumber?: string;
  tableTasks: (FabricCutTaskItem & { variant?: string })[];
  otherTableTasksCount: number;
  otherTableNames: string[];
}

interface AssemblyQueueDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  tableOrders: EnrichedDrawerOrder[];
  activeRollName?: string;
  recentlyCutTaskId?: string | null;
  tableId?: string;
}

interface ProductionQueueStripProps {
  tableOrders: EnrichedDrawerOrder[];
  workstationTitle?: string;
  activeRollName?: string;
  recentlyCutTaskId?: string | null;
  onOpenDrawer?: () => void;
  cutEventToken?: number;
  openRequestToken?: number;
  tableId?: string;
  employeeId?: string;
}

interface GroupedCurtainUnit {
  unitKey: string;
  curtainNumber: number;
  title: string;
  variantText: string;
  tasks: (FabricCutTaskItem & { variant?: string })[];
  doneCount: number;
  totalCount: number;
  isAllDone: boolean;
}

const formatTaskDimensions = (task: FabricCutTaskItem): string => {
  if (task.plisseFoldsCount && task.plisseFoldsCount > 0) {
    return `${task.cutWidthMm} мм • 🪗 ${task.plisseFoldsCount} скл.`;
  }
  if (task.cutHeightMm && task.cutHeightMm > 0) {
    return `${task.cutWidthMm}×${task.cutHeightMm} мм`;
  }
  return `${task.cutWidthMm} мм`;
};

function groupOrderTasksByCurtain(ord: EnrichedDrawerOrder): GroupedCurtainUnit[] {
  const unitsMap = new Map<
    string,
    {
      prodId: string;
      unitIdx: number;
      curtainNumberOverride?: number;
      title: string;
      variantText: string;
      tasks: (FabricCutTaskItem & { variant?: string })[];
    }
  >();

  (ord.products || []).forEach((prod, pIdx) => {
    const pid = String(prod.id || pIdx + 1);
    const qty = Math.max(1, prod.quantity || 1);
    for (let u = 0; u < qty; u++) {
      const key = `${pid}__${u}`;
      unitsMap.set(key, {
        prodId: pid,
        unitIdx: u,
        title: prod.name || 'Виріб',
        variantText: prod.variant || '',
        tasks: [],
      });
    }
  });

  ord.tableTasks.forEach((task, fallbackIdx) => {
    let matchedKey: string | null = null;

    if (task.curtainKey) {
      if (!unitsMap.has(task.curtainKey)) {
        unitsMap.set(task.curtainKey, {
          prodId: task.productId || 'item',
          unitIdx: fallbackIdx,
          curtainNumberOverride: task.curtainNumber,
          title: task.productName,
          variantText: task.variant || '',
          tasks: [],
        });
      }
      matchedKey = task.curtainKey;
    }

    if (!matchedKey) {
      // Очищаємо суфікси багатотканинних слотів і перекроїв: __slot1, -r0, -s2
      const cleanedId = task.id
        .replace(/__slot\d+/gi, '')
        .replace(/-r\d+$/i, '')
        .replace(/-s\d+$/i, '');

      for (const prod of ord.products || []) {
        const pid = String(prod.id || '');
        if (!pid) continue;
        const escapedPid = pid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const m1d = cleanedId.match(new RegExp(`-1d-${escapedPid}-\\d+-(\\d+)$`));
        if (m1d) {
          matchedKey = `${pid}__${m1d[1]}`;
          break;
        }
        const mSt = cleanedId.match(new RegExp(`-st-.+-${escapedPid}-(\\d+)$`));
        if (mSt) {
          matchedKey = `${pid}__${mSt[1]}`;
          break;
        }
      }

      if (!matchedKey) {
        const match1d = cleanedId.match(/-1d-([^-]+)-\d+-(\d+)$/);
        const matchSt = cleanedId.match(/-st-.+-([^-]+)-(\d+)$/);
        const matchRecut = cleanedId.match(/^recut-.+-([^-]+)-(\d+)-\d+-\d+$/);

        if (match1d) {
          matchedKey = `${match1d[1]}__${match1d[2]}`;
        } else if (matchSt) {
          matchedKey = `${matchSt[1]}__${matchSt[2]}`;
        } else if (matchRecut) {
          matchedKey = `${matchRecut[1]}__${matchRecut[2]}`;
        } else if (cleanedId.startsWith(`${ord.id}-`)) {
          const rest = cleanedId.slice(ord.id.length + 1);
          // Шукаємо точний збіг із префіксом prod.id
          for (const prod of ord.products || []) {
            const pid = String(prod.id || '');
            if (pid && rest.startsWith(`${pid}-`)) {
              const afterPid = rest.slice(pid.length + 1);
              const uMatch = afterPid.match(/^(\d+)/);
              if (uMatch) {
                matchedKey = `${pid}__${uMatch[1]}`;
                break;
              }
            }
          }
          if (!matchedKey) {
            const lastDash = rest.lastIndexOf('-');
            if (lastDash > 0) {
              const pid = rest.slice(0, lastDash);
              const uIdx = rest.slice(lastDash + 1);
              matchedKey = `${pid}__${uIdx}`;
            }
          }
        }
      }
    }

    if (!matchedKey || !unitsMap.has(matchedKey)) {
      const fallbackKey = `fallback__${fallbackIdx}`;
      if (!unitsMap.has(fallbackKey)) {
        unitsMap.set(fallbackKey, {
          prodId: 'item',
          unitIdx: fallbackIdx,
          curtainNumberOverride: task.curtainNumber,
          title: task.productName,
          variantText: task.variant || '',
          tasks: [],
        });
      }
      matchedKey = fallbackKey;
    }

    const bucket = unitsMap.get(matchedKey)!;
    bucket.tasks.push(task);
    if (task.curtainNumber && !bucket.curtainNumberOverride) {
      bucket.curtainNumberOverride = task.curtainNumber;
    }
    if (!bucket.variantText && task.variant) {
      bucket.variantText = task.variant;
    }
  });

  const result: GroupedCurtainUnit[] = [];
  let counter = 0;

  for (const [key, group] of unitsMap.entries()) {
    if (group.tasks.length === 0) continue;
    counter += 1;
    const doneCount = group.tasks.filter((t) => t.isCut).length;
    result.push({
      unitKey: key,
      curtainNumber: group.curtainNumberOverride || counter,
      title: group.title,
      variantText: group.variantText,
      tasks: group.tasks,
      doneCount,
      totalCount: group.tasks.length,
      isAllDone: doneCount === group.tasks.length,
    });
  }

  result.sort((a, b) => a.curtainNumber - b.curtainNumber);

  return result;
}

function resolveHighlightedTaskIds(
  sortedOrders: EnrichedDrawerOrder[],
  activeRollName?: string,
  recentlyCutTaskId?: string | null
): {
  freshCutId: string | null;
  currentNextId: string | null;
  detectedMaterialName: string;
} {
  const allTasks = sortedOrders.flatMap((o) => o.tableTasks);
  if (allTasks.length === 0) {
    return { freshCutId: null, currentNextId: null, detectedMaterialName: '' };
  }

  let detectedMaterialName = activeRollName || '';
  if (!detectedMaterialName && recentlyCutTaskId) {
    const recTask = allTasks.find((t) => t.id === recentlyCutTaskId);
    if (recTask) {
      detectedMaterialName = recTask.productName || recTask.fabricName || '';
    }
  }
  if (!detectedMaterialName) {
    const byProd = new Map<string, { cut: number; total: number }>();
    allTasks.forEach((t) => {
      const key = t.productName || t.fabricName || '';
      const cur = byProd.get(key) || { cut: 0, total: 0 };
      cur.total += 1;
      if (t.isCut) cur.cut += 1;
      byProd.set(key, cur);
    });
    for (const [key, stat] of byProd.entries()) {
      if (stat.cut > 0 && stat.cut < stat.total) {
        detectedMaterialName = key;
        break;
      }
    }
  }

  let freshCutId: string | null = recentlyCutTaskId || null;
  if (!freshCutId) {
    const cutTasksInActive = detectedMaterialName
      ? allTasks.filter(
          (t) =>
            t.isCut &&
            (t.productName === detectedMaterialName || t.fabricName === detectedMaterialName)
        )
      : allTasks.filter((t) => t.isCut);

    if (cutTasksInActive.length > 0) {
      freshCutId = cutTasksInActive[cutTasksInActive.length - 1].id;
    }
  }

  let currentNextId: string | null = null;
  if (detectedMaterialName) {
    const nextInMaterial = allTasks.find(
      (t) =>
        !t.isCut &&
        (t.productName === detectedMaterialName || t.fabricName === detectedMaterialName)
    );
    if (nextInMaterial) {
      currentNextId = nextInMaterial.id;
    }
  }
  if (!currentNextId) {
    const firstUncut = allTasks.find((t) => !t.isCut);
    if (firstUncut) {
      currentNextId = firstUncut.id;
    }
  }

  return { freshCutId, currentNextId, detectedMaterialName };
}

/**
 * Єдина універсальна панель черги для всіх робочих столів (2D, 1D, Збірка, Диспетчер):
 * 4 позиції (Зверху / Знизу / Зліва / Справа), 2 режими (Фіксована / Ховається),
 * опціональне авто-відкриття при відміченні деталі з таймером автозакриття та вбудоване меню ⚙️.
 */
export const ProductionQueueStrip: React.FC<ProductionQueueStripProps> = ({
  tableOrders,
  workstationTitle = 'Черга столу',
  activeRollName,
  recentlyCutTaskId,
  cutEventToken = 0,
  openRequestToken = 0,
  tableId,
  employeeId,
}) => {
  const focusUnitRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastCutTokenRef = useRef<number>(cutEventToken);
  const lastOpenTokenRef = useRef<number>(openRequestToken);

  const { layout, updateLiveLayout } = useWorkstationUILayout(tableId, employeeId);

  const [isOverlayOpen, setIsOverlayOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [autoClosePaused, setAutoClosePaused] = useState(false);

  const dockPos: QueueDockPosition =
    layout.queueDockPosition ||
    (layout.queueStripPosition === 'bottom' ? 'bottom' : 'top');
  const visibilityMode: QueueVisibilityMode =
    layout.queueVisibilityMode ||
    (layout.queueStripPosition === 'collapsed' ? 'auto_hide' : 'pinned');
  const autoOpenOnCut = Boolean(layout.queueAutoOpenOnCut);
  const autoCloseSeconds =
    typeof layout.queueAutoCloseSeconds === 'number' ? layout.queueAutoCloseSeconds : 4;

  const isSideDock = dockPos === 'left' || dockPos === 'right';
  const isLeftDock = dockPos === 'left';
  const drawerWidth = Math.max(280, Math.min(640, layout.drawerWidthPx || 410));
  const cardWidthPx = Math.max(layout.queueCardWidthPx || 260, 220);

  const flowDir = isSideDock
    ? layout.queueFlowDirection === 'bottom_to_top'
      ? 'bottom_to_top'
      : 'top_to_bottom'
    : layout.queueFlowDirection === 'wrap'
    ? 'wrap'
    : 'left_to_right';

  const isHiddenSection = (layout.hiddenSections || []).includes('queue_strip');

  const sortedOrders = useMemo(() => {
    return [...tableOrders].sort(
      (a, b) => (a.tableQueueRank || 0) - (b.tableQueueRank || 0)
    );
  }, [tableOrders]);

  const { freshCutId, currentNextId } = useMemo(
    () => resolveHighlightedTaskIds(sortedOrders, activeRollName, recentlyCutTaskId),
    [sortedOrders, activeRollName, recentlyCutTaskId]
  );

  // Компактне зведення для 1-рядкової згорнутої плашки (Місце #N • Штора #M)
  const activeSummary = useMemo(() => {
    if (sortedOrders.length === 0) return null;
    const targetTaskId = freshCutId || currentNextId;
    for (const ord of sortedOrders) {
      const units = groupOrderTasksByCurtain(ord);
      if (targetTaskId) {
        const foundUnit = units.find((u) => u.tasks.some((t) => t.id === targetTaskId));
        if (foundUnit) {
          return {
            rank: ord.tableQueueRank,
            orderNumber: getPrimaryOrderNumber(ord),
            curtainNumber: foundUnit.curtainNumber,
            doneCount: foundUnit.doneCount,
            totalCount: foundUnit.totalCount,
            isFresh: Boolean(freshCutId && foundUnit.tasks.some((t) => t.id === freshCutId)),
          };
        }
      }
    }
    const firstOrd = sortedOrders[0];
    const firstUnits = groupOrderTasksByCurtain(firstOrd);
    const firstUnit = firstUnits.find((u) => !u.isAllDone) || firstUnits[0];
    return {
      rank: firstOrd.tableQueueRank,
      orderNumber: getPrimaryOrderNumber(firstOrd),
      curtainNumber: firstUnit?.curtainNumber || 1,
      doneCount: firstUnit?.doneCount || 0,
      totalCount: firstUnit?.totalCount || firstOrd.tableTasks.length,
      isFresh: false,
    };
  }, [sortedOrders, freshCutId, currentNextId]);

  // Зсув основного вікна ТІЛЬКИ коли бічна панель закріплена (pinned).
  // У режимі «Ховається» (auto_hide) панель відкривається поверх як оверлей — кнопки різу не стрибають!
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const shouldShiftBody =
      !isHiddenSection &&
      sortedOrders.length > 0 &&
      isSideDock &&
      visibilityMode === 'pinned';

    if (shouldShiftBody) {
      if (isLeftDock) {
        document.body.style.paddingLeft = `${drawerWidth + 6}px`;
        document.body.style.paddingRight = '0px';
      } else {
        document.body.style.paddingRight = `${drawerWidth + 6}px`;
        document.body.style.paddingLeft = '0px';
      }
      document.body.style.transition = 'padding 0.15s ease-out';
    } else {
      document.body.style.paddingLeft = '0px';
      document.body.style.paddingRight = '0px';
    }

    return () => {
      document.body.style.paddingLeft = '0px';
      document.body.style.paddingRight = '0px';
    };
  }, [isHiddenSection, sortedOrders.length, isSideDock, isLeftDock, visibilityMode, drawerWidth]);

  // Реакція на подію відмічення / різу деталі
  useEffect(() => {
    if (cutEventToken > 0 && cutEventToken !== lastCutTokenRef.current) {
      lastCutTokenRef.current = cutEventToken;
      if (visibilityMode === 'auto_hide' && autoOpenOnCut) {
        setIsOverlayOpen(true);
        setAutoClosePaused(false);
      }
    }
  }, [cutEventToken, visibilityMode, autoOpenOnCut]);

  // Реакція на зовнішній запит відкриття (напр., кнопка «📏 Стопка» у Диспетчера)
  useEffect(() => {
    if (openRequestToken > 0 && openRequestToken !== lastOpenTokenRef.current) {
      lastOpenTokenRef.current = openRequestToken;
      if (visibilityMode === 'auto_hide') {
        setIsOverlayOpen(true);
        setAutoClosePaused(true);
      }
    }
  }, [openRequestToken, visibilityMode]);

  // Автозакриття оверлею через N секунд після автоматичного відкриття (ставиться на паузу при дотику)
  useEffect(() => {
    if (
      visibilityMode !== 'auto_hide' ||
      !isOverlayOpen ||
      autoClosePaused ||
      isSettingsOpen ||
      autoCloseSeconds <= 0
    ) {
      return;
    }
    const timer = setTimeout(() => {
      setIsOverlayOpen(false);
    }, autoCloseSeconds * 1000);
    return () => clearTimeout(timer);
  }, [
    visibilityMode,
    isOverlayOpen,
    autoClosePaused,
    isSettingsOpen,
    autoCloseSeconds,
    cutEventToken,
  ]);

  // Плавна прокрутка до свіжої або поточної штори, коли панель видима
  const isPanelContentVisible = visibilityMode === 'pinned' || isOverlayOpen;
  useEffect(() => {
    if (!isPanelContentVisible || !recentlyCutTaskId || !focusUnitRef.current) return;
    focusUnitRef.current.scrollIntoView({
      behavior: 'smooth',
      inline: 'center',
      block: isSideDock ? 'center' : 'nearest',
    });
  }, [recentlyCutTaskId, isPanelContentVisible, isSideDock]);

  if (sortedOrders.length === 0 || isHiddenSection) return null;

  const orderedForDisplay =
    isSideDock && flowDir === 'bottom_to_top'
      ? [...sortedOrders].reverse()
      : sortedOrders;

  const scrollStripBy = (delta: number) => {
    scrollContainerRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const handleDockPositionChange = (nextPos: QueueDockPosition) => {
    const patch: Partial<typeof layout> = {
      queueDockPosition: nextPos,
    };
    if (nextPos === 'top' || nextPos === 'bottom') {
      patch.queueStripPosition = nextPos;
      const prevBox = layout.widgets?.queue_strip || DEFAULT_WIDGETS_MAP.queue_strip;
      patch.widgets = {
        ...(layout.widgets || {}),
        queue_strip: {
          ...prevBox,
          order: nextPos === 'bottom' ? 90 : 1,
        },
      };
      if (
        layout.queueFlowDirection === 'top_to_bottom' ||
        layout.queueFlowDirection === 'bottom_to_top'
      ) {
        patch.queueFlowDirection = 'left_to_right';
      }
    } else {
      patch.drawerPosition = nextPos;
      if (
        layout.queueFlowDirection === 'left_to_right' ||
        layout.queueFlowDirection === 'wrap'
      ) {
        patch.queueFlowDirection = 'top_to_bottom';
      }
    }
    updateLiveLayout(patch);
  };

  const handleVisibilityModeChange = (nextMode: QueueVisibilityMode) => {
    updateLiveLayout({
      queueVisibilityMode: nextMode,
      queueStripPosition:
        nextMode === 'auto_hide'
          ? 'collapsed'
          : dockPos === 'bottom'
          ? 'bottom'
          : 'top',
    });
    if (nextMode === 'pinned') {
      setIsOverlayOpen(false);
    }
  };

  const handleStartResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = drawerWidth;

    const onMove = (moveEv: PointerEvent) => {
      const delta = isLeftDock ? moveEv.clientX - startX : startX - moveEv.clientX;
      const nextW = Math.max(280, Math.min(620, Math.round(startW + delta)));
      updateLiveLayout({ drawerWidthPx: nextW });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const renderSettingsPanel = () => {
    if (!isSettingsOpen) return null;
    return (
      <div
        onPointerDown={() => setAutoClosePaused(true)}
        className="mt-2 p-3 rounded-xl bg-slate-950 border border-sky-500/60 shadow-xl space-y-3 text-xs sm:text-sm"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-2">
          <span className="font-black text-sky-300 flex items-center gap-1.5">
            <span>⚙️</span> Налаштування панелі черги (для цього столу)
          </span>
          <button
            type="button"
            onClick={() => setIsSettingsOpen(false)}
            className="min-w-[38px] min-h-[38px] rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer flex items-center justify-center"
          >
            ✕
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* 1. Розташування на екрані */}
          <div className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300 block">
              1. Розташування на екрані:
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'top', label: '⬆ Зверху' },
                  { id: 'bottom', label: '⬇ Знизу' },
                  { id: 'left', label: '⬅ Зліва' },
                  { id: 'right', label: '➡ Справа' },
                ] as const
              ).map((pos) => (
                <button
                  key={pos.id}
                  type="button"
                  onClick={() => handleDockPositionChange(pos.id)}
                  className={`min-h-[42px] px-2.5 py-1.5 rounded-xl font-bold border cursor-pointer transition-all ${
                    dockPos === pos.id
                      ? 'bg-sky-600 border-sky-400 text-white shadow'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  {pos.label}
                </button>
              ))}
            </div>
          </div>

          {/* 2. Режим відображення */}
          <div className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300 block">
              2. Режим відображення:
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => handleVisibilityModeChange('pinned')}
                className={`min-h-[42px] px-3 py-1.5 rounded-xl font-bold border cursor-pointer transition-all ${
                  visibilityMode === 'pinned'
                    ? 'bg-emerald-600 border-emerald-400 text-white shadow'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                📌 Фіксована
              </button>
              <button
                type="button"
                onClick={() => handleVisibilityModeChange('auto_hide')}
                className={`min-h-[42px] px-3 py-1.5 rounded-xl font-bold border cursor-pointer transition-all ${
                  visibilityMode === 'auto_hide'
                    ? 'bg-amber-600 border-amber-400 text-white shadow'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                🙈 Ховається
              </button>
            </div>
          </div>

          {/* 3. Реакція на відмічення / різ деталі */}
          <div className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300 block">
              3. При відміченні / різі деталі:
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => updateLiveLayout({ queueAutoOpenOnCut: false })}
                className={`min-h-[42px] px-3 py-1.5 rounded-xl font-bold border cursor-pointer transition-all ${
                  !autoOpenOnCut
                    ? 'bg-slate-700 border-slate-400 text-white shadow'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                🔕 Не відкривати
              </button>
              <button
                type="button"
                onClick={() => updateLiveLayout({ queueAutoOpenOnCut: true })}
                className={`min-h-[42px] px-3 py-1.5 rounded-xl font-bold border cursor-pointer transition-all ${
                  autoOpenOnCut
                    ? 'bg-sky-600 border-sky-400 text-white shadow'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                🔔 Відкривати
              </button>
            </div>
            {visibilityMode === 'auto_hide' && autoOpenOnCut && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <span className="text-xs text-slate-400">Автозакриття:</span>
                {(
                  [
                    { sec: 0, label: 'Вручну' },
                    { sec: 4, label: '4 сек' },
                    { sec: 6, label: '6 сек' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.sec}
                    type="button"
                    onClick={() => updateLiveLayout({ queueAutoCloseSeconds: opt.sec })}
                    className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                      autoCloseSeconds === opt.sec
                        ? 'bg-amber-600 border-amber-400 text-white'
                        : 'bg-slate-900 border-slate-700 text-slate-300 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 4. Вигляд карток усередині панелі */}
          <div className="space-y-1.5">
            <span className="text-xs font-bold text-slate-300 block">
              4. Порядок карток усередині:
            </span>
            {isSideDock ? (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => updateLiveLayout({ queueFlowDirection: 'top_to_bottom' })}
                  className={`min-h-[42px] px-3 py-1.5 rounded-xl font-bold border cursor-pointer ${
                    flowDir === 'top_to_bottom'
                      ? 'bg-sky-600 border-sky-400 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  ⬇ Зверху вниз (#1→#N)
                </button>
                <button
                  type="button"
                  onClick={() => updateLiveLayout({ queueFlowDirection: 'bottom_to_top' })}
                  className={`min-h-[42px] px-3 py-1.5 rounded-xl font-bold border cursor-pointer ${
                    flowDir === 'bottom_to_top'
                      ? 'bg-sky-600 border-sky-400 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  ⬆ Знизу вверх
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => updateLiveLayout({ queueFlowDirection: 'left_to_right' })}
                  className={`min-h-[42px] px-3 py-1.5 rounded-xl font-bold border cursor-pointer ${
                    flowDir === 'left_to_right'
                      ? 'bg-sky-600 border-sky-400 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  ➡ В ряд (зліва направо)
                </button>
                <button
                  type="button"
                  onClick={() => updateLiveLayout({ queueFlowDirection: 'wrap' })}
                  className={`min-h-[42px] px-3 py-1.5 rounded-xl font-bold border cursor-pointer ${
                    flowDir === 'wrap'
                      ? 'bg-sky-600 border-sky-400 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  🧩 Плиткою
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderOrderCards = (verticalMode: boolean) => (
    <div
      ref={scrollContainerRef}
      className={`mt-2 gap-2.5 pb-1.5 ${
        verticalMode
          ? 'flex-1 overflow-y-auto space-y-2.5 pr-1'
          : flowDir === 'left_to_right'
          ? 'flex items-stretch overflow-x-auto touch-pan-x'
          : 'flex flex-wrap items-stretch'
      }`}
    >
      {orderedForDisplay.map((ord) => {
        const rawUnits = groupOrderTasksByCurtain(ord);
        if (rawUnits.length === 0) return null;

        const curtainUnits =
          verticalMode && flowDir === 'bottom_to_top'
            ? [...rawUnits].reverse()
            : rawUnits;

        const totalTasks = ord.tableTasks.length;
        const doneTasks = ord.tableTasks.filter((t) => t.isCut).length;
        const isAllDone = totalTasks > 0 && doneTasks === totalTasks;
        const isUrgent = Boolean(ord.isUrgent || ord.urgentRequest?.status === 'approved');
        const isFirstOrder = ord.tableQueueRank === 1;

        return (
          <div
            key={ord.id}
            className={`${
              verticalMode ? 'w-full' : 'shrink-0'
            } p-2.5 rounded-xl border flex flex-col justify-between gap-2 transition-all ${
              isUrgent
                ? 'bg-red-950/30 border-red-500/80'
                : isAllDone
                ? 'bg-emerald-950/20 border-emerald-700/60 opacity-85'
                : 'bg-slate-950/90 border-slate-800'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-1.5">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`px-2 py-0.5 rounded-md text-xs font-mono font-black shrink-0 ${
                    isFirstOrder
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-slate-800 text-amber-300 border border-slate-700'
                  }`}
                >
                  Місце #{ord.tableQueueRank}
                </span>
                <span className="font-mono font-black text-xs sm:text-sm text-white truncate">
                  ЗК #{getPrimaryOrderNumber(ord)}
                </span>
                {getSecondaryBasNumber(ord) && (
                  <span className="text-xs font-mono text-slate-400">
                    [{getSecondaryBasNumber(ord)}]
                  </span>
                )}
                <span className="text-xs text-slate-300 truncate">
                  ({ord.customerName || 'Покупець'})
                </span>
              </div>

              <div className="flex items-center gap-2 text-xs shrink-0">
                <span className="text-slate-300 font-mono">
                  {isFirstOrder
                    ? verticalMode && flowDir === 'bottom_to_top'
                      ? '🟢 Внизу №1'
                      : '🟢 Перше №1'
                    : `👉 За #${ord.tablePrevOrderNumber}`}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md font-mono font-black border ${
                    isAllDone
                      ? 'bg-emerald-950 text-emerald-300 border-emerald-600'
                      : doneTasks > 0
                      ? 'bg-sky-950 text-sky-300 border-sky-600'
                      : 'bg-slate-900 text-slate-300 border-slate-700'
                  }`}
                >
                  Штор: {curtainUnits.filter((u) => u.isAllDone).length}/
                  {curtainUnits.length} ({doneTasks}/{totalTasks} дет.)
                </span>
              </div>
            </div>

            <div
              className={`gap-2 ${
                verticalMode
                  ? 'flex flex-col'
                  : flowDir === 'wrap'
                  ? 'flex flex-wrap items-stretch'
                  : 'flex items-stretch'
              }`}
            >
              {curtainUnits.map((unit) => {
                const hasFreshCut = unit.tasks.some((t) => t.id === freshCutId);
                const hasCurrentNext = unit.tasks.some((t) => t.id === currentNextId);
                const shouldFocus = hasFreshCut || (!freshCutId && hasCurrentNext);

                return (
                  <div
                    key={unit.unitKey}
                    ref={shouldFocus ? focusUnitRef : null}
                    style={{
                      width: verticalMode ? '100%' : `${cardWidthPx}px`,
                    }}
                    className={`shrink-0 p-2 rounded-xl border transition-all flex flex-col justify-between gap-1.5 ${
                      hasFreshCut
                        ? 'bg-amber-950/90 border-2 border-amber-400 text-amber-100 shadow-md'
                        : hasCurrentNext
                        ? 'bg-sky-950/90 border-2 border-sky-400 text-sky-100 shadow-md'
                        : unit.isAllDone
                        ? 'bg-emerald-950/35 border-emerald-700/70 text-slate-200'
                        : 'bg-slate-900/95 border-slate-800 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5 border-b border-white/10 pb-1">
                      <span className="font-mono font-black text-xs text-white truncate">
                        Штора #{unit.curtainNumber}: {unit.title}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded font-mono font-black text-xs shrink-0 ${
                          unit.isAllDone
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-slate-800 text-amber-300'
                        }`}
                      >
                        {unit.doneCount}/{unit.totalCount}
                      </span>
                    </div>

                    {unit.variantText && (
                      <div
                        className="text-xs font-mono text-sky-300 truncate leading-snug"
                        title={unit.variantText}
                      >
                        {unit.variantText}
                      </div>
                    )}

                    <div className="space-y-1 pt-0.5">
                      {unit.tasks.map((task) => {
                        const isTaskFresh = task.id === freshCutId;
                        const isTaskNext = task.id === currentNextId;
                        const partLabel =
                          unit.tasks.length > 1 ? task.productName : task.fabricName;

                        return (
                          <div
                            key={task.id}
                            className={`px-2 py-1 rounded-lg flex items-center justify-between gap-1.5 font-mono text-xs ${
                              isTaskFresh
                                ? 'bg-amber-400 text-slate-950 font-black'
                                : isTaskNext
                                ? 'bg-sky-400 text-slate-950 font-black'
                                : task.isCut
                                ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-700/60'
                                : 'bg-slate-950 text-slate-200'
                            }`}
                          >
                            <span className="truncate">
                              {isTaskFresh
                                ? '✂️ '
                                : isTaskNext
                                ? '🎯 '
                                : task.isCut
                                ? '✓ '
                                : '• '}
                              {partLabel}
                            </span>
                            <span className="font-bold shrink-0">
                              {formatTaskDimensions(task)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );

  // Компактна 1-рядкова плашка для режиму «Ховається» (auto_hide)
  const renderCollapsedBar = () => {
    const posLabel =
      dockPos === 'left'
        ? 'Зліва'
        : dockPos === 'right'
        ? 'Справа'
        : dockPos === 'bottom'
        ? 'Знизу'
        : 'Зверху';

    return (
      <div className="bg-slate-900/95 border border-sky-500/40 rounded-2xl px-3 py-1.5 shadow-md select-none">
        <div className="flex flex-wrap items-center justify-between gap-2 min-h-[44px]">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="text-xs sm:text-sm font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
              <span>📏</span>
              <span className="truncate">{workstationTitle}</span>
            </span>

            <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-300 font-mono">
              ЗК: <b className="text-white">{sortedOrders.length}</b>
            </span>

            {activeSummary && (
              <span
                className={`px-2.5 py-1 rounded-lg border font-mono text-xs font-bold ${
                  activeSummary.isFresh
                    ? 'bg-amber-950/70 border-amber-400 text-amber-200'
                    : 'bg-sky-950/60 border-sky-600/60 text-sky-200'
                }`}
              >
                Місце #{activeSummary.rank} (#{activeSummary.orderNumber}) • Штора #
                {activeSummary.curtainNumber} ({activeSummary.doneCount}/{activeSummary.totalCount})
              </span>
            )}

            <span className="hidden sm:inline-block text-[11px] text-slate-400 font-mono">
              [{posLabel} • {autoOpenOnCut ? '🔔 авто-відкриття' : '🔕 без авто'}]
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAutoClosePaused(true);
                setIsOverlayOpen((prev) => !prev);
              }}
              className="min-h-[42px] px-4 py-1.5 rounded-xl bg-sky-600/25 hover:bg-sky-600/45 border border-sky-400/70 text-sky-200 text-xs sm:text-sm font-black cursor-pointer flex items-center gap-1.5"
            >
              <span>{isOverlayOpen ? '✕ Закрити чергу' : '▼ Відкрити чергу'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsSettingsOpen((prev) => !prev)}
              className={`min-w-[42px] min-h-[42px] px-3 py-1.5 rounded-xl border text-xs sm:text-sm font-bold cursor-pointer flex items-center justify-center gap-1 ${
                isSettingsOpen
                  ? 'bg-amber-600 border-amber-400 text-white'
                  : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-200'
              }`}
              title="Налаштування панелі черги"
            >
              <span>⚙️</span>
            </button>
          </div>
        </div>

        {!isOverlayOpen && renderSettingsPanel()}
      </div>
    );
  };

  // ВАРІАНТ A: БІЧНА ПАНЕЛЬ (ЗЛІВА або СПРАВА) — єдина на екрані
  if (isSideDock) {
    const showSidebar = visibilityMode === 'pinned' || isOverlayOpen;
    const isOverlay = visibilityMode === 'auto_hide';

    return (
      <>
        {isOverlay && renderCollapsedBar()}

        {isOverlay && isOverlayOpen && (
          <div
            onClick={() => setIsOverlayOpen(false)}
            className="fixed inset-0 z-30 bg-slate-950/35"
          />
        )}

        {showSidebar && (
          <div
            onPointerDown={() => setAutoClosePaused(true)}
            onTouchStart={() => setAutoClosePaused(true)}
            className={`fixed inset-y-0 ${isLeftDock ? 'left-0' : 'right-0'} z-40 flex select-none`}
          >
            {!isLeftDock && (
              <div
                onPointerDown={handleStartResize}
                title="Потягніть межу вліво/вправо, щоб змінити ширину панелі черги"
                className="w-5 h-full cursor-ew-resize touch-none bg-sky-500/20 hover:bg-amber-400/70 transition-colors flex items-center justify-center border-l border-sky-500/40"
              >
                <span className="text-sky-200 font-black text-sm leading-none pointer-events-none">
                  ⋮
                </span>
              </div>
            )}

            <div
              style={{ width: `${drawerWidth}px` }}
              className="h-full bg-slate-900 border-sky-500/70 shadow-2xl flex flex-col p-3"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-base">📏</span>
                  <h3 className="text-xs sm:text-sm font-black text-amber-300 uppercase tracking-wider truncate">
                    {workstationTitle}
                  </h3>
                  <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-300 font-mono shrink-0">
                    {sortedOrders.length}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      handleVisibilityModeChange(
                        visibilityMode === 'pinned' ? 'auto_hide' : 'pinned'
                      )
                    }
                    className={`min-h-[42px] px-2.5 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                      visibilityMode === 'pinned'
                        ? 'bg-emerald-600/25 border-emerald-400 text-emerald-200'
                        : 'bg-slate-800 border-slate-700 text-slate-200 hover:text-white'
                    }`}
                    title={
                      visibilityMode === 'pinned'
                        ? 'Перевести в режим «Ховається»'
                        : 'Закріпити панель на екрані'
                    }
                  >
                    {visibilityMode === 'pinned' ? '📌 Фікс' : '📌 Закріпити'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsSettingsOpen((prev) => !prev)}
                    className={`min-w-[42px] min-h-[42px] rounded-xl border text-sm font-bold cursor-pointer flex items-center justify-center ${
                      isSettingsOpen
                        ? 'bg-amber-600 border-amber-400 text-white'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                    }`}
                    title="Налаштування панелі черги"
                  >
                    ⚙️
                  </button>

                  {isOverlay && (
                    <button
                      type="button"
                      onClick={() => setIsOverlayOpen(false)}
                      className="min-w-[42px] min-h-[42px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-bold cursor-pointer flex items-center justify-center"
                      title="Закрити"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>

              {renderSettingsPanel()}
              {renderOrderCards(true)}

              <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
                <span>Ширина: {drawerWidth} px</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleDockPositionChange('top')}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer"
                  >
                    ⬆ Зверху
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDockPositionChange('bottom')}
                    className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer"
                  >
                    ⬇ Знизу
                  </button>
                </div>
              </div>
            </div>

            {isLeftDock && (
              <div
                onPointerDown={handleStartResize}
                title="Потягніть межу вліво/вправо, щоб змінити ширину панелі черги"
                className="w-5 h-full cursor-ew-resize touch-none bg-sky-500/20 hover:bg-amber-400/70 transition-colors flex items-center justify-center border-r border-sky-500/40"
              >
                <span className="text-sky-200 font-black text-sm leading-none pointer-events-none">
                  ⋮
                </span>
              </div>
            )}
          </div>
        )}
      </>
    );
  }

  // ВАРІАНТ B: ГОРИЗОНТАЛЬНА ПАНЕЛЬ (ЗВЕРХУ або ЗНИЗУ) — у режимі «Ховається» (оверлей поверх робочої зони)
  if (visibilityMode === 'auto_hide') {
    return (
      <>
        {renderCollapsedBar()}

        {isOverlayOpen && (
          <>
            <div
              onClick={() => setIsOverlayOpen(false)}
              className="fixed inset-0 z-30 bg-slate-950/40"
            />
            <div
              onPointerDown={() => setAutoClosePaused(true)}
              onTouchStart={() => setAutoClosePaused(true)}
              className={`fixed inset-x-3 ${
                dockPos === 'bottom' ? 'bottom-3' : 'top-3'
              } z-40 max-h-[60vh] flex flex-col bg-slate-900 border-2 border-sky-500/80 rounded-2xl p-3 shadow-2xl select-none`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs sm:text-sm font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5 truncate">
                    <span>📏</span>
                    <span className="truncate">{workstationTitle}</span>
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-300 font-mono">
                    ЗК: <b className="text-white">{sortedOrders.length}</b>
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap shrink-0">
                  {flowDir === 'left_to_right' && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => scrollStripBy(-Math.max(cardWidthPx + 40, 320))}
                        className="min-w-[42px] min-h-[42px] rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-sky-300 text-base font-black flex items-center justify-center cursor-pointer"
                        title="Прокрутити вліво"
                      >
                        ◀
                      </button>
                      <button
                        type="button"
                        onClick={() => scrollStripBy(Math.max(cardWidthPx + 40, 320))}
                        className="min-w-[42px] min-h-[42px] rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-sky-300 text-base font-black flex items-center justify-center cursor-pointer"
                        title="Прокрутити вправо"
                      >
                        ▶
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => handleVisibilityModeChange('pinned')}
                    className="min-h-[42px] px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/70 text-emerald-200 text-xs sm:text-sm font-bold cursor-pointer"
                  >
                    📌 Закріпити
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsSettingsOpen((prev) => !prev)}
                    className={`min-w-[42px] min-h-[42px] px-3 py-1.5 rounded-xl border text-xs sm:text-sm font-bold cursor-pointer flex items-center justify-center ${
                      isSettingsOpen
                        ? 'bg-amber-600 border-amber-400 text-white'
                        : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-200'
                    }`}
                    title="Налаштування панелі черги"
                  >
                    ⚙️
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsOverlayOpen(false)}
                    className="min-h-[42px] px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs sm:text-sm font-black cursor-pointer"
                  >
                    ✕ Закрити
                  </button>
                </div>
              </div>

              {renderSettingsPanel()}
              <div className="overflow-y-auto min-h-0">{renderOrderCards(false)}</div>
            </div>
          </>
        )}
      </>
    );
  }

  // ВАРІАНТ C: ГОРИЗОНТАЛЬНА ФІКСОВАНА ПАНЕЛЬ (ЗВЕРХУ або ЗНИЗУ — за замовчуванням)
  return (
    <div className="bg-slate-900/95 border border-sky-500/40 rounded-2xl p-2.5 shadow-lg select-none">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <button
            type="button"
            data-ui-key="queue_btn_collapse"
            onClick={() => handleVisibilityModeChange('auto_hide')}
            className="min-h-[42px] px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-amber-300 text-xs sm:text-sm font-mono font-bold cursor-pointer shrink-0"
            title="Перевести панель черги в режим «Ховається»"
          >
            🙈 Сховати
          </button>

          <span
            data-ui-key="queue_title_label"
            className="text-xs sm:text-sm font-black uppercase tracking-wider text-amber-300 flex items-center gap-1.5 truncate"
          >
            <span>📏</span>
            <span className="truncate">{workstationTitle}</span>
          </span>

          <span
            data-ui-key="queue_count_badge"
            className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-300 font-mono shrink-0"
          >
            ЗК: <b className="text-white">{sortedOrders.length}</b>
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {flowDir === 'left_to_right' && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => scrollStripBy(-Math.max(cardWidthPx + 40, 320))}
                className="min-w-[44px] min-h-[44px] rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-sky-300 text-base font-black flex items-center justify-center cursor-pointer"
                title="Прокрутити вліво"
              >
                ◀
              </button>
              <button
                type="button"
                onClick={() => scrollStripBy(Math.max(cardWidthPx + 40, 320))}
                className="min-w-[44px] min-h-[44px] rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-sky-300 text-base font-black flex items-center justify-center cursor-pointer"
                title="Прокрутити вправо"
              >
                ▶
              </button>
            </div>
          )}

          <div
            data-ui-key="queue_flow_group"
            className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs font-mono"
          >
            {(
              [
                { id: 'left_to_right', label: '➡ В ряд', title: 'Зліва направо (стрічка)' },
                { id: 'wrap', label: '🧩 Плиткою', title: 'Авто-перенос під ширину вікна' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-ui-key={`queue_flow_${opt.id}`}
                title={opt.title}
                onClick={() => updateLiveLayout({ queueFlowDirection: opt.id })}
                className={`min-h-[38px] px-2.5 py-1 rounded-lg font-bold cursor-pointer transition-colors whitespace-nowrap ${
                  flowDir === opt.id
                    ? 'bg-sky-600 text-white shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-ui-key="queue_btn_settings"
            onClick={() => setIsSettingsOpen((prev) => !prev)}
            className={`min-h-[42px] px-3.5 py-1.5 rounded-xl border text-xs sm:text-sm font-black transition-all cursor-pointer flex items-center gap-1.5 shrink-0 ${
              isSettingsOpen
                ? 'bg-amber-600 border-amber-400 text-white'
                : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-sky-200'
            }`}
            title="Налаштувати розташування та поведінку панелі черги"
          >
            <span>⚙️</span>
            <span className="hidden sm:inline">Панель</span>
          </button>
        </div>
      </div>

      {renderSettingsPanel()}
      {renderOrderCards(false)}
    </div>
  );
};

/**
 * Залишено як сумісну заглушку: тепер у системі завжди використовується одна єдина панель `ProductionQueueStrip`.
 */
export const AssemblyQueueDrawer: React.FC<AssemblyQueueDrawerProps> = () => null;