import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { WorkspaceGridCanvas } from '../settings/WorkspaceGridCanvas';
import { getPrimaryOrderNumber } from '../../utils/orderNumberHelper';
import type {
  ProductionOrder,
  ProductItem,
  RouteStepConfig,
  ConsumedPackagingItem,
  CutterLiveState,
  RecutRequestItem,
  GroupedMaterialStock,
  CuttingAct,
} from '../../types/domain';
import type { AuthSession } from '../../types/auth';
import {
  getTechnologySettings,
  getCachedCatalogItems,
  BAS_SETTINGS_UPDATED_EVENT,
  BAS_CATALOG_UPDATED_EVENT,
} from '../../utils/fabricParser';
import {
  resolveProductRoute,
  areStepDependenciesMet,
  isStepAssignedToTable,
  isRouteStepCompletedForOrder,
  resolveNextStepStatusAfter,
  analyzeRepairOrder,
  resolveStepComponentsForProduct,
  isCurtainReadyFromUpstreamSteps,
  buildConsumedMaterialsForTransferredCurtains,
  submitConsumedMaterialsAsActsToBas,
  type ResolvedStepProductHandoff,
} from '../../utils/routeEngine';
import { find1DStockGroup } from '../../utils/materialDimensionsResolver';
import { sortOrderQueue, useQueueConfig } from '../../utils/orderQueueManager';
import { QuickPackagingModal } from '../cutter/QuickPackagingModal';
import { BatchStackModal } from '../cutter/BatchStackModal';
import { RepairDisassemblyPanel } from '../cutter/RepairDisassemblyPanel';
import {
  AssemblyQueueDrawer,
  ProductionQueueStrip,
  type EnrichedDrawerOrder,
} from '../cutter/AssemblyQueueDrawer';
import { DefectRecutModal } from './DefectRecutModal';
import {
  StationCurtainWorkCard,
  type OrderCurtainUnit,
  type CurtainChecklistRow,
} from './StationCurtainWorkCard';
import { useWorkstationUILayout } from '../../utils/uiLayoutManager';
import { api } from '../../api/client';

interface SharedStationWorkspaceProps {
  orders: ProductionOrder[];
  session: AuthSession;
  activeWorkstationId?: string;
  onSelectWorkstationId?: (tableId: string) => void;
  onRefreshOrders: () => void;
}

