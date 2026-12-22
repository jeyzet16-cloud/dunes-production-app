import React, { useState, useMemo } from 'react';
import type { ProductionOrder, UserRole, ProductionRoute } from '../../types/domain';
import { extractOrderSortAttributes } from '../../utils/orderQueueManager';
import {
  getPrimaryOrderNumber,
  getSecondaryBasNumber,
  compareCustomerRefNumbers,
  matchesOrderSearch,
} from '../../utils/orderNumberHelper';
import { OrderSpecificationDrawer } from './OrderSpecificationDrawer';
import { api } from '../../api/client';
import { getTechnologySettings, getCachedCatalogItems } from '../../utils/fabricParser';
import { analyzeRepairOrder, resolveProductRoute, isRouteStepCompletedForOrder, areAllRouteStepsCompleted, resolveOrderInitialRouteStatus } from '../../utils/routeEngine';

type TabStatus = 'pending' | 'in_production' | 'deficit' | 'ready';

interface DispatcherQueueProps {
  orders: ProductionOrder[];
  role: UserRole;
  onMovePriority: (orderId: string, direction: 'top' | 'up' | 'down') => void;
  onStatusChange: (orderId: string, newStatus: ProductionOrder['status']) => void;
  onToggleUrgent?: (orderId: string) => void;
  onOpenChat: (order: ProductionOrder) => void;
  onViewHistory?: (order: ProductionOrder) => void;
  onCancelDuplicateInBas?: (orderId: string, orderNumber: string) => void;
  onRefreshOrders?: () => void;
}

