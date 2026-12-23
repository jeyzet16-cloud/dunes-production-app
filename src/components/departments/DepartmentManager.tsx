import React, { useState, useEffect } from 'react';
import type { Department, Employee, EmployeeRole } from '../../types/auth';
import type { CuttingTableConfig } from '../../types/domain';
import {
  getDepartments,
  saveDepartment,
  deleteDepartment,
  getEmployees,
  saveEmployee,
  deleteEmployee,
  syncStaffAndDepartmentsFromBas,
} from '../../utils/authManager';
import { getTechnologySettings } from '../../utils/fabricParser';
import { getTableBadgeIcon } from '../RoleHeader';

const deriveEmployeeRoleFromTables = (
  selectedIds: string[],
  allTables: CuttingTableConfig[],
  fallbackRole: EmployeeRole
): EmployeeRole => {
  if (fallbackRole === 'dispatcher' || fallbackRole === 'admin') return fallbackRole;
  const firstTable = allTables.find((t) => selectedIds.includes(t.id));
  if (!firstTable) return fallbackRole;
  if (firstTable.is2dCutting) return 'cutter_2d';
  if (
    firstTable.is1dProfileCutting ||
    (firstTable.is1dRollCutting && !firstTable.isAssemblyTable && !firstTable.isIntermediateTable)
  ) {
    return 'cutter_1d';
  }
  return 'assembler';
};

