import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { resolve2DPlisseFolds, getCachedCatalogGroups } from '../../utils/plisse2dFormulaEngine';
import { getPrimaryOrderNumber } from '../../utils/orderNumberHelper';
import {
  extractProduct2DFabrics,
  build2DTaskId,
} from '../../utils/multiFabricExtractor';
import { WorkspaceGridCanvas } from '../settings/WorkspaceGridCanvas';
import type {
  ProductionOrder,
  FabricCutTaskItem,
  TechnologySettings,
  GroupedMaterialStock,
  RollStockItem,
  StockItem,
  SavedStripLayout,
  CutterLiveState,
  CutterPartialSplitRequest,
  CutterLivePlanRequest,
  ConsumedPackagingItem,
  RouteStepConfig,
  BufferedCutPiece,
  CutterNoticeItem,
} from '../../types/domain';
import { QuickPackagingModal } from './QuickPackagingModal';
import { RepairDisassemblyPanel } from './RepairDisassemblyPanel';
import {
  analyzeRepairOrder,
  isStepAssignedToTable,
  getStepsForWorkstation,
  resolveNextStepStatusAfter,
  resolveProductRoute,
  areStepDependenciesMet,
  isRouteStepCompletedForOrder,
  isFolderInTreeSet,
} from '../../utils/routeEngine';
import {
  getTechnologySettings,
  getCachedCatalogItems,
  BAS_SETTINGS_UPDATED_EVENT,
  BAS_CATALOG_UPDATED_EVENT,
} from '../../utils/fabricParser';
import { getCurrentSession } from '../../utils/authManager';
import { api } from '../../api/client';
import type { FabricDefectZone } from '../../modules/cutting/stripLayoutCalculator';
import { BatchStackModal } from './BatchStackModal';
import type { AuthSession } from '../../types/auth';
import { FabricRollCuttingCard } from './FabricRollCuttingCard';
import {
  CutterAlertsBar,
  CutterRollOrdersAllocationStrip,
  type FabricOrderAllocationItem,
} from './CutterRollAllocationBar';
import {
  ProductionQueueStrip,
  type EnrichedDrawerOrder,
} from './AssemblyQueueDrawer';
import {
  useQueueConfig,
  sortOrderQueue,
  sortCutTasksByQueueRules,
  applyAutoUrgentEscalation,
  canTakeOrderInWork,
} from '../../utils/orderQueueManager';
import { useWorkstationUILayout } from '../../utils/uiLayoutManager';

const STORAGE_ACTIVE_TABLE = 'dunes_active_cutting_table_id';

interface CutterWorkspaceProps {
  orders: ProductionOrder[];
  session?: AuthSession;
  activeDepartmentId?: string;
  activeWorkstationId?: string;
  onOrderReady: (
    orderId: string,
    workstationType: 'fabric' | 'profile',
    completedStepId?: string
  ) => void;
  onSendDefectReport: (orderId: string, comment: string) => void;
  onForceLaunchToCut?: (orderId: string) => void;
  onStatusChange?: (orderId: string, newStatus: ProductionOrder['status']) => void;
  onRefreshOrders?: () => void;
}