export const DispatcherQueue: React.FC<DispatcherQueueProps> = ({
  orders,
  onMovePriority,
  onStatusChange,
  onOpenChat,
  onViewHistory,
  onCancelDuplicateInBas,
  onRefreshOrders,
}) => {
  // Налаштування маршрутів та каталогу для визначення етапів виробу
  const techSettings = useMemo(() => getTechnologySettings(), []);
  const catalogItems = useMemo(() => getCachedCatalogItems(), []);

  // 4 взаємовиключні категорії на основі наявності чернетки документа «Виробництво» (СборкаЗапасов)
  const filterByTab = (o: ProductionOrder, tab: TabStatus): boolean => {
    const raw = (o.status || '').toLowerCase().trim();

    // 1. Готові (проведений документ СборкаЗапасов або статус Готово)
    const isReady =
      Boolean(o.isProductionPosted) ||
      raw === 'готово' ||
      raw === 'виконано' ||
      raw === 'выполнен';

    if (tab === 'ready') {
      return isReady;
    }
    if (isReady) return false;

    // 2. Очікують запуску: документа «Виробництво» (СборкаЗапасов) у BAS ще НЕМАЄ
    const isPendingLaunch =
      o.hasProductionDoc === false ||
      (o.hasProductionDoc === undefined &&
        (raw === 'очікує запуску' ||
          raw === 'нове' ||
          raw === 'новий' ||
          raw === 'новый' ||
          raw === 'в черзі'));

    if (tab === 'pending') {
      return isPendingLaunch;
    }
    if (isPendingLaunch) return false;

    // 3. Дефіцит / Пауза (серед вже запущених замовлень)
    const isDeficit =
      raw === 'на паузі' ||
      raw === 'на погодженні зміни' ||
      raw === 'очікує матеріали' ||
      raw.includes('дефіцит') ||
      o.fabricStatus === 'waiting_stock' ||
      Boolean(o.urgentRequest?.reason && o.urgentRequest.reason.includes('Дефіцит'));

    if (tab === 'deficit') return isDeficit;

    // 4. У виробництві (Цех) — є чернетка СборкаЗапасов і замовлення активно виконується
    if (tab === 'in_production') {
      return !isDeficit;
    }

    return true;
  };

  const tabCounts = useMemo(() => {
    return {
      pending: orders.filter((o) => filterByTab(o, 'pending')).length,
      in_production: orders.filter((o) => filterByTab(o, 'in_production')).length,
      deficit: orders.filter((o) => filterByTab(o, 'deficit')).length,
      ready: orders.filter((o) => filterByTab(o, 'ready')).length,
    };
  }, [orders]);

  const pendingRequestsByTab = useMemo(() => {
    const isReq = (o: ProductionOrder) =>
      o.urgentRequest?.status === 'requested' || o.urgentRequest?.status === 'cancel_requested';
    return {
      pending: orders.filter((o) => filterByTab(o, 'pending') && isReq(o)).length,
      in_production: orders.filter((o) => filterByTab(o, 'in_production') && isReq(o)).length,
      deficit: orders.filter((o) => filterByTab(o, 'deficit') && isReq(o)).length,
      ready: orders.filter((o) => filterByTab(o, 'ready')).length,
    };
  }, [orders]);

  const [activeTab, setActiveTab] = useState<TabStatus>(() => {
    if (orders.some((o) => filterByTab(o, 'in_production'))) return 'in_production';
    if (orders.some((o) => filterByTab(o, 'pending'))) return 'pending';
    return 'in_production';
  });

  // Визначення маршруту для замовлення
  const getRouteForOrder = (order: ProductionOrder): ProductionRoute | null => {
    if (!order.products || order.products.length === 0) return null;
    return resolveProductRoute(
      order.products[0],
      techSettings,
      catalogItems,
      undefined,
      order.isRepair
    );
  };


  const [searchQuery, setSearchQuery] = useState('');
  const [quickSortMode, setQuickSortMode] = useState<'reglament' | 'ref_asc' | 'ref_desc'>('reglament');
  const [clusterSameFabric, setClusterSameFabric] = useState<boolean>(true);

  const [selectedOrderForSpec, setSelectedOrderForSpec] = useState<ProductionOrder | null>(null);
  const [rejectModalOrderId, setRejectModalOrderId] = useState<string | null>(null);
  const [rejectComment, setRejectComment] = useState('Стіл розкрою перевантажений, виконання у звичайному порядку');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const displayedOrders = useMemo(() => {
    let list = orders.filter((o) => filterByTab(o, activeTab));

    if (searchQuery.trim()) {
      list = list.filter((o) => matchesOrderSearch(o, searchQuery));
    }
    if (quickSortMode !== 'reglament') {
      const dir = quickSortMode === 'ref_asc' ? 'asc' : 'desc';
      list = [...list].sort((a, b) =>
        compareCustomerRefNumbers(a.customerRefNumber, b.customerRefNumber, dir)
      );
    }

    const urgentOrders: ProductionOrder[] = [];
    const urgentFabrics = new Set<string>();

    list.forEach((o) => {
      const isOrderUrgent = Boolean(
        o.isUrgent ||
        o.urgentRequest?.status === 'approved' ||
        o.urgentRequest?.status === 'cancel_requested'
      );

      if (isOrderUrgent) {
        urgentOrders.push(o);
        const attr = extractOrderSortAttributes(o);
        if (attr.fabricName) urgentFabrics.add(attr.fabricName.toLowerCase());
      }
    });

    const regularOrders = list.filter(
      (o) => !o.isUrgent && o.urgentRequest?.status !== 'approved' && o.urgentRequest?.status !== 'cancel_requested'
    );

    if (clusterSameFabric && urgentFabrics.size > 0) {
      const companionOrders: ProductionOrder[] = [];
      const otherOrders: ProductionOrder[] = [];

      regularOrders.forEach((o) => {
        const attr = extractOrderSortAttributes(o);
        if (urgentFabrics.has((attr.fabricName || '').toLowerCase())) {
          companionOrders.push(o);
        } else {
          otherOrders.push(o);
        }
      });

      return [...urgentOrders, ...companionOrders, ...otherOrders];
    }

    return [...urgentOrders, ...regularOrders];
  }, [orders, activeTab, searchQuery, clusterSameFabric, quickSortMode]);

  const handleApproveUrgency = async (orderId: string) => {
    setIsSubmitting(true);
    try {
      await api.decideUrgency(orderId, 'approved', 'Погоджено головним диспетчером');
      if (onRefreshOrders) onRefreshOrders();
    } catch (err: any) {
      alert(`Помилка погодження: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectModalOrderId) return;
    setIsSubmitting(true);
    try {
      await api.decideUrgency(rejectModalOrderId, 'rejected', rejectComment);
      setRejectModalOrderId(null);
      if (onRefreshOrders) onRefreshOrders();
    } catch (err: any) {
      alert(`Помилка відхилення: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmCancelUrgency = async (orderId: string) => {
    setIsSubmitting(true);
    try {
      await api.decideUrgency(orderId, 'none', 'Скасування підтверджено головним диспетчером');
      if (onRefreshOrders) onRefreshOrders();
    } catch (err: any) {
      alert(`Помилка підтвердження скасування: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRejectCancelUrgency = async (orderId: string) => {
    setIsSubmitting(true);
    try {
      await api.decideUrgency(orderId, 'approved', 'Відхилено цехом: розкрій уже розпочато, замовлення залишається терміновим');
      if (onRefreshOrders) onRefreshOrders();
    } catch (err: any) {
      alert(`Помилка: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Таби черги (4 базові розділи) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <button
          onClick={() => setActiveTab('pending')}
          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === 'pending'
              ? 'border-amber-500 bg-amber-950/40 text-amber-200 ring-2 ring-amber-500/20 shadow-lg'
              : pendingRequestsByTab.pending > 0
              ? 'border-red-500 bg-red-950/60 text-red-200 ring-2 ring-red-500/50 animate-pulse'
              : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700'
          }`}
        >
          <div className="text-[10px] font-bold uppercase tracking-wider flex items-center justify-between">
            <span>🟡 Очікують запуску</span>
            {pendingRequestsByTab.pending > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-red-600 text-white font-black text-[9px] animate-pulse">
                ⚡ {pendingRequestsByTab.pending}
              </span>
            )}
          </div>
          <div className="text-xl font-black mt-1 text-white">{tabCounts.pending}</div>
        </button>

        <button
          onClick={() => setActiveTab('in_production')}
          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === 'in_production'
              ? 'border-sky-500 bg-sky-950/40 text-sky-200 ring-2 ring-sky-500/20 shadow-lg'
              : pendingRequestsByTab.in_production > 0
              ? 'border-red-500 bg-red-950/60 text-red-200 ring-2 ring-red-500/50 animate-pulse'
              : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700'
          }`}
        >
          <div className="text-[10px] font-bold uppercase tracking-wider flex items-center justify-between">
            <span>⚙️ У виробництві (Цех)</span>
            {pendingRequestsByTab.in_production > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-red-600 text-white font-black text-[9px] animate-pulse">
                ⚡ {pendingRequestsByTab.in_production}
              </span>
            )}
          </div>
          <div className="text-xl font-black mt-1 text-white">{tabCounts.in_production}</div>
        </button>

        <button
          onClick={() => setActiveTab('deficit')}
          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === 'deficit'
              ? 'border-rose-500 bg-rose-950/40 text-rose-200 ring-2 ring-rose-500/20 shadow-lg'
              : pendingRequestsByTab.deficit > 0
              ? 'border-red-500 bg-red-950/60 text-red-200 ring-2 ring-red-500/50 animate-pulse'
              : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700'
          }`}
        >
          <div className="text-[10px] font-bold uppercase tracking-wider flex items-center justify-between">
            <span>⚠️ Дефіцит / Пауза</span>
            {pendingRequestsByTab.deficit > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-red-600 text-white font-black text-[9px] animate-pulse">
                ⚡ {pendingRequestsByTab.deficit}
              </span>
            )}
          </div>
          <div className="text-xl font-black mt-1 text-white">{tabCounts.deficit}</div>
        </button>

        <button
          onClick={() => setActiveTab('ready')}
          className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === 'ready'
              ? 'border-emerald-500 bg-emerald-950/40 text-emerald-200 ring-2 ring-emerald-500/20 shadow-lg'
              : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700'
          }`}
        >
          <div className="text-[10px] font-bold uppercase tracking-wider">✅ Готові</div>
          <div className="text-xl font-black mt-1 text-white">{tabCounts.ready}</div>
        </button>
      </div>

      {/* 2. Рядок пошуку */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-2xl border border-slate-800">
        <div className="w-full sm:w-80">
          <input
            type="text"
            placeholder="🔍 Пошук: № ЗК, № клієнта (4/26) або ПІБ..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500"
          />
        </div>

        <div className="flex items-center gap-3 justify-between sm:justify-end">
          <span className="text-xs text-slate-400 font-medium">
            Показано: <b className="text-white">{displayedOrders.length}</b>
          </span>
          <select
            value={quickSortMode}
            onChange={(e) => setQuickSortMode(e.target.value as any)}
            className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-amber-300 font-bold cursor-pointer focus:outline-none focus:border-amber-500"
            title="Швидке сортування черги"
          >
            <option value="reglament">⚙️ За регламентом</option>
            <option value="ref_asc">🏷️ № Покупця (1/26 ➔ 26/26)</option>
            <option value="ref_desc">🏷️ № Покупця (26/26 ➔ 1/26)</option>
          </select>

          {(activeTab === 'in_production' || activeTab === 'pending') && (
            <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-slate-300 bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800 hover:border-slate-700">
              <input
                type="checkbox"
                checked={clusterSameFabric}
                onChange={(e) => setClusterSameFabric(e.target.checked)}
                className="w-3.5 h-3.5 rounded text-amber-500 focus:ring-0 bg-slate-900 border-slate-700 cursor-pointer"
              />
              <span>🧵 Дорізати на рулоні</span>
            </label>
          )}
        </div>
      </div>

      {/* 3. Список замовлень (підтримує від 1 до 6 колонок у ряд через конструктор вигляду) */}
      {displayedOrders.length === 0 ? (
        <div className="p-12 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-500 text-sm">
          Замовлень у цій категорії немає
        </div>
      ) : (
        <div className="dunes-dynamic-cards-grid">
          {displayedOrders.map((order, idx) => {
            const isApprovedUrgent = Boolean(order.isUrgent || order.urgentRequest?.status === 'approved');
            const isCancelRequested = order.urgentRequest?.status === 'cancel_requested';
            const hasPendingRequest = order.urgentRequest?.status === 'requested';
            const attrs = extractOrderSortAttributes(order);
            const repairInfo = analyzeRepairOrder(order, techSettings, catalogItems);

            return (
              <div
                key={order.id}
                className={`p-3 rounded-xl border flex flex-col justify-between transition-all min-h-[110px] ${
                  isCancelRequested
                    ? 'border-purple-500 bg-purple-950/20 shadow-lg shadow-purple-950/30'
                    : hasPendingRequest
                    ? 'border-amber-500 bg-amber-950/20 shadow-lg shadow-amber-950/30 ring-2 ring-amber-500/40 animate-pulse'
                    : isApprovedUrgent
                    ? 'border-red-500/80 bg-red-950/20 shadow-lg shadow-red-950/20'
                    : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-[10px] text-amber-300 bg-slate-950 px-1.5 py-0.5 rounded border border-amber-500/30 font-bold">
                        #{idx + 1}
                      </span>
                      <span className="font-mono font-black text-sky-400 text-xs">
                        #{getPrimaryOrderNumber(order)}
                      </span>
                      {getSecondaryBasNumber(order) && (
                        <span
                          className="font-mono text-[10px] text-slate-400 bg-slate-950/80 px-1.5 py-0.5 rounded border border-slate-800"
                          title="Системний номер у БАС"
                        >
                          {getSecondaryBasNumber(order)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1">
                      {repairInfo.isRepair && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-500 text-slate-950">
                          🛠️ РЕМОНТ
                        </span>
                      )}
                      {isApprovedUrgent && !isCancelRequested && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-red-600 text-white animate-pulse">
                          ⚡ ТЕРМІНОВО
                        </span>
                      )}
                      {isCancelRequested && (
                        <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-purple-600 text-white animate-pulse">
                          ⏳ ВІДМІНА...
                        </span>
                      )}
                      <span className="text-[10px] text-slate-400 font-bold truncate max-w-[110px]">
                        {order.customerName || 'Покупець'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-1 text-xs mb-2">
                    <span className="px-1.5 py-0.5 bg-slate-950 border border-slate-800 rounded text-[11px] text-slate-300 font-mono truncate max-w-[180px]">
                      🧵 {attrs.fabricName || 'Тканина не вказана'}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {order.products.length} вир.
                    </span>
                  </div>

                  {/* ЖИВИЙ ІНДИКАТОР ВНУТРІШНЬОГО ЕТАПУ ТА МАРШРУТУ */}
                  {(() => {
                    const assignedRoute = getRouteForOrder(order);
                    const currentStatusText = order.status || 'В роботі';

                    return (
                      <div className="mb-2 p-1.5 bg-slate-950/90 rounded-lg border border-slate-800 text-[11px] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] text-slate-400 font-semibold">
                            {order.productionDocNumber
                              ? `📄 Виробництво #${order.productionDocNumber}:`
                              : 'Поточний стан:'}
                          </span>
                          <span className="font-mono font-bold text-sky-300">
                            {currentStatusText}
                          </span>
                        </div>

                        {/* Наскрізний трекер етапів (плиткою без скролбару) */}
                        {assignedRoute && assignedRoute.steps && assignedRoute.steps.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-850">
                            {assignedRoute.steps.map((step, sIdx) => {
                              const stepTitle = step.statusName || step.name;
                              const isStepDone = isRouteStepCompletedForOrder(order,assignedRoute,step);
                              const isStepActive =!isStepDone &&(currentStatusText.toLowerCase().includes(stepTitle.toLowerCase()) || (sIdx === 0 && order.hasProductionDoc && order.status !== 'Очікує матеріали'));

                              return (
                                <React.Fragment key={step.id || sIdx}>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold whitespace-nowrap border ${
                                      isStepDone
                                        ? 'bg-emerald-950/80 border-emerald-600 text-emerald-300'
                                        : isStepActive
                                        ? 'bg-sky-950 border-sky-400 text-sky-200 ring-1 ring-sky-400/50 animate-pulse'
                                        : 'bg-slate-900 border-slate-800 text-slate-500'
                                    }`}
                                    title={step.name}
                                  >
                                    {isStepDone ? '✓ ' : isStepActive ? '⚙️ ' : '⚪ '}
                                    {stepTitle}
                                  </span>
                                  {sIdx < assignedRoute.steps.length - 1 && (
                                    <span className="text-[9px] text-slate-600">➔</span>
                                  )}
                                </React.Fragment>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Дробовий статус матеріального покриття замовлення */}
                  {order.materialCoverage && (
                    <div className="mb-2">
                      {order.materialCoverage.missingItems === 0 ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-950/80 border border-emerald-700 text-emerald-300 font-mono font-bold text-[10px] block">
                          ✓ В цеху: {order.materialCoverage.inWorkshopItems}/{order.materialCoverage.totalItems} шт
                        </span>
                      ) : order.materialCoverage.hasPartialStock ? (
                        <span className="px-2 py-0.5 rounded bg-amber-950/80 border border-amber-500 text-amber-300 font-mono font-bold text-[10px] block">
                          ⚠️ В цеху: {order.materialCoverage.inWorkshopItems} з {order.materialCoverage.totalItems} ({order.materialCoverage.missingItems} дефіцит)
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-rose-950/80 border border-rose-700 text-rose-300 font-mono font-bold text-[10px] block">
                          ❌ Дефіцит: 0/{order.materialCoverage.totalItems} в цеху
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {hasPendingRequest && (
                  <div className="my-1.5 p-2 bg-amber-950/60 border border-amber-500/80 rounded-lg shadow-md">
                    <p className="text-[10px] text-amber-200 truncate">
                      Запит: <b>{order.urgentRequest?.requestedBy}</b> ({order.urgentRequest?.reason})
                    </p>
                    <div className="flex gap-1.5 mt-1.5">
                      <button
                        disabled={isSubmitting}
                        onClick={() => handleApproveUrgency(order.id)}
                        className="flex-1 py-1 bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold rounded cursor-pointer transition-colors"
                      >
                        ✅ Погодити ⚡
                      </button>
                      <button
                        disabled={isSubmitting}
                        onClick={() => setRejectModalOrderId(order.id)}
                        className="px-2 py-1 bg-slate-800 hover:bg-rose-900 text-rose-300 text-[10px] rounded cursor-pointer transition-colors"
                      >
                        ✕ Відхилити
                      </button>
                    </div>
                  </div>
                )}

                {isCancelRequested && (
                  <div className="my-1.5 p-2 bg-purple-950/70 border border-purple-500/80 rounded-lg shadow-md">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[10px] font-black text-purple-300 flex items-center gap-1">
                        ⚠️ ЗАПИТ НА СКАСУВАННЯ
                      </span>
                    </div>
                    <p className="text-[10px] text-purple-200 leading-tight">
                      Менеджер: <b>{order.urgentRequest?.requestedBy}</b> ({order.urgentRequest?.reason})
                    </p>
                    <div className="flex gap-1.5 mt-1.5">
                      <button
                        disabled={isSubmitting}
                        onClick={() => handleConfirmCancelUrgency(order.id)}
                        className="flex-1 py-1 bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold rounded cursor-pointer"
                      >
                        ✅ Зняти терміновість
                      </button>
                      <button
                        disabled={isSubmitting}
                        onClick={() => handleRejectCancelUrgency(order.id)}
                        className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] rounded cursor-pointer"
                      >
                        ✕ Залишити ⚡
                      </button>
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setSelectedOrderForSpec(order)}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <span>📋</span>
                      <span>Склад чернетки</span>
                    </button>

                    <button
                      onClick={() => onOpenChat(order)}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-semibold cursor-pointer"
                      title="Відкрити чат"
                    >
                      💬
                    </button>

                    {onViewHistory && (
                      <button
                        onClick={() => onViewHistory(order)}
                        className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 text-[10px] font-semibold cursor-pointer"
                        title="Історія замовлення"
                      >
                        📜
                      </button>
                    )}

                    {(activeTab === 'pending' || order.status === 'На паузі') && (
                      repairInfo.isRepair && activeTab === 'pending' ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={async () => {
                              setIsSubmitting(true);
                              try {
                                await api.launchOrdersBatch({
                                  orders: [
                                    {
                                      orderId: order.id,
                                      orderNumber: order.number,
                                      statusName: resolveOrderInitialRouteStatus(order, techSettings),
                                      initialFabricStatus: 'waiting_disassembly',
                                      isUrgent: false,
                                    },
                                  ],
                                  operator: 'Головний Диспетчер',
                                  productionWarehouse:
                                    localStorage.getItem('dunes_production_warehouse') || 'Виробництво',
                                });
                                if (onRefreshOrders) onRefreshOrders();
                              } catch (err: any) {
                                alert(`Помилка прийому ремонту: ${err.message || err}`);
                              } finally {
                                setIsSubmitting(false);
                              }
                            }}
                            className="px-2 py-1 rounded bg-amber-600 hover:bg-amber-500 text-slate-950 text-[10px] font-black shadow cursor-pointer flex items-center gap-1"
                            title="Підтвердити отримання виробу в цех та відправити майстру на розбірку"
                          >
                            <span>📥</span>
                            <span>На розбірку</span>
                          </button>

                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={async () => {
                              setIsSubmitting(true);
                              try {
                                await api.launchOrdersBatch({
                                  orders: [
                                    {
                                      orderId: order.id,
                                      orderNumber: order.number,
                                      statusName: resolveOrderInitialRouteStatus(order, techSettings),
                                      initialFabricStatus: 'waiting_disassembly',
                                      isUrgent: true,
                                    },
                                  ],
                                  operator: 'Головний Диспетчер',
                                  productionWarehouse:
                                    localStorage.getItem('dunes_production_warehouse') || 'Виробництво',
                                });
                                if (onRefreshOrders) onRefreshOrders();
                              } catch (err: any) {
                                alert(`Помилка прийому термінового ремонту: ${err.message || err}`);
                              } finally {
                                setIsSubmitting(false);
                              }
                            }}
                            className="px-2 py-1 rounded bg-red-600 hover:bg-red-500 text-white text-[10px] font-black shadow cursor-pointer flex items-center gap-0.5"
                            title="Прийняти як ТЕРМІНОВИЙ ремонт (позачерговий пріоритет)"
                          >
                            <span>⚡</span>
                            <span>Терміново</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onStatusChange(order.id, 'В розкрої')}
                          className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-black shadow cursor-pointer flex items-center gap-1"
                          title="Запустити замовлення в роботу на перший етап маршруту"
                        >
                          <span>🚀</span>
                          <span>В роботу</span>
                        </button>
                      )
                    )}

                    {order.isDuplicate && onCancelDuplicateInBas && (
                      <button
                        onClick={() => onCancelDuplicateInBas(order.id, order.number)}
                        className="px-1.5 py-0.5 rounded bg-rose-600/80 hover:bg-rose-500 text-white text-[9px] font-bold cursor-pointer"
                        title="Скасувати дубль"
                      >
                        Дубль ✕
                      </button>
                    )}
                  </div>

                  {/* Фінальне проведення випуску — централізовано через монітор закриття випуску */}
                  {order.status !== 'Готово' && areAllRouteStepsCompleted(order, techSettings) && (
                    <div className="my-2 pt-1 border-t border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => setSelectedOrderForSpec(order)}
                        className="w-full py-1.5 px-3 bg-slate-800 hover:bg-slate-750 text-emerald-400 border border-emerald-600/50 text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                        title="Перевірити готовність усіх виробів та провести випуск"
                      >
                        <span>📦</span>
                        <span>Звірити вироби та випуск ➔</span>
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => onMovePriority(order.id, 'up')}
                      className="px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-[10px] cursor-pointer"
                      title="Вгору"
                    >
                      ▲
                    </button>
                    <button
                      onClick={() => onMovePriority(order.id, 'down')}
                      className="px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-[10px] cursor-pointer"
                      title="Вниз"
                    >
                      ▼
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <OrderSpecificationDrawer
        order={selectedOrderForSpec}
        onClose={() => setSelectedOrderForSpec(null)}
        onOrderUpdated={onRefreshOrders}
      />

      {rejectModalOrderId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-sm w-full p-4 space-y-3">
            <h4 className="text-sm font-bold text-white">Причина відхилення запиту:</h4>
            <textarea
              value={rejectComment}
              onChange={(e) => setRejectComment(e.target.value)}
              rows={2}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2 text-xs text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setRejectModalOrderId(null)}
                className="px-3 py-1 bg-slate-800 text-slate-300 rounded-lg text-xs cursor-pointer"
              >
                Скасувати
              </button>
              <button
                onClick={handleConfirmReject}
                disabled={isSubmitting}
                className="px-3 py-1 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-bold cursor-pointer"
              >
                Зафіксувати
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DispatcherQueue;