import React, { useState, useEffect, useRef, useCallback } from 'react';
import { api } from './api/client';
import type {
  ProductionOrder,
  UserRole,
  PauseReasonCategory,
  CatalogGroup,
  CatalogItem,
  CuttingTableConfig,
} from './types/domain';
import type { AuthSession, Department } from './types/auth';
import {
  getCurrentSession,
  getDepartments,
  setActiveDepartment,
  syncStaffAndDepartmentsFromBas,
  BAS_STAFF_UPDATED_EVENT,
} from './utils/authManager';
import { RoleHeader, getTableRoleType } from './components/RoleHeader';
import { DispatcherWorkspace } from './components/dispatcher/DispatcherWorkspace';
import type { LaunchScope } from './components/dispatcher/BatchAllocationModal';
import { CutterWorkspace } from './components/cutter/CutterWorkspace';
import { SettingsView } from './components/settings/SettingsView';
import { DepartmentManager } from './components/departments/DepartmentManager';
import { Workstation1DWorkspace } from './components/cutter1d/Workstation1DWorkspace';
import { PinLoginModal } from './components/auth/PinLoginModal';
import { SharedStationWorkspace } from './components/assembler/SharedStationWorkspace';
import {
  resolveNextStepStatusAfter,
  clearOrderStaleTableStatesInBas,
} from './utils/routeEngine';
import {
  syncTechnologySettingsFromBas,
  getTechnologySettings,
  resolveOrderRouteStepStatus,
  clearLegacyBusinessLocalStorage,
  setCachedCatalogData,
  getProductionWarehouseName,
  BAS_SETTINGS_UPDATED_EVENT,
  BAS_CATALOG_UPDATED_EVENT,
} from './utils/fabricParser';
import { syncQueueConfigFromBas } from './utils/orderQueueManager';
import { syncUILayoutsFromBas } from './utils/uiLayoutManager';
import { initFlightRecorder, downloadFlightLog } from './utils/flightRecorder';
initFlightRecorder();

