import { useState, useEffect } from 'react';
import type {
  ProductionOrder,
  ProductItem,
  StockItem,
  CatalogItem,
  CatalogGroup,
  FabricCutTaskItem,
} from '../types/domain';
import { parseSpecificationComponents } from './specificationParser';
import {
  getCachedCatalogItems,
  getCachedCatalogGroups,
  getTechnologySettings,
} from './fabricParser';
import {
  parseProductCharacteristics,
  type ParsedProductCharacteristics,
} from './characteristicParser';
import { doesItemMatchStepSelection } from './routeEngine';
import { BAS_BASE_URL, BAS_AUTH_HEADER } from '../config';
import { compareCustomerRefNumbers, getPrimaryOrderNumber } from './orderNumberHelper';

export type OrderSortField =
  | 'isUrgent'
  | 'customerRefNumber'
  | 'customerName'
  | 'customerOrderNumber'
  | 'orderNumber'
  | 'orderDate'
  | 'productsCount'
  | 'productType'
  | 'fabricName'
  | 'systemColor'
  | 'controlType'
  | 'maxCutHeight'
  | 'maxCutWidth'
  | 'totalAreaM2';

export type ItemSortField =
  | 'isUrgent'
  | 'productName'
  | 'fabricName'
  | 'systemColor'
  | 'materialColor'
  | 'controlType'
  | 'orderWidthMm'
  | 'orderHeightMm'
  | 'cutHeightMm'
  | 'cutWidthMm'
  | 'areaM2'
  | 'customerName'
  | 'customerRefNumber'
  | 'customerOrderNumber'
  | 'orderNumber'
  | 'customParam';

export type FabricSortField = ItemSortField;

export interface SortRuleItem<T> {
  field: T;
  direction: 'asc' | 'desc';
  customParamName?: string;
}

export interface FieldDefinition<T> {
  field: T;
  label: string;
  icon: string;
  description: string;
}

export interface ProductTypeQueueProfile {
  id: string;
  name: string;
  enabled: boolean;
  productFolderIds: string[];
  productItemIds: string[];
  orderRules: SortRuleItem<OrderSortField>[];
  itemRules: SortRuleItem<ItemSortField>[];
}

export const ORDER_SORT_FIELDS: FieldDefinition<OrderSortField>[] = [
  { field: 'isUrgent', label: '⚡ Терміновість', icon: '⚡', description: 'Замовлення з прапорцем або авто-дефіцитом' },
  { field: 'customerRefNumber', label: '🏷️ № Покупця (сайт)', icon: '🏷️', description: 'Номер замовлення клієнта Номер/Рік (1/26)' },
  { field: 'productType', label: '🪟 Тип штори (виріб)', icon: '🪟', description: 'Групування за назвою виробу з BAS' },
  { field: 'fabricName', label: '🧵 Тканина / матеріал', icon: '🧵', description: 'Основна тканина або матеріал замовлення' },
  { field: 'systemColor', label: '🎨 Колір системи', icon: '🎨', description: 'Колір профілю/системи з характеристики' },
  { field: 'controlType', label: '🕹️ Керування', icon: '🕹️', description: 'Сторона або тип керування (Ліве/Праве/Т3)' },
  { field: 'customerName', label: '👤 Клієнт / Дилер', icon: '👤', description: 'Групування партій одного замовника' },
  { field: 'customerOrderNumber', label: '📄 Номер замовлення покупця', icon: '📄', description: 'Номер документа клієнта' },
  { field: 'orderNumber', label: '🔢 Номер у BAS (FIFO)', icon: '🔢', description: 'Системний номер документа в базі' },
  { field: 'orderDate', label: '📅 Дата надходження', icon: '📅', description: 'Дата створення замовлення' },
  { field: 'productsCount', label: '📦 Кількість виробів', icon: '📦', description: 'Загальна кількість штук у замовленні' },
  { field: 'maxCutHeight', label: '↕️ Макс. висота виробу', icon: '↕️', description: 'Найдовше полотно в замовленні' },
  { field: 'maxCutWidth', label: '↔️ Макс. ширина виробу', icon: '↔️', description: 'Найширше полотно в замовленні' },
  { field: 'totalAreaM2', label: '📐 Загальна площа (м²)', icon: '📐', description: 'Сумарний метраж усіх виробів' },
];

