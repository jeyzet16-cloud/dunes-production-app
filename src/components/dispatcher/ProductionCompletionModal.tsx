import React, { useState, useMemo } from 'react';
import type { ProductionOrder, ProductionRoute } from '../../types/domain';
import { api } from '../../api/client';
import { getTechnologySettings, getCachedCatalogItems } from '../../utils/fabricParser';
import {
  resolveProductRoute,
  isRouteStepCompletedForOrder,
  formatOrderStatusLabel,
} from '../../utils/routeEngine';
import { getPrimaryOrderNumber, matchesOrderSearch } from '../../utils/orderNumberHelper';

interface ProductionCompletionModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: ProductionOrder[];
  onOrderCompleted?: () => void;
}

export const ProductionCompletionModal: React.FC<ProductionCompletionModalProps> = ({
  isOpen,
  onClose,
  orders,
  onOrderCompleted,
}) => {
  const [conductingOrderId, setConductingOrderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const techSettings = useMemo(() => getTechnologySettings(), []);
  const catalogItems = useMemo(() => getCachedCatalogItems(), []);

  if (!isOpen) return null;

  // Фільтруємо замовлення, які зараз у виробництві (не завершені і не нові)
  const activeProductionOrders = orders.filter((o) => {
    const isFinished = o.status === 'Готово';
    const isNew = o.status === 'Нове';
    if (isFinished || isNew) return false;

    if (searchQuery.trim()) {
      return matchesOrderSearch(o, searchQuery);
    }
    return true;
  });

  const getRouteForProduct = (prod: any, ord: ProductionOrder): ProductionRoute | null => {
    return resolveProductRoute(prod, techSettings, catalogItems, undefined, ord.isRepair);
  };

  const checkProductReadiness = (prod: any, ord: ProductionOrder) => {
    const route = getRouteForProduct(prod, ord);
    const rawStatus = (ord.status || '').toLowerCase().trim();

    if (route && route.steps && route.steps.length > 0) {
      const orderedSteps = [...route.steps].sort((a, b) => a.stepNumber - b.stepNumber);
      const allStepsDone = orderedSteps.every((st) =>
        isRouteStepCompletedForOrder(ord, route, st)
      );
      const firstPendingStep = orderedSteps.find(
        (st) => !isRouteStepCompletedForOrder(ord, route, st)
      );

      return {
        route,
        routeName: route.name,
        isDone: allStepsDone,
        statusLabel: allStepsDone
          ? `✓ Усі етапи виконано (100%)`
          : `⏳ Етап: ${firstPendingStep?.statusName || firstPendingStep?.name || formatOrderStatusLabel(ord.status)}`,
      };
    }

    const isDone =
      Boolean(ord.isProductionPosted) ||
      rawStatus === 'готово' ||
      rawStatus.startsWith('виконано:') ||
      ord.fabricStatus === 'ready';

    return {
      route: null,
      routeName: ord.isRepair ? 'Маршрут Ремонту' : 'Загальний регламент',
      isDone,
      statusLabel: isDone ? '✓ Виконано (100%)' : formatOrderStatusLabel(ord.status) || 'В процесі',
    };
  };

  const handleConductAssembly = async (order: ProductionOrder) => {
    const displayNum = getPrimaryOrderNumber(order);
    if (
      !window.confirm(
        `Підтвердити 100% готовність усіх виробів та провести чернетку «СборкаЗапасов» для замовлення #${displayNum} у BAS?`
      )
    ) {
      return;
    }

    setConductingOrderId(order.id);
    try {
      const res = await api.completeOrderProduction(order.id);
      alert(
        `✅ Замовлення #${displayNum} успішно закрито!\n` +
        `У BAS проведено документів: ${res.postedCount} (${res.postedDocuments.join(', ') || 'СборкаЗапасов'}).\n` +
        `Всі вироби замовлення оприбутковано на склад готової продукції!`
      );
      if (onOrderCompleted) onOrderCompleted();
    } catch (err: any) {
      alert(`Помилка проведення в BAS: ${err.message || err}`);
    } finally {
      setConductingOrderId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4 select-none animate-fadeIn">
      <div className="bg-slate-900 border-2 border-sky-500/80 rounded-3xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Шапка монітора */}
        <div className="p-5 bg-slate-950 border-b border-slate-800 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <span className="p-2.5 bg-emerald-600/20 border border-emerald-500/40 rounded-2xl text-2xl">
              📦
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-black text-white tracking-wide">
                  Монітор виконання та закриття виробництва
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/40 text-sky-300 font-mono text-xs font-bold">
                  У роботі: {activeProductionOrders.length}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Позиційний контроль кожного виробу. Замовлення закривається тільки тоді, коли готові ВСІ вироби.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Пошук */}
        <div className="p-4 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between gap-3">
          <input
            type="text"
            placeholder="🔍 Пошук за номером замовлення або клієнтом..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full max-w-md bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
          />
          <span className="text-xs text-slate-400 font-mono">
            Знайдено: <b className="text-white">{activeProductionOrders.length}</b> замовлень
          </span>
        </div>

        {/* Список замовлень із позиційним контролем виробів */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-950/40">
          {activeProductionOrders.length === 0 ? (
            <div className="py-20 text-center text-slate-500 text-xs">
              Замовлень у роботі за цим фільтром немає.
            </div>
          ) : (
            activeProductionOrders.map((ord) => {
              const displayNum = getPrimaryOrderNumber(ord);

              // Розраховуємо статус кожного виробу індивідуально за його маршрутом
              const productsStatusList = ord.products.map((prod) => ({
                product: prod,
                ...checkProductReadiness(prod, ord),
              }));

              const totalProducts = productsStatusList.length;
              const readyProducts = productsStatusList.filter((p) => p.isDone).length;
              const isOrder100Percent = totalProducts > 0 && readyProducts === totalProducts;
              const isProcessing = conductingOrderId === ord.id;

              return (
                <div
                  key={ord.id}
                  className={`p-4 rounded-2xl border transition-all space-y-3.5 ${
                    isOrder100Percent
                      ? 'bg-slate-900 border-emerald-500/80 shadow-lg shadow-emerald-950/20'
                      : 'bg-slate-900/60 border-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 flex-wrap">
                      <span className="font-mono font-black text-sky-400 text-sm">
                        #{displayNum}
                      </span>
                      <span className="text-xs font-bold text-white">
                        👤 {ord.customerName || 'Покупець'}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400">
                        (BAS: {ord.number})
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                          isOrder100Percent
                            ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                            : 'bg-amber-950 text-amber-300 border border-amber-800'
                        }`}
                      >
                        {isOrder100Percent ? 'Готово до випуску' : formatOrderStatusLabel(ord.status)}
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      {/* Лічильник виробів */}
                      <div className="text-right font-mono">
                        <span className="text-[10px] text-slate-400 uppercase font-bold block">
                          Готовність виробів:
                        </span>
                        <span
                          className={`text-xs font-black ${
                            isOrder100Percent ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {readyProducts} / {totalProducts} готово ({Math.round((readyProducts / totalProducts) * 100)}%)
                        </span>
                      </div>

                      {/* Кнопка проведення СборкаЗапасов */}
                      <button
                        type="button"
                        disabled={!isOrder100Percent || isProcessing}
                        onClick={() => handleConductAssembly(ord)}
                        className={`px-5 py-2.5 rounded-xl font-black text-xs transition-all shadow-md flex items-center gap-2 ${
                          isProcessing
                            ? 'bg-slate-800 text-slate-400 cursor-wait'
                            : isOrder100Percent
                            ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/30 cursor-pointer active:scale-95'
                            : 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed opacity-60'
                        }`}
                        title={
                          isOrder100Percent
                            ? 'Всі вироби готові! Провести чернетку в BAS'
                            : `Заблоковано: очікується готовність ще ${totalProducts - readyProducts} виробів`
                        }
                      >
                        <span>{isProcessing ? '⏳' : isOrder100Percent ? '📦' : '🔒'}</span>
                        <span>
                          {isProcessing
                            ? 'Проведення в BAS...'
                            : isOrder100Percent
                            ? 'Провести «СборкаЗапасов»'
                            : `Очікує вироби (${readyProducts}/${totalProducts})`}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* ПОЗИЦІЙНИЙ РОЗБІР КОЖНОГО ВИРОБУ ЗАМОВЛЕННЯ */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 pt-2 border-t border-slate-800/80">
                    {productsStatusList.map((item, pIdx) => (
                      <div
                        key={item.product.id || pIdx}
                        className={`p-3 rounded-xl border flex flex-col justify-between gap-2 text-xs transition-all ${
                          item.isDone
                            ? 'bg-emerald-950/30 border-emerald-600/60 text-emerald-200'
                            : 'bg-slate-950 border-slate-800 text-slate-300'
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-1">
                            <span className="font-bold text-white block truncate max-w-[180px]">
                              {item.product.name}
                            </span>
                            <span className="font-mono text-amber-300 font-black shrink-0">
                              {item.product.quantity} шт
                            </span>
                          </div>

                          <span className="text-[10px] text-amber-400 font-mono block truncate mt-0.5">
                            {item.product.variant || 'Без характеристики'}
                          </span>

                          <span className="text-[10px] text-slate-400 block mt-1">
                            Маршрут: <b className="text-sky-400">{item.routeName}</b>
                          </span>
                        </div>

                        <div className="flex items-center justify-between pt-1.5 border-t border-slate-850 text-[11px] font-mono">
                          <span className="text-slate-400">Стан:</span>
                          <span
                            className={`font-bold ${
                              item.isDone ? 'text-emerald-400' : 'text-amber-400'
                            }`}
                          >
                            {item.statusLabel}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Нижня панель */}
        <div className="p-4 bg-slate-950 border-t border-slate-800 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-6 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs transition-colors cursor-pointer"
          >
            Закрити
          </button>
        </div>
      </div>
    </div>
  );
};