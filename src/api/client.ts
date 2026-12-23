import type {
  ProductionOrder,
  StockItem,
  CatalogResponse,
  CutterLiveState,
  CuttingAct,
  ProductionStageEventPayload,
  OrderChatMessage,
  OrderHistoryResponse,
  WarehouseDocumentsResponse,
  GroupedMaterialStock,
} from '../types/domain';
import { BAS_BASE_URL, BAS_AUTH_HEADER, BAS_CONFIG } from '../config';
import {
  getCachedCatalogItems,
  getTechnologySettings,
  getProductionWarehouseName,
} from '../utils/fabricParser';
import {
  classifyMaterialByRouteFolders,
  formatOrderStatusLabel,
} from '../utils/routeEngine';

export interface ConnectionStatus {
  isOnline: boolean;
  httpStatus: number | null;
  endpointUrl: string;
  errorMessage?: string;
}

export interface StockTransferTask {
  sourceWarehouse: string;
  materialName: string;
  transferQty: number;
  unit: string;
}

export interface SyncPulseResponse {
  orders: string;
  stock: string;
  acts: string;
  remnants: string;
  chat: string;
  tables: Record<string, string>;
  serverTime: string;
}

// Спільний кеш на 1.5 сек, щоб паралельні виклики getStock() + getDetailedStock() робили лише 1 HTTP-запит
let rawStockInFlight: Promise<any[]> | null = null;
let rawStockCache: { time: number; data: any[] } | null = null;

async function fetchRawStockShared(): Promise<any[]> {
  const now = Date.now();
  if (rawStockCache && now - rawStockCache.time < 1500) {
    return rawStockCache.data;
  }
  if (rawStockInFlight) {
    return rawStockInFlight;
  }

  rawStockInFlight = (async () => {
    try {
      const response = await fetch(`${BAS_BASE_URL}/stock`, {
        headers: {
          Authorization: BAS_AUTH_HEADER,
          'Content-Type': 'application/json',
        },
      });
      if (!response.ok) {
        throw new Error(`Помилка отримання залишків складу з 1С: HTTP ${response.status}`);
      }
      const data = await response.json();
      const rawStock: any[] = Array.isArray(data) ? data : data.stock || [];
      rawStockCache = { time: Date.now(), data: rawStock };
      return rawStock;
    } finally {
      rawStockInFlight = null;
    }
  })();

  return rawStockInFlight;
}