export const FABRIC_SORT_FIELDS: FieldDefinition<ItemSortField>[] = [
  { field: 'isUrgent', label: '⚡ Терміновість', icon: '⚡', description: 'Термінові позиції в першу чергу' },
  { field: 'productName', label: '🪟 Тип штори (виріб)', icon: '🪟', description: 'Групування за назвою виробу' },
  { field: 'fabricName', label: '🧵 Тканина / матеріал', icon: '🧵', description: 'Мінімізація перестановок рулону/матеріалу' },
  { field: 'systemColor', label: '🎨 Колір системи', icon: '🎨', description: 'Колір профілю/системи з характеристики' },
  { field: 'materialColor', label: '🖌️ Колір тканини / варіант', icon: '🖌️', description: 'Артикул або відтінок матеріалу' },
  { field: 'controlType', label: '🕹️ Керування', icon: '🕹️', description: 'Сторона або тип керування (Ліве/Праве/Т3)' },
  { field: 'orderWidthMm', label: '↔️ Ширина виробу (мм)', icon: '↔️', description: 'Чиста ширина з характеристики' },
  { field: 'orderHeightMm', label: '↕️ Висота виробу (мм)', icon: '↕️', description: 'Чиста висота з характеристики' },
  { field: 'cutWidthMm', label: '✂️ Ширина розкрою (мм)', icon: '✂️', description: 'Ширина відрізу з припуском' },
  { field: 'cutHeightMm', label: '📏 Висота розкрою (мм)', icon: '📏', description: 'Довжина витяжки зі столу' },
  { field: 'areaM2', label: '📐 Площа полотна (м²)', icon: '📐', description: 'Квадратура деталі' },
  { field: 'customerName', label: '👤 Клієнт', icon: '👤', description: 'Контрагент замовлення' },
  { field: 'customerRefNumber', label: '🏷️ № Покупця (сайт)', icon: '🏷️', description: 'Номер замовлення клієнта Номер/Рік (1/26)' },
  { field: 'customerOrderNumber', label: '📄 Номер замовлення', icon: '📄', description: 'Номер замовлення клієнта' },
  { field: 'orderNumber', label: '🔢 Номер BAS', icon: '🔢', description: 'Номер замовлення в BAS' },
  { field: 'customParam', label: '🧩 Додатковий реквізит BAS', icon: '🧩', description: 'Будь-яке іменоване поле характеристики з BAS' },
];

export interface MultiLevelQueueConfig {
  orderRules: SortRuleItem<OrderSortField>[];
  fabricRules: SortRuleItem<ItemSortField>[];
  productProfiles?: ProductTypeQueueProfile[];
  autoEscalateOnStockArrival: boolean;
  strictQueueEnforcement: boolean;
}

export const DEFAULT_QUEUE_CONFIG: MultiLevelQueueConfig = {
  orderRules: [
    { field: 'isUrgent', direction: 'desc' },
    { field: 'customerRefNumber', direction: 'asc' },
    { field: 'customerName', direction: 'asc' },
    { field: 'orderNumber', direction: 'asc' },
  ],
  fabricRules: [
    { field: 'isUrgent', direction: 'desc' },
    { field: 'fabricName', direction: 'asc' },
    { field: 'cutHeightMm', direction: 'desc' },
    { field: 'cutWidthMm', direction: 'desc' },
  ],
  productProfiles: [],
  autoEscalateOnStockArrival: true,
  strictQueueEnforcement: true,
};

export const QUEUE_CONFIG_EVENT = 'dunes_queue_config_updated';

let inMemoryQueueConfig: MultiLevelQueueConfig = DEFAULT_QUEUE_CONFIG;

const emitQueueConfigUpdated = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(QUEUE_CONFIG_EVENT));
  }
};

export const loadQueueConfig = (): MultiLevelQueueConfig => {
  return inMemoryQueueConfig;
};

