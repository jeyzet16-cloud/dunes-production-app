import type {
  ProductionOrder,
  StockItem,
  TechnologySettings,
  CatalogItem,
  CatalogGroup,
} from '../types/domain';
import { normalizeText, parseFabricFromVariant } from './fabricParser';
import { extractProduct2DFabrics } from './multiFabricExtractor';
import { parseSpecificationComponents } from './specificationParser';
import { classifyMaterialByRouteFolders, isFolderInTreeSet } from './routeEngine';
import { calculate2DCutting, type FabricCutPiece } from '../modules/cutting/cutting2d';
import { getPrimaryOrderNumber } from './orderNumberHelper';

export type DispatcherPeriodPreset =
  | 'today'
  | '3d'
  | '7d'
  | '14d'
  | '30d'
  | 'all'
  | 'custom';

export interface DispatcherPeriodFilter {
  preset: DispatcherPeriodPreset;
  from?: string; // YYYY-MM-DD
  to?: string; // YYYY-MM-DD
}

export type DispatcherTabKey = 'pending' | 'in_production' | 'deficit' | 'ready';

export const DEFAULT_DISPATCHER_TAB_PERIODS: Record<
  DispatcherTabKey,
  DispatcherPeriodFilter
> = {
  pending: { preset: 'all' },
  in_production: { preset: 'all' },
  deficit: { preset: '30d' },
  ready: { preset: '7d' },
};

export interface OrderStockStatusResult {
  status: 'in_shop' | 'needs_transfer' | 'absolute_deficit';
  missingInShopNames: string[];
  missingEverywhereNames: string[];
  controlledCount: number;
}

function resolveCatalogItemForMaterial(
  params: { itemId?: string; materialName?: string },
  catalogItems: CatalogItem[]
): CatalogItem | undefined {
  if (params.itemId) {
    const byId = catalogItems.find((c) => c.id === params.itemId);
    if (byId) return byId;
  }

  const rawMat = (params.materialName || '')
    .replace(/^тканин[аи]\s+|^ткань\s+/i, '')
    .trim();
  if (!rawMat) return undefined;

  const baseMat = rawMat.split('(')[0].trim();
  const normRaw = normalizeText(rawMat);
  const normBase = normalizeText(baseMat);

  const exact = catalogItems.find((c) => {
    const cn = normalizeText(c.name || '');
    return cn === normRaw || cn === normBase;
  });
  if (exact) return exact;

  // Підбір базової номенклатури, якщо в назві є колір/варіант (наприклад "BH 2 BH-12" -> "BH 2")
  let bestPrefix: CatalogItem | undefined;
  let bestLen = 0;
  for (const c of catalogItems) {
    const cn = normalizeText(c.name || '');
    if (cn.length < 2) continue;
    if (
      normRaw.startsWith(`${cn} `) ||
      normBase.startsWith(`${cn} `)
    ) {
      if (cn.length > bestLen) {
        bestLen = cn.length;
        bestPrefix = c;
      }
    }
  }
  return bestPrefix;
}

/**
 * Перевіряє, чи підпадає матеріал (папка або конкретна номенклатура BAS) під контроль дефіциту.
 * Підтримує 3 режими в налаштуваннях:
 * - 'all' (усі матеріали, за замовчуванням);
 * - 'selected_only' (контролюються тільки обрані папки/підпапки або позиції);
 * - 'exclude_selected' (контролюються всі, крім обраних папок/підпапок або позицій).
 */
export function isMaterialDeficitControlled(
  params: { itemId?: string; groupId?: string; materialName?: string },
  settings: TechnologySettings,
  catalogItems: CatalogItem[],
  catalogGroups: CatalogGroup[]
): boolean {
  const cfg = settings.deficitControl;
  if (!cfg || cfg.mode === 'all') return true;

  const folderIds = Array.isArray(cfg.folderIds) ? cfg.folderIds : [];
  const itemIds = Array.isArray(cfg.itemIds) ? cfg.itemIds : [];

  if (cfg.mode === 'selected_only' && folderIds.length === 0 && itemIds.length === 0) {
    return true;
  }

  const catItem = resolveCatalogItemForMaterial(params, catalogItems);
  const effectiveItemId = params.itemId || catItem?.id;
  const effectiveGroupId = params.groupId || catItem?.group_id;

  const matchesItem = Boolean(effectiveItemId && itemIds.includes(effectiveItemId));
  const matchesFolder = Boolean(
    effectiveGroupId &&
      folderIds.length > 0 &&
      isFolderInTreeSet(effectiveGroupId, folderIds, catalogGroups)
  );
  const isSelected = matchesItem || matchesFolder;

  if (cfg.mode === 'selected_only') {
    return isSelected;
  }
  if (cfg.mode === 'exclude_selected') {
    return !isSelected;
  }
  return true;
}

