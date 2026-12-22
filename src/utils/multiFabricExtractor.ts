import type {
  ProductItem,
  TechnologySettings,
  CatalogItem,
  CatalogGroup,
  CuttingTableConfig,
  RouteStepConfig,
} from '../types/domain';
import {
  parseFabricFromVariant,
  getTechnologySettings,
  getCachedCatalogItems,
  getCachedCatalogGroups,
  normalizeText,
} from './fabricParser';
import {
  getRouteMaterialFolderSets,
  isFolderInTreeSet,
  resolveProductRoute,
} from './routeEngine';

export interface Product2DFabricSlot {
  slotIndex: number; // 1..4
  totalSlots: number; // 1..4
  isMultiFabric: boolean;
  fabricName: string;
  materialName: string;
  variantName: string;
  zoneLabel: string;
  folderId?: string;
  matchedItemId?: string;
  orderWidthM: number;
  orderHeightM: number;
  cutWidthM: number;
  cutHeightM: number;
  orderWidthMm: number;
  orderHeightMm: number;
  cutWidthMm: number;
  cutHeightMm: number;
  rollWidthMm: number;
  allowRotation: boolean;
  shareRatio: number;
}

interface ParsedSpecZoneInfo {
  label: string;
  heightMm?: number;
  sharePct?: number;
}

function is2DFabricComponent(
  comp: NonNullable<ProductItem['components']>[number],
  settings: TechnologySettings,
  catalogItems: CatalogItem[],
  catalogGroups: CatalogGroup[],
  folders2D: Set<string>,
  items2D: Set<string>
): { matched: boolean; catItem?: CatalogItem } {
  const matName = (comp.material || '').trim();
  const matLower = matName.toLowerCase();
  if (!matName || matLower === 'тканина' || matLower === 'ткань') {
    return { matched: false };
  }

  const catItem = catalogItems.find(
    (c) =>
      (comp.itemId && c.id === comp.itemId) ||
      (c.name || '').toLowerCase().trim() === matLower
  );

  const compItemId = comp.itemId || catItem?.id;
  const compGroupId = comp.groupId || catItem?.group_id;

  if (compItemId && items2D.has(compItemId)) {
    return { matched: true, catItem };
  }
  if (compGroupId && isFolderInTreeSet(compGroupId, folders2D, catalogGroups)) {
    return { matched: true, catItem };
  }

  const fabricGroups = new Set<string>(settings.fabricGroupIds || []);
  if (compGroupId && isFolderInTreeSet(compGroupId, fabricGroups, catalogGroups)) {
    return { matched: true, catItem };
  }

  const catStr = (comp.category || catItem?.category || '').toLowerCase().trim();
  if (catStr === 'тканина' || catStr === 'ткань' || catStr === 'тканини') {
    return { matched: true, catItem };
  }

  if (Array.isArray(catItem?.additional_attributes)) {
    const hasAttr = catItem!.additional_attributes.some((a) => {
      const v = (a.value || '').toLowerCase().trim();
      return v === 'тканина' || v === 'ткань';
    });
    if (hasAttr) return { matched: true, catItem };
  }

  return { matched: false, catItem };
}

