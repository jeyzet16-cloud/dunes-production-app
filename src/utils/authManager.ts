import type { Department, Employee, AuthSession } from '../types/auth';
import { api } from '../api/client';

export const BAS_STAFF_UPDATED_EVENT = 'dunes_bas_staff_updated';
const STORAGE_SESSION = 'dunes_active_session_v1';

// Базові цехи підприємства за замовчуванням
const defaultDepartments: Department[] = [
  {
    id: 'dept-roller',
    name: 'Цех №1: Рулонні штори',
    warehouseName: 'Виробництво (Ролети)',
    productCategories: ['Ролети Classic', 'День-Ніч', 'Mini'],
    workstationIds: ['table-1', 'table-2', 'saw-1'],
    isActive: true,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'dept-vertical',
    name: 'Цех №2: Вертикальні жалюзі',
    warehouseName: 'Виробництво (Вертикальні)',
    productCategories: ['Вертикальні 89мм', 'Вертикальні 127мм'],
    workstationIds: ['slat-cutter-1', 'profile-saw-2'],
    isActive: true,
    createdAt: new Date().toISOString(),
  },
  {
    id: 'dept-horizontal',
    name: 'Цех №3: Горизонтальні жалюзі',
    warehouseName: 'Виробництво (Горизонтальні)',
    productCategories: ['Горизонтальні 25мм', 'Горизонтальні 16мм'],
    workstationIds: ['horiz-machine-1'],
    isActive: true,
    createdAt: new Date().toISOString(),
  },
];

// Базовий персонал цехів із встановленими PIN-кодами для планшетів (fallback до першого завантаження з BAS)
const defaultEmployees: Employee[] = [
  {
    id: 'emp-dispatcher',
    name: 'Головний Диспетчер',
    role: 'dispatcher',
    pinCode: '0000',
    login: 'dispatcher',
    isActive: true,
  },
  {
    id: 'emp-cutter-roller',
    name: 'Олександр (Розкрій тканини)',
    role: 'cutter_2d',
    departmentId: 'dept-roller',
    workstationId: 'table-1',
    pinCode: '1111',
    isActive: true,
  },
  {
    id: 'emp-saw-roller',
    name: 'Михайло (Порізка профілів)',
    role: 'cutter_1d',
    departmentId: 'dept-roller',
    workstationId: 'saw-1',
    pinCode: '2222',
    isActive: true,
  },
  {
    id: 'emp-admin',
    name: 'Адміністратор (Технолог)',
    role: 'admin',
    pinCode: '9999',
    login: 'admin',
    isActive: true,
  },
  {
    id: 'emp-assembler-roller',
    name: 'Тарас (Стіл збірки ролет)',
    role: 'assembler',
    departmentId: 'dept-roller',
    pinCode: '3333',
    isActive: true,
  },
  {
    id: 'emp-cutter-vertical',
    name: 'Ігор (Ламелі вертикалок)',
    role: 'cutter_1d',
    departmentId: 'dept-vertical',
    workstationId: 'slat-cutter-1',
    pinCode: '4444',
    isActive: true,
  },
];

let inMemoryDepartments: Department[] = defaultDepartments;
let inMemoryEmployees: Employee[] = defaultEmployees;

function emitStaffUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BAS_STAFF_UPDATED_EVENT));
  }
}