function isSpecItemFabric(
  item: { itemId?: string; material?: string; category?: string },
  matCategory: 'fabric' | 'profile' | 'hardware',
  fabricSlots: Array<{ matchedItemId?: string; materialName?: string; fabricName?: string }>
): boolean {
  if (matCategory === 'fabric') return true;
  const catLower = (item.category || '').trim().toLowerCase();
  if (
    catLower === 'fabric' ||
    catLower === 'тканина' ||
    catLower === 'ткань' ||
    catLower === 'тканини'
  ) {
    return true;
  }
  if (fabricSlots.length > 0) {
    const normItemMat = normalizeText(item.material || '');
    return fabricSlots.some((slot) => {
      if (item.itemId && slot.matchedItemId && item.itemId === slot.matchedItemId) return true;
      if (normItemMat.length >= 2) {
        const normSlotMat = normalizeText(slot.materialName || '');
        const normSlotFab = normalizeText(slot.fabricName || '');
        if (normSlotMat && normSlotMat === normItemMat) return true;
        if (
          normSlotFab &&
          (normSlotFab === normItemMat || normSlotFab.startsWith(`${normItemMat} `))
        ) {
          return true;
        }
      }
      return false;
    });
  }
  return false;
}

/**
 * Оцінює забезпеченість одного замовлення матеріалами з урахуванням правил контролю дефіциту BAS.
 * Ігноровані папки/позиції не блокують запуск і не переводять замовлення в дефіцит.
 */