function parseZonesFromSpecComment(specComment?: string): {
  isDualFullHeight: boolean;
  isSplitHeight: boolean;
  zones: ParsedSpecZoneInfo[];
} {
  const text = (specComment || '').trim();
  const lower = text.toLowerCase();
  const isDualFullHeight =
    lower.includes('подвійні полотна') || lower.includes('100% h');
  const isSplitHeight =
    lower.includes('поділ висоти') ||
    /\b(верх|середина|низ)\s*\[/i.test(text) ||
    /\[\s*\d+(?:[.,]\d+)?\s*мм\s*\]/i.test(text);

  const zones: ParsedSpecZoneInfo[] = [];
  const regex =
    /(Верх|Середина|Низ|Зона\s*\d+|Тканина\s*\d+(?:\s*\([^)]*\))?)\s*(?:\[([^\]]+)\])?\s*:/gi;
  let m: RegExpExecArray | null;

  while ((m = regex.exec(text)) !== null) {
    const label = (m[1] || '').trim();
    const meta = (m[2] || '').trim();
    const mmMatch = meta.match(/(\d+(?:[.,]\d+)?)\s*мм/i);
    const pctMatch = meta.match(/(\d+(?:[.,]\d+)?)\s*%/);
    zones.push({
      label,
      heightMm: mmMatch
        ? Math.round(parseFloat(mmMatch[1].replace(',', '.')))
        : undefined,
      sharePct: pctMatch
        ? parseFloat(pctMatch[1].replace(',', '.'))
        : undefined,
    });
  }

  if (zones.length === 0) {
    const bracketRegex = /\[\s*(\d+(?:[.,]\d+)?)\s*(мм|%)\s*\]/gi;
    let bm: RegExpExecArray | null;
    while ((bm = bracketRegex.exec(text)) !== null) {
      const val = parseFloat(bm[1].replace(',', '.'));
      const unit = (bm[2] || '').toLowerCase();
      zones.push({
        label: '',
        heightMm: unit === 'мм' ? Math.round(val) : undefined,
        sharePct: unit === '%' ? val : undefined,
      });
    }
  }

  return { isDualFullHeight, isSplitHeight, zones };
}

function getDefaultZoneLabel(
  slotIdx: number,
  total: number,
  isDualFullHeight: boolean,
  isSplitHeight: boolean
): string {
  if (isDualFullHeight) {
    return slotIdx === 1 ? 'Полотно 1 (осн.)' : `Полотно ${slotIdx} (дод.)`;
  }
  if (isSplitHeight) {
    if (total === 2) return slotIdx === 1 ? 'Верх' : 'Низ';
    if (total === 3) {
      return slotIdx === 1 ? 'Верх' : slotIdx === 2 ? 'Середина' : 'Низ';
    }
    return `Зона ${slotIdx}`;
  }
  return `Тканина ${slotIdx}`;
}

export function build2DTaskId(
  orderId: string,
  prodId: string,
  pieceIdx: number,
  slotIndex: number,
  totalSlots: number
): string {
  const base = `${orderId}-${prodId || 'item'}-${pieceIdx}`;
  return totalSlots > 1 ? `${base}__slot${slotIndex}` : base;
}

/**
 * Розкладає виріб на 1..4 полотна для 2D-розкрою, диспетчера та контролю комплектності на збірці.
 * Для звичайного однотканинного виробу повертає 1 слот із повною зворотною сумісністю.
 */
