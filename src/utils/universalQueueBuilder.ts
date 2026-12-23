import type {
  ProductionOrder,
  TechnologySettings,
  CatalogItem,
  CatalogGroup,
  GroupedMaterialStock,
  FabricCutTaskItem,
  MaterialCoverageInfo,
} from '../types/domain';
import { extractProduct2DFabrics, build2DTaskId } from './multiFabricExtractor';
import {
  resolveProductRoute,
  resolveStepEffectiveType,
  doesItemMatchStepSelection,
  isRouteStepCompletedForOrder,
} from './routeEngine';
import { resolve1DComponentStrips } from './roll1dFormulaEngine';
import { parseProductCharacteristics } from './characteristicParser';
import { normalizeText } from './fabricParser';

const isMaterialInWorkshopStock = (
  materialName: string,
  variantName: string | undefined,
  warehouseStock: GroupedMaterialStock[],
  targetProductionWarehouse: string
): boolean => {
  if (!materialName) return false;
  const cleanMat = normalizeText(materialName);
  const cleanVar = normalizeText(variantName || '');
  const fullQuery = cleanVar ? `${cleanMat} ${cleanVar}` : cleanMat;

  const isWorkshopWh = (wh?: string) => {
    if (!wh) return false;
    const w = wh.toLowerCase().trim();
    if (targetProductionWarehouse && w === targetProductionWarehouse) return true;
    return w.includes('виробництв') || w.includes('цех');
  };

  return warehouseStock.some((s) => {
    const sMat = normalizeText(s.materialName || '');
    const sVar = normalizeText(s.variantName || '');
    const sFull = sVar ? `${sMat} ${sVar}` : sMat;

    const nameMatches = cleanVar
      ? sFull === fullQuery || (sMat === cleanMat && sVar === cleanVar) || sFull.includes(fullQuery)
      : sMat === cleanMat || sFull === cleanMat || cleanMat.includes(sMat) || sMat.includes(cleanMat);

    if (!nameMatches) return false;
    if ((s.totalProductionStock ?? 0) > 0) return true;
    return (s.rolls || []).some((r) => r.quantity > 0 && isWorkshopWh(r.warehouse));
  });
};

/**
 * Універсальне обчислення матеріального покриття замовлення в цеху для будь-яких маршрутів:
 * підтримує 2D-тканини, 1D-рулони, 1D-профілі та нові типи виробів.
 */
