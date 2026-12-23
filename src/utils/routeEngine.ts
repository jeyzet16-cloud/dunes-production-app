import type {
  ProductionOrder,
  ProductItem,
  TechnologySettings,
  CatalogItem,
  CatalogGroup,
  ProductionRoute,
  RouteStepConfig,
  RouteStepType,
} from '../types/domain';
import {
  getTechnologySettings,
  getCachedCatalogItems,
  getCachedCatalogGroups,
} from './fabricParser';

export {
  resolveStepComponentsForProduct,
  isCurtainReadyFromUpstreamSteps,
  buildConsumedMaterialsForTransferredCurtains,
  submitConsumedMaterialsAsActsToBas,
  clearOrderStaleTableStatesInBas,
  type StepIncomingPart,
  type StepOwnLinear1DRollItem,
  type ResolvedStepProductHandoff,
  type EnrichedConsumedMaterialItem,
} from './stationHandoffService';

const RAW_STAGE_LABELS: Record<string, string> = {
  cutting_fabric: 'В роботі: Розкрій тканини',
  cutting_profile: 'В роботі: Порізка профілю',
  alignment: 'В роботі: Проміжний етап',
  assembly: 'В роботі: Збірка',
  qa: 'В роботі: Контроль якості',
  packing: 'В роботі: Пакування',
  packaging: 'В роботі: Пакування',
  repair_disassembly: 'В роботі: Розбірка ремонту',
};

export function formatOrderStatusLabel(status?: string): string {
  const clean = (status || '').trim();
  if (!clean) return 'В роботі';
  const mapped = RAW_STAGE_LABELS[clean.toLowerCase()];
  return mapped || clean;
}

export interface RepairDisassemblyRoutingChoice {
  needsClientTrim: boolean;
  needsRollCut2D: boolean;
  needsProfileCut1D: boolean;
  needsAssembly: boolean;
}

export interface RepairAnalysisResult {
  isRepair: boolean;
  disassemblyState: 'waiting_receipt' | 'waiting_disassembly' | 'disassembled';
  requiresFabricRollCut: boolean;
  isClientMaterialTrimOnly: boolean;
  requiresProfileCut: boolean;
  hasHardwareReplacement: boolean;
  defaultRoutingChoice: RepairDisassemblyRoutingChoice;
  matchedSteps: RouteStepConfig[];
  summaryBadge: string;
  disassemblyHint: string;
  specComponentsSummary: string[];
  postDisassemblyStatusName: string;
  detectedFabricName: string;
  detectedFabricItemId?: string;
  initialWidthMm: number;
  initialHeightMm: number;
  initialTubeLengthMm: number;
  initialBarLengthMm: number;
  profileActionAfterRevision?: 'none' | 'client_trim' | 'replace_stock';
  managerComment: string;
}

export function isStepAssignedToTable(
  step: RouteStepConfig | null | undefined,
  tableId: string
): boolean {
  if (!step || !tableId) return false;
  if (step.workstationId === tableId) return true;
  if (Array.isArray(step.workstationIds) && step.workstationIds.includes(tableId)) {
    return true;
  }
  return false;
}

export function resolveStepEffectiveType(
  step: RouteStepConfig,
  customSettings?: TechnologySettings
): RouteStepType {
  const settings = customSettings || getTechnologySettings();
  const poolIds =
    step.workstationIds && step.workstationIds.length > 0
      ? step.workstationIds
      : [step.workstationId];
  const tables = (settings.cuttingTables || []).filter((t) => poolIds.includes(t.id));

  if (tables.length > 0) {
    if (tables.some((t) => t.is2dCutting)) return 'material_consuming';
    if (tables.some((t) => t.is1dProfileCutting)) return 'profile_1d';
    if (tables.some((t) => t.is1dRollCutting && !t.isAssemblyTable && !t.isIntermediateTable)) {
      return 'roll_1d';
    }
    if (tables.some((t) => t.isIntermediateTable)) return 'labor_only';
    if (tables.some((t) => t.isAssemblyTable)) return 'assembly';
    if (tables.some((t) => t.hasPackaging)) return 'packaging';
    if (tables.some((t) => t.acceptsRepairDisassembly)) return 'repair_disassembly';
  }
  return step.operationType || 'material_consuming';
}

export function getStepsForWorkstation(
  tableId: string,
  customSettings?: TechnologySettings
): Array<{ route: ProductionRoute; step: RouteStepConfig }> {
  const settings = customSettings || getTechnologySettings();
  const matches: Array<{ route: ProductionRoute; step: RouteStepConfig }> = [];

  for (const route of settings.routes || []) {
    if (!route.isActive) continue;
    for (const step of route.steps || []) {
      if (isStepAssignedToTable(step, tableId)) {
        matches.push({ route, step });
      }
    }
  }
  return matches;
}