export const syncQueueConfigFromBas = async (): Promise<MultiLevelQueueConfig> => {
  try {
    const r = await fetch(`${BAS_BASE_URL}/settings/routing?key=QUEUE_SORT_CONFIG`, {
      headers: { Authorization: BAS_AUTH_HEADER },
    });
    if (r.ok) {
      const data = await r.json();
      if (data && typeof data === 'object' && Array.isArray(data.orderRules) && data.orderRules.length > 0) {
        inMemoryQueueConfig = {
          ...DEFAULT_QUEUE_CONFIG,
          ...data,
          productProfiles: Array.isArray(data.productProfiles) ? data.productProfiles : [],
        };
        emitQueueConfigUpdated();
      }
    }
  } catch {
    // при тимчасовій відсутності мережі залишаємо актуальний стан у пам'яті
  }
  return inMemoryQueueConfig;
};

export const saveQueueConfig = async (config: MultiLevelQueueConfig): Promise<void> => {
  const response = await fetch(`${BAS_BASE_URL}/settings/routing?key=QUEUE_SORT_CONFIG`, {
    method: 'POST',
    headers: {
      Authorization: BAS_AUTH_HEADER,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(config),
  });
  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(errText || `Помилка збереження регламенту черги в BAS: HTTP ${response.status}`);
  }
  inMemoryQueueConfig = {
    ...DEFAULT_QUEUE_CONFIG,
    ...config,
    productProfiles: Array.isArray(config.productProfiles) ? config.productProfiles : [],
  };
  emitQueueConfigUpdated();
};

export const useQueueConfig = (): MultiLevelQueueConfig => {
  const [config, setConfig] = useState<MultiLevelQueueConfig>(loadQueueConfig);

  useEffect(() => {
    const handleUpdate = () => setConfig(loadQueueConfig());
    window.addEventListener(QUEUE_CONFIG_EVENT, handleUpdate);
    return () => window.removeEventListener(QUEUE_CONFIG_EVENT, handleUpdate);
  }, []);

  return config;
};

export function resolveQueueProfileForProduct(
  prod: ProductItem | undefined,
  config: MultiLevelQueueConfig = inMemoryQueueConfig,
  customCatalog?: CatalogItem[],
  customGroups?: CatalogGroup[]
): ProductTypeQueueProfile | null {
  if (!prod) return null;
  const profiles = (config.productProfiles || []).filter((p) => p.enabled !== false);
  if (profiles.length === 0) return null;

  const catalogItems = customCatalog || getCachedCatalogItems();
  const catalogGroups = customGroups || getCachedCatalogGroups();
  const pNameLower = (prod.name || '').trim().toLowerCase();
  const catItem = catalogItems.find(
    (c) =>
      (prod.itemId && c.id === prod.itemId) ||
      c.id === prod.id ||
      (c.name || '').trim().toLowerCase() === pNameLower
  );

  const prodItemId = prod.itemId || catItem?.id || prod.id;
  const prodGroupId = prod.groupId || catItem?.group_id;

  return (
    profiles.find((profile) =>
      doesItemMatchStepSelection(
        prodItemId,
        prodGroupId,
        profile.productFolderIds || [],
        profile.productItemIds || [],
        catalogItems,
        catalogGroups
      )
    ) || null
  );
}

export function resolveQueueProfileForOrder(
  order: ProductionOrder,
  config: MultiLevelQueueConfig = inMemoryQueueConfig,
  customCatalog?: CatalogItem[],
  customGroups?: CatalogGroup[]
): ProductTypeQueueProfile | null {
  for (const prod of order.products || []) {
    const matched = resolveQueueProfileForProduct(prod, config, customCatalog, customGroups);
    if (matched) return matched;
  }
  return null;
}

const compareGenericValues = (
  valA: string | number | boolean,
  valB: string | number | boolean,
  direction: 'asc' | 'desc'
): number => {
  if (valA === valB) return 0;
  let diff = 0;
  if (typeof valA === 'boolean' && typeof valB === 'boolean') {
    diff = (valA ? 1 : 0) - (valB ? 1 : 0);
  } else if (typeof valA === 'number' && typeof valB === 'number') {
    diff = valA - valB;
  } else {
    const aEmpty = String(valA || '').trim() === '';
    const bEmpty = String(valB || '').trim() === '';
    if (aEmpty && !bEmpty) return 1;
    if (!aEmpty && bEmpty) return -1;
    diff = String(valA).localeCompare(String(valB), undefined, { numeric: true });
  }
  return direction === 'asc' ? diff : -diff;
};

