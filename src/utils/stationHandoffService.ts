import type {ProductionOrder, ProductItem, TechnologySettings, CatalogItem, CatalogGroup, ProductionRoute, 
  RouteStepConfig, RouteStepType, CuttingTableConfig, CutterLiveState, ConsumedPackagingItem, CuttingAct,
} from '../types/domain';
import { convertSpecQtyToMm, resolve1DComponentStrips } from './roll1dFormulaEngine';
import { resolve2DPlisseFolds } from './plisse2dFormulaEngine';
import { extractProduct2DFabrics, getExpected2DTaskIdsForCurtain,} from './multiFabricExtractor';
import {
  getTechnologySettings,
  getCachedCatalogItems,
  getCachedCatalogGroups,
  getProductionWarehouseName,
  getFinishedGoodsWarehouseName,
} from './fabricParser';
import {
  isStepAssignedToTable,
  resolveStepEffectiveType,
  doesItemMatchStepSelection,
  isRouteStepCompletedForOrder,
} from './routeEngine';
import { api } from '../api/client';

export interface StepIncomingPart {
  fromStepId: string;
  fromStepNumber: number;
  fromStepName: string;
  fromTableId: string;
  targetType: 'fabric_2d' | 'profile_1d' | 'roll_1d' | 'sub_assembly';
  materialName: string;
  variantName?: string;
  itemId?: string;
  groupId?: string;
  widthMm?: number;
  heightMm?: number;
  lengthMm?: number;
  title: string;
  dimensionsText: string;
  quantity: number;
  unit: string;
}

export interface StepOwnLinear1DRollItem {
  itemId?: string;
  groupId?: string;
  material: string;
  variant?: string;
  fullKey: string;
  singleLengthMm: number;
  unitQuantityMeters: number;
  totalQuantityMeters: number;
  unit: string;
}

export interface ResolvedStepProductHandoff {
  incomingFromUpstream: StepIncomingPart[];
  ownLinear1DRolls: StepOwnLinear1DRollItem[];
  ownBoundComponents: Array<{
    itemId?: string;
    groupId?: string;
    material: string;
    variant?: string;
    quantity: number;
    unitQuantity: number;
    unit: string;
    isLinearRoll?: boolean;
    singleLengthMm?: number;
  }>;
}

export interface EnrichedConsumedMaterialItem extends ConsumedPackagingItem {
  variantName?: string;
}

