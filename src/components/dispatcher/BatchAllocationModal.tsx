import React, { useState, useEffect, useMemo } from 'react';
import type { ProductionOrder, StockItem, StockCheckResult, LaunchScope, } from '../../types/domain';
import { api, type StockTransferTask } from '../../api/client';
import { parseSpecificationComponents } from '../../utils/specificationParser';
import { getPrimaryOrderNumber, getSecondaryBasNumber } from '../../utils/orderNumberHelper';
import { parseFabricFromVariant } from '../../utils/fabricParser';
import { extractProduct2DFabrics } from '../../utils/multiFabricExtractor';
import { calculate2DCutting } from '../../modules/cutting/cutting2d';
import type { FabricCutPiece } from '../../modules/cutting/cutting2d';
import { getTechnologySettings } from '../../utils/fabricParser';
import { classifyMaterialByRouteFolders } from '../../utils/routeEngine';

export type { LaunchScope };

interface BatchAllocationModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: ProductionOrder[];
  onLaunchBatch: (
    selectedOrderIds: string[],
    scope: LaunchScope,
    shortages?: { fabricDeficit: boolean; profileDeficit: boolean }
  ) => Promise<void>;
}

interface ExtendedStockCheckResult extends StockCheckResult {
  rawProductionStock: number;
  reservedByActiveOrders: number;
}