const getItemAttributeValue = (
  parsed: ParsedProductCharacteristics,
  field: ItemSortField,
  ctx: {
    isUrgent: boolean;
    customerName: string;
    customerRefNumber: string;
    customerOrderNumber: string;
    orderNumber: string;
  },
  customParamName?: string
): string | number | boolean => {
  switch (field) {
    case 'isUrgent':
      return ctx.isUrgent;
    case 'productName':
      return parsed.productName;
    case 'fabricName':
      return parsed.fabricOrMaterial;
    case 'systemColor':
      return parsed.systemColor;
    case 'materialColor':
      return parsed.materialColor;
    case 'controlType':
      return parsed.controlType;
    case 'orderWidthMm':
      return parsed.orderWidthMm;
    case 'orderHeightMm':
      return parsed.orderHeightMm;
    case 'cutWidthMm':
      return parsed.cutWidthMm;
    case 'cutHeightMm':
      return parsed.cutHeightMm;
    case 'areaM2':
      return parsed.areaM2;
    case 'customerName':
      return ctx.customerName;
    case 'customerRefNumber':
      return ctx.customerRefNumber;
    case 'customerOrderNumber':
      return ctx.customerOrderNumber;
    case 'orderNumber':
      return ctx.orderNumber;
    case 'customParam': {
      if (!customParamName) return '';
      const raw = parsed.extraParams[customParamName];
      if (raw !== undefined && raw !== null) return raw;
      const lowerKey = customParamName.toLowerCase();
      const foundKey = Object.keys(parsed.extraParams).find(
        (k) => k.toLowerCase() === lowerKey
      );
      return foundKey ? parsed.extraParams[foundKey] : '';
    }
    default:
      return '';
  }
};

export const extractOrderSortAttributes = (order: ProductionOrder) => {
  const settings = getTechnologySettings();
  const catalogItems = getCachedCatalogItems();
  const catalogGroups = getCachedCatalogGroups();

  let maxH = 0;
  let maxW = 0;
  let totalArea = 0;
  let totalQty = 0;
  const fabrics: string[] = [];
  const productTypes: string[] = [];
  const systemColors: string[] = [];
  const controlTypes: string[] = [];

  (order.products || []).forEach((p) => {
    const qty = p.quantity || 1;
    totalQty += qty;
    const parsed = parseProductCharacteristics(
      p,
      settings,
      catalogItems,
      catalogGroups,
      order.isRepair
    );

    const w = parsed.cutWidthMm || parsed.orderWidthMm;
    const h = parsed.cutHeightMm || parsed.orderHeightMm;
    if (h > maxH) maxH = h;
    if (w > maxW) maxW = w;
    totalArea += parsed.areaM2 * qty;

    if (parsed.fabricOrMaterial && !fabrics.includes(parsed.fabricOrMaterial)) {
      fabrics.push(parsed.fabricOrMaterial);
    }
    if (parsed.productName && !productTypes.includes(parsed.productName)) {
      productTypes.push(parsed.productName);
    }
    if (parsed.systemColor && !systemColors.includes(parsed.systemColor)) {
      systemColors.push(parsed.systemColor);
    }
    if (parsed.controlType && !controlTypes.includes(parsed.controlType)) {
      controlTypes.push(parsed.controlType);
    }
  });

  return {
    isUrgent: Boolean(
      order.isUrgent || order.sortIndex === -1 || order.urgentRequest?.status === 'approved'
    ),
    customerRefNumber: String(order.customerRefNumber || ''),
    customerName: String(order.customerName || ''),
    customerOrderNumber: String(order.customerOrderNumber || order.number || ''),
    orderNumber: String(order.number || ''),
    orderDate: String(order.date || ''),
    productsCount: totalQty,
    productType: productTypes.join(', '),
    fabricName: fabrics.join(', ') || 'Не вказано',
    systemColor: systemColors.join(', '),
    controlType: controlTypes.join(', '),
    maxCutHeight: maxH,
    maxCutWidth: maxW,
    totalAreaM2: Number(totalArea.toFixed(2)),
  };
};

/**
 * Внутрішнє сортування виробів усередині замовлення:
 * використовує профіль типу штор із BAS (ProductTypeQueueProfile.itemRules) або глобальні fabricRules.
 */
