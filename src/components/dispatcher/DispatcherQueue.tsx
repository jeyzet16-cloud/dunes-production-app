import React, { useState, useMemo, useEffect, useCallback } from 'react';
import type {
  ProductionOrder,
  UserRole,
  ProductionRoute,
  StockItem,
  LaunchScope,
} from '../../types/domain';
import { extractOrderSortAttributes } from '../../utils/orderQueueManager';
import {
  getPrimaryOrderNumber,
  getSecondaryBasNumber,
  compareCustomerRefNumbers,
  matchesOrderSearch,
} from '../../utils/orderNumberHelper';
import { OrderSpecificationDrawer } from './OrderSpecificationDrawer';
import { api } from '../../api/client';
import {
  getTechnologySettings,
  getCachedCatalogItems,
  getCachedCatalogGroups,
  getProductionWarehouseName,
  BAS_SETTINGS_UPDATED_EVENT,
  BAS_CATALOG_UPDATED_EVENT,
} from '../../utils/fabricParser';
import {
  analyzeRepairOrder,
  resolveProductRoute,
  isRouteStepCompletedForOrder,
  areAllRouteStepsCompleted,
  areStepDependenciesMet,
  resolveOrderInitialRouteStatus,
  formatOrderStatusLabel,
} from '../../utils/routeEngine';
import {
  DEFAULT_DISPATCHER_TAB_PERIODS,
  evaluateOrderStockStatus,
  matchesOrderPeriod,
  formatPeriodShortLabel,
  type DispatcherPeriodFilter,
  type DispatcherPeriodPreset,
  type DispatcherTabKey,
  type OrderStockStatusResult,
} from '../../utils/deficitControl';
import { useWorkstationUILayout } from '../../utils/uiLayoutManager';

type TabStatus = DispatcherTabKey;

interface DispatcherQueueProps {
  orders: ProductionOrder[];
  role: UserRole;
  employeeId?: string;
  onMovePriority: (orderId: string, direction: 'top' | 'up' | 'down') => void;
  onStatusChange: (orderId: string, newStatus: ProductionOrder['status']) => void;
  onToggleUrgent?: (orderId: string) => void;
  onOpenChat: (order: ProductionOrder) => void;
  onViewHistory?: (order: ProductionOrder) => void;
  onCancelDuplicateInBas?: (orderId: string, orderNumber: string) => void;
  onRefreshOrders?: () => void;
  onOpenActiveMaterials?: () => void;
  onLaunchBatch?: (
    selectedOrderIds: string[],
    scope: LaunchScope,
    shortages?: { fabricDeficit: boolean; profileDeficit: boolean }
  ) => Promise<void>;
}