export function isFolderInTreeSet(
  groupId: string | undefined | null,
  targetFolderIds: Iterable<string>,
  customGroups?: CatalogGroup[]
): boolean {
  if (!groupId) return false;
  const folderSet = new Set(targetFolderIds);
  if (folderSet.size === 0) return false;

  const groups = customGroups || getCachedCatalogGroups();
  const parentMap = new Map<string, string | null | undefined>();
  groups.forEach((g) => parentMap.set(g.id, g.parent_id));

  let curr: string | null | undefined = groupId;
  let depth = 0;
  while (curr && depth < 15) {
    if (folderSet.has(curr)) return true;
    curr = parentMap.get(curr);
    depth++;
  }
  return false;
}

export function getRouteMaterialFolderSets(customSettings?: TechnologySettings) {
  const settings = customSettings || getTechnologySettings();
  const folders2D = new Set<string>(settings.fabricGroupIds || []);
  const items2D = new Set<string>();
  const folders1D = new Set<string>();
  const items1D = new Set<string>();

  (settings.cuttingTables || []).forEach((t) => {
    if (t.is2dCutting) {
      (t.folderIds || []).forEach((fid) => folders2D.add(fid));
    } else if (t.is1dProfileCutting || t.is1dRollCutting) {
      (t.folderIds || []).forEach((fid) => folders1D.add(fid));
    }
  });

  (settings.routes || []).forEach((r) => {
    if (!r.isActive) return;
    (r.steps || []).forEach((s) => {
      const effType = resolveStepEffectiveType(s, settings);
      if (effType === 'material_consuming') {
        (s.consumedFolderIds || []).forEach((fid) => folders2D.add(fid));
        (s.consumedItemIds || []).forEach((iid) => items2D.add(iid));
      } else if (effType === 'profile_1d' || effType === 'roll_1d') {
        (s.consumedFolderIds || []).forEach((fid) => folders1D.add(fid));
        (s.consumedItemIds || []).forEach((iid) => items1D.add(iid));
      }
    });
  });

  return { folders2D, items2D, folders1D, items1D };
}

export function classifyMaterialByRouteFolders(
  params: {
    itemId?: string;
    groupId?: string;
    materialName?: string;
    unit?: string;
    widthMm?: number;
    hasSeries?: boolean;
  },
  customSettings?: TechnologySettings,
  customCatalog?: CatalogItem[],
  customGroups?: CatalogGroup[]
): 'fabric' | 'profile' | 'hardware' {
  const settings = customSettings || getTechnologySettings();
  const catalogItems = customCatalog || getCachedCatalogItems();
  const catalogGroups = customGroups || getCachedCatalogGroups();
  const { folders2D, items2D, folders1D, items1D } = getRouteMaterialFolderSets(settings);

  const matLower = (params.materialName || '').trim().toLowerCase();
  const catItem = catalogItems.find(
    (c) =>
      (params.itemId && c.id === params.itemId) ||
      (matLower && c.name.trim().toLowerCase() === matLower)
  );

  const effectiveItemId = params.itemId || catItem?.id;
  const effectiveGroupId = params.groupId || catItem?.group_id;

  if (effectiveItemId && items2D.has(effectiveItemId)) return 'fabric';
  if (effectiveGroupId && isFolderInTreeSet(effectiveGroupId, folders2D, catalogGroups)) {
    return 'fabric';
  }

  if (effectiveItemId && items1D.has(effectiveItemId)) return 'profile';
  if (effectiveGroupId && isFolderInTreeSet(effectiveGroupId, folders1D, catalogGroups)) {
    return 'profile';
  }

  if (catItem) {
    if (catItem.length_mm && catItem.length_mm >= 1000) return 'profile';
    if (catItem.roll_width_mm && catItem.roll_width_mm > 0 && params.hasSeries) return 'fabric';
  }
  if ((params.widthMm && params.widthMm > 0) || params.hasSeries) return 'fabric';
  if (matLower === 'тканина') return 'fabric';

  return 'hardware';
}