export const sortOrderProducts = (
  products: ProductionOrder['products'],
  config: MultiLevelQueueConfig = inMemoryQueueConfig,
  orderContext?: ProductionOrder
) => {
  if (!products || products.length <= 1) return [...(products || [])];

  const settings = getTechnologySettings();
  const catalogItems = getCachedCatalogItems();
  const catalogGroups = getCachedCatalogGroups();

  const ctx = {
    isUrgent: Boolean(orderContext?.isUrgent || orderContext?.sortIndex === -1),
    customerName: String(orderContext?.customerName || ''),
    customerRefNumber: String(orderContext?.customerRefNumber || ''),
    customerOrderNumber: String(orderContext?.customerOrderNumber || orderContext?.number || ''),
    orderNumber: String(orderContext?.number || ''),
  };

  const parsedByProduct = new Map<ProductItem, ParsedProductCharacteristics>();
  const profileByProduct = new Map<ProductItem, ProductTypeQueueProfile | null>();
  products.forEach((p) => {
    parsedByProduct.set(
      p,
      parseProductCharacteristics(p, settings, catalogItems, catalogGroups, orderContext?.isRepair)
    );
    profileByProduct.set(
      p,
      resolveQueueProfileForProduct(p, config, catalogItems, catalogGroups)
    );
  });

  const fallbackRules =
    config.fabricRules && config.fabricRules.length > 0
      ? config.fabricRules
      : DEFAULT_QUEUE_CONFIG.fabricRules;

  return [...products].sort((p1, p2) => {
    const prof1 = profileByProduct.get(p1);
    const prof2 = profileByProduct.get(p2);
    const activeRules =
      prof1 && prof2 && prof1.id === prof2.id && prof1.itemRules.length > 0
        ? prof1.itemRules
        : fallbackRules;

    const attr1 = parsedByProduct.get(p1)!;
    const attr2 = parsedByProduct.get(p2)!;

    for (const rule of activeRules) {
      const valA = getItemAttributeValue(attr1, rule.field, ctx, rule.customParamName);
      const valB = getItemAttributeValue(attr2, rule.field, ctx, rule.customParamName);
      if (rule.field === 'customerRefNumber') {
        const cmp = compareCustomerRefNumbers(String(valA || ''), String(valB || ''), rule.direction);
        if (cmp !== 0) return cmp;
        continue;
      }
      const cmp = compareGenericValues(valA, valB, rule.direction);
      if (cmp !== 0) return cmp;
    }
    return 0;
  });
};

export const isOrderCoveredByStock = (order: ProductionOrder, stockList: StockItem[]): boolean => {
  if (!stockList || stockList.length === 0) return false;

  for (const prod of order.products) {
    const parsed = parseProductCharacteristics(prod);
    const rawComponents = prod.components || (prod as any).items || [];
    const specItems = parseSpecificationComponents(rawComponents, prod.quantity || 1);

    for (const item of specItems) {
      const rawMat = (item.material || '').toLowerCase();
      const isFabric = rawMat.includes('тканина') || rawMat.includes('ткань');

      let searchName = item.material.trim().toLowerCase();
      if (isFabric && parsed.fabricOrMaterial) {
        searchName = parsed.fabricOrMaterial.trim().toLowerCase();
      }

      const foundStock = stockList.find((s) => {
        const sClean = s.name.replace(/^тканина\s+/i, '').trim().toLowerCase();
        return sClean === searchName || sClean.includes(searchName) || searchName.includes(sClean);
      });

      const available = (foundStock?.productionStock || 0) + (foundStock?.mainStock || 0);
      if (available < item.totalQuantity) {
        return false;
      }
    }
  }
  return true;
};

export const applyAutoUrgentEscalation = (
  orders: ProductionOrder[],
  stockList: StockItem[],
  config: MultiLevelQueueConfig
): ProductionOrder[] => {
  if (!config.autoEscalateOnStockArrival) return orders;

  return orders.map((order) => {
    if (order.isUrgent) return order;

    const isWaitingMaterial = order.status === 'Очікує матеріали';
    if (isWaitingMaterial && isOrderCoveredByStock(order, stockList)) {
      return {
        ...order,
        isUrgent: true,
        urgentReason: 'Матеріали надійшли на склад (Авто-пріоритет)',
        autoEscalatedAt: new Date().toISOString(),
      };
    }

    return order;
  });
};