export function resolveStepComponentsForProduct(
  product: ProductItem,
  route: ProductionRoute,
  targetStep: RouteStepConfig,
  customSettings?: TechnologySettings,
  customCatalog?: CatalogItem[],
  customGroups?: CatalogGroup[]
): ResolvedStepProductHandoff {
  const settings: TechnologySettings = customSettings || getTechnologySettings();
  const catalogItems: CatalogItem[] = customCatalog || getCachedCatalogItems();
  const catalogGroups: CatalogGroup[] = customGroups || getCachedCatalogGroups();

  const targetTable: CuttingTableConfig | undefined = (settings.cuttingTables || []).find(
    (t: CuttingTableConfig) => isStepAssignedToTable(targetStep, t.id)
  );
  const isTargetTable1DRollEnabled = Boolean(targetTable?.is1dRollCutting);

  const directDepIds = new Set<string>(targetStep.dependsOnStepIds || []);
  const directUpstreamSteps: RouteStepConfig[] = (route.steps || [])
    .filter((s: RouteStepConfig) => directDepIds.has(s.id))
    .sort((a: RouteStepConfig, b: RouteStepConfig) => a.stepNumber - b.stepNumber);

  const incomingFromUpstream: StepIncomingPart[] = [];
  const prodQty = Math.max(1, product.quantity || 1);

  const tailMatch = (product.variant || '')
    .trim()
    .match(/\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)(?:\s+(ліве|праве|левое|правое))?\s*$/i);
  const orderW = tailMatch ? parseFloat(tailMatch[1].replace(',', '.')) : 0;
  const orderH = tailMatch ? parseFloat(tailMatch[2].replace(',', '.')) : 0;
  const orderWMm = orderW > 20 ? Math.round(orderW) : Math.round(orderW * 1000);
  const orderHMm = orderH > 20 ? Math.round(orderH) : Math.round(orderH * 1000);

  let cleanFabricName = (product.variant || product.name || 'Тканина').trim();
  if (tailMatch && tailMatch.index !== undefined) {
    cleanFabricName = product.variant.slice(0, tailMatch.index).trim();
  }

  for (const upStep of directUpstreamSteps) {
    const upType: RouteStepType = resolveStepEffectiveType(upStep, settings);
    const upFolders: string[] = upStep.consumedFolderIds || [];
    const upItems: string[] = upStep.consumedItemIds || [];
    const upTable: CuttingTableConfig | undefined = (settings.cuttingTables || []).find(
      (t: CuttingTableConfig) => isStepAssignedToTable(upStep, t.id)
    );
    const upTableId: string = upTable?.id || upStep.workstationId;
    const upStepLabel: string = upStep.statusName || upStep.name;

    if (upType === 'material_consuming') {
      const isPlisse = Boolean(upTable?.isPlisse2dTable);
      const fabricSlots = extractProduct2DFabrics(
        product,
        settings,
        catalogItems,
        catalogGroups,
        upTable,
        upStep
      );

      for (const slot of fabricSlots) {
        const plisseInfo = isPlisse
          ? resolve2DPlisseFolds({
              table: upTable,
              product,
              fabricName: slot.fabricName,
              fabricItemId: slot.matchedItemId,
              fabricFolderId: slot.folderId,
              cutHeightMm: slot.cutHeightMm,
              catalogItems,
              catalogGroups,
            })
          : null;

        const slotTitle = slot.isMultiFabric
          ? `Полотно ${slot.slotIndex}/${slot.totalSlots}${
              slot.zoneLabel ? ` (${slot.zoneLabel})` : ''
            }: ${slot.fabricName}`
          : `Полотно після 2D-розкрою (${slot.fabricName})`;

        incomingFromUpstream.push({
          fromStepId: upStep.id,
          fromStepNumber: upStep.stepNumber,
          fromStepName: upStepLabel,
          fromTableId: upTableId,
          targetType: 'fabric_2d',
          materialName: slot.fabricName,
          variantName: slot.variantName || undefined,
          itemId: slot.matchedItemId,
          groupId: slot.folderId,
          widthMm: slot.cutWidthMm,
          heightMm: slot.cutHeightMm,
          title: slotTitle,
          dimensionsText:
            plisseInfo && plisseInfo.roundedFolds > 0
              ? `${slot.cutWidthMm} мм • 🪗 ${plisseInfo.roundedFolds} скл. (${slot.cutHeightMm} мм)`
              : `${slot.cutWidthMm}×${slot.cutHeightMm} мм`,
          quantity: prodQty,
          unit: 'шт',
        });
      }
      continue;
    }

    if (upType === 'labor_only' || upTable?.isIntermediateTable) {
      incomingFromUpstream.push({
        fromStepId: upStep.id,
        fromStepNumber: upStep.stepNumber,
        fromStepName: upStepLabel,
        fromTableId: upTableId,
        targetType: 'sub_assembly',
        materialName: cleanFabricName,
        widthMm: orderWMm || 800,
        heightMm: orderHMm || 1500,
        title: `Підрізане полотно з «${upStepLabel}» (${cleanFabricName})`,
        dimensionsText: `${orderWMm || 800}×${orderHMm || 1500} мм`,
        quantity: prodQty,
        unit: 'шт',
      });
      continue;
    }

    const isSequentialAssembly =
      upType === 'assembly' &&
      upTable?.assemblyMode !== 'parallel' &&
      !upStep.isParallel &&
      (upStep.dependsOnStepIds?.length || 0) > 0;

    if (isSequentialAssembly) {
      incomingFromUpstream.push({
        fromStepId: upStep.id,
        fromStepNumber: upStep.stepNumber,
        fromStepName: upStepLabel,
        fromTableId: upTableId,
        targetType: 'sub_assembly',
        materialName: product.name,
        widthMm: orderWMm || 800,
        heightMm: orderHMm || 1500,
        title: `Зібрана штора з «${upStepLabel}» (${product.name})`,
        dimensionsText: `${orderWMm || 800}×${orderHMm || 1500} мм`,
        quantity: prodQty,
        unit: 'шт',
      });
      continue;
    }

    const kitParts: string[] = [];
    const isPure1DCutter =
      Boolean(upTable?.is1dProfileCutting) ||
      Boolean(upTable?.is1dRollCutting && !upTable?.isAssemblyTable && !upTable?.isIntermediateTable) ||
      ((upType === 'profile_1d' || upType === 'roll_1d') && !upTable?.isAssemblyTable);

    for (const comp of product.components || []) {
      const matName = (comp.material || '').trim();
      if (!matName || matName.toLowerCase() === 'тканина') continue;

      const catItem = catalogItems.find(
        (c) =>
          (comp.itemId && c.id === comp.itemId) ||
          c.name.toLowerCase() === matName.toLowerCase()
      );
      const cItemId = comp.itemId || catItem?.id;
      const cGroupId = comp.groupId || catItem?.group_id;

      const matchesUpstream = doesItemMatchStepSelection(
        cItemId,
        cGroupId,
        upFolders,
        upItems,
        catalogItems,
        catalogGroups
      );

      if (!matchesUpstream) continue;

      const rawTotal = Number(comp.quantity ?? comp.totalQuantity ?? 0);
      const unitQty = Number((rawTotal / prodQty).toFixed(3));
      const unitLower = (comp.unit || '').toLowerCase().trim();
      const isLinear = unitLower.includes('пог') || unitLower === 'м';
      const stripCalc = isLinear
        ? resolve1DComponentStrips({
            product,
            component: comp,
            table: upTable,
            settings,
            catalogItems,
            catalogGroups,
          })
        : { singleLengthMm: 0, stripsPerCurtain: 1, totalPiecesCount: prodQty };
      const singleLenMm = stripCalc.singleLengthMm;
      const stripsPerCurtain = stripCalc.stripsPerCurtain;
      const isRoll1D = Boolean(upTable?.is1dRollCutting || upType === 'roll_1d');

      if (isPure1DCutter && isLinear) {
        incomingFromUpstream.push({
          fromStepId: upStep.id,
          fromStepNumber: upStep.stepNumber,
          fromStepName: upStepLabel,
          fromTableId: upTableId,
          targetType: isRoll1D ? 'roll_1d' : 'profile_1d',
          materialName: matName,
          variantName: comp.variant,
          itemId: cItemId,
          groupId: cGroupId,
          lengthMm: singleLenMm > 0 ? singleLenMm : 1000,
          title: `${matName}${comp.variant ? ` (${comp.variant})` : ''}`,
          dimensionsText:
            stripsPerCurtain > 1 && singleLenMm > 0
              ? `${stripsPerCurtain} ${isRoll1D ? 'смуг' : 'шт'} × ${singleLenMm} мм`
              : singleLenMm > 0
              ? `${singleLenMm} мм`
              : `${unitQty} ${comp.unit}`,
          quantity: prodQty * stripsPerCurtain,
          unit: stripsPerCurtain > 1 ? (isRoll1D ? 'смуг' : 'шт') : 'дет.',
        });
      } else {
        const dimLabel =
          isLinear && singleLenMm > 0
            ? `${singleLenMm} мм`
            : `${unitQty} ${comp.unit || 'шт'}`;
        kitParts.push(`${matName}${comp.variant ? ` (${comp.variant})` : ''} [${dimLabel}]`);
      }
    }

    if (kitParts.length > 0) {
      incomingFromUpstream.push({
        fromStepId: upStep.id,
        fromStepNumber: upStep.stepNumber,
        fromStepName: upStepLabel,
        fromTableId: upTableId,
        targetType: 'sub_assembly',
        materialName: kitParts.join(' + '),
        widthMm: orderWMm || 800,
        heightMm: orderHMm || 1500,
        title: `Комплект з «${upStepLabel}»: ${kitParts.join(' + ')}`,
        dimensionsText: `1 компл.`,
        quantity: prodQty,
        unit: 'компл.',
      });
    }
  }

  const ownFolders: string[] = targetStep.consumedFolderIds || [];
  const ownItems: string[] = targetStep.consumedItemIds || [];
  const hasOwnFilter = ownFolders.length > 0 || ownItems.length > 0;

  const ownLinear1DRolls: StepOwnLinear1DRollItem[] = [];
  const ownBoundComponents: ResolvedStepProductHandoff['ownBoundComponents'] = [];

  if (hasOwnFilter) {
    for (const comp of product.components || []) {
      const matName = (comp.material || '').trim();
      if (!matName || matName.toLowerCase() === 'тканина') continue;

      const catItem = catalogItems.find(
        (c) =>
          (comp.itemId && c.id === comp.itemId) ||
          c.name.toLowerCase() === matName.toLowerCase()
      );
      const cItemId = comp.itemId || catItem?.id;
      const cGroupId = comp.groupId || catItem?.group_id;

      const matchesOwn = doesItemMatchStepSelection(
        cItemId,
        cGroupId,
        ownFolders,
        ownItems,
        catalogItems,
        catalogGroups
      );
      if (!matchesOwn) continue;

      const rawQty = Number(comp.quantity ?? comp.totalQuantity ?? 0);
      const unitQty = Number((rawQty / prodQty).toFixed(3));
      const unitLower = (comp.unit || '').toLowerCase().trim();
      const isLinear = unitLower.includes('пог') || unitLower === 'м';

      const singleLengthMm = isLinear
        ? isTargetTable1DRollEnabled
          ? resolve1DComponentStrips({
              product,
              component: comp,
              table: targetTable,
              settings,
              catalogItems,
              catalogGroups,
            }).singleLengthMm
          : Math.round(convertSpecQtyToMm(rawQty, comp.unit) / prodQty)
        : undefined;

      if (isTargetTable1DRollEnabled && isLinear && singleLengthMm && singleLengthMm > 0) {
        ownLinear1DRolls.push({
          itemId: cItemId,
          groupId: cGroupId,
          material: matName,
          variant: comp.variant,
          fullKey: `${matName}${comp.variant ? ` (${comp.variant})` : ''}`.trim(),
          singleLengthMm,
          unitQuantityMeters: unitQty,
          totalQuantityMeters: rawQty,
          unit: comp.unit || 'пог.м',
        });
      }

      ownBoundComponents.push({
        itemId: cItemId,
        groupId: cGroupId,
        material: matName,
        variant: comp.variant,
        quantity: rawQty,
        unitQuantity: unitQty,
        unit: comp.unit || 'шт',
        isLinearRoll: isLinear,
        singleLengthMm,
      });
    }
  }

  return { incomingFromUpstream, ownLinear1DRolls, ownBoundComponents };
}

