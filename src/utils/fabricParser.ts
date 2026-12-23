import type {
  TechnologySettings,
  CatalogItem,
  CatalogGroup,
  ParsedFabricResult,
  ProductionOrder,
  OrderMaterialChangeRequest
} from '../types/domain';
import { api } from '../api/client';
import {
  resolveProductRoute,
  resolveOrderInitialRouteStatus,
  resolveNextStepStatusAfter,
  isFolderInTreeSet,
  getRouteMaterialFolderSets,
} from './routeEngine';

export const BAS_SETTINGS_UPDATED_EVENT = 'dunes_bas_settings_updated';
export const BAS_CATALOG_UPDATED_EVENT = 'dunes_bas_catalog_updated';

const LEGACY_BUSINESS_STORAGE_KEYS = [
  'dunes_technology_settings',
  'dunes_catalog_items',
  'dunes_catalog_groups',
  'dunes_production_warehouse',
  'dunes_finished_goods_warehouse',
  'dunes_production_queue_custom_v3',
  'dunes_departments_v1',
  'dunes_employees_v1',
  'dunes_ui_layouts_map_v1',
  'dunes_ui_layout_configs_v2',
  'dunes_orders_overrides_v1',
];

const defaultSettings: TechnologySettings = {
  productionWarehouse: '',
  cuttingTables: [
    { id: 'table-1', name: 'Стіл №1 (Стандарт)', folderIds: [], defaultRollWidthMm: 2000, isActive: true },
    { id: 'table-2', name: 'Стіл №2 (День-Ніч)', folderIds: [], defaultRollWidthMm: 2000, isActive: true },
  ],
  fabricGroupIds: [],
  groupRules: {},
  defaultHeightMarginMm: 150,
  defaultWidthMarginMm: 0,
  edgeTrimMm: 10,
  maxHeightDifferenceMm: 300,
  minRemnantWidthMm: 100,
  maxRemnantWidthMm: 400,
  minRemnantLengthMm: 1000,
  sawBladeThicknessMm: 3,
};

let inMemorySettingsCache: TechnologySettings | null = null;
let inMemoryCatalogItems: CatalogItem[] = [];
let inMemoryCatalogGroups: CatalogGroup[] = [];

export function clearLegacyBusinessLocalStorage(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  for (const key of LEGACY_BUSINESS_STORAGE_KEYS) {
    try {
      window.localStorage.removeItem(key);
    } catch {}
  }
}

export function setCachedCatalogData(items: CatalogItem[], groups: CatalogGroup[]): void {
  inMemoryCatalogItems = Array.isArray(items) ? items : [];
  inMemoryCatalogGroups = Array.isArray(groups) ? groups : [];
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BAS_CATALOG_UPDATED_EVENT));
  }
}

export function getProductionWarehouseName(customSettings?: TechnologySettings): string {
  const s = customSettings || getTechnologySettings();
  return (s.productionWarehouse || '').trim() || 'Виробництво';
}

export function getFinishedGoodsWarehouseName(customSettings?: TechnologySettings): string {
  const s = customSettings || getTechnologySettings();
  return (s.finishedGoodsWarehouse || '').trim() || getProductionWarehouseName(s);
}

export function normalizeText(text: string): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .replace(/в/g, 'b')
    .replace(/н/g, 'h')
    .replace(/а/g, 'a')
    .replace(/с/g, 'c')
    .replace(/е/g, 'e')
    .replace(/о/g, 'o')
    .replace(/р/g, 'p')
    .replace(/х/g, 'x')
    .replace(/і/g, 'i')
    .replace(/т/g, 't')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildGroupBreadcrumbs(groups: CatalogGroup[]): Map<string, string> {
  const groupMap = new Map<string, CatalogGroup>();
  groups.forEach((g) => groupMap.set(g.id, g));

  const resultMap = new Map<string, string>();

  groups.forEach((group) => {
    const pathSegments: string[] = [group.name];
    let currentParentId = group.parent_id;
    const visited = new Set<string>([group.id]);

    while (currentParentId && groupMap.has(currentParentId)) {
      if (visited.has(currentParentId)) break;
      visited.add(currentParentId);
      const parent = groupMap.get(currentParentId)!;
      pathSegments.unshift(parent.name);
      currentParentId = parent.parent_id;
    }

    resultMap.set(group.id, pathSegments.join(' ➔ '));
  });

  return resultMap;
}

export function getTechnologySettings(): TechnologySettings {
  return inMemorySettingsCache || defaultSettings;
}