export const sortOrderQueue = (
  orders: ProductionOrder[],
  config: MultiLevelQueueConfig = inMemoryQueueConfig
): ProductionOrder[] => {
  const globalRules =
    config.orderRules && config.orderRules.length > 0
      ? config.orderRules
      : DEFAULT_QUEUE_CONFIG.orderRules;

  const catalogItems = getCachedCatalogItems();
  const catalogGroups = getCachedCatalogGroups();

  const attrsMap = new Map<string, ReturnType<typeof extractOrderSortAttributes>>();
  const profileMap = new Map<string, ProductTypeQueueProfile | null>();

  orders.forEach((o) => {
    attrsMap.set(o.id, extractOrderSortAttributes(o));
    profileMap.set(o.id, resolveQueueProfileForOrder(o, config, catalogItems, catalogGroups));
  });

  const sorted = [...orders].sort((a, b) => {
    const attrsA = attrsMap.get(a.id)!;
    const attrsB = attrsMap.get(b.id)!;

    // 1. Термінові замовлення завжди мають найвищий пріоритет
    if (attrsA.isUrgent !== attrsB.isUrgent) {
      return attrsA.isUrgent ? -1 : 1;
    }

    // 2. Захист черги пачок: замовлення з раніше запущеної пачки (launchedAt) завжди йдуть попереду нових пачок
    if (a.launchedAt && b.launchedAt) {
      const timeA = new Date(a.launchedAt).getTime();
      const timeB = new Date(b.launchedAt).getTime();
      if (!isNaN(timeA) && !isNaN(timeB) && Math.abs(timeA - timeB) > 60000) {
        return timeA - timeB;
      }
    }

    // 3. Якщо обидва замовлення належать до одного профілю типу штор із власним порядком замовлень — застосовуємо його
    const profA = profileMap.get(a.id);
    const profB = profileMap.get(b.id);
    const rules =
      profA && profB && profA.id === profB.id && profA.orderRules.length > 0
        ? profA.orderRules
        : globalRules;

    for (const rule of rules) {
      const valA = attrsA[rule.field];
      const valB = attrsB[rule.field];
      if (valA === valB) continue;

      if (rule.field === 'customerRefNumber') {
        const cmp = compareCustomerRefNumbers(String(valA || ''), String(valB || ''), rule.direction);
        if (cmp !== 0) return cmp;
        continue;
      }

      const cmp = compareGenericValues(valA, valB, rule.direction);
      if (cmp !== 0) return cmp;
    }
    return 0;
  });

  // Впорядковуємо вироби всередині кожного замовлення згідно з профілем типу штор / регламентом
  return sorted.map((o) => ({
    ...o,
    products: sortOrderProducts(o.products || [], config, o),
  }));
};

/**
 * Універсальне сортування деталей для будь-якого столу (2D / 1D):
 * враховує режим столу (strict_queue vs optimize), терміновість, хвилю запуску та профіль типу штор / fabricRules.
 */
export const sortCutTasksByQueueRules = <
  T extends FabricCutTaskItem & { batchWave?: number; variant?: string }