export function isCurtainReadyFromUpstreamSteps(
  order: ProductionOrder,
  prod: ProductItem,
  prodIdx: number,
  pieceIdx: number,
  route: ProductionRoute | null,
  targetStep: RouteStepConfig | null,
  allTableStates: Record<string, CutterLiveState | null>,
  bafCutTaskIds: string[],
  customSettings?: TechnologySettings
): { ready: boolean; waitingStepNames: string[] } {
  if (
    !route ||
    !targetStep ||
    targetStep.isParallel ||
    !targetStep.dependsOnStepIds ||
    targetStep.dependsOnStepIds.length === 0
  ) {
    return { ready: true, waitingStepNames: [] };
  }

  const settings: TechnologySettings = customSettings || getTechnologySettings();
  const catalogItems: CatalogItem[] = getCachedCatalogItems();
  const catalogGroups: CatalogGroup[] = getCachedCatalogGroups();
  const waitingStepNames: string[] = [];

  for (const depStepId of targetStep.dependsOnStepIds) {
    const depStep: RouteStepConfig | undefined = (route.steps || []).find(
      (s: RouteStepConfig) => s.id === depStepId
    );
    if (!depStep) continue;

    if (isRouteStepCompletedForOrder(order, route, depStep, settings)) {
      continue;
    }

    const depType: RouteStepType = resolveStepEffectiveType(depStep, settings);
    const depTable: CuttingTableConfig | undefined = (settings.cuttingTables || []).find(
      (t: CuttingTableConfig) => isStepAssignedToTable(depStep, t.id)
    );
    const depTableId: string = depTable?.id || depStep.workstationId;
    const liveState: CutterLiveState | null | undefined = allTableStates[depTableId];
    const inBatchTaskIds = new Set<string>(
      (liveState?.batchItems || []).map((b) => b.taskId)
    );

    let isCurtainTransferredFromDep = false;
    let partialProgressNote = '';

    if (depType === 'material_consuming') {
      const expected2DIds = getExpected2DTaskIdsForCurtain(
        order.id,
        prod,
        pieceIdx,
        settings,
        catalogItems,
        catalogGroups
      );

      const allLiveStatesList = Object.values(allTableStates).filter(
        (st): st is CutterLiveState => Boolean(st)
      );

      let readySlotsCount = 0;
      for (const task2dId of expected2DIds) {
        const isCutOnDep =
          Boolean(liveState?.taskStates?.[task2dId]?.isCut) ||
          bafCutTaskIds.includes(task2dId);
        const isCutAnywhere =
          isCutOnDep ||
          allLiveStatesList.some((st) => Boolean(st.taskStates?.[task2dId]?.isCut));
        const isStillInBatchAnywhere = allLiveStatesList.some((st) =>
          (st.batchItems || []).some((b) => b.taskId === task2dId)
        );

        if (isCutAnywhere && !isStillInBatchAnywhere) {
          readySlotsCount++;
        }
      }

      isCurtainTransferredFromDep =
        expected2DIds.length > 0 && readySlotsCount === expected2DIds.length;
      if (!isCurtainTransferredFromDep && expected2DIds.length > 1) {
        partialProgressNote = ` (${readySlotsCount}/${expected2DIds.length} полотен)`;
      }
    } else if (
      (depType === 'profile_1d' || depType === 'roll_1d') &&
      !depTable?.isAssemblyTable
    ) {
      // Перевіряємо, що ВСІ 1D-профілі або 1D-смужки цієї штори порізані та здані зі столу
      const stepFolders =
        depStep.consumedFolderIds && depStep.consumedFolderIds.length > 0
          ? depStep.consumedFolderIds
          : depTable?.folderIds || [];
      const stepItems = depStep.consumedItemIds || [];

      const expected1DTaskKeys: string[] = [];
      (prod.components || []).forEach((comp, cIdx) => {
        const matName = (comp.material || '').trim();
        if (!matName || matName.toLowerCase() === 'тканина') return;
        const unitLower = (comp.unit || '').toLowerCase().trim();
        const isPieceUnit =
          unitLower === 'шт' ||
          unitLower === 'шт.' ||
          unitLower === 'компл' ||
          unitLower === 'компл.';
        if (isPieceUnit) return;

        const catItem = catalogItems.find(
          (c) =>
            (comp.itemId && c.id === comp.itemId) ||
            c.name.toLowerCase() === matName.toLowerCase()
        );
        const compGroupId = comp.groupId || catItem?.group_id;
        const compItemId = comp.itemId || catItem?.id;

        if (
          doesItemMatchStepSelection(
            compItemId,
            compGroupId,
            stepFolders,
            stepItems,
            catalogItems,
            catalogGroups
          )
        ) {
          const stripCalc = resolve1DComponentStrips({
            product: prod,
            component: comp,
            table: depTable,
            settings,
            catalogItems,
            catalogGroups,
          });
          if (stripCalc.stripsPerCurtain > 1) {
            for (let s = 0; s < stripCalc.stripsPerCurtain; s++) {
              expected1DTaskKeys.push(
                `${order.id}-1d-${prod.id || 'p'}-${cIdx}-${pieceIdx}-s${s}`
              );
            }
          } else {
            expected1DTaskKeys.push(`${order.id}-1d-${prod.id || 'p'}-${cIdx}-${pieceIdx}`);
          }
        }
      });

      if (expected1DTaskKeys.length > 0) {
        const allCut = expected1DTaskKeys.every(
          (k) => Boolean(liveState?.taskStates?.[k]?.isCut) || bafCutTaskIds.includes(k)
        );
        const anyStillUnderTable = expected1DTaskKeys.some((k) => inBatchTaskIds.has(k));
        isCurtainTransferredFromDep = allCut && !anyStillUnderTable;
      }
    } else {
      const stTaskId = `${order.id}-st-${depTableId}-${prod.id || prodIdx}-${pieceIdx}`;
      const isDoneOnStation = Boolean(liveState?.taskStates?.[stTaskId]?.isCut);
      isCurtainTransferredFromDep = isDoneOnStation && !inBatchTaskIds.has(stTaskId);
    }

    if (!isCurtainTransferredFromDep) {
      waitingStepNames.push(
        `${depStep.statusName || depStep.name}${partialProgressNote}`
      );
    }
  }

  return {
    ready: waitingStepNames.length === 0,
    waitingStepNames,
  };
}