export function extractProduct2DFabrics(
  prod: ProductItem,
  customSettings?: TechnologySettings,
  customCatalog?: CatalogItem[],
  customGroups?: CatalogGroup[],
  explicitTable?: CuttingTableConfig,
  explicitStep?: RouteStepConfig
): Product2DFabricSlot[] {
  const settings = customSettings || getTechnologySettings();
  const catalogItems = customCatalog || getCachedCatalogItems();
  const catalogGroups = customGroups || getCachedCatalogGroups();

  const baseParsed = parseFabricFromVariant(
    prod.variant || '',
    prod.name || '',
    catalogItems,
    prod.itemId || prod.id,
    prod.components,
    prod.specComment
  );

  const { folders2D, items2D } = getRouteMaterialFolderSets(settings);
  const rawComps = prod.components || [];

  const matchedComps: Array<{
    comp: NonNullable<ProductItem['components']>[number];
    catItem?: CatalogItem;
  }> = [];

  for (const comp of rawComps) {
    const check = is2DFabricComponent(
      comp,
      settings,
      catalogItems,
      catalogGroups,
      folders2D,
      items2D
    );
    if (check.matched) {
      matchedComps.push({ comp, catItem: check.catItem });
    }
  }

  // Стандартний виріб (0 або 1 тканина в специфікації) — повертаємо 1 слот без змін
  if (matchedComps.length < 2) {
    const singleComp = matchedComps[0];
    const orderW = baseParsed?.orderWidthM ?? 1.0;
    const orderH = baseParsed?.orderHeightM ?? 1.35;
    const cutW = baseParsed?.cutWidthM ?? 1.0;
    const cutH = baseParsed?.cutHeightM ?? 1.5;
    const matName =
      singleComp?.comp.material || baseParsed?.fabricName || 'Стандартна тканина';
    const varName = singleComp?.comp.variant || '';
    const fullFabName = baseParsed?.fabricName || `${matName} ${varName}`.trim();

    return [
      {
        slotIndex: 1,
        totalSlots: 1,
        isMultiFabric: false,
        fabricName: fullFabName,
        materialName: matName,
        variantName: varName,
        zoneLabel: '',
        folderId: baseParsed?.folderId || singleComp?.comp.groupId || singleComp?.catItem?.group_id,
        matchedItemId: baseParsed?.matchedItemId || singleComp?.comp.itemId || singleComp?.catItem?.id,
        orderWidthM: orderW,
        orderHeightM: orderH,
        cutWidthM: cutW,
        cutHeightM: cutH,
        orderWidthMm: Math.round(orderW * 1000),
        orderHeightMm: Math.round(orderH * 1000),
        cutWidthMm: Math.round(cutW * 1000),
        cutHeightMm: Math.round(cutH * 1000),
        rollWidthMm: baseParsed?.rollWidthMm || 2000,
        allowRotation: baseParsed?.allowRotation ?? false,
        shareRatio: 1,
      },
    ];
  }

  // Мультитканинний виріб (2–4 полотна)
  const route = resolveProductRoute(prod, settings, catalogItems, catalogGroups, false);
  const cutStep =
    explicitStep ||
    route?.steps?.find((s) => s.operationType === 'material_consuming');
  const assignedTable =
    explicitTable ||
    (cutStep
      ? (settings.cuttingTables || []).find(
          (t) =>
            t.id === cutStep.workstationId ||
            (Array.isArray(cutStep.workstationIds) &&
              cutStep.workstationIds.includes(t.id))
        )
      : undefined);

  const isZebra = Boolean(assignedTable?.isZebraTable ?? cutStep?.isZebra);
  const isPlisse = Boolean(assignedTable?.isPlisse2dTable);
  const heightMarginMm =
    assignedTable?.heightMarginMm ??
    cutStep?.heightMarginMm ??
    (isPlisse ? 350 : isZebra ? 200 : settings.defaultHeightMarginMm ?? 150);
  const widthMarginMm =
    assignedTable?.widthMarginMm ??
    cutStep?.widthMarginMm ??
    (settings.defaultWidthMarginMm ?? 0);
  const defaultAllowRot = Boolean(
    assignedTable?.allowRotation ?? cutStep?.allowRotation
  );

  const baseOrderW = baseParsed?.orderWidthM ?? 1.0;
  const baseOrderH = baseParsed?.orderHeightM ?? 1.5;
  const baseOrderWMm = Math.round(baseOrderW * 1000);
  const baseOrderHMm = Math.round(baseOrderH * 1000);

  const specMeta = parseZonesFromSpecComment(prod.specComment);
  const prodQty = Math.max(1, prod.quantity || 1);
  const compUnitQtys = matchedComps.map(
    ({ comp }) => Number(comp.quantity ?? comp.totalQuantity ?? 0) / prodQty
  );
  const totalCompQty = compUnitQtys.reduce((s, q) => s + Math.max(0, q), 0);

  // Для пог.м порівнюємо з висотою 1 полотна (H + припуск), для м² — з площею 1 полотна
  const isLinearFabricSpec = matchedComps.every(({ comp }) => {
    const u = (comp.unit || '').toLowerCase().trim();
    return u.includes('пог') || u === 'м' || u === 'м.п.' || u === 'мп';
  });
  const singleFullHeightM = isZebra
    ? baseOrderH * 2 + heightMarginMm / 1000
    : baseOrderH + heightMarginMm / 1000;
  const singleFullExpected = isLinearFabricSpec
    ? Math.max(0.1, singleFullHeightM)
    : Math.max(0.1, baseOrderW * singleFullHeightM);
  const inferredDualFull =
    !specMeta.isSplitHeight &&
    (specMeta.isDualFullHeight ||
      (matchedComps.length >= 2 &&
        totalCompQty >= singleFullExpected * (matchedComps.length - 0.35)));

  const totalSlots = matchedComps.length;
  const result: Product2DFabricSlot[] = [];

  for (let i = 0; i < totalSlots; i++) {
    const { comp, catItem } = matchedComps[i];
    const matName = (comp.material || '').trim();
    const varName = (comp.variant || '').trim();
    const fullFabName = varName ? `${matName} ${varName}` : matName;
    const folderId = comp.groupId || catItem?.group_id;
    const matchedItemId = comp.itemId || catItem?.id;
    const rule = folderId ? settings.groupRules?.[folderId] : undefined;

    const zoneInfo = specMeta.zones[i];
    const zoneLabel =
      zoneInfo?.label ||
      getDefaultZoneLabel(
        i + 1,
        totalSlots,
        inferredDualFull,
        specMeta.isSplitHeight || !inferredDualFull
      );

    let shareRatio = 1 / totalSlots;
    if (inferredDualFull) {
      shareRatio = 1;
    } else if (zoneInfo?.heightMm && baseOrderHMm > 0) {
      shareRatio = Math.min(1, Math.max(0.05, zoneInfo.heightMm / baseOrderHMm));
    } else if (zoneInfo?.sharePct && zoneInfo.sharePct > 0) {
      shareRatio = Math.min(1, Math.max(0.05, zoneInfo.sharePct / 100));
    } else if (totalCompQty > 0 && compUnitQtys[i] > 0) {
      shareRatio = Math.min(1, Math.max(0.05, compUnitQtys[i] / totalCompQty));
    }

    const slotOrderHMm = inferredDualFull
      ? baseOrderHMm
      : zoneInfo?.heightMm && zoneInfo.heightMm > 0
      ? zoneInfo.heightMm
      : Math.max(100, Math.round(baseOrderHMm * shareRatio));

    const slotOrderWMm = baseOrderWMm;
    const slotMarginH = rule?.heightMarginMm ?? heightMarginMm;
    const slotMarginW = rule?.widthMarginMm ?? widthMarginMm;
    const slotIsZebra = rule ? Boolean(rule.isZebra) : isZebra;

    const slotCutWMm = slotOrderWMm + slotMarginW;
    const slotCutHMm = slotIsZebra
      ? slotOrderHMm * 2 + slotMarginH
      : slotOrderHMm + slotMarginH;

    const rollWidthMm =
      catItem?.roll_width_mm && catItem.roll_width_mm > 0
        ? catItem.roll_width_mm
        : assignedTable?.defaultRollWidthMm || baseParsed?.rollWidthMm || 2000;

    result.push({
      slotIndex: i + 1,
      totalSlots,
      isMultiFabric: true,
      fabricName: fullFabName,
      materialName: matName,
      variantName: varName,
      zoneLabel,
      folderId,
      matchedItemId,
      orderWidthM: Number((slotOrderWMm / 1000).toFixed(3)),
      orderHeightM: Number((slotOrderHMm / 1000).toFixed(3)),
      cutWidthM: Number((slotCutWMm / 1000).toFixed(3)),
      cutHeightM: Number((slotCutHMm / 1000).toFixed(3)),
      orderWidthMm: slotOrderWMm,
      orderHeightMm: slotOrderHMm,
      cutWidthMm: slotCutWMm,
      cutHeightMm: slotCutHMm,
      rollWidthMm,
      allowRotation: rule ? Boolean(rule.allowRotation) : defaultAllowRot,
      shareRatio: Number(shareRatio.toFixed(4)),
    });
  }

  // Якщо перший слот у specComment і в складі специфікації переплутаний місцями за назвою — зберігаємо порядок як у БАС
  return result.filter((s) => Boolean(normalizeText(s.fabricName)));
}

/**
 * Повертає всі очікувані 2D taskId для однієї фізичної штори (1 шт для стандарту, 2..4 шт для комбі)
 */
export function getExpected2DTaskIdsForCurtain(
  orderId: string,
  prod: ProductItem,
  pieceIdx: number,
  customSettings?: TechnologySettings,
  customCatalog?: CatalogItem[],
  customGroups?: CatalogGroup[]
): string[] {
  const slots = extractProduct2DFabrics(
    prod,
    customSettings,
    customCatalog,
    customGroups
  );
  const prodId = prod.id || 'item';
  return slots.map((s) =>
    build2DTaskId(orderId, prodId, pieceIdx, s.slotIndex, s.totalSlots)
  );
}