export function resolveProductRoute(
  product: ProductItem | undefined,
  customSettings?: TechnologySettings,
  customCatalog?: CatalogItem[],
  customGroups?: CatalogGroup[],
  isRepairOrder?: boolean
): ProductionRoute | null {
  const settings = customSettings || getTechnologySettings();
  const activeRoutes = (settings.routes || []).filter((r) => r.isActive);
  if (activeRoutes.length === 0) return null;

  const catalogItems = customCatalog || getCachedCatalogItems();
  const catalogGroups = customGroups || getCachedCatalogGroups();

  const pNameLower = (product?.name || '').toLowerCase();
  const catItem = product
    ? catalogItems.find(
        (c) =>
          (product.itemId && c.id === product.itemId) ||
          c.id === product.id ||
          c.name.toLowerCase() === pNameLower
      )
    : undefined;

  const prodFolderId = product?.groupId || catItem?.group_id;
  const prodItemId = product?.itemId || catItem?.id || product?.id;

  const repairRoutes = activeRoutes.filter((r) => Boolean(r.isRepairRoute));
  if (isRepairOrder && repairRoutes.length > 0) {
    const matchedRepair =
      repairRoutes.find(
        (r) =>
          (prodItemId && (r.itemIds || []).includes(prodItemId)) ||
          (prodFolderId && isFolderInTreeSet(prodFolderId, r.folderIds || [], catalogGroups))
      ) || repairRoutes[0];
    return matchedRepair;
  }

  if (!product) return null;

  const directMatch = activeRoutes.find((r) => {
    if (prodItemId && (r.itemIds || []).includes(prodItemId)) return true;
    if (prodFolderId && isFolderInTreeSet(prodFolderId, r.folderIds || [], catalogGroups)) {
      return true;
    }
    return false;
  });
  if (directMatch) return directMatch;

  const nonRepairRoutes = activeRoutes.filter((r) => !r.isRepairRoute);
  for (const r of nonRepairRoutes) {
    for (const step of r.steps || []) {
      for (const comp of product.components || []) {
        const compCat = catalogItems.find(
          (c) =>
            (comp.itemId && c.id === comp.itemId) ||
            c.name.toLowerCase() === (comp.material || '').trim().toLowerCase()
        );
        const compItemId = comp.itemId || compCat?.id;
        const compGroupId = comp.groupId || compCat?.group_id;
        if (compItemId && (step.consumedItemIds || []).includes(compItemId)) return r;
        if (
          compGroupId &&
          isFolderInTreeSet(compGroupId, step.consumedFolderIds || [], catalogGroups)
        ) {
          return r;
        }
      }
    }
  }

  return null;
}

export function resolveOrderRoutes(
  order: ProductionOrder,
  customSettings?: TechnologySettings,
  customCatalog?: CatalogItem[],
  customGroups?: CatalogGroup[]
): ProductionRoute[] {
  const settings = customSettings || getTechnologySettings();
  const catalogItems = customCatalog || getCachedCatalogItems();
  const catalogGroups = customGroups || getCachedCatalogGroups();

  const routeMap = new Map<string, ProductionRoute>();
  for (const prod of order.products || []) {
    const r = resolveProductRoute(
      prod,
      settings,
      catalogItems,
      catalogGroups,
      order.isRepair
    );
    if (r && !routeMap.has(r.id)) {
      routeMap.set(r.id, r);
    }
  }
  return Array.from(routeMap.values());
}

export function doesItemMatchStepSelection(
  cItemId: string | undefined,
  cGroupId: string | undefined,
  stepFolders: string[],
  stepItems: string[],
  catalogItems: CatalogItem[],
  catalogGroups: CatalogGroup[]
): boolean {
  if (stepFolders.length === 0 && stepItems.length === 0) return false;
  if (cItemId && stepItems.includes(cItemId)) return true;
  if (!cGroupId) return false;

  if (stepItems.length > 0) {
    const folderHasSpecificItemsSelected = catalogItems.some(
      (it) => it.group_id === cGroupId && stepItems.includes(it.id)
    );
    if (folderHasSpecificItemsSelected) {
      return Boolean(cItemId && stepItems.includes(cItemId));
    }
  }

  return isFolderInTreeSet(cGroupId, stepFolders, catalogGroups);
}

export function getTransitiveUpstreamSteps(
  route: ProductionRoute,
  targetStep: RouteStepConfig
): RouteStepConfig[] {
  const result: RouteStepConfig[] = [];
  const visited = new Set<string>();

  const visit = (step: RouteStepConfig) => {
    for (const depId of step.dependsOnStepIds || []) {
      if (visited.has(depId)) continue;
      visited.add(depId);
      const found = (route.steps || []).find((s) => s.id === depId);
      if (found) {
        visit(found);
        result.push(found);
      }
    }
  };

  visit(targetStep);
  return result;
}