export const api = {
  async getSyncPulse(): Promise<SyncPulseResponse | null> {
    try {
      const response = await fetch(`${BAS_BASE_URL}/sync/pulse`, {
        headers: {
          Authorization: BAS_AUTH_HEADER,
          'Content-Type': 'application/json',
        },
      });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  },
  async checkConnection(): Promise<ConnectionStatus> {
    const testUrl = `${BAS_BASE_URL}/orders`;
    try {
      const response = await fetch(testUrl, {
        headers: {
          Authorization: BAS_AUTH_HEADER,
          'Content-Type': 'application/json',
        },
      });
      return {
        isOnline: response.ok,
        httpStatus: response.status,
        endpointUrl: `http://${BAS_CONFIG.SERVER_IP}/${BAS_CONFIG.PUBLICATION_NAME}/hs/${BAS_CONFIG.SERVICE_ROOT}/v1/orders`,
        errorMessage: response.ok ? undefined : `HTTP ${response.status} ${response.statusText}`,
      };
    } catch (err: any) {
      return {
        isOnline: false,
        httpStatus: null,
        endpointUrl: `http://${BAS_CONFIG.SERVER_IP}/${BAS_CONFIG.PUBLICATION_NAME}/hs/${BAS_CONFIG.SERVICE_ROOT}/v1/orders`,
        errorMessage: err.message || 'Помилка мережі',
      };
    }
  },

  async sendStageEvent(payload: ProductionStageEventPayload): Promise<{ success: boolean; eventId: string; registeredAt: string }> {
    const rawStageKeys = new Set([
      'cutting_fabric',
      'cutting_profile',
      'alignment',
      'assembly',
      'qa',
      'packing',
      'packaging',
      'repair_disassembly',
    ]);
    const incomingName = (payload.statusName || '').trim();
    let safeStatusName = incomingName;
    if (!safeStatusName || rawStageKeys.has(safeStatusName.toLowerCase())) {
      const evStatus = String(payload.status || '');
      if (evStatus === 'paused') {
        safeStatusName = 'На паузі';
      } else if (evStatus === 'on_change_approval') {
        safeStatusName = 'На погодженні зміни';
      } else if (evStatus === 'shortage_fabric' || evStatus === 'request_transfer' || evStatus === 'deficit') {
        safeStatusName = 'Очікує матеріали';
      } else {
        safeStatusName = formatOrderStatusLabel(payload.stage || safeStatusName);
      }
    }

    const response = await fetch(`${BAS_BASE_URL}/production/stage-event`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...payload,
        statusName: safeStatusName,
        eventId: payload.eventId || crypto.randomUUID(),
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || `Помилка реєстрації події в BAS: HTTP ${response.status}`);
    }

    return response.json();
  },

  async launchOrdersBatch(payload: {
    orders: Array<{
      orderId: string;
      orderNumber: string;
      statusName: string;
      isDeficit?: boolean;
      initialFabricStatus?: string;
      isUrgent?: boolean;
    }>;
    operator: string;
    productionWarehouse?: string;
    finishedGoodsWarehouse?: string;
  }): Promise<{ success: boolean; draftNumbers: string[]; launchedCount: number }> {
    const response = await fetch(`${BAS_BASE_URL}/orders/launch-batch`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || `Помилка запуску пачки в BAS: HTTP ${response.status}`);
    }

    return response.json();
  },

  async getOrderHistory(orderIdOrNumber: string): Promise<OrderHistoryResponse> {
    const response = await fetch(`${BAS_BASE_URL}/production/order-history/${encodeURIComponent(orderIdOrNumber)}`, {
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Не вдалося завантажити історію замовлення з BAS: HTTP ${response.status}`);
    }

    return response.json();
  },

  async getWarehouses(): Promise<string[]> {
    try {
      const response = await fetch(`${BAS_BASE_URL}/warehouses`, {
        headers: {
          Authorization: BAS_AUTH_HEADER,
          'Content-Type': 'application/json',
        },
      });
      if (!response.ok) return [];
      const data = await response.json();
      return Array.isArray(data) ? data.map((w: any) => w.name || w) : [];
    } catch {
      return [];
    }
  },

  async createStockTransfer(payload: {
    sender_warehouse: string;
    recipient_warehouse: string;
    items: Array<{ material_name: string; transfer_qty: number; unit?: string }>;
  }): Promise<{ success: boolean; document_number?: string; message?: string }> {
    const response = await fetch(`${BAS_BASE_URL}/transfer`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || 'Помилка проведення переміщення в BAS');
    }
    return response.json();
  },

  async createBatchStockTransfer(transfers: StockTransferTask[]): Promise<void> {
    const targetProductionWarehouse = getProductionWarehouseName();

    const bySource = new Map<string, Array<{ material_name: string; transfer_qty: number; unit: string }>>();
    transfers.forEach((t) => {
      const list = bySource.get(t.sourceWarehouse) || [];
      list.push({
        material_name: t.materialName,
        transfer_qty: t.transferQty,
        unit: t.unit,
      });
      bySource.set(t.sourceWarehouse, list);
    });

    for (const [sender_warehouse, items] of bySource.entries()) {
      await this.createStockTransfer({
        sender_warehouse,
        recipient_warehouse: targetProductionWarehouse,
        items,
      });
    }
  },

  async createSupplierOrder(
    items: Array<{ materialName: string; orderQty: number; unit?: string }>
  ): Promise<{ success: boolean; order_number?: string; message?: string }> {
    const response = await fetch(`${BAS_BASE_URL}/purchase-order`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(items),
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || 'Помилка створення замовлення постачальнику в BAS');
    }
    return response.json();
  },

  async getChatMessages(orderNumberFilter?: string): Promise<OrderChatMessage[]> {
    const url = orderNumberFilter
      ? `${BAS_BASE_URL}/chat/messages?orderId=${encodeURIComponent(orderNumberFilter)}`
      : `${BAS_BASE_URL}/chat/messages`;

    try {
      const response = await fetch(url, {
        headers: {
          Authorization: BAS_AUTH_HEADER,
          'Content-Type': 'application/json',
        },
      });
      if (!response.ok) return [];
      return await response.json();
    } catch {
      return [];
    }
  },

  async sendChatMessage(payload: {
    message: string;
    sender?: string;
    role?: string;
    orderNumber?: string;
    clientName?: string;
  }): Promise<void> {
    const response = await fetch(`${BAS_BASE_URL}/chat/messages`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: crypto.randomUUID(),
        message: payload.message,
        sender: payload.sender || 'Диспетчер',
        role: payload.role || 'dispatcher',
        orderNumber: payload.orderNumber || '',
        clientName: payload.clientName || '',
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(err || `Помилка відправки повідомлення: HTTP ${response.status}`);
    }
  },

  async getOrders(): Promise<ProductionOrder[]> {
    const response = await fetch(`${BAS_BASE_URL}/orders`, {
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Помилка отримання замовлень з 1С: HTTP ${response.status}`);
    }

    const data = await response.json();
    const rawOrders: any[] = Array.isArray(data) ? data : data.orders || [];
    

    return rawOrders.map((order) => {
      const changeReq = order.material_change_request || order.materialChangeRequest || undefined;

      const customerOrderNumber =
        order.customer_order_number ||
        order.customer_number ||
        order.customer_doc_number ||
        order.НомерЗамовленняПокупця ||
        order.order_number ||
        order.number ||
        order.Номер ||
        '';

      const customerName =
        order.customer_name ||
        order.customer ||
        order.client ||
        order.counterparty ||
        order.Покупець ||
        'Покупець';

      const customerRefNumber =
        order.customer_ref_number ||
        order.client_order_number ||
        order.dealer_number ||
        order.НомерПоДанимКлієнта ||
        order.number_by_client ||
        undefined;

      const urgentData = order.urgent_request || order.urgentRequest || {};
      const urgentStatus: 'none' | 'requested' | 'approved' | 'rejected' | 'cancel_requested' =
        urgentData.status || (order.is_urgent || order.isUrgent ? 'approved' : 'none');

      // Якщо в БАС статус чітко none або rejected — терміновість повністю знята
      const isUrgent =
        urgentStatus === 'approved' || urgentStatus === 'cancel_requested'
          ? true
          : urgentStatus === 'none' || urgentStatus === 'rejected'
          ? false
          : Boolean(order.is_urgent || order.isUrgent || order.sortIndex === -1);

      return {
        ...order,
        id: String(order.id),
        number: String(order.number || order.Номер || ''),
        date: order.date || order.Дата || new Date().toISOString(),
        status: order.status || order.Состояние || 'Нове',
        customerOrderNumber: String(customerOrderNumber),
        customerName: String(customerName),
        customerRefNumber: customerRefNumber ? String(customerRefNumber) : undefined,
        orderComment: order.order_comment ? String(order.order_comment) : undefined,
        isRepair: Boolean(order.is_repair || order.isRepair),
        hasProductionDoc:
          typeof order.has_production_doc === 'boolean'
            ? order.has_production_doc
            : typeof order.hasProductionDoc === 'boolean'
            ? order.hasProductionDoc
            : undefined,
        productionDocNumber: order.production_doc_number || order.productionDocNumber || undefined,
        launchedAt: order.launched_at || order.launchedAt || undefined,
        isProductionPosted: Boolean(order.is_production_posted || order.isProductionPosted),
        fabricStatus: order.fabricStatus || 'pending',
        profileStatus: order.profileStatus || 'pending',
        assemblyStatus: order.assemblyStatus || 'blocked',
        completedStepIds: Array.isArray(order.completed_step_ids)
          ? order.completed_step_ids.map(String)
          : Array.isArray(order.completedStepIds)
          ? order.completedStepIds.map(String)
          : [],
        activeRecuts: Array.isArray(order.active_recuts)
          ? order.active_recuts
          : Array.isArray(order.activeRecuts)
          ? order.activeRecuts
          : [],
        progressPercent: Number(order.progress_percent || order.progressPercent || 0),

        isUrgent,
        sortIndex: isUrgent ? (order.sortIndex === -1 ? -1 : 0) : 0,
        urgentReason: urgentData.reason || order.urgentReason || undefined,
        materialChangeRequest: changeReq ? {
          id: changeReq.id,
          itemId: changeReq.itemId,
          oldItemId: changeReq.oldItemId || undefined,
          newItemId: changeReq.newItemId || undefined,
          oldGroupId: changeReq.oldGroupId || undefined,
          newGroupId: changeReq.newGroupId || undefined,
          isFabric: typeof changeReq.isFabric === 'boolean' ? changeReq.isFabric : undefined,
          oldMaterial: changeReq.oldMaterial,
          newMaterial: changeReq.newMaterial,
          mode: changeReq.mode || 'full',
          quantity: Number(changeReq.quantity || 1),
          manager: changeReq.manager,
          reason: changeReq.reason,
          date: changeReq.date,
        } : undefined,
        urgentRequest: {
          status: urgentStatus,
          requestedBy: urgentData.requestedBy || undefined,
          requestedAt: urgentData.requestedAt || undefined,
          reason: urgentData.reason || undefined,
          resolvedBy: urgentData.resolvedBy || undefined,
          resolvedAt: urgentData.resolvedAt || undefined,
          resolutionComment: urgentData.resolutionComment || undefined,
        },

        products: (order.products || []).map((prod: any) => {
          const prodQty = prod.quantity || 1;

          const rawAttrs =
            prod.spec_attributes ||
            prod.properties ||
            prod.attributes ||
            prod.additional_attributes ||
            prod.characteristic_attributes;
          const specAttributes: Array<{ name: string; value: string | number }> | undefined =
            Array.isArray(rawAttrs) && rawAttrs.length > 0
              ? rawAttrs
                  .map((a: any) => ({
                    name: String(a?.name || a?.property || a?.Свойство || '').trim(),
                    value: a?.value ?? a?.Значение ?? '',
                  }))
                  .filter((a) => Boolean(a.name))
              : undefined;

          const rawParamsObj =
            prod.characteristic_params || prod.spec_params || prod.params;
          const characteristicParams: Record<string, string | number> = {};
          if (rawParamsObj && typeof rawParamsObj === 'object' && !Array.isArray(rawParamsObj)) {
            Object.entries(rawParamsObj).forEach(([k, v]) => {
              if (typeof v === 'string' || typeof v === 'number') {
                characteristicParams[k] = v;
              }
            });
          }
          if (prod.width_mm !== undefined && prod.width_mm !== null && prod.width_mm !== '') {
            characteristicParams.width_mm = Number(prod.width_mm);
          }
          if (prod.height_mm !== undefined && prod.height_mm !== null && prod.height_mm !== '') {
            characteristicParams.height_mm = Number(prod.height_mm);
          }
          if (prod.system_color) characteristicParams.system_color = String(prod.system_color);
          if (prod.control_type) characteristicParams.control_type = String(prod.control_type);
          if (prod.fabric_name) characteristicParams.fabric_name = String(prod.fabric_name);

          return {
            id: String(prod.id),
            itemId: prod.item_id ? String(prod.item_id) : undefined,
            groupId: prod.group_id ? String(prod.group_id) : undefined,
            groupName: prod.group_name ? String(prod.group_name) : undefined,
            category: prod.category ? String(prod.category) : undefined,
            specification: prod.specification ? String(prod.specification) : undefined,
            specComment: prod.spec_comment ? String(prod.spec_comment) : undefined,
            name: String(prod.name || prod.material_name || 'Виріб'),
            variant: String(prod.variant || prod.characteristic || ''),
            quantity: prodQty,
            fabricStatus: prod.fabricStatus || 'pending',
            profileStatus: prod.profileStatus || 'pending',
            assemblyStatus: prod.assemblyStatus || 'blocked',
            specAttributes,
            characteristicParams:
              Object.keys(characteristicParams).length > 0 ? characteristicParams : undefined,
            components: (prod.components || prod.items || []).map((comp: any) => {
              const itemCategory = classifyMaterialByRouteFolders({
                itemId: comp.item_id ? String(comp.item_id) : undefined,
                groupId: comp.group_id ? String(comp.group_id) : undefined,
                materialName: String(comp.material || comp.name || ''),
                unit: String(comp.unit || 'шт'),
              });
              const unitQty = Number(comp.quantity || 0);

              return {
                itemId: comp.item_id ? String(comp.item_id) : undefined,
                groupId: comp.group_id ? String(comp.group_id) : undefined,
                group: comp.group ? String(comp.group) : undefined,
                material: String(comp.material || comp.name || ''),
                variant: comp.variant ? String(comp.variant) : undefined,
                unitQuantity: unitQty,
                quantity: unitQty,
                totalQuantity: Number((unitQty * prodQty).toFixed(3)),
                detailsCount:
                  Number(comp.details_count || comp.detailsCount || 0) > 0
                    ? Number(comp.details_count || comp.detailsCount)
                    : undefined,
                unit: String(comp.unit || 'шт'),
                category: comp.category || itemCategory,
              };
            }),
          };
        }),
      };
    });
  },

  async getStock(): Promise<StockItem[]> {
    const rawStock = await fetchRawStockShared();

    const techSettings = getTechnologySettings();
    const targetProductionWarehouse = (techSettings.productionWarehouse || '')
      .trim()
      .toLowerCase();

    const catalogItems = getCachedCatalogItems();

    const stockMap = new Map<string, StockItem>();

    rawStock.forEach((item: any) => {
      const materialName = (item.material || item.name || item.nomenclature || '').toString().trim();
      if (!materialName) return;

      const key = materialName.toLowerCase();
      const warehouseName = (item.warehouse || item.store || item.sklad || item.Склад || '').toString().trim();
      const qty = Number(item.quantity || item.qty || 0);
      const unit = (item.unit || item.Одиниця || 'пог.м').toString().trim();

      const isProduction = targetProductionWarehouse
        ? warehouseName.toLowerCase() === targetProductionWarehouse
        : warehouseName.toLowerCase().includes('цех') || warehouseName.toLowerCase().includes('виробн');

      const seriesName = (item.series || '').toString().trim();
      const seriesId = (item.series_id || '').toString().trim();
      const widthMm = Number(item.width_mm || 0);

      let currentItem = stockMap.get(key);
      if (!currentItem) {
        const category = classifyMaterialByRouteFolders(
          {
            itemId: item.item_id ? String(item.item_id) : undefined,
            materialName,
            unit,
            widthMm,
            hasSeries: Boolean(seriesName || seriesId),
          },
          techSettings,
          catalogItems
        );

        currentItem = {
          id: `STOCK-${materialName}`,
          name: materialName,
          productionStock: 0,
          mainStock: 0,
          storageStocks: {},
          minBufferQty: 20,
          unit: unit || 'пог.м',
          category,
          rolls: [],
        };
        stockMap.set(key, currentItem);
      }

      if (isProduction) {
        currentItem.productionStock = Number((currentItem.productionStock + qty).toFixed(3));
      } else {
        currentItem.mainStock = Number((currentItem.mainStock + qty).toFixed(3));
        if (warehouseName) {
          currentItem.storageStocks[warehouseName] = Number(
            ((currentItem.storageStocks[warehouseName] || 0) + qty).toFixed(3)
          );
        }
      }

      if (seriesName || seriesId || widthMm > 0) {
        if (!currentItem.rolls) {
          currentItem.rolls = [];
        }
        currentItem.rolls.push({
          seriesId,
          seriesName: seriesName || 'Без назви партії',
          widthMm,
          warehouse: warehouseName,
          quantity: qty,
          unit,
        });
      }
    });

    return Array.from(stockMap.values());
  },

  async getDetailedStock(): Promise<GroupedMaterialStock[]> {
    const rawStock = await fetchRawStockShared();

    const techSettings = getTechnologySettings();
    const targetProductionWarehouse = (techSettings.productionWarehouse || '')
      .trim()
      .toLowerCase();

    const catalogItems = getCachedCatalogItems();

    const groupedMap = new Map<string, GroupedMaterialStock>();

    rawStock.forEach((item: any) => {
      const materialName = (item.material || item.name || item.nomenclature || '').toString().trim();
      if (!materialName) return;

      const variantName = (item.variant || '').toString().trim();
      const key = `${materialName}__${variantName}`.toLowerCase();

      const warehouseName = (item.warehouse || item.store || item.sklad || item.Склад || '').toString().trim();
      const qty = Number(item.quantity || item.qty || 0);
      const unit = (item.unit || item.Одиниця || 'пог.м').toString().trim();

      const isProduction = targetProductionWarehouse
        ? warehouseName.toLowerCase() === targetProductionWarehouse
        : warehouseName.toLowerCase().includes('цех') || warehouseName.toLowerCase().includes('виробн');

      const seriesId = String(item.series_id || '');
      const seriesName = String(item.series || '');
      const widthMm = Number(item.width_mm || 0);

      let group = groupedMap.get(key);
      if (!group) {
        const category = classifyMaterialByRouteFolders(
          {
            itemId: item.item_id ? String(item.item_id) : undefined,
            materialName,
            unit,
            widthMm,
            hasSeries: Boolean(seriesName || seriesId),
          },
          techSettings,
          catalogItems
        );

        group = {
          itemId: String(item.item_id || ''),
          materialName,
          variantId: item.variant_id ? String(item.variant_id) : undefined,
          variantName: variantName || undefined,
          category,
          totalProductionStock: 0,
          totalMainStock: 0,
          unit,
          rolls: [],
        };
        groupedMap.set(key, group);
      }

      if (isProduction) {
        group.totalProductionStock = Number((group.totalProductionStock + qty).toFixed(3));
      } else {
        group.totalMainStock = Number((group.totalMainStock + qty).toFixed(3));
      }

      if (seriesName || seriesId || widthMm > 0) {
        group.rolls.push({
          seriesId,
          seriesName: seriesName || 'Без серії',
          widthMm,
          warehouse: warehouseName,
          quantity: qty,
          unit,
        });
      }
    });

    return Array.from(groupedMap.values());
  },

  async getWarehouseDocuments(): Promise<WarehouseDocumentsResponse> {
    const response = await fetch(`${BAS_BASE_URL}/warehouse/documents`, {
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Помилка отримання складських документів з BAS: HTTP ${response.status}`);
    }

    const data = await response.json();
    return {
      receipts: Array.isArray(data?.receipts) ? data.receipts : [],
      purchase_orders: Array.isArray(data?.purchase_orders) ? data.purchase_orders : [],
    };
  },

  async requestUrgency(orderId: string, reason: string, managerName: string = 'Менеджер'): Promise<void> {
    const response = await fetch(`${BAS_BASE_URL}/orders/${encodeURIComponent(orderId)}/urgency-request`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ reason, managerName }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(err || `Помилка надсилання запиту на терміновість: HTTP ${response.status}`);
    }
  },

  async decideUrgency(
    orderId: string,
    decision: 'approved' | 'rejected' | 'none',
    comment: string = '',
    dispatcherName: string = 'Головний Диспетчер'
  ): Promise<void> {
    const response = await fetch(`${BAS_BASE_URL}/orders/${encodeURIComponent(orderId)}/urgency-decision`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ decision, comment, dispatcherName }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(err || `Помилка фіксації рішення диспетчера: HTTP ${response.status}`);
    }
  },

  async getPublicOrderStatus(orderNumber: string): Promise<any> {
    const response = await fetch(`${BAS_BASE_URL}/public/order-status/${encodeURIComponent(orderNumber)}`, {
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Замовлення не знайдено або помилка зв'язку: HTTP ${response.status}`);
    }

    return response.json();
  },

  async getCatalog(): Promise<CatalogResponse> {
    const response = await fetch(`${BAS_BASE_URL}/catalog`, {
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
    });
    if (!response.ok) {
      throw new Error(`Помилка отримання каталогу з 1С: HTTP ${response.status}`);
    }
    return await response.json();
  },

  async cancelOrderInBas(orderId: string): Promise<void> {
    const response = await fetch(`${BAS_BASE_URL}/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
    });
    if (!response.ok) {
      throw new Error(`Не вдалося скасувати замовлення в 1С: HTTP ${response.status}`);
    }
  },

  async getCutterLiveState(tableId: string): Promise<CutterLiveState | null> {
    try {
      const response = await fetch(`${BAS_BASE_URL}/cutter/state?tableId=${encodeURIComponent(tableId)}`, {
        headers: {
          Authorization: BAS_AUTH_HEADER,
          'Content-Type': 'application/json',
        },
      });
      if (response.status === 404 || !response.ok) {
        return null;
      }
      return await response.json();
    } catch {
      return null;
    }
  },

  async saveCutterLiveState(state: CutterLiveState): Promise<void> {
    const tableId = state.tableId || 'table-1';
    const response = await fetch(`${BAS_BASE_URL}/cutter/state?tableId=${encodeURIComponent(tableId)}`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(state),
    });
    if (!response.ok) {
      throw new Error(`Не вдалося зберегти оперативний стан розкрою в BAS: HTTP ${response.status}`);
    }
  },

  async fetchCutTaskIds(): Promise<string[]> {
    try {
      const response = await fetch(`${BAS_BASE_URL}/production/acts`, {
        method: 'GET',
        headers: {
          Authorization: BAS_AUTH_HEADER,
        },
      });
      if (!response.ok) return [];
      const data = await response.json();
      const rawIds: string[] = Array.isArray(data.cutTaskIds) ? data.cutTaskIds : [];
      return rawIds.filter((id) => !String(id).includes('__mat_'));
    } catch {
      return [];
    }
  },

  async submitCuttingAct(act: CuttingAct): Promise<{ actId: string }> {
    const response = await fetch(`${BAS_BASE_URL}/production/acts`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(act),
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || `Помилка реєстрації акта розкрою в 1С: HTTP ${response.status}`);
    }
    return await response.json();
  },

  async getPendingCuttingActs(): Promise<CuttingAct[]> {
    try {
      const response = await fetch(`${BAS_BASE_URL}/production/acts?status=pending_review`, {
        headers: {
          Authorization: BAS_AUTH_HEADER,
          'Content-Type': 'application/json',
        },
      });
      if (!response.ok) return [];
      const data = await response.json();
      return Array.isArray(data) ? data : data.acts || [];
    } catch {
      return [];
    }
  },

  async verifyCuttingActInBas(actId: string, customWarehouse?: string): Promise<void> {
    const targetWarehouse = customWarehouse || getProductionWarehouseName();

    const response = await fetch(`${BAS_BASE_URL}/production/acts/${actId}/verify`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        isDraft: true,
        warehouseName: targetWarehouse,
      }),
    });
    if (!response.ok) {
      throw new Error(`Помилка проведення акта розкрою в 1С: HTTP ${response.status}`);
    }
  },

  async completeOrderProduction(orderIdOrNumber: string): Promise<{ success: boolean; postedCount: number; postedDocuments: string[] }> {
    const response = await fetch(`${BAS_BASE_URL}/orders/${encodeURIComponent(orderIdOrNumber)}/complete-production`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || `Помилка автопроведення виробництва в BAS: HTTP ${response.status}`);
    }

    return response.json();
  },

  // --- МАРШРУТИ ТА НАЛАШТУВАННЯ СТОЛІВ У БАЗІ BAF ---
  async getRoutingSettings(): Promise<any | null> {
    try {
      const response = await fetch(`${BAS_BASE_URL}/settings/routing`, {
        headers: {
          Authorization: BAS_AUTH_HEADER,
          'Content-Type': 'application/json',
        },
      });
      if (!response.ok) return null;
      return await response.json();
    } catch {
      return null;
    }
  },

  async saveRoutingSettings(settingsData: any): Promise<void> {
    const response = await fetch(`${BAS_BASE_URL}/settings/routing`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(settingsData),
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || `Помилка збереження налаштувань у BAF: HTTP ${response.status}`);
    }
  },

  // --- СТЕЛАЖ ДІЛОВИХ ЗАЛИШКІВ У БАЗІ BAF (МЕТРИ / МІЛІМЕТРИ) ---
  async getRemnants(): Promise<any[]> {
    try {
      const response = await fetch(`${BAS_BASE_URL}/remnants`, {
        headers: {
          Authorization: BAS_AUTH_HEADER,
          'Content-Type': 'application/json',
        },
      });
      if (!response.ok) return [];
      const data = await response.json();
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  },

  async saveRemnant(remnant: {
    code?: string;
    materialName: string;
    seriesId?: string;
    seriesName?: string;
    widthMm: number;
    heightMm: number;
    tableId?: string;
    operatorName?: string;
  }): Promise<{ success: boolean; id: string }> {
    const response = await fetch(`${BAS_BASE_URL}/remnants`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...remnant,
        widthM: Number((remnant.widthMm / 1000).toFixed(3)),
        heightM: Number((remnant.heightMm / 1000).toFixed(3)),
      }),
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || `Помилка збереження залишку в BAF: HTTP ${response.status}`);
    }
    return response.json();
  },

  // Отримання та збереження персоналу і цехів з 1С (замість localStorage)
  async getStaffAndDepartments(): Promise<{ employees: any[]; departments: any[] } | null> {
    try {
      const response = await fetch(`${BAS_BASE_URL}/settings/routing?key=DEPARTMENTS_AND_STAFF`, {
        headers: { Authorization: BAS_AUTH_HEADER },
      });
      if (!response.ok) return null;
      const data = await response.json();
      return data && data.employees ? data : null;
    } catch {
      return null;
    }
  },

  async saveStaffAndDepartments(payload: { employees: any[]; departments: any[] }): Promise<void> {
    await fetch(`${BAS_BASE_URL}/settings/routing?key=DEPARTMENTS_AND_STAFF`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  },

  async useRemnant(
    remnantId: string,
    cutWidthMm: number,
    options?: {
      newWidthMm?: number;
      newHeightMm?: number;
      disposeRemaining?: boolean;
      cutTasks?: Array<{
        taskId: string;
        orderId: string;
        orderNumber: string;
        customerOrderNumber?: string;
        productName: string;
        cutWidthMm: number;
        cutHeightMm: number;
      }>;
      tableId?: string;
      operatorName?: string;
      fabricName?: string;
    }
  ): Promise<{ success: boolean; status: string; newWidthMm?: number; newHeightMm?: number }> {
    const cleanId = String(remnantId || '').trim();
    const response = await fetch(`${BAS_BASE_URL}/remnants`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'use',
        id: cleanId,
        remnantId: cleanId,
        cutWidthMm,
        cutWidthM: Number((cutWidthMm / 1000).toFixed(3)),
        newWidthMm: options?.newWidthMm,
        newWidthM: options?.newWidthMm !== undefined ? Number((options.newWidthMm / 1000).toFixed(3)) : undefined,
        newHeightMm: options?.newHeightMm,
        newHeightM: options?.newHeightMm !== undefined ? Number((options.newHeightMm / 1000).toFixed(3)) : undefined,
        disposeRemaining: Boolean(options?.disposeRemaining),
        cutTasks: options?.cutTasks || [],
        tableId: options?.tableId || 'table-1',
        operatorName: options?.operatorName || 'Розкрійник',
        fabricName: options?.fabricName || '',
      }),
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || `Помилка списання залишку в BAF: HTTP ${response.status}`);
    }
    return response.json();
  },

  async decideMaterialChange(
    orderId: string,
    decision: 'approved' | 'rejected' | 'cancelled',
    remnantAction: 'rack' | 'keep' | 'none' = 'none',
    comment: string = '',
    dispatcherName: string = 'Головний Диспетчер'
  ): Promise<{ success: boolean; status: string }> {
    const response = await fetch(`${BAS_BASE_URL}/orders/${encodeURIComponent(orderId)}/change-material-decision`, {
      method: 'POST',
      headers: {
        Authorization: BAS_AUTH_HEADER,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        decision,
        remnantAction,
        comment,
        dispatcherName,
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      throw new Error(err || `Помилка реєстрації рішення диспетчера: HTTP ${response.status}`);
    }

    return response.json();
  },
};