export function evaluateOrderMaterialCoverage(
  order: ProductionOrder,
  warehouseStock: GroupedMaterialStock[],
  settings: TechnologySettings,
  catalogItems: CatalogItem[],
  catalogGroups: CatalogGroup[]
): MaterialCoverageInfo {
  const targetProdWh = (settings.productionWarehouse || '').trim().toLowerCase();
  let totalItems = 0;
  let inWorkshopItems = 0;
  let missingItems = 0;

  (order.products || []).forEach((prod) => {
    const qty = Math.max(1, prod.quantity || 1);
    totalItems += qty;

    const route = resolveProductRoute(prod, settings, catalogItems, catalogGroups, order.isRepair);
    const has2DStep = Boolean(
      route?.steps?.some((s) => resolveStepEffectiveType(s, settings) === 'material_consuming')
    );
    const steps1D = (route?.steps || []).filter((s) => {
      const t = resolveStepEffectiveType(s, settings);
      return t === 'roll_1d' || t === 'profile_1d';
    });

    const checks: boolean[] = [];

    if (has2DStep || !route) {
      const fabricSlots = extractProduct2DFabrics(prod, settings, catalogItems, catalogGroups);
      fabricSlots.forEach((slot) => {
        if (slot.fabricName) {
          checks.push(
            isMaterialInWorkshopStock(
              slot.materialName || slot.fabricName,
              slot.variantName,
              warehouseStock,
              targetProdWh
            )
          );
        }
      });
    }

    if (steps1D.length > 0) {
      (prod.components || []).forEach((comp) => {
        const matName = (comp.material || '').trim();
        if (!matName || matName.toLowerCase() === 'тканина') return;
        const unitLower = (comp.unit || '').toLowerCase().trim();
        const isPiece =
          unitLower === 'шт' ||
          unitLower === 'шт.' ||
          unitLower === 'компл' ||
          unitLower === 'компл.';
        if (isPiece) return;

        const catItem = catalogItems.find(
          (c) => (comp.itemId && c.id === comp.itemId) || c.name.toLowerCase() === matName.toLowerCase()
        );
        const compGroupId = comp.groupId || catItem?.group_id;
        const compItemId = comp.itemId || catItem?.id;

        const matches1D = steps1D.some((st) => {
          const table = (settings.cuttingTables || []).find(
            (t) =>
              t.id === st.workstationId ||
              (Array.isArray(st.workstationIds) && st.workstationIds.includes(t.id))
          );
          const stepFolders =
            st.consumedFolderIds && st.consumedFolderIds.length > 0
              ? st.consumedFolderIds
              : table?.folderIds || [];
          return doesItemMatchStepSelection(
            compItemId,
            compGroupId,
            stepFolders,
            st.consumedItemIds || [],
            catalogItems,
            catalogGroups
          );
        });

        if (matches1D) {
          checks.push(
            isMaterialInWorkshopStock(matName, comp.variant, warehouseStock, targetProdWh)
          );
        }
      });
    }

    // Якщо виріб не має ні 2D-тканини, ні 1D-матеріалів — беремо перший реальний компонент специфікації
    if (checks.length === 0 && (prod.components || []).length > 0) {
      const firstRealComp = prod.components.find(
        (c) => c.material && c.material.trim().toLowerCase() !== 'тканина'
      );
      if (firstRealComp) {
        checks.push(
          isMaterialInWorkshopStock(
            firstRealComp.material,
            firstRealComp.variant,
            warehouseStock,
            targetProdWh
          )
        );
      }
    }

    const covered = checks.length > 0 && checks.every(Boolean);
    if (covered) {
      inWorkshopItems += qty;
    } else {
      missingItems += qty;
    }
  });

  return {
    totalItems,
    inWorkshopItems,
    missingItems,
    hasPartialStock: inWorkshopItems > 0 && missingItems > 0,
  };
}

/**
 * Універсально формує елементи черги (штори/деталі) для верхньої стрічки та стопки Диспетчера:
 * працює однаково для 2D-ролет, День-Ніч, 1D-вертикальних, 1D-профілів, ремонтів та нових типів виробів.
 */
