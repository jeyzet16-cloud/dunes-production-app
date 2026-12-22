import React, { useState, useEffect } from 'react';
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
import { getCurrentSession, getDepartments, setActiveDepartment } from './utils/authManager';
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
} from './utils/fabricParser';
import { initFlightRecorder, downloadFlightLog } from './utils/flightRecorder';
initFlightRecorder();

const STORAGE_ORDERS_OVERRIDE = 'dunes_orders_overrides_v1';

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

  const [activeWorkstationId, setActiveWorkstationId] = useState<string>(() => {
    const emp = session.employee;
    const firstAssigned =
      (Array.isArray(emp.workstationIds) && emp.workstationIds[0]) || emp.workstationId;
    if (firstAssigned) return firstAssigned;
    const tables = getTechnologySettings().cuttingTables || [];
    const first2D = tables.find((t) => t.is2dCutting);
    return first2D?.id || tables[0]?.id || 'table-2';
  });

  const [currentRole, setCurrentRole] = useState<UserRole>(() => {
    const emp = session.employee;
    if (emp.role === 'admin' || emp.role === 'dispatcher') return 'dispatcher';
    const firstAssigned =
      (Array.isArray(emp.workstationIds) && emp.workstationIds[0]) || emp.workstationId;
    const tables = getTechnologySettings().cuttingTables || [];
    const matchedTable = tables.find((t) => t.id === firstAssigned);
    if (matchedTable) return getTableRoleType(matchedTable);
    if (emp.role === 'cutter_1d') return 'cutter_1d';
    if (emp.role === 'cutter_2d') return 'cutter';
    return 'assembler';
  });

  const [activeTab, setActiveTab] = useState<'orders' | 'technology'>('orders');

  const isDispatcherOrAdmin =
    session.employee.role === 'dispatcher' || session.employee.role === 'admin';

  const persistOrderOverrides = (_updatedOrders: ProductionOrder[]) => {
    localStorage.removeItem(STORAGE_ORDERS_OVERRIDE);
  };

  useEffect(() => {
    syncTechnologySettingsFromBas();
  }, []);

  const loadCatalogData = async () => {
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
        try {
          localStorage.setItem('dunes_catalog_items', JSON.stringify(catResult.items));
          localStorage.setItem('dunes_catalog_groups', JSON.stringify(catResult.groups));
        } catch {}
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
  };

  const loadOrders = async () => {
    setIsLoading(true);
    try {
      const data = await api.getOrders();
      if (data && Array.isArray(data)) {
        setOrders(data);
      }
    } catch (err) {
      console.error('Помилка завантаження замовлень з BAS:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
    loadCatalogData();
    setDepartments(getDepartments());
  }, []);

  const handleSelectWorkstation = (table: CuttingTableConfig) => {
    const targetRole = getTableRoleType(table);
    setActiveWorkstationId(table.id);
    localStorage.setItem('dunes_active_cutting_table_id', table.id);
    setCurrentRole(targetRole);
    setActiveTab('orders');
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
      } catch (err: any) {
        alert(`⚠️ Помилка автопроведення в BAS: ${err.message || err}`);
      }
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
            productionWarehouse: localStorage.getItem('dunes_production_warehouse') || 'Виробництво',
          });
          await loadOrders();
          return;
        } catch (err: any) {
          alert(`Помилка створення чернетки Виробництва в BAS: ${err.message || err}`);
        }
      } else {
        api
          .sendStageEvent({
            orderId: targetOrder.id,
            orderNumber: targetOrder.number,
            stage: 'cutting_fabric',
            status: 'in_progress',
            statusName: resolvedStatus,
            operator: session.employee.name,
            workplace: 'Диспетчерська',
            reason: `Переведено на етап: ${resolvedStatus}`,
          })
          .catch(() => {});
      }
    }

    setOrders((prev) => {
      const updated = prev.map((o) => {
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
      });
      persistOrderOverrides(updated);
      return updated;
    });
  };

  const handleMovePriority = (orderId: string, direction: 'top' | 'up' | 'down') => {
    setOrders((prev) => {
      const index = prev.findIndex((o) => o.id === orderId);
      if (index === -1) return prev;

      const newOrders = [...prev];
      if (direction === 'top') {
        const [moved] = newOrders.splice(index, 1);
        moved.sortIndex = -1;
        moved.isUrgent = true;
        newOrders.unshift(moved);
      } else if (direction === 'up' && index > 0) {
        const temp = newOrders[index];
        newOrders[index] = newOrders[index - 1];
        newOrders[index - 1] = temp;
      } else if (direction === 'down' && index < newOrders.length - 1) {
        const temp = newOrders[index];
        newOrders[index] = newOrders[index + 1];
        newOrders[index + 1] = temp;
      }
      persistOrderOverrides(newOrders);
      return newOrders;
    });
  };

  const handleCancelDuplicate = async (orderId: string, orderNumber: string) => {
    if (window.confirm(`Ви дійсно бажаєте скасувати дублікат замовлення ${orderNumber} в BAS?`)) {
      try {
        await api.cancelOrderInBas(orderId);
        alert(`Замовлення ${orderNumber} успішно скасовано в BAS!`);
        loadOrders();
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

        const orderHasStockInShop =
          o.materialCoverage && o.materialCoverage.totalItems > 0
            ? o.materialCoverage.inWorkshopItems > 0
            : !shortages?.fabricDeficit;

        if (scope === 'all' || scope === 'fabric_only') {
          nextFabricStatus = orderHasStockInShop ? 'in_progress' : 'waiting_stock';
        } else if (scope === 'profile_only' && nextFabricStatus === 'pending') {
          nextFabricStatus = 'waiting_stock';
        }

        if (scope === 'all' || scope === 'profile_only') {
          nextProfileStatus = !shortages?.profileDeficit ? 'in_progress' : 'waiting_stock';
        } else if (scope === 'fabric_only' && nextProfileStatus === 'pending') {
          nextProfileStatus = 'waiting_stock';
        }

        const isAnyInProgress =
          nextFabricStatus === 'in_progress' || nextProfileStatus === 'in_progress';
        const isBothWaiting = !isAnyInProgress;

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

      const sorted = [...updated].sort((a, b) => {
        const aUrgent = a.sortIndex === -1 || a.isUrgent;
        const bUrgent = b.sortIndex === -1 || b.isUrgent;
        if (aUrgent && !bUrgent) return -1;
        if (!aUrgent && bUrgent) return 1;
        return 0;
      });

      persistOrderOverrides(sorted);
      return sorted;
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
          productionWarehouse: localStorage.getItem('dunes_production_warehouse') || 'Виробництво',
        });
        await loadOrders();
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
    const targetOrd = orders.find((o) => o.id === orderId);
    const completedOp =
      completedStepId || (workstationType === 'fabric' ? 'cutting_2d' : 'profile_1d');

    if (targetOrd && workstationType === 'fabric') {
      const nextStepInfo = resolveNextStepStatusAfter(targetOrd, completedOp);
      const totalOrderPieces = (targetOrd.products || []).reduce(
        (sum, p) => sum + (p.quantity || 1),
        0
      );
      api
        .sendStageEvent({
          orderId: targetOrd.id,
          orderNumber: targetOrd.number,
          stepId: nextStepInfo.completedStepId || completedStepId,
          stage: 'cutting_fabric',
          status: 'completed',
          statusName: nextStepInfo.nextStatusName,
          operator: session.employee.name,
          workplace: 'Стіл 2D-розкрою',
          quantity: totalOrderPieces,
          reason: `Етап 2D-розкрою замовлення (${totalOrderPieces} шт) виконано. Статус: "${nextStepInfo.nextStatusName}"`,
        })
        .catch(() => {});
    }

    setOrders((prev) => {
      const updated = prev.map((o) => {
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
      });

      persistOrderOverrides(updated);
      return updated;
    });
  };

  const handleForceLaunchToCut = (orderId: string) => {
    setOrders((prev) => {
      const updated: ProductionOrder[] = prev.map((o) => {
        if (o.id !== orderId) return o;
        const stepStatus = resolveOrderRouteStepStatus(o, 'cutting');
        api
          .sendStageEvent({
            orderId: o.id,
            orderNumber: o.number,
            stage: 'cutting_fabric',
            status: 'in_progress',
            statusName: stepStatus,
            operator: session.employee.name,
            workplace: 'Диспетчерська',
            reason: `Примусовий запуск на етап: ${stepStatus}`,
          })
          .catch(() => {});

        return {
          ...o,
          status: stepStatus,
          fabricStatus: 'in_progress' as const,
          isUrgent: true,
          sortIndex: -1,
        };
      });
      persistOrderOverrides(updated);
      return updated;
    });
  };

  const handleSendDefectReport = (orderId: string, comment: string) => {
    handleSendMessage(orderId, `⚠️ Фіксація браку розкрою: ${comment}`, 'defect');
    alert('Повідомлення про брак надіслано в тред замовлення Диспетчеру!');
  };

  const handleSendMessage = (
    orderId: string,
    messageText: string,
    pauseReason?: PauseReasonCategory
  ) => {
    const roleTitle =
      currentRole === 'dispatcher'
        ? 'Диспетчер'
        : currentRole === 'cutter'
        ? 'Майстер Розкрою'
        : 'Майстер Збірки';

    setOrders((prev) => {
      const updated = prev.map((o) => {
        if (o.id !== orderId) return o;

        const newMsg = {
          id: `MSG-${Date.now()}`,
          orderId,
          sender: roleTitle,
          role: currentRole,
          message: messageText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        };

        const updatedStatus = pauseReason ? 'На паузі' : o.status;
        const updatedPauseDetails = pauseReason
          ? {
              reasonCategory: pauseReason,
              comment: messageText,
              pausedAt: new Date().toISOString(),
              pausedBy: roleTitle,
            }
          : o.pauseDetails;

        return {
          ...o,
          status: updatedStatus,
          pauseDetails: updatedPauseDetails,
          chatMessages: [...(o.chatMessages || []), newMsg],
        };
      });

      persistOrderOverrides(updated);
      return updated;
    });
  };

  const handleToggleUrgent = (orderId: string) => {
    setOrders((prev) => {
      const updated = prev.map((o) => {
        if (o.id !== orderId) return o;
        const nextUrgent = !o.isUrgent;
        return {
          ...o,
          isUrgent: nextUrgent,
          sortIndex: nextUrgent ? -1 : 0,
        };
      });

      const sorted = [...updated].sort((a, b) => {
        const aUrgent = a.sortIndex === -1 || a.isUrgent;
        const bUrgent = b.sortIndex === -1 || b.isUrgent;
        if (aUrgent && !bUrgent) return -1;
        if (!aUrgent && bUrgent) return 1;
        return 0;
      });

      persistOrderOverrides(sorted);
      return sorted;
    });
  };

  const currentDept =
    departments.find((d) => d.id === session.activeDepartmentId) || departments[0];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans flex flex-col">
      {/* 1. Компактний верхній рядок цеху та оператора */}
      <div className="bg-slate-900/90 border-b border-slate-800 px-4 py-1.5 select-none">
        <div className="w-full max-w-[1920px] mx-auto flex flex-wrap justify-between items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-sm">🏭</span>
            <span className="text-xs text-slate-400 font-medium">Виробничий цех:</span>
            {isDispatcherOrAdmin ? (
              <select
                value={session.activeDepartmentId || ''}
                onChange={(e) => handleDepartmentChange(e.target.value)}
                className="bg-slate-950 border border-slate-700 text-sky-400 font-black text-xs rounded-xl px-2.5 py-0.5 focus:outline-none cursor-pointer"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id} className="bg-slate-900 text-white">
                    {d.name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-xs font-black text-sky-400 font-mono bg-slate-950 px-2.5 py-0.5 rounded-xl border border-slate-800">
                {currentDept ? currentDept.name : 'Цех'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadFlightLog}
              className="flex items-center gap-1.5 bg-rose-950/80 hover:bg-rose-900 border border-rose-500/70 px-2.5 py-1 rounded-xl text-xs font-bold text-rose-200 transition-all cursor-pointer"
            >
              <span>📼</span>
              <span>Вивантажити лог</span>
            </button>

            <button
              type="button"
              onClick={() => setIsPinModalOpen(true)}
              className="flex items-center gap-2 bg-slate-950 hover:bg-slate-800 border border-slate-700/80 px-2.5 py-1 rounded-xl transition-all group cursor-pointer"
            >
              <span className="text-xs">👤</span>
              <span className="text-xs font-bold text-white group-hover:text-sky-300">
                {session.employee.name}
              </span>
              <span className="text-[10px] text-amber-400 font-mono bg-amber-950/60 border border-amber-800 px-1.5 py-0.2 rounded font-black">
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
          <div className="flex justify-center items-center py-20 text-slate-400 gap-3">
            <span className="animate-spin text-2xl">⏳</span>
            <span>Завантаження замовлень з BAS...</span>
          </div>
        ) : activeTab === 'technology' && session.employee.role === 'admin' ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 bg-slate-900 p-1.5 rounded-2xl border border-slate-800 w-fit">
              <button
                type="button"
                onClick={() => setTechSubTab('settings')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  techSubTab === 'settings'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-extrabold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                ⚙️ Налаштування та правила
              </button>
              <button
                type="button"
                onClick={() => setTechSubTab('departments')}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  techSubTab === 'departments'
                    ? 'bg-amber-500 text-slate-950 shadow-md font-extrabold'
                    : 'text-slate-400 hover:text-white'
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