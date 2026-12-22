import type { ProductionOrder, StockItem } from '../types/domain';
import { parseSpecificationComponents } from './specificationParser';
import { parseFabricFromVariant } from './fabricParser';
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
  | 'fabricName'
  | 'maxCutHeight'
  | 'maxCutWidth'
  | 'totalAreaM2';

export type FabricSortField =
  | 'isUrgent'
  | 'fabricName'
  | 'cutHeightMm'
  | 'cutWidthMm'
  | 'areaM2'
  | 'customerName'
  | 'customerRefNumber'
  | 'customerOrderNumber'
  | 'orderNumber';

export interface SortRuleItem<T> {
  field: T;
  direction: 'asc' | 'desc';
}

export interface FieldDefinition<T> {
  field: T;
  label: string;
  icon: string;
  description: string;
}

export const ORDER_SORT_FIELDS: FieldDefinition<OrderSortField>[] = [
  { field: 'isUrgent', label: '⚡ Терміновість', icon: '⚡', description: 'Замовлення з прапорцем або авто-дефіцитом' },
  { field: 'customerRefNumber', label: '🏷️ № Покупця (сайт)', icon: '🏷️', description: 'Номер замовлення клієнта Номер/Рік (1/26)' },
  { field: 'customerName', label: 'Клієнт / Дилер', icon: '👤', description: 'Групування партій одного замовника' },
  { field: 'customerOrderNumber', label: 'Номер замовлення покупця', icon: '📄', description: 'Номер документа клієнта' },
  { field: 'orderNumber', label: 'Номер у BAS (FIFO)', icon: '🔢', description: 'Системний номер документа в базі' },
  { field: 'orderDate', label: 'Дата надходження', icon: '📅', description: 'Дата створення замовлення' },
  { field: 'productsCount', label: 'Кількість виробів', icon: '📦', description: 'Загальна кількість штук у замовленні' },
  { field: 'fabricName', label: 'Тканина (переважна)', icon: '🧵', description: 'Основна тканина замовлення' },
  { field: 'maxCutHeight', label: 'Макс. висота виробу', icon: '↕️', description: 'Найдовше полотно в замовленні' },
  { field: 'maxCutWidth', label: 'Макс. ширина виробу', icon: '↔️', description: 'Найширше полотно в замовленні' },
  { field: 'totalAreaM2', label: 'Загальна площа (м²)', icon: '📐', description: 'Сумарний метраж усіх виробів' },
];

export const FABRIC_SORT_FIELDS: FieldDefinition<FabricSortField>[] = [
  { field: 'isUrgent', label: '⚡ Терміновість', icon: '⚡', description: 'Термінові полотна в першу чергу' },
  { field: 'fabricName', label: 'Рулон тканини', icon: '🧵', description: 'Мінімізація перестановок рулону' },
  { field: 'cutHeightMm', label: 'Висота розкрою (мм)', icon: '↕️', description: 'Довжина витяжки зі столу' },
  { field: 'cutWidthMm', label: 'Ширина розкрою (мм)', icon: '↔️', description: 'Ширина відрізу' },
  { field: 'areaM2', label: 'Площа полотна (м²)', icon: '📐', description: 'Квадратура деталі' },
  { field: 'customerName', label: 'Клієнт', icon: '👤', description: 'Контрагент замовлення' },
  { field: 'customerRefNumber', label: '🏷️ № Покупця (сайт)', icon: '🏷️', description: 'Номер замовлення клієнта Номер/Рік (1/26)' },
  { field: 'customerOrderNumber', label: 'Номер замовлення', icon: '📄', description: 'Номер замовлення клієнта' },
  { field: 'orderNumber', label: 'Номер BAS', icon: '🔢', description: 'Номер замовлення в BAS' },
];

export interface MultiLevelQueueConfig {
  orderRules: SortRuleItem<OrderSortField>[];
  fabricRules: SortRuleItem<FabricSortField>[];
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
  autoEscalateOnStockArrival: true,
  strictQueueEnforcement: true,
};

const QUEUE_STORAGE_KEY = 'dunes_production_queue_custom_v3';

export const loadQueueConfig = (): MultiLevelQueueConfig => {
  // Фонове підвантаження актуального регламенту черги з бази 1С
  fetch(`${BAS_BASE_URL}/settings/routing?key=QUEUE_SORT_CONFIG`, {
    headers: { Authorization: BAS_AUTH_HEADER },
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data && Array.isArray(data.orderRules) && data.orderRules.length > 0) {
        const merged = { ...DEFAULT_QUEUE_CONFIG, ...data };
        localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(merged));
      }
    })
    .catch(() => {});

  try {
    const saved = localStorage.getItem(QUEUE_STORAGE_KEY);
    return saved ? { ...DEFAULT_QUEUE_CONFIG, ...JSON.parse(saved) } : DEFAULT_QUEUE_CONFIG;
  } catch {
    return DEFAULT_QUEUE_CONFIG;
  }
};

export const saveQueueConfig = (config: MultiLevelQueueConfig): void => {
  localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(config));
  fetch(`${BAS_BASE_URL}/settings/routing?key=QUEUE_SORT_CONFIG`, {
    method: 'POST',
    headers: {
      Authorization: BAS_AUTH_HEADER,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(config),
  }).catch(() => {});
};

