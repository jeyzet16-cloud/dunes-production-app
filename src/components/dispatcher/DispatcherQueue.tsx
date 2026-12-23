import React, { useState, useMemo, useEffect, useCallback } from 'react';
import type {
  ProductionOrder,
  UserRole,
  ProductionRoute,
  RouteStepConfig,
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
import { DeficitMaterialsBreakdownPanel } from './DeficitMaterialsBreakdownPanel';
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
  buildDeficitMaterialsBreakdown,
  matchesOrderPeriod,
  formatPeriodShortLabel,
  formatDisplayDate,
  formatDurationBetween,
  type DispatcherPeriodFilter,
  type DispatcherPeriodPreset,
  type DispatcherTabKey,
  type OrderStockStatusResult,
} from '../../utils/deficitControl';
import { useWorkstationUILayout } from '../../utils/uiLayoutManager';

type TabStatus = DispatcherTabKey;

const UNASSIGNED_ROUTE_KEY = '__unassigned__';
const READY_TO_CLOSE_STAGE_KEY = '__ready_to_close__';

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

const getOrderCurtainsCount = (order: ProductionOrder): number =>
  (order.products || []).reduce((sum, p) => sum + Math.max(1, p.quantity || 1), 0);

const getRouteOrderedSteps = (route: ProductionRoute | null): RouteStepConfig[] => {
  if (!route || !Array.isArray(route.steps)) return [];
  return [...route.steps].sort((a, b) => a.stepNumber - b.stepNumber);
};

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

  // Налаштування маршрутів та каталогу для визначення реальних маршрутів і етапів (оновлюються з BAS)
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

  const prodWhName = getProductionWarehouseName(techSettings) || 'Виробництво';

  // 4 взаємовиключні категорії на основі наявності чернетки документа «Виробництво» (СборкаЗапасов)
  const filterByTab = (o: ProductionOrder, tab: TabStatus): boolean => {
    const raw = (o.status || '').toLowerCase().trim();

    const isReady =
      Boolean(o.isProductionPosted) ||
      raw === 'готово' ||
      raw === 'виконано' ||
      raw === 'выполнен';

    if (tab === 'ready') return isReady;
    if (isReady) return false;

    const isPendingLaunch =
      o.hasProductionDoc === false ||
      (o.hasProductionDoc === undefined &&
        (raw === 'очікує запуску' ||
          raw === 'нове' ||
          raw === 'новий' ||
          raw === 'новый' ||
          raw === 'в черзі'));

    if (tab === 'pending') return isPendingLaunch;
    if (isPendingLaunch) return false;

    const isDeficit =
      raw === 'на паузі' ||
      raw === 'на погодженні зміни' ||
      raw === 'очікує матеріали' ||
      raw.includes('дефіцит') ||
      o.fabricStatus === 'waiting_stock' ||
      Boolean(o.urgentRequest?.reason && o.urgentRequest.reason.includes('Дефіцит'));

    if (tab === 'deficit') return isDeficit;

    if (tab === 'in_production') return !isDeficit;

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

  // Режими відображення для кожної вкладки
  const [viewMode, setViewMode] = useState<'cards' | 'list'>('cards');
  const [selectedRouteFilter, setSelectedRouteFilter] = useState<string>('all');
  const [groupByRouteInProd, setGroupByRouteInProd] = useState<boolean>(true);
  const [selectedStageByRoute, setSelectedStageByRoute] = useState<Record<string, string>>({});
  const [deficitViewMode, setDeficitViewMode] = useState<'by_material' | 'by_order'>('by_material');

  useEffect(() => {
    setSelectedRouteFilter('all');
    setSelectedStageByRoute({});
  }, [activeTab]);

  // Залишки BAS для аналізу дефіцитної вкладки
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

  // Визначення реального маршруту з налаштувань techSettings.routes
  const getRouteForOrder = useCallback(
    (order: ProductionOrder): ProductionRoute | null => {
      if (!order.products || order.products.length === 0) return null;
      return resolveProductRoute(
        order.products[0],
        techSettings,
        catalogItems,
        catalogGroups,
        order.isRepair
      );
    },
    [techSettings, catalogItems, catalogGroups]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [quickSortMode, setQuickSortMode] = useState<'reglament' | 'ref_asc' | 'ref_desc'>('reglament');
  const [clusterSameFabric, setClusterSameFabric] = useState<boolean>(true);

  const [selectedOrderForSpec, setSelectedOrderForSpec] = useState<ProductionOrder | null>(null);
  const [rejectModalOrderId, setRejectModalOrderId] = useState<string | null>(null);
  const [rejectComment, setRejectComment] = useState(
    'Стіл розкрою перевантажений, виконання у звичайному порядку'
  );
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
      (o) =>
        !o.isUrgent &&
        o.urgentRequest?.status !== 'approved' &&
        o.urgentRequest?.status !== 'cancel_requested'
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

  // Карта реальних маршрутів для поточних замовлень вкладки (тільки з techSettings.routes)
  const orderRouteMap = useMemo(() => {
    const map: Record<string, ProductionRoute | null> = {};
    displayedOrders.forEach((o) => {
      map[o.id] = getRouteForOrder(o);
    });
    return map;
  }, [displayedOrders, getRouteForOrder]);

  // Порядок маршрутів строго відповідає порядку в налаштуваннях techSettings.routes
  const routeOrderIndex = useMemo(() => {
    const idxMap = new Map<string, number>();
    (techSettings.routes || []).forEach((r, idx) => idxMap.set(r.id, idx));
    return idxMap;
  }, [techSettings.routes]);

  // Динамічний список реальних маршрутів, присутніх у поточній вкладці
  const routeFilterSummary = useMemo(() => {
    const groups = new Map<
      string,
      { routeKey: string; routeName: string; route: ProductionRoute | null; count: number; curtains: number }
    >();

    displayedOrders.forEach((o) => {
      const route = orderRouteMap[o.id] || null;
      const routeKey = route?.id || UNASSIGNED_ROUTE_KEY;
      const routeName = route?.name || 'Без маршруту';
      const cur = groups.get(routeKey) || {
        routeKey,
        routeName,
        route,
        count: 0,
        curtains: 0,
      };
      cur.count += 1;
      cur.curtains += getOrderCurtainsCount(o);
      groups.set(routeKey, cur);
    });

    return Array.from(groups.values()).sort((a, b) => {
      const ia = a.routeKey === UNASSIGNED_ROUTE_KEY ? 9999 : routeOrderIndex.get(a.routeKey) ?? 5000;
      const ib = b.routeKey === UNASSIGNED_ROUTE_KEY ? 9999 : routeOrderIndex.get(b.routeKey) ?? 5000;
      if (ia !== ib) return ia - ib;
      return a.routeName.localeCompare(b.routeName, 'uk');
    });
  }, [displayedOrders, orderRouteMap, routeOrderIndex]);

  const routeFilteredOrders = useMemo(() => {
    if (selectedRouteFilter === 'all') return displayedOrders;
    return displayedOrders.filter((o) => {
      const route = orderRouteMap[o.id];
      const key = route?.id || UNASSIGNED_ROUTE_KEY;
      return key === selectedRouteFilter;
    });
  }, [displayedOrders, selectedRouteFilter, orderRouteMap]);

  // Аналіз етапів для вкладки «У виробництві (Цех)» (тільки реальні route.steps)
  const resolveOrderStageState = useCallback(
    (order: ProductionOrder, route: ProductionRoute | null) => {
      const orderedSteps = getRouteOrderedSteps(route);
      const currentStatusText = formatOrderStatusLabel(order.status || 'В роботі');
      const rawStatusLower = (order.status || '').toLowerCase().trim();
      const isBlockedOrPaused =
        rawStatusLower === 'на паузі' ||
        rawStatusLower === 'на погодженні зміни' ||
        rawStatusLower === 'очікує матеріали' ||
        rawStatusLower.includes('дефіцит');

      const allDone =
        orderedSteps.length > 0 && areAllRouteStepsCompleted(order, techSettings);

      const stepStatuses = orderedSteps.map((step) => {
        const stepTitle = step.statusName || step.name;
        const isDone = route
          ? isRouteStepCompletedForOrder(order, route, step, techSettings)
          : false;
        const depsMet = route
          ? areStepDependenciesMet(order, route, step, techSettings).ready
          : false;
        const statusMatches = currentStatusText
          .toLowerCase()
          .includes(stepTitle.toLowerCase());
        const isActive =
          !isDone &&
          !isBlockedOrPaused &&
          (statusMatches || (Boolean(order.hasProductionDoc) && depsMet));

        return {
          step,
          stepTitle,
          isDone,
          isActive,
        };
      });

      const doneCount = stepStatuses.filter((s) => s.isDone).length;
      const activeStepIds = stepStatuses
        .filter((s) => s.isActive)
        .map((s) => s.step.id);

      // Якщо жоден етап не спрацював як активний, але не все виконано — відносимо до першого невиконаного
      if (!allDone && activeStepIds.length === 0) {
        const firstUndone = stepStatuses.find((s) => !s.isDone);
        if (firstUndone) activeStepIds.push(firstUndone.step.id);
      }

      return {
        orderedSteps,
        stepStatuses,
        doneCount,
        totalSteps: orderedSteps.length,
        allDone,
        activeStepIds,
        currentStatusText,
      };
    },
    [techSettings]
  );

  // Згруповані по реальних маршрутах секції для вкладки «У виробництві»
  const inProductionRouteGroups = useMemo(() => {
    if (activeTab !== 'in_production') return [];
    const map = new Map<
      string,
      {
        routeKey: string;
        routeName: string;
        route: ProductionRoute | null;
        orderedSteps: RouteStepConfig[];
        orders: ProductionOrder[];
        totalCurtains: number;
        stageCounts: Record<string, number>;
        readyToCloseCount: number;
      }
    >();

    routeFilteredOrders.forEach((order) => {
      const route = orderRouteMap[order.id] || null;
      const routeKey = route?.id || UNASSIGNED_ROUTE_KEY;
      const routeName = route?.name || 'Без маршруту';
      const orderedSteps = getRouteOrderedSteps(route);

      let grp = map.get(routeKey);
      if (!grp) {
        const initialCounts: Record<string, number> = {};
        orderedSteps.forEach((s) => {
          initialCounts[s.id] = 0;
        });
        grp = {
          routeKey,
          routeName,
          route,
          orderedSteps,
          orders: [],
          totalCurtains: 0,
          stageCounts: initialCounts,
          readyToCloseCount: 0,
        };
        map.set(routeKey, grp);
      }

      grp.orders.push(order);
      grp.totalCurtains += getOrderCurtainsCount(order);

      const stInfo = resolveOrderStageState(order, route);
      if (stInfo.allDone) {
        grp.readyToCloseCount += 1;
      } else {
        stInfo.activeStepIds.forEach((stepId) => {
          grp!.stageCounts[stepId] = (grp!.stageCounts[stepId] || 0) + 1;
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => {
      const ia = a.routeKey === UNASSIGNED_ROUTE_KEY ? 9999 : routeOrderIndex.get(a.routeKey) ?? 5000;
      const ib = b.routeKey === UNASSIGNED_ROUTE_KEY ? 9999 : routeOrderIndex.get(b.routeKey) ?? 5000;
      if (ia !== ib) return ia - ib;
      return a.routeName.localeCompare(b.routeName, 'uk');
    });
  }, [activeTab, routeFilteredOrders, orderRouteMap, resolveOrderStageState, routeOrderIndex]);

  const totalReadyToCloseInProd = useMemo(() => {
    if (activeTab !== 'in_production') return 0;
    return displayedOrders.filter((o) => {
      const r = orderRouteMap[o.id] || null;
      return resolveOrderStageState(o, r).allDone;
    }).length;
  }, [activeTab, displayedOrders, orderRouteMap, resolveOrderStageState]);

  // Оцінка дефіциту для вкладки «Дефіцит / Пауза» (обидва режими: по матеріалах і по замовленнях)
  const deficitEvaluation = useMemo(() => {
    if (activeTab !== 'deficit' || !deficitStockLoaded) {
      return {
        statusMap: {} as Record<string, OrderStockStatusResult>,
        breakdownItems: [] as ReturnType<typeof buildDeficitMaterialsBreakdown>,
        readyToLaunchCount: 0,
        pausedWithoutDeficitCount: 0,
      };
    }

    const statusMap: Record<string, OrderStockStatusResult> = {};
    let readyToLaunchCount = 0;
    let pausedWithoutDeficitCount = 0;

    displayedOrders.forEach((ord) => {
      const evalRes = evaluateOrderStockStatus(
        ord,
        deficitStock,
        techSettings,
        catalogItems,
        catalogGroups
      );
      statusMap[ord.id] = evalRes;

      const rawSt = (ord.status || '').toLowerCase().trim();
      const isPausedOrChange =
        rawSt === 'на паузі' || rawSt === 'на погодженні зміни';

      if (evalRes.status === 'in_shop') {
        if (isPausedOrChange) {
          pausedWithoutDeficitCount += 1;
        } else {
          readyToLaunchCount += 1;
        }
      }
    });

    const breakdownItems = buildDeficitMaterialsBreakdown(
      displayedOrders,
      deficitStock,
      techSettings,
      catalogItems,
      catalogGroups
    );

    return {
      statusMap,
      breakdownItems,
      readyToLaunchCount,
      pausedWithoutDeficitCount,
    };
  }, [
    activeTab,
    deficitStockLoaded,
    displayedOrders,
    deficitStock,
    techSettings,
    catalogItems,
    catalogGroups,
  ]);

  const totalDisplayedCurtains = useMemo(
    () => displayedOrders.reduce((acc, o) => acc + getOrderCurtainsCount(o), 0),
    [displayedOrders]
  );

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
      await api.decideUrgency(
        orderId,
        'approved',
        'Відхилено цехом: розкрій уже розпочато, замовлення залишається терміновим'
      );
      if (onRefreshOrders) onRefreshOrders();
    } catch (err: any) {
      alert(`Помилка: ${err.message}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLaunchRepair = async (order: ProductionOrder, isUrgent: boolean) => {
    setIsSubmitting(true);
    try {
      await api.launchOrdersBatch({
        orders: [
          {
            orderId: order.id,
            orderNumber: order.number,
            statusName: resolveOrderInitialRouteStatus(order, techSettings),
            initialFabricStatus: 'waiting_disassembly',
            isUrgent,
          },
        ],
        operator: 'Головний Диспетчер',
        productionWarehouse: prodWhName,
      });
      if (onRefreshOrders) onRefreshOrders();
    } catch (err: any) {
      alert(`Помилка прийому ремонту: ${err.message || err}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLaunchReadyFromDeficit = async (order: ProductionOrder) => {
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
  };

  const renderUrgencyBoxes = (order: ProductionOrder) => {
    const hasPendingRequest = order.urgentRequest?.status === 'requested';
    const isCancelRequested = order.urgentRequest?.status === 'cancel_requested';

    return (
      <>
        {hasPendingRequest && (
          <div className="p-2.5 bg-amber-950/60 border border-amber-500/80 rounded-xl shadow-md">
            <p className="text-xs text-amber-200 truncate">
              Запит: <b>{order.urgentRequest?.requestedBy}</b> ({order.urgentRequest?.reason})
            </p>
            <div className="flex gap-2 mt-2">
              <button
                disabled={isSubmitting}
                onClick={() => handleApproveUrgency(order.id)}
                className="flex-1 min-h-[40px] py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl cursor-pointer transition-colors"
              >
                ✅ Погодити ⚡
              </button>
              <button
                disabled={isSubmitting}
                onClick={() => setRejectModalOrderId(order.id)}
                className="min-h-[40px] px-3 py-1.5 bg-slate-800 hover:bg-rose-900 text-rose-200 text-xs font-bold rounded-xl cursor-pointer transition-colors"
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
                className="flex-1 min-h-[40px] py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl cursor-pointer"
              >
                ✅ Зняти терміновість
              </button>
              <button
                disabled={isSubmitting}
                onClick={() => handleRejectCancelUrgency(order.id)}
                className="min-h-[40px] px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl cursor-pointer"
              >
                ✕ Залишити ⚡
              </button>
            </div>
          </div>
        )}
      </>
    );
  };

  const getCardContainerClass = (
    order: ProductionOrder,
    extraHighlightClass = ''
  ): string => {
    const isApprovedUrgent = Boolean(
      order.isUrgent || order.urgentRequest?.status === 'approved'
    );
    const isCancelRequested = order.urgentRequest?.status === 'cancel_requested';
    const hasPendingRequest = order.urgentRequest?.status === 'requested';

    if (isCancelRequested) {
      return 'border-purple-500 bg-purple-950/20 shadow-lg shadow-purple-950/30';
    }
    if (hasPendingRequest) {
      return 'border-amber-500 bg-amber-950/20 shadow-lg shadow-amber-950/30 ring-2 ring-amber-500/40 animate-pulse';
    }
    if (isApprovedUrgent) {
      return 'border-red-500/80 bg-red-950/20 shadow-lg shadow-red-950/20';
    }
    return extraHighlightClass || 'bg-slate-900/70 border-slate-800 hover:border-slate-700';
  };

  const renderCardHeader = (
    order: ProductionOrder,
    rankIdx: number | null,
    isRepair: boolean
  ) => {
    const isApprovedUrgent = Boolean(
      order.isUrgent || order.urgentRequest?.status === 'approved'
    );
    const isCancelRequested = order.urgentRequest?.status === 'cancel_requested';

    return (
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {rankIdx !== null && (
            <span className="font-mono text-xs text-amber-300 bg-slate-950 px-2 py-0.5 rounded border border-amber-500/30 font-bold">
              #{rankIdx + 1}
            </span>
          )}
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

        <div className="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
          {isRepair && (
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
          <span className="text-xs text-slate-200 font-bold truncate max-w-[150px]">
            {order.customerName || 'Покупець'}
          </span>
        </div>
      </div>
    );
  };

  // Картка для вкладки «У виробництві (Цех)» (із живим трекером реальних етапів)
  const renderInProductionCard = (order: ProductionOrder, idx: number) => {
    const route = orderRouteMap[order.id] || null;
    const attrs = extractOrderSortAttributes(order);
    const repairInfo = analyzeRepairOrder(order, techSettings, catalogItems);
    const stageState = resolveOrderStageState(order, route);
    const curtainsCount = getOrderCurtainsCount(order);

    return (
      <div
        key={order.id}
        className={`p-3.5 rounded-2xl border flex flex-col justify-between transition-all gap-2.5 ${getCardContainerClass(
          order,
          stageState.allDone
            ? 'bg-emerald-950/20 border-emerald-500/70 ring-1 ring-emerald-500/30 shadow-lg'
            : ''
        )}`}
      >
        <div className="space-y-2">
          {renderCardHeader(order, idx, repairInfo.isRepair)}

          <div className="flex items-center justify-between gap-2 text-xs flex-wrap">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              {route && (
                <span className="px-2 py-0.5 rounded-lg bg-sky-950/80 border border-sky-700/60 text-sky-300 font-bold text-[11px]">
                  🔀 {route.name}
                </span>
              )}
              <span className="px-2 py-0.5 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 font-mono truncate max-w-[180px]">
                🧵 {attrs.fabricName || 'Без тканини'}
              </span>
            </div>
            <span className="font-mono text-xs text-slate-300 shrink-0 font-bold">
              {curtainsCount} шт
            </span>
          </div>

          {/* Живий трекер реальних етапів маршруту з налаштувань */}
          <div className="p-2.5 bg-slate-950/90 rounded-xl border border-slate-800 text-xs space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs text-slate-400 font-semibold">
                {order.productionDocNumber
                  ? `📄 Виробництво #${order.productionDocNumber}`
                  : 'Поточний етап:'}
              </span>
              <div className="flex items-center gap-1.5">
                {stageState.totalSteps > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono text-[11px] font-black border ${
                      stageState.allDone
                        ? 'bg-emerald-950 border-emerald-500 text-emerald-300'
                        : 'bg-slate-900 border-slate-700 text-slate-300'
                    }`}
                  >
                    {stageState.doneCount}/{stageState.totalSteps}
                  </span>
                )}
                <span className="font-mono font-bold text-sky-300">
                  {stageState.currentStatusText}
                </span>
              </div>
            </div>

            {stageState.stepStatuses.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-800/70">
                {stageState.stepStatuses.map((st, sIdx) => (
                  <React.Fragment key={st.step.id || sIdx}>
                    <span
                      className={`px-2 py-1 rounded-lg text-xs font-mono font-bold whitespace-nowrap border ${
                        st.isDone
                          ? 'bg-emerald-950/80 border-emerald-600 text-emerald-300'
                          : st.isActive
                          ? 'bg-sky-950 border-sky-400 text-sky-200 ring-1 ring-sky-400/50 animate-pulse'
                          : 'bg-slate-900 border-slate-800 text-slate-400'
                      }`}
                      title={st.step.name}
                    >
                      {st.isDone ? '✓ ' : st.isActive ? '⚙️ ' : '⚪ '}
                      {st.stepTitle}
                    </span>
                    {sIdx < stageState.stepStatuses.length - 1 && (
                      <span className="text-xs text-slate-600">➔</span>
                    )}
                  </React.Fragment>
                ))}
              </div>
            )}
          </div>
        </div>

        {renderUrgencyBoxes(order)}

        <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => setSelectedOrderForSpec(order)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <span>📋</span>
              <span>Склад</span>
            </button>
            <button
              onClick={() => onOpenChat(order)}
              className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold cursor-pointer flex items-center justify-center"
              title="Відкрити чат"
            >
              💬
            </button>
            {onViewHistory && (
              <button
                onClick={() => onViewHistory(order)}
                className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-sm font-semibold cursor-pointer flex items-center justify-center"
                title="Історія замовлення"
              >
                📜
              </button>
            )}
            {order.isDuplicate && onCancelDuplicateInBas && (
              <button
                onClick={() => onCancelDuplicateInBas(order.id, order.number)}
                className="min-h-[40px] px-3 py-1.5 rounded-xl bg-rose-600/80 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                title="Скасувати дубль"
              >
                Дубль ✕
              </button>
            )}
          </div>

          {stageState.allDone && order.status !== 'Готово' && (
            <button
              type="button"
              onClick={() => setSelectedOrderForSpec(order)}
              className="w-full min-h-[42px] py-2 px-3 bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-black rounded-xl flex items-center justify-center gap-1.5 shadow-md transition-all cursor-pointer"
              title="Перевірити готовність усіх виробів та провести випуск"
            >
              <span>📦</span>
              <span>Звірити вироби та випуск ➔</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  // Смужка фільтрації по реальних маршрутах (для pending / in_production / ready)
  const renderRouteFilterChips = (extraRight?: React.ReactNode) => (
    <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/50 px-3 py-2 rounded-2xl border border-slate-800/90">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-bold text-slate-400 mr-1">🔀 Маршрут:</span>
        <button
          type="button"
          onClick={() => setSelectedRouteFilter('all')}
          className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
            selectedRouteFilter === 'all'
              ? 'bg-sky-600 border-sky-400 text-white shadow'
              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
          }`}
        >
          Усі ({displayedOrders.length})
        </button>
        {routeFilterSummary.map((r) => {
          const isActive = selectedRouteFilter === r.routeKey;
          return (
            <button
              key={r.routeKey}
              type="button"
              onClick={() => setSelectedRouteFilter(r.routeKey)}
              className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                isActive
                  ? 'bg-sky-600 border-sky-400 text-white shadow'
                  : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white hover:border-slate-600'
              }`}
            >
              {r.routeName} ({r.count})
            </button>
          );
        })}
      </div>

      {extraRight && <div className="flex flex-wrap items-center gap-2">{extraRight}</div>}
    </div>
  );

  const renderViewModeToggle = () => (
    <div className="flex items-center bg-slate-950 p-0.5 rounded-xl border border-slate-800">
      <button
        type="button"
        onClick={() => setViewMode('cards')}
        className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
          viewMode === 'cards'
            ? 'bg-sky-600 text-white shadow'
            : 'text-slate-400 hover:text-white'
        }`}
      >
        🃏 Картки
      </button>
      <button
        type="button"
        onClick={() => setViewMode('list')}
        className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
          viewMode === 'list'
            ? 'bg-sky-600 text-white shadow'
            : 'text-slate-400 hover:text-white'
        }`}
      >
        ☰ Список
      </button>
    </div>
  );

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
              Показано: <b className="text-white">{routeFilteredOrders.length}</b>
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
                          from:
                            activePeriod.from ||
                            new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10),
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

      {/* =====================================================================
          ВКЛАДКА 1: 🟡 ОЧІКУЮТЬ ЗАПУСКУ — легка картка / таблиця без трекера
         ===================================================================== */}
      {activeTab === 'pending' && (
        <div className="space-y-3">
          {displayedOrders.length > 0 && renderRouteFilterChips(renderViewModeToggle())}

          {routeFilteredOrders.length === 0 ? (
            <div className="p-12 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-400 text-sm">
              Замовлень, що очікують запуску, немає
            </div>
          ) : viewMode === 'list' ? (
            <div className="overflow-x-auto bg-slate-900/70 border border-slate-800 rounded-2xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-950/90 text-slate-400 border-b border-slate-800">
                    <th className="py-2.5 px-3 font-bold">#</th>
                    <th className="py-2.5 px-3 font-bold">Замовлення</th>
                    <th className="py-2.5 px-3 font-bold">Клієнт</th>
                    <th className="py-2.5 px-3 font-bold">Маршрут</th>
                    <th className="py-2.5 px-3 font-bold">Тканина</th>
                    <th className="py-2.5 px-3 font-bold text-center">Штор</th>
                    <th className="py-2.5 px-3 font-bold">Дата</th>
                    <th className="py-2.5 px-3 font-bold text-right">Дії</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {routeFilteredOrders.map((order, idx) => {
                    const route = orderRouteMap[order.id] || null;
                    const attrs = extractOrderSortAttributes(order);
                    const repairInfo = analyzeRepairOrder(order, techSettings, catalogItems);
                    const curtainsCount = getOrderCurtainsCount(order);
                    const isUrgent = Boolean(
                      order.isUrgent || order.urgentRequest?.status === 'approved'
                    );

                    return (
                      <tr
                        key={order.id}
                        className={`hover:bg-slate-800/40 transition-colors ${
                          isUrgent ? 'bg-red-950/15' : ''
                        }`}
                      >
                        <td className="py-2.5 px-3 font-mono font-bold text-amber-300">
                          #{idx + 1}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-black text-sky-400">
                              #{getPrimaryOrderNumber(order)}
                            </span>
                            {getSecondaryBasNumber(order) && (
                              <span className="font-mono text-[10px] text-slate-500">
                                ({getSecondaryBasNumber(order)})
                              </span>
                            )}
                            {repairInfo.isRepair && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-black text-[10px]">
                                РЕМОНТ
                              </span>
                            )}
                            {isUrgent && (
                              <span className="px-1.5 py-0.5 rounded bg-red-600 text-white font-black text-[10px]">
                                ⚡
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-200 max-w-[160px] truncate">
                          {order.customerName || 'Покупець'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-sky-300 font-semibold">
                            {route?.name || 'Без маршруту'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-300 max-w-[160px] truncate">
                          {attrs.fabricName || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-white">
                          {curtainsCount}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-400 whitespace-nowrap">
                          {formatDisplayDate(order.date)}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedOrderForSpec(order)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer"
                              title="Склад замовлення"
                            >
                              📋
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenChat(order)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer"
                              title="Чат"
                            >
                              💬
                            </button>
                            {repairInfo.isRepair ? (
                              <button
                                type="button"
                                disabled={isSubmitting}
                                onClick={() => handleLaunchRepair(order, false)}
                                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-slate-950 font-black cursor-pointer"
                              >
                                📥 Розбірка
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onStatusChange(order.id, 'В розкрої')}
                                className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black cursor-pointer whitespace-nowrap"
                              >
                                🚀 В роботу
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="dunes-dynamic-cards-grid">
              {routeFilteredOrders.map((order, idx) => {
                const route = orderRouteMap[order.id] || null;
                const attrs = extractOrderSortAttributes(order);
                const repairInfo = analyzeRepairOrder(order, techSettings, catalogItems);
                const curtainsCount = getOrderCurtainsCount(order);

                return (
                  <div
                    key={order.id}
                    className={`p-3.5 rounded-2xl border flex flex-col justify-between transition-all gap-2.5 ${getCardContainerClass(
                      order
                    )}`}
                  >
                    <div className="space-y-2">
                      {renderCardHeader(order, idx, repairInfo.isRepair)}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className="px-2 py-0.5 rounded-lg bg-sky-950/70 border border-sky-700/60 text-sky-300 font-bold text-[11px]">
                            🔀 {route?.name || 'Без маршруту'}
                          </span>
                          <span className="px-2 py-0.5 bg-slate-950 border border-slate-800 rounded-lg text-slate-200 font-mono truncate max-w-[180px]">
                            🧵 {attrs.fabricName || 'Тканина не вказана'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-slate-300 shrink-0">
                          <span className="font-bold text-white">{curtainsCount} шт</span>
                          <span className="text-slate-500">•</span>
                          <span className="text-slate-400">
                            {formatDisplayDate(order.date)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {renderUrgencyBoxes(order)}

                    <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => setSelectedOrderForSpec(order)}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>📋</span>
                          <span>Склад</span>
                        </button>
                        <button
                          onClick={() => onOpenChat(order)}
                          className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold cursor-pointer flex items-center justify-center"
                          title="Відкрити чат"
                        >
                          💬
                        </button>
                        {onViewHistory && (
                          <button
                            onClick={() => onViewHistory(order)}
                            className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-sm font-semibold cursor-pointer flex items-center justify-center"
                            title="Історія замовлення"
                          >
                            📜
                          </button>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {repairInfo.isRepair ? (
                          <>
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() => handleLaunchRepair(order, false)}
                              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 text-xs font-black shadow cursor-pointer flex items-center gap-1"
                              title="Підтвердити отримання виробу в цех та відправити майстру на розбірку"
                            >
                              <span>📥</span>
                              <span>На розбірку</span>
                            </button>
                            <button
                              type="button"
                              disabled={isSubmitting}
                              onClick={() => handleLaunchRepair(order, true)}
                              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-black shadow cursor-pointer flex items-center gap-1"
                              title="Прийняти як ТЕРМІНОВИЙ ремонт"
                            >
                              <span>⚡</span>
                              <span>Терміново</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onStatusChange(order.id, 'В розкрої')}
                            className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow cursor-pointer flex items-center gap-1.5"
                            title="Запустити замовлення в роботу на перший етап маршруту"
                          >
                            <span>🚀</span>
                            <span>В роботу</span>
                          </button>
                        )}
                        {order.isDuplicate && onCancelDuplicateInBas && (
                          <button
                            onClick={() => onCancelDuplicateInBas(order.id, order.number)}
                            className="min-h-[40px] px-2.5 py-1.5 rounded-xl bg-rose-600/80 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                            title="Скасувати дубль"
                          >
                            Дубль ✕
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          ВКЛАДКА 2: ⚙️ У ВИРОБНИЦТВІ (ЦЕХ) — по реальних маршрутах і етапах
         ===================================================================== */}
      {activeTab === 'in_production' && (
        <div className="space-y-3">
          {displayedOrders.length > 0 &&
            renderRouteFilterChips(
              <>
                {totalReadyToCloseInProd > 0 && (
                  <span className="px-2.5 py-1.5 rounded-xl bg-emerald-950/80 border border-emerald-500/70 text-emerald-300 text-xs font-black">
                    📦 Готові до випуску: {totalReadyToCloseInProd}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setGroupByRouteInProd((v) => !v)}
                  className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                    groupByRouteInProd
                      ? 'bg-sky-950/80 border-sky-500 text-sky-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {groupByRouteInProd ? '📂 По маршрутах: УВІМК' : '📄 Суцільний список'}
                </button>
              </>
            )}

          {routeFilteredOrders.length === 0 ? (
            <div className="p-12 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-400 text-sm">
              Активних замовлень у виробництві немає
            </div>
          ) : groupByRouteInProd ? (
            <div className="space-y-4">
              {inProductionRouteGroups.map((group) => {
                const activeStageFilter = selectedStageByRoute[group.routeKey] || 'all';
                const stageFilteredOrders =
                  activeStageFilter === 'all'
                    ? group.orders
                    : activeStageFilter === READY_TO_CLOSE_STAGE_KEY
                    ? group.orders.filter(
                        (o) => resolveOrderStageState(o, group.route).allDone
                      )
                    : group.orders.filter((o) => {
                        const st = resolveOrderStageState(o, group.route);
                        return !st.allDone && st.activeStepIds.includes(activeStageFilter);
                      });

                return (
                  <div
                    key={group.routeKey}
                    className="bg-slate-900/50 border border-slate-800 rounded-2xl p-3.5 space-y-3 shadow-md"
                  >
                    {/* Шапка секції реального маршруту + інтерактивна воронка реальних етапів */}
                    <div className="flex flex-col gap-2 border-b border-slate-800 pb-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-black text-white flex items-center gap-1.5">
                            <span>🔀</span>
                            <span>{group.routeName}</span>
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-slate-950 border border-slate-800 text-sky-300 font-mono text-xs font-bold">
                            {group.orders.length} зам. • {group.totalCurtains} штор
                          </span>
                        </div>

                        {activeStageFilter !== 'all' && (
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedStageByRoute((prev) => ({
                                ...prev,
                                [group.routeKey]: 'all',
                              }))
                            }
                            className="text-xs text-amber-300 hover:underline font-bold cursor-pointer"
                          >
                            ✕ Скинути фільтр етапу
                          </button>
                        )}
                      </div>

                      {group.orderedSteps.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedStageByRoute((prev) => ({
                                ...prev,
                                [group.routeKey]: 'all',
                              }))
                            }
                            className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer transition-all ${
                              activeStageFilter === 'all'
                                ? 'bg-sky-600 border-sky-400 text-white shadow'
                                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                            }`}
                          >
                            Усі ({group.orders.length})
                          </button>

                          {group.orderedSteps.map((step, sIdx) => {
                            const count = group.stageCounts[step.id] || 0;
                            const isSelected = activeStageFilter === step.id;
                            const title = step.statusName || step.name;
                            return (
                              <React.Fragment key={step.id}>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setSelectedStageByRoute((prev) => ({
                                      ...prev,
                                      [group.routeKey]:
                                        prev[group.routeKey] === step.id ? 'all' : step.id,
                                    }))
                                  }
                                  className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-mono font-bold border cursor-pointer transition-all ${
                                    isSelected
                                      ? 'bg-sky-600 border-sky-300 text-white shadow'
                                      : count > 0
                                      ? 'bg-slate-950 border-sky-700/70 text-sky-200 hover:border-sky-400'
                                      : 'bg-slate-950/60 border-slate-800/80 text-slate-500 hover:text-slate-300'
                                  }`}
                                  title={`Фільтрувати замовлення на етапі «${title}»`}
                                >
                                  {title}: <b className={count > 0 ? 'text-white' : ''}>{count}</b>
                                </button>
                                {sIdx < group.orderedSteps.length - 1 && (
                                  <span className="text-slate-600 text-xs">➔</span>
                                )}
                              </React.Fragment>
                            );
                          })}

                          {group.readyToCloseCount > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedStageByRoute((prev) => ({
                                  ...prev,
                                  [group.routeKey]:
                                    prev[group.routeKey] === READY_TO_CLOSE_STAGE_KEY
                                      ? 'all'
                                      : READY_TO_CLOSE_STAGE_KEY,
                                }))
                              }
                              className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-mono font-black border cursor-pointer transition-all ${
                                activeStageFilter === READY_TO_CLOSE_STAGE_KEY
                                  ? 'bg-emerald-600 border-emerald-300 text-white shadow'
                                  : 'bg-emerald-950/70 border-emerald-600/70 text-emerald-300 hover:border-emerald-400'
                              }`}
                            >
                              ✅ До випуску: {group.readyToCloseCount}
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {stageFilteredOrders.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-500">
                        На обраному етапі зараз немає замовлень
                      </div>
                    ) : (
                      <div className="dunes-dynamic-cards-grid">
                        {stageFilteredOrders.map((order, idx) =>
                          renderInProductionCard(order, idx)
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="dunes-dynamic-cards-grid">
              {routeFilteredOrders.map((order, idx) => renderInProductionCard(order, idx))}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          ВКЛАДКА 3: ⚠️ ДЕФІЦИТ / ПАУЗА — 2 режими: по матеріалах і по замовленнях
         ===================================================================== */}
      {activeTab === 'deficit' && (
        <div className="space-y-3">
          {displayedOrders.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 bg-slate-900/60 px-3.5 py-2.5 rounded-2xl border border-rose-500/40">
              <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800 gap-1">
                <button
                  type="button"
                  onClick={() => setDeficitViewMode('by_material')}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                    deficitViewMode === 'by_material'
                      ? 'bg-rose-600 text-white shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  📦 Загально по матеріалах ({deficitEvaluation.breakdownItems.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDeficitViewMode('by_order')}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                    deficitViewMode === 'by_order'
                      ? 'bg-rose-600 text-white shadow'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  📋 По замовленнях ({displayedOrders.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={loadDeficitStock}
                  disabled={isLoadingDeficitStock}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  🔄 {isLoadingDeficitStock ? 'Оновлення...' : 'Оновити залишки'}
                </button>
                {onOpenActiveMaterials && (
                  <button
                    type="button"
                    onClick={onOpenActiveMaterials}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-black shadow cursor-pointer"
                  >
                    📊 Переміщення / Закупівля
                  </button>
                )}
              </div>
            </div>
          )}

          {displayedOrders.length === 0 ? (
            <div className="p-12 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-400 text-sm">
              Замовлень у дефіциті або на паузі за обраний період немає
            </div>
          ) : deficitViewMode === 'by_material' ? (
            <DeficitMaterialsBreakdownPanel
              items={deficitEvaluation.breakdownItems}
              prodWhName={prodWhName}
              pausedWithoutDeficitCount={deficitEvaluation.pausedWithoutDeficitCount}
              readyToLaunchCount={deficitEvaluation.readyToLaunchCount}
              isLoadingStock={isLoadingDeficitStock}
              onOpenOrderSpec={(orderId) => {
                const found = orders.find((o) => o.id === orderId);
                if (found) setSelectedOrderForSpec(found);
              }}
              onSwitchToByOrder={() => setDeficitViewMode('by_order')}
              onRefreshStock={loadDeficitStock}
            />
          ) : (
            <div className="dunes-dynamic-cards-grid">
              {displayedOrders.map((order, idx) => {
                const route = orderRouteMap[order.id] || null;
                const repairInfo = analyzeRepairOrder(order, techSettings, catalogItems);
                const curtainsCount = getOrderCurtainsCount(order);
                const rawSt = (order.status || '').toLowerCase().trim();
                const isPaused = rawSt === 'на паузі';
                const isChangeApproval = rawSt === 'на погодженні зміни';
                const evalRes = deficitEvaluation.statusMap[order.id];
                const isNowReadyInShop =
                  deficitStockLoaded && evalRes?.status === 'in_shop';

                return (
                  <div
                    key={order.id}
                    className={`p-3.5 rounded-2xl border flex flex-col justify-between transition-all gap-2.5 ${getCardContainerClass(
                      order,
                      isNowReadyInShop && !isPaused
                        ? 'bg-emerald-950/20 border-emerald-500/70'
                        : 'bg-slate-900/70 border-rose-900/60'
                    )}`}
                  >
                    <div className="space-y-2">
                      {renderCardHeader(order, idx, repairInfo.isRepair)}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="px-2 py-0.5 rounded-lg bg-sky-950/70 border border-sky-700/60 text-sky-300 font-bold text-[11px]">
                          🔀 {route?.name || 'Без маршруту'}
                        </span>
                        <div className="flex items-center gap-2 font-mono text-slate-300">
                          <span className="font-bold text-white">{curtainsCount} шт</span>
                          <span className="text-slate-500">•</span>
                          <span className="text-slate-400">
                            {formatDisplayDate(order.date)}
                          </span>
                        </div>
                      </div>

                      {/* Чітка причина зупинки / дефіциту замість порожнього трекера */}
                      <div className="p-2.5 rounded-xl bg-slate-950/90 border border-slate-800 text-xs space-y-1.5">
                        {(isPaused || isChangeApproval) && (
                          <div
                            className={`font-bold ${
                              isChangeApproval ? 'text-purple-300' : 'text-amber-300'
                            }`}
                          >
                            {isChangeApproval ? '📝 На погодженні зміни' : '⏸️ На паузі'}
                            {(order.pauseDetails?.comment || order.urgentRequest?.reason) && (
                              <span className="text-slate-300 font-normal block mt-0.5">
                                {order.pauseDetails?.comment || order.urgentRequest?.reason}
                              </span>
                            )}
                          </div>
                        )}

                        {!deficitStockLoaded ? (
                          <div className="text-slate-400 animate-pulse">
                            Перевірка залишків BAS...
                          </div>
                        ) : evalRes && evalRes.status !== 'in_shop' ? (
                          <div className="space-y-1">
                            {evalRes.missingInShopNames.length > 0 && (
                              <div className="text-amber-200 leading-snug">
                                <b className="text-amber-300">🟡 На складі (перемістити):</b>{' '}
                                {evalRes.missingInShopNames.join(', ')}
                              </div>
                            )}
                            {evalRes.missingEverywhereNames.length > 0 && (
                              <div className="text-rose-200 leading-snug">
                                <b className="text-rose-300">🔴 Немає на складах:</b>{' '}
                                {evalRes.missingEverywhereNames.join(', ')}
                              </div>
                            )}
                          </div>
                        ) : !isPaused && !isChangeApproval ? (
                          <div className="text-emerald-300 font-bold">
                            ✅ Усі контрольовані матеріали вже є в цеху — готове до запуску!
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {renderUrgencyBoxes(order)}

                    <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => setSelectedOrderForSpec(order)}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>📋</span>
                          <span>Склад</span>
                        </button>
                        <button
                          onClick={() => onOpenChat(order)}
                          className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold cursor-pointer flex items-center justify-center"
                          title="Відкрити чат"
                        >
                          💬
                        </button>
                        {onViewHistory && (
                          <button
                            onClick={() => onViewHistory(order)}
                            className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-sm font-semibold cursor-pointer flex items-center justify-center"
                            title="Історія замовлення"
                          >
                            📜
                          </button>
                        )}
                      </div>

                      {isPaused ? (
                        <button
                          type="button"
                          onClick={() => onStatusChange(order.id, 'В розкрої')}
                          className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow cursor-pointer flex items-center gap-1.5"
                        >
                          <span>🚀</span>
                          <span>Зняти з паузи</span>
                        </button>
                      ) : isNowReadyInShop && !isChangeApproval ? (
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={() => handleLaunchReadyFromDeficit(order)}
                          className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-black shadow cursor-pointer flex items-center gap-1.5"
                        >
                          <span>✅</span>
                          <span>Матеріал є — у роботу</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          ВКЛАДКА 4: ✅ ГОТОВІ — підсумок періоду + компактна інформація з датами
         ===================================================================== */}
      {activeTab === 'ready' && (
        <div className="space-y-3">
          {/* Зведена плашка підсумку за обраний період */}
          <div className="p-3.5 rounded-2xl bg-emerald-950/25 border border-emerald-600/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-black text-emerald-300 text-sm">
                ✅ За {formatPeriodShortLabel(activePeriod).toLowerCase()}:{' '}
                {displayedOrders.length} зам. • {totalDisplayedCurtains} штор
              </span>
            </div>
            {renderViewModeToggle()}
          </div>

          {displayedOrders.length > 0 && routeFilterSummary.length > 1 && renderRouteFilterChips()}

          {routeFilteredOrders.length === 0 ? (
            <div className="p-12 text-center bg-slate-900/40 rounded-2xl border border-slate-800 text-slate-400 text-sm">
              Готових замовлень за обраний період немає
            </div>
          ) : viewMode === 'list' ? (
            <div className="overflow-x-auto bg-slate-900/70 border border-slate-800 rounded-2xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-950/90 text-slate-400 border-b border-slate-800">
                    <th className="py-2.5 px-3 font-bold">Замовлення</th>
                    <th className="py-2.5 px-3 font-bold">Клієнт</th>
                    <th className="py-2.5 px-3 font-bold">Маршрут</th>
                    <th className="py-2.5 px-3 font-bold text-center">Штор</th>
                    <th className="py-2.5 px-3 font-bold">Виробництво</th>
                    <th className="py-2.5 px-3 font-bold">Статус</th>
                    <th className="py-2.5 px-3 font-bold">Дати (Створено ➔ Готово)</th>
                    <th className="py-2.5 px-3 font-bold text-right">Дії</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {routeFilteredOrders.map((order) => {
                    const route = orderRouteMap[order.id] || null;
                    const curtainsCount = getOrderCurtainsCount(order);
                    const completedRaw =
                      (order as any).completedAt || (order as any).updatedAt || undefined;
                    const duration = formatDurationBetween(order.date, completedRaw);

                    return (
                      <tr key={order.id} className="hover:bg-slate-800/40 transition-colors">
                        <td className="py-2.5 px-3">
                          <span className="font-mono font-black text-sky-400">
                            #{getPrimaryOrderNumber(order)}
                          </span>
                          {getSecondaryBasNumber(order) && (
                            <span className="font-mono text-[10px] text-slate-500 ml-1.5">
                              ({getSecondaryBasNumber(order)})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-200 max-w-[160px] truncate">
                          {order.customerName || 'Покупець'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-sky-300 font-semibold">
                            {route?.name || 'Без маршруту'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-white">
                          {curtainsCount}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-400">
                          {order.productionDocNumber ? `#${order.productionDocNumber}` : '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-950/80 border border-emerald-600/60 text-emerald-300 font-bold whitespace-nowrap">
                            {order.isProductionPosted ? '✅ Випуск проведено' : '✅ Готово'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-300 whitespace-nowrap">
                          <span>{formatDisplayDate(order.date)}</span>
                          {completedRaw && (
                            <>
                              <span className="text-slate-500 mx-1">➔</span>
                              <span className="text-emerald-300 font-bold">
                                {formatDisplayDate(completedRaw)}
                              </span>
                            </>
                          )}
                          {duration && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] text-slate-400">
                              ⏱ {duration}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedOrderForSpec(order)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer"
                              title="Склад замовлення"
                            >
                              📋
                            </button>
                            {onViewHistory && (
                              <button
                                type="button"
                                onClick={() => onViewHistory(order)}
                                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 font-bold cursor-pointer"
                                title="Історія"
                              >
                                📜
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="dunes-dynamic-cards-grid">
              {routeFilteredOrders.map((order) => {
                const route = orderRouteMap[order.id] || null;
                const repairInfo = analyzeRepairOrder(order, techSettings, catalogItems);
                const curtainsCount = getOrderCurtainsCount(order);
                const completedRaw =
                  (order as any).completedAt || (order as any).updatedAt || undefined;
                const duration = formatDurationBetween(order.date, completedRaw);

                return (
                  <div
                    key={order.id}
                    className="p-3.5 rounded-2xl border bg-slate-900/70 border-emerald-900/50 hover:border-emerald-700/70 flex flex-col justify-between transition-all gap-2.5"
                  >
                    <div className="space-y-2">
                      {renderCardHeader(order, null, repairInfo.isRepair)}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="px-2 py-0.5 rounded-lg bg-sky-950/70 border border-sky-700/60 text-sky-300 font-bold text-[11px]">
                          🔀 {route?.name || 'Без маршруту'}
                        </span>
                        <span className="font-mono font-bold text-white">
                          {curtainsCount} шт
                        </span>
                      </div>

                      <div className="p-2.5 rounded-xl bg-slate-950/90 border border-slate-800 text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="text-slate-400 font-mono">
                            {order.productionDocNumber
                              ? `📄 Виробництво #${order.productionDocNumber}`
                              : 'Статус готовності:'}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-950/80 border border-emerald-600/70 text-emerald-300 font-bold">
                            {order.isProductionPosted ? '✅ Випуск проведено' : '✅ Готово'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] pt-1 border-t border-slate-800/80">
                          <span className="text-slate-400">
                            📅 {formatDisplayDate(order.date)}
                            {completedRaw && (
                              <>
                                {' ➔ '}
                                <b className="text-emerald-300">
                                  {formatDisplayDate(completedRaw)}
                                </b>
                              </>
                            )}
                          </span>
                          {duration && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-300">
                              ⏱ {duration}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => setSelectedOrderForSpec(order)}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <span>📋</span>
                          <span>Склад</span>
                        </button>
                        {onViewHistory && (
                          <button
                            onClick={() => onViewHistory(order)}
                            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                            title="Історія замовлення"
                          >
                            <span>📜</span>
                            <span>Історія</span>
                          </button>
                        )}
                      </div>
                      <button
                        onClick={() => onOpenChat(order)}
                        className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-semibold cursor-pointer flex items-center justify-center"
                        title="Відкрити чат"
                      >
                        💬
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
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