export const CutterWorkspace: React.FC<CutterWorkspaceProps> = ({
  orders,
  session: propSession,
  activeDepartmentId: _activeDepartmentId,
  activeWorkstationId,
  onOrderReady,
  onSendDefectReport,
  onForceLaunchToCut: _onForceLaunchToCut,
  onStatusChange,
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
  const queueConfig = useQueueConfig();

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

  const [queueMode, setQueueMode] = useState<'active' | 'shortage'>('active');
  const [activeFabricName, setActiveFabricName] = useState<string>('');
  const [tableSavedLayouts, setTableSavedLayouts] = useState<Record<string, SavedStripLayout[]>>({});
  const [tableBaselines, setTableBaselines] = useState<Record<string, number>>({});
  const [unlockedForRevision, setUnlockedForRevision] = useState<Record<string, boolean>>({});
  const [warehouseStock, setWarehouseStock] = useState<GroupedMaterialStock[]>([]);
  const [stockList, setStockList] = useState<StockItem[]>([]);
  const [tableDefects, setTableDefects] = useState<Record<string, FabricDefectZone[]>>({});
  const [defectModalTask, setDefectModalTask] = useState<FabricCutTaskItem | null>(null);
  const [defectComment, setDefectComment] = useState('Брак полотна при розкрої (затяжка/плями)');
  const [isSubmittingBatch, setIsSubmittingBatch] = useState(false);
  const [queueBlockedNotice, setQueueBlockedNotice] = useState<string | null>(null);
  const [bafCutTaskIds, setBafCutTaskIds] = useState<string[]>([]);
  const [isPackagingModalOpen, setIsPackagingModalOpen] = useState(false);
  const [tableBufferedPieces, setTableBufferedPieces] = useState<Record<string, BufferedCutPiece[]>>({});

  const [cutEventToken, setCutEventToken] = useState(0);
  const [recentlyCutTaskId, setRecentlyCutTaskId] = useState<string | null>(null);
  const [isStackModalOpen, setIsStackModalOpen] = useState(false);
  const [pendingRemnantAudits, setPendingRemnantAudits] = useState<any[]>([]);
  const [isStateLoadedFromBas, setIsStateLoadedFromBas] = useState(false);
  const [pendingPlanRequest, setPendingPlanRequest] = useState<CutterLivePlanRequest | null>(null);

  const [orderRollOverrides, setOrderRollOverrides] = useState<Record<string, string>>({});
  const [taskRollOverrides, setTaskRollOverrides] = useState<Record<string, string>>({});
  const [selectedPhysicalRollId, setSelectedPhysicalRollId] = useState<string>('');
  const [pendingPartialSplitRequest, setPendingPartialSplitRequest] =
    useState<CutterPartialSplitRequest | null>(null);
  const [cutterNotices, setCutterNotices] = useState<CutterNoticeItem[]>([]);
  const [batchItems, setBatchItems] = useState<
    Array<{ taskId: string; orderId: string; orderNumber: string; productName: string; qty: number }>
  >([]);
  const [pendingTransferItems, setPendingTransferItems] = useState<typeof batchItems>([]);
  const lastCutterPulseRef = useRef<{ stock?: string; acts?: string; tablePulse?: string }>({});
  const lastLocalSaveRef = useRef<number>(0);
  const activeTableIdRef = useRef<string>('');

  const applyRemoteLiveState = useCallback((liveState: CutterLiveState) => {
    setCutTaskStates(liveState.taskStates || {});
    setTableSavedLayouts(liveState.savedLayouts || {});
    setTableBaselines(liveState.baselineMeters || {});
    setBatchItems(liveState.batchItems || []);
    setOrderRollOverrides(liveState.orderRollOverrides || {});
    setTaskRollOverrides(liveState.taskRollOverrides || {});
    setCustomOrderIds(liveState.customTaskOrder || []);
    setLockedOrderQueueIds(liveState.lockedOrderQueueIds || []);
    if (Array.isArray(liveState.cutterNotices)) setCutterNotices(liveState.cutterNotices);
    if (liveState.pendingPartialSplitRequest !== undefined) {
      setPendingPartialSplitRequest(liveState.pendingPartialSplitRequest);
    }
    if (liveState.pendingPlanRequest !== undefined) {
      setPendingPlanRequest(liveState.pendingPlanRequest);
    }
    if (liveState.pendingRemnantAudits) {
      setPendingRemnantAudits(liveState.pendingRemnantAudits);
    }
    setUnlockedForRevision(liveState.unlockedForRevision || {});

    if (liveState.bufferedPiecesByRoll) {
      setTableBufferedPieces(liveState.bufferedPiecesByRoll);
    } else if (liveState.bufferedPiecesByFabric) {
      setTableBufferedPieces(liveState.bufferedPiecesByFabric);
    } else if (Array.isArray(liveState.bufferedPieces)) {
      const rollKey = liveState.activeRollName || 'default';
      setTableBufferedPieces((prev) => ({
        ...prev,
        [rollKey]: liveState.bufferedPieces || [],
      }));
    }

    if (liveState.defectsByRoll) {
      setTableDefects(liveState.defectsByRoll as any);
    } else if (Array.isArray(liveState.defects) && liveState.defects.length > 0) {
      const rollKey = liveState.activeRollName;
      if (rollKey) {
        setTableDefects((prev) => ({ ...prev, [rollKey]: liveState.defects as any }));
      }
    }
  }, []);

  const loadCutterStock = (force = false) => {
    (async () => {
      const curTableId = activeTableIdRef.current;
      const pulse = !force && api.getSyncPulse ? await api.getSyncPulse() : null;
      const needStock = force || !pulse || pulse.stock !== lastCutterPulseRef.current.stock;
      const needActs = force || !pulse || pulse.acts !== lastCutterPulseRef.current.acts;
      const tablePulse = curTableId ? pulse?.tables?.[curTableId] || '' : '';
      const needTableState =
        !force &&
        Boolean(curTableId) &&
        Date.now() - lastLocalSaveRef.current > 2500 &&
        (!pulse || tablePulse !== lastCutterPulseRef.current.tablePulse);

      if (needStock) {
        const [detailed, general] = await Promise.all([api.getDetailedStock(), api.getStock()]);
        if (detailed && Array.isArray(detailed)) {
          setWarehouseStock((prev) =>
            JSON.stringify(prev) === JSON.stringify(detailed) ? prev : detailed
          );
        }
        if (general && Array.isArray(general)) {
          setStockList((prev) =>
            JSON.stringify(prev) === JSON.stringify(general) ? prev : general
          );
        }
      }
      if (needActs) {
        const cutIds = await api.fetchCutTaskIds();
        if (Array.isArray(cutIds)) setBafCutTaskIds(cutIds);
      }
      if (needTableState && curTableId) {
        const remote = await api.getCutterLiveState(curTableId);
        if (remote && Date.now() - lastLocalSaveRef.current > 2500) {
          applyRemoteLiveState(remote);
        }
      }
      if (pulse) {
        lastCutterPulseRef.current = { stock: pulse.stock, acts: pulse.acts, tablePulse };
      }
    })().catch(() => {});
  };

  useEffect(() => {
    loadCutterStock(true);
    const stockInterval = setInterval(() => loadCutterStock(false), 5000);
    return () => clearInterval(stockInterval);
  }, []);

  const tables2D = useMemo(() => {
    const only2D = (settings.cuttingTables || []).filter(
      (t) => t.isActive !== false && t.is2dCutting
    );
    return only2D.length > 0 ? only2D : settings.cuttingTables || [];
  }, [settings.cuttingTables]);

  const [activeTableId, setActiveTableId] = useState<string>(() => {
    if (activeWorkstationId && tables2D.some((t) => t.id === activeWorkstationId)) {
      return activeWorkstationId;
    }
    const assigned = currentSession.employee.workstationId;
    if (assigned && tables2D.some((t) => t.id === assigned)) return assigned;
    const saved = localStorage.getItem(STORAGE_ACTIVE_TABLE);
    if (saved && tables2D.some((t) => t.id === saved)) return saved;
    return tables2D[0]?.id || 'table-2';
  });

  activeTableIdRef.current = activeTableId;

  const { layout } = useWorkstationUILayout(activeTableId, currentSession.employee.id);

  useEffect(() => {
    if (
      activeWorkstationId &&
      activeWorkstationId !== activeTableId &&
      tables2D.some((t) => t.id === activeWorkstationId)
    ) {
      setActiveTableId(activeWorkstationId);
      setActiveFabricName('');
    }
  }, [activeWorkstationId, activeTableId, tables2D]);

  const workstationSteps = useMemo(
    () => getStepsForWorkstation(activeTableId, settings),
    [activeTableId, settings]
  );

  const currentStepConfig = useMemo<RouteStepConfig | null>(
    () => workstationSteps[0]?.step || null,
    [workstationSteps]
  );

  const [customOrderIds, setCustomOrderIds] = useState<string[]>([]);
  const [lockedOrderQueueIds, setLockedOrderQueueIds] = useState<string[]>([]);
  const [cutTaskStates, setCutTaskStates] = useState<
    Record<string, { isCut: boolean; isRotated: boolean }>
  >({});
  const [customRollWidths, setCustomRollWidths] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!activeTableId) return;
    let isCancelled = false;
    setIsStateLoadedFromBas(false);

    api
      .getCutterLiveState(activeTableId)
      .then((liveState) => {
        if (!isCancelled && liveState) {
          setCutTaskStates(liveState.taskStates || {});
          setTableSavedLayouts(liveState.savedLayouts || {});
          setTableBaselines(liveState.baselineMeters || {});
          setBatchItems(liveState.batchItems || []);
          setOrderRollOverrides(liveState.orderRollOverrides || {});
          setTaskRollOverrides(liveState.taskRollOverrides || {});
          setCustomOrderIds(liveState.customTaskOrder || []);
          setLockedOrderQueueIds(liveState.lockedOrderQueueIds || []);
          if (Array.isArray(liveState.cutterNotices)) setCutterNotices(liveState.cutterNotices);
          if (liveState.pendingPartialSplitRequest !== undefined) {
            setPendingPartialSplitRequest(liveState.pendingPartialSplitRequest);
          }
          if (liveState.pendingPlanRequest !== undefined) {
            setPendingPlanRequest(liveState.pendingPlanRequest);
          }
          if (liveState.pendingRemnantAudits) {
            setPendingRemnantAudits(liveState.pendingRemnantAudits);
          }
          setUnlockedForRevision(liveState.unlockedForRevision || {});

          if (liveState.bufferedPiecesByRoll) {
            setTableBufferedPieces(liveState.bufferedPiecesByRoll);
          } else if (liveState.bufferedPiecesByFabric) {
            setTableBufferedPieces(liveState.bufferedPiecesByFabric);
          } else if (Array.isArray(liveState.bufferedPieces)) {
            const rollKey = liveState.activeRollName || 'default';
            setTableBufferedPieces((prev) => ({
              ...prev,
              [rollKey]: liveState.bufferedPieces || [],
            }));
          }

          if (liveState.defectsByRoll) {
            setTableDefects(liveState.defectsByRoll as any);
          } else if (Array.isArray(liveState.defects) && liveState.defects.length > 0) {
            const rollKey = liveState.activeRollName;
            if (rollKey) {
              setTableDefects((prev) => ({ ...prev, [rollKey]: liveState.defects as any }));
            }
          }

          if (liveState.activeRollName) {
            setActiveFabricName(liveState.activeRollName);
          }
        }
        if (!isCancelled) setIsStateLoadedFromBas(true);
      })
      .catch(() => {
        if (!isCancelled) setIsStateLoadedFromBas(true);
      });

    return () => {
      isCancelled = true;
    };
  }, [activeTableId]);

  useEffect(() => {
    let isCancelled = false;
    api
      .fetchCutTaskIds()
      .then((cutIds: string[]) => {
        if (!isCancelled && Array.isArray(cutIds)) {
          setBafCutTaskIds(cutIds);
          setCutTaskStates((prev) => {
            const freshStates = { ...prev };
            cutIds.forEach((id) => {
              freshStates[id] = { isCut: true, isRotated: prev[id]?.isRotated || false };
            });
            return freshStates;
          });
        }
      })
      .catch(() => {});
    return () => {
      isCancelled = true;
    };
  }, [orders.length]);

  const isTableLockedForOperator = Boolean(currentSession.employee.role !== 'admin');
  const activeTable =
    settings.cuttingTables.find((t) => t.id === activeTableId) || settings.cuttingTables[0];

  const handleTableChange = (tableId: string) => {
    if (isTableLockedForOperator) return;
    setActiveTableId(tableId);
    localStorage.setItem(STORAGE_ACTIVE_TABLE, tableId);
    setActiveFabricName('');
  };

  const effectiveSettings: TechnologySettings = useMemo(() => {
    if (!activeTable) return settings;
    return {
      ...settings,
      edgeTrimMm: activeTable.edgeTrimMm ?? settings.edgeTrimMm ?? 10,
      maxHeightDifferenceMm:
        activeTable.maxHeightDifferenceMm ?? settings.maxHeightDifferenceMm ?? 300,
      minRemnantWidthMm: activeTable.minRemnantWidthMm ?? settings.minRemnantWidthMm ?? 100,
      maxRemnantWidthMm: activeTable.maxRemnantWidthMm ?? settings.maxRemnantWidthMm ?? 400,
    };
  }, [settings, activeTable]);

  const sortedOrders = useMemo(() => {
    const escalated = applyAutoUrgentEscalation(orders, stockList, queueConfig);
    return sortOrderQueue(escalated, queueConfig);
  }, [orders, stockList, queueConfig, settings, catalogItems, catalogVersion]);

  const isWorkshopWarehouse = (wh?: string): boolean => {
    if (!wh) return false;
    const w = wh.toLowerCase();
    return w.includes('виробництв') || w.includes('цех');
  };

  const getMatchedStockGroups = useCallback(
    (fabricName: string): GroupedMaterialStock[] => {
      if (!fabricName) return [];
      const clean = fabricName.toLowerCase().trim();
      return warehouseStock.filter((s) => {
        const mat = s.materialName.toLowerCase().trim();
        const full = s.variantName ? `${mat} ${s.variantName.toLowerCase().trim()}` : mat;
        return full === clean || mat === clean || clean.includes(mat) || full.includes(clean);
      });
    },
    [warehouseStock]
  );

  const isFabricInWorkshop = (fabricName: string): boolean => {
    const groups = getMatchedStockGroups(fabricName);
    return groups.some((g) => {
      const prodStock = g.totalProductionStock ?? 0;
      const hasRollsInShop = (g.rolls || []).some(
        (r) => r.quantity > 0 && isWorkshopWarehouse(r.warehouse)
      );
      return prodStock > 0 || hasRollsInShop;
    });
  };

  const isFolderOnActiveTable = (
    folderId?: string,
    matchedItemId?: string,
    prod?: ProductionOrder['products'][0],
    isRepairOrder?: boolean
  ): boolean => {
    if (!activeTable || activeTable.is2dCutting === false) return false;
    const prodCatalogItem = catalogItems.find(
      (c) =>
        (prod?.itemId && c.id === prod.itemId) ||
        c.id === prod?.id ||
        c.name.toLowerCase() === (prod?.name || '').toLowerCase()
    );
    const prodFolderId = prod?.groupId || prodCatalogItem?.group_id;

    const route = resolveProductRoute(prod, settings, catalogItems, undefined, isRepairOrder);

    if (route) {
      const all2DStepsInRoute = (route.steps || []).filter(
        (s) => s.operationType === 'material_consuming'
      );
      const table2DSteps = all2DStepsInRoute.filter((s) =>
        isStepAssignedToTable(s, activeTable.id)
      );
      if (table2DSteps.length === 0) return false;

      if (all2DStepsInRoute.length > 1 && (folderId || matchedItemId)) {
        const stepWithMaterials = table2DSteps.find(
          (s) =>
            (s.consumedFolderIds && s.consumedFolderIds.length > 0) ||
            (s.consumedItemIds && s.consumedItemIds.length > 0)
        );
        if (stepWithMaterials) {
          return table2DSteps.some(
            (s) =>
              Boolean(matchedItemId && (s.consumedItemIds || []).includes(matchedItemId)) ||
              Boolean(folderId && isFolderInTreeSet(folderId, s.consumedFolderIds || []))
          );
        }
      }
      return true;
    }

    const targetFId = folderId || prodFolderId;
    if (!targetFId) return false;
    if (settings.groupRules?.[targetFId]?.tableId === activeTable.id) return true;
    return isFolderInTreeSet(targetFId, activeTable.folderIds || []);
  };

  const getTableNameForFolder = (folderId?: string): string => {
    if (!folderId) return 'Інший стіл';
    const ruleTableId = settings.groupRules?.[folderId]?.tableId;
    if (ruleTableId) {
      const t = settings.cuttingTables.find((tbl) => tbl.id === ruleTableId);
      if (t) return t.name;
    }
    const t = settings.cuttingTables.find((tbl) =>
      isFolderInTreeSet(folderId, tbl.folderIds || [])
    );
    return t?.name || 'Інший стіл';
  };

  const availableOrders = useMemo(() => {
    return sortedOrders.filter((o) => {
      const raw = (o.status || '').toLowerCase().trim();
      if (raw === 'готово' || raw === 'виконано') return false;
      if (raw === 'на погодженні зміни' || Boolean(o.materialChangeRequest)) return false;

      const hasUnsubmittedCutPieces = Object.keys(cutTaskStates).some(
        (id) =>
          id.startsWith(`${o.id}-`) && cutTaskStates[id]?.isCut && !bafCutTaskIds.includes(id)
      );
      const hasPiecesInBatchUnderTable = batchItems.some((b) => b.orderId === o.id);

      const route = resolveProductRoute(
        o.products?.[0],
        settings,
        catalogItems,
        undefined,
        o.isRepair
      );
      const table2DStep = route?.steps?.find(
        (s) =>
          s.operationType === 'material_consuming' && isStepAssignedToTable(s, activeTableId)
      );

      const has2DRecutOnTable = (o.activeRecuts || []).some(
        (r) =>
          r.status === 'pending_recut' &&
          r.targetType === 'fabric_2d' &&
          (r.targetTableId === activeTableId || !r.targetTableId)
      );

      if (
        (route && table2DStep && isRouteStepCompletedForOrder(o, route, table2DStep, settings)) ||
        o.fabricStatus === 'ready'
      ) {
        return has2DRecutOnTable || hasUnsubmittedCutPieces || hasPiecesInBatchUnderTable;
      }

      if (route && table2DStep) {
        const depCheck = areStepDependenciesMet(o, route, table2DStep, settings);
        if (!depCheck.ready) return false;
      }

      const isNotLaunchedYet =
        o.hasProductionDoc === false ||
        raw === 'нове' ||
        raw === 'новий' ||
        raw === 'в черзі' ||
        raw === 'очікує запуску';

      if (isNotLaunchedYet) {
        return (
          bafCutTaskIds.some((id) => id.startsWith(`${o.id}-`)) ||
          Object.keys(cutTaskStates).some(
            (id) => id.startsWith(`${o.id}-`) && cutTaskStates[id]?.isCut
          )
        );
      }

      const repairInfo = analyzeRepairOrder(o, settings, catalogItems);
      if (repairInfo.isRepair) {
        if (repairInfo.disassemblyState !== 'disassembled') return false;
        if (!repairInfo.requiresFabricRollCut || repairInfo.isClientMaterialTrimOnly) {
          return false;
        }
      }

      return true;
    });
  }, [
    sortedOrders,
    bafCutTaskIds,
    cutTaskStates,
    batchItems,
    settings,
    catalogItems,
    activeTableId,
  ]);

  const quarantineOrders = useMemo(
    () => sortedOrders.filter((o) => o.status === 'На погодженні зміни'),
    [sortedOrders]
  );

  const allPoolTasks = useMemo(() => {
    const tasks: (FabricCutTaskItem & {
      variant?: string;
      isBelongsToActiveTable: boolean;
      targetTableName: string;
      hasFabric: boolean;
    })[] = [];

    availableOrders.forEach((order) => {
      let orderCurtainOffset = 0;
      order.products.forEach((prod, pIdx) => {
        const prodIdStr = String(prod.id || pIdx + 1);
        const prodQty = Math.max(1, prod.quantity || 1);
        const prodBaseOffset = orderCurtainOffset;
        orderCurtainOffset += prodQty;

        const fabricSlots = extractProduct2DFabrics(
          prod,
          settings,
          catalogItems,
          getCachedCatalogGroups(),
          activeTable
        );

        fabricSlots.forEach((slot) => {
          const fabricName = slot.fabricName || 'Стандартна тканина';
          const folderId = slot.folderId;
          const isBelongsToActiveTable = isFolderOnActiveTable(
            folderId,
            slot.matchedItemId,
            prod,
            order.isRepair
          );
          const targetTableName = getTableNameForFolder(folderId);
          const hasFabric = isFabricInWorkshop(fabricName);

          const cutW = slot.cutWidthMm;
          const cutH = slot.cutHeightMm;
          const orderW = slot.orderWidthMm;
          const orderH = slot.orderHeightMm;
          const plisseInfo = resolve2DPlisseFolds({
            table: activeTable,
            product: prod,
            fabricName,
            fabricItemId: slot.matchedItemId,
            fabricFolderId: folderId,
            cutHeightMm: cutH,
            catalogItems,
            catalogGroups: getCachedCatalogGroups(),
          });

          const slotBadge = slot.isMultiFabric
            ? ` [Полотно ${slot.slotIndex}/${slot.totalSlots}${
                slot.zoneLabel ? ` — ${slot.zoneLabel}` : ''
              }]`
            : '';

          for (let i = 0; i < prodQty; i++) {
            const productId = prod.id || 'item';
            const taskId = build2DTaskId(
              order.id,
              productId,
              i,
              slot.slotIndex,
              slot.totalSlots
            );
            const isSubmittedToBas = bafCutTaskIds.includes(taskId);
            const state = cutTaskStates[taskId] || { isCut: false, isRotated: false };

            tasks.push({
              id: taskId,
              orderId: order.id,
              orderNumber: order.number,
              customerOrderNumber: order.customerOrderNumber || order.number,
              customerName: order.customerName || 'Покупець',
              customerRefNumber: order.customerRefNumber,
              productName: `${prod.name}${slotBadge}`,
              fabricName,
              folderId,
              cutWidthMm: cutW,
              cutHeightMm: cutH,
              orderWidthMm: orderW,
              orderHeightMm: orderH,
              isRotated90: state.isRotated,
              isCut: isSubmittedToBas || state.isCut,
              isSubmittedToBas,
              isUrgent: Boolean(
                order.isUrgent ||
                  order.urgentRequest?.status === 'approved' ||
                  order.sortIndex === -1
              ),
              variant: prod.variant,
              isBelongsToActiveTable,
              targetTableName,
              hasFabric,
              allowRotation: slot.allowRotation,
              plisseFoldsCount: plisseInfo.isPlisse ? plisseInfo.roundedFolds : undefined,
              plisseExactFolds: plisseInfo.isPlisse ? plisseInfo.exactFolds : undefined,
              plisseStepMm: plisseInfo.isPlisse ? plisseInfo.pleatSideMm : undefined,
              curtainKey: `${prodIdStr}__${i}`,
              curtainNumber: prodBaseOffset + i + 1,
              productId: prodIdStr,
              productItemId: prod.itemId,
              productGroupId: prod.groupId,
            } as any);
          }
        });
      });
    });

    return tasks;
  }, [
    availableOrders,
    cutTaskStates,
    catalogItems,
    activeTableId,
    activeTable,
    warehouseStock,
    bafCutTaskIds,
  ]);

  const tasksForThisTable = useMemo(
    () => allPoolTasks.filter((t) => t.isBelongsToActiveTable),
    [allPoolTasks]
  );

  const activeTasks = useMemo(
    () =>
      tasksForThisTable.filter(
        (t) => t.hasFabric && orderRollOverrides[t.orderId] !== 'shortage'
      ),
    [tasksForThisTable, orderRollOverrides]
  );

  const shortageTasks = useMemo(
    () =>
      tasksForThisTable.filter(
        (t) => !t.hasFabric || orderRollOverrides[t.orderId] === 'shortage'
      ),
    [tasksForThisTable, orderRollOverrides]
  );

  const rawDisplayedTasks = queueMode === 'active' ? activeTasks : shortageTasks;

  const tableOrders: EnrichedDrawerOrder[] = useMemo(() => {
    const ordersWithPieces = availableOrders.filter((ord) =>
      rawDisplayedTasks.some((t) => t.orderId === ord.id)
    );

    const stabilizedOrders = [...ordersWithPieces].sort((a, b) => {
      const lockedIdxA = lockedOrderQueueIds.indexOf(a.id);
      const lockedIdxB = lockedOrderQueueIds.indexOf(b.id);
      if (lockedIdxA !== -1 && lockedIdxB !== -1) return lockedIdxA - lockedIdxB;
      if (lockedIdxA !== -1) return -1;
      if (lockedIdxB !== -1) return 1;

      const hasCutA = rawDisplayedTasks.some((t) => t.orderId === a.id && t.isCut);
      const hasCutB = rawDisplayedTasks.some((t) => t.orderId === b.id && t.isCut);
      if (hasCutA && !hasCutB) return -1;
      if (!hasCutA && hasCutB) return 1;

      const urgA = Boolean(a.isUrgent || a.urgentRequest?.status === 'approved' || a.sortIndex === -1);
      const urgB = Boolean(b.isUrgent || b.urgentRequest?.status === 'approved' || b.sortIndex === -1);
      if (urgA && !urgB) return -1;
      if (!urgA && urgB) return 1;

      return 0;
    });

    return stabilizedOrders.map((ord, idx) => {
      const prevOrd = idx > 0 ? stabilizedOrders[idx - 1] : null;
      const thisTableTasks = rawDisplayedTasks.filter((t) => t.orderId === ord.id);
      const otherTasks = allPoolTasks.filter(
        (t) => t.orderId === ord.id && !t.isBelongsToActiveTable
      );
      return {
        ...ord,
        tableQueueRank: idx + 1,
        tablePrevOrderNumber: prevOrd
          ? getPrimaryOrderNumber(prevOrd)
          : undefined,
        tableTasks: thisTableTasks,
        otherTableTasksCount: otherTasks.length,
        otherTableNames: Array.from(new Set(otherTasks.map((t) => t.targetTableName))),
      };
    });
  }, [availableOrders, rawDisplayedTasks, allPoolTasks, lockedOrderQueueIds]);

  const displayedTasks = useMemo(() => {
    const orderWaveMap = new Map<string, number>();
    tableOrders.forEach((o) => {
      const waveMs = o.launchedAt ? Math.floor(new Date(o.launchedAt).getTime() / 60000) : 0;
      orderWaveMap.set(o.id, waveMs);
    });

    const list = rawDisplayedTasks.map((task) => {
      const parentOrd = tableOrders.find((o) => o.id === task.orderId);
      return {
        ...task,
        queueRank: parentOrd?.tableQueueRank || 999,
        prevOrderNumber: parentOrd?.tablePrevOrderNumber,
        batchWave: orderWaveMap.get(task.orderId) || 0,
      };
    });

    return sortCutTasksByQueueRules(list, tableOrders, queueConfig, {
      mode: activeTable?.queueExecutionMode === 'optimize' ? 'optimize' : 'strict_queue',
      customOrderIds,
    });
  }, [rawDisplayedTasks, tableOrders, queueConfig, activeTable?.queueExecutionMode, customOrderIds]);

  const groupedByRoll = useMemo(() => {
    const map: Record<string, FabricCutTaskItem[]> = {};
    displayedTasks.forEach((task) => {
      if (!map[task.fabricName]) map[task.fabricName] = [];
      map[task.fabricName].push(task);
    });
    return map;
  }, [displayedTasks]);

  const rollNames = useMemo(() => {
    const getMinRank = (rollName: string) => {
      const items = groupedByRoll[rollName] || [];
      const uncut = items.filter((t) => !t.isCut);
      const pool = uncut.length > 0 ? uncut : items;
      return pool.reduce((min, t) => Math.min(min, t.queueRank ?? 999), 999);
    };
    return Object.keys(groupedByRoll).sort((a, b) => {
      const aUrgent = groupedByRoll[a].some((t) => t.isUrgent && !t.isCut);
      const bUrgent = groupedByRoll[b].some((t) => t.isUrgent && !t.isCut);
      if (aUrgent && !bUrgent) return -1;
      if (!aUrgent && bUrgent) return 1;
      const rankDiff = getMinRank(a) - getMinRank(b);
      if (rankDiff !== 0) return rankDiff;
      return a.localeCompare(b);
    });
  }, [groupedByRoll]);

  useEffect(() => {
    if (
      isStateLoadedFromBas &&
      rollNames.length > 0 &&
      (!activeFabricName || !rollNames.includes(activeFabricName))
    ) {
      setActiveFabricName(rollNames[0]);
    }
  }, [isStateLoadedFromBas, rollNames, activeFabricName]);

  const currentRollName = activeFabricName || rollNames[0] || '';

  const liveStateRef = useRef<CutterLiveState>({
    tableId: activeTableId,
    activeRollName: currentRollName,
    taskStates: {},
    bufferedTaskIds: [],
    defects: [],
    edgeTrimLeftMm: 10,
    edgeTrimRightMm: 10,
    lastUpdated: new Date().toISOString(),
  });

  useEffect(() => {
    const currentBuffered: BufferedCutPiece[] = tableBufferedPieces[currentRollName] || [];
    liveStateRef.current = {
      ...liveStateRef.current,
      tableId: activeTableId,
      activeRollName: currentRollName,
      taskStates: cutTaskStates,
      bufferedTaskIds: currentBuffered.map((b) => b.taskId),
      bufferedPieces: currentBuffered,
      bufferedPiecesByRoll: tableBufferedPieces,
      defectsByRoll: tableDefects as any,
      customTaskOrder: customOrderIds,
      orderRollOverrides,
      taskRollOverrides,
      batchItems,
      pendingPlanRequest,
      pendingPartialSplitRequest,
      pendingRemnantAudits,
      cutterNotices,
      bufferedPiecesByFabric: tableBufferedPieces,
      edgeTrimLeftMm: effectiveSettings.edgeTrimMm || 10,
      edgeTrimRightMm: effectiveSettings.edgeTrimMm || 10,
      operatorName: currentSession.employee.name,
      savedLayouts: tableSavedLayouts,
      baselineMeters: tableBaselines,
    };
  }, [
    activeTableId,
    currentRollName,
    cutTaskStates,
    batchItems,
    effectiveSettings,
    currentSession.employee.name,
    tableSavedLayouts,
    tableBufferedPieces,
    tableDefects,
    tableBaselines,
    taskRollOverrides,
    customOrderIds,
    orderRollOverrides,
    pendingPlanRequest,
    pendingPartialSplitRequest,
    pendingRemnantAudits,
    cutterNotices,
  ]);

  const saveStateTimerRef = useRef<any>(null);

  const persistCutterStateToBas = useCallback(
    async (overrides?: Partial<CutterLiveState>) => {
      if (!activeTableId || !isStateLoadedFromBas) return;
      lastLocalSaveRef.current = Date.now();
      const currentDefects = (tableDefects[currentRollName] || []).map((d) => ({
        id: d.id,
        stripIndex: d.stripIndex,
        absoluteYMm: d.absoluteYMm ?? 0,
        xMm: d.xMm,
        yMm: d.yMm,
        widthMm: d.widthMm,
        heightMm: d.heightMm,
        reason: d.reason,
        isFullWidth: d.isFullWidth,
        strategy: d.strategy,
      }));

      const payload: CutterLiveState = {
        ...liveStateRef.current,
        tableId: activeTableId,
        activeRollName: currentRollName,
        defects: currentDefects,
        unlockedForRevision,
        lastUpdated: new Date().toISOString(),
        ...overrides,
      };
      liveStateRef.current = payload;

      if (saveStateTimerRef.current) {
        clearTimeout(saveStateTimerRef.current);
        saveStateTimerRef.current = null;
      }

      if (overrides) {
        try {
          await api.saveCutterLiveState(liveStateRef.current);
        } catch {}
        return;
      }

      saveStateTimerRef.current = setTimeout(() => {
        api.saveCutterLiveState(liveStateRef.current).catch(() => {});
      }, 150);
    },
    [activeTableId, isStateLoadedFromBas, currentRollName, tableDefects, unlockedForRevision]
  );

  const saveBatchItems = (
    items: Array<{
      taskId: string;
      orderId: string;
      orderNumber: string;
      productName: string;
      qty: number;
    }>
  ) => {
    setBatchItems(items);
    persistCutterStateToBas({ batchItems: items });
  };

  const currentFabricRolls = useMemo<RollStockItem[]>(() => {
    if (!currentRollName) return [];
    const groups = getMatchedStockGroups(currentRollName);
    const allShopRolls = groups.flatMap((g) =>
      (g.rolls || []).filter((r) => r.quantity > 0 && isWorkshopWarehouse(r.warehouse))
    );
    const seen = new Set<string>();
    return allShopRolls.filter((r) => {
      const key = r.seriesId || r.seriesName;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [currentRollName, getMatchedStockGroups]);

  const getRollId = (r: RollStockItem | null | undefined): string => {
    if (!r) return '';
    return r.seriesName || r.seriesId || (r as any).rollId || (r as any).id || '1';
  };

  const activePhysicalRoll = useMemo(() => {
    if (currentFabricRolls.length === 0) return null;
    if (selectedPhysicalRollId) {
      const found = currentFabricRolls.find((r) => getRollId(r) === selectedPhysicalRollId);
      if (found) return found;
    }
    return currentFabricRolls[0];
  }, [currentFabricRolls, selectedPhysicalRollId]);

  const activePhysicalRollId = getRollId(activePhysicalRoll);
  const activeRollStorageKey = useMemo(() => {
    if (!currentRollName) return '';
    return activePhysicalRollId
      ? `${currentRollName}__${activePhysicalRollId}`
      : currentRollName;
  }, [currentRollName, activePhysicalRollId]);

  const activeRollCapacityMm = activePhysicalRoll
    ? Math.round(activePhysicalRoll.quantity * 1000)
    : 30000;

  const fabricOrdersAllocation = useMemo<FabricOrderAllocationItem[]>(() => {
    if (!currentRollName) return [];
    const allTasksForFabric = displayedTasks.filter((t) => t.fabricName === currentRollName);
    const orderMap: Record<string, FabricCutTaskItem[]> = {};
    allTasksForFabric.forEach((t) => {
      if (!orderMap[t.orderId]) orderMap[t.orderId] = [];
      orderMap[t.orderId].push(t);
    });

    const rollWidth =
      customRollWidths[currentRollName] || activeTable?.defaultRollWidthMm || 2000;
    const rollRemainingMm: Record<string, number> = {};
    currentFabricRolls.forEach((r) => {
      rollRemainingMm[getRollId(r)] = Math.round(r.quantity * 1000);
    });

    const firstRollId = currentFabricRolls[0] ? getRollId(currentFabricRolls[0]) : 'default-roll';
    const secondRollId = currentFabricRolls[1] ? getRollId(currentFabricRolls[1]) : firstRollId;
    const targetActiveRoll = activePhysicalRollId || firstRollId;

    const savedRollStrips = tableSavedLayouts[activeRollStorageKey] || [];
    const savedRollTotalMm = savedRollStrips.reduce((sum, s) => sum + (s.heightMm || 0), 0);
    const taskIdsInSavedLayout = new Set<string>();
    savedRollStrips.forEach((s) => {
      (s.pieces || []).forEach((p: any) => {
        const tid = p.taskId || p.task?.id;
        if (tid) taskIdsInSavedLayout.add(tid);
      });
    });

    const activeRollTotalAvailableMm = rollRemainingMm[targetActiveRoll] ?? 0;
    const doesSavedLayoutFitInRoll =
      savedRollStrips.length > 0 && savedRollTotalMm <= activeRollTotalAvailableMm + 500;

    return Object.entries(orderMap).map(([ordId, items]) => {
      const sample = items[0];
      const uncutItemsOnPrimaryRoll = items.filter(
        (it) =>
          (!taskRollOverrides[it.id] || taskRollOverrides[it.id] === targetActiveRoll) &&
          !Boolean((it as any).isSubmittedToBas) &&
          !bafCutTaskIds.includes(it.id)
      );

      let estimatedLengthMm = 0;
      if (uncutItemsOnPrimaryRoll.length > 0) {
        if (
          savedRollStrips.length > 0 &&
          uncutItemsOnPrimaryRoll.some((it) => taskIdsInSavedLayout.has(it.id))
        ) {
          let exactMm = 0;
          savedRollStrips.forEach((s) => {
            const pcs = s.pieces || [];
            const myPcs = pcs.filter((p: any) =>
              uncutItemsOnPrimaryRoll.some((it) => it.id === (p.taskId || p.task?.id))
            );
            if (myPcs.length > 0) {
              exactMm += Math.round((s.heightMm || 0) * (myPcs.length / pcs.length));
            }
          });
          estimatedLengthMm = exactMm;
        } else {
          const usableW = Math.max(500, rollWidth - 20);
          let curW = 0;
          let curMaxH = 0;
          let simTotalH = 0;
          for (const it of uncutItemsOnPrimaryRoll) {
            const w = it.isRotated90 ? it.cutHeightMm : it.cutWidthMm;
            const h = it.isRotated90 ? it.cutWidthMm : it.cutHeightMm;
            if (curW > 0 && curW + w + 10 > usableW) {
              simTotalH += curMaxH;
              curW = 0;
              curMaxH = 0;
            }
            curW += w + 10;
            if (h > curMaxH) curMaxH = h;
          }
          simTotalH += curMaxH;
          estimatedLengthMm = simTotalH;
        }
      }

      const cutCountInOrder = items.filter(
        (it) => cutTaskStates[it.id]?.isCut || bafCutTaskIds.includes(it.id)
      ).length;
      const isPartiallyCut = cutCountInOrder > 0 && cutCountInOrder < items.length;
      const isOrderInSavedLayout = items.some((it) => taskIdsInSavedLayout.has(it.id));

      const rawOverride = orderRollOverrides[ordId];
      let assignedRollId = '';
      let hasPartialSplitConflict = false;

      if (rawOverride === 'shortage') {
        assignedRollId = 'shortage';
      } else if (rawOverride === 'current') {
        assignedRollId = firstRollId;
      } else if (rawOverride === 'next') {
        assignedRollId = currentFabricRolls.length > 1 ? secondRollId : 'shortage';
      } else if (rawOverride && currentFabricRolls.some((r) => getRollId(r) === rawOverride)) {
        assignedRollId = rawOverride;
      } else if (doesSavedLayoutFitInRoll && (isOrderInSavedLayout || cutCountInOrder > 0)) {
        assignedRollId = targetActiveRoll;
      } else {
        const fittingRoll = currentFabricRolls.find(
          (r) => (rollRemainingMm[getRollId(r)] ?? 0) + 500 >= estimatedLengthMm
        );
        if (fittingRoll) {
          assignedRollId = getRollId(fittingRoll);
        } else if (isPartiallyCut) {
          assignedRollId = targetActiveRoll;
          hasPartialSplitConflict = true;
        } else {
          assignedRollId = 'shortage';
        }
      }

      if (assignedRollId !== 'shortage' && rollRemainingMm[assignedRollId] !== undefined) {
        rollRemainingMm[assignedRollId] = Math.max(
          0,
          rollRemainingMm[assignedRollId] - estimatedLengthMm
        );
      }

      const isOnActiveRoll = assignedRollId === targetActiveRoll;

      return {
        orderId: ordId,
        orderNumber: sample.orderNumber,
        customerOrderNumber: sample.customerOrderNumber,
        customerRefNumber: sample.customerRefNumber,
        customerName: sample.customerName,
        items,
        cutCountInOrder,
        isPartiallyCut,
        hasPartialSplitConflict,
        estimatedLengthM: Number((estimatedLengthMm / 1000).toFixed(2)),
        isUrgent: sample.isUrgent,
        assignedRollId,
        assignment: isOnActiveRoll
          ? ('current' as const)
          : assignedRollId === 'shortage'
          ? ('shortage' as const)
          : ('next' as const),
        fitsInCurrent: isOnActiveRoll,
      };
    });
  }, [
    currentRollName,
    displayedTasks,
    customRollWidths,
    activeTable,
    orderRollOverrides,
    currentFabricRolls,
    activePhysicalRollId,
    activeRollStorageKey,
    tableSavedLayouts,
    cutTaskStates,
    bafCutTaskIds,
    taskRollOverrides,
  ]);

  const partialSplitConflicts = useMemo(
    () => fabricOrdersAllocation.filter((o) => o.hasPartialSplitConflict),
    [fabricOrdersAllocation]
  );

  const currentRollTasks = useMemo(() => {
    if (!currentRollName) return [];
    const targetRollId = activePhysicalRollId || 'default-roll';
    const orderRollMap: Record<string, string> = {};
    fabricOrdersAllocation.forEach((o) => {
      orderRollMap[o.orderId] = o.assignedRollId;
    });
    const allTasksForFabric = groupedByRoll[currentRollName] || [];
    return allTasksForFabric.filter((t) => {
      if (taskRollOverrides[t.id]) return taskRollOverrides[t.id] === targetRollId;
      return orderRollMap[t.orderId] === targetRollId;
    });
  }, [
    currentRollName,
    activePhysicalRollId,
    fabricOrdersAllocation,
    groupedByRoll,
    taskRollOverrides,
  ]);

  const totalAllocatedMeters = useMemo(() => {
    return fabricOrdersAllocation
      .filter((o) => o.assignedRollId === (activePhysicalRollId || 'default-roll'))
      .reduce((sum, o) => sum + o.estimatedLengthM, 0);
  }, [fabricOrdersAllocation, activePhysicalRollId]);

  const handleSendPartialSplitRequest = async (ord: FabricOrderAllocationItem) => {
    const missingMeters = Number(
      Math.max(
        0.2,
        ord.estimatedLengthM - (activeRollCapacityMm / 1000 - totalAllocatedMeters)
      ).toFixed(2)
    );
    const requestData: CutterPartialSplitRequest = {
      orderId: ord.orderId,
      orderNumber: ord.customerOrderNumber || ord.orderNumber,
      customerName: ord.customerName,
      fabricName: currentRollName,
      cutPiecesCount: ord.cutCountInOrder,
      totalPiecesCount: ord.items.length,
      missingMeters,
      currentRollId: activePhysicalRollId,
      requestedAt: new Date().toISOString(),
    };

    setPendingPartialSplitRequest(requestData);
    await persistCutterStateToBas({ pendingPartialSplitRequest: requestData });

    await api.sendStageEvent({
      orderId: ord.orderId,
      orderNumber: ord.orderNumber,
      stage: 'cutting_fabric',
      status: 'paused',
      statusName: 'На паузі',
      operator: currentSession.employee.name,
      workplace: activeTable?.name || 'Стіл розкрою',
      quantity: ord.cutCountInOrder,
      reason: `Брак метражу на рулоні #${activePhysicalRollId} (~${missingMeters} м).`,
    });

    if (onStatusChange) onStatusChange(ord.orderId, 'На паузі');
    alert(`🚨 Запит щодо замовлення #${ord.customerOrderNumber || ord.orderNumber} надіслано диспетчеру!`);
  };

  const handleAssignOrderToRoll = (orderId: string, targetRollId: string) => {
    setOrderRollOverrides((prev) => {
      const updated = { ...prev, [orderId]: targetRollId };
      persistCutterStateToBas({ orderRollOverrides: updated });
      return updated;
    });
    setTaskRollOverrides((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((tid) => {
        if (tid.startsWith(`${orderId}-`)) delete next[tid];
      });
      persistCutterStateToBas({ taskRollOverrides: next });
      return next;
    });
  };

  const handleAssignTasksToRoll = (
    taskIds: string[],
    targetRollId: string,
    switchToRoll: boolean = false
  ) => {
    if (!taskIds || taskIds.length === 0 || !targetRollId) return;
    const movingSet = new Set(taskIds);
    const updatedTaskOverrides = { ...taskRollOverrides };
    taskIds.forEach((id) => {
      updatedTaskOverrides[id] = targetRollId;
    });
    setTaskRollOverrides(updatedTaskOverrides);

    const currentBuffered = tableBufferedPieces[activeRollStorageKey] || [];
    const remainingBuffered = currentBuffered.filter((bp) => !movingSet.has(bp.taskId));
    const updatedBufferedMap = {
      ...tableBufferedPieces,
      [activeRollStorageKey]: remainingBuffered,
    };
    setTableBufferedPieces(updatedBufferedMap);

    const targetStorageKey = currentRollName
      ? `${currentRollName}__${targetRollId}`
      : targetRollId;
    const updatedLayouts = { ...tableSavedLayouts };

    if (updatedLayouts[activeRollStorageKey]) {
      const cleanedStrips = updatedLayouts[activeRollStorageKey]
        .map((strip) => ({
          ...strip,
          pieces: (strip.pieces || []).filter(
            (p: any) => !movingSet.has(p.taskId || p.task?.id)
          ),
        }))
        .filter(
          (strip) =>
            strip.pieces.length > 0 || strip.isTechnical || strip.isTechnicalDefectStrip
        );

      if (cleanedStrips.length > 0) {
        updatedLayouts[activeRollStorageKey] = cleanedStrips;
      } else {
        delete updatedLayouts[activeRollStorageKey];
      }
    }
    delete updatedLayouts[targetStorageKey];
    setTableSavedLayouts(updatedLayouts);

    persistCutterStateToBas({
      taskRollOverrides: updatedTaskOverrides,
      bufferedPieces: remainingBuffered,
      bufferedPiecesByRoll: updatedBufferedMap,
      bufferedTaskIds: remainingBuffered.map((p) => p.taskId),
      savedLayouts: updatedLayouts,
    });

    if (switchToRoll) {
      setSelectedPhysicalRollId(targetRollId);
    }
  };

  const handleReportShortageToBas = async (orderId: string, missingMeters: number) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order) return;
    await api.sendStageEvent({
      orderId: order.id,
      orderNumber: order.number,
      stage: 'cutting_fabric',
      status: 'shortage_fabric' as any,
      statusName: 'Очікує матеріали',
      operator: currentSession.employee.name,
      workplace: activeTable?.name || 'Стіл розкрою',
      quantity: missingMeters,
      reason: `Дефіцит тканини ${currentRollName}: ${missingMeters.toFixed(2)} м`,
    });
    handleAssignOrderToRoll(orderId, 'shortage');
  };

  const handleRequestTransferToBas = async (orderId: string, neededMeters: number) => {
    const order = orders.find((o) => o.id === orderId);
    if (!order) return;
    await api.sendStageEvent({
      orderId: order.id,
      orderNumber: order.number,
      stage: 'cutting_fabric',
      status: 'request_transfer' as any,
      statusName: 'Очікує матеріали',
      operator: currentSession.employee.name,
      workplace: activeTable?.name || 'Стіл розкрою',
      quantity: neededMeters,
      reason: `Потрібен довіз з основного складу: ${neededMeters.toFixed(2)} м (${currentRollName})`,
    });
    handleAssignOrderToRoll(orderId, 'shortage');
  };

  const getResolvedRollWidth = (fabricName: string): number =>
    customRollWidths[fabricName] || activeTable?.defaultRollWidthMm || 2000;

  const handleRollWidthChange = (fabricName: string, newWidth: number) => {
    setCustomRollWidths((prev) => ({ ...prev, [fabricName]: newWidth }));
  };

  const handleTasksReordered = (reorderedTasks: FabricCutTaskItem[]) => {
    const reorderedIds = Array.from(new Set(reorderedTasks.map((t) => t.id)));
    const reorderedSet = new Set(reorderedIds);
    // Зберігаємо порядок інших тканин/рулонів, замінюючи лише позиції поточного списку
    const othersPreserved = customOrderIds.filter((id) => !reorderedSet.has(id));
    const mergedIds = [...reorderedIds, ...othersPreserved];
    setCustomOrderIds(mergedIds);
    persistCutterStateToBas({ customTaskOrder: mergedIds });
  };

  const handleResetRollTaskOrder = () => {
    const currentRollTaskIds = new Set(currentRollTasks.map((t) => t.id));
    const remainingIds = customOrderIds.filter((id) => !currentRollTaskIds.has(id));
    setCustomOrderIds(remainingIds);
    persistCutterStateToBas({ customTaskOrder: remainingIds });
  };

  const handleApplyBatchRotations = (rotations: Record<string, boolean>) => {
    const entries = Object.entries(rotations);
    if (entries.length === 0) return;
    setCutTaskStates((prev) => {
      const updated = { ...prev };
      entries.forEach(([taskId, isRotated]) => {
        const cur = updated[taskId] || { isCut: false, isRotated: false };
        updated[taskId] = { ...cur, isRotated: Boolean(isRotated) };
      });
      persistCutterStateToBas({ taskStates: updated });
      return updated;
    });
  };

  const isCurrentRollInWorkshop =
    currentFabricRolls.some((r) => r.quantity > 0) ||
    isFabricInWorkshop(currentRollName || '');
  const isCardReadOnly = !isCurrentRollInWorkshop;

  const handleToggleRotate = (taskId: string) => {
    const task = displayedTasks.find((t) => t.id === taskId);
    if (!task) return;
    if (!task.allowRotation) {
      alert(
        '🚫 Поворот цієї тканини на 90° заборонено технологічним регламентом папки (напрям візерунка / нитки)!'
      );
      return;
    }
    setCutTaskStates((prev) => {
      const current = prev[taskId] || { isCut: false, isRotated: false };
      const updated = {
        ...prev,
        [taskId]: { ...current, isRotated: !current.isRotated },
      };
      persistCutterStateToBas({ taskStates: updated });
      return updated;
    });
  };

  const handleToggleCut = (taskId: string) => {
    const task = displayedTasks.find((t) => t.id === taskId);
    if (!task) return;
    if (!isFabricInWorkshop(task.fabricName)) {
      alert('🚫 Дія заблокована: ця тканина відсутня на складі цеху!');
      return;
    }

    const parentOrder = orders.find((o) => o.id === task.orderId);
    if (parentOrder && queueConfig.strictQueueEnforcement) {
      const queueCheck = canTakeOrderInWork(parentOrder, sortedOrders, true);
      if (!queueCheck.allowed) {
        setQueueBlockedNotice(
          `Порушення черги! Спочатку виконайте термінове замовлення #${queueCheck.blockingOrderNumber}.`
        );
        return;
      }
    }
    setQueueBlockedNotice(null);

    setCutTaskStates((prev) => {
      const current = prev[taskId] || { isCut: false, isRotated: false };
      const nextCutState = !current.isCut;
      const updated = {
        ...prev,
        [taskId]: { ...current, isCut: nextCutState },
      };

      if (nextCutState) {
        saveBatchItems([
          ...batchItems.filter((b) => b.taskId !== taskId),
          {
            taskId,
            orderId: task.orderId,
            orderNumber: task.orderNumber,
            productName: task.productName,
            qty: 1,
          },
        ]);
        setRecentlyCutTaskId(taskId);
        setCutEventToken((n) => n + 1);
      } else {
        saveBatchItems(batchItems.filter((b) => b.taskId !== taskId));
      }

      persistCutterStateToBas({ taskStates: updated });

      if (nextCutState && taskId.startsWith('recut-') && parentOrder) {
        api
          .sendStageEvent({
            orderId: parentOrder.id,
            orderNumber: parentOrder.number,
            resolvedRecutId: taskId,
            stage: 'cutting_fabric',
            status: 'completed',
            statusName: parentOrder.status,
            operator: currentSession.employee.name,
            workplace: activeTable?.name || 'Стіл 2D-розкрою',
            quantity: 1,
            reason: `✅ Переріз 2D-полотна виконано (${task.fabricName}).`,
          })
          .catch(() => {});
      }

      return updated;
    });
  };

  const executeTransferWithPackaging = async (
    items: typeof batchItems,
    packaging: ConsumedPackagingItem[]
  ) => {
    setIsSubmittingBatch(true);
    try {
      const orderIds = Array.from(new Set(items.map((b) => b.orderId)));
      for (const ordId of orderIds) {
        const orderTasks = items.filter((b) => b.orderId === ordId);
        const orderNum = orderTasks[0].orderNumber;
        const totalQty = orderTasks.reduce((acc, i) => acc + i.qty, 0);
        const parentOrd = orders.find((o) => o.id === ordId);
        const tableOrderTasks = tasksForThisTable.filter((t) => t.orderId === ordId);

        const isEveryPieceCutInOrder =
          tableOrderTasks.length > 0 &&
          tableOrderTasks.every((t) =>
            Boolean(cutTaskStates[t.id]?.isCut || bafCutTaskIds.includes(t.id))
          );

        const nextStepInfo = parentOrd
          ? resolveNextStepStatusAfter(
              parentOrd,
              currentStepConfig?.id || activeTableId,
              settings
            )
          : { nextStatusName: 'Виконано', isFinal: true, completedStepId: undefined };

        const dynamicStatus = isEveryPieceCutInOrder
          ? nextStepInfo.nextStatusName
          : parentOrd?.status || `В роботі: ${activeTable?.name || '2D-Розкрій'}`;

        await api.sendStageEvent({
          orderId: ordId,
          orderNumber: orderNum,
          stepId: isEveryPieceCutInOrder
            ? nextStepInfo.completedStepId || currentStepConfig?.id
            : undefined,
          stage: 'cutting_fabric',
          status: isEveryPieceCutInOrder ? 'completed' : 'transferred',
          statusName: dynamicStatus,
          operator: currentSession.employee.name,
          workplace: activeTable?.name || 'Стіл розкрою',
          quantity: totalQty,
          reason: `Здано пачку 2D (${totalQty} шт) зі столу "${activeTable?.name}".`,
          consumedPackaging: packaging,
        });

        if (isEveryPieceCutInOrder) {
          onOrderReady(
            ordId,
            'fabric',
            nextStepInfo.completedStepId || currentStepConfig?.id || activeTableId
          );
        }
      }
      saveBatchItems([]);
      setIsPackagingModalOpen(false);
      alert('✅ Пачку передано на наступний етап маршруту!');
    } catch (err: any) {
      alert(`Помилка реєстрації передачі пачки в BAS: ${err.message || String(err)}`);
    } finally {
      setIsSubmittingBatch(false);
    }
  };

  const packagingStepForBatch = useMemo<RouteStepConfig | null>(() => {
    const sampleOrderId = pendingTransferItems[0]?.orderId || batchItems[0]?.orderId;
    const sampleOrd = orders.find((o) => o.id === sampleOrderId);
    const repairInfo = sampleOrd
      ? analyzeRepairOrder(sampleOrd, settings, catalogItems)
      : null;
    const route = sampleOrd
      ? resolveProductRoute(
          sampleOrd.products?.[0],
          settings,
          catalogItems,
          undefined,
          repairInfo?.isRepair
        )
      : null;

    const stepWithPack =
      route?.steps?.find(
        (s) =>
          isStepAssignedToTable(s, activeTableId) &&
          (s.hasPackaging || s.operationType === 'packaging')
      ) ||
      workstationSteps.find(
        (ws) => ws.step.hasPackaging || ws.step.operationType === 'packaging'
      )?.step ||
      currentStepConfig;

    if (stepWithPack && (stepWithPack.hasPackaging || stepWithPack.operationType === 'packaging')) {
      return stepWithPack;
    }
    if (activeTable?.hasPackaging) {
      return {
        ...(currentStepConfig || {
          id: `pack-${activeTableId}`,
          stepNumber: 1,
          name: activeTable.name,
          operationType: 'packaging',
          workstationId: activeTableId,
          isParallel: false,
          dependsOnStepIds: [],
        }),
        hasPackaging: true,
        packagingMode: currentStepConfig?.packagingMode || 'standard',
      };
    }
    return currentStepConfig;
  }, [
    pendingTransferItems,
    batchItems,
    orders,
    settings,
    catalogItems,
    activeTableId,
    workstationSteps,
    currentStepConfig,
    activeTable,
  ]);

  const handleTransferBatchToAssembly = async () => {
    if (batchItems.length === 0) return;
    const quarantinedOrderIds = new Set(quarantineOrders.map((o) => o.id));
    const itemsToTransfer = batchItems.filter((b) => !quarantinedOrderIds.has(b.orderId));
    if (itemsToTransfer.length === 0) return;

    const requiresPackaging = Boolean(
      packagingStepForBatch?.hasPackaging ||
        packagingStepForBatch?.operationType === 'packaging' ||
        activeTable?.hasPackaging
    );

    if (requiresPackaging && packagingStepForBatch) {
      setPendingTransferItems(itemsToTransfer);
      setIsPackagingModalOpen(true);
      return;
    }
    await executeTransferWithPackaging(itemsToTransfer, []);
  };

  const handleConfirmDefect = async () => {
    if (!defectModalTask) return;
    const parentOrder = orders.find((o) => o.id === defectModalTask.orderId);
    await api.sendStageEvent({
      orderId: defectModalTask.orderId,
      orderNumber: defectModalTask.orderNumber,
      itemId: defectModalTask.id,
      stage: 'cutting_fabric',
      status: 'defect',
      statusName: parentOrder?.status || 'На паузі',
      operator: currentSession.employee.name,
      workplace: activeTable?.name || 'Стіл розкрою',
      quantity: 1,
      reason: defectComment,
    });
    onSendDefectReport(defectModalTask.orderId, defectComment);
    setDefectModalTask(null);
  };

  const activeRollsCount = new Set(activeTasks.map((t) => t.fabricName)).size;
  const shortageRollsCount = new Set(shortageTasks.map((t) => t.fabricName)).size;

  const maxBatchProductWidth = useMemo(() => {
    if (pendingTransferItems.length === 0) return 1000;
    return Math.max(
      ...pendingTransferItems.map((item) => {
        const task = displayedTasks.find((t) => t.id === item.taskId);
        return task?.cutWidthMm || task?.orderWidthMm || 1000;
      })
    );
  }, [pendingTransferItems, displayedTasks]);

  const queueStripEl = (
    <ProductionQueueStrip
      tableId={activeTableId}
      employeeId={currentSession.employee.id}
      tableOrders={tableOrders}
      workstationTitle={`Розкладка 2D (${activeTable?.name || 'Стіл'})`}
      activeRollName={currentRollName}
      recentlyCutTaskId={recentlyCutTaskId}
      cutEventToken={cutEventToken}
    />
  );

  return (
    <div
      style={{
        backgroundColor: layout.globalBgColor || undefined,
        color: layout.globalTextColor || undefined,
      }}
      className={layout.compactMode ? 'space-y-1.5' : 'space-y-2.5'}
    >
      {queueBlockedNotice && (
        <div className="p-3 bg-rose-950/80 border border-rose-500/80 rounded-2xl text-xs font-bold text-rose-200">
          ⚠️ {queueBlockedNotice}
        </div>
      )}

      <WorkspaceGridCanvas
        tableId={activeTableId}
        employeeId={currentSession.employee.id}
        widgets={[
          {
            id: 'queue_strip',
            title: '📏 Панель черги 2D',
            defaultOrder:
              (layout.queueDockPosition || layout.queueStripPosition) === 'bottom' ? 90 : 1,
            defaultColSpan: 24,
            content: queueStripEl,
          },
          {
            id: 'repair_panel',
            title: '🔧 Панель розбірки та дефектовки ремонтів',
            defaultOrder: 2,
            defaultColSpan: 24,
            content: (
              <RepairDisassemblyPanel
                orders={sortedOrders}
                workstationId={activeTable?.id || 'table-1'}
                workstationName={activeTable?.name || 'Стіл розкрою'}
                operatorName={currentSession.employee.name}
                acceptsDisassembly={Boolean(
                  activeTable?.acceptsRepairDisassembly ||
                    workstationSteps.some((ws) => ws.step.acceptsRepairDisassembly)
                )}
                onOrderUpdated={() => {
                  loadCutterStock(true);
                  if (onRefreshOrders) onRefreshOrders();
                }}
              />
            ),
          },
          {
            id: 'alerts',
            title: '🚨 Сповіщення столу та конфлікти рулону',
            defaultOrder: 3,
            defaultColSpan: 24,
            content: (
              <CutterAlertsBar
                cutterNotices={cutterNotices}
                partialSplitConflicts={partialSplitConflicts}
                pendingPartialSplitRequest={pendingPartialSplitRequest}
                onSelectPhysicalRoll={(rId) => setSelectedPhysicalRollId(rId)}
                onDismissNotice={(noticeId) => {
                  const nextNotices = cutterNotices.filter((n) => n.id !== noticeId);
                  setCutterNotices(nextNotices);
                  persistCutterStateToBas({ cutterNotices: nextNotices });
                }}
                onSendPartialSplitRequest={handleSendPartialSplitRequest}
              />
            ),
          },
          {
            id: 'main_canvas',
            title: '✂️ Стіл 2D-розкрою рулону та буфер',
            defaultOrder: 4,
            defaultColSpan: 24,
            content:
              rollNames.length === 0 ? (
                <div className="py-16 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-500 text-sm">
                  {queueMode === 'active'
                    ? `Усі наявні в цеху тканини для столу "${activeTable?.name}" порізано.`
                    : 'Усі тканини для цього столу є в наявності в цеху.'}
                </div>
              ) : !isStateLoadedFromBas ? (
                <div className="py-16 text-center bg-slate-900/60 rounded-3xl border border-slate-800 text-slate-400">
                  ⏳ Синхронізація плану та розкладки з BAS...
                </div>
              ) : currentRollName ? (
                <FabricRollCuttingCard
                  tableId={activeTableId}
                  fabricName={currentRollName}
                  tasks={currentRollTasks}
                  rollWidthMm={getResolvedRollWidth(currentRollName)}
                  settings={effectiveSettings}
                  tableAutoToleranceMeters={activeTable?.maxAutoDeviationMeters ?? 1.0}
                  allowStripHeightAdjust={Boolean(
                    activeTable?.isZebraTable ?? currentStepConfig?.isZebra
                  )}
                  maxStripIncreaseMm={activeTable?.maxStripIncreaseMm ?? 150}
                  maxStripDecreaseMm={activeTable?.maxStripDecreaseMm ?? 50}
                  isRevisionUnlocked={Boolean(
                    unlockedForRevision[activeRollStorageKey] ||
                      unlockedForRevision[currentRollName]
                  )}
                  hasPendingPlanRequest={Boolean(
                    pendingPlanRequest && pendingPlanRequest.fabricName === currentRollName
                  )}
                  isReadOnly={isCardReadOnly}
                  availableRolls={currentFabricRolls}
                  selectedRollId={activePhysicalRollId}
                  onSelectRoll={(rollId) => setSelectedPhysicalRollId(rollId)}
                  savedLayout={tableSavedLayouts[activeRollStorageKey] || null}
                  savedBaseline={tableBaselines[activeRollStorageKey] || 0}
                  savedDefects={tableDefects[activeRollStorageKey] || []}
                  bufferedPieces={tableBufferedPieces[activeRollStorageKey] || []}
                  strictQueueOrder={activeTable?.queueExecutionMode !== 'optimize'}
                  leftTopSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      {!isTableLockedForOperator && tables2D.length > 1 && (
                        <select
                          value={activeTable?.id || ''}
                          onChange={(e) => handleTableChange(e.target.value)}
                          className="min-h-[42px] bg-slate-950 border border-slate-700 text-sky-400 font-bold text-xs sm:text-sm rounded-xl px-3 py-1.5 focus:outline-none cursor-pointer"
                        >
                          {tables2D.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      )}

                      <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800 gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setQueueMode('active');
                            setActiveFabricName('');
                          }}
                          className={`min-h-[42px] py-1.5 px-3 rounded-lg text-xs sm:text-sm font-bold cursor-pointer ${
                            queueMode === 'active'
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          🟢 Активні ({activeRollsCount}/{activeTasks.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setQueueMode('shortage');
                            setActiveFabricName('');
                          }}
                          className={`min-h-[42px] py-1.5 px-3 rounded-lg text-xs sm:text-sm font-bold cursor-pointer ${
                            queueMode === 'shortage'
                              ? 'bg-amber-600 text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          ⏳ Дефіцит ({shortageRollsCount})
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5 overflow-x-auto touch-pan-x max-w-full pb-0.5">
                        {rollNames.map((name) => {
                          const count = groupedByRoll[name].length;
                          const cDone = groupedByRoll[name].filter((t) => t.isCut).length;
                          const isAct = name === currentRollName;
                          const hasUrg = groupedByRoll[name].some((t) => t.isUrgent);
                          return (
                            <button
                              key={name}
                              type="button"
                              onClick={() => {
                                setActiveFabricName(name);
                                setSelectedPhysicalRollId('');
                              }}
                              className={`min-h-[42px] px-3 py-1.5 rounded-xl border font-black text-xs sm:text-sm flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 ${
                                hasUrg
                                  ? 'bg-gradient-to-r from-red-600 to-amber-500 border-amber-300 text-white'
                                  : isAct
                                  ? 'bg-sky-600 border-sky-400 text-white shadow'
                                  : 'bg-slate-950 border-slate-800 text-slate-200 hover:text-white'
                              }`}
                            >
                              <span>
                                {hasUrg ? '🔥 ' : '🧵 '}
                                {name}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-black/40 font-mono text-xs">
                                {cDone}/{count}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  }
                  leftBottomSlot={
                    <CutterRollOrdersAllocationStrip
                      activePhysicalRollId={activePhysicalRollId}
                      activeRollCapacityMm={activeRollCapacityMm}
                      totalAllocatedMeters={totalAllocatedMeters}
                      fabricOrdersAllocation={fabricOrdersAllocation}
                      currentFabricRolls={currentFabricRolls}
                      matchedGroups={getMatchedStockGroups(currentRollName || '')}
                      getRollId={getRollId}
                      onAssignOrderToRoll={handleAssignOrderToRoll}
                      onRequestTransferToBas={handleRequestTransferToBas}
                      onReportShortageToBas={handleReportShortageToBas}
                    />
                  }
                  rightTopSlot={
                    <div className="flex flex-wrap items-center gap-2 bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800">
                      <span className="text-xs sm:text-sm text-slate-200 font-bold">
                        Під столом: <b className="text-amber-400 font-mono">{batchItems.length} шт</b>
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsStackModalOpen(true)}
                        className="min-h-[42px] px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-sky-300 rounded-xl text-xs sm:text-sm font-bold border border-slate-700 cursor-pointer"
                      >
                        👁️ Пачка
                      </button>
                      <button
                        type="button"
                        onClick={handleTransferBatchToAssembly}
                        disabled={batchItems.length === 0 || isSubmittingBatch}
                        className="min-h-[44px] px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-30 text-white rounded-xl text-xs sm:text-sm font-black cursor-pointer dunes-scaled-btn"
                      >
                        📦 {isSubmittingBatch ? '...' : 'Здати на збірку'}
                      </button>
                    </div>
                  }
                  onActSubmitted={() => loadCutterStock(true)}
                  onSaveBufferedPieces={(pieces) => {
                    const updatedMap = {
                      ...tableBufferedPieces,
                      [activeRollStorageKey]: pieces,
                    };
                    setTableBufferedPieces(updatedMap);
                    persistCutterStateToBas({
                      bufferedPieces: pieces,
                      bufferedPiecesByRoll: updatedMap,
                      bufferedTaskIds: pieces.map((p) => p.taskId),
                    });
                  }}
                  onMoveTasksToNextRoll={handleAssignTasksToRoll}
                  onStatusChange={onStatusChange}
                  onClearRevision={() => {
                    const updatedRevision = { ...unlockedForRevision };
                    delete updatedRevision[activeRollStorageKey];
                    delete updatedRevision[currentRollName];
                    setUnlockedForRevision(updatedRevision);
                    persistCutterStateToBas({ unlockedForRevision: updatedRevision });
                  }}
                  onRequestDefectUnlock={async () => {
                    const sampleTask = currentRollTasks[0];
                    const planRequest: CutterLivePlanRequest = {
                      tableId: activeTableId,
                      tableName: activeTable?.name || 'Стіл розкрою',
                      fabricName: currentRollName,
                      rollStorageKey: activeRollStorageKey,
                      currentRollId: activePhysicalRollId,
                      orderNumber:
                        sampleTask?.customerOrderNumber || sampleTask?.orderNumber || 'Цех',
                      customerName: sampleTask?.customerName,
                      currentBaseline: tableBaselines[activeRollStorageKey] || 0,
                      requestedMeters: 0,
                      overrunMeters: 0,
                      reason: 'Виявлено брак тканини на рулоні (запит на перерахунок плану)',
                      requestedAt: new Date().toISOString(),
                    };
                    setPendingPlanRequest(planRequest);
                    await persistCutterStateToBas({ pendingPlanRequest: planRequest });
                  }}
                  onRequestPlanChange={async (
                    requestedMeters,
                    overrunMeters,
                    reason,
                    comment,
                    overflowOrders,
                    fittingMeters
                  ) => {
                    const sampleTask = currentRollTasks[0];
                    const reasonText =
                      typeof reason === 'string'
                        ? reason
                        : reason?.name || 'Перевитрата метражу';
                    const nextShopRoll = currentFabricRolls.find(
                      (r) => getRollId(r) !== activePhysicalRollId
                    );
                    const planRequest: CutterLivePlanRequest = {
                      tableId: activeTableId,
                      tableName: activeTable?.name || 'Стіл розкрою',
                      fabricName: currentRollName,
                      rollStorageKey: activeRollStorageKey,
                      currentRollId: activePhysicalRollId,
                      nextRollId: nextShopRoll ? getRollId(nextShopRoll) : undefined,
                      orderNumber:
                        sampleTask?.customerOrderNumber || sampleTask?.orderNumber || 'Цех',
                      customerName: sampleTask?.customerName,
                      currentBaseline: tableBaselines[activeRollStorageKey] || 0,
                      requestedMeters,
                      fittingMeters: fittingMeters ?? requestedMeters,
                      overrunMeters,
                      reason: reasonText,
                      comment,
                      overflowOrders: overflowOrders || [],
                      requestedAt: new Date().toISOString(),
                    };
                    setPendingPlanRequest(planRequest);
                    setPendingPartialSplitRequest(null);
                    await persistCutterStateToBas({
                      pendingPlanRequest: planRequest,
                      pendingPartialSplitRequest: null,
                    });
                  }}
                  onSaveDefects={(_fabric: string, defs: FabricDefectZone[]) => {
                    const updatedDefsMap = { ...tableDefects, [activeRollStorageKey]: defs };
                    setTableDefects(updatedDefsMap);
                    persistCutterStateToBas({ defectsByRoll: updatedDefsMap as any });
                  }}
                  onSaveLayout={(_fabric, layoutData) => {
                    const updatedLayouts = { ...tableSavedLayouts };
                    if (!layoutData || layoutData.length === 0) {
                      delete updatedLayouts[activeRollStorageKey];
                    } else {
                      updatedLayouts[activeRollStorageKey] = layoutData;
                    }
                    setTableSavedLayouts(updatedLayouts);
                    persistCutterStateToBas({ savedLayouts: updatedLayouts });
                  }}
                  onSaveBaseline={(_fabric, meters) => {
                    const updatedBaselines = {
                      ...tableBaselines,
                      [activeRollStorageKey]: meters,
                    };
                    const updatedRevision = { ...unlockedForRevision };
                    delete updatedRevision[activeRollStorageKey];
                    delete updatedRevision[currentRollName];

                    const currentTableOrderIds = Array.from(
                      new Set([...lockedOrderQueueIds, ...tableOrders.map((o) => o.id)])
                    );
                    const currentTaskOrderIds = Array.from(
                      new Set([...customOrderIds, ...currentRollTasks.map((t) => t.id)])
                    );

                    setLockedOrderQueueIds(currentTableOrderIds);
                    setCustomOrderIds(currentTaskOrderIds);
                    setTableBaselines(updatedBaselines);
                    setUnlockedForRevision(updatedRevision);
                    setPendingPlanRequest(null);

                    persistCutterStateToBas({
                      lockedOrderQueueIds: currentTableOrderIds,
                      customTaskOrder: currentTaskOrderIds,
                      baselineMeters: updatedBaselines,
                      unlockedForRevision: updatedRevision,
                      pendingPlanRequest: null,
                    });
                  }}
                  onSaveRemnantAudit={async (auditItem) => {
                    const updated = [...pendingRemnantAudits, auditItem];
                    setPendingRemnantAudits(updated);
                    await persistCutterStateToBas({ pendingRemnantAudits: updated });
                  }}
                  onRollWidthChange={(newWidth) =>
                    handleRollWidthChange(currentRollName, newWidth)
                  }
                  onToggleCut={handleToggleCut}
                  onToggleRotate={handleToggleRotate}
                  onApplyRotations={handleApplyBatchRotations}
                  onTasksReordered={handleTasksReordered}
                  onResetTaskOrder={handleResetRollTaskOrder}
                  onReportDefect={(task) => setDefectModalTask(task)}
                />
              ) : null,
          },
        ]}
      />

      <BatchStackModal
        isOpen={isStackModalOpen}
        onClose={() => setIsStackModalOpen(false)}
        items={batchItems.map((b) => {
          const parentTask = displayedTasks.find((t) => t.id === b.taskId);
          return {
            ...b,
            customerOrderNumber: parentTask?.customerOrderNumber,
            customerName: parentTask?.customerName,
            queueRank: (parentTask as any)?.queueRank || 999,
            prevOrderNumber: (parentTask as any)?.prevOrderNumber,
            customerRefNumber: parentTask?.customerRefNumber,
            cutWidthMm: parentTask?.cutWidthMm,
            cutHeightMm: parentTask?.cutHeightMm,
          };
        })}
        onTransfer={() => {
          setIsStackModalOpen(false);
          handleTransferBatchToAssembly();
        }}
        isSubmitting={isSubmittingBatch}
      />

      {defectModalTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-white">
              ⚠️ Фіксація браку полотна (Реєстрація в BAS)
            </h3>
            <select
              value={defectComment}
              onChange={(e) => setDefectComment(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-white"
            >
              <option value="Брак полотна при розкрої (затяжка/плями)">
                ❌ Брак тканини (затяжка / плями)
              </option>
              <option value="Помилка розміру (людський фактор)">
                ✂️ Помилка розміру відрізу
              </option>
              <option value="Пошкодження при перенесенні">
                📦 Механічне пошкодження
              </option>
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDefectModalTask(null)}
                className="px-3 py-1.5 bg-slate-800 text-slate-300 rounded-lg text-xs cursor-pointer"
              >
                Скасувати
              </button>
              <button
                type="button"
                onClick={handleConfirmDefect}
                className="px-4 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-bold cursor-pointer"
              >
                Зафіксувати в BAS
              </button>
            </div>
          </div>
        </div>
      )}

      <QuickPackagingModal
        isOpen={isPackagingModalOpen}
        onClose={() => setIsPackagingModalOpen(false)}
        stepConfig={packagingStepForBatch}
        tableConfig={activeTable}
        orderNumber={pendingTransferItems[0]?.orderNumber || 'Пачка'}
        maxProductWidthMm={maxBatchProductWidth}
        productDimensions={pendingTransferItems.map((item) => {
          const task = displayedTasks.find((t) => t.id === item.taskId);
          return {
            orderNumber: item.orderNumber,
            productName: item.productName,
            widthMm: task?.orderWidthMm || task?.cutWidthMm || 1000,
            quantity: item.qty || 1,
          };
        })}
        catalogItems={catalogItems}
        onConfirm={(packaging: ConsumedPackagingItem[]) =>
          executeTransferWithPackaging(pendingTransferItems, packaging)
        }
      />
    </div>
  );
};