export function evaluateOrderStockStatus(
  order: ProductionOrder,
  stock: StockItem[],
  settings: TechnologySettings,
  catalogItems: CatalogItem[],
  catalogGroups: CatalogGroup[]
): OrderStockStatusResult {
  const fabricPiecesMap: Record<
    string,
    { pieces: FabricCutPiece[]; itemId?: string; groupId?: string; rawName: string }
  > = {};
  const otherMaterialsMap: Record<
    string,
    { total: number; itemId?: string; groupId?: string; rawName: string }
  > = {};

  (order.products || []).forEach((prod) => {
    const variantText = prod.variant || '';
    const productName = prod.name || '';
    const productQty = Math.max(1, prod.quantity || 1);
    const parsedFabric = parseFabricFromVariant(variantText, productName);
    const fabricSlots = extractProduct2DFabrics(prod, settings, catalogItems, catalogGroups);
    let multiFabricSlotsAdded = false;
    let singleFabricHandled = false;

    const rawComponents = prod.components || (prod as any).items || [];
    const specItems = parseSpecificationComponents(rawComponents, productQty);

    specItems.forEach((item) => {
      const matCategory = classifyMaterialByRouteFolders(
        {
          itemId: item.itemId,
          groupId: item.groupId,
          materialName: item.material,
          unit: item.unit,
        },
        settings,
        catalogItems,
        catalogGroups
      );

      if (isSpecItemFabric(item, matCategory, fabricSlots)) {
        if (fabricSlots.length >= 2) {
          if (multiFabricSlotsAdded) return;
          multiFabricSlotsAdded = true;

          fabricSlots.forEach((slot) => {
            const controlled = isMaterialDeficitControlled(
              {
                itemId: slot.matchedItemId || item.itemId,
                groupId: slot.folderId || item.groupId,
                materialName: slot.materialName || slot.fabricName,
              },
              settings,
              catalogItems,
              catalogGroups
            );
            if (!controlled) return;

            const fabricFullName = `Тканина ${slot.fabricName}`;
            if (!fabricPiecesMap[fabricFullName]) {
              fabricPiecesMap[fabricFullName] = {
                pieces: [],
                itemId: slot.matchedItemId || item.itemId,
                groupId: slot.folderId || item.groupId,
                rawName: slot.fabricName,
              };
            }
            for (let q = 0; q < productQty; q++) {
              fabricPiecesMap[fabricFullName].pieces.push({
                id: `${prod.id}-slot${slot.slotIndex}-${q}`,
                orderId: order.id,
                orderNumber: order.number,
                productName: `${prod.name} [${slot.slotIndex}/${slot.totalSlots}]`,
                widthMm: slot.cutWidthMm,
                heightMm: slot.cutHeightMm,
              });
            }
          });
          return;
        }

        singleFabricHandled = true;
        const slot0 = fabricSlots[0];
        const fabricDisplay = slot0?.fabricName
          ? slot0.fabricName
          : parsedFabric
          ? parsedFabric.fabricName
          : item.variant || item.material || 'Тканина';

        const controlled = isMaterialDeficitControlled(
          {
            itemId: slot0?.matchedItemId || item.itemId,
            groupId: slot0?.folderId || item.groupId,
            materialName: slot0?.materialName || fabricDisplay,
          },
          settings,
          catalogItems,
          catalogGroups
        );
        if (!controlled) return;

        const fabricFullName = `Тканина ${fabricDisplay}`;
        if (!fabricPiecesMap[fabricFullName]) {
          fabricPiecesMap[fabricFullName] = {
            pieces: [],
            itemId: slot0?.matchedItemId || item.itemId,
            groupId: slot0?.folderId || item.groupId,
            rawName: fabricDisplay,
          };
        }

        const cutWidth = slot0?.cutWidthMm
          ? slot0.cutWidthMm
          : parsedFabric?.cutWidthM
          ? Math.round(parsedFabric.cutWidthM * 1000)
          : 1000;
        const cutHeight = slot0?.cutHeightMm
          ? slot0.cutHeightMm
          : parsedFabric?.cutHeightM
          ? Math.round(parsedFabric.cutHeightM * 1000)
          : 1500;

        for (let q = 0; q < productQty; q++) {
          fabricPiecesMap[fabricFullName].pieces.push({
            id: `${prod.id}-${q}`,
            orderId: order.id,
            orderNumber: order.number,
            productName: prod.name,
            widthMm: cutWidth,
            heightMm: cutHeight,
          });
        }
      } else {
        const controlled = isMaterialDeficitControlled(
          {
            itemId: item.itemId,
            groupId: item.groupId,
            materialName: item.material,
          },
          settings,
          catalogItems,
          catalogGroups
        );
        if (!controlled) return;

        const key = item.variant ? `${item.material} (${item.variant})` : item.material;
        if (!otherMaterialsMap[key]) {
          otherMaterialsMap[key] = {
            total: 0,
            itemId: item.itemId,
            groupId: item.groupId,
            rawName: key,
          };
        }
        otherMaterialsMap[key].total += item.totalQuantity;
      }
    });

    // Якщо у виробі немає явного рядка тканини в специфікації, але extractProduct2DFabrics знайшов тканину
    if (!singleFabricHandled && !multiFabricSlotsAdded && fabricSlots.length > 0) {
      fabricSlots.forEach((slot) => {
        const controlled = isMaterialDeficitControlled(
          {
            itemId: slot.matchedItemId,
            groupId: slot.folderId,
            materialName: slot.materialName || slot.fabricName,
          },
          settings,
          catalogItems,
          catalogGroups
        );
        if (!controlled) return;

        const fabricFullName = `Тканина ${slot.fabricName}`;
        if (!fabricPiecesMap[fabricFullName]) {
          fabricPiecesMap[fabricFullName] = {
            pieces: [],
            itemId: slot.matchedItemId,
            groupId: slot.folderId,
            rawName: slot.fabricName,
          };
        }
        for (let q = 0; q < productQty; q++) {
          fabricPiecesMap[fabricFullName].pieces.push({
            id: `${prod.id}-fallback-${slot.slotIndex}-${q}`,
            orderId: order.id,
            orderNumber: order.number,
            productName: prod.name,
            widthMm: slot.cutWidthMm,
            heightMm: slot.cutHeightMm,
          });
        }
      });
    }
  });

  const missingInShopNames: string[] = [];
  const missingEverywhereNames: string[] = [];
  let controlledCount = 0;

  // Перевірка тканин
  Object.entries(fabricPiecesMap).forEach(([fabricName, entry]) => {
    controlledCount += 1;
    let totalMeters = 0;
    try {
      const cut2D = calculate2DCutting(entry.pieces, {
        rollWidthMm: 2000,
        edgeTrimMm: 10,
        maxHeightDifferenceMm: 300,
        minRemnantWidthMm: 100,
        maxRemnantWidthMm: 400,
      });
      totalMeters = cut2D.totalConsumedMeters;
    } catch {
      totalMeters = entry.pieces.reduce((acc, p) => acc + p.heightMm / 1000, 0);
    }

    const cleanFabric = fabricName.replace(/^тканин[аи]\s+|^ткань\s+/i, '').trim().toLowerCase();
    const stockItem = Array.isArray(stock)
      ? stock.find((s) => {
          if (!s || !s.name) return false;
          const sClean = s.name.replace(/^тканин[аи]\s+|^ткань\s+/i, '').trim().toLowerCase();
          return (
            sClean === cleanFabric ||
            sClean.includes(cleanFabric) ||
            cleanFabric.includes(sClean)
          );
        })
      : undefined;

    const prodStock = stockItem ? stockItem.productionStock : 0;
    const mainStock = stockItem ? stockItem.mainStock : 0;

    if (prodStock < totalMeters) {
      if (prodStock + mainStock < totalMeters) {
        missingEverywhereNames.push(entry.rawName || fabricName);
      } else {
        missingInShopNames.push(entry.rawName || fabricName);
      }
    }
  });

  // Перевірка інших контрольованих матеріалів
  Object.entries(otherMaterialsMap).forEach(([materialName, entry]) => {
    controlledCount += 1;
    const fullLower = materialName.trim().toLowerCase();
    const cleanMat = materialName.split('(')[0].trim().toLowerCase();

    const stockItem = Array.isArray(stock)
      ? stock.find((s) => {
          if (!s || !s.name) return false;
          const sName = s.name.trim().toLowerCase();
          const sClean = sName.split('(')[0].trim();
          return (
            sClean === cleanMat ||
            sName === fullLower ||
            sClean.includes(cleanMat) ||
            cleanMat.includes(sClean)
          );
        })
      : undefined;

    const prodStock = stockItem ? stockItem.productionStock : 0;
    const mainStock = stockItem ? stockItem.mainStock : 0;

    if (prodStock < entry.total) {
      if (prodStock + mainStock < entry.total) {
        missingEverywhereNames.push(entry.rawName || materialName);
      } else {
        missingInShopNames.push(entry.rawName || materialName);
      }
    }
  });

  const status: OrderStockStatusResult['status'] =
    missingEverywhereNames.length > 0
      ? 'absolute_deficit'
      : missingInShopNames.length > 0
      ? 'needs_transfer'
      : 'in_shop';

  return {
    status,
    missingInShopNames,
    missingEverywhereNames,
    controlledCount,
  };
}

