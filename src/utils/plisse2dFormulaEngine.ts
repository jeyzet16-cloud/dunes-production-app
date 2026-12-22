import type {
  ProductItem,
  CuttingTableConfig,
  CatalogItem,
  CatalogGroup,
  Plisse2DFoldRule,
  Plisse2DRoundingMode,
} from '../types/domain';
import { doesItemMatchStepSelection } from './routeEngine';
import {
  normalizeText,
  getCachedCatalogItems,
  getCachedCatalogGroups,
} from './fabricParser';

export { getCachedCatalogGroups };

export interface PlisseFoldCalculationResult {
  isPlisse: boolean;
  pleatSideMm: number;       // Глибина однієї грані S (напр. 20 мм)
  fullFoldStepMm: number;    // Повна подвійна складка S + S (напр. 20 + 20 = 40 мм)
  exactFolds: number;        // Точне дробове значення (напр. 31.25)
  roundedFolds: number;      // Округлене значення для порізчика (напр. 32 складки)
  roundingMode: Plisse2DRoundingMode;
  matchedRuleName?: string;
}

export function calculatePlisseFoldsCount(
  cutHeightMm: number,
  pleatSideMm: number = 20,
  roundingMode: Plisse2DRoundingMode = 'ceil'
): {
  pleatSideMm: number;
  fullFoldStepMm: number;
  exactFolds: number;
  roundedFolds: number;
} {
  const safeSideMm = pleatSideMm > 0 ? pleatSideMm : 20;
  const fullFoldStepMm = safeSideMm + safeSideMm;

  if (!cutHeightMm || cutHeightMm <= 0) {
    return {
      pleatSideMm: safeSideMm,
      fullFoldStepMm,
      exactFolds: 0,
      roundedFolds: 0,
    };
  }

  const exactFolds = Number((cutHeightMm / fullFoldStepMm).toFixed(2));
  let roundedFolds = Math.ceil(cutHeightMm / fullFoldStepMm - 1e-9);

  if (roundingMode === 'round') {
    roundedFolds = Math.round(cutHeightMm / fullFoldStepMm);
  } else if (roundingMode === 'half_up') {
    roundedFolds = Math.ceil((cutHeightMm / fullFoldStepMm) * 2 - 1e-9) / 2;
  }

  return {
    pleatSideMm: safeSideMm,
    fullFoldStepMm,
    exactFolds,
    roundedFolds: Math.max(1, roundedFolds),
  };
}

export function resolve2DPlisseFolds(params: {
  table: CuttingTableConfig | undefined;
  product?: ProductItem;
  fabricName: string;
  fabricItemId?: string;
  fabricFolderId?: string;
  cutHeightMm: number;
  catalogItems?: CatalogItem[];
  catalogGroups?: CatalogGroup[];
}): PlisseFoldCalculationResult {
  const {
    table,
    product,
    fabricName,
    fabricItemId,
    fabricFolderId,
    cutHeightMm,
  } = params;

  const catalogItems = params.catalogItems || getCachedCatalogItems();
  const catalogGroups = params.catalogGroups || getCachedCatalogGroups();

  const isTablePlisse = Boolean(table?.isPlisse2dTable);
  const rules: Plisse2DFoldRule[] = table?.plisse2dRules || [];
  const defaultSideMm =
    table?.plissePleatStepMm && table.plissePleatStepMm > 0
      ? table.plissePleatStepMm
      : 20;
  const defaultRounding: Plisse2DRoundingMode = table?.plisseRoundingMode || 'ceil';

  if (!isTablePlisse) {
    return {
      isPlisse: false,
      pleatSideMm: defaultSideMm,
      fullFoldStepMm: defaultSideMm * 2,
      exactFolds: 0,
      roundedFolds: 0,
      roundingMode: defaultRounding,
    };
  }

  const prodLower = (product?.name || '').trim().toLowerCase();
  const prodCatItem = product
    ? catalogItems.find(
        (c) =>
          (product.itemId && c.id === product.itemId) ||
          c.id === product.id ||
          c.name.trim().toLowerCase() === prodLower
      )
    : undefined;
  const prodItemId = product?.itemId || prodCatItem?.id || product?.id;
  const prodGroupId = product?.groupId || prodCatItem?.group_id;

  const normFabric = normalizeText(fabricName);
  const matCatItem =
    (fabricItemId ? catalogItems.find((c) => c.id === fabricItemId) : undefined) ||
    catalogItems
      .filter((c) => c.name && normFabric.includes(normalizeText(c.name)))
      .sort((a, b) => b.name.length - a.name.length)[0];

  const resolvedMatItemId = fabricItemId || matCatItem?.id;
  const resolvedMatGroupId = fabricFolderId || matCatItem?.group_id;

  const matchedRule = rules.find((rule) => {
    if (!rule.enabled) return false;

    const hasProdFilter =
      (rule.productFolderIds?.length || 0) > 0 ||
      (rule.productItemIds?.length || 0) > 0;
    if (hasProdFilter) {
      const matchesProd = doesItemMatchStepSelection(
        prodItemId,
        prodGroupId,
        rule.productFolderIds || [],
        rule.productItemIds || [],
        catalogItems,
        catalogGroups
      );
      if (!matchesProd) return false;
    }

    const hasMatFilter =
      (rule.materialFolderIds?.length || 0) > 0 ||
      (rule.materialItemIds?.length || 0) > 0;
    if (hasMatFilter) {
      const matchesMat = doesItemMatchStepSelection(
        resolvedMatItemId,
        resolvedMatGroupId,
        rule.materialFolderIds || [],
        rule.materialItemIds || [],
        catalogItems,
        catalogGroups
      );
      if (!matchesMat) return false;
    }

    return true;
  });

  const activeSideMm = matchedRule?.pleatSideMm || defaultSideMm;
  const activeRounding = matchedRule?.roundingMode || defaultRounding;

  const calc = calculatePlisseFoldsCount(cutHeightMm, activeSideMm, activeRounding);

  return {
    isPlisse: true,
    pleatSideMm: calc.pleatSideMm,
    fullFoldStepMm: calc.fullFoldStepMm,
    exactFolds: calc.exactFolds,
    roundedFolds: calc.roundedFolds,
    roundingMode: activeRounding,
    matchedRuleName: matchedRule?.name,
  };
}