export const App: React.FC = () => {
  const [orders, setOrders] = useState<ProductionOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [catalogGroups, setCatalogGroups] = useState<CatalogGroup[]>([]);
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [warehouses, setWarehouses] = useState<string[]>([]);
  const [isRefreshingCatalog, setIsRefreshingCatalog] = useState(false);

  const [session, setSession] = useState<AuthSession>(getCurrentSession);
  const [departments, setDepartments] = useState<Department[]>(getDepartments);
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);

  const [techSubTab, setTechSubTab] = useState<'settings' | 'departments'>('settings');

  const resolveInitialWorkstation = (emp: AuthSession['employee']) => {
    const tables = getTechnologySettings().cuttingTables || [];
    const savedTableId = localStorage.getItem('dunes_active_cutting_table_id');
    if (savedTableId && tables.some((t) => t.id === savedTableId)) {
      if (emp.role === 'admin' || emp.role === 'dispatcher') return savedTableId;
      const assigned = Array.isArray(emp.workstationIds) ? emp.workstationIds : [];
      if (assigned.includes(savedTableId) || emp.workstationId === savedTableId) {
        return savedTableId;
      }
    }
    const firstAssigned =
      (Array.isArray(emp.workstationIds) && emp.workstationIds[0]) || emp.workstationId;
    if (firstAssigned) return firstAssigned;
    const first2D = tables.find((t) => t.is2dCutting);
    return first2D?.id || tables[0]?.id || 'table-2';
  };

  const resolveRoleForEmployee = (emp: AuthSession['employee'], tableId?: string): UserRole => {
    if (emp.role === 'admin' || emp.role === 'dispatcher') return 'dispatcher';
    const tables = getTechnologySettings().cuttingTables || [];
    const targetId =
      tableId ||
      (Array.isArray(emp.workstationIds) && emp.workstationIds[0]) ||
      emp.workstationId;
    const matchedTable = tables.find((t) => t.id === targetId);
    if (matchedTable) return getTableRoleType(matchedTable);
    if (emp.role === 'cutter_1d') return 'cutter_1d';
    if (emp.role === 'cutter_2d') return 'cutter';
    return 'assembler';
  };

  const [activeWorkstationId, setActiveWorkstationId] = useState<string>(() =>
    resolveInitialWorkstation(session.employee)
  );

  const [currentRole, setCurrentRole] = useState<UserRole>(() =>
    resolveRoleForEmployee(session.employee, activeWorkstationId)
  );

  const [activeTab, setActiveTab] = useState<'orders' | 'technology'>('orders');
  const lastOrdersPulseRef = useRef<string>('');
  const lastSettingsSyncRef = useRef<number>(Date.now());

  const isDispatcherOrAdmin =
    session.employee.role === 'dispatcher' || session.employee.role === 'admin';

  const loadCatalogData = useCallback(async () => {
    try {
      setIsRefreshingCatalog(true);
      const results = await Promise.allSettled([
        api.getCatalog ? api.getCatalog() : Promise.resolve({ groups: [], items: [] }),
        api.getStock ? api.getStock() : Promise.resolve([]),
        api.getWarehouses ? api.getWarehouses() : Promise.resolve([]),
      ]);

      const catResult = results[0].status === 'fulfilled' ? results[0].value : null;
      const stockResult = results[1].status === 'fulfilled' ? results[1].value : [];
      const whResult = results[2].status === 'fulfilled' ? results[2].value : [];

      if (catResult && Array.isArray(catResult.groups) && Array.isArray(catResult.items)) {
        setCatalogGroups(catResult.groups);
        setCatalogItems(catResult.items);
        setCachedCatalogData(catResult.items, catResult.groups);
      }

      if (Array.isArray(whResult) && whResult.length > 0) {
        setWarehouses(whResult);
      } else if (Array.isArray(stockResult) && stockResult.length > 0) {
        const uniqueWarehouses = Array.from(
          new Set(stockResult.map((s: any) => s.warehouse).filter(Boolean))
        ) as string[];
        if (uniqueWarehouses.length > 0) {
          setWarehouses(uniqueWarehouses);
        }
      }
    } catch (err) {
      console.error('Помилка завантаження каталогу або складів:', err);
    } finally {
      setIsRefreshingCatalog(false);
    }
  }, []);

  const loadOrders = useCallback(async (showInitialLoader = false) => {
    if (showInitialLoader) {
      setIsLoading(true);
    }
    try {
      const data = await api.getOrders();
      if (data && Array.isArray(data)) {
        setOrders(data);
      }
    } catch (err) {
      console.error('Помилка завантаження замовлень з BAS:', err);
    } finally {
      if (showInitialLoader) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    clearLegacyBusinessLocalStorage();

    const bootstrapFromBas = async () => {
      setIsLoading(true);
      await Promise.allSettled([
        syncTechnologySettingsFromBas(),
        syncQueueConfigFromBas(),
        syncStaffAndDepartmentsFromBas(),
        syncUILayoutsFromBas(),
        loadCatalogData(),
        loadOrders(false),
      ]);
      if (cancelled) return;

      const freshSession = getCurrentSession();
      const freshDepts = getDepartments();
      setDepartments(freshDepts);
      setSession(freshSession);
      const nextWs = resolveInitialWorkstation(freshSession.employee);
      setActiveWorkstationId(nextWs);
      setCurrentRole((prev) => {
        if (freshSession.employee.role === 'admin' || freshSession.employee.role === 'dispatcher') {
          return prev;
        }
        return resolveRoleForEmployee(freshSession.employee, nextWs);
      });
      lastSettingsSyncRef.current = Date.now();
      setIsLoading(false);
    };

    bootstrapFromBas();
    return () => {
      cancelled = true;
    };
  }, [loadCatalogData, loadOrders]);

  useEffect(() => {
    const handleSettingsUpdated = () => {
      const freshSession = getCurrentSession();
      const tables = getTechnologySettings().cuttingTables || [];
      if (tables.length === 0) return;
      setActiveWorkstationId((prev) => {
        if (tables.some((t) => t.id === prev)) return prev;
        return resolveInitialWorkstation(freshSession.employee);
      });
    };
    const handleStaffUpdated = () => {
      setDepartments(getDepartments());
      setSession(getCurrentSession());
    };
    const handleCatalogUpdated = () => {
      // Каталог уже оновлений у пам'яті через setCachedCatalogData
    };

    window.addEventListener(BAS_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
    window.addEventListener(BAS_STAFF_UPDATED_EVENT, handleStaffUpdated);
    window.addEventListener(BAS_CATALOG_UPDATED_EVENT, handleCatalogUpdated);
    return () => {
      window.removeEventListener(BAS_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
      window.removeEventListener(BAS_STAFF_UPDATED_EVENT, handleStaffUpdated);
      window.removeEventListener(BAS_CATALOG_UPDATED_EVENT, handleCatalogUpdated);
    };
  }, []);

  useEffect(() => {
    const interval = setInterval(async () => {
      if (document.hidden) return;

      if (Date.now() - lastSettingsSyncRef.current >= 10000) {
        lastSettingsSyncRef.current = Date.now();
        syncTechnologySettingsFromBas().catch(() => {});
        syncQueueConfigFromBas().catch(() => {});
      }

      if (currentRole === 'dispatcher') return;

      const pulse = await api.getSyncPulse();
      const ordersPulse = pulse ? `${pulse.orders || ''}:${pulse.stock || ''}:${pulse.acts || ''}` : '';
      if (!pulse || ordersPulse !== lastOrdersPulseRef.current) {
        lastOrdersPulseRef.current = ordersPulse;
        await loadOrders(false);
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [currentRole, loadOrders]);

  const handleSelectWorkstation = (table: CuttingTableConfig) => {
    const targetRole = getTableRoleType(table);
    setActiveWorkstationId(table.id);
    localStorage.setItem('dunes_active_cutting_table_id', table.id);
    setCurrentRole(targetRole);
    setActiveTab('orders');
    syncQueueConfigFromBas().catch(() => {});
  };

  const handleLoginSuccess = (newSession: AuthSession) => {
    setSession(newSession);
    const emp = newSession.employee;
    const tables = getTechnologySettings().cuttingTables || [];
    const firstAssigned =
      (Array.isArray(emp.workstationIds) && emp.workstationIds[0]) || emp.workstationId;
    const assignedTable = tables.find((t) => t.id === firstAssigned);

    if (emp.role === 'admin') {
      setCurrentRole('dispatcher');
      setActiveTab('technology');
    } else if (emp.role === 'dispatcher') {
      setCurrentRole('dispatcher');
      setActiveTab('orders');
    } else if (assignedTable) {
      handleSelectWorkstation(assignedTable);
    } else if (emp.role === 'cutter_1d') {
      const t1d = tables.find((t) => t.is1dProfileCutting || t.is1dRollCutting);
      if (t1d) setActiveWorkstationId(t1d.id);
      setCurrentRole('cutter_1d');
      setActiveTab('orders');
    } else if (emp.role === 'cutter_2d') {
      const t2d = tables.find((t) => t.is2dCutting);
      if (t2d) setActiveWorkstationId(t2d.id);
      setCurrentRole('cutter');
      setActiveTab('orders');
    } else {
      const tAsm = tables.find((t) => t.isAssemblyTable || t.isIntermediateTable);
      if (tAsm) setActiveWorkstationId(tAsm.id);
      setCurrentRole('assembler');
      setActiveTab('orders');
    }
  };

  const handleTabChange = (tab: 'orders' | 'technology') => {
    if (tab === 'technology' && session.employee.role !== 'admin') {
      setIsPinModalOpen(true);
      return;
    }
    setActiveTab(tab);
    syncQueueConfigFromBas().catch(() => {});
  };

  const handleDepartmentChange = (deptId: string) => {
    setActiveDepartment(deptId);
    setSession(getCurrentSession());
  };

  const handleRoleChange = (role: UserRole) => {
    if (!isDispatcherOrAdmin && role === 'dispatcher') {
      setIsPinModalOpen(true);
      return;
    }
    setCurrentRole(role);
    setActiveTab('orders');
    syncQueueConfigFromBas().catch(() => {});
  };

  const handleStatusChange = async (orderId: string, newStatus: ProductionOrder['status']) => {
    const targetOrder = orders.find((o) => o.id === orderId);

    if (newStatus === 'Готово' && targetOrder) {
      try {
        const res = await api.completeOrderProduction(targetOrder.id || targetOrder.number);
        if (res.postedCount > 0) {
          alert(
            `✅ Замовлення #${targetOrder.customerOrderNumber || targetOrder.number} виконано! У BAS проведено ${res.postedCount} док. Виробництва (${res.postedDocuments.join(', ')}).`
          );
        }
        await loadOrders(false);
      } catch (err: any) {
        alert(`⚠️ Помилка автопроведення в BAS: ${err.message || err}`);
      }
      return;
    } else if (targetOrder && newStatus !== 'На паузі' && newStatus !== 'На погодженні зміни') {
      const resolvedStatus =
        newStatus === 'В розкрої' || newStatus === 'В роботі'
          ? resolveOrderRouteStepStatus(targetOrder, 'cutting')
          : newStatus;

      if (!targetOrder.hasProductionDoc && (newStatus === 'В розкрої' || newStatus === 'В роботі')) {
        try {
          await clearOrderStaleTableStatesInBas([targetOrder.id]);
          await api.launchOrdersBatch({
            orders: [
              {
                orderId: targetOrder.id,
                orderNumber: targetOrder.number,
                statusName: resolvedStatus,
                isDeficit: false,
              },
            ],
            operator: session.employee.name,
            productionWarehouse: getProductionWarehouseName(),
          });
          await loadOrders(false);
          return;
        } catch (err: any) {
          alert(`Помилка створення чернетки Виробництва в BAS: ${err.message || err}`);
          return;
        }
      } else {
        try {
          await api.sendStageEvent({
            orderId: targetOrder.id,
            orderNumber: targetOrder.number,
            stage: 'cutting_fabric',
            status: 'in_progress',
            statusName: resolvedStatus,
            operator: session.employee.name,
            workplace: 'Диспетчерська',
            reason: `Переведено на етап: ${resolvedStatus}`,
          });
        } catch (err: any) {
          console.error('Помилка передачі статусу в BAS:', err);
        }
      }
    }

    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== orderId) return o;
        const resolvedStatus =
          newStatus === 'В розкрої' || newStatus === 'В роботі'
            ? resolveOrderRouteStepStatus(o, 'cutting')
            : newStatus;
        return {
          ...o,
          status: resolvedStatus,
          fabricStatus:
            newStatus === 'В розкрої' ||
            newStatus === 'В роботі' ||
            resolvedStatus.startsWith('В роботі:')
              ? 'in_progress'
              : o.fabricStatus,
        };
      })
    );
  };

  const handleMovePriority = (orderId: string, direction: 'top' | 'up' | 'down') => {
    if (direction === 'top') {
      handleToggleUrgent(orderId);
      return;
    }
    setOrders((prev) => {
      const index = prev.findIndex((o) => o.id === orderId);
      if (index === -1) return prev;
      const newOrders = [...prev];
      if (direction === 'up' && index > 0) {
        const temp = newOrders[index];
        newOrders[index] = newOrders[index - 1];
        newOrders[index - 1] = temp;
      } else if (direction === 'down' && index < newOrders.length - 1) {
        const temp = newOrders[index];
        newOrders[index] = newOrders[index + 1];
        newOrders[index + 1] = temp;
      }
      return newOrders;
    });
  };

  const handleCancelDuplicate = async (orderId: string, orderNumber: string) => {
    if (window.confirm(`Ви дійсно бажаєте скасувати дублікат замовлення ${orderNumber} в BAS?`)) {
      try {
        await api.cancelOrderInBas(orderId);
        alert(`Замовлення ${orderNumber} успішно скасовано в BAS!`);
        await loadOrders(false);
      } catch (err) {
        alert(`Помилка скасування: ${err}`);
      }
    }
  };

  const handleLaunchBatch = async (
    selectedOrderIds: string[],
    scope: LaunchScope,
    shortages?: { fabricDeficit: boolean; profileDeficit: boolean }
  ) => {
    const ordersToSync: Array<{ order: ProductionOrder; nextStatus: string; isDeficit: boolean }> = [];

    setOrders((prev) => {
      const updated = prev.map((o) => {
        if (!selectedOrderIds.includes(o.id)) return o;

        const wasWaiting =
          o.status === 'Очікує матеріали' ||
          o.fabricStatus === 'waiting_stock' ||
          o.profileStatus === 'waiting_stock';

        let nextFabricStatus = o.fabricStatus || 'pending';
        let nextProfileStatus = o.profileStatus || 'pending';

        if (scope === 'defer_deficit') {
          nextFabricStatus = 'waiting_stock';
          nextProfileStatus = 'waiting_stock';
        } else {
          const hasFabricInShop =
            shortages !== undefined
              ? !shortages.fabricDeficit
              : o.materialCoverage && o.materialCoverage.totalItems > 0
              ? o.materialCoverage.inWorkshopItems > 0
              : true;

          if (scope === 'all' || scope === 'fabric_only') {
            nextFabricStatus = hasFabricInShop ? 'in_progress' : 'waiting_stock';
          } else if (scope === 'profile_only' && nextFabricStatus === 'pending') {
            nextFabricStatus = 'waiting_stock';
          }

          if (scope === 'all' || scope === 'profile_only') {
            nextProfileStatus = !shortages?.profileDeficit ? 'in_progress' : 'waiting_stock';
          } else if (scope === 'fabric_only' && nextProfileStatus === 'pending') {
            nextProfileStatus = 'waiting_stock';
          }
        }

        const isAnyInProgress =
          scope !== 'defer_deficit' &&
          (nextFabricStatus === 'in_progress' || nextProfileStatus === 'in_progress');
        const isBothWaiting = scope === 'defer_deficit' || !isAnyInProgress;

        const routeStepStatus = resolveOrderRouteStepStatus(o, 'cutting');
        const nextStatus: ProductionOrder['status'] = isBothWaiting
          ? 'Очікує матеріали'
          : isAnyInProgress
          ? routeStepStatus
          : o.status;

        const becameUrgent = wasWaiting && isAnyInProgress;
        const nextSortIndex = becameUrgent ? -1 : o.sortIndex;

        ordersToSync.push({
          order: o,
          nextStatus,
          isDeficit: isBothWaiting,
        });

        return {
          ...o,
          status: nextStatus,
          fabricStatus: nextFabricStatus,
          profileStatus: nextProfileStatus,
          sortIndex: nextSortIndex,
          isUrgent: nextSortIndex === -1 || o.isUrgent,
        };
      });

      return [...updated].sort((a, b) => {
        const aUrgent = a.sortIndex === -1 || a.isUrgent;
        const bUrgent = b.sortIndex === -1 || b.isUrgent;
        if (aUrgent && !bUrgent) return -1;
        if (!aUrgent && bUrgent) return 1;
        return 0;
      });
    });

    if (ordersToSync.length > 0) {
      try {
        await clearOrderStaleTableStatesInBas(selectedOrderIds);
        await api.launchOrdersBatch({
          orders: ordersToSync.map((item) => ({
            orderId: item.order.id,
            orderNumber: item.order.number,
            statusName: item.nextStatus,
            isDeficit: item.isDeficit,
          })),
          operator: session.employee.name,
          productionWarehouse: getProductionWarehouseName(),
        });
        await loadOrders(false);
      } catch (err: any) {
        alert(`Помилка запуску пачки в BAS: ${err.message || err}`);
      }
    }
  };

  const handleOrderReady = (
    orderId: string,
    workstationType: 'fabric' | 'profile',
    completedStepId?: string
  ) => {
    const completedOp =
      completedStepId || (workstationType === 'fabric' ? 'cutting_2d' : 'profile_1d');

    setOrders((prev) =>
      prev.map((o) => {
        if (o.id !== orderId) return o;
        const newFabricStatus = workstationType === 'fabric' ? 'ready' : o.fabricStatus;
        const newProfileStatus = workstationType === 'profile' ? 'ready' : o.profileStatus;
        const nextStepInfo = resolveNextStepStatusAfter(
          { ...o, fabricStatus: newFabricStatus, profileStatus: newProfileStatus },
          completedOp
        );
        const nextCompletedIds = Array.from(
          new Set([
            ...(o.completedStepIds || []),
            ...(nextStepInfo.completedStepId ? [nextStepInfo.completedStepId] : []),
          ])
        );

        return {
          ...o,
          completedStepIds: nextCompletedIds,
          fabricStatus: newFabricStatus,
          profileStatus: newProfileStatus,
          status: nextStepInfo.nextStatusName,
        };
      })
    );

    // Підтягуємо фактичний стан із BAS без дублювання події stage-event
    setTimeout(() => {
      loadOrders(false);
    }, 350);
  };

  const handleForceLaunchToCut = async (orderId: string) => {
    const targetOrder = orders.find((o) => o.id === orderId);
    if (!targetOrder) return;
    const stepStatus = resolveOrderRouteStepStatus(targetOrder, 'cutting');

    try {
      await api.sendStageEvent({
        orderId: targetOrder.id,
        orderNumber: targetOrder.number,
        stage: 'cutting_fabric',
        status: 'in_progress',
        statusName: stepStatus,
        operator: session.employee.name,
        workplace: 'Диспетчерська',
        reason: `Примусовий запуск на етап: ${stepStatus}`,
      });
      await loadOrders(false);
    } catch (err: any) {
      alert(`Помилка примусового запуску в BAS: ${err.message || err}`);
    }
  };

  const handleSendDefectReport = (orderId: string, comment: string) => {
    handleSendMessage(orderId, `⚠️ Фіксація браку розкрою: ${comment}`, 'defect');
  };

  const handleSendMessage = async (
    orderId: string,
    messageText: string,
    pauseReason?: PauseReasonCategory
  ) => {
    const targetOrder = orders.find((o) => o.id === orderId);
    if (!targetOrder) return;

    const roleTitle =
      currentRole === 'dispatcher'
        ? 'Диспетчер'
        : currentRole === 'cutter'
        ? 'Майстер Розкрою'
        : currentRole === 'cutter_1d'
        ? 'Майстер 1D-різки'
        : 'Майстер Збірки';

    try {
      await api.sendChatMessage({
        message: messageText,
        sender: session.employee.name || roleTitle,
        role: currentRole,
        orderNumber: targetOrder.number,
        clientName: targetOrder.customerName,
      });

      if (pauseReason) {
        await api.sendStageEvent({
          orderId: targetOrder.id,
          orderNumber: targetOrder.number,
          stage: 'cutting_fabric',
          status: 'paused',
          statusName: 'На паузі',
          operator: session.employee.name,
          workplace: roleTitle,
          reason: messageText,
        });
      }

      const newMsg = {
        id: `MSG-${Date.now()}`,
        orderId,
        sender: session.employee.name || roleTitle,
        role: currentRole,
        message: messageText,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };

      setOrders((prev) =>
        prev.map((o) => {
          if (o.id !== orderId) return o;
          return {
            ...o,
            status: pauseReason ? 'На паузі' : o.status,
            pauseDetails: pauseReason
              ? {
                  reasonCategory: pauseReason,
                  comment: messageText,
                  pausedAt: new Date().toISOString(),
                  pausedBy: session.employee.name || roleTitle,
                }
              : o.pauseDetails,
            chatMessages: [...(o.chatMessages || []), newMsg],
          };
        })
      );

      if (pauseReason) {
        await loadOrders(false);
      }
    } catch (err: any) {
      alert(`Помилка відправки повідомлення в BAS: ${err.message || err}`);
    }
  };

  const handleToggleUrgent = async (orderId: string) => {
    const targetOrder = orders.find((o) => o.id === orderId);
    if (!targetOrder) return;
    const nextUrgent = !targetOrder.isUrgent;

    try {
      await api.decideUrgency(
        targetOrder.id,
        nextUrgent ? 'approved' : 'none',
        nextUrgent
          ? 'Термінове замовлення (встановлено диспетчером)'
          : 'Знято позначку терміновості',
        session.employee.name
      );
      await loadOrders(false);
    } catch (err: any) {
      alert(`Помилка оновлення терміновості в BAS: ${err.message || err}`);
    }
  };

  const currentDept =
    departments.find((d) => d.id === session.activeDepartmentId) || departments[0];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans flex flex-col">
      {/* 1. Компактний верхній рядок цеху та оператора */}
      <div className="bg-slate-900/90 border-b border-slate-800 px-3 sm:px-4 py-1.5 select-none">
        <div className="w-full max-w-[1920px] mx-auto flex flex-wrap justify-between items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-base">🏭</span>
            <span className="text-xs sm:text-sm text-slate-300 font-medium">Виробничий цех:</span>
            {isDispatcherOrAdmin ? (
              <select
                value={session.activeDepartmentId || ''}
                onChange={(e) => handleDepartmentChange(e.target.value)}
                className="min-h-[42px] bg-slate-950 border border-slate-700 text-sky-400 font-black text-xs sm:text-sm rounded-xl px-3.5 py-2 focus:outline-none cursor-pointer"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id} className="bg-slate-900 text-white">
                    {d.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="min-h-[42px] flex items-center text-xs sm:text-sm font-black text-sky-400 font-mono bg-slate-950 px-3.5 py-2 rounded-xl border border-slate-800">
                {currentDept ? currentDept.name : 'Цех'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadFlightLog}
              className="min-h-[42px] flex items-center gap-2 bg-rose-950/80 hover:bg-rose-900 border border-rose-500/70 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold text-rose-200 transition-all cursor-pointer"
            >
              <span>📼</span>
              <span>Вивантажити лог</span>
            </button>

            <button
              type="button"
              onClick={() => setIsPinModalOpen(true)}
              className="min-h-[42px] flex items-center gap-2 bg-slate-950 hover:bg-slate-800 border border-slate-700/80 px-3.5 py-2 rounded-xl transition-all group cursor-pointer"
            >
              <span className="text-sm">👤</span>
              <span className="text-xs sm:text-sm font-bold text-white group-hover:text-sky-300">
                {session.employee.name}
              </span>
              <span className="text-xs text-amber-400 font-mono bg-amber-950/60 border border-amber-800 px-2 py-0.5 rounded font-black">
                PIN 🔐
              </span>
            </button>
          </div>
        </div>
      </div>

      <RoleHeader
        currentRole={currentRole}
        onRoleChange={handleRoleChange}
        activeWorkstationId={activeWorkstationId}
        onSelectWorkstation={handleSelectWorkstation}
        employee={session.employee}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        isAdmin={session.employee.role === 'admin'}
      />

      <main className="p-3 sm:p-4 max-w-[1920px] mx-auto flex-1 w-full space-y-4">
        {isLoading ? (
          <div className="flex justify-center items-center py-20 text-slate-400 gap-3 text-base">
            <span className="animate-spin text-2xl">⏳</span>
            <span>Завантаження замовлень з BAS...</span>
          </div>
        ) : activeTab === 'technology' && session.employee.role === 'admin' ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 bg-slate-900 p-1.5 rounded-2xl border border-slate-800 w-fit">
              <button
                type="button"
                onClick={() => setTechSubTab('settings')}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  techSubTab === 'settings'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-extrabold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                ⚙️ Налаштування та правила
              </button>
              <button
                type="button"
                onClick={() => setTechSubTab('departments')}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  techSubTab === 'departments'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-extrabold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                🏭 Довідник Цехів та Персонал
              </button>
            </div>

            {techSubTab === 'settings' ? (
              <SettingsView
                catalogGroups={catalogGroups}
                catalogItems={catalogItems}
                warehouses={warehouses}
                onRefreshCatalog={loadCatalogData}
                isRefreshingCatalog={isRefreshingCatalog}
              />
            ) : (
              <DepartmentManager />
            )}
          </div>
        ) : currentRole === 'dispatcher' ? (
          <DispatcherWorkspace
            orders={orders}
            role={currentRole}
            session={session}
            activeDepartmentId={session.activeDepartmentId}
            onStatusChange={handleStatusChange}
            onMovePriority={handleMovePriority}
            onToggleUrgent={handleToggleUrgent}
            onCancelDuplicateInBas={handleCancelDuplicate}
            onLaunchBatch={handleLaunchBatch}
            onOrdersUpdated={(updated) => setOrders(updated)}
            onSendMessage={(id, txt, reason) =>
              handleSendMessage(id, txt, reason as PauseReasonCategory)
            }
          />
        ) : currentRole === 'cutter' ? (
          <CutterWorkspace
            orders={orders}
            session={session}
            activeDepartmentId={session.activeDepartmentId}
            activeWorkstationId={activeWorkstationId}
            onOrderReady={handleOrderReady}
            onSendDefectReport={handleSendDefectReport}
            onForceLaunchToCut={handleForceLaunchToCut}
            onStatusChange={handleStatusChange}
            onRefreshOrders={loadOrders}
          />
        ) : currentRole === 'cutter_1d' ? (
          <Workstation1DWorkspace
            orders={orders}
            session={session}
            activeWorkstationId={activeWorkstationId}
            onOrderReady={handleOrderReady}
            onRefreshOrders={loadOrders}
          />
        ) : (
          <SharedStationWorkspace
            orders={orders}
            session={session}
            activeWorkstationId={activeWorkstationId}
            onSelectWorkstationId={(tId) => setActiveWorkstationId(tId)}
            onRefreshOrders={loadOrders}
          />
        )}
      </main>

      <PinLoginModal
        isOpen={isPinModalOpen}
        onClose={() => setIsPinModalOpen(false)}
        onLoginSuccess={handleLoginSuccess}
      />
    </div>
  );
};

export default App;