// Завантаження маршрутів із бази BAF (виключно в оперативну пам'ять без localStorage)
export async function syncTechnologySettingsFromBas(): Promise<TechnologySettings> {
  try {
    const data = await api.getRoutingSettings();
    if (data && typeof data === 'object' && Object.keys(data).length > 0) {
      const merged: TechnologySettings = {
        ...defaultSettings,
        ...data,
      };
      inMemorySettingsCache = merged;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(BAS_SETTINGS_UPDATED_EVENT));
      }
      return merged;
    }
  } catch (err) {
    console.error('Помилка завантаження налаштувань маршрутів з BAF:', err);
  }
  return getTechnologySettings();
}

// Збереження маршрутів безпосередньо в базу BAF (спочатку сервер, потім пам'ять)
export async function saveTechnologySettingsToBas(settings: TechnologySettings): Promise<void> {
  await api.saveRoutingSettings(settings);
  inMemorySettingsCache = settings;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BAS_SETTINGS_UPDATED_EVENT));
  }
}

export function getCachedCatalogItems(): CatalogItem[] {
  return inMemoryCatalogItems;
}

export function parseFabricFromVariant(
  variantRaw: string,
  productNameRaw: string = '',
  catalogItems: CatalogItem[] = [],
  productId?: string,
  productComponents?: Array<{
    itemId?: string;
    groupId?: string;
    material: string;
    variant?: string;
    quantity?: number;
    totalQuantity?: number;
    unit?: string;
    category?: string;
  }>,
  specComment?: string
): ParsedFabricResult | null {
  const settings = getTechnologySettings();
  const itemsToSearch = catalogItems.length > 0 ? catalogItems : getCachedCatalogItems();

  // ★ ПІДТРИМКА РЕМОНТУ БЕЗ ХАРАКТЕРИСТИКИ (витягуємо тканину та розміри зі Специфікації та ревізії цеху)
  let effectiveVariant = (variantRaw || '').trim();
  if (!effectiveVariant && ((productComponents && productComponents.length > 0) || specComment)) {
    const activeGroupIds = new Set(settings.fabricGroupIds || []);
    const commentText = (specComment || '').replace(/(\d)[\s\u00A0]+(\d)/g, '$1$2');

    // 1. Перевіряємо, чи вже є точна мітка [РЕВІЗІЯ ЦЕХУ: 480x1500 мм | Тканина: BH 15 BH-1500 ...]
    const revMatch = commentText.match(/\[РЕВІЗІЯ ЦЕХУ:\s*(\d+)\s*x\s*(\d+)\s*мм(?:\s*\|\s*Тканина:\s*([^|\]]+))?/i);
    if (revMatch) {
      const wM = (Number(revMatch[1]) / 1000).toFixed(3);
      const hM = (Number(revMatch[2]) / 1000).toFixed(3);
      const revFabric = (revMatch[3] || '').trim();
      if (revFabric) {
        effectiveVariant = `${revFabric} ${wM} ${hM}`;
      }
    }

    // 2. Якщо ревізії ще не було — шукаємо рядок тканини у складі Специфікації (напр. ВН 15 | ВН-1500 | 0,480 пог.м)
    if (!effectiveVariant && productComponents) {
      const fabricComp = productComponents.find((c) => {
        if (c.groupId && activeGroupIds.has(c.groupId)) return true;
        const catItem = itemsToSearch.find(
          (it) => (c.itemId && it.id === c.itemId) || it.name.toLowerCase() === (c.material || '').toLowerCase()
        );
        if (catItem && activeGroupIds.has(catItem.group_id)) return true;
        return c.category === 'fabric';
      });

      if (fabricComp && fabricComp.material.toLowerCase() !== 'тканина') {
        const fabFullName = `${fabricComp.material}${fabricComp.variant ? ` ${fabricComp.variant}` : ''}`.trim();
        const rawQty = Number(fabricComp.quantity || fabricComp.totalQuantity || 0.5);
        const widthM = rawQty > 20 ? Number((rawQty / 1000).toFixed(3)) : Number(rawQty.toFixed(3));

        // Шукаємо висоту в коментарі специфікації (напр. "1,50" або "0,48 х 1,50" або "1500")
        let heightM = 1.5;
        const cleanComment = commentText.replace(/\[РЕВІЗІЯ ЦЕХУ:[^\]]*\]/gi, '').trim();
        const numsInComment = cleanComment.match(/\d+(?:[.,]\d+)?/g);
        if (numsInComment && numsInComment.length > 0) {
          const lastNum = parseFloat(numsInComment[numsInComment.length - 1].replace(',', '.'));
          if (!isNaN(lastNum) && lastNum > 0) {
            heightM = lastNum > 20 ? Number((lastNum / 1000).toFixed(3)) : Number(lastNum.toFixed(3));
          }
        }

        effectiveVariant = `${fabFullName} ${widthM} ${heightM}`;
      }
    }
  }

  if (!effectiveVariant) return null;
  const cleanRaw = effectiveVariant.replace(/^\s*\(\|\)\s*$/g, '').trim();

  const tailRegex =
    /\s+(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)(?:\s+(?:ліве|праве|левое|правое|центр|л|п|[тt]\d+))*\s*$/i;
  const tailMatch = cleanRaw.match(tailRegex);

  if (!tailMatch || tailMatch.index === undefined) {
    return null;
  }

  const widthStr = tailMatch[1];
  const heightStr = tailMatch[2];

  const cleanWidth = parseFloat(widthStr.replace(',', '.'));
  const cleanHeight = parseFloat(heightStr.replace(',', '.'));

  if (isNaN(cleanWidth) || isNaN(cleanHeight) || cleanWidth <= 0 || cleanHeight <= 0) {
    return null;
  }

  const orderWidthM = cleanWidth > 20 ? Number((cleanWidth / 1000).toFixed(3)) : Number(cleanWidth.toFixed(3));
  const orderHeightM = cleanHeight > 20 ? Number((cleanHeight / 1000).toFixed(3)) : Number(cleanHeight.toFixed(3));

  let fabricPart = cleanRaw.slice(0, tailMatch.index).trim().replace(/\s+/g, ' ');

  const cachedGroups = getCachedCatalogGroups();
  const { folders2D, items2D } = getRouteMaterialFolderSets(settings);

  const activeItems = itemsToSearch.filter((item) => {
    if (items2D.has(item.id)) return true;
    if (!isFolderInTreeSet(item.group_id, folders2D, cachedGroups)) return false;
    const rule = settings.groupRules?.[item.group_id];
    if (rule && rule.selectedItemIds && rule.selectedItemIds.length > 0) {
      if (rule.selectedItemIds.includes('__NONE__')) return false;
      return rule.selectedItemIds.includes(item.id);
    }
    return true;
  });

  const normFabricPart = normalizeText(fabricPart);

  const matchedItem = activeItems
    .filter((item) => {
      if (!item.name) return false;
      const normItemName = normalizeText(item.name);
      return normFabricPart.includes(normItemName);
    })
    .sort((a, b) => b.name.length - a.name.length)[0];

  // Якщо знайдено номенклатуру тканини з каталогу BAS — автоматично відрізаємо будь-який префікс кольору системи перед нею
  if (matchedItem && matchedItem.name) {
    const tokens = fabricPart.split(' ');
    const normTarget = normalizeText(matchedItem.name);
    for (let i = 0; i < tokens.length; i++) {
      const candidate = tokens.slice(i).join(' ');
      if (normalizeText(candidate).startsWith(normTarget)) {
        fabricPart = candidate.trim();
        break;
      }
    }
  }

  const assignedRoute = resolveProductRoute(
    {
      id: productId || '',
      itemId: productId,
      name: productNameRaw,
      variant: variantRaw,
      quantity: 1,
      components: (productComponents as any) || [],
    },
    settings,
    itemsToSearch,
    cachedGroups,
    false
  );

  const cutStep = assignedRoute?.steps?.find((s) => s.operationType === 'material_consuming');
  const assignedTable = cutStep
    ? (settings.cuttingTables || []).find(
        (t) =>
          t.id === cutStep.workstationId ||
          (Array.isArray(cutStep.workstationIds) && cutStep.workstationIds.includes(t.id))
      )
    : undefined;

  let isZebra = false;
  let heightMarginMm = settings.defaultHeightMarginMm ?? 150;
  let widthMarginMm = settings.defaultWidthMarginMm ?? 0;
  let allowRotation = false;

  if (assignedTable || cutStep) {
    isZebra = Boolean(assignedTable?.isZebraTable ?? cutStep?.isZebra);
    const isPlisse = Boolean(assignedTable?.isPlisse2dTable);
    heightMarginMm =
      assignedTable?.heightMarginMm ??
      cutStep?.heightMarginMm ??
      (isPlisse ? 350 : isZebra ? 200 : heightMarginMm);
    widthMarginMm = assignedTable?.widthMarginMm ?? cutStep?.widthMarginMm ?? widthMarginMm;
    allowRotation = Boolean(assignedTable?.allowRotation ?? cutStep?.allowRotation);
  } else if (matchedItem && settings.groupRules && settings.groupRules[matchedItem.group_id]) {
    const rule = settings.groupRules[matchedItem.group_id];
    isZebra = rule.isZebra;
    heightMarginMm = rule.heightMarginMm ?? heightMarginMm;
    widthMarginMm = rule.widthMarginMm ?? widthMarginMm;
    allowRotation = Boolean(rule.allowRotation);
  }

  const rollWidthMm =
    matchedItem?.roll_width_mm && matchedItem.roll_width_mm > 0
      ? matchedItem.roll_width_mm
      : assignedTable?.defaultRollWidthMm || 2000;

  const heightMarginM = heightMarginMm / 1000;
  const widthMarginM = widthMarginMm / 1000;

  const cutHeightM = isZebra
    ? Number((orderHeightM * 2 + heightMarginM).toFixed(3))
    : Number((orderHeightM + heightMarginM).toFixed(3));
  const cutWidthM = Number((orderWidthM + widthMarginM).toFixed(3));
  const finalFabricName = fabricPart || (matchedItem ? matchedItem.name : 'Тканина');

  return {
    fabricName: finalFabricName,
    folderId: matchedItem ? matchedItem.group_id : undefined,
    cutWidthM,
    cutHeightM,
    orderWidthM,
    orderHeightM,
    displayText: `${finalFabricName} (${cutWidthM.toFixed(3)} м × ${cutHeightM.toFixed(3)} м)`,
    rollWidthMm,
    matchedItemId: matchedItem?.id,
    allowRotation,
  };
}