export function isRouteStepCompletedForOrder(
  order: ProductionOrder,
  route: ProductionRoute,
  step: RouteStepConfig,
  customSettings?: TechnologySettings
): boolean {
  const rawStatus = (order.status || '').toLowerCase().trim();
  if (order.isProductionPosted || rawStatus === 'готово' || rawStatus === 'виконано') {
    return true;
  }

  if (Array.isArray(order.completedStepIds) && order.completedStepIds.includes(step.id)) {
    return true;
  }

  const orderedSteps = [...(route.steps || [])].sort((a, b) => a.stepNumber - b.stepNumber);
  const stepTitle = (step.statusName || step.name || '').toLowerCase().trim();

  if (stepTitle && rawStatus === `виконано: ${stepTitle}` && orderedSteps.length === 1) {
    return true;
  }

  if (
    orderedSteps.length === 1 &&
    (!Array.isArray(order.completedStepIds) || order.completedStepIds.length === 0)
  ) {
    const settings = customSettings || getTechnologySettings();
    const effType = resolveStepEffectiveType(step, settings);
    if (effType === 'material_consuming' && order.fabricStatus === 'ready') {
      return true;
    }
    if ((effType === 'profile_1d' || effType === 'roll_1d') && order.profileStatus === 'ready') {
      return true;
    }
    if (
      (effType === 'assembly' || effType === 'packaging') &&
      (order.assemblyStatus === 'ready' || order.assemblyStatus === 'assembled')
    ) {
      return true;
    }
  }

  return false;
}

export function areStepDependenciesMet(
  order: ProductionOrder,
  route: ProductionRoute,
  targetStep: RouteStepConfig,
  customSettings?: TechnologySettings
): { ready: boolean; waitingForStepNames: string[] } {
  if (
    targetStep.isParallel ||
    !targetStep.dependsOnStepIds ||
    targetStep.dependsOnStepIds.length === 0
  ) {
    return { ready: true, waitingForStepNames: [] };
  }

  const settings = customSettings || getTechnologySettings();
  const waitingForStepNames: string[] = [];

  // Перевіряємо прямі етапи, вказані у «Воронці» цього кроку
  for (const depId of targetStep.dependsOnStepIds) {
    const depStep = (route.steps || []).find((s) => s.id === depId);
    if (depStep && !isRouteStepCompletedForOrder(order, route, depStep, settings)) {
      waitingForStepNames.push(depStep.statusName || depStep.name);
    }
  }

  return {
    ready: waitingForStepNames.length === 0,
    waitingForStepNames,
  };
}

export function areAllRouteStepsCompleted(
  order: ProductionOrder,
  customSettings?: TechnologySettings
): boolean {
  const rawStatus = (order.status || '').toLowerCase().trim();
  if (order.isProductionPosted || rawStatus === 'готово' || rawStatus === 'виконано') {
    return true;
  }

  const settings = customSettings || getTechnologySettings();
  const routes = resolveOrderRoutes(order, settings);

  if (routes.length === 0) {
    return order.fabricStatus === 'ready' || rawStatus.startsWith('виконано:');
  }

  return routes.every((route) =>
    (route.steps || []).every((st) => isRouteStepCompletedForOrder(order, route, st, settings))
  );
}

export function resolveOrderInitialRouteStatus(
  order: ProductionOrder,
  customSettings?: TechnologySettings
): string {
  const settings = customSettings || getTechnologySettings();
  const routes = resolveOrderRoutes(order, settings);

  if (routes.length === 0) {
    return 'В роботі';
  }

  const titlesSet = new Set<string>();
  for (const route of routes) {
    const orderedSteps = [...(route.steps || [])].sort((a, b) => a.stepNumber - b.stepNumber);
    const initialParallelSteps = orderedSteps.filter(
      (s, idx) =>
        idx === 0 ||
        (s.isParallel && (!s.dependsOnStepIds || s.dependsOnStepIds.length === 0))
    );
    initialParallelSteps.forEach((s) => {
      const t = (s.statusName || s.name || '').trim();
      if (t) titlesSet.add(t);
    });
  }

  const titles = Array.from(titlesSet);
  return titles.length > 0 ? `В роботі: ${titles.join(', ')}` : 'В роботі';
}

