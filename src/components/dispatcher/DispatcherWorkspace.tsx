import React, { useState, useEffect, useMemo, useRef } from 'react';
import { WorkspaceGridCanvas } from '../settings/WorkspaceGridCanvas';
import { getPrimaryOrderNumber } from '../../utils/orderNumberHelper';
import type {
  ProductionOrder,
  UserRole,
  LaunchScope,
  StockItem,
  GroupedMaterialStock,
  RollStockItem,
  CutterPartialSplitRequest,
} from '../../types/domain';
import { api } from '../../api/client';
import { DispatcherQueue } from './DispatcherQueue';
import { DispatcherAlertsCenter } from './DispatcherAlertsCenter';
import {
  AssemblyQueueDrawer,
  ProductionQueueStrip,
  type EnrichedDrawerOrder,
} from '../cutter/AssemblyQueueDrawer';
import { BatchAllocationModal } from './BatchAllocationModal';
import { CommunicationHubModal } from '../chat/CommunicationHubModal';
import { ProductionCompletionModal } from './ProductionCompletionModal';
import { OrderHistoryModal } from './OrderHistoryModal';
import { ActiveOrdersMaterialsModal } from './ActiveOrdersMaterialsModal';
import { QueueSettingsModal } from './QueueSettingsModal';
import type { AuthSession } from '../../types/auth';
import {
  parseFabricFromVariant,
  getCachedCatalogItems,
  getTechnologySettings,
  resolveOrderRouteStepStatus,
  isMaterialChangeForFabric,
} from '../../utils/fabricParser';
import {
  extractProduct2DFabrics,
  build2DTaskId,
  getExpected2DTaskIdsForCurtain,
} from '../../utils/multiFabricExtractor';
import { areAllRouteStepsCompleted } from '../../utils/routeEngine';
import { WarehouseView } from '../warehouse/WarehouseView';
import {
  loadQueueConfig,
  sortOrderQueue,
  applyAutoUrgentEscalation,
  type MultiLevelQueueConfig,
} from '../../utils/orderQueueManager';
import { useWorkstationUILayout } from '../../utils/uiLayoutManager';

interface DispatcherWorkspaceProps {
  orders: ProductionOrder[];
  role: UserRole;
  session?: AuthSession;
  activeDepartmentId?: string;
  onStatusChange: (orderId: string, newStatus: ProductionOrder['status']) => void;
  onMovePriority: (orderId: string, direction: 'top' | 'up' | 'down') => void;
  onToggleUrgent?: (orderId: string) => void;
  onCancelDuplicateInBas: (orderId: string, orderNumber: string) => void;
  onLaunchBatch: (selectedOrderIds: string[], scope: LaunchScope) => Promise<void>;
  onSendMessage?: (orderId: string, messageText: string, pauseReason?: string) => void;
  onOrdersUpdated?: (updatedOrders: ProductionOrder[]) => void;
}

const isWorkshopWarehouse = (wh?: string): boolean => {
  if (!wh) return false;
  const targetWh = (
    getTechnologySettings().productionWarehouse ||
    localStorage.getItem('dunes_production_warehouse') ||
    ''
  )
    .trim()
    .toLowerCase();
  const w = wh.toLowerCase().trim();
  if (targetWh && w === targetWh) return true;
  return w.includes('виробництв') || w.includes('цех');
};

const isFabricInWorkshop = (
  fabricName: string,
  warehouseStock: GroupedMaterialStock[]
): boolean => {
  if (!fabricName) return false;
  const clean = fabricName.toLowerCase().trim();

  const matched = warehouseStock.find((s) => {
    const sMat = (s.materialName || '').toLowerCase().trim();
    const sVar = (s.variantName || '').toLowerCase().trim();
    const full = `${sMat} ${sVar}`.trim();
    return (
      sMat === clean ||
      clean.includes(sMat) ||
      sMat.includes(clean) ||
      full === clean ||
      clean.includes(full)
    );
  });

  if (!matched) return false;

  const prodStock = matched.totalProductionStock ?? 0;
  const hasRollsInShop = (matched.rolls || []).some(
    (r) => r.quantity > 0 && isWorkshopWarehouse(r.warehouse)
  );

  return prodStock > 0 || hasRollsInShop;
};

const enrichOrdersWithStock = (
  rawOrders: ProductionOrder[],
  warehouseStock: GroupedMaterialStock[]
): ProductionOrder[] => {
  if (!warehouseStock || warehouseStock.length === 0) {
    return rawOrders;
  }

  const catalogItems = getCachedCatalogItems();

  return rawOrders.map((ord) => {
    if (
      ord.status === 'Готово' ||
      ord.status === 'На паузі' ||
      ord.status === 'На погодженні зміни' ||
      Boolean(ord.materialChangeRequest)
    ) {
      return ord;
    }

    let totalItems = 0;
    let inWorkshopItems = 0;
    let missingItems = 0;

    (ord.products || []).forEach((prod) => {
      const qty = prod.quantity || 1;
      totalItems += qty;

      const fabricSlots = extractProduct2DFabrics(prod, undefined, catalogItems);
      const allFabricsInShop =
        fabricSlots.length > 0 &&
        fabricSlots.every(
          (slot) =>
            Boolean(slot.fabricName) &&
            isFabricInWorkshop(slot.fabricName, warehouseStock)
        );

      if (allFabricsInShop) {
        inWorkshopItems += qty;
      } else {
        missingItems += qty;
      }
    });

    const hasPartialStock = inWorkshopItems > 0 && missingItems > 0;

    return {
      ...ord,
      materialCoverage: {
        totalItems,
        inWorkshopItems,
        missingItems,
        hasPartialStock,
      },
    };
  });
};

