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

    const match1d = task.id.match(/-1d-([^-]+)-\d+-(\d+)$/);
    const matchSt = task.id.match(/-st-[^-]+-([^-]+)-(\d+)$/);
    const matchRecut = task.id.match(/^recut-.+-([^-]+)-(\d+)-\d+-\d+$/);

    if (match1d) {
      matchedKey = `${match1d[1]}__${match1d[2]}`;
    } else if (matchSt) {
      matchedKey = `${matchSt[1]}__${matchSt[2]}`;
    } else if (matchRecut) {
      matchedKey = `${matchRecut[1]}__${matchRecut[2]}`;
    } else if (task.id.startsWith(`${ord.id}-`)) {
      const rest = task.id.slice(ord.id.length + 1);
      const lastDash = rest.lastIndexOf('-');
      if (lastDash > 0) {
        const pid = rest.slice(0, lastDash);
        const uIdx = rest.slice(lastDash + 1);
        matchedKey = `${pid}__${uIdx}`;
      }
    }

    if (!matchedKey || !unitsMap.has(matchedKey)) {
      const fallbackKey = `fallback__${fallbackIdx}`;
      if (!unitsMap.has(fallbackKey)) {
        unitsMap.set(fallbackKey, {
          prodId: 'item',
          unitIdx: fallbackIdx,
          title: task.productName,
          variantText: task.variant || '',
          tasks: [],
        });
      }
      matchedKey = fallbackKey;
    }

    const bucket = unitsMap.get(matchedKey)!;
    bucket.tasks.push(task);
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
      curtainNumber: counter,
      title: group.title,
      variantText: group.variantText,
      tasks: group.tasks,
      doneCount,
      totalCount: group.tasks.length,
      isAllDone: doneCount === group.tasks.length,
    });
  }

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
  const { layout, updateLiveLayout } = useWorkstationUILayout(tableId);

  const sortedOrders = useMemo(() => {
    return [...tableOrders].sort((a, b) => {
      const aUrgent = Boolean(a.isUrgent || a.urgentRequest?.status === 'approved');
      const bUrgent = Boolean(b.isUrgent || b.urgentRequest?.status === 'approved');
      if (aUrgent && !bUrgent) return -1;
      if (!aUrgent && bUrgent) return 1;
      return (a.tableQueueRank || 0) - (b.tableQueueRank || 0);
    });
  }, [tableOrders]);

  const { freshCutId, currentNextId } = useMemo(
    () => resolveHighlightedTaskIds(sortedOrders, activeRollName, recentlyCutTaskId),
    [sortedOrders, activeRollName, recentlyCutTaskId]
  );

  useEffect(() => {
    if (focusUnitRef.current && layout.queueStripPosition !== 'collapsed') {
      focusUnitRef.current.scrollIntoView({
        behavior: 'smooth',
        inline: 'center',
        block: 'nearest',
      });
    }
  }, [freshCutId, currentNextId, layout.queueStripPosition]);

  if (sortedOrders.length === 0) return null;
  if ((layout.hiddenSections || []).includes('queue_strip')) return null;

  const isCollapsed = layout.queueStripPosition === 'collapsed';
  const cardWidthPx = layout.queueCardWidthPx || 215;
  const flowDir = layout.queueFlowDirection || 'left_to_right';
  const isVerticalStack = flowDir === 'bottom_to_top' || flowDir === 'top_to_bottom';

  const orderedForDisplay =
    flowDir === 'bottom_to_top' ? [...sortedOrders].reverse() : sortedOrders;

  return (
    <div className="bg-slate-900/95 border border-sky-500/40 rounded-2xl p-2 shadow-lg select-none">
      {/* Компактна однорядкова шапка блоку черги (кожен елемент можна рухати й налаштовувати окремо) */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-1">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <button
            type="button"
            data-ui-key="queue_btn_collapse"
            onClick={() =>
              updateLiveLayout({
                queueStripPosition: isCollapsed ? 'top' : 'collapsed',
              })
            }
            className="px-2 py-0.5 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 text-amber-300 text-[10px] font-mono font-bold cursor-pointer shrink-0"
          >
            {isCollapsed ? '▶ Розгорнути' : '▼ Згорнути'}
          </button>

          <span
            data-ui-key="queue_title_label"
            className="text-[11px] font-black uppercase tracking-wider text-amber-300 flex items-center gap-1 truncate"
          >
            <span>📏</span>
            <span className="truncate">{workstationTitle}</span>
          </span>

          <span
            data-ui-key="queue_count_badge"
            className="px-1.5 py-0.2 rounded bg-slate-950 border border-slate-800 text-[10px] text-slate-300 font-mono shrink-0"
          >
            ЗК: <b className="text-white">{sortedOrders.length}</b>
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          {!isCollapsed && (
            <div
              data-ui-key="queue_flow_group"
              className="flex items-center gap-0.5 bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-[10px] font-mono"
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
                  className={`px-1.5 py-0.5 rounded font-bold cursor-pointer transition-colors ${
                    flowDir === opt.id
                      ? 'bg-sky-600 text-white shadow'
                      : 'text-slate-400 hover:text-white'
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
            className="px-2.5 py-1 rounded-xl bg-sky-600/20 hover:bg-sky-600/40 border border-sky-400/60 text-sky-200 text-[11px] font-black transition-all cursor-pointer flex items-center gap-1 shrink-0"
          >
            <span>📌</span>
            <span>{layout.drawerPosition === 'left' ? 'Ліва стопка' : 'Права стопка'}</span>
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <div
          className={`mt-1.5 gap-2 pb-1 ${
            flowDir === 'left_to_right'
              ? 'flex items-stretch overflow-x-auto'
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
                  } p-2 rounded-xl border flex flex-col justify-between gap-1.5 transition-all ${
                    isUrgent
                      ? 'bg-red-950/30 border-red-500/80'
                      : isAllDone
                      ? 'bg-emerald-950/20 border-emerald-700/60 opacity-85'
                      : 'bg-slate-950/90 border-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-1">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-black ${
                          isFirstOrder
                            ? 'bg-emerald-500 text-slate-950'
                            : 'bg-slate-800 text-amber-300 border border-slate-700'
                        }`}
                      >
                        Місце #{ord.tableQueueRank}
                      </span>
                      <span className="font-mono font-black text-xs text-white">
                        ЗК #{getPrimaryOrderNumber(ord)}
                      </span>
                      {getSecondaryBasNumber(ord) && (
                        <span className="text-[10px] font-mono text-slate-400">
                          [{getSecondaryBasNumber(ord)}]
                        </span>
                      )}
                      <span className="text-[10px] text-slate-400">
                        ({ord.customerName || 'Покупець'})
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 text-[10px]">
                      <span className="text-slate-400 font-mono">
                        {isFirstOrder
                          ? flowDir === 'bottom_to_top'
                            ? '🟢 Внизу №1'
                            : '🟢 Перше №1'
                          : `👉 За #${ord.tablePrevOrderNumber}`}
                      </span>
                      <span
                        className={`px-1.5 py-0.2 rounded font-mono font-black border ${
                          isAllDone
                            ? 'bg-emerald-950 text-emerald-300 border-emerald-600'
                            : doneTasks > 0
                            ? 'bg-sky-950 text-sky-300 border-sky-600'
                            : 'bg-slate-900 text-slate-400 border-slate-700'
                        }`}
                      >
                        Штор: {curtainUnits.filter((u) => u.isAllDone).length}/
                        {curtainUnits.length} ({doneTasks}/{totalTasks} дет.)
                      </span>
                    </div>
                  </div>

                  <div
                    className={`gap-1.5 ${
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
                          className={`shrink-0 p-1.5 rounded-lg border transition-all cursor-pointer flex flex-col justify-between gap-1 ${
                            hasFreshCut
                              ? 'bg-amber-950/90 border-2 border-amber-400 text-amber-100 shadow-md'
                              : hasCurrentNext
                              ? 'bg-sky-950/90 border-2 border-sky-400 text-sky-100 shadow-md'
                              : unit.isAllDone
                              ? 'bg-emerald-950/35 border-emerald-700/70 text-slate-200'
                              : 'bg-slate-900/95 border-slate-800 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 border-b border-white/10 pb-0.5">
                            <span className="font-mono font-black text-[10px] text-white truncate">
                              Штора #{unit.curtainNumber}: {unit.title}
                            </span>
                            <span
                              className={`px-1 py-0.1 rounded font-mono font-black text-[9px] shrink-0 ${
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
                              className="text-[9px] font-mono text-sky-300 truncate leading-tight"
                              title={unit.variantText}
                            >
                              {unit.variantText}
                            </div>
                          )}

                          <div className="space-y-0.5 pt-0.5">
                            {unit.tasks.map((task) => {
                              const isTaskFresh = task.id === freshCutId;
                              const isTaskNext = task.id === currentNextId;
                              const partLabel =
                                unit.tasks.length > 1 ? task.productName : task.fabricName;

                              return (
                                <div
                                  key={task.id}
                                  className={`px-1.5 py-0.5 rounded flex items-center justify-between gap-1 font-mono text-[9px] ${
                                    isTaskFresh
                                      ? 'bg-amber-400 text-slate-950 font-black'
                                      : isTaskNext
                                      ? 'bg-sky-400 text-slate-950 font-black'
                                      : task.isCut
                                      ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-700/60'
                                      : 'bg-slate-950 text-slate-300'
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
    return [...tableOrders].sort((a: any, b: any) => {
      const aUrgent = Boolean(a.isUrgent || a.urgentRequest?.status === 'approved');
      const bUrgent = Boolean(b.isUrgent || b.urgentRequest?.status === 'approved');
      if (aUrgent && !bUrgent) return -1;
      if (!aUrgent && bUrgent) return 1;
      return (a.tableQueueRank || 0) - (b.tableQueueRank || 0);
    });
  }, [tableOrders]);

  const { freshCutId, currentNextId } = useMemo(
    () => resolveHighlightedTaskIds(sortedDrawerOrders, activeRollName, recentlyCutTaskId),
    [sortedDrawerOrders, activeRollName, recentlyCutTaskId]
  );

  useEffect(() => {
    if (isOpen && activeUnitRef.current) {
      activeUnitRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [isOpen, freshCutId, currentNextId, stackDirection]);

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
      {/* Інтерактивна межа для розтягування ширини панелі мишкою або пальцем */}
      {!isLeft && (
        <div
          onPointerDown={handleStartResize}
          title="Потягніть межу вліво/вправо, щоб змінити ширину стопки"
          className="w-2 h-full cursor-ew-resize bg-sky-500/20 hover:bg-amber-400 transition-colors"
        />
      )}

      <div
        style={{ width: `${drawerWidth}px` }}
        className="h-full bg-slate-900 border-sky-500/80 shadow-2xl flex flex-col justify-between"
      >
        {/* Шапка вертикальної панелі */}
        <div className="p-2.5 bg-slate-950 border-b border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-sm">📏</span>
              <h3 className="text-xs font-black text-white uppercase tracking-wider">
                Стопка по шторах ({isLeft ? 'Зліва' : 'Справа'})
              </h3>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  updateLiveLayout({ drawerPosition: isLeft ? 'right' : 'left' })
                }
                className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[10px] font-bold cursor-pointer"
                title="Переставити панель стопки на інший бік екрана"
              >
                {isLeft ? '➡ Вправо' : '⬅ Вліво'}
              </button>
              <button
                type="button"
                onClick={() => setIsPinned(!isPinned)}
                className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${
                  isPinned
                    ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                📌 {isPinned ? 'Закріплено' : 'Авто'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white rounded-lg text-xs font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[10px]">
            <button
              type="button"
              onClick={() => setStackDirection('bottom_up')}
              className={`py-1 px-2 rounded-lg font-bold border cursor-pointer transition-all ${
                stackDirection === 'bottom_up'
                  ? 'bg-sky-600 border-sky-400 text-white'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              ⬆ Знизу вверх (Стопка)
            </button>
            <button
              type="button"
              onClick={() => setStackDirection('top_down')}
              className={`py-1 px-2 rounded-lg font-bold border cursor-pointer transition-all ${
                stackDirection === 'top_down'
                  ? 'bg-sky-600 border-sky-400 text-white'
                  : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              ⬇ Зверху вниз (#1 ➔ #N)
            </button>
          </div>
        </div>

        {/* Вертикальний список замовлень та комплектів штор */}
        <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
          {sortedDrawerOrders.length === 0 ? (
            <div className="text-center py-12 text-slate-500 text-xs">
              Немає активних замовлень.
            </div>
          ) : (
            sortedDrawerOrders.map((ord) => {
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
                  className={`p-2.5 rounded-xl border transition-all space-y-2 ${
                    isUrgent
                      ? 'bg-red-950/30 border-red-500/80'
                      : isAllDone
                      ? 'bg-emerald-950/20 border-emerald-800/60 opacity-85'
                      : 'bg-slate-950 border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 border-b border-slate-800 pb-1.5 text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className="px-1.5 py-0.5 rounded font-mono font-black text-[10px] bg-emerald-500 text-slate-950">
                        Місце #{ord.tableQueueRank}
                      </span>
                      <span className="font-mono font-black text-white">
                        ЗК #{getPrimaryOrderNumber(ord)}
                      </span>
                      {getSecondaryBasNumber(ord) && (
                        <span className="text-[10px] font-mono text-slate-400">
                          [{getSecondaryBasNumber(ord)}]
                        </span>
                      )}
                      <span className="text-[10px] text-slate-400 truncate max-w-[100px]">
                        ({ord.customerName || 'Покупець'})
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-sky-300 font-bold">
                      {done}/{total} дет.
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {orderedUnits.map((unit) => {
                      const hasFreshCut = unit.tasks.some((t) => t.id === freshCutId);
                      const hasCurrentNext = unit.tasks.some((t) => t.id === currentNextId);
                      const shouldAttachRef =
                        hasFreshCut || (!freshCutId && hasCurrentNext);

                      return (
                        <div
                          key={unit.unitKey}
                          ref={shouldAttachRef ? activeUnitRef : null}
                          className={`w-full p-2 rounded-xl border transition-all space-y-1 ${
                            hasFreshCut
                              ? 'bg-amber-950/95 border-2 border-amber-400 text-amber-100 shadow-md'
                              : hasCurrentNext
                              ? 'bg-sky-950/95 border-2 border-sky-400 text-sky-100 shadow-md'
                              : unit.isAllDone
                              ? 'bg-emerald-950/30 border-emerald-700/60 text-slate-200'
                              : 'bg-slate-900 border-slate-800 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-mono font-black text-xs text-white">
                              Штора #{unit.curtainNumber}: {unit.title}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono font-black text-[10px] ${
                                unit.isAllDone
                                  ? 'bg-emerald-500 text-slate-950'
                                  : 'bg-slate-800 text-amber-300'
                              }`}
                            >
                              Комплект: {unit.doneCount}/{unit.totalCount}
                            </span>
                          </div>

                          {unit.variantText && (
                            <div className="text-[10px] font-mono text-sky-300 leading-tight">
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
                                  className={`px-2 py-1 rounded-lg flex items-center justify-between gap-2 font-mono text-[10px] ${
                                    isTaskFresh
                                      ? 'bg-amber-400 text-slate-950 font-black'
                                      : isTaskNext
                                      ? 'bg-sky-400 text-slate-950 font-black'
                                      : task.isCut
                                      ? 'bg-emerald-950/80 border border-emerald-600/60 text-emerald-200 font-bold'
                                      : 'bg-slate-950 border border-slate-800 text-slate-300'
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

        <div className="p-2 bg-slate-950 border-t border-slate-800 flex justify-between items-center text-[10px] text-slate-400">
          <span>Ширина: {drawerWidth} px (тягніть межу)</span>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded font-bold cursor-pointer"
          >
            Згорнути
          </button>
        </div>
      </div>

      {isLeft && (
        <div
          onPointerDown={handleStartResize}
          title="Потягніть межу вліво/вправо, щоб змінити ширину стопки"
          className="w-2 h-full cursor-ew-resize bg-sky-500/20 hover:bg-amber-400 transition-colors"
        />
      )}
    </div>
  );
};