export function resolveNextStepStatusAfter(
  order: ProductionOrder,
  completedStepOrTableId: string,
  customSettings?: TechnologySettings
): {
  nextStatusName: string;
  isFinal: boolean;
  completedStepId?: string;
  currentStep?: RouteStepConfig;
  nextStep?: RouteStepConfig;
} {
  const settings = customSettings || getTechnologySettings();
  const repairInfo = analyzeRepairOrder(order, settings);
  const routes = resolveOrderRoutes(order, settings);

  if (routes.length === 0) {
    return { nextStatusName: 'Виконано', isFinal: true };
  }

  const findStepIndexInRoute = (r: ProductionRoute): number => {
    const ordered = [...(r.steps || [])].sort((a, b) => a.stepNumber - b.stepNumber);
    let idx = ordered.findIndex((s) => s.id === completedStepOrTableId);
    if (idx === -1) {
      idx = ordered.findIndex(
        (s) =>
          isStepAssignedToTable(s, completedStepOrTableId) &&
          !isRouteStepCompletedForOrder(order, r, s, settings)
      );
    }
    if (idx === -1) {
      idx = ordered.findIndex((s) => isStepAssignedToTable(s, completedStepOrTableId));
    }
    if (idx === -1) {
      idx = ordered.findIndex((s) => {
        const effType = resolveStepEffectiveType(s, settings);
        if (completedStepOrTableId === 'disassembly') {
          return effType === 'repair_disassembly' || Boolean(s.acceptsRepairDisassembly);
        }
        if (completedStepOrTableId === 'cutting_2d') {
          return effType === 'material_consuming';
        }
        if (completedStepOrTableId === 'intermediate_trim') {
          return effType === 'labor_only' || Boolean(s.isIntermediateClientTrim);
        }
        if (completedStepOrTableId === 'profile_1d' || completedStepOrTableId === 'roll_1d') {
          return effType === completedStepOrTableId || effType === 'profile_1d' || effType === 'roll_1d';
        }
        return effType === completedStepOrTableId;
      });
    }
    return idx;
  };

  let route = routes[0];
  let currentIdx = -1;
  for (const r of routes) {
    if (!r.steps || r.steps.length === 0) continue;
    const candidateIdx = findStepIndexInRoute(r);
    if (candidateIdx >= 0) {
      route = r;
      currentIdx = candidateIdx;
      break;
    }
  }

  if (!route || !route.steps || route.steps.length === 0) {
    return { nextStatusName: 'Виконано', isFinal: true };
  }

  const steps = [...route.steps].sort((a, b) => a.stepNumber - b.stepNumber);
  const currentStep = currentIdx >= 0 ? steps[currentIdx] : steps[0];
  const currentEffType = resolveStepEffectiveType(currentStep, settings);

  const nextCompletedIds = Array.from(
    new Set([...(order.completedStepIds || []), currentStep.id])
  );

  const simulatedOrder: ProductionOrder = {
    ...order,
    completedStepIds: nextCompletedIds,
    fabricStatus:
      currentEffType === 'material_consuming' ? 'ready' : order.fabricStatus,
    profileStatus:
      currentEffType === 'profile_1d' || currentEffType === 'roll_1d'
        ? 'ready'
        : order.profileStatus,
    assemblyStatus:
      currentEffType === 'assembly' || currentEffType === 'packaging'
        ? 'ready'
        : order.assemblyStatus,
  };

  const completedStepIds = new Set<string>(nextCompletedIds);
  const allRemainingEntries: Array<{ route: ProductionRoute; step: RouteStepConfig }> = [];
  const readyNextEntries: Array<{ route: ProductionRoute; step: RouteStepConfig }> = [];

  for (const r of routes) {
    const rSteps = [...(r.steps || [])].sort((a, b) => a.stepNumber - b.stepNumber);
    rSteps.forEach((s) => {
      if (s.id === currentStep.id) return;
      if (repairInfo.isRepair && r.id === route.id) {
        const sType = resolveStepEffectiveType(s, settings);
        if (sType === 'material_consuming' && !repairInfo.requiresFabricRollCut) {
          completedStepIds.add(s.id);
          return;
        }
        if (
          (sType === 'labor_only' || s.isIntermediateClientTrim) &&
          !repairInfo.isClientMaterialTrimOnly &&
          repairInfo.profileActionAfterRevision !== 'client_trim'
        ) {
          completedStepIds.add(s.id);
          return;
        }
        if (sType === 'profile_1d' && repairInfo.profileActionAfterRevision !== 'replace_stock') {
          completedStepIds.add(s.id);
          return;
        }
      }
      if (isRouteStepCompletedForOrder(simulatedOrder, r, s, settings)) {
        completedStepIds.add(s.id);
      }
    });

    const rRemaining = rSteps.filter((s) => !completedStepIds.has(s.id));
    rRemaining.forEach((s) => {
      allRemainingEntries.push({ route: r, step: s });
      const depsMet =
        s.isParallel ||
        !s.dependsOnStepIds ||
        s.dependsOnStepIds.length === 0 ||
        s.dependsOnStepIds.every((depId) => completedStepIds.has(depId));
      if (depsMet) {
        readyNextEntries.push({ route: r, step: s });
      }
    });
  }

  if (allRemainingEntries.length === 0) {
    const finalStep = steps[steps.length - 1] || currentStep;
    const doneTitle = finalStep.statusName || finalStep.name;
    return {
      nextStatusName: `Виконано: ${doneTitle}`,
      isFinal: true,
      completedStepId: currentStep.id,
      currentStep,
    };
  }

  const activeTargetSteps =
    readyNextEntries.length > 0
      ? readyNextEntries.map((e) => e.step)
      : [allRemainingEntries[0].step];
  const nextTitles = Array.from(
    new Set(activeTargetSteps.map((s) => (s.statusName || s.name).trim()).filter(Boolean))
  );

  return {
    nextStatusName: `В роботі: ${nextTitles.join(', ')}`,
    isFinal: false,
    completedStepId: currentStep.id,
    currentStep,
    nextStep: activeTargetSteps[0],
  };
}