export const DepartmentManager: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'depts' | 'employees'>('employees');
  const [departments, setDepartments] = useState<Department[]>(getDepartments);
  const [employees, setEmployees] = useState<Employee[]>(getEmployees);

  useEffect(() => {
    syncStaffAndDepartmentsFromBas().then(({ departments: freshDepts, employees: freshEmps }) => {
      setDepartments(freshDepts);
      setEmployees(freshEmps);
    });
  }, []);

  const cuttingTables = getTechnologySettings().cuttingTables || [];

  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptWarehouse, setNewDeptWarehouse] = useState('');

  const [newEmpName, setNewEmpName] = useState('');
  const [newEmpRole, setNewEmpRole] = useState<EmployeeRole>('assembler');
  const [newEmpDept, setNewEmpDept] = useState(departments[0]?.id || '');
  const [newEmpWorkstationIds, setNewEmpWorkstationIds] = useState<string[]>([]);
  const [newEmpPin, setNewEmpPin] = useState('');

  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);

  const toggleWorkstationInList = (list: string[], id: string): string[] =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  const handleCreateDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeptName.trim()) return;

    const newDept: Department = {
      id: `dept-${Date.now()}`,
      name: newDeptName.trim(),
      warehouseName: newDeptWarehouse.trim() || 'Виробництво',
      productCategories: [],
      workstationIds: [],
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    try {
      await saveDepartment(newDept);
      setDepartments(getDepartments());
      setNewDeptName('');
      setNewDeptWarehouse('');
    } catch (err: any) {
      alert(`Помилка збереження цеху в BAS: ${err?.message || err}`);
    }
  };

  const handleSaveEditedDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDept || !editingDept.name.trim()) return;
    try {
      await saveDepartment(editingDept);
      setDepartments(getDepartments());
      setEditingDept(null);
    } catch (err: any) {
      alert(`Помилка збереження змін цеху в BAS: ${err?.message || err}`);
    }
  };

  const handleDeleteDept = async (id: string) => {
    if (confirm('Видалити цей цех?')) {
      try {
        await deleteDepartment(id);
        setDepartments(getDepartments());
      } catch (err: any) {
        alert(`Помилка видалення цеху в BAS: ${err?.message || err}`);
      }
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmpName.trim() || newEmpPin.length !== 4) {
      alert('Вкажіть ПІБ працівника та 4-значний PIN-код!');
      return;
    }

    const effectiveRole = deriveEmployeeRoleFromTables(
      newEmpWorkstationIds,
      cuttingTables,
      newEmpRole
    );

    const newEmp: Employee = {
      id: `emp-${Date.now()}`,
      name: newEmpName.trim(),
      role: effectiveRole,
      departmentId: newEmpDept || undefined,
      workstationId: newEmpWorkstationIds[0] || undefined,
      workstationIds: newEmpWorkstationIds,
      pinCode: newEmpPin,
      isActive: true,
    };

    try {
      await saveEmployee(newEmp);
      setEmployees(getEmployees());
      setNewEmpName('');
      setNewEmpPin('');
      setNewEmpWorkstationIds([]);
    } catch (err: any) {
      alert(`Помилка збереження працівника в BAS: ${err?.message || err}`);
    }
  };

  const handleSaveEditedEmp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmp || !editingEmp.name.trim() || editingEmp.pinCode.length !== 4) {
      alert('Вкажіть ПІБ працівника та 4-значний PIN-код!');
      return;
    }

    const selectedIds =
      editingEmp.workstationIds && editingEmp.workstationIds.length > 0
        ? editingEmp.workstationIds
        : editingEmp.workstationId
        ? [editingEmp.workstationId]
        : [];

    const effectiveRole = deriveEmployeeRoleFromTables(
      selectedIds,
      cuttingTables,
      editingEmp.role
    );

    try {
      await saveEmployee({
        ...editingEmp,
        role: effectiveRole,
        workstationId: selectedIds[0] || undefined,
        workstationIds: selectedIds,
      });
      setEmployees(getEmployees());
      setEditingEmp(null);
    } catch (err: any) {
      alert(`Помилка оновлення працівника в BAS: ${err?.message || err}`);
    }
  };

  const handleDeleteEmployee = async (id: string) => {
    if (confirm('Видалити співробітника?')) {
      try {
        await deleteEmployee(id);
        setEmployees(getEmployees());
      } catch (err: any) {
        alert(`Помилка видалення працівника в BAS: ${err?.message || err}`);
      }
    }
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-6 select-none">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <span>🏭</span> Персонал, прив&apos;язка до Постів / Етапів та Цехи
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Закріпіть за кожним майстром один або декілька робочих постів (столів/етапів) — при вході за PIN-кодом він одразу потрапляє на свої пости.
          </p>
        </div>

        <div className="flex items-center gap-2 bg-slate-950 p-1.5 rounded-2xl border border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('employees')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'employees'
                ? 'bg-sky-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Співробітники ({employees.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('depts')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === 'depts'
                ? 'bg-sky-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Цехи ({departments.length})
          </button>
        </div>
      </div>

      {activeTab === 'depts' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateDept}
            className="bg-slate-950 p-4 rounded-2xl border border-slate-800 flex flex-wrap items-center gap-3"
          >
            <input
              type="text"
              placeholder="Назва цеху..."
              value={newDeptName}
              onChange={(e) => setNewDeptName(e.target.value)}
              className="flex-1 min-w-[240px] bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
            <input
              type="text"
              placeholder="Склад у BAS..."
              value={newDeptWarehouse}
              onChange={(e) => setNewDeptWarehouse(e.target.value)}
              className="w-56 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              className="px-5 py-2 bg-sky-600 hover:bg-sky-500 text-white font-bold rounded-xl text-xs cursor-pointer"
            >
              + Додати цех
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {departments.map((dept) => (
              <div
                key={dept.id}
                className="bg-slate-950 p-5 rounded-2xl border border-slate-800 flex flex-col justify-between gap-4"
              >
                <div>
                  <h3 className="font-bold text-white text-base">{dept.name}</h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Склад: <b className="text-slate-200">{dept.warehouseName}</b>
                  </p>
                </div>
                <div className="flex justify-between items-center pt-3 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setEditingDept(dept)}
                    className="text-sky-400 text-xs font-bold cursor-pointer"
                  >
                    ✏️ Редагувати
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteDept(dept.id)}
                    className="text-red-400 text-xs font-bold cursor-pointer"
                  >
                    Видалити
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'employees' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateEmployee}
            className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3"
          >
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                placeholder="ПІБ працівника..."
                value={newEmpName}
                onChange={(e) => setNewEmpName(e.target.value)}
                className="flex-1 min-w-[200px] bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
              />
              <select
                value={newEmpRole}
                onChange={(e) => setNewEmpRole(e.target.value as EmployeeRole)}
                className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white cursor-pointer"
              >
                <option value="assembler">Оператор цеху (За прив&apos;язаними постами)</option>
                <option value="dispatcher">Головний Диспетчер (Усі пости)</option>
                <option value="admin">Адміністратор (Повний доступ)</option>
              </select>
              <select
                value={newEmpDept}
                onChange={(e) => setNewEmpDept(e.target.value)}
                className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white cursor-pointer"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="PIN (4 цифри)"
                maxLength={4}
                value={newEmpPin}
                onChange={(e) => setNewEmpPin(e.target.value.replace(/\D/g, ''))}
                className="w-28 bg-slate-900 border border-amber-500/60 rounded-xl px-3 py-2 text-xs text-amber-300 font-mono font-bold text-center"
              />
              <button
                type="submit"
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-xl text-xs cursor-pointer"
              >
                + Додати працівника
              </button>
            </div>

            {newEmpRole !== 'dispatcher' && newEmpRole !== 'admin' && (
              <div className="pt-2 border-t border-slate-800 space-y-1.5">
                <span className="text-[11px] font-bold text-amber-300 block">
                  🎯 Відмітьте робочі пости / етапи, на яких працює цей майстер:
                </span>
                <div className="flex flex-wrap gap-2">
                  {cuttingTables.map((tbl) => {
                    const isChecked = newEmpWorkstationIds.includes(tbl.id);
                    return (
                      <button
                        key={tbl.id}
                        type="button"
                        onClick={() =>
                          setNewEmpWorkstationIds((prev) => toggleWorkstationInList(prev, tbl.id))
                        }
                        className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                          isChecked
                            ? 'bg-sky-600/30 border-sky-400 text-white shadow'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        <span>{isChecked ? '✓' : '+'}</span>
                        <span>{getTableBadgeIcon(tbl)}</span>
                        <span>{tbl.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {employees.map((emp) => {
              const dept = departments.find((d) => d.id === emp.departmentId);
              const empTableIds =
                emp.workstationIds && emp.workstationIds.length > 0
                  ? emp.workstationIds
                  : emp.workstationId
                  ? [emp.workstationId]
                  : [];
              const assignedTables = cuttingTables.filter((t) => empTableIds.includes(t.id));

              return (
                <div
                  key={emp.id}
                  className="bg-slate-950 p-4 rounded-2xl border border-slate-800 flex flex-col justify-between gap-3 shadow-md"
                >
                  <div className="space-y-1.5">
                    <div className="flex justify-between items-start">
                      <h4 className="font-bold text-white text-sm">{emp.name}</h4>
                      <span className="text-xs font-mono font-black text-amber-400 bg-amber-950/60 border border-amber-800 px-2 py-0.5 rounded-lg">
                        PIN: {emp.pinCode}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-400">
                      Цех: <b className="text-slate-200">{dept ? dept.name : 'Усі цехи'}</b>
                    </div>

                    {emp.role === 'admin' || emp.role === 'dispatcher' ? (
                      <span className="inline-block px-2 py-0.5 rounded bg-sky-950 border border-sky-700 text-sky-300 text-[11px] font-bold">
                        {emp.role === 'admin' ? '⚙️ Адміністратор (Усі пости)' : '👨‍💼 Диспетчер (Усі пости)'}
                      </span>
                    ) : assignedTables.length > 0 ? (
                      <div className="space-y-1 pt-1">
                        <span className="text-[10px] font-bold uppercase text-emerald-400 block">
                          Закріплені пости / етапи ({assignedTables.length}):
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {assignedTables.map((t) => (
                            <span
                              key={t.id}
                              className="px-2 py-0.5 rounded-lg bg-emerald-950/70 border border-emerald-600/60 text-emerald-200 text-[11px] font-bold"
                            >
                              {getTableBadgeIcon(t)} {t.name}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <span className="text-[11px] text-amber-300 block italic">
                        Вільний вибір постів у цеху
                      </span>
                    )}
                  </div>

                  <div className="flex justify-between items-center pt-2 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingEmp({
                          ...emp,
                          workstationIds: empTableIds,
                        })
                      }
                      className="text-sky-400 hover:text-sky-300 text-xs font-bold px-2 py-1 rounded cursor-pointer"
                    >
                      ✏️ Прив&apos;язати пости
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteEmployee(emp.id)}
                      className="text-red-400 hover:text-red-300 text-xs font-bold px-2 py-1 rounded cursor-pointer"
                    >
                      Видалити
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {editingDept && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveEditedDept}
            className="bg-slate-900 border-2 border-sky-500/80 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-white">Редагування цеху</h3>
            <input
              type="text"
              value={editingDept.name}
              onChange={(e) => setEditingDept({ ...editingDept, name: e.target.value })}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white"
            />
            <input
              type="text"
              value={editingDept.warehouseName}
              onChange={(e) => setEditingDept({ ...editingDept, warehouseName: e.target.value })}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingDept(null)}
                className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl text-xs cursor-pointer"
              >
                Скасувати
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-sky-600 text-white font-bold rounded-xl text-xs cursor-pointer"
              >
                Зберегти
              </button>
            </div>
          </form>
        </div>
      )}

      {editingEmp && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveEditedEmp}
            className="bg-slate-900 border-2 border-sky-500/80 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex justify-between items-center border-b border-slate-800 pb-2">
              <h3 className="text-base font-bold text-white">
                Редагування працівника та закріплення постів
              </h3>
              <button
                type="button"
                onClick={() => setEditingEmp(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400 block mb-1">ПІБ працівника:</label>
                <input
                  type="text"
                  value={editingEmp.name}
                  onChange={(e) => setEditingEmp({ ...editingEmp, name: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">PIN-код (4 цифри):</label>
                <input
                  type="text"
                  maxLength={4}
                  value={editingEmp.pinCode}
                  onChange={(e) =>
                    setEditingEmp({ ...editingEmp, pinCode: e.target.value.replace(/\D/g, '') })
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-amber-300 font-mono font-bold text-center"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400 block mb-1">Рівень доступу:</label>
                <select
                  value={
                    editingEmp.role === 'admin' || editingEmp.role === 'dispatcher'
                      ? editingEmp.role
                      : 'assembler'
                  }
                  onChange={(e) =>
                    setEditingEmp({ ...editingEmp, role: e.target.value as EmployeeRole })
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white cursor-pointer"
                >
                  <option value="assembler">Оператор цеху (Робочі пости)</option>
                  <option value="dispatcher">Диспетчер</option>
                  <option value="admin">Адміністратор</option>
                </select>
              </div>

              <div>
                <label className="text-xs text-slate-400 block mb-1">Закріплений цех:</label>
                <select
                  value={editingEmp.departmentId || ''}
                  onChange={(e) =>
                    setEditingEmp({ ...editingEmp, departmentId: e.target.value || undefined })
                  }
                  className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white cursor-pointer"
                >
                  <option value="">-- Усі цехи --</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {editingEmp.role !== 'admin' && editingEmp.role !== 'dispatcher' && (
              <div className="space-y-2 pt-2 border-t border-slate-800">
                <label className="text-xs font-bold text-amber-300 block">
                  🎯 Закріплені робочі пости / етапи (можна обрати декілька):
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {cuttingTables.map((tbl) => {
                    const currentIds = editingEmp.workstationIds || [];
                    const isChecked = currentIds.includes(tbl.id);
                    return (
                      <button
                        key={tbl.id}
                        type="button"
                        onClick={() =>
                          setEditingEmp({
                            ...editingEmp,
                            workstationIds: toggleWorkstationInList(currentIds, tbl.id),
                          })
                        }
                        className={`p-2.5 rounded-xl text-xs font-bold border text-left transition-all cursor-pointer flex items-center gap-2 ${
                          isChecked
                            ? 'bg-emerald-950 border-emerald-400 text-emerald-200 shadow'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        <span>{isChecked ? '✓' : '+'}</span>
                        <span>{getTableBadgeIcon(tbl)}</span>
                        <span className="truncate">{tbl.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setEditingEmp(null)}
                className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl text-xs cursor-pointer"
              >
                Скасувати
              </button>
              <button
                type="submit"
                className="px-5 py-2 bg-sky-600 hover:bg-sky-500 text-white font-bold rounded-xl text-xs shadow-md cursor-pointer"
              >
                Зберегти зміни
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};