export function buildUniversalOrderTasksForDispatcher(
  order: ProductionOrder,
  settings: TechnologySettings,
  catalogItems: CatalogItem[],
  catalogGroups: CatalogGroup[],
  cutTaskIds: string[]
): Array<FabricCutTaskItem & { variant?: string }> {
  const cutSet = new Set(cutTaskIds);
  const allTasks: Array<FabricCutTaskItem & { variant?: string }> = [];
  let curtainCounter = 0;

  (order.products || []).forEach((prod, pIdx) => {
    const qty = Math.max(1, prod.quantity || 1);
    const prodIdStr = String(prod.id || pIdx + 1);
    const route = resolveProductRoute(prod, settings, catalogItems, catalogGroups, order.isRepair);
    const orderedSteps = [...(route?.steps || [])].sort((a, b) => a.stepNumber - b.stepNumber);

    const step2D = orderedSteps.find(
      (s) => resolveStepEffectiveType(s, settings) === 'material_consuming'
    );
    const steps1D = orderedSteps.filter((s) => {
      const t = resolveStepEffectiveType(s, settings);
      return t === 'roll_1d' || t === 'profile_1d';
    });

    const parsed = parseProductCharacteristics(prod, settings, catalogItems, catalogGroups, order.isRepair);

    // Варіант 1: маршрут має 2D-розкрій
    if (step2D) {
      const fabricSlots = extractProduct2DFabrics(prod, settings, catalogItems, catalogGroups);
      if (fabricSlots.length > 0) {
        for (let i = 0; i < qty; i++) {
          curtainCounter += 1;
          const curtainKey = `${prodIdStr}__${i}`;
          fabricSlots.forEach((slot) => {
            const slotBadge = slot.isMultiFabric
              ? ` [${slot.slotIndex}/${slot.totalSlots}${
                  slot.zoneLabel ? ` ${slot.zoneLabel}` : ''
                }]`
              : '';
            const tid = build2DTaskId(order.id, prodIdStr, i, slot.slotIndex, slot.totalSlots);
            allTasks.push({
              id: tid,
              orderId: order.id,
              orderNumber: order.number,
              customerOrderNumber: order.customerOrderNumber || order.number,
              customerRefNumber: order.customerRefNumber,
              customerName: order.customerName || 'Покупець',
              productName: `${prod.name}${slotBadge}`,
              fabricName: slot.fabricName || parsed.fabricOrMaterial || 'Тканина',
              cutWidthMm: slot.cutWidthMm || parsed.cutWidthMm,
              cutHeightMm: slot.cutHeightMm || parsed.cutHeightMm,
              orderWidthMm: slot.orderWidthMm || parsed.orderWidthMm,
              orderHeightMm: slot.orderHeightMm || parsed.orderHeightMm,
              isRotated90: false,
              isCut:
                order.fabricStatus === 'ready' ||
                isRouteStepCompletedForOrder(order, route!, step2D, settings) ||
                cutSet.has(tid),
              isUrgent: Boolean(order.isUrgent || order.urgentRequest?.status === 'approved'),
              variant: prod.variant,
              curtainKey,
              curtainNumber: curtainCounter,
              productId: prodIdStr,
              productItemId: parsed.productItemId,
              productGroupId: parsed.productGroupId,
            });
          });
        }
        return;
      }
    }

    // Варіант 2: 1D-маршрут (вертикальні ламелі, рулонний 1D або профільний 1D)
    if (steps1D.length > 0 && (prod.components || []).length > 0) {
      let pushedAny1D = false;

      for (let i = 0; i < qty; i++) {
        curtainCounter += 1;
        const curtainKey = `${prodIdStr}__${i}`;

        (prod.components || []).forEach((comp, cIdx) => {
          const matName = (comp.material || '').trim();
          if (!matName || matName.toLowerCase() === 'тканина') return;
          const unitLower = (comp.unit || '').toLowerCase().trim();
          const isPieceUnit =
            unitLower === 'шт' ||
            unitLower === 'шт.' ||
            unitLower === 'компл' ||
            unitLower === 'компл.';
          const hasExplicitStripSpec =
            Number(
              (comp as any).stripsCount ||
                (comp as any).piecesCount ||
                (comp as any).stripLengthMm ||
                0
            ) > 0 || Boolean((comp.variant || '').match(/(\d+)\s*шт.*(\d+)\s*мм/i));
          if (isPieceUnit && !hasExplicitStripSpec) return;

          const catItem = catalogItems.find(
            (c) =>
              (comp.itemId && c.id === comp.itemId) ||
              (c.name || '').toLowerCase() === matName.toLowerCase()
          );
          const compGroupId = comp.groupId || catItem?.group_id;
          const compItemId = comp.itemId || catItem?.id;

          const matchedStep = steps1D.find((st) => {
            const tbl = (settings.cuttingTables || []).find(
              (t) =>
                t.id === st.workstationId ||
                (Array.isArray(st.workstationIds) && st.workstationIds.includes(t.id))
            );
            const folders =
              st.consumedFolderIds && st.consumedFolderIds.length > 0
                ? st.consumedFolderIds
                : tbl?.folderIds || [];
            return doesItemMatchStepSelection(
              compItemId,
              compGroupId,
              folders,
              st.consumedItemIds || [],
              catalogItems,
              catalogGroups
            );
          });

          if (!matchedStep) return;

          const tbl = (settings.cuttingTables || []).find(
            (t) =>
              t.id === matchedStep.workstationId ||
              (Array.isArray(matchedStep.workstationIds) &&
                matchedStep.workstationIds.includes(t.id))
          );

          const stripCalc = resolve1DComponentStrips({
            product: prod,
            component: comp,
            table: tbl,
            settings,
            catalogItems,
            catalogGroups,
          });
          if (stripCalc.singleLengthMm <= 0) return;

          const baseId = `${order.id}-1d-${prodIdStr}-${cIdx}-${i}`;
          let stripsCut = 0;
          if (stripCalc.stripsPerCurtain > 1) {
            for (let s = 0; s < stripCalc.stripsPerCurtain; s++) {
              if (cutSet.has(`${baseId}-s${s}`)) stripsCut++;
            }
          } else if (cutSet.has(baseId)) {
            stripsCut = 1;
          }
          const isStepDone = Boolean(
            route && isRouteStepCompletedForOrder(order, route, matchedStep, settings)
          );
          const label = `${matName}${comp.variant ? ` (${comp.variant})` : ''}${
            stripCalc.stripsPerCurtain > 1 ? ` [${stripsCut}/${stripCalc.stripsPerCurtain} смуг]` : ''
          }`;

          pushedAny1D = true;
          allTasks.push({
            id: baseId,
            orderId: order.id,
            orderNumber: order.number,
            customerOrderNumber: order.customerOrderNumber || order.number,
            customerRefNumber: order.customerRefNumber,
            customerName: order.customerName || 'Покупець',
            productName: label,
            fabricName: matName,
            cutWidthMm: stripCalc.singleLengthMm,
            cutHeightMm: 0,
            orderWidthMm: parsed.orderWidthMm,
            orderHeightMm: parsed.orderHeightMm,
            isRotated90: false,
            isCut: isStepDone || stripsCut >= stripCalc.stripsPerCurtain,
            isUrgent: Boolean(order.isUrgent || order.urgentRequest?.status === 'approved'),
            variant: prod.variant,
            curtainKey,
            curtainNumber: curtainCounter,
            productId: prodIdStr,
            productItemId: parsed.productItemId,
            productGroupId: parsed.productGroupId,
          });
        });
      }

      if (pushedAny1D) return;
      curtainCounter -= qty;
    }

    // Варіант 3: універсальний fallback (новий тип штор, ремонт або збірка без окремого 2D/1D кроку)
    const fallbackFabricLabel =
      parsed.fabricOrMaterial ||
      (prod.components || []).find((c) => c.material && c.material.toLowerCase() !== 'тканина')
        ?.material ||
      route?.name ||
      'Виріб';

    const allRouteStepsDone =
      orderedSteps.length > 0 &&
      orderedSteps.every((s) => isRouteStepCompletedForOrder(order, route!, s, settings));

    for (let i = 0; i < qty; i++) {
      curtainCounter += 1;
      const curtainKey = `${prodIdStr}__${i}`;
      const tid = `${order.id}-${prodIdStr}-${i}`;
      const isAnyCutMatch =
        cutSet.has(tid) ||
        allRouteStepsDone ||
        order.fabricStatus === 'ready' ||
        orderedSteps.some((s) =>
          cutSet.has(`${order.id}-st-${s.workstationId}-${prodIdStr}-${i}`)
        );

      allTasks.push({
        id: tid,
        orderId: order.id,
        orderNumber: order.number,
        customerOrderNumber: order.customerOrderNumber || order.number,
        customerRefNumber: order.customerRefNumber,
        customerName: order.customerName || 'Покупець',
        productName: prod.name,
        fabricName: fallbackFabricLabel,
        cutWidthMm: parsed.cutWidthMm || parsed.orderWidthMm,
        cutHeightMm: parsed.cutHeightMm || parsed.orderHeightMm,
        orderWidthMm: parsed.orderWidthMm,
        orderHeightMm: parsed.orderHeightMm,
        isRotated90: false,
        isCut: isAnyCutMatch,
        isUrgent: Boolean(order.isUrgent || order.urgentRequest?.status === 'approved'),
        variant: prod.variant,
        curtainKey,
        curtainNumber: curtainCounter,
        productId: prodIdStr,
        productItemId: parsed.productItemId,
        productGroupId: parsed.productGroupId,
      });
    }
  });

  return allTasks;
}