export function analyzeRepairOrder(
  order: ProductionOrder,
  customSettings?: TechnologySettings,
  customItems?: CatalogItem[],
  customGroups?: CatalogGroup[]
): RepairAnalysisResult {
  const settings = customSettings || getTechnologySettings();
  const catalogItems = customItems || getCachedCatalogItems();
  const catalogGroups = customGroups || getCachedCatalogGroups();

  const { folders2D, items2D, folders1D, items1D } = getRouteMaterialFolderSets(settings);
  const repairFolderIds = new Set<string>(settings.repairGroupIds || []);
  (settings.routes || []).forEach((r) => {
    if (r.isActive && r.isRepairRoute) {
      (r.folderIds || []).forEach((fid) => repairFolderIds.add(fid));
    }
  });

  let isRepair = Boolean(order.isRepair);
  let isClientTrimMode = false;

  if (order.fabricStatus === 'waiting_disassembly') {
    isRepair = true;
  }

  const rawCommentsList: string[] = [];
  if (order.orderComment) rawCommentsList.push(order.orderComment);

  for (const prod of order.products || []) {
    const pName = (prod.name || '').toLowerCase();
    const pCat = (prod.category || '').toLowerCase().trim();

    if (prod.specComment && !rawCommentsList.includes(prod.specComment)) {
      rawCommentsList.push(prod.specComment);
    }

    const catObj = catalogItems.find(
      (c) =>
        (prod.itemId && c.id === prod.itemId) ||
        c.id === prod.id ||
        c.name.toLowerCase() === pName
    );
    const pGroupId = prod.groupId || catObj?.group_id;
    const catCategory = (catObj?.category || '').toLowerCase().trim();

    if (
      pCat === 'ремонт' ||
      catCategory === 'ремонт' ||
      isFolderInTreeSet(pGroupId, repairFolderIds, catalogGroups)
    ) {
      isRepair = true;
    }
  }

  const repairRoute = resolveProductRoute(
    order.products?.[0],
    settings,
    catalogItems,
    catalogGroups,
    isRepair
  );
  const orderedRepairSteps = [...(repairRoute?.steps || [])].sort(
    (a, b) => a.stepNumber - b.stepNumber
  );

  const disassemblyStep = orderedRepairSteps.find(
    (s) =>
      resolveStepEffectiveType(s, settings) === 'repair_disassembly' ||
      Boolean(s.acceptsRepairDisassembly)
  );
  const cut2DStep = orderedRepairSteps.find(
    (s) => resolveStepEffectiveType(s, settings) === 'material_consuming'
  );
  const cut1DStep = orderedRepairSteps.find((s) => {
    const t = resolveStepEffectiveType(s, settings);
    return t === 'profile_1d' || t === 'roll_1d';
  });
  const trimStep = orderedRepairSteps.find(
    (s) => resolveStepEffectiveType(s, settings) === 'labor_only' || Boolean(s.isIntermediateClientTrim)
  );
  const assemblyStep =
    orderedRepairSteps.find((s) => {
      const t = resolveStepEffectiveType(s, settings);
      return t === 'assembly' || t === 'packaging';
    }) || orderedRepairSteps[orderedRepairSteps.length - 1];

  let requiresFabricRollCut = false;
  let requiresProfileCut = false;
  let hasHardwareReplacement = false;
  let detectedFabricName = '';
  let detectedFabricItemId: string | undefined = undefined;
  let initialWidthMm = 500;
  let initialHeightMm = 1500;
  let initialTubeLengthMm = 0;
  let initialBarLengthMm = 0;
  let profileActionAfterRevision: 'none' | 'client_trim' | 'replace_stock' | undefined =
    undefined;

  const fullCommentText = rawCommentsList
    .join(' | ')
    .replace(/(\d)[\s\u00A0]+(\d)/g, '$1$2');
  const cleanManagerComment = fullCommentText
    .replace(/\[РЕВІЗІЯ ЦЕХУ:[^\]]*\]/gi, '')
    .replace(/Запущено в роботу диспетчером[^|]*(\|\s*)?/gi, '')
    .trim();

  const commentNums = cleanManagerComment.match(/\d+(?:[.,]\d+)?/g);
  if (commentNums && commentNums.length > 0) {
    const parsedH = parseFloat(commentNums[commentNums.length - 1].replace(',', '.'));
    if (!isNaN(parsedH) && parsedH > 0) {
      initialHeightMm = parsedH > 20 ? Math.round(parsedH) : Math.round(parsedH * 1000);
    }
  }

  const specComponentsSummary: string[] = [];
  const matchedStepIds = new Set<string>();
  const matchedSteps: RouteStepConfig[] = [];
  const allRoutes = (settings.routes || []).filter((r) => r.isActive);

  for (const prod of order.products || []) {
    for (const comp of prod.components || []) {
      const compName = (comp.material || '').trim();
      if (!compName) continue;

      const compLower = compName.toLowerCase();
      const compItemId = comp.itemId;
      const catalogMatch = catalogItems.find(
        (c) => (compItemId && c.id === compItemId) || c.name.toLowerCase() === compLower
      );
      const compGroupId = comp.groupId || catalogMatch?.group_id;

      const isPlaceholderFabric = compLower === 'тканина';
      const isFabricByFolder =
        Boolean(compItemId && items2D.has(compItemId)) ||
        Boolean(compGroupId && isFolderInTreeSet(compGroupId, folders2D, catalogGroups));
      const isFabricByCategory = comp.category === 'fabric' || isPlaceholderFabric;

      const isProfileByFolder =
        Boolean(compItemId && items1D.has(compItemId)) ||
        Boolean(compGroupId && isFolderInTreeSet(compGroupId, folders1D, catalogGroups)) ||
        comp.category === 'profile';

      const rawQty = Number(comp.quantity ?? comp.totalQuantity ?? 0);
      const lengthMmFromQty = rawQty > 20 ? Math.round(rawQty) : Math.round(rawQty * 1000);

      if (isFabricByFolder || isFabricByCategory) {
        if (!isPlaceholderFabric) {
          requiresFabricRollCut = true;
          detectedFabricName = `${compName}${comp.variant ? ` ${comp.variant}` : ''}`.trim();
          detectedFabricItemId = compItemId || catalogMatch?.id;
          if (lengthMmFromQty > 0) {
            initialWidthMm = lengthMmFromQty;
          }
        }
        specComponentsSummary.push(
          `🧵 ${compName}${comp.variant ? ` (${comp.variant})` : ''} — ${rawQty} ${comp.unit}`
        );
      } else if (isProfileByFolder) {
        requiresProfileCut = true;
        if (lengthMmFromQty > 0) {
          if (initialTubeLengthMm === 0) {
            initialTubeLengthMm = lengthMmFromQty;
          } else {
            initialBarLengthMm = lengthMmFromQty;
          }
          if (!detectedFabricName) {
            initialWidthMm = lengthMmFromQty;
          }
        }
        specComponentsSummary.push(
          `📐 ${compName}${comp.variant ? ` (${comp.variant})` : ''} (${rawQty} ${comp.unit})`
        );
      } else {
        hasHardwareReplacement = true;
        specComponentsSummary.push(`⚙️ ${compName} (${rawQty} ${comp.unit})`);
      }

      for (const route of allRoutes) {
        for (const step of route.steps || []) {
          const matchByItem = Boolean(compItemId && (step.consumedItemIds || []).includes(compItemId));
          const matchByFolder = Boolean(
            compGroupId &&
              isFolderInTreeSet(compGroupId, step.consumedFolderIds || [], catalogGroups)
          );

          if ((matchByItem || matchByFolder) && !matchedStepIds.has(step.id)) {
            matchedStepIds.add(step.id);
            matchedSteps.push(step);
          }
        }
      }
    }
  }

  if (initialTubeLengthMm === 0) initialTubeLengthMm = initialWidthMm;
  if (initialBarLengthMm === 0) initialBarLengthMm = initialWidthMm;

  const revTagMatch = fullCommentText.match(
    /\[РЕВІЗІЯ ЦЕХУ:\s*(\d+)\s*x\s*(\d+)\s*мм(?:\s*\|\s*Тканина:\s*([^|\]]+))?\s*\|\s*Режим тканини:\s*(\w+)(?:\s*\|\s*Режим профілю:\s*(\w+))?/i
  );
  if (revTagMatch) {
    initialWidthMm = Number(revTagMatch[1]) || initialWidthMm;
    initialHeightMm = Number(revTagMatch[2]) || initialHeightMm;
    if (revTagMatch[3]) detectedFabricName = revTagMatch[3].trim();
    const revFabricMode = revTagMatch[4];
    const revProfMode = revTagMatch[5] as 'none' | 'client_trim' | 'replace_stock' | undefined;
    if (revProfMode) profileActionAfterRevision = revProfMode;

    if (revFabricMode === 'client_trim') {
      requiresFabricRollCut = false;
      isClientTrimMode = true;
    } else if (revFabricMode === 'none') {
      requiresFabricRollCut = false;
      isClientTrimMode = false;
    } else if (revFabricMode === 'replace_roll') {
      requiresFabricRollCut = true;
      isClientTrimMode = false;
    }

    const tubeMatch = fullCommentText.match(/Труба:\s*(\d+)\s*мм/i);
    if (tubeMatch) initialTubeLengthMm = Number(tubeMatch[1]) || initialTubeLengthMm;

    const barMatch = fullCommentText.match(/Балка:\s*(\d+)\s*мм/i);
    if (barMatch) initialBarLengthMm = Number(barMatch[1]) || initialBarLengthMm;
  }

  const isClientMaterialTrimOnly =
    isRepair &&
    (isClientTrimMode ||
      profileActionAfterRevision === 'client_trim' ||
      (!requiresFabricRollCut && !hasHardwareReplacement && !requiresProfileCut));

  const statusLower = (order.status || '').toLowerCase().trim();
  const disassemblyTitleLower = (
    disassemblyStep?.statusName ||
    disassemblyStep?.name ||
    ''
  )
    .toLowerCase()
    .trim();

  let disassemblyState: RepairAnalysisResult['disassemblyState'] = 'disassembled';
  if (isRepair) {
    if (!order.hasProductionDoc) {
      disassemblyState = 'waiting_receipt';
    } else if (
      order.fabricStatus === 'waiting_disassembly' ||
      (disassemblyTitleLower &&
        (statusLower === `в роботі: ${disassemblyTitleLower}` ||
          statusLower === disassemblyTitleLower)) ||
      (!revTagMatch &&
        disassemblyStep &&
        !(order.completedStepIds || []).includes(disassemblyStep.id))
    ) {
      disassemblyState = 'waiting_disassembly';
    } else {
      disassemblyState = 'disassembled';
    }
  }

  const defaultRoutingChoice: RepairDisassemblyRoutingChoice = {
    needsClientTrim: isClientMaterialTrimOnly,
    needsRollCut2D: requiresFabricRollCut,
    needsProfileCut1D: requiresProfileCut,
    needsAssembly: true,
  };

  const cut2DStatusTitle =
    cut2DStep?.statusName || cut2DStep?.name || orderedRepairSteps[0]?.statusName || '2D-Розкрій';
  const cut1DStatusTitle = cut1DStep?.statusName || cut1DStep?.name || '1D-Порізка';
  const trimStatusTitle =
    trimStep?.statusName || trimStep?.name || assemblyStep?.statusName || 'Підрізка';
  const assemblyStatusTitle = assemblyStep?.statusName || assemblyStep?.name || 'Збірка';

  let summaryBadge = `🛠️ ${repairRoute?.name || 'РЕМОНТ'}`;
  let disassemblyHint =
    'Розберіть виріб клієнта, перевірте габарити та оберіть дії по кожній комплектуючій.';
  let postDisassemblyStatusName = `В роботі: ${assemblyStatusTitle}`;

  if (isClientMaterialTrimOnly) {
    summaryBadge = `🛠️ ${trimStatusTitle}`;
    disassemblyHint =
      'Вкорочення наявної комплектуючої клієнта без списання рулону зі складу.';
    postDisassemblyStatusName = `В роботі: ${trimStatusTitle}`;
  } else if (requiresFabricRollCut) {
    summaryBadge = `🛠️ ${cut2DStatusTitle} (${detectedFabricName || 'з рулону'})`;
    disassemblyHint =
      'Зняти старе полотно клієнта. Після затвердження розмірів замовлення піде на стіл 2D-розкрою.';
    postDisassemblyStatusName = `В роботі: ${cut2DStatusTitle}`;
  } else if (requiresProfileCut) {
    summaryBadge = `🛠️ ${cut1DStatusTitle}`;
    disassemblyHint = '2D-розкрій тканини не потрібен. Передати на 1D-стіл / збірку.';
    postDisassemblyStatusName = `В роботі: ${cut1DStatusTitle}`;
  } else {
    summaryBadge = `🛠️ ${assemblyStatusTitle}`;
    disassemblyHint = 'Тканину не відклеювати — передати одразу на стіл Збірки.';
    postDisassemblyStatusName = `В роботі: ${assemblyStatusTitle}`;
  }

  return {
    isRepair,
    disassemblyState,
    requiresFabricRollCut,
    isClientMaterialTrimOnly,
    requiresProfileCut,
    hasHardwareReplacement,
    defaultRoutingChoice,
    matchedSteps,
    summaryBadge,
    disassemblyHint,
    specComponentsSummary,
    postDisassemblyStatusName,
    detectedFabricName,
    detectedFabricItemId,
    initialWidthMm,
    initialHeightMm,
    initialTubeLengthMm,
    initialBarLengthMm,
    profileActionAfterRevision,
    managerComment: cleanManagerComment,
  };
}