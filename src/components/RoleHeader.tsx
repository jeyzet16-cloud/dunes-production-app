import React, { useState, useEffect } from 'react';
import type { UserRole, CuttingTableConfig } from '../types/domain';
import type { Employee } from '../types/auth';
import { getTechnologySettings } from '../utils/fabricParser';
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
  const settings = getTechnologySettings();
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
      <header className="bg-slate-900 border-b border-slate-800 px-4 py-2 sticky top-0 z-40 shadow-lg select-none">
        <div className="w-full max-w-[1920px] mx-auto flex flex-wrap justify-between items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-sky-600/20 border border-sky-500/30 flex items-center justify-center text-base shadow-inner">
              🏭
            </div>
            <div>
              <h1 className="text-sm font-black text-white tracking-wide leading-tight">
                Панель Виробництва Дюнес
              </h1>
              <p className="text-[10px] text-slate-400">Пости та етапи маршрутів цеху</p>
            </div>
          </div>

          {/* ПРЯМІ КНОПКИ РОБОЧИХ ПОСТІВ / ЕТАПІВ ЦЕХУ */}
          <div className="flex flex-wrap items-center bg-slate-950 p-1 rounded-xl border border-slate-800 shadow-inner gap-1">
            {isDispatcherOrAdmin && (
              <button
                type="button"
                onClick={() => onRoleChange('dispatcher')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                  activeTab === 'orders' && currentRole === 'dispatcher'
                    ? 'bg-sky-600 text-white shadow-md'
                    : 'text-slate-400 hover:text-slate-200'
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
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    isSelected ? activeColorClass : 'text-slate-400 hover:text-slate-200'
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
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsCustomizerOpen(!isCustomizerOpen)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 border cursor-pointer ${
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
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 border cursor-pointer ${
                    activeTab === 'orders'
                      ? 'bg-sky-950 border-sky-500 text-sky-300'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <span>📑</span>
                  <span>Робочий стіл</span>
                </button>
                <button
                  type="button"
                  onClick={() => onTabChange('technology')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 border cursor-pointer ${
                    activeTab === 'technology'
                      ? 'bg-amber-500 border-amber-400 text-slate-950 font-black shadow-md'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <span>⚙️</span>
                  <span>Налаштування</span>
                </button>
              </>
            ) : (
              <div className="text-[11px] text-emerald-400 font-mono font-bold pl-1">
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