/**
 * Безпечно парсить дати з BAS та ISO: 'DD.MM.YYYY', 'DD.MM.YYYY HH:mm:ss', 'YYYY-MM-DD', ISO-8601.
 */
export function parseOrderDate(raw?: string): Date | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Формат DD.MM.YYYY (з опційним часом)
  const uaMatch = trimmed.match(
    /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (uaMatch) {
    const day = Number(uaMatch[1]);
    const month = Number(uaMatch[2]) - 1;
    const year = Number(uaMatch[3]);
    const hour = uaMatch[4] ? Number(uaMatch[4]) : 12;
    const min = uaMatch[5] ? Number(uaMatch[5]) : 0;
    const sec = uaMatch[6] ? Number(uaMatch[6]) : 0;
    const d = new Date(year, month, day, hour, min, sec, 0);
    return isNaN(d.getTime()) ? null : d;
  }

  // Формат YYYY-MM-DD без часу -> локальний полудень, щоб уникнути зсуву часового поясу
  const isoDateOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    const d = new Date(
      Number(isoDateOnly[1]),
      Number(isoDateOnly[2]) - 1,
      Number(isoDateOnly[3]),
      12,
      0,
      0,
      0
    );
    return isNaN(d.getTime()) ? null : d;
  }

  const parsed = new Date(trimmed);
  return isNaN(parsed.getTime()) ? null : parsed;
}