export const SharedStationWorkspace: React.FC<SharedStationWorkspaceProps> = ({
  orders,
  session,
  activeWorkstationId,
  onSelectWorkstationId,
  onRefreshOrders,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }, []);

  const [settingsVersion, setSettingsVersion] = useState(0);
  const [catalogVersion, setCatalogVersion] = useState(0);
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

  const settings = useMemo(() => getTechnologySettings(), [settingsVersion]);
  const catalogItems = useMemo(() => getCachedCatalogItems(), [catalogVersion]);
  const queueConfig = useQueueConfig();
  const allTables = settings.cuttingTables || [];

  const stationTables = useMemo(() => {
    const marked = allTables.filter(
      (t) =>
        t.isActive !== false &&
        (t.isAssemblyTable ||
          t.isIntermediateTable ||
          t.hasPackaging ||
          t.acceptsRepairDisassembly ||
          (!t.is2dCutting && !t.is1dProfileCutting))
    );
    return marked.length > 0 ? marked : allTables;
  }, [allTables]);

  const [selectedTableId, setSelectedTableId] = useState<string>(() => {
    if (activeWorkstationId && stationTables.some((t) => t.id === activeWorkstationId)) {
      return activeWorkstationId;
    }
    if (
      session.employee.workstationId &&
      stationTables.some((t) => t.id === session.employee.workstationId)
    ) {
      return session.employee.workstationId;
    }
    const preferred = stationTables.find((t) => t.isAssemblyTable || t.isIntermediateTable);
    return preferred?.id || stationTables[0]?.id || 'table-1';
  });

  useEffect(() => {
    if (
      activeWorkstationId &&
      activeWorkstationId !== selectedTableId &&
      stationTables.some((t) => t.id === activeWorkstationId)
    ) {
      setSelectedTableId(activeWorkstationId);
    }
  }, [activeWorkstationId, selectedTableId, stationTables]);

  const activeTable =
    stationTables.find((t) => t.id === selectedTableId) || stationTables[0];

  const { layout, updateLiveLayout } = useWorkstationUILayout(
    selectedTableId,
    session.employee.id
  );

  const tableStationMode = useMemo<'intermediate' | 'parallel_assembly' | 'sequential_assembly'>(() => {
    if (activeTable?.isIntermediateTable) return 'intermediate';
    if (activeTable?.isAssemblyTable && activeTable.assemblyMode === 'parallel') {
      return 'parallel_assembly';
    }
    return 'sequential_assembly';
  }, [activeTable]);

  const hasHybrid1DRollModule = Boolean(activeTable?.is1dRollCutting);

  const [filterMode, setFilterMode] = useState<'ready_for_station' | 'waiting_upstream'>(
    'ready_for_station'
  );
  const [focusedOrderIndex, setFocusedOrderIndex] = useState<number>(0);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [isStackModalOpen, setIsStackModalOpen] = useState(false);
  const [recentlyDoneTaskId, setRecentlyDoneTaskId] = useState<string | null>(null);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [focusedCurtainByOrder, setFocusedCurtainByOrder] = useState<Record<string, number>>({});

  const [warehouseStock, setWarehouseStock] = useState<GroupedMaterialStock[]>([]);
  const [allTableStates, setAllTableStates] = useState<Record<string, CutterLiveState | null>>({});
  const [bafCutTaskIds, setBafCutTaskIds] = useState<string[]>([]);
  const [hybridRollDefectMm, setHybridRollDefectMm] = useState<Record<string, number>>({});
  const [submittedHybridCutIds, setSubmittedHybridCutIds] = useState<Set<string>>(new Set());

  const [pieceStates, setPieceStates] = useState<
    Record<string, { isCut: boolean; isRotated: boolean }>
  >({});
  const [tableBaselines, setTableBaselines] = useState<Record<string, number>>({});
  const [batchItems, setBatchItems] = useState<
    Array<{ taskId: string; orderId: string; orderNumber: string; productName: string; qty: number }>
  >([]);

  const [packagingContext, setPackagingContext] = useState<{
    ordersToTransfer: Array<{
      order: ProductionOrder;
      route: ReturnType<typeof resolveProductRoute>;
      step: RouteStepConfig | null;
      transferredCurtainIds: string[];
    }>;
    step: RouteStepConfig;
    maxWidthMm: number;
    productDimensions: Array<{
      orderNumber: string;
      productName: string;
      widthMm: number;
      quantity: number;
    }>;
  } | null>(null);

  const [defectModalCtx, setDefectModalCtx] = useState<{
    order: ProductionOrder;
    product: ProductItem;
    pieceIndex: number;
    queueRank: number;
    handoff: ResolvedStepProductHandoff;
    initialMode?: 'upstream_recut' | 'own_component';
    initialUpstreamIdx?: number;
    initialOwnCompIdx?: number;
  } | null>(null);

  const liveStateRef = useRef<CutterLiveState | null>(null);
  const lastSaveRef = useRef<number>(0);

  const loadStationLiveState = useCallback(async () => {
    if (!selectedTableId) return;
    try {
      const tableIds = (settings.cuttingTables || []).map((t) => t.id);
      const [detailedStock, cutIds, ...tableStatesList] = await Promise.all([
        api.getDetailedStock(),
        api.fetchCutTaskIds(),
        ...tableIds.map((tid) => api.getCutterLiveState(tid)),
      ]);

      const stateMap: Record<string, CutterLiveState | null> = {};
      tableIds.forEach((tid, idx) => {
        stateMap[tid] = tableStatesList[idx] || null;
      });
      setAllTableStates(stateMap);

      const liveState = stateMap[selectedTableId] || null;
      if (Array.isArray(detailedStock) && detailedStock.length > 0) {
        setWarehouseStock(detailedStock);
      }
      if (Array.isArray(cutIds)) {
        setBafCutTaskIds(cutIds);
        setSubmittedHybridCutIds(new Set(cutIds));
      }
      if (Date.now() - lastSaveRef.current > 2500) {
        liveStateRef.current = liveState;
        setPieceStates(liveState?.taskStates || {});
        setTableBaselines(liveState?.baselineMeters || {});
        setBatchItems(liveState?.batchItems || []);
      }
    } catch {}
  }, [selectedTableId, settings.cuttingTables]);

  useEffect(() => {
    loadStationLiveState();
    const timer = setInterval(loadStationLiveState, 5000);
    return () => clearInterval(timer);
  }, [loadStationLiveState]);

  const persistStationState = useCallback(
    async (overrides?: Partial<CutterLiveState>) => {
      if (!selectedTableId) return;
      lastSaveRef.current = Date.now();
      const base: CutterLiveState = liveStateRef.current || {
        tableId: selectedTableId,
        activeRollName: activeTable?.name || 'Збірка',
        taskStates: pieceStates,
        bufferedTaskIds: [],
        defects: [],
        edgeTrimLeftMm: 0,
        edgeTrimRightMm: 0,
        lastUpdated: new Date().toISOString(),
      };
      const next: CutterLiveState = {
        ...base,
        tableId: selectedTableId,
        taskStates: pieceStates,
        baselineMeters: tableBaselines,
        batchItems,
        lastUpdated: new Date().toISOString(),
        ...overrides,
      };
      liveStateRef.current = next;
      try {
        await api.saveCutterLiveState(next);
      } catch {}
    },
    [selectedTableId, activeTable?.name, pieceStates, tableBaselines, batchItems]
  );

  const sortedOrders = useMemo(
    () => sortOrderQueue(orders, queueConfig),
    [orders, queueConfig, settings, catalogItems, catalogVersion]
  );

  const buildCurtainsForOrder = useCallback(
    (
      order: ProductionOrder,
      route: ReturnType<typeof resolveProductRoute>,
      step: RouteStepConfig | null
    ): OrderCurtainUnit[] => {
      const units: OrderCurtainUnit[] = [];
      let curtainCounter = 0;

      order.products.forEach((prod, pIdx) => {
        const tailMatch = (prod.variant || '')
          .trim()
          .match(/\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)(?:\s+(ліве|праве|левое|правое))?\s*$/i);
        const rawW = tailMatch ? parseFloat(tailMatch[1].replace(',', '.')) : 1.0;
        const widthMm = rawW > 20 ? Math.round(rawW) : Math.round(rawW * 1000);

        const rawHandoff =
          route && step
            ? resolveStepComponentsForProduct(prod, route, step, settings, catalogItems)
            : { incomingFromUpstream: [], ownLinear1DRolls: [], ownBoundComponents: [] };

        const handoff: ResolvedStepProductHandoff =
          tableStationMode === 'parallel_assembly'
            ? {
                incomingFromUpstream: [],
                ownLinear1DRolls: rawHandoff.ownLinear1DRolls,
                ownBoundComponents: rawHandoff.ownBoundComponents,
              }
            : rawHandoff;

        const qty = Math.max(1, prod.quantity || 1);
        for (let pieceIdx = 0; pieceIdx < qty; pieceIdx++) {
          curtainCounter += 1;
          const curtainPieceId = `${order.id}-st-${selectedTableId}-${prod.id || pIdx}-${pieceIdx}`;
          const isCurtainDone = Boolean(pieceStates[curtainPieceId]?.isCut);

          const upstreamCheck = isCurtainReadyFromUpstreamSteps(
            order,
            prod,
            pIdx,
            pieceIdx,
            route,
            step,
            allTableStates,
            bafCutTaskIds,
            settings
          );

          const rows: CurtainChecklistRow[] = [];

          handoff.incomingFromUpstream.forEach((upPart, uIdx) => {
            const k = `${curtainPieceId}__up_${uIdx}`;
            rows.push({
              key: k,
              category: 'upstream',
              badge: `📥 ${upPart.fromStepName}`,
              title: upPart.title,
              rightText: upPart.dimensionsText,
              isChecked: Boolean(pieceStates[k]?.isCut || isCurtainDone),
              upstreamIdx: uIdx,
            });
          });

          let rollIdxCounter = 0;
          let hwIdxCounter = 0;
          handoff.ownBoundComponents.forEach((comp, ownIdx) => {
            if (comp.isLinearRoll && comp.singleLengthMm) {
              const rIdx = rollIdxCounter++;
              const k = `${curtainPieceId}__roll_${rIdx}`;
              const fullTitle = `${comp.material}${comp.variant ? ` (${comp.variant})` : ''}`.trim();
              rows.push({
                key: k,
                category: hasHybrid1DRollModule ? 'linear_1d' : 'hardware',
                badge: hasHybrid1DRollModule ? '🎞️ Відмотати (0 мм)' : '📏 Погонаж етапу',
                title: fullTitle,
                rightText: `${comp.singleLengthMm} мм`,
                isChecked: Boolean(pieceStates[k]?.isCut || isCurtainDone),
                ownCompIdx: ownIdx,
              });
            } else {
              const cIdx = hwIdxCounter++;
              const k = `${curtainPieceId}__comp_${cIdx}`;
              rows.push({
                key: k,
                category: 'hardware',
                badge: '🔩 Склад (шт)',
                title: `${comp.material}${comp.variant ? ` (${comp.variant})` : ''}`,
                rightText: `${comp.unitQuantity} ${comp.unit}`,
                isChecked: Boolean(pieceStates[k]?.isCut || isCurtainDone),
                ownCompIdx: ownIdx,
              });
            }
          });

          const allRowKeys = rows.map((r) => r.key);
          const checkedCount = rows.filter((r) => r.isChecked).length;

          const pieceRecuts = (order.activeRecuts || []).filter(
            (r) =>
              String(r.productId) === String(prod.id || '1') &&
              Number(r.pieceIndex) === pieceIdx
          );
          const pendingRecuts = pieceRecuts.filter(
            (r) => r.status === 'pending_recut' && r.targetTableId !== selectedTableId
          );

          units.push({
            curtainNumber: curtainCounter,
            curtainPieceId,
            prod,
            prodIdx: pIdx,
            pieceIdx,
            widthMm: widthMm > 0 ? widthMm : 1000,
            handoff,
            rows,
            allRowKeys,
            checkedCount,
            isCurtainDone,
            isReadyFromUpstream: upstreamCheck.ready,
            waitingUpstreamStepNames: upstreamCheck.waitingStepNames,
            hasPendingRecut: pendingRecuts.length > 0,
            pendingRecutLabels: pendingRecuts.map(
              (r) => `${r.materialName} (${r.targetStepName})`
            ),
          });
        }
      });

      return units;
    },
    [
      settings,
      catalogItems,
      tableStationMode,
      selectedTableId,
      pieceStates,
      allTableStates,
      bafCutTaskIds,
      hasHybrid1DRollModule,
    ]
  );

  const stationOrders = useMemo(() => {
    const readyList: Array<{
      order: ProductionOrder;
      route: ReturnType<typeof resolveProductRoute>;
      routeName: string;
      step: RouteStepConfig | null;
      isRepair: boolean;
    }> = [];

    const waitingUpstreamList: Array<{
      order: ProductionOrder;
      route: ReturnType<typeof resolveProductRoute>;
      routeName: string;
      step: RouteStepConfig | null;
      waitingFor: string[];
      isRepair: boolean;
    }> = [];

    for (const order of sortedOrders) {
      const rawStatus = (order.status || '').toLowerCase().trim();
      if (
        order.isProductionPosted ||
        rawStatus === 'готово' ||
        rawStatus === 'виконано' ||
        order.hasProductionDoc === false ||
        rawStatus === 'очікує запуску' ||
        rawStatus === 'нове' ||
        rawStatus === 'в черзі'
      ) {
        continue;
      }

      const repairInfo = analyzeRepairOrder(order, settings, catalogItems);
      if (repairInfo.isRepair && repairInfo.disassemblyState === 'waiting_disassembly') {
        continue;
      }

      const firstProd = order.products?.[0];
      const route = resolveProductRoute(
        firstProd,
        settings,
        catalogItems,
        undefined,
        repairInfo.isRepair
      );

      const hasSubAssemblyRecutForTable = (order.activeRecuts || []).some(
        (r) => r.status === 'pending_recut' && r.targetTableId === selectedTableId
      );

      const matchingSteps =
        route?.steps?.filter((s) => isStepAssignedToTable(s, selectedTableId)) || [];

      const matchingStep =
        matchingSteps.find(
          (s) => !route || !isRouteStepCompletedForOrder(order, route, s, settings)
        ) ||
        matchingSteps[0] ||
        null;

      if (!matchingStep && !hasSubAssemblyRecutForTable) continue;

      if (
        route &&
        matchingStep &&
        isRouteStepCompletedForOrder(order, route, matchingStep, settings) &&
        !hasSubAssemblyRecutForTable
      ) {
        const hasInBatchUnderTable = batchItems.some((b) => b.orderId === order.id);
        if (!hasInBatchUnderTable) continue;
      }

      const routeName = route?.name || (repairInfo.isRepair ? 'Ремонт' : 'Маршрут');
      const isStepParallel =
        tableStationMode === 'parallel_assembly' ||
        Boolean(matchingStep?.isParallel && (matchingStep?.dependsOnStepIds?.length || 0) === 0);

      if (isStepParallel || hasSubAssemblyRecutForTable) {
        readyList.push({
          order,
          route,
          routeName,
          step: matchingStep,
          isRepair: repairInfo.isRepair,
        });
      } else if (route && matchingStep) {
        const depCheck = areStepDependenciesMet(order, route, matchingStep, settings);
        const curtains = buildCurtainsForOrder(order, route, matchingStep);
        const hasAnyCurtainReadyFromUpstream = curtains.some((c) => c.isReadyFromUpstream);

        if (depCheck.ready || hasAnyCurtainReadyFromUpstream) {
          readyList.push({
            order,
            route,
            routeName,
            step: matchingStep,
            isRepair: repairInfo.isRepair,
          });
        } else {
          waitingUpstreamList.push({
            order,
            route,
            routeName,
            step: matchingStep,
            waitingFor: depCheck.waitingForStepNames,
            isRepair: repairInfo.isRepair,
          });
        }
      }
    }

    return { readyList, waitingUpstreamList };
  }, [
    sortedOrders,
    selectedTableId,
    settings,
    catalogItems,
    tableStationMode,
    batchItems,
    buildCurtainsForOrder,
  ]);

  const stationQueueOrders = useMemo<EnrichedDrawerOrder[]>(() => {
    return stationOrders.readyList.map((item, idx) => {
      const prevOrd = idx > 0 ? stationOrders.readyList[idx - 1].order : null;
      const units = buildCurtainsForOrder(item.order, item.route, item.step);

      const tasks = units.flatMap((unit) => {
        const cKey = `${String(unit.prod.id || unit.prodIdx + 1)}__${unit.pieceIdx}`;
        if (unit.rows.length === 0) {
          return [
            {
              id: unit.curtainPieceId,
              orderId: item.order.id,
              orderNumber: item.order.number,
              customerOrderNumber: item.order.customerOrderNumber || item.order.number,
              customerName: item.order.customerName || 'Покупець',
              productName: unit.prod.name,
              fabricName: item.step?.name || activeTable?.name || 'Збірка',
              cutWidthMm: unit.widthMm,
              cutHeightMm: 0,
              orderWidthMm: unit.widthMm,
              orderHeightMm: 0,
              isRotated90: false,
              isCut: unit.isCurtainDone,
              isUrgent: Boolean(item.order.isUrgent),
              variant: unit.prod.variant,
              curtainKey: cKey,
              curtainNumber: unit.curtainNumber,
            },
          ];
        }

        return unit.rows.map((r, rIdx) => {
          const numMatch = r.rightText.match(/(\d+(?:[.,]\d+)?)/);
          const parsedVal = numMatch
            ? Math.round(parseFloat(numMatch[1].replace(',', '.')))
            : unit.widthMm;
          return {
            id: `${item.order.id}-st-${selectedTableId}-${unit.prod.id || unit.prodIdx}-${unit.pieceIdx}-r${rIdx}`,
            orderId: item.order.id,
            orderNumber: item.order.number,
            customerOrderNumber: item.order.customerOrderNumber || item.order.number,
            customerName: item.order.customerName || 'Покупець',
            productName: `${r.title} (${r.rightText})`,
            fabricName: r.title,
            cutWidthMm: parsedVal > 0 ? parsedVal : unit.widthMm,
            cutHeightMm: 0,
            orderWidthMm: unit.widthMm,
            orderHeightMm: 0,
            isRotated90: false,
            isCut: r.isChecked,
            isUrgent: Boolean(item.order.isUrgent),
            variant: unit.prod.variant,
            curtainKey: cKey,
            curtainNumber: unit.curtainNumber,
          };
        });
      });

      return {
        ...item.order,
        tableQueueRank: idx + 1,
        tablePrevOrderNumber: prevOrd ? getPrimaryOrderNumber(prevOrd) : undefined,
        tableTasks: tasks,
        otherTableTasksCount: 0,
        otherTableNames: [],
      };
    });
  }, [stationOrders.readyList, buildCurtainsForOrder, selectedTableId, activeTable?.name]);

  const totalPlannedPiecesCount = useMemo(
    () =>
      stationOrders.readyList.reduce(
        (acc, item) =>
          acc +
          (item.order.products || []).reduce((s, p) => s + Math.max(1, p.quantity || 1), 0),
        0
      ),
    [stationOrders.readyList]
  );

  const donePiecesCount = useMemo(
    () =>
      stationOrders.readyList.reduce((acc, item) => {
        const units = buildCurtainsForOrder(item.order, item.route, item.step);
        return acc + units.filter((u) => u.isCurtainDone).length;
      }, 0),
    [stationOrders.readyList, buildCurtainsForOrder]
  );

  const planStorageKey = `STATION_PLAN_${selectedTableId}`;
  const savedBaselinePieces = tableBaselines[planStorageKey] || 0;
  const isPlanLocked = savedBaselinePieces > 0;

  const handleLockStationPlan = () => {
    if (totalPlannedPiecesCount <= 0) return;
    const nextBaselines = {
      ...tableBaselines,
      [planStorageKey]: totalPlannedPiecesCount,
    };
    setTableBaselines(nextBaselines);
    persistStationState({ baselineMeters: nextBaselines });
  };

  const handleResetStationState = async () => {
    if (!window.confirm(`Очистити всі відмітки та пачку на столі «${activeTable?.name}»?`)) {
      return;
    }
    setPieceStates({});
    setBatchItems([]);
    setTableBaselines({});
    await persistStationState({
      taskStates: {},
      batchItems: [],
      baselineMeters: {},
    });
  };

  const handleToggleChecklistRow = (
    _order: ProductionOrder,
    unit: OrderCurtainUnit,
    rowKey: string
  ) => {
    if (!isPlanLocked) {
      alert('🔒 Спочатку натисніть «Зафіксувати план» у шапці столу!');
      return;
    }
    if (!unit.isReadyFromUpstream) {
      alert(
        `⏳ Ця штора ще не передана з попереднього етапу (${unit.waitingUpstreamStepNames.join(', ')})!`
      );
      return;
    }
    if (unit.hasPendingRecut) {
      alert('🔄 Ця штора очікує повернення деталі з перерізу!');
      return;
    }

    const curRow = pieceStates[rowKey]?.isCut || false;
    const updatedStates = {
      ...pieceStates,
      [rowKey]: { isCut: !curRow, isRotated: false },
    };

    setPieceStates(updatedStates);
    persistStationState({ taskStates: updatedStates });
  };

  const handleConfirmCurtainAssembly = (
    order: ProductionOrder,
    unit: OrderCurtainUnit,
    totalCurtainsInOrder: number
  ) => {
    if (!isPlanLocked) {
      alert('🔒 Спочатку натисніть «Зафіксувати план» у шапці столу!');
      return;
    }
    if (!unit.isReadyFromUpstream) {
      alert(
        `⏳ Ця штора ще не передана з попереднього етапу (${unit.waitingUpstreamStepNames.join(', ')})!`
      );
      return;
    }

    if (unit.isCurtainDone) {
      const updatedStates = {
        ...pieceStates,
        [unit.curtainPieceId]: { isCut: false, isRotated: false },
      };
      const nextBatch = batchItems.filter((b) => b.taskId !== unit.curtainPieceId);
      setPieceStates(updatedStates);
      setBatchItems(nextBatch);
      persistStationState({ taskStates: updatedStates, batchItems: nextBatch });
      return;
    }

    if (unit.checkedCount < unit.rows.length) {
      alert(
        `⚠️ Відмічені не всі вузли чек-листа (${unit.checkedCount}/${unit.rows.length})!`
      );
      return;
    }

    const updatedStates = {
      ...pieceStates,
      [unit.curtainPieceId]: { isCut: true, isRotated: false },
    };

    const nextBatch = [
      ...batchItems.filter((b) => b.taskId !== unit.curtainPieceId),
      {
        taskId: unit.curtainPieceId,
        orderId: order.id,
        orderNumber: order.customerOrderNumber || order.number,
        productName: `Штора #${unit.curtainNumber}: ${unit.prod.name}`,
        qty: 1,
      },
    ];

    setPieceStates(updatedStates);
    setBatchItems(nextBatch);
    setRecentlyDoneTaskId(unit.curtainPieceId);

    if (unit.curtainNumber < totalCurtainsInOrder) {
      setFocusedCurtainByOrder((prev) => ({
        ...prev,
        [order.id]: unit.curtainNumber,
      }));
    }

    persistStationState({ taskStates: updatedStates, batchItems: nextBatch });
  };

  const handleToggleWholeCurtainFast = (
    order: ProductionOrder,
    unit: OrderCurtainUnit,
    totalCurtainsInOrder: number
  ) => {
    if (!isPlanLocked || !unit.isReadyFromUpstream || unit.hasPendingRecut) {
      handleConfirmCurtainAssembly(order, unit, totalCurtainsInOrder);
      return;
    }

    const nextDone = !unit.isCurtainDone;
    const updatedStates = { ...pieceStates };

    unit.allRowKeys.forEach((k) => {
      updatedStates[k] = { isCut: nextDone, isRotated: false };
    });
    updatedStates[unit.curtainPieceId] = { isCut: nextDone, isRotated: false };

    const nextBatch = nextDone
      ? [
          ...batchItems.filter((b) => b.taskId !== unit.curtainPieceId),
          {
            taskId: unit.curtainPieceId,
            orderId: order.id,
            orderNumber: order.customerOrderNumber || order.number,
            productName: `Штора #${unit.curtainNumber}: ${unit.prod.name}`,
            qty: 1,
          },
        ]
      : batchItems.filter((b) => b.taskId !== unit.curtainPieceId);

    setPieceStates(updatedStates);
    setBatchItems(nextBatch);
    if (nextDone) {
      setRecentlyDoneTaskId(unit.curtainPieceId);
      if (unit.curtainNumber < totalCurtainsInOrder) {
        setFocusedCurtainByOrder((prev) => ({
          ...prev,
          [order.id]: unit.curtainNumber,
        }));
      }
    }
    persistStationState({ taskStates: updatedStates, batchItems: nextBatch });
  };

  const handleSubmitHybrid1DRollAct = async (
    order: ProductionOrder,
    materialName: string,
    variantName: string,
    fullKey: string,
    cutRows: Array<{ cutTaskId: string; curtainNumber: number; lengthMm: number }>
  ) => {
    const unsubmitted = cutRows.filter((r) => !submittedHybridCutIds.has(r.cutTaskId));
    if (unsubmitted.length === 0) return;

    const defectMm = hybridRollDefectMm[fullKey] || 0;
    const pureMm = unsubmitted.reduce((s, r) => s + r.lengthMm, 0);
    const totalMeters = Number(((pureMm + defectMm) / 1000).toFixed(3));
    const pureMeters = Number((pureMm / 1000).toFixed(3));
    const defectMeters = Number((defectMm / 1000).toFixed(3));

    const stockGroup = find1DStockGroup(materialName, variantName, warehouseStock);
    const bobbin = stockGroup?.rolls?.find((r) => r.quantity > 0) || null;

    try {
      const actPayload: CuttingAct = {
        id: `ACT1D-HYB-${Date.now()}`,
        tableId: selectedTableId,
        operatorId: session.employee.id,
        operatorName: session.employee.name,
        fabricName: materialName,
        rollWidthMm: 100,
        seriesId: bobbin?.seriesId,
        seriesName: bobbin?.seriesName || variantName,
        productionWarehouse: settings.productionWarehouse || 'Виробництво',
        finishedGoodsWarehouse:
          settings.finishedGoodsWarehouse || settings.productionWarehouse || 'Виробництво',
        totalUnrolledMeters: totalMeters,
        totalUnrolledAreaM2: totalMeters,
        productsAreaM2: pureMeters,
        remnantsAreaM2: 0,
        defectsAreaM2: defectMeters,
        scrapAreaM2: 0,
        wastePercentage: totalMeters > 0 ? Math.round((defectMeters / totalMeters) * 100) : 0,
        items: unsubmitted.map((r) => ({
          taskId: r.cutTaskId,
          orderId: order.id,
          orderNumber: order.number,
          customerOrderNumber: order.customerOrderNumber || order.number,
          productName: `Штора #${r.curtainNumber}`,
          cutWidthMm: 100,
          cutHeightMm: r.lengthMm,
          areaM2: Number((r.lengthMm / 1000).toFixed(3)),
        })),
        remnants: [],
        defects:
          defectMm > 0
            ? [
                {
                  id: `def-hyb-${Date.now()}`,
                  reason: `Брак бобіни від краю 0 мм (${defectMm} мм)`,
                  widthMm: 100,
                  heightMm: defectMm,
                  areaM2: defectMeters,
                },
              ]
            : [],
        status: 'pending_review',
        createdAt: new Date().toISOString(),
      };

      await api.submitCuttingAct(actPayload);
      setSubmittedHybridCutIds((prev) => {
        const next = new Set(prev);
        unsubmitted.forEach((r) => next.add(r.cutTaskId));
        return next;
      });
      setHybridRollDefectMm((prev) => ({ ...prev, [fullKey]: 0 }));
      alert(`✅ Списано в BAS: «${fullKey}» — ${totalMeters} пог.м!`);
    } catch (err: any) {
      alert(`Помилка списання 1D-бобіни в BAS: ${err.message || err}`);
    }
  };

  const submitBatchTransfer = async (
    ordersToTransfer: Array<{
      order: ProductionOrder;
      route: ReturnType<typeof resolveProductRoute>;
      step: RouteStepConfig | null;
      transferredCurtainIds: string[];
    }>,
    consumedPackagingFromModal: ConsumedPackagingItem[]
  ) => {
    setBusyOrderId(ordersToTransfer[0]?.order.id || 'batch');
    try {
      for (let i = 0; i < ordersToTransfer.length; i++) {
        const { order, route, step, transferredCurtainIds } = ordersToTransfer[i];

        const totalOrderCurtains = (order.products || []).reduce(
          (s, p) => s + Math.max(1, p.quantity || 1),
          0
        );
        const doneOrderCurtains = (order.products || []).reduce((acc, prod, pIdx) => {
          let c = 0;
          for (let q = 0; q < Math.max(1, prod.quantity || 1); q++) {
            const pid = `${order.id}-st-${selectedTableId}-${prod.id || pIdx}-${q}`;
            if (pieceStates[pid]?.isCut) c++;
          }
          return acc + c;
        }, 0);

        const isAllOrderCurtainsDone = doneOrderCurtains >= totalOrderCurtains;

        const nextStepInfo = resolveNextStepStatusAfter(
          order,
          step?.id || selectedTableId,
          settings
        );

        const pendingSubRecut = (order.activeRecuts || []).find(
          (r) => r.status === 'pending_recut' && r.targetTableId === selectedTableId
        );

        const dynamicStatus = isAllOrderCurtainsDone
          ? nextStepInfo.nextStatusName
          : order.status || `В роботі: ${step?.statusName || step?.name || activeTable?.name}`;

        const fullConsumedMaterials = buildConsumedMaterialsForTransferredCurtains(
          order,
          route,
          step,
          transferredCurtainIds,
          selectedTableId,
          i === 0 ? consumedPackagingFromModal : [],
          settings,
          catalogItems
        );

        await submitConsumedMaterialsAsActsToBas({
          order,
          tableId: selectedTableId,
          operatorId: session.employee.id,
          operatorName: session.employee.name,
          materials: fullConsumedMaterials,
          transferredCurtainIds,
          customSettings: settings,
        });

        await api.sendStageEvent({
          orderId: order.id,
          orderNumber: order.number,
          stepId: isAllOrderCurtainsDone
            ? nextStepInfo.completedStepId || step?.id
            : undefined,
          resolvedRecutId: pendingSubRecut?.id,
          stage: tableStationMode === 'intermediate' ? 'alignment' : 'assembly',
          status: isAllOrderCurtainsDone ? 'completed' : 'transferred',
          statusName: dynamicStatus,
          operator: session.employee.name,
          workplace: activeTable?.name || 'Стіл збірки',
          quantity: transferredCurtainIds.length,
          consumedPackaging: [],
          reason: isAllOrderCurtainsDone
            ? `Етап "${step?.name || activeTable?.name}" завершено повністю (${totalOrderCurtains} шт). Статус: "${dynamicStatus}"`
            : `Здано пачку (${transferredCurtainIds.length} шт; всього готово ${doneOrderCurtains}/${totalOrderCurtains} штор) зі столу "${activeTable?.name}".`,
        });
      }

      const transferredTaskIdSet = new Set(
        ordersToTransfer.flatMap((x) => x.transferredCurtainIds)
      );
      const remainingBatch = batchItems.filter((b) => !transferredTaskIdSet.has(b.taskId));
      setBatchItems(remainingBatch);
      await persistStationState({ batchItems: remainingBatch });
      onRefreshOrders();
      alert('✅ Готові штори передано далі і записано в BAS!');
    } catch (err: any) {
      alert(`Помилка фіксації в BAS: ${err.message || err}`);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleTransferStationBatch = () => {
    if (batchItems.length === 0) return;

    const orderIdsInBatch = Array.from(new Set(batchItems.map((b) => b.orderId)));
    const ordersToTransfer = stationOrders.readyList
      .filter((item) => orderIdsInBatch.includes(item.order.id))
      .map((item) => ({
        order: item.order,
        route: item.route,
        step: item.step,
        transferredCurtainIds: batchItems
          .filter((b) => b.orderId === item.order.id)
          .map((b) => b.taskId),
      }));

    if (ordersToTransfer.length === 0) return;

    for (const { order } of ordersToTransfer) {
      const activePending = (order.activeRecuts || []).filter(
        (r) => r.status === 'pending_recut' && r.targetTableId !== selectedTableId
      );
      if (activePending.length > 0) {
        alert(
          `⛔ Замовлення #${order.customerOrderNumber || order.number} очікує повернення деталі з перерізу!`
        );
        return;
      }
    }

    const firstItem = ordersToTransfer[0];
    const tableHasPackaging = Boolean(
      activeTable?.hasPackaging || firstItem.step?.hasPackaging
    );

    if (!tableHasPackaging) {
      submitBatchTransfer(ordersToTransfer, []);
      return;
    }

    const transferredSet = new Set(batchItems.map((b) => b.taskId));
    const productDimensions: Array<{
      orderNumber: string;
      productName: string;
      widthMm: number;
      quantity: number;
    }> = [];

    ordersToTransfer.forEach(({ order, route, step }) => {
      const units = buildCurtainsForOrder(order, route, step);
      units.forEach((u) => {
        if (transferredSet.has(u.curtainPieceId)) {
          productDimensions.push({
            orderNumber: order.customerOrderNumber || order.number,
            productName: `Штора #${u.curtainNumber}: ${u.prod.name}`,
            widthMm: u.widthMm,
            quantity: 1,
          });
        }
      });
    });

    const calculatedMaxW = productDimensions.reduce(
      (max, item) => Math.max(max, item.widthMm),
      1000
    );

    const effectiveStep: RouteStepConfig = firstItem.step || {
      id: `station-pack-${activeTable?.id || 'table'}`,
      stepNumber: 99,
      name: activeTable?.name || 'Пакування',
      statusName: activeTable?.name || 'Пакування',
      operationType: 'packaging',
      workstationId: activeTable?.id || selectedTableId,
      isParallel: false,
      dependsOnStepIds: [],
      hasPackaging: true,
      packagingMode: activeTable?.packagingMode || 'standard',
      standardPackagingMarginMm: activeTable?.standardPackagingMarginMm ?? 100,
    };

    setPackagingContext({
      ordersToTransfer,
      step: {
        ...effectiveStep,
        hasPackaging: true,
        packagingMode: activeTable?.packagingMode || effectiveStep.packagingMode || 'standard',
      },
      maxWidthMm: calculatedMaxW,
      productDimensions,
    });
  };

  const handleConfirmOwnComponentDefect = async (params: {
    materialName: string;
    variant?: string;
    itemId?: string;
    quantity: number;
    unit: string;
    isLinearRoll?: boolean;
    defectLengthMm?: number;
    reasonName: string;
    requiresDispatcher: boolean;
    comment: string;
  }) => {
    if (!defectModalCtx) return;
    const { order, pieceIndex } = defectModalCtx;
    const fullTitle = `${params.materialName}${params.variant ? ` (${params.variant})` : ''}`;

    if (params.isLinearRoll && params.defectLengthMm && params.defectLengthMm > 0) {
      setHybridRollDefectMm((prev) => ({
        ...prev,
        [fullTitle]: (prev[fullTitle] || 0) + params.defectLengthMm!,
      }));
    }

    await submitConsumedMaterialsAsActsToBas({
      order,
      tableId: selectedTableId,
      operatorId: session.employee.id,
      operatorName: session.employee.name,
      materials: [
        {
          materialId: params.itemId,
          materialName: params.materialName,
          variantName: params.variant,
          quantity: params.quantity,
          unit: params.unit,
        },
      ],
      transferredCurtainIds: [`${order.id}-defect-${pieceIndex}`],
      customSettings: settings,
    });

    await api.sendStageEvent({
      orderId: order.id,
      orderNumber: order.number,
      stage: tableStationMode === 'intermediate' ? 'alignment' : 'assembly',
      status: 'defect',
      statusName:
        order.status ||
        activeTable?.name ||
        (tableStationMode === 'intermediate' ? 'Проміжний етап' : 'Збірка'),
      operator: session.employee.name,
      workplace: activeTable?.name || 'Стіл збірки',
      quantity: params.quantity,
      consumedPackaging: [],
      reason: `Брак комплектуючої на столі "${activeTable?.name}" (Штора #${pieceIndex + 1}): ${fullTitle} — ${params.quantity} ${params.unit}. Причина: ${params.reasonName}${params.comment ? ` (${params.comment})` : ''}`,
    });

    onRefreshOrders();
    alert(`⚠️ Зафіксовано брак у BAS: ${fullTitle}`);
  };

  const handleConfirmUpstreamRecut = async (recutItems: RecutRequestItem[]) => {
    if (!defectModalCtx || recutItems.length === 0) return;
    const { order, pieceIndex, queueRank } = defectModalCtx;

    for (const recut of recutItems) {
      await api.sendStageEvent({
        orderId: order.id,
        orderNumber: order.number,
        itemId: recut.id,
        stage: tableStationMode === 'intermediate' ? 'alignment' : 'assembly',
        status: 'defect',
        statusName:
          order.status ||
          activeTable?.name ||
          (tableStationMode === 'intermediate' ? 'Проміжний етап' : 'Збірка'),
        operator: session.employee.name,
        workplace: activeTable?.name || 'Стіл збірки',
        quantity: 1,
        recutRequest: recut,
        reason: `🔄 ПЕРЕРІЗ ДЕТАЛІ (Місце #${queueRank}, Штора #${pieceIndex + 1}): ${recut.materialName} повернуто на етап "${recut.targetStepName}".`,
      });
    }

    onRefreshOrders();
    alert(`🔄 Завдання на терміновий переріз відправлено на відповідний стіл!`);
  };

  const effectiveFilterMode =
    filterMode === 'ready_for_station' &&
    stationOrders.readyList.length === 0 &&
    stationOrders.waitingUpstreamList.length > 0
      ? 'waiting_upstream'
      : filterMode;

  const displayedList =
    effectiveFilterMode === 'ready_for_station'
      ? stationOrders.readyList
      : stationOrders.waitingUpstreamList;

  const safeOrderIdx = Math.min(
    Math.max(0, focusedOrderIndex),
    Math.max(0, displayedList.length - 1)
  );

  const visibleOrdersList =
    layout.singleOrderFocusMode && displayedList.length > 0
      ? [displayedList[safeOrderIdx]]
      : displayedList;

  const queueStripElem = (
    <ProductionQueueStrip
      tableId={selectedTableId}
      tableOrders={stationQueueOrders}
      workstationTitle={`${activeTable?.name || 'Стіл'}`}
      recentlyCutTaskId={recentlyDoneTaskId}
      onOpenDrawer={() => setIsDrawerOpen(true)}
    />
  );

  return (
    <div
      ref={containerRef}
      className={`space-y-2.5 select-none ${
        isFullscreen ? 'bg-slate-950 p-3 w-screen h-screen overflow-y-auto flex flex-col' : ''
      }`}
    >
      <WorkspaceGridCanvas
        tableId={selectedTableId}
        employeeId={session.employee.id}
        widgets={[
          {
            id: 'control_bar',
            title: '🎛️ Верхній пульт поста Збірки',
            defaultOrder: 1,
            defaultColSpan: 24,
            content: (
              <div className="bg-slate-900 border border-slate-800 px-3.5 py-2 rounded-2xl shadow-lg flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 bg-slate-950 border border-sky-500/50 px-2.5 py-1 rounded-xl">
                    <span className="text-xs text-slate-400">Пост:</span>
                    <select
                      value={selectedTableId}
                      onChange={(e) => {
                        setSelectedTableId(e.target.value);
                        if (onSelectWorkstationId) onSelectWorkstationId(e.target.value);
                      }}
                      className="bg-slate-900 text-sky-400 font-bold text-xs focus:outline-none cursor-pointer"
                    >
                      {stationTables.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {!isPlanLocked ? (
                    <button
                      type="button"
                      disabled={totalPlannedPiecesCount === 0}
                      onClick={handleLockStationPlan}
                      className="px-3 py-1 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-black text-xs rounded-xl shadow cursor-pointer animate-pulse dunes-scaled-btn"
                    >
                      🔒 Зафіксувати план ({totalPlannedPiecesCount} штор)
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <span className="px-2.5 py-1 rounded-xl bg-emerald-950/80 border border-emerald-600 text-emerald-300 text-xs font-mono font-bold">
                        🔒 План: {donePiecesCount}/{savedBaselinePieces} штор
                      </span>
                      <button
                        type="button"
                        onClick={handleResetStationState}
                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-rose-950 border border-slate-700 text-slate-300 hover:text-rose-200 text-[11px] font-bold cursor-pointer"
                      >
                        🔄 Скинути
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      updateLiveLayout({ singleOrderFocusMode: !layout.singleOrderFocusMode })
                    }
                    className={`px-2.5 py-1 rounded-xl text-xs font-bold border cursor-pointer ${
                      layout.singleOrderFocusMode
                        ? 'bg-sky-600 border-sky-400 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300'
                    }`}
                  >
                    {layout.singleOrderFocusMode ? '🎯 Фокус: 1 ЗК' : '📜 Усі ЗК списком'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 bg-slate-950 px-2.5 py-1 rounded-xl border border-emerald-500/50">
                    <span className="text-xs text-slate-300">Під столом:</span>
                    <span className="text-xs font-black text-amber-400 font-mono">
                      {batchItems.length} шт
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsStackModalOpen(true)}
                      className="px-2 py-0.5 bg-slate-800 text-sky-300 rounded text-[11px] font-bold cursor-pointer"
                    >
                      👁️
                    </button>
                    <button
                      type="button"
                      disabled={batchItems.length === 0 || Boolean(busyOrderId)}
                      onClick={handleTransferStationBatch}
                      className="px-3 py-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-30 text-white rounded-lg text-xs font-black cursor-pointer shadow-md dunes-scaled-btn"
                    >
                      {activeTable?.hasPackaging
                        ? `📦 Запакувати (${batchItems.length})`
                        : `📦 Здати далі (${batchItems.length})`}
                    </button>
                  </div>

                  <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800">
                    <button
                      type="button"
                      onClick={() => setFilterMode('ready_for_station')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                        effectiveFilterMode === 'ready_for_station'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      🟢 В роботі ({stationOrders.readyList.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterMode('waiting_upstream')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                        effectiveFilterMode === 'waiting_upstream'
                          ? 'bg-amber-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      ⏳ Очікують ({stationOrders.waitingUpstreamList.length})
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    className="px-2.5 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-black cursor-pointer"
                  >
                    ⛶ {isFullscreen ? 'Згорнути' : 'Екран'}
                  </button>
                </div>
              </div>
            ),
          },
          {
            id: 'queue_strip',
            title: '📏 Стрічка черги штор (Зліва ➔ Направо)',
            defaultOrder: 2,
            defaultColSpan: 24,
            content: queueStripElem,
          },
          {
            id: 'repair_panel',
            title: '🔧 Панель розбірки та дефектовки ремонтів',
            defaultOrder: 3,
            defaultColSpan: 24,
            content: (
              <RepairDisassemblyPanel
                orders={orders}
                workstationId={activeTable?.id || selectedTableId}
                workstationName={activeTable?.name || 'Стіл збірки'}
                operatorName={session.employee.name}
                acceptsDisassembly={Boolean(activeTable?.acceptsRepairDisassembly)}
                onOrderUpdated={onRefreshOrders}
              />
            ),
          },
          {
            id: 'main_canvas',
            title: '🛠️ Робоча зона збірки штор',
            defaultOrder: 4,
            defaultColSpan: 24,
            content: (
              <div className="space-y-3">
                {layout.singleOrderFocusMode && displayedList.length > 1 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto bg-slate-900/90 p-2 rounded-2xl border border-slate-800">
                    <span className="text-[11px] font-bold text-slate-400 px-1">
                      Замовлення:
                    </span>
                    {displayedList.map((it, i) => (
                      <button
                        key={it.order.id}
                        type="button"
                        onClick={() => setFocusedOrderIndex(i)}
                        className={`px-3 py-1 rounded-xl font-mono text-xs font-black border cursor-pointer whitespace-nowrap ${
                          i === safeOrderIdx
                            ? 'bg-emerald-600 border-emerald-400 text-white shadow'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        #{i + 1} ЗК #{getPrimaryOrderNumber(it.order)} (
                        {it.order.customerName})
                      </button>
                    ))}
                  </div>
                )}

                {visibleOrdersList.length === 0 ? (
                  <div className="py-12 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-400 space-y-1 text-sm">
                    <div className="font-bold text-white">
                      На пості «{activeTable?.name}» зараз немає активних замовлень.
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {visibleOrdersList.map((item) => {
                      const { order, route, routeName, step } = item;
                      const realIdx = displayedList.findIndex(
                        (d) => d.order.id === order.id
                      );
                      const queueRank = realIdx >= 0 ? realIdx + 1 : 1;
                      const waitingFor = (item as any).waitingFor as
                        | string[]
                        | undefined;

                      const curtainsList = buildCurtainsForOrder(order, route, step);

                      const firstUnfinishedReadyIdx = curtainsList.findIndex(
                        (c) => !c.isCurtainDone && c.isReadyFromUpstream
                      );
                      const firstUnfinishedAnyIdx = curtainsList.findIndex(
                        (c) => !c.isCurtainDone
                      );
                      const defaultFocusIdx =
                        firstUnfinishedReadyIdx !== -1
                          ? firstUnfinishedReadyIdx
                          : firstUnfinishedAnyIdx !== -1
                          ? firstUnfinishedAnyIdx
                          : 0;

                      const rawFocusedIdx =
                        focusedCurtainByOrder[order.id] ?? defaultFocusIdx;
                      const activeCurtainIdx = Math.min(
                        Math.max(0, rawFocusedIdx),
                        Math.max(0, curtainsList.length - 1)
                      );

                      const orderInBatchCount = batchItems.filter(
                        (b) => b.orderId === order.id
                      ).length;

                      return (
                        <StationCurtainWorkCard
                          key={order.id}
                          order={order}
                          routeName={routeName}
                          step={step}
                          queueRank={queueRank}
                          waitingFor={waitingFor}
                          curtainsList={curtainsList}
                          activeCurtainIdx={activeCurtainIdx}
                          onSelectCurtainIdx={(cIdx) =>
                            setFocusedCurtainByOrder((prev) => ({
                              ...prev,
                              [order.id]: cIdx,
                            }))
                          }
                          orderInBatchCount={orderInBatchCount}
                          activeTable={activeTable}
                          hasHybrid1DRollModule={hasHybrid1DRollModule}
                          pieceStates={pieceStates}
                          submittedHybridCutIds={submittedHybridCutIds}
                          busyOrderId={busyOrderId}
                          splitRatioPercent={layout.splitRatioPercent}
                          checklistColumns={layout.checklistColumns}
                          onUpdateSplitRatio={(nextRatio) =>
                            updateLiveLayout({ splitRatioPercent: nextRatio })
                          }
                          onToggleChecklistRow={handleToggleChecklistRow}
                          onConfirmCurtainAssembly={handleConfirmCurtainAssembly}
                          onToggleWholeCurtainFast={handleToggleWholeCurtainFast}
                          onOpenDefectModal={(ctx) => setDefectModalCtx(ctx)}
                          onSubmitHybrid1DRollAct={handleSubmitHybrid1DRollAct}
                          onTransferStationBatch={handleTransferStationBatch}
                          batchItemsCount={batchItems.length}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            ),
          },
        ]}
      />

      <AssemblyQueueDrawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        tableOrders={stationQueueOrders}
        recentlyCutTaskId={recentlyDoneTaskId}
        tableId={selectedTableId}
      />

      <BatchStackModal
        isOpen={isStackModalOpen}
        onClose={() => setIsStackModalOpen(false)}
        items={batchItems.map((b, idx) => ({
          ...b,
          queueRank: idx + 1,
        }))}
        onTransfer={() => {
          setIsStackModalOpen(false);
          handleTransferStationBatch();
        }}
        isSubmitting={Boolean(busyOrderId)}
      />

      {defectModalCtx && (
        <DefectRecutModal
          isOpen={Boolean(defectModalCtx)}
          onClose={() => setDefectModalCtx(null)}
          order={defectModalCtx.order}
          product={defectModalCtx.product}
          pieceIndex={defectModalCtx.pieceIndex}
          queueRank={defectModalCtx.queueRank}
          handoff={defectModalCtx.handoff}
          initialMode={defectModalCtx.initialMode}
          initialUpstreamIdx={defectModalCtx.initialUpstreamIdx}
          initialOwnCompIdx={defectModalCtx.initialOwnCompIdx}
          currentTableName={activeTable?.name || 'Стіл збірки'}
          operatorName={session.employee.name}
          reasons={settings.deviationReasons || []}
          onConfirmOwnDefect={handleConfirmOwnComponentDefect}
          onConfirmUpstreamRecut={handleConfirmUpstreamRecut}
        />
      )}

      <QuickPackagingModal
        isOpen={Boolean(packagingContext)}
        onClose={() => setPackagingContext(null)}
        stepConfig={packagingContext?.step || null}
        tableConfig={activeTable}
        orderNumber={
          packagingContext?.ordersToTransfer[0]?.order.customerOrderNumber ||
          packagingContext?.ordersToTransfer[0]?.order.number ||
          ''
        }
        maxProductWidthMm={packagingContext?.maxWidthMm || 1000}
        productDimensions={packagingContext?.productDimensions}
        catalogItems={catalogItems}
        onConfirm={(pack: ConsumedPackagingItem[]) => {
          if (!packagingContext) return;
          const { ordersToTransfer } = packagingContext;
          setPackagingContext(null);
          submitBatchTransfer(ordersToTransfer, pack);
        }}
      />
    </div>
  );
};