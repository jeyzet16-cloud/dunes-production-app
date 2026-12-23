import React, { useState, useEffect, useMemo } from 'react';
import type { ProductionOrder, StockItem, StockCheckResult } from '../../types/domain';
import { api, type StockTransferTask } from '../../api/client';
import { parseSpecificationComponents } from '../../utils/specificationParser';
import {
  parseFabricFromVariant,
  getTechnologySettings,
  getCachedCatalogItems,
  getCachedCatalogGroups,
  BAS_SETTINGS_UPDATED_EVENT,
  BAS_CATALOG_UPDATED_EVENT,
} from '../../utils/fabricParser';
import { extractProduct2DFabrics } from '../../utils/multiFabricExtractor';
import { calculate2DCutting, type FabricCutPiece } from '../../modules/cutting/cutting2d';
import { classifyMaterialByRouteFolders } from '../../utils/routeEngine';
import { isMaterialDeficitControlled } from '../../utils/deficitControl';

interface ActiveStockCheckRow extends StockCheckResult {
  isControlled: boolean;
}

interface ActiveOrdersMaterialsModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: ProductionOrder[];
  onRefreshData?: () => Promise<void>;
}

export const ActiveOrdersMaterialsModal: React.FC<ActiveOrdersMaterialsModalProps> = ({
  isOpen,
  onClose,
  orders,
  onRefreshData,
}) => {
  const [stock, setStock] = useState<StockItem[]>([]);
  const [warehouses, setWarehouses] = useState<string[]>([]);
  const [isCheckingStock, setIsCheckingStock] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusNotification, setStatusNotification] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [settingsVersion, setSettingsVersion] = useState(0);
  const [catalogVersion, setCatalogVersion] = useState(0);
  useEffect(() => {
    const onSettings = () => setSettingsVersion((v) => v + 1);
    const onCatalog = () => setCatalogVersion((v) => v + 1);
    window.addEventListener(BAS_SETTINGS_UPDATED_EVENT, onSettings);
    window.addEventListener(BAS_CATALOG_UPDATED_EVENT, onCatalog);
    return () => {
      window.removeEventListener(BAS_SETTINGS_UPDATED_EVENT, onSettings);
      window.removeEventListener(BAS_CATALOG_UPDATED_EVENT, onCatalog);
    };
  }, []);

  const settings = useMemo(() => getTechnologySettings(), [settingsVersion]);
  const catalogItems = useMemo(() => getCachedCatalogItems(), [catalogVersion]);
  const catalogGroups = useMemo(() => getCachedCatalogGroups(), [catalogVersion]);

  // Стан для переміщення
  const [selectedForTransfer, setSelectedForTransfer] = useState<Record<string, boolean>>({});
  const [transferQuantities, setTransferQuantities] = useState<Record<string, number>>({});

  // Стан для замовлення постачальнику
  const [selectedForPurchase, setSelectedForPurchase] = useState<Record<string, boolean>>({});
  const [purchaseQuantities, setPurchaseQuantities] = useState<Record<string, number>>({});

  const activeOrders = useMemo(
    () =>
      orders.filter((o) => {
        const raw = (o.status || '').toLowerCase().trim();
        if (o.isProductionPosted || raw === 'готово' || raw === 'виконано') return false;
        return Boolean(o.hasProductionDoc) || raw.startsWith('в роботі') || raw === 'в розкрої' || raw === 'очікує матеріали';
      }),
    [orders]
  );

  const prodWhName =
    settings.productionWarehouse ||
    warehouses.find((w) => w.toLowerCase().includes('цех') || w.toLowerCase().includes('виробн')) ||
    'Виробництво';

  const loadStockAndWarehouses = async (isSilent = false) => {
    if (!isSilent) {
      setIsCheckingStock(true);
      setStatusNotification(null);
    }
    try {
      const [stockData, whList] = await Promise.all([
        api.getStock(),
        api.getWarehouses ? api.getWarehouses() : Promise.resolve([]),
      ]);
      setStock(stockData || []);
      if (Array.isArray(whList) && whList.length > 0) {
        setWarehouses(whList);
      }
    } catch (err) {
      console.error('Помилка завантаження залишків з BAS:', err);
    } finally {
      if (!isSilent) {
        setIsCheckingStock(false);
      }
    }
  };

  // Автоматичне оновлення кожні 4 сек, поки вікно відкрите
  useEffect(() => {
    if (!isOpen) return;

    loadStockAndWarehouses(false);
    const interval = setInterval(() => {
      loadStockAndWarehouses(true); // Тихе фонове оновлення
    }, 4000);

    return () => clearInterval(interval);
  }, [isOpen]);

  const checkResults = useMemo<ActiveStockCheckRow[]>(() => {
    if (activeOrders.length === 0) return [];

    const fabricPiecesMap: Record<
      string,
      { pieces: FabricCutPiece[]; itemId?: string; groupId?: string; rawName: string }
    > = {};
    const otherMaterialsMap: Record<
      string,
      {
        total: number;
        unit: string;
        category: 'profile' | 'hardware' | 'other';
        itemId?: string;
        groupId?: string;
        rawName: string;
      }
    > = {};

    activeOrders.forEach((order) => {
      order.products.forEach((prod) => {
        const variantText = prod.variant || '';
        const productName = prod.name || '';
        const productQty = prod.quantity || 1;
        const parsedFabric = parseFabricFromVariant(variantText, productName);
        const fabricSlots = extractProduct2DFabrics(prod, settings, catalogItems, catalogGroups);
        let multiFabricSlotsAdded = false;

        const rawComponents = prod.components || (prod as any).items || [];
        const specItems = parseSpecificationComponents(rawComponents, productQty);

        specItems.forEach((item) => {
          const matCategory = classifyMaterialByRouteFolders({
            itemId: item.itemId,
            groupId: item.groupId,
            materialName: item.material,
            unit: item.unit,
          });
          const isFabric = matCategory === 'fabric';
          const isProfile = matCategory === 'profile';

          if (isFabric) {
            if (fabricSlots.length >= 2) {
              if (multiFabricSlotsAdded) return;
              multiFabricSlotsAdded = true;

              fabricSlots.forEach((slot) => {
                const fabricFullName = `Тканина ${slot.fabricName}`;
                if (!fabricPiecesMap[fabricFullName]) {
                  fabricPiecesMap[fabricFullName] = {
                    pieces: [],
                    itemId: slot.matchedItemId || item.itemId,
                    groupId: slot.folderId || item.groupId,
                    rawName: slot.materialName || slot.fabricName,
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

            const slot0 = fabricSlots[0];
            const fabricDisplay = slot0?.fabricName
              ? slot0.fabricName
              : parsedFabric
              ? parsedFabric.fabricName
              : item.variant
              ? item.variant
              : item.material || 'Тканина';
            const fabricFullName = `Тканина ${fabricDisplay}`;

            if (!fabricPiecesMap[fabricFullName]) {
              fabricPiecesMap[fabricFullName] = {
                pieces: [],
                itemId: slot0?.matchedItemId || item.itemId,
                groupId: slot0?.folderId || item.groupId,
                rawName: slot0?.materialName || fabricDisplay,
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
            const key = item.variant ? `${item.material} (${item.variant})` : item.material;
            const category = isProfile ? 'profile' : 'hardware';
            if (!otherMaterialsMap[key]) {
              otherMaterialsMap[key] = {
                total: 0,
                unit: item.unit || 'шт',
                category,
                itemId: item.itemId,
                groupId: item.groupId,
                rawName: item.material,
              };
            }
            otherMaterialsMap[key].total += item.totalQuantity;
          }
        });
      });
    });

    const results: ActiveStockCheckRow[] = [];

    // Тканини
    Object.entries(fabricPiecesMap).forEach(([fabricName, entry]) => {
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

      const cleanFabric = fabricName.replace(/^тканина\s+/i, '').trim().toLowerCase();
      const stockItem = Array.isArray(stock)
        ? stock.find((s) => {
            if (!s || !s.name) return false;
            const sClean = s.name.replace(/^тканина\s+/i, '').trim().toLowerCase();
            return sClean === cleanFabric || sClean.includes(cleanFabric) || cleanFabric.includes(sClean);
          })
        : undefined;

      const prodStock = stockItem ? stockItem.productionStock : 0;
      const mainStock = stockItem ? stockItem.mainStock : 0;
      const storageStocks = stockItem?.storageStocks || {};
      const isControlled = isMaterialDeficitControlled(
        {
          itemId: entry.itemId,
          groupId: entry.groupId,
          materialName: entry.rawName || fabricName,
        },
        settings,
        catalogItems,
        catalogGroups
      );

      results.push({
        materialName: fabricName,
        materialCategory: 'fabric',
        requiredTotal: Number(totalMeters.toFixed(2)),
        productionStock: prodStock,
        mainStock,
        storageStocks,
        unit: 'пог.м',
        isDeficitInProduction: prodStock < totalMeters,
        isAbsoluteDeficit: prodStock + mainStock < totalMeters,
        requiresRollSplit: totalMeters > 35,
        isControlled,
      });
    });

    // Профілі та комплектуючі
    Object.entries(otherMaterialsMap).forEach(([materialName, data]) => {
      const cleanMat = materialName.split('(')[0].trim().toLowerCase();
      const stockItem = Array.isArray(stock)
        ? stock.find((s) => {
            if (!s || !s.name) return false;
            const sName = s.name.trim().toLowerCase();
            const sClean = sName.split('(')[0].trim();
            return sClean === cleanMat || sName === materialName.trim().toLowerCase() || sClean.includes(cleanMat);
          })
        : undefined;

      const prodStock = stockItem ? stockItem.productionStock : 0;
      const mainStock = stockItem ? stockItem.mainStock : 0;
      const storageStocks = stockItem?.storageStocks || {};
      const isControlled = isMaterialDeficitControlled(
        {
          itemId: data.itemId,
          groupId: data.groupId,
          materialName: data.rawName || materialName,
        },
        settings,
        catalogItems,
        catalogGroups
      );

      results.push({
        materialName,
        materialCategory: data.category,
        requiredTotal: Number(data.total.toFixed(2)),
        productionStock: prodStock,
        mainStock,
        storageStocks,
        unit: data.unit,
        isDeficitInProduction: prodStock < data.total,
        isAbsoluteDeficit: prodStock + mainStock < data.total,
        requiresRollSplit: false,
        isControlled,
      });
    });

    return results.sort((a, b) => {
      if (a.isControlled !== b.isControlled) return a.isControlled ? -1 : 1;
      if (a.isAbsoluteDeficit !== b.isAbsoluteDeficit) return a.isAbsoluteDeficit ? -1 : 1;
      if (a.isDeficitInProduction !== b.isDeficitInProduction) return a.isDeficitInProduction ? -1 : 1;
      return b.requiredTotal - a.requiredTotal;
    });
  }, [activeOrders, stock, settings, catalogItems, catalogGroups]);

  // Заповнення початкових значень для переміщень та закупівель (автоматично відмічаємо лише контрольовані позиції)
  useEffect(() => {
    const initTransferSel: Record<string, boolean> = {};
    const initTransferQty: Record<string, number> = {};

    const initPurchaseSel: Record<string, boolean> = {};
    const initPurchaseQty: Record<string, number> = {};

    checkResults.forEach((row) => {
      const deficitShop = Math.max(0, Number((row.requiredTotal - row.productionStock).toFixed(2)));
      const deficitTotal = Math.max(0, Number((row.requiredTotal - (row.productionStock + row.mainStock)).toFixed(2)));

      if (row.isDeficitInProduction && row.mainStock > 0) {
        initTransferSel[row.materialName] = row.isControlled;
        initTransferQty[row.materialName] = Math.min(deficitShop, row.mainStock);
      }

      if (deficitTotal > 0) {
        initPurchaseSel[row.materialName] = row.isControlled;
        initPurchaseQty[row.materialName] = deficitTotal;
      }
    });

    setSelectedForTransfer((prev) => (Object.keys(prev).length === 0 ? initTransferSel : prev));
    setTransferQuantities((prev) => (Object.keys(prev).length === 0 ? initTransferQty : prev));

    setSelectedForPurchase((prev) => (Object.keys(prev).length === 0 ? initPurchaseSel : prev));
    setPurchaseQuantities((prev) => (Object.keys(prev).length === 0 ? initPurchaseQty : prev));
  }, [checkResults]);

  const itemsNeedingTransfer = checkResults.filter((r) => r.isDeficitInProduction && r.mainStock > 0);
  const itemsNeedingPurchase = checkResults.filter((r) => r.isAbsoluteDeficit);

  const selectedTransferCount = itemsNeedingTransfer.filter(
    (item) => selectedForTransfer[item.materialName] && (transferQuantities[item.materialName] || 0) > 0
  ).length;

  const selectedPurchaseCount = itemsNeedingPurchase.filter(
    (item) => selectedForPurchase[item.materialName] && (purchaseQuantities[item.materialName] || 0) > 0
  ).length;

  // Створення чернетки переміщення в BAS
  const handleCreateDraftTransfer = async () => {
    const activeTransferList = itemsNeedingTransfer.filter(
      (item) => selectedForTransfer[item.materialName] && (transferQuantities[item.materialName] || 0) > 0
    );

    if (activeTransferList.length === 0) return;
    setIsSubmitting(true);
    setStatusNotification(null);

    const transferTasks: StockTransferTask[] = [];

    activeTransferList.forEach((item) => {
      let needed = transferQuantities[item.materialName];

      for (const [whName, availableQty] of Object.entries(item.storageStocks)) {
        if (needed <= 0) break;
        if (availableQty <= 0) continue;

        const takeQty = Number(Math.min(availableQty, needed).toFixed(3));
        if (takeQty > 0) {
          transferTasks.push({
            sourceWarehouse: whName,
            materialName: item.materialName,
            transferQty: takeQty,
            unit: item.unit,
          });
          needed = Number((needed - takeQty).toFixed(3));
        }
      }
    });

    try {
      await api.createBatchStockTransfer(transferTasks);
      setStatusNotification({
        type: 'success',
        text: `Успішно створено чернетку переміщення в BAS (${transferTasks.length} поз.). Документ готовий до перевірки в 1С.`,
      });
      await loadStockAndWarehouses();
      if (onRefreshData) await onRefreshData();
    } catch (err: any) {
      setStatusNotification({
        type: 'error',
        text: `Помилка створення документа переміщення: ${err.message || String(err)}`,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Створення чернетки замовлення постачальнику в BAS
  const handleCreateDraftSupplierOrder = async () => {
    const activePurchaseList = itemsNeedingPurchase.filter(
      (item) => selectedForPurchase[item.materialName] && (purchaseQuantities[item.materialName] || 0) > 0
    );

    if (activePurchaseList.length === 0) return;
    setIsSubmitting(true);
    setStatusNotification(null);

    try {
      const itemsToOrder = activePurchaseList.map((item) => ({
        materialName: item.materialName,
        orderQty: purchaseQuantities[item.materialName],
        unit: item.unit,
      }));

      await api.createSupplierOrder(itemsToOrder);
      setStatusNotification({
        type: 'success',
        text: `Успішно створено чернетку Замовлення постачальнику в BAS (${itemsToOrder.length} поз.).`,
      });
      await loadStockAndWarehouses();
      if (onRefreshData) await onRefreshData();
    } catch (err: any) {
      setStatusNotification({
        type: 'error',
        text: `Помилка створення замовлення постачальнику: ${err.message || String(err)}`,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-3 sm:p-5">
      <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-7xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        
        {/* Шапка */}
        <div className="p-5 border-b border-slate-800 flex justify-between items-center bg-slate-950/80">
          <div>
            <h2 className="text-xl font-black text-white flex items-center gap-2">
              <span>📋</span> Замовлення в роботі: Фактична потреба цеху
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Активних замовлень: <b className="text-sky-400">{activeOrders.length}</b>. Цільовий цех:{' '}
              <b className="text-white">{prodWhName}</b>.
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-all"
          >
            ✕
          </button>
        </div>

        {/* Сповіщення */}
        {statusNotification && (
          <div
            className={`p-4 mx-6 mt-4 rounded-xl text-xs font-bold border ${
              statusNotification.type === 'success'
                ? 'bg-emerald-950/70 border-emerald-500/60 text-emerald-300'
                : 'bg-rose-950/70 border-rose-500/60 text-rose-300'
            }`}
          >
            {statusNotification.text}
          </div>
        )}

        {/* Таблиця матеріалів */}
        <div className="p-6 overflow-y-auto flex-1 space-y-4">
          <div className="flex justify-between items-center text-xs">
            <span className="text-slate-400">
              {isCheckingStock ? (
                <span className="text-amber-400 animate-pulse">Опитування актуальних залишків BAS...</span>
              ) : (
                'Оберіть галочками потрібні позиції та скоригуйте метраж/кількість для створення документів'
              )}
            </span>
            <button
              onClick={() => loadStockAndWarehouses(false)}
              disabled={isCheckingStock}
              className="text-sky-400 hover:text-sky-300 underline font-semibold"
            >
              🔄 Оновити залишки
            </button>
          </div>

          {checkResults.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-sm">
              Немає запущених замовлень, які потребують сировини.
            </div>
          ) : (
            <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950/40">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900/90 text-slate-400 font-bold border-b border-slate-800">
                    <th className="p-3">Матеріал</th>
                    <th className="p-3 text-center">Потреба</th>
                    <th className="p-3 text-center">{prodWhName}</th>
                    <th className="p-3 text-center">Основний склад</th>
                    <th className="p-3 text-center w-48 bg-amber-950/20 border-x border-slate-800">
                      📦 Перемістити в цех
                    </th>
                    <th className="p-3 text-center w-48 bg-rose-950/20 border-r border-slate-800">
                      🚚 Замовити постачальнику
                    </th>
                    <th className="p-3 text-right">Стан</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {checkResults.map((row, idx) => {
                    const storageEntries = Object.entries(row.storageStocks || {}).filter(([, q]) => q > 0);
                    const deficitShop = Math.max(0, Number((row.requiredTotal - row.productionStock).toFixed(2)));
                    const deficitTotal = Math.max(0, Number((row.requiredTotal - (row.productionStock + row.mainStock)).toFixed(2)));

                    const canTransfer = row.isDeficitInProduction && row.mainStock > 0;
                    const canPurchase = row.isAbsoluteDeficit;

                    const isTransferChecked = !!selectedForTransfer[row.materialName];
                    const currentTransferQty = transferQuantities[row.materialName] ?? Math.min(deficitShop, row.mainStock);

                    const isPurchaseChecked = !!selectedForPurchase[row.materialName];
                    const currentPurchaseQty = purchaseQuantities[row.materialName] ?? deficitTotal;

                    return (
                      <tr
                        key={idx}
                        className={`hover:bg-slate-800/30 transition-colors ${
                          !row.isControlled ? 'opacity-60' : ''
                        }`}
                      >
                        <td className="p-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-slate-200">{row.materialName}</span>
                            {!row.isControlled && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-400 text-[10px] font-bold">
                                ІНФО
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 uppercase tracking-wider">
                            {row.materialCategory}
                          </div>
                        </td>

                        <td className="p-3 text-center font-mono font-bold text-sky-400">
                          {row.requiredTotal} {row.unit}
                        </td>

                        <td className="p-3 text-center font-mono">
                          <span className={row.productionStock >= row.requiredTotal ? 'text-emerald-400' : 'text-amber-400'}>
                            {row.productionStock} {row.unit}
                          </span>
                        </td>

                        <td className="p-3 text-center font-mono text-slate-300">
                          {storageEntries.length === 0 ? (
                            <span className="text-slate-600">0</span>
                          ) : (
                            <div className="flex flex-wrap justify-center gap-1">
                              {storageEntries.map(([wh, qty]) => (
                                <span
                                  key={wh}
                                  className="px-1.5 py-0.5 bg-slate-800 rounded border border-slate-700 text-[10px] text-sky-300"
                                >
                                  {wh}: {qty}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>

                        {/* Керування переміщенням */}
                        <td className="p-3 bg-amber-950/10 border-x border-slate-800">
                          {canTransfer ? (
                            <div className="flex items-center justify-center gap-2">
                              <input
                                type="checkbox"
                                checked={isTransferChecked}
                                onChange={() =>
                                  setSelectedForTransfer((prev) => ({
                                    ...prev,
                                    [row.materialName]: !prev[row.materialName],
                                  }))
                                }
                                className="w-4 h-4 rounded border-slate-700 text-amber-500 focus:ring-amber-400 bg-slate-900 cursor-pointer"
                              />
                              <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                max={row.mainStock}
                                disabled={!isTransferChecked}
                                value={currentTransferQty}
                                onChange={(e) => {
                                  const val = Math.max(0, Math.min(parseFloat(e.target.value) || 0, row.mainStock));
                                  setTransferQuantities((prev) => ({
                                    ...prev,
                                    [row.materialName]: Number(val.toFixed(2)),
                                  }));
                                }}
                                className="w-20 px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-amber-300 font-mono text-center focus:border-amber-500 focus:outline-none disabled:opacity-30"
                              />
                              <span className="text-slate-500 text-[10px]">{row.unit}</span>
                            </div>
                          ) : (
                            <div className="text-center text-slate-600">—</div>
                          )}
                        </td>

                        {/* Керування замовленням постачальнику */}
                        <td className="p-3 bg-rose-950/10 border-r border-slate-800">
                          {canPurchase ? (
                            <div className="flex items-center justify-center gap-2">
                              <input
                                type="checkbox"
                                checked={isPurchaseChecked}
                                onChange={() =>
                                  setSelectedForPurchase((prev) => ({
                                    ...prev,
                                    [row.materialName]: !prev[row.materialName],
                                  }))
                                }
                                className="w-4 h-4 rounded border-slate-700 text-rose-500 focus:ring-rose-400 bg-slate-900 cursor-pointer"
                              />
                              <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                disabled={!isPurchaseChecked}
                                value={currentPurchaseQty}
                                onChange={(e) => {
                                  const val = Math.max(0, parseFloat(e.target.value) || 0);
                                  setPurchaseQuantities((prev) => ({
                                    ...prev,
                                    [row.materialName]: Number(val.toFixed(2)),
                                  }));
                                }}
                                className="w-20 px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-rose-300 font-mono text-center focus:border-rose-500 focus:outline-none disabled:opacity-30"
                              />
                              <span className="text-slate-500 text-[10px]">{row.unit}</span>
                            </div>
                          ) : (
                            <div className="text-center text-slate-600">—</div>
                          )}
                        </td>

                        <td className="p-3 text-right">
                          {!row.isControlled ? (
                            <span className="text-slate-400 bg-slate-800/80 px-2 py-1 rounded border border-slate-700 font-bold text-[11px]">
                              ІНФО
                            </span>
                          ) : row.isAbsoluteDeficit ? (
                            <span className="text-rose-400 bg-rose-950/60 px-2 py-1 rounded border border-rose-800/50 font-bold text-[11px]">
                              Немає ❌
                            </span>
                          ) : row.isDeficitInProduction ? (
                            <span className="text-amber-400 bg-amber-950/60 px-2 py-1 rounded border border-amber-700/50 font-bold text-[11px]">
                              Потрібен довіз 📦
                            </span>
                          ) : (
                            <span className="text-emerald-400 font-semibold text-[11px]">В цеху ✓</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Нижня панель дій */}
        <div className="p-5 border-t border-slate-800 bg-slate-950/90 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-slate-400">
            До переміщення: <b className="text-amber-400">{selectedTransferCount} поз.</b> | До замовлення:{' '}
            <b className="text-rose-400">{selectedPurchaseCount} поз.</b>
            <div className="text-[10px] text-amber-400/90 mt-0.5">
              ⚠️ Документи створюються непроведеними для ручної перевірки в BAS.
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 text-xs font-bold transition-all"
            >
              Закрити
            </button>

            {itemsNeedingPurchase.length > 0 && (
              <button
                onClick={handleCreateDraftSupplierOrder}
                disabled={isSubmitting || selectedPurchaseCount === 0}
                className="px-4 py-2.5 rounded-xl bg-rose-700 hover:bg-rose-600 disabled:opacity-40 text-white text-xs font-bold transition-all flex items-center gap-2 shadow-lg shadow-rose-700/20"
              >
                <span>📝</span>
                <span>
                  {isSubmitting
                    ? 'Створення...'
                    : `Створити чернетку Замовлення постачальнику (${selectedPurchaseCount})`}
                </span>
              </button>
            )}

            {itemsNeedingTransfer.length > 0 && (
              <button
                onClick={handleCreateDraftTransfer}
                disabled={isSubmitting || selectedTransferCount === 0}
                className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-xs font-bold transition-all flex items-center gap-2 shadow-lg shadow-amber-600/20"
              >
                <span>📦</span>
                <span>
                  {isSubmitting
                    ? 'Створення...'
                    : `Створити чернетку Переміщення в BAS (${selectedTransferCount})`}
                </span>
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  );
};