export function buildConsumedMaterialsForTransferredCurtains(
  order: ProductionOrder,
  route: ProductionRoute | null,
  step: RouteStepConfig | null,
  transferredCurtainIds: string[],
  selectedTableId: string,
  extraPackaging: ConsumedPackagingItem[],
  customSettings?: TechnologySettings,
  customCatalog?: CatalogItem[]
): EnrichedConsumedMaterialItem[] {
  const settings: TechnologySettings = customSettings || getTechnologySettings();
  const catalogItems: CatalogItem[] = customCatalog || getCachedCatalogItems();
  const activeTable: CuttingTableConfig | undefined = (settings.cuttingTables || []).find(
    (t: CuttingTableConfig) => t.id === selectedTableId
  );

  const skip1DRolls = Boolean(activeTable?.is1dRollCutting);
  const aggregated = new Map<string, EnrichedConsumedMaterialItem>();

  if (route && step) {
    const transferredSet = new Set<string>(transferredCurtainIds);

    (order.products || []).forEach((prod, pIdx) => {
      const qty = Math.max(1, prod.quantity || 1);
      let transferredCountForProd = 0;

      for (let q = 0; q < qty; q++) {
        const cid = `${order.id}-st-${selectedTableId}-${prod.id || pIdx}-${q}`;
        if (transferredSet.has(cid)) {
          transferredCountForProd += 1;
        }
      }

      if (transferredCountForProd <= 0) return;

      const handoff = resolveStepComponentsForProduct(
        prod,
        route,
        step,
        settings,
        catalogItems
      );

      for (const comp of handoff.ownBoundComponents) {
        if (skip1DRolls && comp.isLinearRoll) continue;

        const cleanVariant = (comp.variant || '').trim();
        const key = `${comp.itemId || comp.material}__${cleanVariant}__${comp.unit}`;
        const addQty = Number((comp.unitQuantity * transferredCountForProd).toFixed(3));
        if (addQty <= 0) continue;

        const existing = aggregated.get(key);
        if (existing) {
          existing.quantity = Number((existing.quantity + addQty).toFixed(3));
        } else {
          aggregated.set(key, {
            materialId: comp.itemId,
            materialName: comp.material,
            variantName: cleanVariant || undefined,
            quantity: addQty,
            unit: comp.unit,
          });
        }
      }
    });
  }

  for (const pack of extraPackaging) {
    if (!pack || pack.quantity <= 0) continue;
    const key = `${pack.materialId || pack.materialName}____${pack.unit}`;
    const existing = aggregated.get(key);
    if (existing) {
      existing.quantity = Number((existing.quantity + pack.quantity).toFixed(3));
    } else {
      aggregated.set(key, { ...pack });
    }
  }

  return Array.from(aggregated.values());
}