>(
  tasks: T[],
  orders: ProductionOrder[],
  config: MultiLevelQueueConfig = inMemoryQueueConfig,
  options: { mode: 'optimize' | 'strict_queue'; customOrderIds?: string[] }
): T[] => {
  const customOrderIds = options.customOrderIds || [];
  const settings = getTechnologySettings();
  const catalogItems = getCachedCatalogItems();
  const catalogGroups = getCachedCatalogGroups();

  const orderMap = new Map<string, ProductionOrder>();
  orders.forEach((o) => orderMap.set(o.id, o));

  const taskMeta = new Map<
    string,
    { parsed: ParsedProductCharacteristics; profile: ProductTypeQueueProfile | null }
  >();

  tasks.forEach((t) => {
    const ord = orderMap.get(t.orderId);
    const prod = ord?.products?.find(
      (p) =>
        (t.productId && String(p.id) === String(t.productId)) ||
        (t.productItemId && p.itemId === t.productItemId) ||
        t.productName.startsWith(p.name)
    );
    const syntheticProd: ProductItem = prod || {
      id: t.productId || t.id,
      itemId: t.productItemId,
      groupId: t.productGroupId,
      name: t.productName,
      variant: t.variant || '',
      quantity: 1,
      components: [],
    };
    const parsed = parseProductCharacteristics(
      syntheticProd,
      settings,
      catalogItems,
      catalogGroups,
      ord?.isRepair
    );
    taskMeta.set(t.id, {
      parsed: {
        ...parsed,
        fabricOrMaterial: t.fabricName || parsed.fabricOrMaterial,
        orderWidthMm: t.orderWidthMm || parsed.orderWidthMm,
        orderHeightMm: t.orderHeightMm || parsed.orderHeightMm,
        cutWidthMm: t.cutWidthMm || parsed.cutWidthMm,
        cutHeightMm: t.cutHeightMm || parsed.cutHeightMm,
        areaM2:
          t.cutWidthMm > 0 && t.cutHeightMm > 0
            ? Number(((t.cutWidthMm * t.cutHeightMm) / 1_000_000).toFixed(3))
            : parsed.areaM2,
      },
      profile: resolveQueueProfileForProduct(syntheticProd, config, catalogItems, catalogGroups),
    });
  });

  const fallbackRules =
    config.fabricRules && config.fabricRules.length > 0
      ? config.fabricRules
      : DEFAULT_QUEUE_CONFIG.fabricRules;

  return [...tasks].sort((a, b) => {
    const idxA = customOrderIds.indexOf(a.id);
    const idxB = customOrderIds.indexOf(b.id);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;

    if (a.isUrgent !== b.isUrgent) {
      return a.isUrgent ? -1 : 1;
    }

    const waveA = a.batchWave || 0;
    const waveB = b.batchWave || 0;
    if (waveA > 0 && waveB > 0 && waveA !== waveB) {
      return waveA - waveB;
    }

    if (options.mode === 'strict_queue') {
      const rankA = a.queueRank ?? 999;
      const rankB = b.queueRank ?? 999;
      if (rankA !== rankB) return rankA - rankB;
      return (a.curtainNumber ?? 0) - (b.curtainNumber ?? 0);
    }

    const metaA = taskMeta.get(a.id)!;
    const metaB = taskMeta.get(b.id)!;
    const rules =
      metaA.profile &&
      metaB.profile &&
      metaA.profile.id === metaB.profile.id &&
      metaA.profile.itemRules.length > 0
        ? metaA.profile.itemRules
        : fallbackRules;

    const ctxA = {
      isUrgent: Boolean(a.isUrgent),
      customerName: String(a.customerName || ''),
      customerRefNumber: String(a.customerRefNumber || ''),
      customerOrderNumber: String(a.customerOrderNumber || a.orderNumber || ''),
      orderNumber: String(a.orderNumber || ''),
    };
    const ctxB = {
      isUrgent: Boolean(b.isUrgent),
      customerName: String(b.customerName || ''),
      customerRefNumber: String(b.customerRefNumber || ''),
      customerOrderNumber: String(b.customerOrderNumber || b.orderNumber || ''),
      orderNumber: String(b.orderNumber || ''),
    };

    for (const rule of rules) {
      const valA = getItemAttributeValue(metaA.parsed, rule.field, ctxA, rule.customParamName);
      const valB = getItemAttributeValue(metaB.parsed, rule.field, ctxB, rule.customParamName);
      if (rule.field === 'customerRefNumber') {
        const cmp = compareCustomerRefNumbers(String(valA || ''), String(valB || ''), rule.direction);
        if (cmp !== 0) return cmp;
        continue;
      }
      const cmp = compareGenericValues(valA, valB, rule.direction);
      if (cmp !== 0) return cmp;
    }

    if ((a.queueRank ?? 999) !== (b.queueRank ?? 999)) {
      return (a.queueRank ?? 999) - (b.queueRank ?? 999);
    }
    return b.cutHeightMm - a.cutHeightMm;
  });
};

export const canTakeOrderInWork = (
  order: ProductionOrder,
  sortedQueue: ProductionOrder[],
  isStrict: boolean
): { allowed: boolean; blockingOrderNumber?: string } => {
  if (!isStrict) return { allowed: true };

  if (!order.isUrgent && order.sortIndex !== -1) {
    const urgentInQueue = sortedQueue.find(
      (o) => (o.isUrgent || o.sortIndex === -1) && o.id !== order.id && o.status !== 'Готово'
    );
    if (urgentInQueue) {
      return {
        allowed: false,
        blockingOrderNumber: getPrimaryOrderNumber(urgentInQueue),
      };
    }
  }

  return { allowed: true };
};