export const BatchAllocationModal: React.FC<BatchAllocationModalProps> = ({
  isOpen,
  onClose,
  orders,
  onLaunchBatch,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [stock, setStock] = useState<StockItem[]>([]);
  const [warehouses, setWarehouses] = useState<string[]>([]);
  const [isCheckingStock, setIsCheckingStock] = useState(false);
  const [checkResults, setCheckResults] = useState<ExtendedStockCheckResult[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // 1. До запуску в пачку пропонуються СУВОРО незапущені замовлення (без чернетки СборкаЗапасов)
  const availableOrders = useMemo(
    () =>
      orders.filter((o) => {
        const raw = (o.status || '').toLowerCase().trim();
        if (o.isProductionPosted || raw === 'готово' || raw === 'виконано') return false;
        if (typeof o.hasProductionDoc === 'boolean') {
          return !o.hasProductionDoc;
        }
        return (
          raw === 'очікує запуску' ||
          raw === 'нове' ||
          raw === 'новий' ||
          raw === 'в черзі'
        );
      }),
    [orders]
  );

  // 2. Замовлення, які ВЖЕ запущені в цех і тримають резерв непорізаних матеріалів
  const activeWorkshopOrders = useMemo(
    () =>
      orders.filter((o) => {
        const raw = (o.status || '').toLowerCase().trim();
        if (o.isProductionPosted || raw === 'готово' || raw === 'виконано') return false;
        if (typeof o.hasProductionDoc === 'boolean') {
          return o.hasProductionDoc;
        }
        return (
          raw !== 'очікує запуску' &&
          raw !== 'нове' &&
          raw !== 'новий' &&
          raw !== 'в черзі'
        );
      }),
    [orders]
  );

  const prodWhName =
    getTechnologySettings().productionWarehouse ||
    localStorage.getItem('dunes_production_warehouse') ||
    warehouses.find((w) => w.toLowerCase().includes('цех') || w.toLowerCase().includes('виробн')) || 'Цех';

  const loadStockAndWarehouses = async () => {
    setIsCheckingStock(true);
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
      console.error('Помилка завантаження залишків або складів:', err);
    } finally {
      setIsCheckingStock(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadStockAndWarehouses();
      setSelectedIds(availableOrders.map((o) => o.id));
    }
  }, [isOpen]);

  const selectedIdsKey = selectedIds.join(',');

  // Обчислення потреби обраної пачки + вирахування того, що вже зайнято активними замовленнями в цеху
  useEffect(() => {
    if (selectedIds.length === 0) {
      setCheckResults((prev) => (prev.length === 0 ? prev : []));
      return;
    }

    // Допоміжна функція збору потреб зі списку замовлень
    const collectRequirements = (targetOrders: ProductionOrder[], skipReadyFabric = false) => {
      const fabricPiecesMap: Record<string, FabricCutPiece[]> = {};
      const otherMaterialsMap: Record<
        string,
        { total: number; unit: string; category: 'profile' | 'hardware' | 'other' }
      > = {};

      targetOrders.forEach((order) => {
        order.products.forEach((prod) => {
          const variantText = prod.variant || '';
          const productName = prod.name || '';
          const productQty = prod.quantity || 1;
          const parsedFabric = parseFabricFromVariant(variantText, productName);
          const fabricSlots = extractProduct2DFabrics(prod);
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
              if (skipReadyFabric && (order.fabricStatus === 'ready' || prod.fabricStatus === 'ready')) {
                return;
              }

              if (fabricSlots.length >= 2) {
                if (multiFabricSlotsAdded) return;
                multiFabricSlotsAdded = true;

                fabricSlots.forEach((slot) => {
                  const fabricFullName = `Тканина ${slot.fabricName}`;
                  if (!fabricPiecesMap[fabricFullName]) {
                    fabricPiecesMap[fabricFullName] = [];
                  }
                  for (let q = 0; q < productQty; q++) {
                    fabricPiecesMap[fabricFullName].push({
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

              const fabricFullName = parsedFabric
                ? `Тканина ${parsedFabric.fabricName}`
                : item.variant
                ? `Тканина ${item.variant}`
                : 'Тканина';

              if (!fabricPiecesMap[fabricFullName]) {
                fabricPiecesMap[fabricFullName] = [];
              }

              const cutWidth = parsedFabric?.cutWidthM
                ? Math.round(parsedFabric.cutWidthM * 1000)
                : 1000;
              const cutHeight = parsedFabric?.cutHeightM
                ? Math.round(parsedFabric.cutHeightM * 1000)
                : 1500;

              for (let q = 0; q < productQty; q++) {
                fabricPiecesMap[fabricFullName].push({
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
                otherMaterialsMap[key] = { total: 0, unit: item.unit || 'шт', category };
              }
              otherMaterialsMap[key].total += item.totalQuantity;
            }
          });
        });
      });

      return { fabricPiecesMap, otherMaterialsMap };
    };

    const selectedBatchOrders = selectedIds
      .map((id) => availableOrders.find((o) => o.id === id))
      .filter((o): o is ProductionOrder => Boolean(o));

    const batchReq = collectRequirements(selectedBatchOrders, false);
    const activeShopReq = collectRequirements(activeWorkshopOrders, true);

    // Рахуємо резерв тканини активних у цеху замовлень
    const activeFabricReservedMeters: Record<string, number> = {};
    Object.entries(activeShopReq.fabricPiecesMap).forEach(([fabName, pieces]) => {
      try {
        const cut2D = calculate2DCutting(pieces, {
          rollWidthMm: 2000,
          edgeTrimMm: 10,
          maxHeightDifferenceMm: 300,
          minRemnantWidthMm: 100,
          maxRemnantWidthMm: 400,
        });
        activeFabricReservedMeters[fabName] = Number(cut2D.totalConsumedMeters.toFixed(2));
      } catch {
        activeFabricReservedMeters[fabName] = Number(
          pieces.reduce((acc, p) => acc + p.heightMm / 1000, 0).toFixed(2)
        );
      }
    });

    const results: ExtendedStockCheckResult[] = [];

    // 1. Тканини обраної пачки
    Object.entries(batchReq.fabricPiecesMap).forEach(([fabricName, pieces]) => {
      let totalMeters = 0;
      try {
        const cut2D = calculate2DCutting(pieces, {
          rollWidthMm: 2000,
          edgeTrimMm: 10,
          maxHeightDifferenceMm: 300,
          minRemnantWidthMm: 100,
          maxRemnantWidthMm: 400,
        });
        totalMeters = cut2D.totalConsumedMeters;
      } catch {
        totalMeters = pieces.reduce((acc, p) => acc + p.heightMm / 1000, 0);
      }

      const cleanFabric = fabricName.replace(/^тканина\s+/i, '').trim().toLowerCase();
      const stockItem = Array.isArray(stock)
        ? stock.find((s) => {
            if (!s || !s.name) return false;
            const sClean = s.name.replace(/^тканина\s+/i, '').trim().toLowerCase();
            return sClean === cleanFabric || sClean.includes(cleanFabric) || cleanFabric.includes(sClean);
          })
        : undefined;

      const rawProdStock = stockItem ? stockItem.productionStock : 0;
      const reservedByActive = activeFabricReservedMeters[fabricName] || 0;
      const freeProdStock = Number(Math.max(0, rawProdStock - reservedByActive).toFixed(2));
      const mainStock = stockItem ? stockItem.mainStock : 0;
      const storageStocks = stockItem?.storageStocks || {};

      const isDeficitInProduction = freeProdStock < totalMeters;
      const isAbsoluteDeficit = freeProdStock + mainStock < totalMeters;
      const requiresRollSplit = totalMeters > 35 && freeProdStock >= totalMeters;

      results.push({
        materialName: fabricName,
        materialCategory: 'fabric',
        requiredTotal: Number(totalMeters.toFixed(2)),
        productionStock: freeProdStock,
        rawProductionStock: rawProdStock,
        reservedByActiveOrders: reservedByActive,
        mainStock,
        storageStocks,
        unit: 'пог.м',
        isDeficitInProduction,
        isAbsoluteDeficit,
        requiresRollSplit,
      });
    });

    // 2. Профілі та комплектуючі обраної пачки
    Object.entries(batchReq.otherMaterialsMap).forEach(([materialName, data]) => {
      const cleanMat = materialName.split('(')[0].trim().toLowerCase();
      const stockItem = Array.isArray(stock)
        ? stock.find((s) => {
            if (!s || !s.name) return false;
            const sName = s.name.trim().toLowerCase();
            const sClean = sName.split('(')[0].trim();
            return (
              sClean === cleanMat ||
              sName === materialName.trim().toLowerCase() ||
              sClean.includes(cleanMat) ||
              cleanMat.includes(sClean)
            );
          })
        : undefined;

      const rawProdStock = stockItem ? stockItem.productionStock : 0;
      const reservedByActive = Number(
        (activeShopReq.otherMaterialsMap[materialName]?.total || 0).toFixed(2)
      );
      const freeProdStock = Number(Math.max(0, rawProdStock - reservedByActive).toFixed(2));
      const mainStock = stockItem ? stockItem.mainStock : 0;
      const storageStocks = stockItem?.storageStocks || {};

      const isDeficitInProduction = freeProdStock < data.total;
      const isAbsoluteDeficit = freeProdStock + mainStock < data.total;

      results.push({
        materialName,
        materialCategory: data.category,
        requiredTotal: Number(data.total.toFixed(2)),
        productionStock: freeProdStock,
        rawProductionStock: rawProdStock,
        reservedByActiveOrders: reservedByActive,
        mainStock,
        storageStocks,
        unit: data.unit,
        isDeficitInProduction,
        isAbsoluteDeficit,
        requiresRollSplit: false,
      });
    });

    setCheckResults((prev) => {
      const isSame =
        prev.length === results.length &&
        prev.every(
          (item, idx) =>
            item.materialName === results[idx]?.materialName &&
            item.requiredTotal === results[idx]?.requiredTotal &&
            item.productionStock === results[idx]?.productionStock &&
            item.mainStock === results[idx]?.mainStock
        );
      return isSame ? prev : results;
    });
  }, [selectedIdsKey, stock, availableOrders, activeWorkshopOrders]);

  if (!isOpen) return null;

  const toggleSelectOrder = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAllOrders = () => setSelectedIds(availableOrders.map((o) => o.id));
  const clearAllOrders = () => setSelectedIds([]);

  const fabricDeficit = checkResults.some(
    (r) => r.materialCategory === 'fabric' && r.isDeficitInProduction
  );
  const profileDeficit = checkResults.some(
    (r) => r.materialCategory === 'profile' && r.isDeficitInProduction
  );

  const itemsNeedingTransfer = checkResults.filter(
    (r) => r.isDeficitInProduction && r.mainStock > 0
  );
  const itemsAbsoluteDeficit = checkResults.filter((r) => r.isAbsoluteDeficit);

  const handleCreateTransfer = async () => {
    if (itemsNeedingTransfer.length === 0) return;

    const transferTasks: StockTransferTask[] = [];
    itemsNeedingTransfer.forEach((item) => {
      let needed = Number((item.requiredTotal - item.productionStock).toFixed(3));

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
      alert(`Сформовано переміщення в "${prodWhName}" для ${transferTasks.length} позицій!`);
      loadStockAndWarehouses();
    } catch (err: any) {
      alert(`Повідомлення: ${err.message || err}`);
    }
  };

  const handleCreateSupplierOrder = async () => {
    if (itemsAbsoluteDeficit.length === 0) return;
    try {
      await api.createSupplierOrder(
        itemsAbsoluteDeficit.map((i) => ({
          materialName: i.materialName,
          orderQty: Number(
            (i.requiredTotal - (i.productionStock + i.mainStock)).toFixed(2)
          ),
          unit: i.unit,
        }))
      );
      alert('Замовлення постачальнику сформовано в BAS!');
    } catch (err: any) {
      alert(`Повідомлення: ${err.message || err}`);
    }
  };

  const handleLaunch = async (scope: LaunchScope) => {
    setIsSubmitting(true);
    try {
      await onLaunchBatch(selectedIds, scope, { fabricDeficit, profileDeficit });
      onClose();
    } catch (err) {
      alert(`Помилка запуску: ${err}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Шапка модального вікна */}
        <div className="p-5 border-b border-slate-800 flex justify-between items-center bg-slate-900/80">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <span>📦</span> Формування нової пачки та перевірка матеріалів
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Виробничий склад: <span className="text-sky-400 font-semibold">{prodWhName}</span>. При запуску для кожного замовлення в BAS створюється чернетка «Виробництво» (СборкаЗапасов).
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-white p-2 text-lg rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Вибір замовлень */}
          <div>
            <div className="flex flex-wrap justify-between items-center gap-2 mb-2.5">
              <h3 className="text-sm font-semibold text-slate-300">
                Замовлення, що очікують запуску ({availableOrders.length}):
              </h3>
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={selectAllOrders}
                  className="text-sky-400 hover:underline font-semibold cursor-pointer"
                >
                  Обрати всі
                </button>
                <span className="text-slate-600">|</span>
                <button
                  type="button"
                  onClick={clearAllOrders}
                  className="text-slate-400 hover:underline cursor-pointer"
                >
                  Зняти всі
                </button>
                <span className="text-sky-400 font-mono font-bold ml-2">
                  У пачці: {selectedIds.length} з {availableOrders.length}
                </span>
              </div>
            </div>

            {availableOrders.length === 0 ? (
              <div className="p-4 bg-slate-950/50 border border-slate-800 rounded-xl text-center text-xs text-slate-400">
                Усі замовлення вже запущені в роботу (мають створену чернетку «Виробництво» в BAS).
              </div>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {availableOrders.map((order) => {
                  const isSelected = selectedIds.includes(order.id);
                  return (
                    <div
                      key={order.id}
                      onClick={() => toggleSelectOrder(order.id)}
                      className={`p-2.5 rounded-lg border flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer transition-all ${
                        isSelected
                          ? 'bg-sky-950/50 border-sky-500/80 text-white'
                          : 'bg-slate-800/40 border-slate-700/60 text-slate-400 hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {}}
                          className="w-4 h-4 rounded border-slate-700 text-sky-600 focus:ring-sky-500 bg-slate-900 cursor-pointer"
                        />

                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sky-400 font-mono text-xs">
                            #{getPrimaryOrderNumber(order)}
                          </span>
                          {getSecondaryBasNumber(order) && (
                            <span className="text-[10px] text-slate-400 font-mono bg-slate-950 border border-slate-800 px-1.5 py-0.2 rounded">
                              {getSecondaryBasNumber(order)}
                            </span>
                          )}
                          <span className="text-xs font-semibold text-white">
                            👤 {order.customerName || 'Покупець'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 pl-7 sm:pl-0">
                        <span className="text-xs text-slate-300 truncate max-w-[280px]">
                          {order.products.map((p) => `${p.name} (${p.quantity} шт)`).join(', ')}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 bg-amber-950/60 rounded text-amber-300 border border-amber-700/60 whitespace-nowrap">
                          Очікує запуску
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Стан складів суто під обрану пачку */}
          <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
            <div className="flex justify-between items-center">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <span>📊</span> Потреба матеріалів суто для обраної пачки ({selectedIds.length} зам.)
              </h4>
              {isCheckingStock && (
                <span className="text-xs text-amber-400 animate-pulse">
                  Опитування складів BAS...
                </span>
              )}
            </div>

            {checkResults.length === 0 ? (
              <p className="text-xs text-slate-500 italic">Оберіть хоча б одне замовлення для прорахунку пачки</p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {checkResults.map((res, idx) => {
                  const storageEntries = Object.entries(res.storageStocks || {}).filter(
                    ([, qty]) => qty > 0
                  );

                  return (
                    <div
                      key={idx}
                      className={`p-3 rounded-lg border text-xs flex flex-col md:flex-row md:items-center justify-between gap-2 ${
                        res.productionStock + res.mainStock === 0
                          ? 'bg-red-950/60 border-red-700/80 text-red-200'
                          : res.isDeficitInProduction
                          ? 'bg-amber-950/50 border-amber-700/70 text-amber-200'
                          : 'bg-slate-900 border-slate-800 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-white">{res.materialName}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase">
                          {res.materialCategory === 'fabric'
                            ? 'Тканина'
                            : res.materialCategory === 'profile'
                            ? 'Профіль'
                            : 'Фурнітура'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 font-mono">
                        <span>
                          На цю пачку: <b className="text-sky-400">{res.requiredTotal} {res.unit}</b>
                        </span>
                        <span className="text-slate-500">|</span>
                        <span title={`Всього в цеху: ${res.rawProductionStock} ${res.unit}, вже зайнято в роботі: ${res.reservedByActiveOrders} ${res.unit}`}>
                          Вільно в цеху:{' '}
                          <b className={res.isDeficitInProduction ? 'text-amber-400' : 'text-emerald-400'}>
                            {res.productionStock}
                          </b>
                          {res.reservedByActiveOrders > 0 && (
                            <span className="text-[10px] text-slate-400 ml-1">
                              (із {res.rawProductionStock}, в роботі {res.reservedByActiveOrders})
                            </span>
                          )}
                        </span>
                        <span className="text-slate-500">|</span>

                        <div className="flex items-center gap-1.5">
                          <span className="text-slate-400">Склади:</span>
                          {storageEntries.length === 0 ? (
                            <span className="text-slate-500 font-semibold">0</span>
                          ) : (
                            storageEntries.map(([wh, qty]) => (
                              <span
                                key={wh}
                                className="px-1.5 py-0.5 bg-slate-800/90 text-sky-300 rounded border border-slate-700 text-[11px]"
                              >
                                {wh}: <b>{qty}</b>
                              </span>
                            ))
                          )}
                        </div>

                        {res.productionStock + res.mainStock === 0 ? (
                          <span className="px-2 py-0.5 bg-red-900 text-red-100 rounded text-[10px] font-bold ml-1">
                            НЕМАЄ ВЗАГАЛІ
                          </span>
                        ) : res.isDeficitInProduction ? (
                          <span className="px-2 py-0.5 bg-amber-900 text-amber-100 rounded text-[10px] font-bold ml-1">
                            {res.mainStock > 0 ? 'ПОТРІБЕН ДОВІЗ' : 'ЧАСТКОВО Є'}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 bg-emerald-950 border border-emerald-700 text-emerald-300 rounded text-[10px] font-bold ml-1">
                            В НАЯВНОСТІ
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800">
              {itemsNeedingTransfer.length > 0 && (
                <button
                  onClick={handleCreateTransfer}
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white font-bold rounded-lg text-xs transition-colors flex items-center gap-1.5 shadow-md cursor-pointer"
                >
                  <span>🔄</span>
                  <span>
                    Сформувати переміщення в &quot;{prodWhName}&quot; ({itemsNeedingTransfer.length})
                  </span>
                </button>
              )}

              {itemsAbsoluteDeficit.length > 0 && (
                <button
                  onClick={handleCreateSupplierOrder}
                  className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white font-bold rounded-lg text-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <span>📋</span>
                  <span>Замовити постачальнику ({itemsAbsoluteDeficit.length})</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Панель кнопок запуску */}
        <div className="p-4 border-t border-slate-800 bg-slate-900/90 flex flex-col sm:flex-row justify-between items-center gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-medium transition-colors cursor-pointer"
          >
            Закрити
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => handleLaunch('fabric_only')}
              disabled={selectedIds.length === 0 || isSubmitting}
              className={`px-3 py-2 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                fabricDeficit
                  ? 'bg-amber-950/40 hover:bg-amber-900/60 border-amber-600/80 text-amber-300'
                  : 'bg-slate-800 hover:bg-slate-700 border-emerald-500/60 text-emerald-300'
              } disabled:opacity-40`}
            >
              🧵 Запустити тільки Тканину {fabricDeficit && '(Нестача)'}
            </button>

            <button
              onClick={() => handleLaunch('profile_only')}
              disabled={selectedIds.length === 0 || isSubmitting}
              className={`px-3 py-2 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                profileDeficit
                  ? 'bg-amber-950/40 hover:bg-amber-900/60 border-amber-600/80 text-amber-300'
                  : 'bg-slate-800 hover:bg-slate-700 border-sky-500/60 text-sky-300'
              } disabled:opacity-40`}
            >
              🪚 Запустити тільки Профіль {profileDeficit && '(Нестача)'}
            </button>

            <button
              onClick={() => handleLaunch('all')}
              disabled={selectedIds.length === 0 || isSubmitting}
              className={`px-5 py-2 rounded-lg text-xs font-bold transition-all shadow-lg disabled:opacity-40 cursor-pointer ${
                fabricDeficit || profileDeficit
                  ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-amber-600/20'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/20'
              }`}
            >
              🚀 Запустити пачку ({selectedIds.length} зам.) {fabricDeficit || profileDeficit ? '(З нестачею)' : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};