export async function submitConsumedMaterialsAsActsToBas(params: {
  order: ProductionOrder;
  tableId: string;
  operatorId?: string;
  operatorName: string;
  materials: EnrichedConsumedMaterialItem[];
  transferredCurtainIds: string[];
  customSettings?: TechnologySettings;
}): Promise<void> {
  const {
    order,
    tableId,
    operatorId,
    operatorName,
    materials,
    transferredCurtainIds,
    customSettings,
  } = params;

  if (!materials || materials.length === 0) return;

  const settings = customSettings || getTechnologySettings();
  const prodWh = getProductionWarehouseName(settings);
  const fgWh = getFinishedGoodsWarehouseName(settings);
  const firstProdName = order.products?.[0]?.name || 'Виріб';

  for (let idx = 0; idx < materials.length; idx++) {
    const mat = materials[idx];
    if (!mat.materialName || mat.quantity <= 0) continue;

    const actId = `ACT-MAT-${Date.now()}-${idx}`;
    const taskTag = `${
      transferredCurtainIds[0] || `${order.id}-st-${tableId}`
    }__mat_${idx}_${Date.now()}`;

    const actPayload: CuttingAct = {
      id: actId,
      tableId,
      operatorId,
      operatorName,
      fabricName: mat.materialName,
      rollWidthMm: 100,
      seriesName: mat.variantName || '',
      productionWarehouse: prodWh,
      finishedGoodsWarehouse: fgWh,
      totalUnrolledMeters: Number(mat.quantity.toFixed(3)),
      totalUnrolledAreaM2: Number(mat.quantity.toFixed(3)),
      productsAreaM2: Number(mat.quantity.toFixed(3)),
      remnantsAreaM2: 0,
      defectsAreaM2: 0,
      scrapAreaM2: 0,
      wastePercentage: 0,
      items: [
        {
          taskId: taskTag,
          orderId: order.id,
          orderNumber: order.number,
          customerOrderNumber: order.customerOrderNumber || order.number,
          productName: firstProdName,
          cutWidthMm: 100,
          cutHeightMm: Math.max(1, Math.round(mat.quantity * 1000)),
          areaM2: Number(mat.quantity.toFixed(3)),
        },
      ],
      remnants: [],
      defects: [],
      status: 'pending_review',
      createdAt: new Date().toISOString(),
    };

    await api.submitCuttingAct(actPayload);
  }
}