export function resolveOrderRouteStepStatus(
  order: ProductionOrder,
  stage: 'cutting' | 'after_cutting' = 'cutting'
): string {
  const settings = getTechnologySettings();
  if (stage === 'cutting') {
    return resolveOrderInitialRouteStatus(order, settings);
  }
  return resolveNextStepStatusAfter(order, 'cutting_2d', settings).nextStatusName;
}

export function getCachedCatalogGroups(): CatalogGroup[] {
  return inMemoryCatalogGroups;
}

export function isMaterialChangeForFabric(
  req?: OrderMaterialChangeRequest
): boolean {
  if (!req) return true;
  if (req.mode === 'split_approved' || req.mode === 'recut_full') return true;

  if (typeof req.isFabric === 'boolean') {
    return req.isFabric;
  }

  const settings = getTechnologySettings();
  const catalogItems = getCachedCatalogItems();
  const catalogGroups = getCachedCatalogGroups();

  const fabricFolderIds = new Set<string>(settings.fabricGroupIds || []);
  const fabricItemIds = new Set<string>();

  const tables2D = new Set<string>(
    (settings.cuttingTables || [])
      .filter((t) => t.is2dCutting !== false)
      .map((t) => t.id)
  );

  (settings.cuttingTables || []).forEach((t) => {
    if (t.is2dCutting !== false) {
      (t.folderIds || []).forEach((fid) => fabricFolderIds.add(fid));
    }
  });

  (settings.routes || []).forEach((r) => {
    (r.steps || []).forEach((s) => {
      if (tables2D.has(s.workstationId)) {
        (s.consumedFolderIds || []).forEach((fid) => fabricFolderIds.add(fid));
        (s.consumedItemIds || []).forEach((iid) => fabricItemIds.add(iid));
      }
    });
  });

  const groupParentMap = new Map<string, string | null | undefined>();
  catalogGroups.forEach((g) => groupParentMap.set(g.id, g.parent_id));

  const isGroupInFabricTree = (groupId?: string | null): boolean => {
    let curr = groupId;
    let depth = 0;
    while (curr && depth < 15) {
      if (fabricFolderIds.has(curr)) return true;
      curr = groupParentMap.get(curr);
      depth++;
    }
    return false;
  };

  const checkCatalogItem = (item?: CatalogItem, fallbackGroupId?: string): boolean | null => {
    if (item) {
      if (fabricItemIds.has(item.id)) return true;
      if (fabricFolderIds.size > 0 && isGroupInFabricTree(item.group_id)) return true;

      const catLower = (item.category || '').toLowerCase().trim();
      if (catLower === 'тканина' || catLower === 'ткань' || catLower === 'тканини') {
        return true;
      }
      if (Array.isArray(item.additional_attributes)) {
        const hasFabricAttr = item.additional_attributes.some((attr) => {
          const val = (attr.value || '').toLowerCase().trim();
          return val === 'тканина' || val === 'ткань';
        });
        if (hasFabricAttr) return true;
      }
      if (fabricFolderIds.size > 0) return false;
    } else if (fallbackGroupId && fabricFolderIds.size > 0) {
      return isGroupInFabricTree(fallbackGroupId);
    }
    return null;
  };

  const newCatalogItem = req.newItemId
    ? catalogItems.find((c) => c.id === req.newItemId)
    : catalogItems.find((c) => c.name.toLowerCase().trim() === (req.newMaterial || '').toLowerCase().trim());

  const newCheck = checkCatalogItem(newCatalogItem, req.newGroupId);
  if (newCheck !== null) return newCheck;

  const oldCatalogItem = req.oldItemId
    ? catalogItems.find((c) => c.id === req.oldItemId)
    : catalogItems.find((c) => c.name.toLowerCase().trim() === (req.oldMaterial || '').toLowerCase().trim());

  const oldCheck = checkCatalogItem(oldCatalogItem, req.oldGroupId);
  if (oldCheck !== null) return oldCheck;

  return true;
}