export const DispatcherWorkspace: React.FC<DispatcherWorkspaceProps> = ({
  orders: initialOrders,
  role,
  session,
  onStatusChange,
  onMovePriority,
  onToggleUrgent,
  onCancelDuplicateInBas,
  onLaunchBatch,
  onOrdersUpdated,
}) => {
  const { layout } = useWorkstationUILayout('dispatcher', session?.employee?.id);

  const [stockList, setStockList] = useState<StockItem[]>([]);
  const [_warehouseStock, setWarehouseStock] = useState<GroupedMaterialStock[]>([]);
  const warehouseStockRef = useRef<GroupedMaterialStock[]>([]);

  const [liveOrders, setLiveOrders] = useState<ProductionOrder[]>(() => initialOrders);
  const liveOrdersRef = useRef<ProductionOrder[]>(liveOrders);

  useEffect(() => {
    if (initialOrders && initialOrders.length > 0) {
      const enriched = enrichOrdersWithStock(initialOrders, warehouseStockRef.current);
      if (JSON.stringify(enriched) !== JSON.stringify(liveOrdersRef.current)) {
        setLiveOrders(enriched);
        liveOrdersRef.current = enriched;
      }
    }
  }, [initialOrders]);

  const [isUnifiedChatOpen, setIsUnifiedChatOpen] = useState(false);
  const [chatSelectedOrder, setChatSelectedOrder] = useState<ProductionOrder | null>(null);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [lastUrgentOrderForChat, setLastUrgentOrderForChat] =
    useState<ProductionOrder | null>(null);
  const totalMsgsCountRef = useRef<number | null>(null);
  const [isWarehouseActive, setIsWarehouseActive] = useState(false);
  const [cutterPlanRequests, setCutterPlanRequests] = useState<any[]>([]);
  const [cutterPartialSplitRequests, setCutterPartialSplitRequests] = useState<any[]>([]);
  const [cutterRemnantAudits, setCutterRemnantAudits] = useState<any[]>([]);
  const [cutTaskIds, setCutTaskIds] = useState<string[]>([]);

  const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
  const [isCompletionModalOpen, setIsCompletionModalOpen] = useState(false);

  const [isActiveMaterialsModalOpen, setIsActiveMaterialsModalOpen] = useState(false);
  const [selectedHistoryOrder, setSelectedHistoryOrder] =
    useState<ProductionOrder | null>(null);
  const [isQueueSettingsOpen, setIsQueueSettingsOpen] = useState(false);
  const [queueConfig, setQueueConfig] = useState<MultiLevelQueueConfig>(() =>
    loadQueueConfig()
  );

  const getOrderCutPiecesCount = (ord: ProductionOrder): number => {
    if (ord.fabricStatus === 'ready') {
      return (ord.products || []).reduce((sum, p) => sum + (p.quantity || 1), 0);
    }
    let count = 0;
    (ord.products || []).forEach((prod) => {
      const qty = prod.quantity || 1;
      const prodId = prod.id || 'item';
      for (let i = 0; i < qty; i++) {
        const expected2DIds = getExpected2DTaskIdsForCurtain(ord.id, prod, i);
        const all2DCut =
          expected2DIds.length > 0 &&
          expected2DIds.every((tid) => cutTaskIds.includes(tid));
        const has1DCut = cutTaskIds.some((id) =>
          id.startsWith(`${ord.id}-1d-${prodId}-`)
        );
        if (all2DCut || has1DCut || prod.fabricStatus === 'ready') {
          count++;
        }
      }
    });
    return count;
  };

  const pendingUrgentOrders = useMemo(() => {
    return liveOrders.filter(
      (o) =>
        o.urgentRequest?.status === 'requested' ||
        o.urgentRequest?.status === 'cancel_requested'
    );
  }, [liveOrders]);

  useEffect(() => {
    if (pendingUrgentOrders.length > 0) {
      document.title = `🚨 (${pendingUrgentOrders.length}) Запит терміновості | Дюнес`;
    } else {
      document.title = 'Панель Виробництва Дюнес';
    }
  }, [pendingUrgentOrders.length]);

  const settings = useMemo(() => getTechnologySettings(), []);
  const lastPulseRef = useRef<{
    orders?: string;
    stock?: string;
    acts?: string;
    chat?: string;
    tables?: Record<string, string>;
  }>({});
  const cachedTableStatesRef = useRef<Record<string, any>>({});
  const cutTaskIdsRef = useRef<string[]>([]);

  const handleEscalateToManager = async (
    request: CutterPartialSplitRequest & { tableId?: string }
  ) => {
    const dispatcherName = session?.employee?.name || 'Головний Диспетчер';
    const targetTableId = request.tableId || 'table-1';

    try {
      await api.sendStageEvent({
        orderId: request.orderId,
        orderNumber: request.orderNumber,
        stage: 'cutting_fabric',
        status: 'on_change_approval' as any,
        operator: dispatcherName,
        workplace: 'Диспетчерська',
        quantity: request.cutPiecesCount,
        reason: `Передано менеджеру на узгодження з клієнтом: вміщується ${request.cutPiecesCount}/${request.totalPiecesCount} шт. Бракує ~${request.missingMeters} м (рулон #${request.currentRollId}).`,
      });

      await api.sendChatMessage({
        sender: `Головний диспетчер (${dispatcherName})`,
        role: 'dispatcher',
        orderNumber: request.orderNumber,
        clientName: request.customerName,
        message: `📞 УВАГА МЕНЕДЖЕРУ! Замовлення #${request.orderNumber}: на рулоні #${request.currentRollId} вміщується ${request.cutPiecesCount} з ${request.totalPiecesCount} шт (${request.fabricName}), бракує ~${request.missingMeters} м. Оберіть сценарій у 1С!`,
      });

      const live = await api.getCutterLiveState(targetTableId);
      if (live) {
        const planReq = live.pendingPlanRequest;
        const ovFromPlan = planReq?.overflowOrders?.find(
          (o) => o.orderId === request.orderId
        );
        const overflowTaskIds =
          request.overflowTaskIds || ovFromPlan?.overflowTaskIds || [];
        const nextRollId = request.nextRollId || planReq?.nextRollId;
        const rollStorageKey =
          request.rollStorageKey || planReq?.rollStorageKey || request.fabricName;
        const fittingMeters = request.fittingMeters ?? planReq?.fittingMeters;

        const updatedEscalated = {
          ...(live.escalatedSplitOrders || {}),
          [request.orderId]: {
            orderId: request.orderId,
            orderNumber: request.orderNumber,
            customerName: request.customerName,
            fabricName: request.fabricName,
            fittingPiecesCount: request.cutPiecesCount,
            totalPiecesCount: request.totalPiecesCount,
            overflowPiecesCount: Math.max(
              1,
              request.totalPiecesCount - request.cutPiecesCount
            ),
            overflowTaskIds,
            missingMeters: request.missingMeters,
            currentRollId: request.currentRollId,
            nextRollId,
            rollStorageKey,
            fittingMeters,
            escalatedAt: new Date().toISOString(),
          },
        };

        const remainingOverflowOrders = (planReq?.overflowOrders || []).filter(
          (o) => o.orderId !== request.orderId
        );

        const updatedBaselines = { ...(live.baselineMeters || {}) };
        if (fittingMeters && fittingMeters > 0) {
          updatedBaselines[rollStorageKey] = fittingMeters;
        }

        await api.saveCutterLiveState({
          ...live,
          tableId: targetTableId,
          escalatedSplitOrders: updatedEscalated,
          baselineMeters: updatedBaselines,
          pendingPlanRequest:
            remainingOverflowOrders.length > 0 && planReq
              ? { ...planReq, overflowOrders: remainingOverflowOrders }
              : null,
          pendingPartialSplitRequest: null,
          lastUpdated: new Date().toISOString(),
        });
      }

      onStatusChange(request.orderId, 'На погодженні зміни');
      await syncProductionData(true);
      alert(`📞 Замовлення #${request.orderNumber} передано менеджеру в 1С!`);
    } catch (err: any) {
      alert(`Помилка реєстрації в BAS: ${err.message || String(err)}`);
    }
  };

  const syncProductionData = async (force = false) => {
    try {
      const pulse = !force && api.getSyncPulse ? await api.getSyncPulse() : null;
      const prevPulse = lastPulseRef.current;

      const needStock =
        force ||
        !pulse ||
        pulse.stock !== prevPulse.stock ||
        warehouseStockRef.current.length === 0;
      const needOrders =
        force ||
        !pulse ||
        pulse.orders !== prevPulse.orders ||
        liveOrdersRef.current.length === 0;
      const needActs = force || !pulse || pulse.acts !== prevPulse.acts;

      const [detailedStock, generalStock, freshOrders, actCutIds] = await Promise.all([
        needStock ? api.getDetailedStock() : Promise.resolve(null),
        needStock ? api.getStock() : Promise.resolve(null),
        needOrders ? api.getOrders() : Promise.resolve(null),
        needActs ? api.fetchCutTaskIds() : Promise.resolve(null),
      ]);

      if (Array.isArray(actCutIds)) {
        cutTaskIdsRef.current = actCutIds;
      }

      const tablePlanRequests: any[] = [];
      const tableSplitRequests: any[] = [];
      const tableRemnantAudits: any[] = [];
      const combinedCutIds = new Set<string>(cutTaskIdsRef.current);

      let anyTableChanged = false;
      const freshTables =
        getTechnologySettings().cuttingTables || settings.cuttingTables || [];
      for (const table of freshTables) {
        try {
          const tableStamp = pulse?.tables?.[table.id];
          const prevTableStamp = prevPulse.tables?.[table.id];
          const shouldFetchTable =
            force ||
            !pulse ||
            tableStamp !== prevTableStamp ||
            !cachedTableStatesRef.current[table.id];

          const live = shouldFetchTable
            ? await api.getCutterLiveState(table.id)
            : cachedTableStatesRef.current[table.id];

          if (shouldFetchTable) {
            cachedTableStatesRef.current[table.id] = live;
            anyTableChanged = true;
          }

          if (live?.taskStates) {
            Object.entries(live.taskStates).forEach(([tid, st]: [string, any]) => {
              if (st?.isCut) combinedCutIds.add(tid);
            });
          }
          if (live?.pendingPlanRequest) {
            tablePlanRequests.push(live.pendingPlanRequest);
          }
          if (live?.pendingPartialSplitRequest) {
            tableSplitRequests.push({
              ...live.pendingPartialSplitRequest,
              tableId: table.id,
              tableName: table.name,
            });
          }
          if (
            live?.pendingRemnantAudits &&
            Array.isArray(live.pendingRemnantAudits) &&
            live.pendingRemnantAudits.length > 0
          ) {
            live.pendingRemnantAudits.forEach((audit: any) => {
              tableRemnantAudits.push({
                ...audit,
                tableId: table.id,
                tableName: table.name,
              });
            });
          }
        } catch {}
      }

      if (needActs || anyTableChanged) {
        setCutTaskIds(Array.from(combinedCutIds));
        setCutterPlanRequests(tablePlanRequests);
        setCutterPartialSplitRequests(tableSplitRequests);
        setCutterRemnantAudits(tableRemnantAudits);
      }

      let currentStock = warehouseStockRef.current;
      if (detailedStock && Array.isArray(detailedStock) && detailedStock.length > 0) {
        if (JSON.stringify(detailedStock) !== JSON.stringify(warehouseStockRef.current)) {
          setWarehouseStock(detailedStock);
          warehouseStockRef.current = detailedStock;
          currentStock = detailedStock;
        }
      }

      if (generalStock && Array.isArray(generalStock) && generalStock.length > 0) {
        setStockList((prev) =>
          JSON.stringify(prev) === JSON.stringify(generalStock) ? prev : generalStock
        );
      }

      if (needOrders || needStock) {
        const baseOrders =
          freshOrders && freshOrders.length > 0 ? freshOrders : liveOrdersRef.current;
        if (baseOrders && baseOrders.length > 0) {
          const enriched = enrichOrdersWithStock(baseOrders, currentStock);
          if (JSON.stringify(enriched) !== JSON.stringify(liveOrdersRef.current)) {
            setLiveOrders(enriched);
            liveOrdersRef.current = enriched;
            if (onOrdersUpdated) {
              onOrdersUpdated(enriched);
            }
          }
        }
      }

      if (pulse && pulse.chat !== prevPulse.chat) {
        checkNewChatMessages();
      } else if (!pulse) {
        checkNewChatMessages();
      }

      if (pulse) {
        lastPulseRef.current = {
          orders: pulse.orders,
          stock: pulse.stock,
          acts: pulse.acts,
          chat: pulse.chat,
          tables: pulse.tables || {},
        };
      }
    } catch {}
  };

  const isFabricMaterialChange = (
    _order: ProductionOrder,
    req?: ProductionOrder['materialChangeRequest']
  ): boolean => {
    return isMaterialChangeForFabric(req);
  };

  const handleApproveMaterialChange = async (
    order: ProductionOrder,
    action: 'rack' | 'keep'
  ) => {
    const req = order.materialChangeRequest;
    const orderNum = order.customerOrderNumber || order.number;
    const mode = req?.mode || 'full';
    const isFabricChange = isFabricMaterialChange(order, req);

    const isSendCutToRack =
      !isFabricChange || mode === 'split_approved'
        ? false
        : mode === 'recut_full' || action === 'rack';

    const confirmText = !isFabricChange
      ? `Підтвердити заміну комплектуючої з «${req?.oldMaterial || 'Стара деталь'}» на «${req?.newMaterial || 'Нова деталь'}» для замовлення #${orderNum}?\n\nСпецифікація та Замовлення на виробництво оновляться, а розкрій тканини на столі 2D залишиться без змін.`
      : mode === 'split_approved'
      ? `Підтвердити Сценарій 3 (Доріз залишку на іншому рулоні) для замовлення #${orderNum}?`
      : mode === 'recut_full'
      ? `Підтвердити Сценарій 2 (Порізка всього замовлення з нового рулону) для замовлення #${orderNum}?`
      : `Підтвердити Сценарій 1 (Заміна тканини на «${req?.newMaterial || 'Нова тканина'}») для замовлення #${orderNum}?`;

    if (!window.confirm(confirmText)) {
      return;
    }

    try {
      let movedToRackCount = 0;
      if (isFabricChange && isSendCutToRack) {
        for (const prod of order.products || []) {
          const qty = prod.quantity || 1;
          const prodId = prod.id || 'item';
          const parsed = parseFabricFromVariant(
            prod.variant || '',
            prod.name || '',
            catalogItems,
            prod.id
          );
          const widthMm = parsed?.cutWidthM ? Math.round(parsed.cutWidthM * 1000) : 1000;
          const heightMm = parsed?.cutHeightM
            ? Math.round(parsed.cutHeightM * 1000)
            : 1500;

          for (let q = 0; q < qty; q++) {
            const taskId = `${order.id}-${prodId}-${q}`;
            const isPieceActuallyCut =
              cutTaskIds.includes(taskId) || prod.fabricStatus === 'ready';

            if (isPieceActuallyCut) {
              await api.saveRemnant({
                materialName: req?.oldMaterial || parsed?.fabricName || 'Тканина',
                widthMm,
                heightMm,
                tableId: 'table-1',
                operatorName: `Стелаж (Повернення із ЗК #${orderNum})`,
              });
              movedToRackCount++;
            }
          }
        }
      }

      await api.decideMaterialChange(
        order.id,
        'approved',
        isSendCutToRack ? 'rack' : 'keep',
        `Виконано зміну (${isFabricChange ? mode : 'component_replace'}): ${
          req?.reason || ''
        }`
      );

      if (!isFabricChange) {
        for (const table of settings.cuttingTables || []) {
          try {
            const live = await api.getCutterLiveState(table.id);
            if (!live) continue;

            const updatedNotices = [...(live.cutterNotices || [])].filter(
              (n) => n.orderId !== order.id
            );
            updatedNotices.unshift({
              id: `notice-${Date.now()}`,
              orderId: order.id,
              orderNumber: orderNum,
              type: 'replace_fabric',
              title: `🔧 Заміна комплектуючої на «${req?.newMaterial || 'Нова деталь'}»`,
              message: `У замовленні #${orderNum} замінено комплектуючу «${req?.oldMaterial || ''}» ➔ «${req?.newMaterial || ''}». Розкрій тканини на столі залишається без змін!`,
              createdAt: new Date().toISOString(),
            });

            await api.saveCutterLiveState({
              ...live,
              tableId: table.id,
              cutterNotices: updatedNotices,
              lastUpdated: new Date().toISOString(),
            });
          } catch {}
        }

        await api.sendChatMessage({
          sender: 'Головний Диспетчер',
          role: 'dispatcher',
          orderNumber: orderNum,
          clientName: order.customerName,
          message: `🔧 Заміна комплектуючої (#${orderNum}): «${req?.oldMaterial || ''}» ➔ «${req?.newMaterial || ''}». Розкрій тканини без змін.`,
        });

        const activeStepStatus = resolveOrderRouteStepStatus(order, 'cutting');
        await api.sendStageEvent({
          orderId: order.id,
          orderNumber: order.number,
          stage: 'cutting_fabric',
          status: 'in_progress',
          statusName: activeStepStatus,
          operator: session?.employee?.name || 'Головний Диспетчер',
          workplace: 'Диспетчерська',
          reason: `Погоджено заміну комплектуючої на "${req?.newMaterial || ''}"`,
        });
        onStatusChange(order.id, activeStepStatus);
        await syncProductionData(true);
        alert(
          `✅ Заміну комплектуючої для замовлення #${orderNum} виконано! Розкрій тканини на столі збережено.`
        );
        return;
      }

      const primaryProduct = order.products?.[0];
      const parsedOld = parseFabricFromVariant(
        primaryProduct?.variant || '',
        primaryProduct?.name || '',
        catalogItems,
        primaryProduct?.id
      );
      const oldFabricName = parsedOld?.fabricName || req?.oldMaterial || '';
      const cleanFabric = oldFabricName.toLowerCase().trim();
      const matchedStockGroups = (warehouseStockRef.current || []).filter((s) => {
        const mat = s.materialName.toLowerCase().trim();
        const full = s.variantName
          ? `${mat} ${s.variantName.toLowerCase().trim()}`
          : mat;
        return (
          full === cleanFabric ||
          mat === cleanFabric ||
          cleanFabric.includes(mat) ||
          full.includes(cleanFabric)
        );
      });
      const shopRolls = matchedStockGroups.flatMap((g) =>
        (g.rolls || []).filter((r) => r.quantity > 0 && isWorkshopWarehouse(r.warehouse))
      );

      for (const table of settings.cuttingTables || []) {
        try {
          const live = await api.getCutterLiveState(table.id);
          if (!live) continue;

          const escalatedCtx = live.escalatedSplitOrders?.[order.id];
          const planOvCtx = live.pendingPlanRequest?.overflowOrders?.find(
            (o) => o.orderId === order.id
          );

          const currentRollId =
            escalatedCtx?.currentRollId ||
            live.pendingPlanRequest?.currentRollId ||
            '';
          const alterRollObj = shopRolls.find(
            (r) => (r.seriesName || r.seriesId) !== currentRollId
          );
          const resolvedNextRollId =
            escalatedCtx?.nextRollId ||
            live.pendingPlanRequest?.nextRollId ||
            (alterRollObj ? alterRollObj.seriesName || alterRollObj.seriesId : undefined);

          const updatedTaskStates = { ...(live.taskStates || {}) };
          let updatedBatchItems = [...(live.batchItems || [])];
          const updatedOverrides = { ...(live.orderRollOverrides || {}) };
          const updatedTaskOverrides = { ...(live.taskRollOverrides || {}) };
          const updatedBaselines = { ...(live.baselineMeters || {}) };
          const updatedLayouts = { ...(live.savedLayouts || {}) };
          const updatedBufferedByRoll = { ...(live.bufferedPiecesByRoll || {}) };
          const updatedEscalated = { ...(live.escalatedSplitOrders || {}) };
          const updatedNotices = [...(live.cutterNotices || [])].filter(
            (n) => n.orderId !== order.id
          );

          let noticeMessage = '';
          let noticeTitle = '';
          let noticeType: 'replace_fabric' | 'recut_full' | 'split_approved' =
            'split_approved';
          let targetRollForNotice: string | undefined = resolvedNextRollId;

          if (mode === 'split_approved') {
            noticeType = 'split_approved';
            noticeTitle = 'Сценарій 3: Дозволено доріз на іншому рулоні';

            const overflowIds: string[] =
              escalatedCtx?.overflowTaskIds || planOvCtx?.overflowTaskIds || [];
            if (overflowIds.length === 0) {
              (order.products || []).forEach((prod) => {
                const qty = prod.quantity || 1;
                const prodId = prod.id || 'item';
                for (let i = 0; i < qty; i++) {
                  const tid = `${order.id}-${prodId}-${i}`;
                  if (!updatedTaskStates[tid]?.isCut && !cutTaskIds.includes(tid)) {
                    overflowIds.push(tid);
                  }
                }
              });
            }

            const targetRoll = resolvedNextRollId || 'shortage';
            overflowIds.forEach((tid) => {
              updatedTaskOverrides[tid] = targetRoll;
            });

            const overflowSet = new Set(overflowIds);
            Object.keys(updatedLayouts).forEach((lKey) => {
              updatedLayouts[lKey] = (updatedLayouts[lKey] || [])
                .map((s) => ({
                  ...s,
                  pieces: (s.pieces || []).filter(
                    (p: any) => !overflowSet.has(p.taskId || p.task?.id)
                  ),
                }))
                .filter(
                  (s) =>
                    s.pieces.length > 0 || s.isTechnical || s.isTechnicalDefectStrip
                );
              if (updatedLayouts[lKey].length === 0) delete updatedLayouts[lKey];
            });

            Object.keys(updatedBufferedByRoll).forEach((bKey) => {
              updatedBufferedByRoll[bKey] = (updatedBufferedByRoll[bKey] || []).filter(
                (bp) => !overflowSet.has(bp.taskId)
              );
            });

            const targetStorageKey =
              escalatedCtx?.rollStorageKey || live.pendingPlanRequest?.rollStorageKey;
            const targetFittingMeters =
              escalatedCtx?.fittingMeters ?? live.pendingPlanRequest?.fittingMeters;
            if (targetStorageKey && targetFittingMeters) {
              updatedBaselines[targetStorageKey] = targetFittingMeters;
            }

            noticeMessage = resolvedNextRollId
              ? `Клієнт погодив доріз! Перша частина залишається на рулоні #${
                  currentRollId || '1'
                }, а ${overflowIds.length} шт перенесено на рулон #${resolvedNextRollId}.`
              : `Клієнт погодив доріз! Непомiщені деталі (${overflowIds.length} шт) переведено в очікування нового рулону.`;
          } else if (mode === 'recut_full') {
            noticeType = 'recut_full';
            noticeTitle = 'Сценарій 2: Повний перекрій з нового рулону';

            Object.keys(updatedTaskStates).forEach((taskId) => {
              if (taskId.startsWith(`${order.id}-`)) delete updatedTaskStates[taskId];
            });
            Object.keys(updatedTaskOverrides).forEach((taskId) => {
              if (taskId.startsWith(`${order.id}-`)) delete updatedTaskOverrides[taskId];
            });
            updatedBatchItems = updatedBatchItems.filter((b) => b.orderId !== order.id);

            Object.keys(updatedLayouts).forEach((lKey) => {
              updatedLayouts[lKey] = (updatedLayouts[lKey] || [])
                .map((s) => ({
                  ...s,
                  pieces: (s.pieces || []).filter(
                    (p: any) =>
                      !String(p.taskId || p.task?.id || '').startsWith(`${order.id}-`)
                  ),
                }))
                .filter(
                  (s) =>
                    s.pieces.length > 0 || s.isTechnical || s.isTechnicalDefectStrip
                );
              if (updatedLayouts[lKey].length === 0) delete updatedLayouts[lKey];
            });

            Object.keys(updatedBufferedByRoll).forEach((bKey) => {
              updatedBufferedByRoll[bKey] = (updatedBufferedByRoll[bKey] || []).filter(
                (bp) => !bp.taskId.startsWith(`${order.id}-`)
              );
            });

            updatedOverrides[order.id] = resolvedNextRollId || 'shortage';
            noticeMessage = resolvedNextRollId
              ? `Відрізані деталі (${movedToRackCount} шт) відправлено на стелаж BAF. Усе замовлення перенесено на новий рулон #${resolvedNextRollId}!`
              : `Відрізані деталі (${movedToRackCount} шт) відправлено на стелаж BAF. Замовлення переведено в очікування тканини.`;
          } else {
            noticeType = 'replace_fabric';
            noticeTitle = `Сценарій 1: Заміна тканини на «${req?.newMaterial || 'Нова'}»`;
            targetRollForNotice = undefined;

            if (isSendCutToRack) {
              Object.keys(updatedTaskStates).forEach((taskId) => {
                if (taskId.startsWith(`${order.id}-`)) delete updatedTaskStates[taskId];
              });
              updatedBatchItems = updatedBatchItems.filter((b) => b.orderId !== order.id);
            }
            Object.keys(updatedTaskOverrides).forEach((taskId) => {
              if (taskId.startsWith(`${order.id}-`)) delete updatedTaskOverrides[taskId];
            });
            delete updatedOverrides[order.id];

            Object.keys(updatedLayouts).forEach((lKey) => {
              updatedLayouts[lKey] = (updatedLayouts[lKey] || [])
                .map((s) => ({
                  ...s,
                  pieces: (s.pieces || []).filter(
                    (p: any) =>
                      !String(p.taskId || p.task?.id || '').startsWith(`${order.id}-`)
                  ),
                }))
                .filter(
                  (s) =>
                    s.pieces.length > 0 || s.isTechnical || s.isTechnicalDefectStrip
                );
              if (updatedLayouts[lKey].length === 0) delete updatedLayouts[lKey];
            });

            noticeMessage = `Менеджер замінив тканину замовлення на «${
              req?.newMaterial || 'Нова тканина'
            }». Попередні порізані деталі (${movedToRackCount} шт) здано на стелаж BAF!`;
          }

          delete updatedEscalated[order.id];

          updatedNotices.unshift({
            id: `notice-${Date.now()}`,
            orderId: order.id,
            orderNumber: orderNum,
            type: noticeType,
            title: noticeTitle,
            message: noticeMessage,
            targetRollId: targetRollForNotice,
            createdAt: new Date().toISOString(),
          });

          await api.saveCutterLiveState({
            ...live,
            tableId: table.id,
            taskStates: updatedTaskStates,
            batchItems: updatedBatchItems,
            orderRollOverrides: updatedOverrides,
            taskRollOverrides: updatedTaskOverrides,
            baselineMeters: updatedBaselines,
            savedLayouts: updatedLayouts,
            bufferedPiecesByRoll: updatedBufferedByRoll,
            escalatedSplitOrders: updatedEscalated,
            cutterNotices: updatedNotices,
            pendingPlanRequest:
              live.pendingPlanRequest?.overflowOrders?.some((o) => o.orderId === order.id)
                ? null
                : live.pendingPlanRequest,
            pendingPartialSplitRequest:
              live.pendingPartialSplitRequest?.orderId === order.id
                ? null
                : live.pendingPartialSplitRequest,
            lastUpdated: new Date().toISOString(),
          });

          await api.sendChatMessage({
            sender: 'Головний Диспетчер',
            role: 'dispatcher',
            orderNumber: orderNum,
            clientName: order.customerName,
            message: `🔔 ${noticeTitle} (#${orderNum}): ${noticeMessage}`,
          });
        } catch {}
      }

      const activeStepStatus = resolveOrderRouteStepStatus(order, 'cutting');
      await api.sendStageEvent({
        orderId: order.id,
        orderNumber: order.number,
        stage: 'cutting_fabric',
        status: 'in_progress',
        statusName: activeStepStatus,
        operator: session?.employee?.name || 'Головний Диспетчер',
        workplace: 'Диспетчерська',
        reason: `Повернено в роботу на етап "${activeStepStatus}" після рішення менеджера (${mode})`,
      });
      onStatusChange(order.id, activeStepStatus);
      await syncProductionData(true);
      alert(
        `✅ Рішення по замовленню #${orderNum} успішно виконано! Майстер розкрою отримав сповіщення на столі.`
      );
    } catch (err: any) {
      alert(`Помилка: ${err.message || String(err)}`);
    }
  };

  const handleCancelOrRejectMaterialChange = async (
    order: ProductionOrder,
    decision: 'cancelled' | 'rejected'
  ) => {
    const orderNum = order.customerOrderNumber || order.number;
    const isCancel = decision === 'cancelled';

    let userComment = '';
    if (isCancel) {
      userComment =
        'Клієнт відмовився від зміни, замовлення повертається до виготовлення з вихідної тканини';
    } else {
      const promptRes = window.prompt(
        'Причина відхилення запиту диспетчером:',
        'Неможливо виконати заміну на поточному етапі'
      );
      if (promptRes === null) return;
      userComment = promptRes.trim();
    }

    try {
      const primaryProduct = order.products[0];
      const parsed = parseFabricFromVariant(
        primaryProduct?.variant || '',
        primaryProduct?.name || '',
        catalogItems,
        primaryProduct?.id
      );
      const fabricName =
        parsed?.fabricName || order.materialChangeRequest?.oldMaterial || 'Тканина';

      const estimatedMeters = (order.products || []).reduce((sum, p) => {
        const pParsed = parseFabricFromVariant(
          p.variant || '',
          p.name || '',
          catalogItems,
          p.id
        );
        const cutH = pParsed?.cutHeightM || 1.5;
        return sum + cutH * (p.quantity || 1);
      }, 0);

      const cleanFabric = fabricName.toLowerCase().trim();
      const currentStock = warehouseStockRef.current;
      const matchedMat = currentStock.find(
        (s: GroupedMaterialStock) =>
          s.materialName.toLowerCase().trim() === cleanFabric ||
          cleanFabric.includes(s.materialName.toLowerCase().trim())
      );

      // Перевірка реальних фізичних рулонів (RollStockItem) у цеху
      const availableRolls = (matchedMat?.rolls || []).filter(
        (r: RollStockItem) => r.quantity > 0 && isWorkshopWarehouse(r.warehouse)
      );
      const activeRoll = availableRolls[0];
      const activeRollLength = activeRoll
        ? activeRoll.quantity
        : matchedMat?.totalProductionStock ?? 0;

      await api.decideMaterialChange(order.id, decision, 'none', userComment);
      const restoredStepStatus = resolveOrderRouteStepStatus(order, 'cutting');
      await api.sendStageEvent({
        orderId: order.id,
        orderNumber: order.number,
        stage: 'cutting_fabric',
        status: 'in_progress',
        statusName: restoredStepStatus,
        operator: session?.employee?.name || 'Головний Диспетчер',
        workplace: 'Диспетчерська',
        reason: `Повернено на етап "${restoredStepStatus}" після скасування/відхилення запиту зміни`,
      });
      onStatusChange(order.id, restoredStepStatus);

      const fitsInCurrentRoll =
        activeRollLength > 0 && estimatedMeters <= activeRollLength;

      await syncProductionData(true);

      if (isCancel) {
        if (fitsInCurrentRoll) {
          alert(
            `✅ Зміну скасовано!\n\nЗамовлення #${orderNum} успішно повернуто в поточний рулон «${fabricName}» (~${estimatedMeters.toFixed(
              2
            )} м).`
          );
        } else {
          alert(
            `⚠️ Зміну скасовано, але поточний рулон вичерпано!\n\nЗамовлення #${orderNum} повернуто до тканини «${fabricName}» (~${estimatedMeters.toFixed(
              2
            )} м) і призначено на наступний рулон / очікування сировини.`
          );
        }
      } else {
        alert(`❌ Запит щодо замовлення #${orderNum} відхилено диспетчером.`);
      }
    } catch (err: any) {
      alert(`Помилка реєстрації рішення: ${err.message || String(err)}`);
    }
  };

  const handleApprovePlanIncrease = async (
    req: any,
    moveOverflowToNextRoll: boolean = false
  ) => {
    try {
      const live = await api.getCutterLiveState(req.tableId);
      const storageKey = req.rollStorageKey || req.fabricName;

      if (!req.requestedMeters || req.requestedMeters === 0) {
        const currentUnlocked = {
          ...(live?.unlockedForRevision || {}),
          [storageKey]: true,
          [req.fabricName]: true,
        };
        await api.saveCutterLiveState({
          ...(live || {}),
          tableId: req.tableId,
          activeRollName: req.fabricName,
          taskStates: live?.taskStates || {},
          bufferedTaskIds: live?.bufferedTaskIds || [],
          defects: live?.defects || [],
          edgeTrimLeftMm: live?.edgeTrimLeftMm || 10,
          edgeTrimRightMm: live?.edgeTrimRightMm || 10,
          lastUpdated: new Date().toISOString(),
          unlockedForRevision: currentUnlocked,
          pendingPlanRequest: null,
        });

        const pausedOrder = liveOrders.find(
          (o) =>
            (o.customerOrderNumber && o.customerOrderNumber === req.orderNumber) ||
            o.number === req.orderNumber
        );
        if (pausedOrder) {
          const stepStatus = resolveOrderRouteStepStatus(pausedOrder, 'cutting');
          await api.sendStageEvent({
            orderId: pausedOrder.id,
            orderNumber: pausedOrder.number,
            stage: 'cutting_fabric',
            status: 'in_progress',
            statusName: stepStatus,
            operator: session?.employee?.name || 'Головний Диспетчер',
            workplace: 'Диспетчерська',
            reason: `Надано дозвіл на перерахунок плану та обхід браку на столі "${req.tableName}"`,
          });
          onStatusChange(pausedOrder.id, stepStatus);
        }

        await syncProductionData(true);
        alert(
          `✅ Дозвіл надано! Стіл "${req.tableName}" розблоковано для внесення змін майстром.`
        );
        return;
      }

      const targetBaseline =
        moveOverflowToNextRoll && req.fittingMeters
          ? req.fittingMeters
          : req.requestedMeters;

      const updatedBaselines = {
        ...(live?.baselineMeters || {}),
        [storageKey]: targetBaseline,
        [req.fabricName]: targetBaseline,
      };
      const currentUnlocked = { ...(live?.unlockedForRevision || {}) };
      delete currentUnlocked[storageKey];
      delete currentUnlocked[req.fabricName];

      const updatedTaskOverrides = { ...(live?.taskRollOverrides || {}) };
      if (moveOverflowToNextRoll && req.nextRollId && Array.isArray(req.overflowOrders)) {
        req.overflowOrders.forEach((ov: any) => {
          (ov.overflowTaskIds || []).forEach((tid: string) => {
            updatedTaskOverrides[tid] = req.nextRollId;
          });
        });
      }

      await api.saveCutterLiveState({
        ...(live || {}),
        tableId: req.tableId,
        activeRollName: req.fabricName,
        taskStates: live?.taskStates || {},
        bufferedTaskIds: live?.bufferedTaskIds || [],
        defects: live?.defects || [],
        edgeTrimLeftMm: live?.edgeTrimLeftMm || 10,
        edgeTrimRightMm: live?.edgeTrimRightMm || 10,
        lastUpdated: new Date().toISOString(),
        baselineMeters: updatedBaselines,
        taskRollOverrides: updatedTaskOverrides,
        unlockedForRevision: currentUnlocked,
        pendingPlanRequest: null,
        pendingPartialSplitRequest: moveOverflowToNextRoll
          ? null
          : live?.pendingPartialSplitRequest,
      });

      await api.sendChatMessage({
        sender: 'Головний Диспетчер',
        role: 'dispatcher',
        orderNumber: req.orderNumber,
        clientName: req.customerName,
        message: moveOverflowToNextRoll
          ? `✅ Погоджено план ${targetBaseline} м для рулону #${req.currentRollId}. Деталі, що не влізли, перенесено на рулон #${req.nextRollId}!`
          : `✅ Погоджено новий план ${targetBaseline} м для рулону "${req.fabricName}". Різ дозволено.`,
      });

      await syncProductionData(true);
    } catch (err: any) {
      alert(`Помилка: ${err.message || String(err)}`);
    }
  };

  const handleRejectPlanIncrease = async (req: any) => {
    const comment = window.prompt(
      'Причина відмови у збільшенні метражу:',
      'Перевитрату не погоджено'
    );
    if (comment === null) return;

    try {
      const live = await api.getCutterLiveState(req.tableId);
      await api.saveCutterLiveState({
        ...(live || {}),
        tableId: req.tableId,
        activeRollName: req.fabricName,
        taskStates: live?.taskStates || {},
        bufferedTaskIds: live?.bufferedTaskIds || [],
        defects: live?.defects || [],
        edgeTrimLeftMm: live?.edgeTrimLeftMm || 10,
        edgeTrimRightMm: live?.edgeTrimRightMm || 10,
        lastUpdated: new Date().toISOString(),
        pendingPlanRequest: null,
      });

      await api.sendChatMessage({
        sender: 'Головний Диспетчер',
        role: 'dispatcher',
        orderNumber: req.orderNumber,
        clientName: req.customerName,
        message: `❌ Відхилено збільшення плану для "${req.fabricName}": «${comment}».`,
      });

      await syncProductionData(true);
    } catch (err: any) {
      alert(`Помилка: ${err.message || String(err)}`);
    }
  };

  const handleQuickApproveUrgency = async (orderId: string) => {
    await api.decideUrgency(orderId, 'approved', 'Погоджено головним диспетчером');
    await syncProductionData(true);
  };

  const handleQuickRejectUrgency = async (orderId: string) => {
    await api.decideUrgency(orderId, 'rejected', 'Відхилено диспетчером');
    await syncProductionData(true);
  };

  const handleQuickConfirmCancelUrgency = async (orderId: string) => {
    await api.decideUrgency(
      orderId,
      'none',
      'Скасування терміновості підтверджено диспетчером'
    );
    await syncProductionData(true);
  };

  const handleQuickRejectCancelUrgency = async (orderId: string) => {
    await api.decideUrgency(
      orderId,
      'approved',
      'Відхилено зняття: замовлення залишається терміновим'
    );
    await syncProductionData(true);
  };

  const checkNewChatMessages = async () => {
    if (isUnifiedChatOpen) return;
    try {
      const msgs = await api.getChatMessages();
      if (!msgs) return;
      if (totalMsgsCountRef.current === null) {
        totalMsgsCountRef.current = msgs.length;
        return;
      }
      if (msgs.length > totalMsgsCountRef.current) {
        const diff = msgs.length - totalMsgsCountRef.current;
        const newIncoming = msgs.slice(-diff);
        const fromOffice = newIncoming.filter((m) => m.role !== 'dispatcher');
        if (fromOffice.length > 0) {
          setUnreadChatCount((prev) => prev + fromOffice.length);
          const targetNum = fromOffice[fromOffice.length - 1].orderNumber;
          if (targetNum) {
            const cleanTarget = targetNum.replace(/#/g, '').trim().toLowerCase();
            const found = liveOrdersRef.current.find(
              (o) =>
                (o.customerOrderNumber || o.number)
                  .replace(/#/g, '')
                  .trim()
                  .toLowerCase() === cleanTarget
            );
            if (found) setLastUrgentOrderForChat(found);
          }
        }
        totalMsgsCountRef.current = msgs.length;
      }
    } catch {}
  };

  const handleOpenChat = (order: ProductionOrder | null = null) => {
    setChatSelectedOrder(order);
    setUnreadChatCount(0);
    setIsUnifiedChatOpen(true);
  };

  const readyToCompleteCount = useMemo(() => {
    return liveOrders.filter(
      (o) => o.status !== 'Готово' && areAllRouteStepsCompleted(o, settings)
    ).length;
  }, [liveOrders, settings]);

  useEffect(() => {
    syncProductionData(true);
    const timer = setInterval(() => {
      syncProductionData(false);
    }, 4000);
    return () => clearInterval(timer);
  }, [isUnifiedChatOpen]);

  const escalatedOrders = useMemo(() => {
    return applyAutoUrgentEscalation(liveOrders, stockList, queueConfig);
  }, [liveOrders, stockList, queueConfig]);

  const sortedOrders = useMemo(() => {
    return sortOrderQueue(escalatedOrders, queueConfig);
  }, [escalatedOrders, queueConfig]);

  const [isFullQueueDrawerOpen, setIsFullQueueDrawerOpen] = useState(false);
  const catalogItems = getCachedCatalogItems();

  const allEnrichedOrders: EnrichedDrawerOrder[] = useMemo(() => {
    const activeBatchOrders = sortedOrders.filter((o) => {
      const raw = (o.status || '').toLowerCase().trim();
      if (o.isProductionPosted || raw === 'готово' || raw === 'виконано') return false;
      if (
        o.hasProductionDoc === false ||
        raw === 'очікує запуску' ||
        raw === 'нове' ||
        raw === 'в черзі'
      ) {
        return false;
      }
      return true;
    });

    return activeBatchOrders.map((ord, idx) => {
      const prevOrd = idx > 0 ? activeBatchOrders[idx - 1] : null;
      const tablePrevOrderNumber = prevOrd
        ? getPrimaryOrderNumber(prevOrd)
        : undefined;

      const tasks = ord.products.flatMap((prod) => {
        const fabricSlots = extractProduct2DFabrics(prod, settings, catalogItems);
        const items: any[] = [];

        fabricSlots.forEach((slot) => {
          const slotBadge = slot.isMultiFabric
            ? ` [${slot.slotIndex}/${slot.totalSlots}${
                slot.zoneLabel ? ` ${slot.zoneLabel}` : ''
              }]`
            : '';

          for (let i = 0; i < (prod.quantity || 1); i++) {
            const tid = build2DTaskId(
              ord.id,
              prod.id || 'item',
              i,
              slot.slotIndex,
              slot.totalSlots
            );
            items.push({
              id: tid,
              orderId: ord.id,
              orderNumber: ord.number,
              customerOrderNumber: ord.customerOrderNumber || ord.number,
              customerRefNumber: ord.customerRefNumber,
              customerName: ord.customerName || 'Покупець',
              productName: `${prod.name}${slotBadge}`,
              fabricName: slot.fabricName || 'Тканина',
              cutWidthMm: slot.cutWidthMm,
              cutHeightMm: slot.cutHeightMm,
              orderWidthMm: slot.orderWidthMm,
              orderHeightMm: slot.orderHeightMm,
              isRotated90: false,
              isCut: ord.fabricStatus === 'ready' || cutTaskIds.includes(tid),
              isUrgent: Boolean(ord.isUrgent),
              variant: prod.variant,
            });
          }
        });

        return items;
      });

      return {
        ...ord,
        tableQueueRank: idx + 1,
        tablePrevOrderNumber,
        tableTasks: tasks as any,
        otherTableTasksCount: 0,
        otherTableNames: [],
      };
    });
  }, [sortedOrders, catalogItems, cutTaskIds]);

  const inWorkOrdersCount = sortedOrders.filter((o) => {
    const raw = (o.status || '').toLowerCase().trim();
    if (o.isProductionPosted || raw === 'готово' || raw === 'виконано') return false;
    return (
      Boolean(o.hasProductionDoc) ||
      raw.startsWith('в роботі') ||
      raw === 'в розкрої'
    );
  }).length;

  if (isWarehouseActive) {
    return <WarehouseView onBackToQueue={() => setIsWarehouseActive(false)} />;
  }

  const handleApproveRemnantScrap = async (audit: any) => {
    const live = await api.getCutterLiveState(audit.tableId);
    const remaining = (live?.pendingRemnantAudits || []).filter(
      (a: any) => a.id !== audit.id
    );
    await api.saveCutterLiveState({
      ...(live || {}),
      tableId: audit.tableId,
      activeRollName: live?.activeRollName || audit.fabricName,
      taskStates: live?.taskStates || {},
      bufferedTaskIds: live?.bufferedTaskIds || [],
      defects: live?.defects || [],
      edgeTrimLeftMm: live?.edgeTrimLeftMm || 10,
      edgeTrimRightMm: live?.edgeTrimRightMm || 10,
      lastUpdated: new Date().toISOString(),
      pendingRemnantAudits: remaining,
    });
    await syncProductionData(true);
  };

  const handleRejectScrapAndSendToRack = async (audit: any) => {
    await api.saveRemnant({
      materialName: audit.fabricName,
      widthMm: audit.widthMm,
      heightMm: audit.heightMm,
      tableId: audit.tableId,
      operatorName: audit.operatorName,
    });
    await handleApproveRemnantScrap(audit);
  };

  return (
    <div
      style={{
        backgroundColor: layout.globalBgColor || undefined,
        color: layout.globalTextColor || undefined,
      }}
      className={layout.compactMode ? 'space-y-1.5' : 'space-y-3'}
    >
      <WorkspaceGridCanvas
        tableId="dispatcher"
        employeeId={session?.employee?.id}
        widgets={[
          {
            id: 'header_bar',
            title: '👨‍💼 Верхній пульт Диспетчера',
            defaultOrder: 1,
            defaultColSpan: 24,
            content: (
              <div className="flex flex-wrap justify-between items-center gap-3 bg-slate-900/90 px-4 py-2.5 rounded-2xl border border-slate-800 shadow-xl">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-base font-black text-white flex items-center gap-2">
                    <span>👨‍💼</span> Пульт Диспетчера
                  </h2>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-slate-950 text-sky-400 border border-slate-800">
                    Всього: {sortedOrders.length}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenChat(lastUrgentOrderForChat)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border cursor-pointer dunes-scaled-btn ${
                      unreadChatCount > 0
                        ? 'bg-rose-600 border-rose-400 text-white'
                        : 'bg-amber-500/10 border-amber-500 text-amber-300'
                    }`}
                  >
                    <span>💬 Чат</span>
                    {unreadChatCount > 0 && (
                      <span className="px-1.5 py-0.2 rounded-full bg-white text-rose-700 font-mono text-[10px] font-black">
                        +{unreadChatCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsWarehouseActive(true)}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-750 border border-sky-500/50 text-sky-300 rounded-xl text-xs font-bold cursor-pointer dunes-scaled-btn"
                  >
                    📦 Склад та рулони
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsFullQueueDrawerOpen(true)}
                    className="px-3 py-1.5 bg-amber-500/10 border border-amber-500/60 text-amber-300 rounded-xl text-xs font-bold cursor-pointer dunes-scaled-btn"
                  >
                    📏 Стопка ({allEnrichedOrders.length})
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsQueueSettingsOpen(true)}
                    className="px-3 py-1.5 bg-slate-800 border border-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer dunes-scaled-btn"
                  >
                    ⚙️ Регламент
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsCompletionModalOpen(true)}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border bg-emerald-600/20 border-emerald-500/60 text-emerald-300 cursor-pointer dunes-scaled-btn"
                  >
                    <span>📦 Закриття випуску</span>
                    {readyToCompleteCount > 0 && (
                      <span className="bg-emerald-500 text-slate-950 px-1.5 py-0.2 rounded font-mono text-[10px] font-black">
                        {readyToCompleteCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsActiveMaterialsModalOpen(true)}
                    className="px-3 py-1.5 bg-slate-800 border border-sky-500/40 text-white rounded-xl text-xs font-bold cursor-pointer dunes-scaled-btn"
                  >
                    🧵 В роботі ({inWorkOrdersCount})
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsBatchModalOpen(true)}
                    className="px-4 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-black shadow-md cursor-pointer dunes-scaled-btn"
                  >
                    🚀 Сформувати пачку
                  </button>
                </div>
              </div>
            ),
          },
          {
            id: 'alerts',
            title: '⚡ Центр оперативних рішень',
            defaultOrder: 2,
            defaultColSpan: 24,
            content: (
              <DispatcherAlertsCenter
                liveOrders={liveOrders}
                pendingUrgentOrders={pendingUrgentOrders}
                cutterPlanRequests={cutterPlanRequests}
                cutterPartialSplitRequests={cutterPartialSplitRequests}
                cutterRemnantAudits={cutterRemnantAudits}
                getOrderCutPiecesCount={getOrderCutPiecesCount}
                isFabricMaterialChange={isFabricMaterialChange}
                onStatusChange={onStatusChange}
                onApproveMaterialChange={handleApproveMaterialChange}
                onCancelOrRejectMaterialChange={handleCancelOrRejectMaterialChange}
                onApprovePlanIncrease={handleApprovePlanIncrease}
                onRejectPlanIncrease={handleRejectPlanIncrease}
                onEscalateToManager={handleEscalateToManager}
                onApproveRemnantScrap={handleApproveRemnantScrap}
                onRejectScrapAndSendToRack={handleRejectScrapAndSendToRack}
                onQuickApproveUrgency={handleQuickApproveUrgency}
                onQuickRejectUrgency={handleQuickRejectUrgency}
                onQuickConfirmCancelUrgency={handleQuickConfirmCancelUrgency}
                onQuickRejectCancelUrgency={handleQuickRejectCancelUrgency}
              />
            ),
          },
          {
            id: 'queue_strip',
            title: '📏 Стрічка черги запущеної пачки',
            defaultOrder: layout.queueStripPosition === 'bottom' ? 5 : 3,
            defaultColSpan: 24,
            content: (
              <ProductionQueueStrip
                tableId="dispatcher"
                tableOrders={allEnrichedOrders}
                workstationTitle="Актуальна черга запущеної пачки в цеху"
                onOpenDrawer={() => setIsFullQueueDrawerOpen(true)}
              />
            ),
          },
          {
            id: 'main_canvas',
            title: '📋 Таблиця та картки черги замовлень',
            defaultOrder: 4,
            defaultColSpan: 24,
            content: (
              <DispatcherQueue
                orders={sortedOrders}
                role={role}
                onMovePriority={onMovePriority}
                onStatusChange={onStatusChange}
                onToggleUrgent={onToggleUrgent}
                onOpenChat={(order) => handleOpenChat(order)}
                onViewHistory={(order) => setSelectedHistoryOrder(order)}
                onCancelDuplicateInBas={onCancelDuplicateInBas}
                onRefreshOrders={() => syncProductionData(true)}
              />
            ),
          },
        ]}
      />

      {isUnifiedChatOpen && (
        <CommunicationHubModal
          orders={sortedOrders}
          initialOrder={chatSelectedOrder}
          onClose={() => setIsUnifiedChatOpen(false)}
        />
      )}

      <BatchAllocationModal
        isOpen={isBatchModalOpen}
        onClose={() => setIsBatchModalOpen(false)}
        orders={sortedOrders}
        onLaunchBatch={onLaunchBatch}
      />

      <ProductionCompletionModal
        isOpen={isCompletionModalOpen}
        onClose={() => setIsCompletionModalOpen(false)}
        orders={sortedOrders}
        onOrderCompleted={() => syncProductionData(true)}
      />

      <ActiveOrdersMaterialsModal
        isOpen={isActiveMaterialsModalOpen}
        onClose={() => setIsActiveMaterialsModalOpen(false)}
        orders={sortedOrders}
      />

      <QueueSettingsModal
        isOpen={isQueueSettingsOpen}
        onClose={() => setIsQueueSettingsOpen(false)}
        onConfigChanged={() => setQueueConfig(loadQueueConfig())}
      />

      <AssemblyQueueDrawer
        isOpen={isFullQueueDrawerOpen}
        onClose={() => setIsFullQueueDrawerOpen(false)}
        tableOrders={allEnrichedOrders}
        tableId="dispatcher"
      />

      <OrderHistoryModal
        isOpen={Boolean(selectedHistoryOrder)}
        onClose={() => setSelectedHistoryOrder(null)}
        order={selectedHistoryOrder}
      />
    </div>
  );
};

export default DispatcherWorkspace;