export const extractOrderSortAttributes = (order: ProductionOrder) => {
  let maxH = 0;
  let maxW = 0;
  let totalArea = 0;
  let totalQty = 0;
  const fabrics: string[] = [];

  (order.products || []).forEach((p) => {
    const qty = p.quantity || 1;
    totalQty += qty;
    const parsed = parseFabricFromVariant(
      p.variant || '',
      p.name || '',
      [],
      p.id,
      p.components,
      p.specComment
    );
    const w = parsed ? Math.round(parsed.cutWidthM * 1000) : 1000;
    const h = parsed ? Math.round(parsed.cutHeightM * 1000) : 1500;
    if (h > maxH) maxH = h;
    if (w > maxW) maxW = w;
    totalArea += ((w * h) / 1_000_000) * qty;
    if (parsed?.fabricName && !fabrics.includes(parsed.fabricName)) {
      fabrics.push(parsed.fabricName);
    }
  });

  return {
    isUrgent: Boolean(order.isUrgent || order.sortIndex === -1),
    customerRefNumber: String(order.customerRefNumber || ''),
    customerName: String(order.customerName || ''),
    customerOrderNumber: String(order.customerOrderNumber || order.number || ''),
    orderNumber: String(order.number || ''),
    orderDate: String(order.date || ''),
    productsCount: totalQty,
    fabricName: fabrics.join(', ') || 'Стандартна тканина',
    maxCutHeight: maxH,
    maxCutWidth: maxW,
    totalAreaM2: Number(totalArea.toFixed(2)),
  };
};

/**
 * Внутрішнє сортування виробів усередині замовлення:
 * Групує за тканиною, а однакові тканини шикує від найширшої до найвужчої (потім за висотою).
 */
export const sortOrderProducts = (products: ProductionOrder['products']) => {
  return [...products].sort((p1, p2) => {
    const parsed1 = parseFabricFromVariant(p1.variant || '', p1.name || '');
    const parsed2 = parseFabricFromVariant(p2.variant || '', p2.name || '');

    const fab1 = parsed1?.fabricName || '';
    const fab2 = parsed2?.fabricName || '';
    if (fab1 !== fab2) {
      return fab1.localeCompare(fab2);
    }

    const w1 = parsed1 ? Math.round(parsed1.cutWidthM * 1000) : 1000;
    const w2 = parsed2 ? Math.round(parsed2.cutWidthM * 1000) : 1000;
    if (w2 !== w1) {
      return w2 - w1; // Від ширшого до вужчого
    }

    const h1 = parsed1 ? Math.round(parsed1.cutHeightM * 1000) : 1500;
    const h2 = parsed2 ? Math.round(parsed2.cutHeightM * 1000) : 1500;
    return h2 - h1; // Від довшого до коротшого
  });
};

export const isOrderCoveredByStock = (order: ProductionOrder, stockList: StockItem[]): boolean => {
  if (!stockList || stockList.length === 0) return false;

  for (const prod of order.products) {
    const parsedFabric = parseFabricFromVariant(prod.variant || '', prod.name || '');
    const rawComponents = prod.components || (prod as any).items || [];
    const specItems = parseSpecificationComponents(rawComponents, prod.quantity || 1);

    for (const item of specItems) {
      const rawMat = (item.material || '').toLowerCase();
      const isFabric = rawMat.includes('тканина') || rawMat.includes('ткань');

      let searchName = item.material.trim().toLowerCase();
      if (isFabric && parsedFabric?.fabricName) {
        searchName = parsedFabric.fabricName.trim().toLowerCase();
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
  config: MultiLevelQueueConfig = DEFAULT_QUEUE_CONFIG
): ProductionOrder[] => {
  const rules = config.orderRules && config.orderRules.length > 0
    ? config.orderRules
    : DEFAULT_QUEUE_CONFIG.orderRules;

  const sorted = [...orders].sort((a, b) => {
    const attrsA = extractOrderSortAttributes(a);
    const attrsB = extractOrderSortAttributes(b);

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

    for (const rule of rules) {
      const valA = attrsA[rule.field];
      const valB = attrsB[rule.field];

      if (valA === valB) continue;

      if (rule.field === 'customerRefNumber') {
        const cmp = compareCustomerRefNumbers(String(valA || ''), String(valB || ''), rule.direction);
        if (cmp !== 0) return cmp;
        continue;
      }

      let diff = 0;
      if (typeof valA === 'boolean') {
        diff = (valA ? 1 : 0) - (valB ? 1 : 0);
      } else if (typeof valA === 'number') {
        diff = (valA as number) - (valB as number);
      } else {
        diff = String(valA).localeCompare(String(valB), undefined, { numeric: true });
      }

      if (diff !== 0) {
        return rule.direction === 'asc' ? diff : -diff;
      }
    }
    return 0;
  });

  // Впорядковуємо вироби всередині кожного замовлення
  return sorted.map((o) => ({
    ...o,
    products: sortOrderProducts(o.products || []),
  }));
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