function parseLocalBoundaryDate(ymd?: string, endOfDay = false): Date | null {
  if (!ymd || typeof ymd !== 'string') return null;
  const m = ymd.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    endOfDay ? 23 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 999 : 0
  );
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Перевіряє, чи потрапляє замовлення в обраний період для конкретної вкладки Диспетчера.
 * Для вкладки 'ready' пріоритетно береться дата завершення/оновлення (completedAt/updatedAt), інакше date.
 */
export function matchesOrderPeriod(
  order: ProductionOrder,
  filter: DispatcherPeriodFilter | undefined,
  tab: DispatcherTabKey,
  now: Date = new Date()
): boolean {
  if (!filter || filter.preset === 'all') return true;

  const rawDate =
    tab === 'ready'
      ? (order as any).completedAt || (order as any).updatedAt || order.date
      : order.date;
  const orderDate = parseOrderDate(rawDate);
  if (!orderDate) return true;

  const todayStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0
  );
  const DAY_MS = 24 * 60 * 60 * 1000;

  if (filter.preset === 'today') {
    return orderDate.getTime() >= todayStart.getTime();
  }
  if (filter.preset === '3d') {
    return orderDate.getTime() >= todayStart.getTime() - 2 * DAY_MS;
  }
  if (filter.preset === '7d') {
    return orderDate.getTime() >= todayStart.getTime() - 6 * DAY_MS;
  }
  if (filter.preset === '14d') {
    return orderDate.getTime() >= todayStart.getTime() - 13 * DAY_MS;
  }
  if (filter.preset === '30d') {
    return orderDate.getTime() >= todayStart.getTime() - 29 * DAY_MS;
  }
  if (filter.preset === 'custom') {
    const fromBoundary = parseLocalBoundaryDate(filter.from, false);
    const toBoundary = parseLocalBoundaryDate(filter.to, true);
    if (fromBoundary && orderDate.getTime() < fromBoundary.getTime()) {
      return false;
    }
    if (toBoundary && orderDate.getTime() > toBoundary.getTime()) {
      return false;
    }
    return true;
  }

  return true;
}

export function formatPeriodShortLabel(filter?: DispatcherPeriodFilter): string {
  if (!filter || filter.preset === 'all') return 'Весь час';
  switch (filter.preset) {
    case 'today':
      return 'Сьогодні';
    case '3d':
      return '3 дн.';
    case '7d':
      return '7 дн.';
    case '14d':
      return '14 дн.';
    case '30d':
      return '30 дн.';
    case 'custom': {
      const fmt = (ymd?: string) => {
        if (!ymd) return '…';
        const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        return m ? `${m[3]}.${m[2]}` : ymd;
      };
      if (filter.from || filter.to) {
        return `${fmt(filter.from)}–${fmt(filter.to)}`;
      }
      return 'Період';
    }
    default:
      return 'Весь час';
  }
}

export interface DeficitMaterialOrderRef {
  orderId: string;
  orderNumber: string;
  customerName: string;
  requiredQty: number;
}

export interface DeficitMaterialBreakdownItem {
  materialName: string;
  materialCategory: 'fabric' | 'profile' | 'hardware' | 'other';
  unit: string;
  totalRequired: number;
  productionStock: number;
  mainStock: number;
  storageStocks: Record<string, number>;
  shortageInShop: number;
  shortageEverywhere: number;
  kind: 'needs_transfer' | 'absolute_deficit';
  orders: DeficitMaterialOrderRef[];
}

