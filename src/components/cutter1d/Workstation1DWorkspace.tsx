import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { WorkspaceGridCanvas } from '../settings/WorkspaceGridCanvas';
import { getPrimaryOrderNumber } from '../../utils/orderNumberHelper';
import type {
  ProductionOrder,
  TechnologySettings,
  GroupedMaterialStock,
  CutterLiveState,
  CuttingTableConfig,
  RouteStepConfig,
  ConsumedPackagingItem,
} from '../../types/domain';
import type { AuthSession } from '../../types/auth';
import type { Linear1DCutTask } from '../../utils/materialDimensionsResolver';
import {
  getTechnologySettings,
  getCachedCatalogItems,
  BAS_SETTINGS_UPDATED_EVENT,
  BAS_CATALOG_UPDATED_EVENT,
} from '../../utils/fabricParser';
import { getCurrentSession } from '../../utils/authManager';
import {
  AssemblyQueueDrawer,
  ProductionQueueStrip,
  type EnrichedDrawerOrder,
} from '../cutter/AssemblyQueueDrawer';
import {
  isStepAssignedToTable,
  getStepsForWorkstation,
  resolveProductRoute,
  resolveNextStepStatusAfter,
} from '../../utils/routeEngine';
import { useWorkstation1D } from '../../modules/core/useWorkstation1D';
import { Linear1DCuttingCard, type BarDefectEntry } from '../cutter/Linear1DCuttingCard';
import { BatchStackModal } from '../cutter/BatchStackModal';
import { QuickPackagingModal } from '../cutter/QuickPackagingModal';
import { useWorkstationUILayout } from '../../utils/uiLayoutManager';
import { api } from '../../api/client';

interface Workstation1DWorkspaceProps {
  orders: ProductionOrder[];
  session?: AuthSession;
  activeWorkstationId?: string;
  onOrderReady: (
    orderId: string,
    workstationType: 'fabric' | 'profile',
    completedStepId?: string
  ) => void;
  onRefreshOrders?: () => void;
}