export const DispatcherQueue: React.FC<DispatcherQueueProps> = ({
  orders,
  employeeId,
  onStatusChange,
  onOpenChat,
  onViewHistory,
  onCancelDuplicateInBas,
  onRefreshOrders,
  onOpenActiveMaterials,
  onLaunchBatch,
}) => {
  const { layout, updateLiveLayout } = useWorkstationUILayout('dispatcher', employeeId);

  const tabPeriods = useMemo<Record<TabStatus, DispatcherPeriodFilter>>(
    () => ({
      pending: layout.dispatcherTabPeriods?.pending || DEFAULT_DISPATCHER_TAB_PERIODS.pending,
      in_production:
        layout.dispatcherTabPeriods?.in_production || DEFAULT_DISPATCHER_TAB_PERIODS.in_production,
      deficit: layout.dispatcherTabPeriods?.deficit || DEFAULT_DISPATCHER_TAB_PERIODS.deficit,
      ready: layout.dispatcherTabPeriods?.ready || DEFAULT_DISPATCHER_TAB_PERIODS.ready,
    }),
    [layout.dispatcherTabPeriods]
  );

  const updateTabPeriod = (tab: TabStatus, nextFilter: DispatcherPeriodFilter) => {
    updateLiveLayout({
      dispatcherTabPeriods: {
        ...tabPeriods,
        [tab]: nextFilter,
      },
    });
  };

  // Налаштування маршрутів та каталогу для визначення етапів виробу (оновлюються з BAS)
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

  const techSettings = useMemo(() => getTechnologySettings(), [settingsVersion]);
  const catalogItems = useMemo(() => getCachedCatalogItems(), [catalogVersion]);
  const catalogGroups = useMemo(() => getCachedCatalogGroups(), [catalogVersion]);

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
      pending: orders.filter(
        (o) => filterByTab(o, 'pending') && matchesOrderPeriod(o, tabPeriods.pending, 'pending')
      ).length,
      in_production: orders.filter(
        (o) =>
          filterByTab(o, 'in_production') &&
          matchesOrderPeriod(o, tabPeriods.in_production, 'in_production')
      ).length,
      deficit: orders.filter(
        (o) => filterByTab(o, 'deficit') && matchesOrderPeriod(o, tabPeriods.deficit, 'deficit')
      ).length,
      ready: orders.filter(
        (o) => filterByTab(o, 'ready') && matchesOrderPeriod(o, tabPeriods.ready, 'ready')
      ).length,
    };
  }, [orders, tabPeriods]);

  const pendingRequestsByTab = useMemo(() => {
    const isReq = (o: ProductionOrder) =>
      o.urgentRequest?.status === 'requested' || o.urgentRequest?.status === 'cancel_requested';
    return {
      pending: orders.filter(
        (o) =>
          filterByTab(o, 'pending') &&
          matchesOrderPeriod(o, tabPeriods.pending, 'pending') &&
          isReq(o)
      ).length,
      in_production: orders.filter(
        (o) =>
          filterByTab(o, 'in_production') &&
          matchesOrderPeriod(o, tabPeriods.in_production, 'in_production') &&
          isReq(o)
      ).length,
      deficit: orders.filter(
        (o) =>
          filterByTab(o, 'deficit') &&
          matchesOrderPeriod(o, tabPeriods.deficit, 'deficit') &&
          isReq(o)
      ).length,
      ready: orders.filter(
        (o) => filterByTab(o, 'ready') && matchesOrderPeriod(o, tabPeriods.ready, 'ready')
      ).length,
    };
  }, [orders, tabPeriods]);

  const [activeTab, setActiveTab] = useState<TabStatus>(() => {
    if (orders.some((o) => filterByTab(o, 'in_production'))) return 'in_production';
    if (orders.some((o) => filterByTab(o, 'pending'))) return 'pending';
    return 'in_production';
  });

  // Залишки BAS для аналізу дефіцитної вкладки (оцінка готовності до запуску та зведена панель нестачі)
  const [deficitStock, setDeficitStock] = useState<StockItem[]>([]);
  const [isLoadingDeficitStock, setIsLoadingDeficitStock] = useState(false);
  const [deficitStockLoaded, setDeficitStockLoaded] = useState(false);

  const loadDeficitStock = useCallback(async () => {
    setIsLoadingDeficitStock(true);
    try {
      const data = await api.getStock();
      setDeficitStock(data || []);
      setDeficitStockLoaded(true);
    } catch (err) {
      console.error('Помилка завантаження залишків BAS для вкладки дефіциту:', err);
    } finally {
      setIsLoadingDeficitStock(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === 'deficit') {
      loadDeficitStock();
    }
  }, [activeTab, orders.length, loadDeficitStock]);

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

  const activePeriod = tabPeriods[activeTab];

  const displayedOrders = useMemo(() => {
    let list = orders.filter(
      (o) => filterByTab(o, activeTab) && matchesOrderPeriod(o, activePeriod, activeTab)
    );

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
  }, [orders, activeTab, activePeriod, searchQuery, clusterSameFabric, quickSortMode]);

  const deficitEvaluation = useMemo(() => {
    if (activeTab !== 'deficit' || !deficitStockLoaded) {
      return {
        statusMap: {} as Record<string, OrderStockStatusResult>,
        missingInShopList: [] as string[],
        missingEverywhereList: [] as string[],
        readyToLaunchCount: 0,
      };
    }
    const statusMap: Record<string, OrderStockStatusResult> = {};
    const transferSet = new Set<string>();
    const purchaseSet = new Set<string>();
    let readyToLaunchCount = 0;

    displayedOrders.forEach((ord) => {
      const evalRes = evaluateOrderStockStatus(
        ord,
        deficitStock,
        techSettings,
        catalogItems,
        catalogGroups
      );
      statusMap[ord.id] = evalRes;
      evalRes.missingInShopNames.forEach((n) => transferSet.add(n));
      evalRes.missingEverywhereNames.forEach((n) => purchaseSet.add(n));
      if (evalRes.status === 'in_shop') {
        readyToLaunchCount += 1;
      }
    });

    return {
      statusMap,
      missingInShopList: Array.from(transferSet),
      missingEverywhereList: Array.from(purchaseSet),
      readyToLaunchCount,
    };
  }, [activeTab, deficitStockLoaded, displayedOrders, deficitStock, techSettings, catalogItems, catalogGroups]);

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
          className={`min-h-[68px] p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === 'pending'
              ? 'border-amber-500 bg-amber-950/40 text-amber-200 ring-2 ring-amber-500/20 shadow-lg'
              : pendingRequestsByTab.pending > 0
              ? 'border-red-500 bg-red-950/60 text-red-200 ring-2 ring-red-500/50 animate-pulse'
              : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
          }`}
        >
          <div className="text-xs font-bold uppercase tracking-wider flex items-center justify-between gap-1">
            <span>🟡 Очікують запуску</span>
            {pendingRequestsByTab.pending > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-red-600 text-white font-black text-xs animate-pulse">
                ⚡ {pendingRequestsByTab.pending}
              </span>
            )}
          </div>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-2xl font-black text-white">{tabCounts.pending}</span>
            {tabPeriods.pending.preset !== 'all' && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950/80 border border-slate-700 text-amber-300">
                📅 {formatPeriodShortLabel(tabPeriods.pending)}
              </span>
            )}
          </div>
        </button>

        <button
          onClick={() => setActiveTab('in_production')}
          className={`min-h-[68px] p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === 'in_production'
              ? 'border-sky-500 bg-sky-950/40 text-sky-200 ring-2 ring-sky-500/20 shadow-lg'
              : pendingRequestsByTab.in_production > 0
              ? 'border-red-500 bg-red-950/60 text-red-200 ring-2 ring-red-500/50 animate-pulse'
              : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
          }`}
        >
          <div className="text-xs font-bold uppercase tracking-wider flex items-center justify-between gap-1">
            <span>⚙️ У виробництві (Цех)</span>
            {pendingRequestsByTab.in_production > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-red-600 text-white font-black text-xs animate-pulse">
                ⚡ {pendingRequestsByTab.in_production}
              </span>
            )}
          </div>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-2xl font-black text-white">{tabCounts.in_production}</span>
            {tabPeriods.in_production.preset !== 'all' && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950/80 border border-slate-700 text-sky-300">
                📅 {formatPeriodShortLabel(tabPeriods.in_production)}
              </span>
            )}
          </div>
        </button>

        <button
          onClick={() => setActiveTab('deficit')}
          className={`min-h-[68px] p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === 'deficit'
              ? 'border-rose-500 bg-rose-950/40 text-rose-200 ring-2 ring-rose-500/20 shadow-lg'
              : pendingRequestsByTab.deficit > 0
              ? 'border-red-500 bg-red-950/60 text-red-200 ring-2 ring-red-500/50 animate-pulse'
              : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
          }`}
        >
          <div className="text-xs font-bold uppercase tracking-wider flex items-center justify-between gap-1">
            <span>⚠️ Дефіцит / Пауза</span>
            {pendingRequestsByTab.deficit > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-red-600 text-white font-black text-xs animate-pulse">
                ⚡ {pendingRequestsByTab.deficit}
              </span>
            )}
          </div>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-2xl font-black text-white">{tabCounts.deficit}</span>
            {tabPeriods.deficit.preset !== 'all' && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950/80 border border-slate-700 text-rose-300">
                📅 {formatPeriodShortLabel(tabPeriods.deficit)}
              </span>
            )}
          </div>
        </button>

        <button
          onClick={() => setActiveTab('ready')}
          className={`min-h-[68px] p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === 'ready'
              ? 'border-emerald-500 bg-emerald-950/40 text-emerald-200 ring-2 ring-emerald-500/20 shadow-lg'
              : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
          }`}
        >
          <div className="text-xs font-bold uppercase tracking-wider">✅ Готові</div>
          <div className="flex items-baseline justify-between gap-2 mt-1">
            <span className="text-2xl font-black text-white">{tabCounts.ready}</span>
            {tabPeriods.ready.preset !== 'all' && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-950/80 border border-slate-700 text-emerald-300">
                📅 {formatPeriodShortLabel(tabPeriods.ready)}
              </span>
            )}
          </div>
        </button>
      </div>

      {/* 2. Рядок пошуку, сортування та періоду для активної вкладки */}
      <div className="space-y-2.5 bg-slate-900/60 p-3 rounded-2xl border border-slate-800">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="w-full sm:w-96">
            <input
              type="text"
              placeholder="🔍 Пошук: № ЗК, № клієнта (4/26) або ПІБ..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full min-h-[44px] bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 justify-between sm:justify-end">
            <span className="text-xs sm:text-sm text-slate-300 font-medium">
              Показано: <b className="text-white">{displayedOrders.length}</b>
            </span>
            <select
              value={quickSortMode}
              onChange={(e) => setQuickSortMode(e.target.value as any)}
              className="min-h-[44px] bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs sm:text-sm text-amber-300 font-bold cursor-pointer focus:outline-none focus:border-amber-500"
              title="Швидке сортування черги"
            >
              <option value="reglament">⚙️ За регламентом</option>
              <option value="ref_asc">🏷️ № Покупця (1/26 ➔ 26/26)</option>
              <option value="ref_desc">🏷️ № Покупця (26/26 ➔ 1/26)</option>
            </select>

            {(activeTab === 'in_production' || activeTab === 'pending') && (
              <label className="min-h-[44px] flex items-center gap-2.5 cursor-pointer select-none text-xs sm:text-sm text-slate-200 bg-slate-950 px-3.5 py-2 rounded-xl border border-slate-700 hover:border-slate-500">
                <input
                  type="checkbox"
                  checked={clusterSameFabric}
                  onChange={(e) => setClusterSameFabric(e.target.checked)}
                  className="w-5 h-5 rounded text-amber-500 focus:ring-0 bg-slate-900 border-slate-600 cursor-pointer shrink-0"
                />
                <span>🧵 Дорізати на рулоні</span>
              </label>
            )}
          </div>
        </div>

        {/* Регульований період відображення для обраної вкладки (синхронізується з BAS) */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-800/80">
          <span className="text-xs font-bold text-slate-400 mr-1">📅 Період вкладки:</span>
          {(
            [
              { id: 'today', label: 'Сьогодні' },
              { id: '3d', label: '3 дн.' },
              { id: '7d', label: '7 дн.' },
              { id: '14d', label: '14 дн.' },
              { id: '30d', label: '30 дн.' },
              { id: 'all', label: 'Весь час' },
              { id: 'custom', label: 'Період' },
            ] as Array<{ id: DispatcherPeriodPreset; label: string }>
          ).map((opt) => {
            const isActive = activePeriod.preset === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() =>
                  updateTabPeriod(
                    activeTab,
                    opt.id === 'custom'
                      ? {
                          preset: 'custom',
                          from: activePeriod.from || new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10),
                          to: activePeriod.to || new Date().toISOString().slice(0, 10),
                        }
                      : { preset: opt.id }
                  )
                }
                className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                  isActive
                    ? 'bg-sky-600 border-sky-400 text-white shadow'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                }`}
              >
                {opt.label}
              </button>
            );
          })}

          {activePeriod.preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-1.5 ml-1">
              <input
                type="date"
                value={activePeriod.from || ''}
                onChange={(e) =>
                  updateTabPeriod(activeTab, {
                    ...activePeriod,
                    preset: 'custom',
                    from: e.target.value || undefined,
                  })
                }
                className="min-h-[36px] bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-sky-300 font-mono focus:outline-none focus:border-sky-500"
              />
              <span className="text-slate-500 text-xs">—</span>
              <input
                type="date"
                value={activePeriod.to || ''}
                onChange={(e) =>
                  updateTabPeriod(activeTab, {
                    ...activePeriod,
                    preset: 'custom',
                    to: e.target.value || undefined,
                  })
                }
                className="min-h-[36px] bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-sky-300 font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
          )}
        </div>
      </div>

      {/* 2.5. Зведена панель нестачі матеріалів для вкладки «Дефіцит / Пауза» */}
      {activeTab === 'deficit' && displayedOrders.length > 0 && (
        <div className="p-3.5 rounded-2xl bg-rose-950/30 border border-rose-500/50 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-md">
          <div className="space-y-1.5 text-xs min-w-0">
            <div className="font-bold text-rose-200 flex items-center gap-2 flex-wrap">
              <span>📦 Зведення нестачі по вкладці «Дефіцит / Пауза» ({displayedOrders.length} зам.)</span>
              {isLoadingDeficitStock && (
                <span className="text-[11px] text-amber-300 animate-pulse">Оновлення залишків BAS...</span>
              )}
              {deficitEvaluation.readyToLaunchCount > 0 && (
                <span className="px-2 py-0.5 rounded-lg bg-emerald-950 border border-emerald-500/70 text-emerald-300 font-black text-[11px]">
                  ✅ Готові до запуску: {deficitEvaluation.readyToLaunchCount}
                </span>
              )}
            </div>

            {deficitStockLoaded && (
              <div className="space-y-1">
                {deficitEvaluation.missingInShopList.length > 0 && (
                  <div className="text-amber-200">
                    <b className="text-amber-300">🟡 На головному складі (перемістити в цех):</b>{' '}
                    {deficitEvaluation.missingInShopList.slice(0, 8).join(', ')}
                    {deficitEvaluation.missingInShopList.length > 8 &&
                      ` (+${deficitEvaluation.missingInShopList.length - 8})`}
                  </div>
                )}
                {deficitEvaluation.missingEverywhereList.length > 0 && (
                  <div className="text-rose-200">
                    <b className="text-rose-300">🔴 Немає на складах (закупівля):</b>{' '}
                    {deficitEvaluation.missingEverywhereList.slice(0, 8).join(', ')}
                    {deficitEvaluation.missingEverywhereList.length > 8 &&
                      ` (+${deficitEvaluation.missingEverywhereList.length - 8})`}
                  </div>
                )}
                {deficitEvaluation.missingInShopList.length === 0 &&
                  deficitEvaluation.missingEverywhereList.length === 0 && (
                    <div className="text-emerald-300 font-semibold">
                      ✅ Усі контрольовані матеріали для цих замовлень вже є в цеху — можна запускати в роботу.
                    </div>
                  )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadDeficitStock}
              disabled={isLoadingDeficitStock}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              🔄 Оновити залишки
            </button>
            {onOpenActiveMaterials && (
              <button
                type="button"
                onClick={onOpenActiveMaterials}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-black shadow cursor-pointer"
              >
                📊 Переміщення / Закупівля
              </button>
            )}
          </div>
        </div>
      )}

      {/* 3. Список замовлень (підтримує від 1 до 6 колонок у ряд через конструктор вигляду) */}
      {displayedOrders.length === 0 ? (
        <div className="p-12 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-400 text-sm">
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
            const currentStatusText = formatOrderStatusLabel(order.status || 'В роботі');
            const rawStatusLower = (order.status || '').toLowerCase().trim();
            const isOrderBlockedOrPaused =
              rawStatusLower === 'на паузі' ||
              rawStatusLower === 'на погодженні зміни' ||
              rawStatusLower === 'очікує матеріали' ||
              rawStatusLower.includes('дефіцит');

            return (
              <div
                key={order.id}
                className={`p-3.5 rounded-2xl border flex flex-col justify-between transition-all min-h-[130px] gap-2 ${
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
                  <div className="flex items-center justify-between gap-1.5 mb-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-xs text-amber-300 bg-slate-950 px-2 py-0.5 rounded border border-amber-500/30 font-bold">
                        #{idx + 1}
                      </span>
                      <span className="font-mono font-black text-sky-400 text-sm">
                        #{getPrimaryOrderNumber(order)}
                      </span>
                      {getSecondaryBasNumber(order) && (
                        <span
                          className="font-mono text-xs text-slate-400 bg-slate-950/80 px-2 py-0.5 rounded border border-slate-800"
                          title="Системний номер у БАС"
                        >
                          {getSecondaryBasNumber(order)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      {repairInfo.isRepair && (
                        <span className="px-2 py-0.5 rounded text-xs font-black bg-amber-500 text-slate-950">
                          🛠️ РЕМОНТ
                        </span>
                      )}
                      {isApprovedUrgent && !isCancelRequested && (
                        <span className="px-2 py-0.5 rounded text-xs font-black bg-red-600 text-white animate-pulse">
                          ⚡ ТЕРМІНОВО
                        </span>
                      )}
                      {isCancelRequested && (
                        <span className="px-2 py-0.5 rounded text-xs font-black bg-purple-600 text-white animate-pulse">
                          ⏳ ВІДМІНА...
                        </span>
                      )}
                      <span className="text-xs text-slate-300 font-bold truncate max-w-[140px]">
                        {order.customerName || 'Покупець'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs mb-2">
                    <span className="px-2 py-1 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 font-mono truncate max-w-[220px]">
                      🧵 {attrs.fabricName || 'Тканина не вказана'}
                    </span>
                    <span className="font-mono text-xs text-slate-300 shrink-0">
                      {order.products.length} вир.
                    </span>
                  </div>

                  {/* ЖИВИЙ ІНДИКАТОР ВНУТРІШНЬОГО ЕТАПУ ТА МАРШРУТУ */}
                  {(() => {
                    const assignedRoute = getRouteForOrder(order);

                    return (
                      <div className="mb-2.5 p-2.5 bg-slate-950/90 rounded-xl border border-slate-800 text-xs space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-slate-400 font-semibold">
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
                          <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-850">
                            {assignedRoute.steps.map((step, sIdx) => {
                              const stepTitle = step.statusName || step.name;
                              const isStepDone = isRouteStepCompletedForOrder(
                                order,
                                assignedRoute,
                                step,
                                techSettings
                              );
                              const depsMet = areStepDependenciesMet(
                                order,
                                assignedRoute,
                                step,
                                techSettings
                              ).ready;
                              const statusMatches = currentStatusText
                                .toLowerCase()
                                .includes(stepTitle.toLowerCase());
                              const isStepActive =
                                !isStepDone &&
                                !isOrderBlockedOrPaused &&
                                (statusMatches || (Boolean(order.hasProductionDoc) && depsMet));

                              return (
                                <React.Fragment key={step.id || sIdx}>
                                  <span
                                    className={`px-2 py-1 rounded-lg text-xs font-mono font-bold whitespace-nowrap border ${
                                      isStepDone
                                        ? 'bg-emerald-950/80 border-emerald-600 text-emerald-300'
                                        : isStepActive
                                        ? 'bg-sky-950 border-sky-400 text-sky-200 ring-1 ring-sky-400/50 animate-pulse'
                                        : 'bg-slate-900 border-slate-800 text-slate-400'
                                    }`}
                                    title={step.name}
                                  >
                                    {isStepDone ? '✓ ' : isStepActive ? '⚙️ ' : '⚪ '}
                                    {stepTitle}
                                  </span>
                                  {sIdx < assignedRoute.steps.length - 1 && (
                                    <span className="text-xs text-slate-500">➔</span>
                                  )}
                                </React.Fragment>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {hasPendingRequest && (
                  <div className="p-2.5 bg-amber-950/60 border border-amber-500/80 rounded-xl shadow-md">
                    <p className="text-xs text-amber-200 truncate">
                      Запит: <b>{order.urgentRequest?.requestedBy}</b> ({order.urgentRequest?.reason})
                    </p>
                    <div className="flex gap-2 mt-2">
                      <button
                        disabled={isSubmitting}
                        onClick={() => handleApproveUrgency(order.id)}
                        className="flex-1 min-h-[42px] py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl cursor-pointer transition-colors"
                      >
                        ✅ Погодити ⚡
                      </button>
                      <button
                        disabled={isSubmitting}
                        onClick={() => setRejectModalOrderId(order.id)}
                        className="min-h-[42px] px-3 py-1.5 bg-slate-800 hover:bg-rose-900 text-rose-200 text-xs font-bold rounded-xl cursor-pointer transition-colors"
                      >
                        ✕ Відхилити
                      </button>
                    </div>
                  </div>
                )}

                {isCancelRequested && (
                  <div className="p-2.5 bg-purple-950/70 border border-purple-500/80 rounded-xl shadow-md">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-black text-purple-300 flex items-center gap-1">
                        ⚠️ ЗАПИТ НА СКАСУВАННЯ
                      </span>
                    </div>
                    <p className="text-xs text-purple-200 leading-snug">
                      Менеджер: <b>{order.urgentRequest?.requestedBy}</b> ({order.urgentRequest?.reason})
                    </p>
                    <div className="flex gap-2 mt-2">
                      <button
                        disabled={isSubmitting}
                        onClick={() => handleConfirmCancelUrgency(order.id)}
                        className="flex-1 min-h-[42px] py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl cursor-pointer"
                      >
                        ✅ Зняти терміновість
                      </button>
                      <button
                        disabled={isSubmitting}
                        onClick={() => handleRejectCancelUrgency(order.id)}
                        className="min-h-[42px] px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl cursor-pointer"
                      >
                        ✕ Залишити ⚡
                      </button>
                    </div>
                  </div>
                )}

                <div className="pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => setSelectedOrderForSpec(order)}
                      className="min-h-[42px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>📋</span>
                      <span>Склад чернетки</span>
                    </button>

                    <button
                      onClick={() => onOpenChat(order)}
                      className="min-w-[42px] min-h-[42px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold cursor-pointer flex items-center justify-center"
                      title="Відкрити чат"
                    >
                      💬
                    </button>

                    {onViewHistory && (
                      <button
                        onClick={() => onViewHistory(order)}
                        className="min-w-[42px] min-h-[42px] rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-sm font-semibold cursor-pointer flex items-center justify-center"
                        title="Історія замовлення"
                      >
                        📜
                      </button>
                    )}

                    {(activeTab === 'pending' || order.status === 'На паузі') && (
                      repairInfo.isRepair && activeTab === 'pending' ? (
                        <div className="flex flex-wrap items-center gap-1.5">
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
                                  productionWarehouse: getProductionWarehouseName(techSettings),
                                });
                                if (onRefreshOrders) onRefreshOrders();
                              } catch (err: any) {
                                alert(`Помилка прийому ремонту: ${err.message || err}`);
                              } finally {
                                setIsSubmitting(false);
                              }
                            }}
                            className="min-h-[42px] px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 text-xs font-black shadow cursor-pointer flex items-center gap-1"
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
                                  productionWarehouse: getProductionWarehouseName(techSettings),
                                });
                                if (onRefreshOrders) onRefreshOrders();
                              } catch (err: any) {
                                alert(`Помилка прийому термінового ремонту: ${err.message || err}`);
                              } finally {
                                setIsSubmitting(false);
                              }
                            }}
                            className="min-h-[42px] px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-black shadow cursor-pointer flex items-center gap-1"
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
                          className="min-h-[42px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow cursor-pointer flex items-center gap-1.5"
                          title="Запустити замовлення в роботу на перший етап маршруту"
                        >
                          <span>🚀</span>
                          <span>В роботу</span>
                        </button>
                      )
                    )}

                    {activeTab === 'deficit' &&
                      order.status !== 'На паузі' &&
                      deficitStockLoaded &&
                      deficitEvaluation.statusMap[order.id]?.status === 'in_shop' && (
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={async () => {
                            setIsSubmitting(true);
                            try {
                              if (onLaunchBatch) {
                                await onLaunchBatch([order.id], 'all', {
                                  fabricDeficit: false,
                                  profileDeficit: false,
                                });
                              } else {
                                onStatusChange(order.id, 'В розкрої');
                              }
                            } catch (err: any) {
                              alert(`Помилка запуску в роботу: ${err?.message || err}`);
                            } finally {
                              setIsSubmitting(false);
                            }
                          }}
                          className="min-h-[42px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-black shadow cursor-pointer flex items-center gap-1.5"
                          title="Усі контрольовані матеріали вже є в цеху — запустити замовлення в роботу"
                        >
                          <span>✅</span>
                          <span>Матеріал є — у роботу</span>
                        </button>
                      )}

                    {order.isDuplicate && onCancelDuplicateInBas && (
                      <button
                        onClick={() => onCancelDuplicateInBas(order.id, order.number)}
                        className="min-h-[42px] px-3 py-1.5 rounded-xl bg-rose-600/80 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                        title="Скасувати дубль"
                      >
                        Дубль ✕
                      </button>
                    )}
                  </div>

                  {/* Фінальне проведення випуску — централізовано через монітор закриття випуску */}
                  {order.status !== 'Готово' && areAllRouteStepsCompleted(order, techSettings) && (
                    <div className="w-full pt-1.5 border-t border-slate-800/80">
                      <button
                        type="button"
                        onClick={() => setSelectedOrderForSpec(order)}
                        className="w-full min-h-[44px] py-2 px-3 bg-slate-800 hover:bg-slate-700 text-emerald-400 border border-emerald-600/50 text-xs sm:text-sm font-bold rounded-xl flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                        title="Перевірити готовність усіх виробів та провести випуск"
                      >
                        <span>📦</span>
                        <span>Звірити вироби та випуск ➔</span>
                      </button>
                    </div>
                  )}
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
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2 text-xs sm:text-sm text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setRejectModalOrderId(null)}
                className="min-h-[42px] px-4 py-1.5 bg-slate-800 text-slate-200 rounded-xl text-xs font-bold cursor-pointer"
              >
                Скасувати
              </button>
              <button
                onClick={handleConfirmReject}
                disabled={isSubmitting}
                className="min-h-[42px] px-4 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-bold cursor-pointer"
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