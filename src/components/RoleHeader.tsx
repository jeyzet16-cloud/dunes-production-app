import React, { useState, useEffect } from 'react';
import type { UserRole, CuttingTableConfig } from '../types/domain';
import type { Employee } from '../types/auth';
import { getTechnologySettings, BAS_SETTINGS_UPDATED_EVENT } from '../utils/fabricParser';
import {
  syncUILayoutsFromBas,
  useWorkstationUILayout,
} from '../utils/uiLayoutManager';
import { UILayoutCustomizerModal } from './settings/UILayoutCustomizerModal';

interface RoleHeaderProps {
  currentRole: UserRole;
  onRoleChange: (role: UserRole) => void;
  activeWorkstationId?: string;
  onSelectWorkstation?: (table: CuttingTableConfig) => void;
  employee?: Employee;
  activeTab: 'orders' | 'technology';
  onTabChange: (tab: 'orders' | 'technology') => void;
  isAdmin?: boolean;
}

export const getTableRoleType = (table: CuttingTableConfig): UserRole => {
  if (table.is2dCutting) return 'cutter';
  if (
    table.is1dProfileCutting ||
    (table.is1dRollCutting && !table.isAssemblyTable && !table.isIntermediateTable)
  ) {
    return 'cutter_1d';
  }
  return 'assembler';
};

export const getTableBadgeIcon = (table: CuttingTableConfig): string => {
  if (table.is2dCutting) return '✂️';
  if (table.is1dProfileCutting) return '📐';
  if (table.is1dRollCutting && !table.isAssemblyTable && !table.isIntermediateTable) return '🎞️';
  if (table.isIntermediateTable) return '⚙️';
  if (table.acceptsRepairDisassembly && !table.isAssemblyTable) return '🔧';
  return '🛠️';
};