export const Workstation1DWorkspace: React.FC<Workstation1DWorkspaceProps> = ({
  orders,
  session: propSession,
  activeWorkstationId,
  onOrderReady,
  onRefreshOrders,
}) => {
  const [settingsVersion, setSettingsVersion] = useState(0);
  const [catalogVersion, setCatalogVersion] = useState(0);
  const settings: TechnologySettings = useMemo(
    () => getTechnologySettings(),
    [settingsVersion]
  );
  const catalogItems = useMemo(() => getCachedCatalogItems(), [catalogVersion]);
  const currentSession = propSession || getCurrentSession();

  useEffect(() => {
    const onSettings = () => setSettingsVersion((v) => v + 1);
    const onCatalog = () => setCatalogVersion((v) => v + 1);
    window.addEventListener(BAS_SETTINGS_UPDATED_EVENT, onSettings);
    window.addEventListener(BAS_CATALOG_UPDATED_EVENT, onCatalog);
    return () => {
      window.removeEventListener(BAS_SETTINGS_UPDATED_EVENT, onSettings);
      window.removeEventListener(BAS_CATALOG_UPDATED_EVENT, onCatalog);
    };
  }, []);

  const orderStatusById = useMemo(() => {
    const map: Record<string, string> = {};
    orders.forEach((o) => {
      map[o.id] = o.status;
    });
    return map;
  }, [orders]);

  const tables1D = useMemo(() => {
    const all = (settings.cuttingTables || []).filter((t) => t.isActive !== false);
    const pure1D = all.filter(
      (t) =>
        t.is1dProfileCutting ||
        (t.is1dRollCutting && !t.isAssemblyTable && !t.isIntermediateTable)
    );
    if (pure1D.length > 0) return pure1D;
    const any1D = all.filter((t) => t.is1dProfileCutting || t.is1dRollCutting);
    return any1D.length > 0 ? any1D : all;
  }, [settings.cuttingTables]);

  const [activeTableId, setActiveTableId] = useState<string>(() => {
    if (
      activeWorkstationId &&
      tables1D.some((t: CuttingTableConfig) => t.id === activeWorkstationId)
    ) {
      return activeWorkstationId;
    }
    const assigned = currentSession.employee.workstationId;
    if (assigned && tables1D.some((t: CuttingTableConfig) => t.id === assigned)) {
      return assigned;
    }
    return tables1D[0]?.id || 'table-1';
  });

  useEffect(() => {
    if (
      activeWorkstationId &&
      activeWorkstationId !== activeTableId &&
      tables1D.some((t: CuttingTableConfig) => t.id === activeWorkstationId)
    ) {
      setActiveTableId(activeWorkstationId);
    }
  }, [activeWorkstationId, activeTableId, tables1D]);

  const activeTable = useMemo(
    () => tables1D.find((t: CuttingTableConfig) => t.id === activeTableId) || tables1D[0],
    [tables1D, activeTableId]
  );

  const { layout } = useWorkstationUILayout(activeTable?.id, currentSession.employee.id);

  const isTableLockedForOperator = Boolean(
    currentSession.employee.role !== 'admin' &&
      currentSession.employee.role !== 'dispatcher' &&
      currentSession.employee.workstationId
  );

  const [warehouseStock, setWarehouseStock] = useState<GroupedMaterialStock[]>([]);
  const [bafCutTaskIds, setBafCutTaskIds] = useState<string[]>([]);
  const [cutTaskStates, setCutTaskStates] = useState<
    Record<string, { isCut: boolean; isRotated: boolean }>
  >({});
  const [tableBaselines, setTableBaselines] = useState<Record<string, number>>({});
  const [tableDefects1D, setTableDefects1D] = useState<Record<string, BarDefectEntry[]>>({});
  const [batchItems, setBatchItems] = useState<
    Array<{ taskId: string; orderId: string; orderNumber: string; productName: string; qty: number }>
  >([]);
  const [isStackModalOpen, setIsStackModalOpen] = useState(false);
  const [isPackagingModalOpen, setIsPackagingModalOpen] = useState(false);
  const [isSubmittingBatch, setIsSubmittingBatch] = useState(false);
  const [filterTab, setFilterTab] = useState<'ready' | 'waiting_upstream'>('ready');
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [recentlyCut1DTaskId, setRecentlyCut1DTaskId] = useState<string | null>(null);

  const liveStateRef = useRef<CutterLiveState | null>(null);
  const lastLocalSaveRef = useRef<number>(0);

  const load1DStockAndState = useCallback(async () => {
    try {
      const [detailed, cutIds, liveState] = await Promise.all([
        api.getDetailedStock(),
        api.fetchCutTaskIds(),
        activeTable?.id ? api.getCutterLiveState(activeTable.id) : Promise.resolve(null),
      ]);
      if (Array.isArray(detailed)) setWarehouseStock(detailed);
      if (Array.isArray(cutIds)) setBafCutTaskIds(cutIds);
      if (Date.now() - lastLocalSaveRef.current > 2500) {
        liveStateRef.current = liveState;
        setCutTaskStates(liveState?.taskStates || {});
        setTableBaselines(liveState?.baselineMeters || {});
        setTableDefects1D((liveState?.defectsByRoll as any) || {});
        setBatchItems(liveState?.batchItems || []);
      }
    } catch {}
  }, [activeTable?.id]);

  useEffect(() => {
    load1DStockAndState();
    const timer = setInterval(load1DStockAndState, 5000);
    return () => clearInterval(timer);
  }, [load1DStockAndState]);

  const persistCutterStateToBas = useCallback(
    async (overrides?: Partial<CutterLiveState>) => {
      if (!activeTable?.id) return;
      lastLocalSaveRef.current = Date.now();
      const base: CutterLiveState = liveStateRef.current || {
        tableId: activeTable.id,
        activeRollName: '',
        taskStates: cutTaskStates,
        bufferedTaskIds: [],
        defects: [],
        edgeTrimLeftMm: 0,
        edgeTrimRightMm: 0,
        lastUpdated: new Date().toISOString(),
      };
      const next: CutterLiveState = {
        ...base,
        tableId: activeTable.id,
        taskStates: cutTaskStates,
        baselineMeters: tableBaselines,
        defectsByRoll: tableDefects1D as any,
        batchItems,
        lastUpdated: new Date().toISOString(),
        ...overrides,
      };
      liveStateRef.current = next;
      try {
        await api.saveCutterLiveState(next);
      } catch {}
    },
    [activeTable?.id, cutTaskStates, tableBaselines, tableDefects1D, batchItems]
  );

  const saveBatchItems = useCallback(
    (
      items: Array<{
        taskId: string;
        orderId: string;
        orderNumber: string;
        productName: string;
        qty: number;
      }>,
      skipPersist = false
    ) => {
      setBatchItems(items);
      if (!skipPersist) {
        persistCutterStateToBas({ batchItems: items });
      }
    },
    [persistCutterStateToBas]
  );

  const {
    ready1DTasks,
    waitingUpstream1DOrders,
    linear1DKeys,
    current1DKey,
    current1DTasks,
    queueBlockedNotice1D,
    setActive1DKey,
    handleToggle1DCut,
  } = useWorkstation1D({
    orders,
    activeTable,
    settings,
    catalogItems,
    bafCutTaskIds,
    cutTaskStates,
    batchItems,
    operatorName: currentSession.employee.name,
    setCutTaskStates,
    saveBatchItems,
    persistCutterStateToBas,
    onOrderReady,
  });

  const tableOrders1D = useMemo<EnrichedDrawerOrder[]>(() => {
    const orderIdsWithTasks = Array.from(new Set(ready1DTasks.map((t) => t.orderId)));
    const matchingOrders = orderIdsWithTasks
      .map((id) => orders.find((o) => o.id === id))
      .filter((o): o is ProductionOrder => Boolean(o));

    return matchingOrders.map((ord, idx) => {
      const prevOrd = idx > 0 ? matchingOrders[idx - 1] : null;
      const myTasks = ready1DTasks.filter((t) => t.orderId === ord.id);

      const groupedByCurtainAndMat = new Map<
        string,
        {
          groupTaskId: string;
          firstTask: (typeof myTasks)[0];
          totalStrips: number;
          cutStrips: number;
        }
      >();

      myTasks.forEach((t) => {
        const baseId = t.id.replace(/-s\d+$/, '');
        const existing = groupedByCurtainAndMat.get(baseId);
        if (existing) {
          existing.totalStrips += 1;
          if (t.isCut) existing.cutStrips += 1;
        } else {
          groupedByCurtainAndMat.set(baseId, {
            groupTaskId: baseId,
            firstTask: t,
            totalStrips: 1,
            cutStrips: t.isCut ? 1 : 0,
          });
        }
      });

      const groupedTableTasks = Array.from(groupedByCurtainAndMat.values()).map(
        ({ groupTaskId, firstTask, totalStrips, cutStrips }) => {
          const matLabel = `${firstTask.materialName}${
            firstTask.variantName ? ` (${firstTask.variantName})` : ''
          }`;
          const isMultiStrip = firstTask.moduleType === 'roll_1d' && totalStrips > 1;
          const isPackConfirmed = Boolean(cutTaskStates[`${groupTaskId}__pack_done`]?.isCut);
          const isAllSubmitted = Boolean(firstTask.isSubmittedToBas);
          const isCurtainTaskDone = isMultiStrip
            ? (isPackConfirmed && cutStrips === totalStrips) || isAllSubmitted
            : cutStrips === totalStrips;

          const countBadge =
            totalStrips > 1
              ? ` [${cutStrips}/${totalStrips} смуг${
                  cutStrips === totalStrips && !isCurtainTaskDone ? ' • Підтвердіть!' : ''
                }]`
              : '';

          return {
            id: groupTaskId,
            orderId: firstTask.orderId,
            orderNumber: firstTask.orderNumber,
            customerOrderNumber: firstTask.customerOrderNumber,
            customerName: firstTask.customerName,
            productName: `${matLabel}${countBadge}`,
            fabricName: `${matLabel}${countBadge}`,
            cutWidthMm: firstTask.lengthMm,
            cutHeightMm: 0,
            orderWidthMm: 0,
            orderHeightMm: 0,
            isRotated90: false,
            isCut: isCurtainTaskDone,
            isUrgent: firstTask.isUrgent,
            variant: (firstTask as any).productVariant || '',
            curtainKey: (firstTask as any).curtainKey,
            curtainNumber: (firstTask as any).curtainNumber,
          };
        }
      );

      return {
        ...ord,
        tableQueueRank: idx + 1,
        tablePrevOrderNumber: prevOrd ? getPrimaryOrderNumber(prevOrd) : undefined,
        tableTasks: groupedTableTasks,
        otherTableTasksCount: 0,
        otherTableNames: [],
      };
    });
  }, [orders, ready1DTasks, cutTaskStates]);

  const confirmed1DPackKeys = useMemo(() => {
    return Object.keys(cutTaskStates)
      .filter((k) => k.endsWith('__pack_done') && cutTaskStates[k]?.isCut)
      .map((k) => k.replace(/__pack_done$/, ''));
  }, [cutTaskStates]);

  const handleToggle1DCutWithDrawer = useCallback(
    (
      taskIdOrIds: string | string[],
      options?: {
        confirmPack?: boolean;
        unconfirmPack?: boolean;
        forceCutValue?: boolean;
      }
    ) => {
      handleToggle1DCut(taskIdOrIds, options);
      const lastId = Array.isArray(taskIdOrIds)
        ? taskIdOrIds[taskIdOrIds.length - 1]
        : taskIdOrIds;
      setRecentlyCut1DTaskId(lastId ? lastId.replace(/-s\d+$/, '') : null);
      if (options?.confirmPack || (!options && !Array.isArray(taskIdOrIds))) {
        setIsDrawerOpen(true);
      }
    },
    [handleToggle1DCut]
  );

  const packagingStepFor1D = useMemo<RouteStepConfig | null>(() => {
    if (!activeTable) return null;
    const sampleOrderId = batchItems[0]?.orderId;
    const sampleOrd = orders.find((o) => o.id === sampleOrderId);
    const route = sampleOrd
      ? resolveProductRoute(
          sampleOrd.products?.[0],
          settings,
          catalogItems,
          undefined,
          sampleOrd.isRepair
        )
      : null;

    const matchedStep =
      route?.steps?.find((s) => isStepAssignedToTable(s, activeTable.id)) ||
      getStepsForWorkstation(activeTable.id, settings)[0]?.step ||
      null;

    if (activeTable.hasPackaging || matchedStep?.hasPackaging) {
      return {
        ...(matchedStep || {
          id: `pack-1d-${activeTable.id}`,
          stepNumber: 1,
          name: activeTable.name,
          statusName: activeTable.name,
          operationType: 'profile_1d',
          workstationId: activeTable.id,
          isParallel: false,
          dependsOnStepIds: [],
        }),
        hasPackaging: true,
        packagingMode: activeTable.packagingMode || matchedStep?.packagingMode || 'standard',
        standardPackagingMarginMm:
          activeTable.standardPackagingMarginMm ?? matchedStep?.standardPackagingMarginMm ?? 100,
      };
    }
    return matchedStep;
  }, [activeTable, batchItems, orders, settings, catalogItems]);

  const maxBatch1DLengthMm = useMemo(() => {
    if (batchItems.length === 0) return 1200;
    const lengths = batchItems.map((b) => {
      const t = ready1DTasks.find((rt) => rt.id === b.taskId);
      return t?.lengthMm || 1200;
    });
    return Math.max(...lengths);
  }, [batchItems, ready1DTasks]);

  const executeTransfer1DWithPackaging = async (packaging: ConsumedPackagingItem[]) => {
    if (batchItems.length === 0) return;
    setIsSubmittingBatch(true);
    try {
      const orderIds = Array.from(new Set(batchItems.map((b) => b.orderId)));
      for (const ordId of orderIds) {
        const ordItems = batchItems.filter((b) => b.orderId === ordId);
        const totalQty = ordItems.reduce((s, i) => s + i.qty, 0);
        const parentOrd = orders.find((o) => o.id === ordId);
        if (!parentOrd) continue;

        const order1DTasks = ready1DTasks.filter((t) => t.orderId === ordId);
        const hasSubmittedActsForOrder = bafCutTaskIds.some((id) =>
          id.startsWith(`${ordId}-1d-`)
        );
        const allCut =
          order1DTasks.length > 0
            ? order1DTasks.every((t) =>
                Boolean(cutTaskStates[t.id]?.isCut || bafCutTaskIds.includes(t.id))
              )
            : hasSubmittedActsForOrder;

        const totalPlannedCount =
          order1DTasks.length > 0 ? order1DTasks.length : totalQty;

        const nextStepInfo = resolveNextStepStatusAfter(
          parentOrd,
          activeTable?.id || 'profile_1d',
          settings
        );

        const dynamicStatus = allCut
          ? nextStepInfo.nextStatusName
          : parentOrd.status || `В роботі: ${activeTable?.name || '1D-Порізка'}`;

        await api.sendStageEvent({
          orderId: parentOrd.id,
          orderNumber: parentOrd.number,
          stepId: allCut ? nextStepInfo.completedStepId : undefined,
          stage: 'cutting_profile',
          status: allCut ? 'completed' : 'transferred',
          statusName: dynamicStatus,
          operator: currentSession.employee.name,
          workplace: activeTable?.name || 'Стіл 1D-порізки',
          quantity: totalQty,
          consumedPackaging: packaging,
          reason: allCut
            ? `Етап "${activeTable?.name}" завершено повністю (${totalQty} дет.). Статус: "${dynamicStatus}"`
            : `Здано проміжну пачку 1D (${totalQty} з ${totalPlannedCount} дет.) зі столу "${activeTable?.name}". Порізка триває.`,
        });

        if (allCut) {
          onOrderReady(ordId, 'profile', nextStepInfo.completedStepId || activeTable?.id);
        }
      }

      saveBatchItems([]);
      setIsPackagingModalOpen(false);
      if (onRefreshOrders) onRefreshOrders();
      alert('✅ Пачку 1D-заготовок передано далі!');
    } catch (err: any) {
      alert(`Помилка передачі 1D-пачки в BAS: ${err.message || err}`);
    } finally {
      setIsSubmittingBatch(false);
    }
  };

  const handleTransfer1DBatch = async () => {
    if (batchItems.length === 0) return;
    if (activeTable?.hasPackaging || packagingStepFor1D?.hasPackaging) {
      setIsPackagingModalOpen(true);
      return;
    }
    await executeTransfer1DWithPackaging([]);
  };

  const leftTopControls = (
    <div className="flex flex-wrap items-center gap-1.5">
      {!isTableLockedForOperator && tables1D.length > 1 && (
        <select
          value={activeTable?.id || ''}
          onChange={(e) => {
            setActiveTableId(e.target.value);
            setActive1DKey('');
          }}
          className="min-h-[42px] bg-slate-950 border border-slate-700 text-cyan-400 font-bold text-xs sm:text-sm rounded-xl px-3 py-1.5 focus:outline-none cursor-pointer"
        >
          {tables1D.map((t: CuttingTableConfig) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      )}

      <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800 gap-1">
        <button
          type="button"
          onClick={() => setFilterTab('ready')}
          className={`min-h-[42px] py-1.5 px-3 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-all ${
            filterTab === 'ready'
              ? 'bg-cyan-600 text-white'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          🟢 До порізки ({linear1DKeys.length}/{ready1DTasks.length})
        </button>
        <button
          type="button"
          onClick={() => setFilterTab('waiting_upstream')}
          className={`min-h-[42px] py-1.5 px-3 rounded-lg text-xs sm:text-sm font-bold cursor-pointer transition-all ${
            filterTab === 'waiting_upstream'
              ? 'bg-amber-600 text-white'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          ⏳ Очікують ({waitingUpstream1DOrders.length})
        </button>
      </div>

      {/* Горизонтальні вкладки 1D-матеріалів */}
      <div className="flex items-center gap-1.5 overflow-x-auto touch-pan-x max-w-full pb-0.5">
        {linear1DKeys.map((key: string) => {
          const items = ready1DTasks.filter((t: Linear1DCutTask) => t.fullMaterialKey === key);
          const done = items.filter((t: Linear1DCutTask) => t.isCut).length;
          const hasUrgent = items.some((t: Linear1DCutTask) => t.isUrgent && !t.isCut);
          const isSelected = key === current1DKey;

          return (
            <button
              key={key}
              type="button"
              onClick={() => setActive1DKey(key)}
              className={`min-h-[42px] px-3 py-1.5 rounded-xl border text-xs sm:text-sm font-black whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer transition-all ${
                hasUrgent
                  ? 'bg-gradient-to-r from-red-600 to-amber-500 border-amber-300 text-white'
                  : isSelected
                  ? 'bg-cyan-600 border-cyan-400 text-white shadow'
                  : 'bg-slate-950 border-slate-800 text-slate-200 hover:text-white'
              }`}
            >
              <span>
                {hasUrgent
                  ? '🔥 '
                  : items[0]?.moduleType === 'profile_1d'
                  ? '📐 '
                  : '🎞️ '}
                {key}
              </span>
              <span className="px-2 py-0.5 rounded bg-black/40 font-mono text-xs">
                {done}/{items.length}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  const rightTopControls = (
    <div className="flex flex-wrap items-center gap-2 bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800">
      <span className="text-xs sm:text-sm text-slate-200 font-bold">
        Під столом: <b className="text-amber-400 font-mono">{batchItems.length} шт</b>
      </span>
      <button
        type="button"
        onClick={() => setIsStackModalOpen(true)}
        className="min-h-[42px] px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 rounded-xl text-xs sm:text-sm font-bold border border-slate-700 cursor-pointer"
      >
        👁️ Пачка
      </button>
      <button
        type="button"
        disabled={batchItems.length === 0 || isSubmittingBatch}
        onClick={handleTransfer1DBatch}
        className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-30 text-white rounded-xl text-xs sm:text-sm font-black cursor-pointer"
      >
        📦 Здати далі
      </button>
    </div>
  );

  const queueStripElement = (
    <ProductionQueueStrip
      key="queue_strip"
      tableId={activeTable?.id}
      tableOrders={tableOrders1D}
      workstationTitle={`Черга 1D (${activeTable?.name || 'Стіл'})`}
      recentlyCutTaskId={recentlyCut1DTaskId}
      onOpenDrawer={() => setIsDrawerOpen(true)}
    />
  );

  return (
    <div
      style={{
        backgroundColor: layout.globalBgColor || undefined,
        color: layout.globalTextColor || undefined,
      }}
      className={`${layout.compactMode ? 'space-y-1.5' : 'space-y-2.5'} select-none`}
    >
      {queueBlockedNotice1D && (
        <div className="p-3 bg-rose-950/80 border border-rose-500 rounded-2xl text-xs sm:text-sm font-bold text-rose-200">
          ⚠️ {queueBlockedNotice1D}
        </div>
      )}

      <WorkspaceGridCanvas
        tableId={activeTable?.id || 'table-1'}
        employeeId={currentSession.employee.id}
        widgets={[
          {
            id: 'queue_strip',
            title: '📏 Горизонтальна стрічка черги 1D',
            defaultOrder: layout.queueStripPosition === 'bottom' ? 3 : 1,
            defaultColSpan: 24,
            content: queueStripElement,
          },
          {
            id: 'main_canvas',
            title: '📐 Стіл 1D-порізки (Хлисти профілю та 1D-Рулони)',
            defaultOrder: 2,
            defaultColSpan: 24,
            content:
              filterTab === 'waiting_upstream' ? (
                <div className="space-y-3">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    {leftTopControls}
                    {rightTopControls}
                  </div>
                  {waitingUpstream1DOrders.length === 0 ? (
                    <div className="py-16 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-400 text-sm">
                      Немає замовлень, заблокованих попередніми етапами маршруту.
                    </div>
                  ) : (
                    <div className="dunes-dynamic-cards-grid">
                      {waitingUpstream1DOrders.map((w) => (
                        <div
                          key={w.orderId}
                          className="p-4 bg-slate-900 border border-amber-600/60 rounded-2xl space-y-2"
                        >
                          <div className="flex justify-between items-center">
                            <span className="font-mono font-black text-sky-400 text-sm">
                              #{w.orderNumber}
                            </span>
                            <span className="text-xs font-bold text-white">
                              {w.customerName}
                            </span>
                          </div>
                          <div className="text-xs text-slate-300">
                            Етап цього столу: <b className="text-cyan-300">{w.stepName}</b>
                          </div>
                          <div className="p-2 bg-amber-950/50 border border-amber-700/60 rounded-xl text-xs text-amber-300 font-bold">
                            ⏳ Очікує завершення етапу: {w.waitingFor.join(', ')}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : linear1DKeys.length === 0 ? (
                <div className="space-y-3">
                  <div className="bg-slate-900 border border-slate-800 rounded-2xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    {leftTopControls}
                    {rightTopControls}
                  </div>
                  <div className="py-16 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-400 space-y-2">
                    <div className="text-base font-bold text-white">
                      На столі «{activeTable?.name}» зараз немає активних 1D-завдань
                    </div>
                  </div>
                </div>
              ) : current1DTasks.length > 0 ? (
                <Linear1DCuttingCard
                  tableId={activeTable?.id || 'table-1'}
                  tableName={activeTable?.name}
                  moduleType={current1DTasks[0].moduleType}
                  materialName={current1DTasks[0].materialName}
                  variantName={current1DTasks[0].variantName}
                  tasks={current1DTasks}
                  confirmedPackKeys={confirmed1DPackKeys}
                  savedDefects={tableDefects1D[`1D_${current1DKey}`] || []}
                  onSaveDefects={(defs) => {
                    const nextDefs = {
                      ...tableDefects1D,
                      [`1D_${current1DKey}`]: defs,
                    };
                    setTableDefects1D(nextDefs);
                    persistCutterStateToBas({ defectsByRoll: nextDefs as any });
                  }}
                  catalogItems={catalogItems}
                  warehouseStock={warehouseStock}
                  settings={settings}
                  orderStatusById={orderStatusById}
                  defaultAlgorithm={
                    activeTable?.queueExecutionMode === 'optimize'
                      ? 'optimal'
                      : activeTable?.queueExecutionMode === 'strict_queue'
                      ? 'linear'
                      : activeTable?.cutting1dAlgorithm === 'optimal'
                      ? 'optimal'
                      : 'linear'
                  }
                  defaultBarLengthMm={activeTable?.defaultBarLengthMm || 6000}
                  sawBladeThicknessMm={
                    activeTable?.sawBladeThicknessMm ?? settings.sawBladeThicknessMm ?? 3
                  }
                  minRemnantLengthMm={
                    activeTable?.minRemnantLengthMm ?? settings.minRemnantLengthMm ?? 1000
                  }
                  tableAutoToleranceMeters={activeTable?.maxAutoDeviationMeters ?? 1.0}
                  savedBaselineMeters={tableBaselines[`1D_${current1DKey}`] || 0}
                  onSaveBaseline={(_k, meters) => {
                    const next = {
                      ...tableBaselines,
                      [`1D_${current1DKey}`]: meters,
                    };
                    setTableBaselines(next);
                    persistCutterStateToBas({ baselineMeters: next });
                  }}
                  onToggleCut={handleToggle1DCutWithDrawer}
                  onActSubmitted={load1DStockAndState}
                  leftTopSlot={leftTopControls}
                  rightTopSlot={rightTopControls}
                />
              ) : null,
          },
        ]}
      />

      <AssemblyQueueDrawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        tableOrders={tableOrders1D}
        activeRollName={current1DKey}
        recentlyCutTaskId={recentlyCut1DTaskId}
        tableId={activeTable?.id}
      />

      <BatchStackModal
        isOpen={isStackModalOpen}
        onClose={() => setIsStackModalOpen(false)}
        items={(() => {
          const grouped = new Map<
            string,
            {
              taskId: string;
              orderId: string;
              orderNumber: string;
              productName: string;
              qty: number;
              queueRank: number;
            }
          >();
          batchItems.forEach((b, idx) => {
            const baseId = b.taskId.replace(/-s\d+$/, '');
            const matchedTask = ready1DTasks.find((t) => t.id === b.taskId) as
              | (Linear1DCutTask & { queueRank?: number })
              | undefined;
            const existing = grouped.get(baseId);
            if (existing) {
              existing.qty += b.qty;
            } else {
              grouped.set(baseId, {
                ...b,
                taskId: baseId,
                queueRank: matchedTask?.queueRank || idx + 1,
              });
            }
          });
          return Array.from(grouped.values());
        })()}
        onTransfer={() => {
          setIsStackModalOpen(false);
          handleTransfer1DBatch();
        }}
        isSubmitting={isSubmittingBatch}
      />

      <QuickPackagingModal
        isOpen={isPackagingModalOpen}
        onClose={() => setIsPackagingModalOpen(false)}
        stepConfig={packagingStepFor1D}
        orderNumber={batchItems[0]?.orderNumber || 'Пачка 1D'}
        maxProductWidthMm={maxBatch1DLengthMm}
        catalogItems={catalogItems}
        onConfirm={(pack) => executeTransfer1DWithPackaging(pack)}
      />
    </div>
  );
};