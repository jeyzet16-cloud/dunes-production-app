import { useState, useMemo, useCallback } from 'react';
import { resolve1DComponentStrips } from '../../utils/roll1dFormulaEngine';
import { getPrimaryOrderNumber } from '../../utils/orderNumberHelper';
import type {
  ProductionOrder,
  TechnologySettings,
  CatalogItem,
  CatalogGroup,
  CuttingTableConfig,
  CutterLiveState,
} from '../../types/domain';
import type { Linear1DCutTask } from '../../utils/materialDimensionsResolver';
import {
  resolveProductRoute,
  areStepDependenciesMet,
  isStepAssignedToTable,
  isRouteStepCompletedForOrder,
  analyzeRepairOrder,
  doesItemMatchStepSelection,
} from '../../utils/routeEngine';
import { getCachedCatalogGroups } from '../../utils/fabricParser';
import { useQueueConfig, sortOrderQueue, canTakeOrderInWork } from '../../utils/orderQueueManager';
import { api } from '../../api/client';

interface UseWorkstation1DParams {
  orders: ProductionOrder[];
  activeTable: CuttingTableConfig | undefined;
  settings: TechnologySettings;
  catalogItems: CatalogItem[];
  bafCutTaskIds: string[];
  cutTaskStates: Record<string, { isCut: boolean; isRotated: boolean }>;
  batchItems: Array<{
    taskId: string;
    orderId: string;
    orderNumber: string;
    productName: string;
    qty: number;
  }>;
  operatorName: string;
  setCutTaskStates: React.Dispatch<
    React.SetStateAction<Record<string, { isCut: boolean; isRotated: boolean }>>
  >;
  saveBatchItems: (
    items: Array<{
      taskId: string;
      orderId: string;
      orderNumber: string;
      productName: string;
      qty: number;
    }>,
    skipPersist?: boolean
  ) => void;
  persistCutterStateToBas: (overrides?: Partial<CutterLiveState>) => Promise<void>;
  onOrderReady?: (
    orderId: string,
    workstationType: 'fabric' | 'profile',
    completedStepId?: string
  ) => void;
}