export const RoleHeader: React.FC<RoleHeaderProps> = ({
  currentRole,
  onRoleChange,
  activeWorkstationId,
  onSelectWorkstation,
  employee,
  activeTab,
  onTabChange,
  isAdmin = false,
}) => {
  const [settingsVersion, setSettingsVersion] = useState(0);
  const settings = React.useMemo(() => getTechnologySettings(), [settingsVersion]);
  const allActiveTables = (settings.cuttingTables || []).filter((t) => t.isActive !== false);
  const [isCustomizerOpen, setIsCustomizerOpen] = useState(false);

  const effectiveTableId =
    currentRole === 'dispatcher'
      ? 'dispatcher'
      : activeWorkstationId || allActiveTables[0]?.id || 'table-1';

  const effectiveTableName =
    currentRole === 'dispatcher'
      ? 'Пульт Диспетчера'
      : allActiveTables.find((t) => t.id === effectiveTableId)?.name || 'Робочий стіл';

  // Підтримуємо живі CSS-змінні для поточного столу та майстра
  useWorkstationUILayout(effectiveTableId, employee?.id);

  useEffect(() => {
    syncUILayoutsFromBas();
    const handleSettingsUpdated = () => setSettingsVersion((v) => v + 1);
    window.addEventListener(BAS_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
    return () => window.removeEventListener(BAS_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
  }, []);

  const isDispatcherOrAdmin =
    isAdmin || !employee || employee.role === 'admin' || employee.role === 'dispatcher';

  const assignedTableIds = React.useMemo(() => {
    if (!employee) return [];
    const list = new Set<string>();
    if (Array.isArray(employee.workstationIds)) {
      employee.workstationIds.forEach((id) => list.add(id));
    }
    if (employee.workstationId) {
      list.add(employee.workstationId);
    }
    return Array.from(list);
  }, [employee]);

  const visibleTables = React.useMemo(() => {
    if (isDispatcherOrAdmin || assignedTableIds.length === 0) {
      return allActiveTables;
    }
    const filtered = allActiveTables.filter((t) => assignedTableIds.includes(t.id));
    return filtered.length > 0 ? filtered : allActiveTables;
  }, [allActiveTables, isDispatcherOrAdmin, assignedTableIds]);

  return (
    <>
      <header className="bg-slate-900 border-b border-slate-800 px-3 sm:px-4 py-2 sticky top-0 z-40 shadow-lg select-none">
        <div className="w-full max-w-[1920px] mx-auto flex flex-wrap justify-between items-center gap-3">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-9 h-9 rounded-xl bg-sky-600/20 border border-sky-500/30 flex items-center justify-center text-lg shadow-inner">
              🏭
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-black text-white tracking-wide leading-tight">
                Панель Виробництва Дюнес
              </h1>
              <p className="text-xs text-slate-400">Пости та етапи маршрутів цеху</p>
            </div>
          </div>

          {/* ПРЯМІ КНОПКИ РОБОЧИХ ПОСТІВ / ЕТАПІВ ЦЕХУ */}
          <div className="flex items-center bg-slate-950 p-1.5 rounded-xl border border-slate-800 shadow-inner gap-1.5 overflow-x-auto max-w-full touch-pan-x">
            {isDispatcherOrAdmin && (
              <button
                type="button"
                onClick={() => onRoleChange('dispatcher')}
                className={`min-h-[42px] px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-all flex items-center gap-1.5 cursor-pointer ${
                  activeTab === 'orders' && currentRole === 'dispatcher'
                    ? 'bg-sky-600 text-white shadow-md'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <span>👨‍💼</span>
                <span>Диспетчер</span>
              </button>
            )}

            {visibleTables.map((table) => {
              const targetRole = getTableRoleType(table);
              const icon = getTableBadgeIcon(table);
              const isSelected =
                activeTab === 'orders' &&
                currentRole === targetRole &&
                activeWorkstationId === table.id;

              const activeColorClass =
                targetRole === 'cutter'
                  ? 'bg-emerald-600 text-white shadow-md'
                  : targetRole === 'cutter_1d'
                  ? 'bg-cyan-600 text-white shadow-md'
                  : table.isIntermediateTable
                  ? 'bg-indigo-600 text-white shadow-md'
                  : 'bg-purple-600 text-white shadow-md';

              return (
                <button
                  key={table.id}
                  type="button"
                  onClick={() => {
                    if (onSelectWorkstation) {
                      onSelectWorkstation(table);
                    } else {
                      onRoleChange(targetRole);
                    }
                  }}
                  className={`min-h-[42px] px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-all flex items-center gap-1.5 cursor-pointer ${
                    isSelected ? activeColorClass : 'text-slate-300 hover:text-white'
                  }`}
                  title={`Відкрити робочий пост «${table.name}»`}
                >
                  <span>{icon}</span>
                  <span>{table.name}</span>
                </button>
              );
            })}
          </div>

          {/* Права група: Налаштування вигляду для майстра + Технологічні налаштування для Адміна */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsCustomizerOpen(!isCustomizerOpen)}
              className={`min-h-[42px] px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 border cursor-pointer ${
                isCustomizerOpen
                  ? 'bg-amber-500 border-amber-300 text-slate-950 font-black shadow-md'
                  : 'bg-slate-950 border-slate-700 text-amber-300 hover:border-amber-500/70'
              }`}
              title="Налаштувати розміри кнопок, сітку та розташування блоків під себе"
            >
              <span>🎨</span>
              <span>Вигляд</span>
            </button>

            {isAdmin ? (
              <>
                <button
                  type="button"
                  onClick={() => onTabChange('orders')}
                  className={`min-h-[42px] px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 border cursor-pointer ${
                    activeTab === 'orders'
                      ? 'bg-sky-950 border-sky-500 text-sky-300'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  <span>📑</span>
                  <span>Робочий стіл</span>
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange('technology')}
                  className={`min-h-[42px] px-3.5 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all flex items-center gap-1.5 border cursor-pointer ${
                    activeTab === 'technology'
                      ? 'bg-amber-500 border-amber-400 text-slate-950 font-black shadow-md'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  <span>⚙️</span>
                  <span>Налаштування</span>
                </button>
              </>
            ) : (
              <div className="text-xs text-emerald-400 font-mono font-bold pl-1">
                Постів: {visibleTables.length}
              </div>
            )}
          </div>
        </div>
      </header>

      <UILayoutCustomizerModal
        isOpen={isCustomizerOpen}
        onClose={() => setIsCustomizerOpen(false)}
        tableId={effectiveTableId}
        tableName={effectiveTableName}
        employeeId={employee?.id || 'default'}
        employeeName={employee?.name || 'Майстер'}
        isAdmin={isDispatcherOrAdmin}
      />
    </>
  );
};

export default RoleHeader;