function estimateFabricMeters(pieces: FabricCutPiece[]): number {
  if (pieces.length === 0) return 0;
  try {
    const cut2D = calculate2DCutting(pieces, {
      rollWidthMm: 2000,
      edgeTrimMm: 10,
      maxHeightDifferenceMm: 300,
      minRemnantWidthMm: 100,
      maxRemnantWidthMm: 400,
    });
    return Number(cut2D.totalConsumedMeters.toFixed(2));
  } catch {
    return Number(pieces.reduce((acc, p) => acc + p.heightMm / 1000, 0).toFixed(2));
  }
}

/**
 * Будує зведення по контрольованих дефіцитних матеріалах у розрізі замовлень:
 * повертає тільки матеріали, яких не вистачає в цеху (productionStock < totalRequired),
 * із переліком конкретних заблокованих замовлень та потребою кожного.
 */
export function buildDeficitMaterialsBreakdown(
  orders: ProductionOrder[],
  stock: StockItem[],
  settings: TechnologySettings,
  catalogItems: CatalogItem[],
  catalogGroups: CatalogGroup[]
): DeficitMaterialBreakdownItem[] {
  const fabricByMaterial: Record<
    string,
    {
      displayName: string;
      allPieces: FabricCutPiece[];
      byOrder: Record<
        string,
        { orderNumber: string; customerName: string; pieces: FabricCutPiece[] }
      >;
    }
  > = {};

  const otherByMaterial: Record<
    string,
    {
      displayName: string;
      category: 'profile' | 'hardware' | 'other';
      unit: string;
      totalRequired: number;
      byOrder: Record<
        string,
        { orderNumber: string; customerName: string; qty: number }
      >;
    }
  > = {};

  orders.forEach((order) => {
    const ordNum = getPrimaryOrderNumber(order);
    const custName = order.customerName || 'Покупець';

    (order.products || []).forEach((prod) => {
      const variantText = prod.variant || '';
      const productName = prod.name || '';
      const productQty = Math.max(1, prod.quantity || 1);
      const parsedFabric = parseFabricFromVariant(variantText, productName);
      const fabricSlots = extractProduct2DFabrics(prod, settings, catalogItems, catalogGroups);
      let multiFabricSlotsAdded = false;
      let singleFabricHandled = false;

      const pushFabricPieces = (
        fabricDisplay: string,
        itemId: string | undefined,
        groupId: string | undefined,
        rawName: string,
        piecesToPush: FabricCutPiece[]
      ) => {
        if (
          !isMaterialDeficitControlled(
            { itemId, groupId, materialName: rawName || fabricDisplay },
            settings,
            catalogItems,
            catalogGroups
          )
        ) {
          return;
        }
        const key = `Тканина ${fabricDisplay}`;
        if (!fabricByMaterial[key]) {
          fabricByMaterial[key] = {
            displayName: key,
            allPieces: [],
            byOrder: {},
          };
        }
        if (!fabricByMaterial[key].byOrder[order.id]) {
          fabricByMaterial[key].byOrder[order.id] = {
            orderNumber: ordNum,
            customerName: custName,
            pieces: [],
          };
        }
        fabricByMaterial[key].allPieces.push(...piecesToPush);
        fabricByMaterial[key].byOrder[order.id].pieces.push(...piecesToPush);
      };

      const rawComponents = prod.components || (prod as any).items || [];
      const specItems = parseSpecificationComponents(rawComponents, productQty);

      specItems.forEach((item) => {
        const matCategory = classifyMaterialByRouteFolders(
          {
            itemId: item.itemId,
            groupId: item.groupId,
            materialName: item.material,
            unit: item.unit,
          },
          settings,
          catalogItems,
          catalogGroups
        );

        if (isSpecItemFabric(item, matCategory, fabricSlots)) {
          if (fabricSlots.length >= 2) {
            if (multiFabricSlotsAdded) return;
            multiFabricSlotsAdded = true;
            fabricSlots.forEach((slot) => {
              const pcs: FabricCutPiece[] = [];
              for (let q = 0; q < productQty; q++) {
                pcs.push({
                  id: `${order.id}-${prod.id}-slot${slot.slotIndex}-${q}`,
                  orderId: order.id,
                  orderNumber: order.number,
                  productName: `${prod.name} [${slot.slotIndex}/${slot.totalSlots}]`,
                  widthMm: slot.cutWidthMm,
                  heightMm: slot.cutHeightMm,
                });
              }
              pushFabricPieces(
                slot.fabricName,
                slot.matchedItemId || item.itemId,
                slot.folderId || item.groupId,
                slot.materialName || slot.fabricName,
                pcs
              );
            });
            return;
          }

          singleFabricHandled = true;
          const slot0 = fabricSlots[0];
          const fabricDisplay = slot0?.fabricName
            ? slot0.fabricName
            : parsedFabric
            ? parsedFabric.fabricName
            : item.variant || item.material || 'Тканина';
          const cutWidth = slot0?.cutWidthMm
            ? slot0.cutWidthMm
            : parsedFabric?.cutWidthM
            ? Math.round(parsedFabric.cutWidthM * 1000)
            : 1000;
          const cutHeight = slot0?.cutHeightMm
            ? slot0.cutHeightMm
            : parsedFabric?.cutHeightM
            ? Math.round(parsedFabric.cutHeightM * 1000)
            : 1500;
          const pcs: FabricCutPiece[] = [];
          for (let q = 0; q < productQty; q++) {
            pcs.push({
              id: `${order.id}-${prod.id}-${q}`,
              orderId: order.id,
              orderNumber: order.number,
              productName: prod.name,
              widthMm: cutWidth,
              heightMm: cutHeight,
            });
          }
          pushFabricPieces(
            fabricDisplay,
            slot0?.matchedItemId || item.itemId,
            slot0?.folderId || item.groupId,
            slot0?.materialName || fabricDisplay,
            pcs
          );
        } else {
          if (
            !isMaterialDeficitControlled(
              {
                itemId: item.itemId,
                groupId: item.groupId,
                materialName: item.material,
              },
              settings,
              catalogItems,
              catalogGroups
            )
          ) {
            return;
          }
          const key = item.variant ? `${item.material} (${item.variant})` : item.material;
          const cat: 'profile' | 'hardware' | 'other' =
            matCategory === 'profile' || item.category === 'profile' ? 'profile' : 'hardware';
          if (!otherByMaterial[key]) {
            otherByMaterial[key] = {
              displayName: key,
              category: cat,
              unit: item.unit || 'шт',
              totalRequired: 0,
              byOrder: {},
            };
          }
          otherByMaterial[key].totalRequired += item.totalQuantity;
          if (!otherByMaterial[key].byOrder[order.id]) {
            otherByMaterial[key].byOrder[order.id] = {
              orderNumber: ordNum,
              customerName: custName,
              qty: 0,
            };
          }
          otherByMaterial[key].byOrder[order.id].qty += item.totalQuantity;
        }
      });

      if (!singleFabricHandled && !multiFabricSlotsAdded && fabricSlots.length > 0) {
        fabricSlots.forEach((slot) => {
          const pcs: FabricCutPiece[] = [];
          for (let q = 0; q < productQty; q++) {
            pcs.push({
              id: `${order.id}-${prod.id}-fb-${slot.slotIndex}-${q}`,
              orderId: order.id,
              orderNumber: order.number,
              productName: prod.name,
              widthMm: slot.cutWidthMm,
              heightMm: slot.cutHeightMm,
            });
          }
          pushFabricPieces(
            slot.fabricName,
            slot.matchedItemId,
            slot.folderId,
            slot.materialName || slot.fabricName,
            pcs
          );
        });
      }
    });
  });

  const results: DeficitMaterialBreakdownItem[] = [];

  Object.entries(fabricByMaterial).forEach(([fabricName, entry]) => {
    const totalRequired = estimateFabricMeters(entry.allPieces);
    const cleanFabric = fabricName.replace(/^тканин[аи]\s+|^ткань\s+/i, '').trim().toLowerCase();
    const stockItem = Array.isArray(stock)
      ? stock.find((s) => {
          if (!s || !s.name) return false;
          const sClean = s.name.replace(/^тканин[аи]\s+|^ткань\s+/i, '').trim().toLowerCase();
          return (
            sClean === cleanFabric ||
            sClean.includes(cleanFabric) ||
            cleanFabric.includes(sClean)
          );
        })
      : undefined;

    const productionStock = Number((stockItem?.productionStock ?? 0).toFixed(2));
    const mainStock = Number((stockItem?.mainStock ?? 0).toFixed(2));
    if (productionStock >= totalRequired) return;

    const shortageInShop = Number(Math.max(0, totalRequired - productionStock).toFixed(2));
    const shortageEverywhere = Number(
      Math.max(0, totalRequired - (productionStock + mainStock)).toFixed(2)
    );

    const orderRefs: DeficitMaterialOrderRef[] = Object.entries(entry.byOrder)
      .map(([orderId, info]) => ({
        orderId,
        orderNumber: info.orderNumber,
        customerName: info.customerName,
        requiredQty: estimateFabricMeters(info.pieces),
      }))
      .sort((a, b) => b.requiredQty - a.requiredQty);

    results.push({
      materialName: fabricName,
      materialCategory: 'fabric',
      unit: 'пог.м',
      totalRequired,
      productionStock,
      mainStock,
      storageStocks: stockItem?.storageStocks || {},
      shortageInShop,
      shortageEverywhere,
      kind: shortageEverywhere > 0 ? 'absolute_deficit' : 'needs_transfer',
      orders: orderRefs,
    });
  });

  Object.entries(otherByMaterial).forEach(([materialName, entry]) => {
    const totalRequired = Number(entry.totalRequired.toFixed(2));
    const fullLower = materialName.trim().toLowerCase();
    const cleanMat = materialName.split('(')[0].trim().toLowerCase();

    const stockItem = Array.isArray(stock)
      ? stock.find((s) => {
          if (!s || !s.name) return false;
          const sName = s.name.trim().toLowerCase();
          const sClean = sName.split('(')[0].trim();
          return (
            sClean === cleanMat ||
            sName === fullLower ||
            sClean.includes(cleanMat) ||
            cleanMat.includes(sClean)
          );
        })
      : undefined;

    const productionStock = Number((stockItem?.productionStock ?? 0).toFixed(2));
    const mainStock = Number((stockItem?.mainStock ?? 0).toFixed(2));
    if (productionStock >= totalRequired) return;

    const shortageInShop = Number(Math.max(0, totalRequired - productionStock).toFixed(2));
    const shortageEverywhere = Number(
      Math.max(0, totalRequired - (productionStock + mainStock)).toFixed(2)
    );

    const orderRefs: DeficitMaterialOrderRef[] = Object.entries(entry.byOrder)
      .map(([orderId, info]) => ({
        orderId,
        orderNumber: info.orderNumber,
        customerName: info.customerName,
        requiredQty: Number(info.qty.toFixed(2)),
      }))
      .sort((a, b) => b.requiredQty - a.requiredQty);

    results.push({
      materialName,
      materialCategory: entry.category,
      unit: entry.unit,
      totalRequired,
      productionStock,
      mainStock,
      storageStocks: stockItem?.storageStocks || {},
      shortageInShop,
      shortageEverywhere,
      kind: shortageEverywhere > 0 ? 'absolute_deficit' : 'needs_transfer',
      orders: orderRefs,
    });
  });

  return results.sort((a, b) => {
    if (b.orders.length !== a.orders.length) return b.orders.length - a.orders.length;
    return b.totalRequired - a.totalRequired;
  });
}

/**
 * Форматує дату у компактний вигляд DD.MM.YYYY.
 */
export function formatDisplayDate(raw?: string): string {
  const parsed = parseOrderDate(raw);
  if (!parsed) return '—';
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const yyyy = parsed.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

/**
 * Повертає тривалість між двома датами у зрозумілому вигляді ('< 1 год.', '5 год.', '2 дн.').
 */
export function formatDurationBetween(
  startRaw?: string,
  endRaw?: string
): string | null {
  const start = parseOrderDate(startRaw);
  const end = parseOrderDate(endRaw);
  if (!start || !end) return null;
  const diffMs = end.getTime() - start.getTime();
  if (diffMs < 0) return null;
  const hours = diffMs / (1000 * 60 * 60);
  if (hours < 1) return '< 1 год.';
  if (hours < 24) return `${Math.round(hours)} год.`;
  const days = Math.max(1, Math.round(hours / 24));
  return `${days} дн.`;
}