export function useWorkstation1D({
  orders,
  activeTable,
  settings,
  catalogItems,
  bafCutTaskIds,
  cutTaskStates,
  batchItems,
  operatorName,
  setCutTaskStates,
  saveBatchItems,
  persistCutterStateToBas,
}: UseWorkstation1DParams) {
  const [active1DKey, setActive1DKey] = useState<string>('');
  const [queueBlockedNotice1D, setQueueBlockedNotice1D] = useState<string | null>(null);
  const catalogGroups: CatalogGroup[] = useMemo(
    () => getCachedCatalogGroups(),
    [catalogItems, settings]
  );
  const queueConfig = useQueueConfig();

  const sortedOrders = useMemo(
    () => sortOrderQueue(orders, queueConfig),
    [orders, queueConfig, settings, catalogItems, catalogGroups]
  );

  const has1DStepsInRoutes = useMemo(() => {
    if (!activeTable) return false;
    return (settings.routes || []).some(
      (r) =>
        r.isActive &&
        (r.steps || []).some(
          (s) =>
            isStepAssignedToTable(s, activeTable.id) &&
            (Boolean(activeTable.is1dProfileCutting) ||
              Boolean(activeTable.is1dRollCutting) ||
              s.operationType === 'profile_1d' ||
              s.operationType === 'roll_1d')
        )
    );
  }, [settings.routes, activeTable]);

  const { ready1DTasks, waitingUpstream1DOrders } = useMemo(() => {
    const tasksList: Array<
      Linear1DCutTask & { queueRank: number; curtainNumber?: number; curtainKey?: string; productVariant?: string }
    > = [];
    const waitingOrders: Array<{
      orderId: string;
      orderNumber: string;
      customerName: string;
      stepName: string;
      waitingFor: string[];
    }> = [];

    if (
      !activeTable ||
      (!activeTable.is1dProfileCutting && !activeTable.is1dRollCutting && !has1DStepsInRoutes)
    ) {
      return { ready1DTasks: tasksList, waitingUpstream1DOrders: waitingOrders };
    }

    sortedOrders.forEach((order) => {
      const rawStatus = (order.status || '').toLowerCase().trim();
      if (
        order.isProductionPosted ||
        rawStatus === 'готово' ||
        rawStatus === 'виконано' ||
        rawStatus === 'на погодженні зміни' ||
        Boolean(order.materialChangeRequest)
      ) {
        return;
      }

      const isNotLaunched =
        order.hasProductionDoc === false ||
        rawStatus === 'нове' ||
        rawStatus === 'очікує запуску' ||
        rawStatus === 'в черзі';
      if (isNotLaunched) return;

      const repairInfo = analyzeRepairOrder(order, settings, catalogItems, catalogGroups);
      if (repairInfo.isRepair) {
        if (repairInfo.disassemblyState !== 'disassembled') return;
        if (!repairInfo.requiresProfileCut && repairInfo.profileActionAfterRevision === 'none') {
          return;
        }
      }

      let orderCurtainOffset = 0;

      order.products.forEach((prod, pIdx) => {
        const prodIdStr = String(prod.id || pIdx + 1);
        const prodQty = Math.max(1, prod.quantity || 1);
        const route = resolveProductRoute(
          prod,
          settings,
          catalogItems,
          catalogGroups,
          repairInfo.isRepair
        );

        const table1DSteps = (route?.steps || []).filter(
          (s) =>
            isStepAssignedToTable(s, activeTable.id) &&
            (Boolean(activeTable.is1dProfileCutting) ||
              Boolean(activeTable.is1dRollCutting) ||
              s.operationType === 'profile_1d' ||
              s.operationType === 'roll_1d')
        );

        if (!route || table1DSteps.length === 0) {
          orderCurtainOffset += prodQty;
          return;
        }

        if (table1DSteps.every((st) => isRouteStepCompletedForOrder(order, route, st, settings))) {
          const hasUnsubmittedOnTable = Object.keys(cutTaskStates).some(
            (tid) =>
              tid.startsWith(`${order.id}-1d-`) &&
              cutTaskStates[tid]?.isCut &&
              !bafCutTaskIds.includes(tid)
          );
          const hasInBatchUnderTable = batchItems.some((b) => b.orderId === order.id);
          if (!hasUnsubmittedOnTable && !hasInBatchUnderTable) {
            orderCurtainOffset += prodQty;
            return;
          }
        }

        const blockedReasons: string[] = [];
        const anyStepReady = table1DSteps.some((st) => {
          const dep = areStepDependenciesMet(order, route, st, settings);
          if (!dep.ready) {
            blockedReasons.push(...dep.waitingForStepNames);
          }
          return dep.ready;
        });

        if (!anyStepReady && blockedReasons.length > 0) {
          if (!waitingOrders.some((w) => w.orderId === order.id)) {
            waitingOrders.push({
              orderId: order.id,
              orderNumber: getPrimaryOrderNumber(order),
              customerName: order.customerName || 'Покупець',
              stepName: table1DSteps.map((s) => s.statusName || s.name).join(', '),
              waitingFor: Array.from(new Set(blockedReasons)),
            });
          }
          orderCurtainOffset += prodQty;
          return;
        }

        (prod.components || []).forEach((comp, cIdx) => {
          const matName = (comp.material || '').trim();
          const matLower = matName.toLowerCase();
          if (!matName || matLower === 'тканина') return;

          const compUnitLower = (comp.unit || '').toLowerCase().trim();
          const isPieceUnit =
            compUnitLower === 'шт' ||
            compUnitLower === 'шт.' ||
            compUnitLower === 'компл' ||
            compUnitLower === 'компл.';

          const hasExplicitStripSpec =
            Number(
              (comp as any).stripsCount ||
                (comp as any).piecesCount ||
                (comp as any).stripLengthMm ||
                0
            ) > 0 || Boolean((comp.variant || '').match(/(\d+)\s*шт.*(\d+)\s*мм/i));

          if (isPieceUnit && !hasExplicitStripSpec) return;

          const catItem = catalogItems.find(
            (c) => (comp.itemId && c.id === comp.itemId) || c.name.toLowerCase() === matLower
          );
          const compGroupId = comp.groupId || catItem?.group_id;
          const compItemId = comp.itemId || catItem?.id;

          const resolveTableModuleForComp = (stepOpType?: string): 'profile_1d' | 'roll_1d' => {
            if (activeTable.is1dRollCutting && !activeTable.is1dProfileCutting) return 'roll_1d';
            if (activeTable.is1dProfileCutting && !activeTable.is1dRollCutting) return 'profile_1d';
            if (stepOpType === 'roll_1d') return 'roll_1d';
            return 'profile_1d';
          };

          const matchedStep = table1DSteps.find((st) => {
            const stepFolders =
              st.consumedFolderIds && st.consumedFolderIds.length > 0
                ? st.consumedFolderIds
                : activeTable.folderIds || [];
            const stepItems = st.consumedItemIds || [];

            return doesItemMatchStepSelection(
              compItemId,
              compGroupId,
              stepFolders,
              stepItems,
              catalogItems,
              catalogGroups
            );
          });

          if (!matchedStep) return;

          const matchedModuleType = resolveTableModuleForComp(matchedStep.operationType);
          const rawTotalQty = Number(comp.quantity ?? comp.totalQuantity ?? 0);

          const stripCalc = resolve1DComponentStrips({
            product: prod,
            component: comp,
            table: activeTable,
            settings,
            catalogItems,
            catalogGroups,
          });

          const piecesCount = stripCalc.totalPiecesCount;
          const stripsPerCurtain = stripCalc.stripsPerCurtain;
          let singleLengthMm = stripCalc.singleLengthMm;

          if (repairInfo.isRepair && repairInfo.initialTubeLengthMm > 0 && matchedModuleType === 'profile_1d') {
            singleLengthMm = repairInfo.initialTubeLengthMm;
          }

          if (singleLengthMm <= 0) return;

          const isOrderUrgent = Boolean(
            order.isUrgent ||
              order.urgentRequest?.status === 'approved' ||
              order.sortIndex === -1
          );

          for (let i = 0; i < piecesCount; i++) {
            const curtainIndexInProd = Math.min(
              prodQty - 1,
              Math.floor(i / Math.max(1, stripsPerCurtain))
            );
            const stripIndexInCurtain = i % Math.max(1, stripsPerCurtain);
            const taskId =
              stripsPerCurtain > 1
                ? `${order.id}-1d-${prod.id || 'p'}-${cIdx}-${curtainIndexInProd}-s${stripIndexInCurtain}`
                : `${order.id}-1d-${prod.id || 'p'}-${cIdx}-${curtainIndexInProd}`;
            const isSubmitted = bafCutTaskIds.includes(taskId);
            const isCut = isSubmitted || Boolean(cutTaskStates[taskId]?.isCut);
            const fullKey = `${matName}${comp.variant ? ` (${comp.variant})` : ''}`.trim();
            const curtainNum = orderCurtainOffset + curtainIndexInProd + 1;

            tasksList.push({
              id: taskId,
              orderId: order.id,
              orderNumber: order.number,
              customerOrderNumber: order.customerOrderNumber || order.number,
              customerRefNumber: order.customerRefNumber,
              customerName: order.customerName || 'Покупець',
              productName: prod.name,
              productVariant: prod.variant || '',
              materialName: matName,
              variantName: comp.variant || '',
              fullMaterialKey: fullKey,
              itemId: compItemId,
              groupId: compGroupId,
              lengthMm: singleLengthMm,
              unit: comp.unit || 'пог.м',
              isUrgent: isOrderUrgent,
              isCut,
              isSubmittedToBas: isSubmitted,
              moduleType: matchedModuleType,
              queueRank: 0,
              curtainKey: `${prodIdStr}__${curtainIndexInProd}`,
              curtainNumber: curtainNum,
              stripsCountForCurtain: stripsPerCurtain,
              totalComponentMeters: Number((rawTotalQty / prodQty).toFixed(3)),
            });
          }
        });

        orderCurtainOffset += prodQty;
      });
    });

    sortedOrders.forEach((order) => {
      (order.activeRecuts || []).forEach((recut) => {
        if (recut.status !== 'pending_recut') return;
        const isForThis1DTable =
          recut.targetTableId === activeTable.id ||
          (!recut.targetTableId &&
            (recut.targetType === 'profile_1d' || recut.targetType === 'roll_1d'));
        if (!isForThis1DTable) return;

        const isSubmitted = bafCutTaskIds.includes(recut.id);
        const isCut = isSubmitted || Boolean(cutTaskStates[recut.id]?.isCut);
        const fullKey = `${recut.materialName}${recut.variantName ? ` (${recut.variantName})` : ''}`.trim();

        tasksList.push({
          id: recut.id,
          orderId: order.id,
          orderNumber: order.number,
          customerOrderNumber: order.customerOrderNumber || order.number,
          customerRefNumber: order.customerRefNumber,
          customerName: order.customerName || 'Покупець',
          productName: `🔄 ПЕРЕРІЗ (Штора #${(recut.pieceIndex || 0) + 1}): ${recut.productName}`,
          productVariant: recut.productVariant || '',
          materialName: recut.materialName,
          variantName: recut.variantName || '',
          fullMaterialKey: fullKey,
          itemId: recut.itemId,
          groupId: recut.groupId,
          lengthMm: recut.lengthMm || 1000,
          unit: recut.unit || 'пог.м',
          isUrgent: true,
          isCut,
          isSubmittedToBas: isSubmitted,
          moduleType: recut.targetType === 'roll_1d' ? 'roll_1d' : 'profile_1d',
          queueRank: 0,
          curtainKey: recut.pieceIndex !== undefined ? `recut__${recut.pieceIndex}` : undefined,
          curtainNumber: (recut.pieceIndex || 0) + 1,
        });
      });
    });

    // Сортуємо задачі (термінові першими, далі порядок замовлень та Штора #1 → #2 → ...)
    tasksList.sort((a, b) => {
      if (a.isUrgent !== b.isUrgent) return a.isUrgent ? -1 : 1;
      const idxA = sortedOrders.findIndex((o) => o.id === a.orderId);
      const idxB = sortedOrders.findIndex((o) => o.id === b.orderId);
      if (idxA !== idxB) return idxA - idxB;
      return (a.curtainNumber ?? 0) - (b.curtainNumber ?? 0);
    });

    const tableOrderRankMap = new Map<string, number>();
    let rankCounter = 0;
    tasksList.forEach((t) => {
      if (!tableOrderRankMap.has(t.orderId)) {
        rankCounter += 1;
        tableOrderRankMap.set(t.orderId, rankCounter);
      }
      t.queueRank = tableOrderRankMap.get(t.orderId) || 1;
    });

    return { ready1DTasks: tasksList, waitingUpstream1DOrders: waitingOrders };
  }, [
    sortedOrders,
    activeTable,
    has1DStepsInRoutes,
    settings,
    catalogItems,
    catalogGroups,
    bafCutTaskIds,
    cutTaskStates,
    batchItems,
  ]);

  const linear1DKeys = useMemo(() => {
    const keys = Array.from(new Set(ready1DTasks.map((t) => t.fullMaterialKey)));
    const getMinRank = (key: string) => {
      const items = ready1DTasks.filter((t) => t.fullMaterialKey === key);
      const uncut = items.filter((t) => !t.isCut);
      const pool = uncut.length > 0 ? uncut : items;
      return pool.reduce((min, t) => Math.min(min, t.queueRank ?? 999), 999);
    };
    return keys.sort((a, b) => {
      const aUrgent = ready1DTasks.some((t) => t.fullMaterialKey === a && t.isUrgent && !t.isCut);
      const bUrgent = ready1DTasks.some((t) => t.fullMaterialKey === b && t.isUrgent && !t.isCut);
      if (aUrgent && !bUrgent) return -1;
      if (!aUrgent && bUrgent) return 1;
      const rankDiff = getMinRank(a) - getMinRank(b);
      if (rankDiff !== 0) return rankDiff;
      return a.localeCompare(b);
    });
  }, [ready1DTasks]);

  const current1DKey =
    active1DKey && linear1DKeys.includes(active1DKey) ? active1DKey : linear1DKeys[0] || '';

  const current1DTasks = useMemo(
    () => ready1DTasks.filter((t) => t.fullMaterialKey === current1DKey),
    [ready1DTasks, current1DKey]
  );

  const handleToggle1DCut = useCallback(
    (
      taskIdOrIds: string | string[],
      options?: {
        confirmPack?: boolean;
        unconfirmPack?: boolean;
        forceCutValue?: boolean;
      }
    ) => {
      const targetIds = Array.isArray(taskIdOrIds) ? taskIdOrIds : [taskIdOrIds];
      if (targetIds.length === 0) return;

      const firstTask = ready1DTasks.find((t) => t.id === targetIds[0]);
      if (!firstTask) return;

      const parentOrder = sortedOrders.find((o) => o.id === firstTask.orderId);
      const anyUncut = targetIds.some((id) => !cutTaskStates[id]?.isCut);
      const nextCut =
        options?.forceCutValue !== undefined
          ? options.forceCutValue
          : options?.confirmPack
          ? true
          : anyUncut;

      if (parentOrder && queueConfig.strictQueueEnforcement && nextCut) {
        const queueCheck = canTakeOrderInWork(parentOrder, sortedOrders, true);
        if (!queueCheck.allowed) {
          setQueueBlockedNotice1D(
            `Порушення черги! Спочатку виконайте термінове замовлення #${queueCheck.blockingOrderNumber}.`
          );
          return;
        }
      }
      setQueueBlockedNotice1D(null);

      const updatedTaskStates = { ...cutTaskStates };
      const isMultiStripRoll =
        firstTask.moduleType === 'roll_1d' && (firstTask.stripsCountForCurtain || 1) > 1;
      const baseId = firstTask.id.replace(/-s\d+$/, '');
      const packDoneKey = `${baseId}__pack_done`;

      const allPackTasks = ready1DTasks.filter(
        (t) => t.id.replace(/-s\d+$/, '') === baseId
      );
      const allPackIdSet = new Set(allPackTasks.map((t) => t.id));
      const targetIdSet = new Set(targetIds);

      let nextBatchItems = [...batchItems];

      if (isMultiStripRoll) {
        if (options?.confirmPack) {
          // Підтвердження всієї пачки штори: всі смужки відмічаються готовими і пачка кладеться під стіл
          allPackTasks.forEach((tObj) => {
            const cur = updatedTaskStates[tObj.id] || { isCut: false, isRotated: false };
            updatedTaskStates[tObj.id] = { ...cur, isCut: true };
          });
          updatedTaskStates[packDoneKey] = { isCut: true, isRotated: false };

          nextBatchItems = nextBatchItems.filter((b) => !allPackIdSet.has(b.taskId));
          allPackTasks.forEach((tObj) => {
            nextBatchItems.push({
              taskId: tObj.id,
              orderId: tObj.orderId,
              orderNumber: tObj.customerOrderNumber || tObj.orderNumber,
              productName: `Штора #${tObj.curtainNumber || 1}: ${tObj.materialName} (${tObj.lengthMm} мм)`,
              qty: 1,
            });
          });
        } else if (options?.unconfirmPack) {
          // Повернення пачки з-під столу назад у роботу на стіл
          updatedTaskStates[packDoneKey] = { isCut: false, isRotated: false };
          if (options.forceCutValue === false) {
            targetIds.forEach((tid) => {
              const cur = updatedTaskStates[tid] || { isCut: false, isRotated: false };
              updatedTaskStates[tid] = { ...cur, isCut: false };
            });
          }
          nextBatchItems = nextBatchItems.filter((b) => !allPackIdSet.has(b.taskId));
        } else {
          // Поштучне відмічання смужок (+1 / -1) без автоматичного скидання штори під стіл
          for (const tid of targetIds) {
            const cur = updatedTaskStates[tid] || { isCut: false, isRotated: false };
            updatedTaskStates[tid] = { ...cur, isCut: nextCut };
          }
          updatedTaskStates[packDoneKey] = { isCut: false, isRotated: false };
          nextBatchItems = nextBatchItems.filter((b) => !allPackIdSet.has(b.taskId));
        }
      } else {
        // Стандартний поштучний режим (1D-Профіль або 1 смуга = 1 штора)
        nextBatchItems = nextBatchItems.filter((b) => !targetIdSet.has(b.taskId));
        for (const tid of targetIds) {
          const tObj = ready1DTasks.find((t) => t.id === tid);
          if (!tObj) continue;
          const cur = updatedTaskStates[tid] || { isCut: false, isRotated: false };
          updatedTaskStates[tid] = { ...cur, isCut: nextCut };
          if (nextCut) {
            nextBatchItems.push({
              taskId: tid,
              orderId: tObj.orderId,
              orderNumber: tObj.customerOrderNumber || tObj.orderNumber,
              productName: `Штора #${tObj.curtainNumber || 1}: ${tObj.materialName} (${tObj.lengthMm} мм)`,
              qty: 1,
            });
          }
        }
      }

      setCutTaskStates(updatedTaskStates);
      saveBatchItems(nextBatchItems, true);

      persistCutterStateToBas({
        taskStates: updatedTaskStates,
        batchItems: nextBatchItems,
      });

      if (nextCut && firstTask.id.startsWith('recut-') && parentOrder) {
        api
          .sendStageEvent({
            orderId: parentOrder.id,
            orderNumber: parentOrder.number,
            resolvedRecutId: firstTask.id,
            stage: 'cutting_profile',
            status: 'completed',
            statusName: parentOrder.status,
            operator: operatorName,
            workplace: activeTable?.name || 'Стіл 1D-порізки',
            quantity: 1,
            reason: `✅ Переріз 1D виконано (${firstTask.materialName} — ${firstTask.lengthMm} мм) і передано назад на збірку.`,
          })
          .catch(() => {});
      }
    },
    [
      ready1DTasks,
      sortedOrders,
      queueConfig.strictQueueEnforcement,
      cutTaskStates,
      batchItems,
      operatorName,
      activeTable,
      setCutTaskStates,
      saveBatchItems,
      persistCutterStateToBas,
    ]
  );

  return {
    sortedOrders,
    ready1DTasks,
    waitingUpstream1DOrders,
    linear1DKeys,
    current1DKey,
    current1DTasks,
    queueBlockedNotice1D,
    setActive1DKey,
    handleToggle1DCut,
  };
}