// Синхронізація цехів та працівників із базою 1С/BAS для всіх пристроїв (без localStorage)
export async function syncStaffAndDepartmentsFromBas(): Promise<{
  departments: Department[];
  employees: Employee[];
}> {
  try {
    const data = await api.getStaffAndDepartments();
    if (data) {
      if (Array.isArray(data.departments) && data.departments.length > 0) {
        inMemoryDepartments = data.departments;
      }
      if (Array.isArray(data.employees) && data.employees.length > 0) {
        inMemoryEmployees = data.employees;
      }

      // Валідуємо та оновлюємо поточну PIN-сесію за свіжими даними BAS
      const current = getCurrentSession();
      const freshEmp = inMemoryEmployees.find((e) => e.id === current.employee.id);
      const activeDeptValid = inMemoryDepartments.some(
        (d) => d.id === current.activeDepartmentId
      );
      if (freshEmp && freshEmp.isActive) {
        const syncedSession: AuthSession = {
          ...current,
          employee: freshEmp,
          activeDepartmentId: activeDeptValid
            ? current.activeDepartmentId
            : freshEmp.departmentId || inMemoryDepartments[0]?.id,
        };
        try {
          localStorage.setItem(STORAGE_SESSION, JSON.stringify(syncedSession));
        } catch {}
      } else if (!activeDeptValid && inMemoryDepartments[0]?.id) {
        try {
          localStorage.setItem(
            STORAGE_SESSION,
            JSON.stringify({
              ...current,
              activeDepartmentId: inMemoryDepartments[0].id,
            })
          );
        } catch {}
      }

      emitStaffUpdated();
    }
  } catch {
    // при тимчасовій відсутності мережі залишаємо дані в пам'яті
  }
  return {
    departments: getDepartments(),
    employees: getEmployees(),
  };
}

async function persistStaffAndDeptsToBas(
  departments: Department[],
  employees: Employee[]
): Promise<void> {
  await api.saveStaffAndDepartments({ departments, employees });
}

export function getDepartments(): Department[] {
  return inMemoryDepartments;
}

export async function saveDepartment(dept: Department): Promise<void> {
  const all = getDepartments();
  const index = all.findIndex((d) => d.id === dept.id);
  const updated = index >= 0 ? all.map((d) => (d.id === dept.id ? dept : d)) : [...all, dept];
  await persistStaffAndDeptsToBas(updated, getEmployees());
  inMemoryDepartments = updated;
  emitStaffUpdated();
}

export async function deleteDepartment(id: string): Promise<void> {
  const updated = getDepartments().filter((d) => d.id !== id);
  await persistStaffAndDeptsToBas(updated, getEmployees());
  inMemoryDepartments = updated;
  emitStaffUpdated();
}

export function getEmployees(): Employee[] {
  return inMemoryEmployees;
}

export async function saveEmployee(emp: Employee): Promise<void> {
  const all = getEmployees();
  const index = all.findIndex((e) => e.id === emp.id);
  const updated = index >= 0 ? all.map((e) => (e.id === emp.id ? emp : e)) : [...all, emp];
  await persistStaffAndDeptsToBas(getDepartments(), updated);
  inMemoryEmployees = updated;
  emitStaffUpdated();
}

export async function deleteEmployee(id: string): Promise<void> {
  const updated = getEmployees().filter((e) => e.id !== id);
  await persistStaffAndDeptsToBas(getDepartments(), updated);
  inMemoryEmployees = updated;
  emitStaffUpdated();
}

export function loginWithPin(pin: string): AuthSession | null {
  const employees = getEmployees();
  // Безпечне порівняння рядків з очищенням від пробілів
  const cleanInput = String(pin).trim();
  const matched = employees.find(
    (e) => String(e.pinCode).trim() === cleanInput && e.isActive
  );
  if (!matched) return null;

  const session: AuthSession = {
    employee: matched,
    activeDepartmentId: matched.departmentId || getDepartments()[0]?.id,
    loginTime: new Date().toISOString(),
  };

  localStorage.setItem(STORAGE_SESSION, JSON.stringify(session));
  return session;
}

export function getCurrentSession(): AuthSession {
  try {
    const raw = localStorage.getItem(STORAGE_SESSION);
    if (raw) return JSON.parse(raw);
  } catch {
    // fallback
  }

  // За замовчуванням — відкриваємо сесію Диспетчера
  const defaultSession: AuthSession = {
    employee: inMemoryEmployees[0] || defaultEmployees[0],
    activeDepartmentId: inMemoryDepartments[0]?.id || defaultDepartments[0].id,
    loginTime: new Date().toISOString(),
  };
  try {
    localStorage.setItem(STORAGE_SESSION, JSON.stringify(defaultSession));
  } catch {}
  return defaultSession;
}

export function logout(): void {
  localStorage.removeItem(STORAGE_SESSION);
}

export function setActiveDepartment(deptId: string): void {
  const session = getCurrentSession();
  session.activeDepartmentId = deptId;
  try {
    localStorage.setItem(STORAGE_SESSION, JSON.stringify(session));
  } catch {}
}