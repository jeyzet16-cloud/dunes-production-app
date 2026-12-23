import React, { useState } from 'react';
import { api, type StockTransferTask } from '../../api/client';
import type { DeficitMaterialBreakdownItem } from '../../utils/deficitControl';

interface DeficitMaterialsBreakdownPanelProps {
  items: DeficitMaterialBreakdownItem[];
  prodWhName: string;
  pausedWithoutDeficitCount: number;
  readyToLaunchCount: number;
  isLoadingStock: boolean;
  onOpenOrderSpec: (orderId: string) => void;
  onSwitchToByOrder: () => void;
  onRefreshStock: () => Promise<void> | void;
}

const categoryLabel = (cat: DeficitMaterialBreakdownItem['materialCategory']): string => {
  switch (cat) {
    case 'fabric':
      return 'Тканина';
    case 'profile':
      return 'Профіль';
    case 'hardware':
      return 'Фурнітура';
    default:
      return 'Матеріал';
  }
};

export const DeficitMaterialsBreakdownPanel: React.FC<DeficitMaterialsBreakdownPanelProps> = ({
  items,
  prodWhName,
  pausedWithoutDeficitCount,
  readyToLaunchCount,
  isLoadingStock,
  onOpenOrderSpec,
  onSwitchToByOrder,
  onRefreshStock,
}) => {
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const transferItems = items.filter(
    (item) => item.kind === 'needs_transfer' || item.mainStock > 0
  );
  const purchaseItems = items.filter((item) => item.kind === 'absolute_deficit');

  const handleCreateTransfer = async () => {
    if (transferItems.length === 0 || isSubmitting) return;
    const tasks: StockTransferTask[] = [];

    transferItems.forEach((item) => {
      let needed = Number(item.shortageInShop.toFixed(3));
      const storageEntries = Object.entries(item.storageStocks || {}).filter(
        ([, qty]) => qty > 0
      );

      if (storageEntries.length > 0) {
        for (const [whName, availableQty] of storageEntries) {
          if (needed <= 0) break;
          const takeQty = Number(Math.min(availableQty, needed).toFixed(3));
          if (takeQty > 0) {
            tasks.push({
              sourceWarehouse: whName,
              materialName: item.materialName,
              transferQty: takeQty,
              unit: item.unit,
            });
            needed = Number((needed - takeQty).toFixed(3));
          }
        }
      } else if (item.mainStock > 0 && needed > 0) {
        tasks.push({
          sourceWarehouse: 'Основний склад',
          materialName: item.materialName,
          transferQty: Number(Math.min(item.mainStock, needed).toFixed(3)),
          unit: item.unit,
        });
      }
    });

    if (tasks.length === 0) return;

    setIsSubmitting(true);
    try {
      await api.createBatchStockTransfer(tasks);
      alert(`Сформовано переміщення в «${prodWhName}» для ${tasks.length} позицій!`);
      await onRefreshStock();
    } catch (err: any) {
      alert(`Помилка формування переміщення: ${err?.message || err}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateSupplierOrder = async () => {
    if (purchaseItems.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await api.createSupplierOrder(
        purchaseItems.map((item) => ({
          materialName: item.materialName,
          orderQty: Number(Math.max(0.01, item.shortageEverywhere).toFixed(2)),
          unit: item.unit,
        }))
      );
      alert(`Замовлення постачальнику сформовано в BAS (${purchaseItems.length} поз.)!`);
      await onRefreshStock();
    } catch (err: any) {
      alert(`Помилка формування замовлення постачальнику: ${err?.message || err}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderMaterialRow = (
    item: DeficitMaterialBreakdownItem,
    sectionPrefix: 'tr' | 'po'
  ) => {
    const rowKey = `${sectionPrefix}::${item.materialName}`;
    const isExpanded = Boolean(expandedKeys[rowKey]);
    const storageEntries = Object.entries(item.storageStocks || {}).filter(
      ([, qty]) => qty > 0
    );
    const shortageVal =
      sectionPrefix === 'po' ? item.shortageEverywhere : Math.min(item.shortageInShop, item.mainStock || item.shortageInShop);

    return (
      <div
        key={rowKey}
        className={`rounded-xl border transition-colors ${
          sectionPrefix === 'po'
            ? 'bg-rose-950/25 border-rose-800/70'
            : 'bg-amber-950/25 border-amber-700/60'
        }`}
      >
        <div className="p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="font-bold text-white text-xs sm:text-sm truncate">
              {item.materialName}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-400 text-[10px] uppercase font-bold">
              {categoryLabel(item.materialCategory)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono">
            <span className="px-2 py-1 rounded-lg bg-slate-950/90 border border-slate-800 text-slate-300">
              Потрібно: <b className="text-sky-400">{item.totalRequired} {item.unit}</b>
            </span>
            <span className="px-2 py-1 rounded-lg bg-slate-950/90 border border-slate-800 text-slate-300">
              В цеху: <b className="text-amber-300">{item.productionStock}</b>
            </span>

            {storageEntries.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1">
                {storageEntries.map(([wh, qty]) => (
                  <span
                    key={wh}
                    className="px-2 py-1 rounded-lg bg-slate-900 border border-sky-700/50 text-sky-300 text-[11px]"
                  >
                    {wh}: <b>{qty}</b>
                  </span>
                ))}
              </div>
            ) : (
              <span className="px-2 py-1 rounded-lg bg-slate-950/90 border border-slate-800 text-slate-500">
                Склади: 0
              </span>
            )}

            <span
              className={`px-2 py-1 rounded-lg font-black border ${
                sectionPrefix === 'po'
                  ? 'bg-rose-950 border-rose-600/80 text-rose-200'
                  : 'bg-amber-950 border-amber-500/80 text-amber-200'
              }`}
            >
              {sectionPrefix === 'po' ? 'Закупити:' : 'Довезти:'}{' '}
              {Number(shortageVal.toFixed(2))} {item.unit}
            </span>

            <button
              type="button"
              onClick={() => toggleExpand(rowKey)}
              className={`min-h-[36px] px-2.5 py-1 rounded-lg font-bold border cursor-pointer transition-colors ${
                isExpanded
                  ? 'bg-sky-600 border-sky-400 text-white'
                  : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-sky-300'
              }`}
            >
              📋 Замовлення ({item.orders.length}) {isExpanded ? '▲' : '▼'}
            </button>
          </div>
        </div>

        {isExpanded && (
          <div className="px-3 pb-3 pt-2 border-t border-slate-800/80 space-y-1.5">
            {item.orders.map((ref) => (
              <div
                key={`${rowKey}-${ref.orderId}`}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-950/90 border border-slate-800 text-xs"
              >
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                  <span className="font-mono font-black text-sky-400">
                    #{ref.orderNumber}
                  </span>
                  <span className="text-slate-200 font-semibold truncate">
                    👤 {ref.customerName}
                  </span>
                </div>

                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-amber-300 font-bold">
                    {ref.requiredQty} {item.unit}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenOrderSpec(ref.orderId)}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                    title="Відкрити склад замовлення"
                  >
                    📋 Склад
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {(readyToLaunchCount > 0 || pausedWithoutDeficitCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-2xl bg-slate-900/90 border border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            {readyToLaunchCount > 0 && (
              <span className="px-2.5 py-1 rounded-xl bg-emerald-950/80 border border-emerald-500/70 text-emerald-300 font-bold">
                ✅ Матеріали вже в цеху для {readyToLaunchCount} зам. — готові до запуску
              </span>
            )}
            {pausedWithoutDeficitCount > 0 && (
              <span className="px-2.5 py-1 rounded-xl bg-amber-950/70 border border-amber-600/60 text-amber-200 font-bold">
                ⏸️ На паузі / погодженні зміни (без нестачі матеріалів): {pausedWithoutDeficitCount} зам.
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onSwitchToByOrder}
            className="min-h-[36px] px-3 py-1 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-bold cursor-pointer"
          >
            📋 Перейти до списку замовлень ➔
          </button>
        </div>
      )}

      {isLoadingStock && items.length === 0 ? (
        <div className="p-8 text-center bg-slate-900/50 rounded-2xl border border-slate-800 text-amber-300 text-xs font-bold animate-pulse">
          ⏳ Завантаження залишків зі складів BAS...
        </div>
      ) : items.length === 0 ? (
        <div className="p-8 text-center bg-slate-900/40 rounded-2xl border border-slate-800 space-y-2">
          <div className="text-sm font-bold text-emerald-300">
            ✅ По контрольованих матеріалах нестачі не виявлено
          </div>
          <p className="text-xs text-slate-400">
            Усі замовлення у цій вкладці або вже забезпечені в цеху, або стоять на паузі / погодженні зміни.
          </p>
          <button
            type="button"
            onClick={onSwitchToByOrder}
            className="min-h-[40px] px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-bold cursor-pointer"
          >
            📋 Показати по замовленнях
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Блок 1: Є на головному складі — потрібне переміщення в цех */}
          {transferItems.length > 0 && (
            <div className="bg-slate-900/80 border border-amber-600/50 rounded-2xl p-4 space-y-3 shadow-lg">
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 pb-2.5">
                <div>
                  <h4 className="text-sm font-black text-amber-300 flex items-center gap-2">
                    <span>🟡</span> Є на головному складі — потрібне переміщення в «{prodWhName}» ({transferItems.length})
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Натисніть «📋 Замовлення» у рядку, щоб побачити, які саме замовлення чекають на матеріал.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleCreateTransfer}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-xs font-black shadow-md cursor-pointer flex items-center gap-1.5"
                >
                  <span>🔄</span>
                  <span>Сформувати переміщення в «{prodWhName}» ({transferItems.length})</span>
                </button>
              </div>
              <div className="space-y-2">
                {transferItems.map((item) => renderMaterialRow(item, 'tr'))}
              </div>
            </div>
          )}

          {/* Блок 2: Немає на складах — потрібна закупівля постачальнику */}
          {purchaseItems.length > 0 && (
            <div className="bg-slate-900/80 border border-rose-600/50 rounded-2xl p-4 space-y-3 shadow-lg">
              <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 pb-2.5">
                <div>
                  <h4 className="text-sm font-black text-rose-300 flex items-center gap-2">
                    <span>🔴</span> Немає на складах — потрібна закупівля постачальнику ({purchaseItems.length})
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Враховуються лише папки та позиції BAS, увімкнені в «Контроль дефіциту».
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleCreateSupplierOrder}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-black shadow-md cursor-pointer flex items-center gap-1.5"
                >
                  <span>📋</span>
                  <span>Замовити постачальнику ({purchaseItems.length})</span>
                </button>
              </div>
              <div className="space-y-2">
                {purchaseItems.map((item) => renderMaterialRow(item, 'po'))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
