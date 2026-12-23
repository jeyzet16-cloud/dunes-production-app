import React, { useEffect, useRef, useState, useMemo } from 'react';
import type { ProductionOrder, FabricCutTaskItem } from '../../types/domain';
import { useWorkstationUILayout } from '../../utils/uiLayoutManager';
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
  onOpenDrawer: () => void;
  tableId?: string;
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

export const ProductionQueueStrip: React.FC<ProductionQueueStripProps> = ({
  tableOrders,
  workstationTitle = 'Черга столу',
  activeRollName,
  recentlyCutTaskId,
  onOpenDrawer,
  tableId,
}) => {
  const focusUnitRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const { layout, updateLiveLayout } = useWorkstationUILayout(tableId);

  const sortedOrders = useMemo(() => {
    return [...tableOrders].sort(
      (a, b) => (a.tableQueueRank || 0) - (b.tableQueueRank || 0)
    );
  }, [tableOrders]);

  const { freshCutId, currentNextId } = useMemo(
    () => resolveHighlightedTaskIds(sortedOrders, activeRollName, recentlyCutTaskId),
    [sortedOrders, activeRollName, recentlyCutTaskId]
  );

  useEffect(() => {
    if (recentlyCutTaskId && focusUnitRef.current && layout.queueStripPosition !== 'collapsed') {
      focusUnitRef.current.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    }
  }, [recentlyCutTaskId, layout.queueStripPosition]);

  if (sortedOrders.length === 0) return null;
  if ((layout.hiddenSections || []).includes('queue_strip')) return null;

  const isCollapsed = layout.queueStripPosition === 'collapsed';
  const cardWidthPx = Math.max(layout.queueCardWidthPx || 260, 220);
  const flowDir = layout.queueFlowDirection || 'left_to_right';
  const isVerticalStack = flowDir === 'bottom_to_top' || flowDir === 'top_to_bottom';

  const orderedForDisplay =
    flowDir === 'bottom_to_top' ? [...sortedOrders].reverse() : sortedOrders;

  const scrollStripBy = (delta: number) => {
    scrollContainerRef.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <div className="bg-slate-900/95 border border-sky-500/40 rounded-2xl p-2.5 shadow-lg select-none">
      {/* Компактна шапка блоку черги */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <button
            type="button"
            data-ui-key="queue_btn_collapse"
            onClick={() =>
              updateLiveLayout({
                queueStripPosition: isCollapsed ? 'top' : 'collapsed',
              })
            }
            className="min-h-[42px] px-3 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-amber-300 text-xs sm:text-sm font-mono font-bold cursor-pointer shrink-0"
          >
            {isCollapsed ? '▶ Розгорнути' : '▼ Згорнути'}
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
          {!isCollapsed && flowDir === 'left_to_right' && (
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

          {!isCollapsed && (
            <div
              data-ui-key="queue_flow_group"
              className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs font-mono"
            >
              {(
                [
                  { id: 'left_to_right', label: '➡ В ряд', title: 'Зліва направо (стрічка)' },
                  { id: 'bottom_to_top', label: '⬆ Знизу', title: 'Стопка знизу вверх (#1 внизу)' },
                  { id: 'top_to_bottom', label: '⬇ Зверху', title: 'Вертикально зверху вниз' },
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
          )}

          <button
            type="button"
            data-ui-key="queue_btn_open_drawer"
            onClick={onOpenDrawer}
            className="min-h-[42px] px-3.5 py-1.5 rounded-xl bg-sky-600/25 hover:bg-sky-600/45 border border-sky-400/70 text-sky-200 text-xs sm:text-sm font-black transition-all cursor-pointer flex items-center gap-1.5 shrink-0"
          >
            <span>📌</span>
            <span>{layout.drawerPosition === 'left' ? 'Ліва стопка' : 'Права стопка'}</span>
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <div
          ref={scrollContainerRef}
          className={`mt-2 gap-2.5 pb-1.5 ${
            flowDir === 'left_to_right'
              ? 'flex items-stretch overflow-x-auto touch-pan-x'
              : flowDir === 'wrap'
              ? 'flex flex-wrap items-stretch'
              : 'flex flex-col overflow-y-auto max-h-[68vh]'
          }`}
        >
          {orderedForDisplay.map((ord) => {
            const rawUnits = groupOrderTasksByCurtain(ord);
            if (rawUnits.length === 0) return null;

            const curtainUnits =
              flowDir === 'bottom_to_top' ? [...rawUnits].reverse() : rawUnits;

            const totalTasks = ord.tableTasks.length;
            const doneTasks = ord.tableTasks.filter((t) => t.isCut).length;
            const isAllDone = totalTasks > 0 && doneTasks === totalTasks;
            const isUrgent = Boolean(ord.isUrgent || ord.urgentRequest?.status === 'approved');
            const isFirstOrder = ord.tableQueueRank === 1;

            return (
              <React.Fragment key={ord.id}>
                <div
                  className={`${
                    isVerticalStack ? 'w-full' : 'shrink-0'
                  } p-2.5 rounded-xl border flex flex-col justify-between gap-2 transition-all ${
                    isUrgent
                      ? 'bg-red-950/30 border-red-500/80'
                      : isAllDone
                      ? 'bg-emerald-950/20 border-emerald-700/60 opacity-85'
                      : 'bg-slate-950/90 border-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-1.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md text-xs font-mono font-black ${
                          isFirstOrder
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-slate-800 text-amber-300 border border-slate-700'
                        }`}
                      >
                        Місце #{ord.tableQueueRank}
                      </span>
                      <span className="font-mono font-black text-xs sm:text-sm text-white">
                        ЗК #{getPrimaryOrderNumber(ord)}
                      </span>
                      {getSecondaryBasNumber(ord) && (
                        <span className="text-xs font-mono text-slate-400">
                          [{getSecondaryBasNumber(ord)}]
                        </span>
                      )}
                      <span className="text-xs text-slate-300">
                        ({ord.customerName || 'Покупець'})
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <span className="text-slate-300 font-mono">
                        {isFirstOrder
                          ? flowDir === 'bottom_to_top'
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
                      isVerticalStack
                        ? 'grid grid-cols-1 sm:grid-cols-2'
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
                          onClick={onOpenDrawer}
                          style={{
                            width: isVerticalStack ? '100%' : `${cardWidthPx}px`,
                          }}
                          className={`shrink-0 p-2 rounded-xl border transition-all cursor-pointer flex flex-col justify-between gap-1.5 ${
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
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
};

/**
 * Бічна вертикальна панель розкладки столу на всю висоту екрана:
 * Підтримує розташування Справа або Зліва, динамічну ширину та зміну розміру перетягуванням межі.
 */
export const AssemblyQueueDrawer: React.FC<AssemblyQueueDrawerProps> = ({
  isOpen,
  onClose,
  tableOrders,
  activeRollName,
  recentlyCutTaskId,
  tableId,
}) => {
  const [isPinned, setIsPinned] = useState(true);
  const [stackDirection, setStackDirection] = useState<'bottom_up' | 'top_down'>('bottom_up');
  const activeUnitRef = useRef<HTMLDivElement | null>(null);
  const { layout, updateLiveLayout } = useWorkstationUILayout(tableId);

  const drawerWidth = layout.drawerWidthPx || 380;
  const isLeft = layout.drawerPosition === 'left';

  // Зміщуємо основний екран рівно на обрану майстром ширину бічної панелі
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isOpen) {
      if (isLeft) {
        document.body.style.paddingLeft = `${drawerWidth + 5}px`;
        document.body.style.paddingRight = '0px';
      } else {
        document.body.style.paddingRight = `${drawerWidth + 5}px`;
        document.body.style.paddingLeft = '0px';
      }
      document.body.style.transition = 'padding 0.15s ease-out';
    } else {
      document.body.style.paddingRight = '0px';
      document.body.style.paddingLeft = '0px';
    }
    return () => {
      document.body.style.paddingRight = '0px';
      document.body.style.paddingLeft = '0px';
    };
  }, [isOpen, drawerWidth, isLeft]);

  const handleStartResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = drawerWidth;

    const onMove = (moveEv: PointerEvent) => {
      const delta = isLeft ? moveEv.clientX - startX : startX - moveEv.clientX;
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

  const sortedDrawerOrders = useMemo(() => {
    return [...tableOrders].sort(
      (a, b) => (a.tableQueueRank || 0) - (b.tableQueueRank || 0)
    );
  }, [tableOrders]);

  const displayedDrawerOrders = useMemo(() => {
    return stackDirection === 'bottom_up'
      ? [...sortedDrawerOrders].reverse()
      : sortedDrawerOrders;
  }, [sortedDrawerOrders, stackDirection]);

  const { freshCutId, currentNextId } = useMemo(
    () => resolveHighlightedTaskIds(sortedDrawerOrders, activeRollName, recentlyCutTaskId),
    [sortedDrawerOrders, activeRollName, recentlyCutTaskId]
  );

  useEffect(() => {
    if (isOpen && recentlyCutTaskId && activeUnitRef.current) {
      activeUnitRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [isOpen, recentlyCutTaskId, stackDirection]);

  useEffect(() => {
    if (!isOpen || isPinned) return;
    const timer = setTimeout(() => {
      onClose();
    }, 6000);
    return () => clearTimeout(timer);
  }, [isOpen, isPinned, recentlyCutTaskId, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className={`fixed inset-y-0 ${
        isLeft ? 'left-0' : 'right-0'
      } z-40 flex select-none`}
    >
      {/* Інтерактивна сенсорна межа для зміни ширини панелі */}
      {!isLeft && (
        <div
          onPointerDown={handleStartResize}
          title="Потягніть межу вліво/вправо, щоб змінити ширину стопки"
          className="w-5 h-full cursor-ew-resize touch-none bg-sky-500/20 hover:bg-amber-400/70 transition-colors flex items-center justify-center border-l border-sky-500/40"
        >
          <span className="text-sky-200 font-black text-sm leading-none pointer-events-none">
            ⋮
          </span>
        </div>
      )}

      <div
        style={{ width: `${drawerWidth}px` }}
        className="h-full bg-slate-900 border-sky-500/80 shadow-2xl flex flex-col justify-between"
      >
        {/* Шапка вертикальної панелі */}
        <div className="p-3 bg-slate-950 border-b border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-base">📏</span>
              <h3 className="text-xs sm:text-sm font-black text-white uppercase tracking-wider truncate">
                Стопка ({isLeft ? 'Зліва' : 'Справа'})
              </h3>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  updateLiveLayout({ drawerPosition: isLeft ? 'right' : 'left' })
                }
                className="min-h-[42px] px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-bold cursor-pointer"
                title="Переставити панель стопки на інший бік екрана"
              >
                {isLeft ? '➡' : '⬅'}
              </button>
              <button
                type="button"
                onClick={() => setIsPinned(!isPinned)}
                className={`min-h-[42px] px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  isPinned
                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                📌 {isPinned ? 'Фікс' : 'Авто'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-w-[42px] min-h-[42px] bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white rounded-xl text-sm font-bold cursor-pointer flex items-center justify-center"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              onClick={() => setStackDirection('bottom_up')}
              className={`min-h-[42px] py-1.5 px-2.5 rounded-xl font-bold border cursor-pointer transition-all ${
                stackDirection === 'bottom_up'
                  ? 'bg-sky-600 border-sky-400 text-white'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              ⬆ Знизу вверх
            </button>
            <button
              type="button"
              onClick={() => setStackDirection('top_down')}
              className={`min-h-[42px] py-1.5 px-2.5 rounded-xl font-bold border cursor-pointer transition-all ${
                stackDirection === 'top_down'
                  ? 'bg-sky-600 border-sky-400 text-white'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              ⬇ Зверху вниз (#1➔#N)
            </button>
          </div>
        </div>

        {/* Вертикальний список замовлень та комплектів штор */}
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {displayedDrawerOrders.length === 0 ? (
            <div className="text-center py-12 text-slate-400 text-sm">
              Немає активних замовлень.
            </div>
          ) : (
            displayedDrawerOrders.map((ord) => {
              const rawUnits = groupOrderTasksByCurtain(ord);
              const orderedUnits =
                stackDirection === 'bottom_up' ? [...rawUnits].reverse() : rawUnits;

              const total = ord.tableTasks.length;
              const done = ord.tableTasks.filter((t) => t.isCut).length;
              const isAllDone = total > 0 && done === total;
              const isUrgent = Boolean(ord.isUrgent || ord.urgentRequest?.status === 'approved');

              return (
                <div
                  key={ord.id}
                  className={`p-3 rounded-xl border transition-all space-y-2 ${
                    isUrgent
                      ? 'bg-red-950/30 border-red-500/80'
                      : isAllDone
                      ? 'bg-emerald-950/20 border-emerald-800/60 opacity-85'
                      : 'bg-slate-950 border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 border-b border-slate-800 pb-1.5 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <span className="px-2 py-0.5 rounded font-mono font-black text-xs bg-emerald-500 text-slate-950 shrink-0">
                        Місце #{ord.tableQueueRank}
                      </span>
                      <span className="font-mono font-black text-white">
                        ЗК #{getPrimaryOrderNumber(ord)}
                      </span>
                      {getSecondaryBasNumber(ord) && (
                        <span className="text-xs font-mono text-slate-400">
                          [{getSecondaryBasNumber(ord)}]
                        </span>
                      )}
                      <span className="text-xs text-slate-300 truncate max-w-[120px]">
                        ({ord.customerName || 'Покупець'})
                      </span>
                    </div>
                    <span className="font-mono text-xs text-sky-300 font-bold shrink-0">
                      {done}/{total} дет.
                    </span>
                  </div>

                  <div className="space-y-2">
                    {orderedUnits.map((unit) => {
                      const hasFreshCut = unit.tasks.some((t) => t.id === freshCutId);
                      const hasCurrentNext = unit.tasks.some((t) => t.id === currentNextId);
                      const shouldAttachRef =
                        hasFreshCut || (!freshCutId && hasCurrentNext);

                      return (
                        <div
                          key={unit.unitKey}
                          ref={shouldAttachRef ? activeUnitRef : null}
                          className={`w-full p-2.5 rounded-xl border transition-all space-y-1.5 ${
                            hasFreshCut
                              ? 'bg-amber-950/95 border-2 border-amber-400 text-amber-100 shadow-md'
                              : hasCurrentNext
                              ? 'bg-sky-950/95 border-2 border-sky-400 text-sky-100 shadow-md'
                              : unit.isAllDone
                              ? 'bg-emerald-950/30 border-emerald-700/60 text-slate-200'
                              : 'bg-slate-900 border-slate-800 text-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="font-mono font-black text-xs text-white">
                              Штора #{unit.curtainNumber}: {unit.title}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded font-mono font-black text-xs shrink-0 ${
                                unit.isAllDone
                                  ? 'bg-emerald-500 text-slate-950'
                                  : 'bg-slate-800 text-amber-300'
                              }`}
                            >
                              {unit.doneCount}/{unit.totalCount}
                            </span>
                          </div>

                          {unit.variantText && (
                            <div className="text-xs font-mono text-sky-300 leading-snug">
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
                                  className={`px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 font-mono text-xs ${
                                    isTaskFresh
                                      ? 'bg-amber-400 text-slate-950 font-black'
                                      : isTaskNext
                                      ? 'bg-sky-400 text-slate-950 font-black'
                                      : task.isCut
                                      ? 'bg-emerald-950/80 border border-emerald-600/60 text-emerald-200 font-bold'
                                      : 'bg-slate-950 border border-slate-800 text-slate-200'
                                  }`}
                                >
                                  <span className="truncate">
                                    {isTaskFresh
                                      ? '✂️ Свіжа: '
                                      : isTaskNext
                                      ? '🎯 Поточна: '
                                      : task.isCut
                                      ? '✓ '
                                      : '• '}
                                    {partLabel}
                                  </span>
                                  <span className="font-black shrink-0">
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
            })
          )}
        </div>

        <div className="p-2.5 bg-slate-950 border-t border-slate-800 flex justify-between items-center text-xs text-slate-300">
          <span>Ширина: {drawerWidth} px</span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl font-bold cursor-pointer"
          >
            Згорнути
          </button>
        </div>
      </div>

      {isLeft && (
        <div
          onPointerDown={handleStartResize}
          title="Потягніть межу вліво/вправо, щоб змінити ширину стопки"
          className="w-5 h-full cursor-ew-resize touch-none bg-sky-500/20 hover:bg-amber-400/70 transition-colors flex items-center justify-center border-r border-sky-500/40"
        >
          <span className="text-sky-200 font-black text-sm leading-none pointer-events-none">
            ⋮
          </span>
        </div>
      )}
    </div>
  );
};