export async function clearOrderStaleTableStatesInBas(
  orderIds: string[],
  customSettings?: TechnologySettings
): Promise<void> {
  if (!orderIds || orderIds.length === 0) return;
  const orderIdSet = new Set(orderIds);
  const settings = customSettings || getTechnologySettings();
  const tables = settings.cuttingTables || [];

  const matchesAnyOrder = (key: string) =>
    orderIds.some((oid) => key.startsWith(`${oid}-`) || key.includes(oid));

  await Promise.all(
    tables.map(async (table) => {
      try {
        const live = await api.getCutterLiveState(table.id);
        if (!live) return;

        let changed = false;
        const nextTaskStates = { ...(live.taskStates || {}) };
        Object.keys(nextTaskStates).forEach((k) => {
          if (matchesAnyOrder(k) && !k.includes('__mat_')) {
            delete nextTaskStates[k];
            changed = true;
          }
        });

        const prevBatch = live.batchItems || [];
        const nextBatch = prevBatch.filter((b) => !orderIdSet.has(b.orderId));
        if (nextBatch.length !== prevBatch.length) {
          changed = true;
        }

        const prevLockedQueue = live.lockedOrderQueueIds || [];
        const nextLockedQueue = prevLockedQueue.filter((oid) => !orderIdSet.has(oid));
        if (nextLockedQueue.length !== prevLockedQueue.length) {
          changed = true;
        }

        const prevCustomOrder = live.customTaskOrder || [];
        const nextCustomOrder = prevCustomOrder.filter((tid) => !matchesAnyOrder(tid));
        if (nextCustomOrder.length !== prevCustomOrder.length) {
          changed = true;
        }

        const nextOrderRollOverrides = { ...(live.orderRollOverrides || {}) };
        Object.keys(nextOrderRollOverrides).forEach((oid) => {
          if (orderIdSet.has(oid)) {
            delete nextOrderRollOverrides[oid];
            changed = true;
          }
        });

        const nextTaskRollOverrides = { ...(live.taskRollOverrides || {}) };
        Object.keys(nextTaskRollOverrides).forEach((tid) => {
          if (matchesAnyOrder(tid)) {
            delete nextTaskRollOverrides[tid];
            changed = true;
          }
        });

        const nextSavedLayouts = { ...(live.savedLayouts || {}) };
        Object.keys(nextSavedLayouts).forEach((rollKey) => {
          const strips = nextSavedLayouts[rollKey];
          if (!Array.isArray(strips)) return;
          let rollChanged = false;
          const cleanedStrips = strips
            .map((strip) => {
              const prevPieces = strip.pieces || [];
              const nextPieces = prevPieces.filter(
                (p) => !matchesAnyOrder(String(p.taskId || (p as any).task?.id || ''))
              );
              if (nextPieces.length !== prevPieces.length) {
                rollChanged = true;
              }
              return { ...strip, pieces: nextPieces };
            })
            .filter(
              (strip) =>
                strip.pieces.length > 0 ||
                strip.isTechnical ||
                strip.isTechnicalDefectStrip
            );
          if (rollChanged) {
            changed = true;
            if (cleanedStrips.length > 0) {
              nextSavedLayouts[rollKey] = cleanedStrips;
            } else {
              delete nextSavedLayouts[rollKey];
            }
          }
        });

        if (changed) {
          await api.saveCutterLiveState({
            ...live,
            tableId: table.id,
            taskStates: nextTaskStates,
            batchItems: nextBatch,
            lockedOrderQueueIds: nextLockedQueue,
            customTaskOrder: nextCustomOrder,
            orderRollOverrides: nextOrderRollOverrides,
            taskRollOverrides: nextTaskRollOverrides,
            savedLayouts: nextSavedLayouts,
            lastUpdated: new Date().toISOString(),
          });
        }
      } catch {}
    })
  );
}