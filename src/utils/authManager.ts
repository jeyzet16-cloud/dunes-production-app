import type { Department, Employee, AuthSession } from '../types/auth';
import { api } from '../api/client';

const STORAGE_DEPARTMENTS = 'dunes_departments_v1';
const STORAGE_EMPLOYEES = 'dunes_employees_v1';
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

// Базовий персонал цехів із встановленими PIN-кодами для планшетів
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

// Синхронізація цехів та працівників із базою 1С/BAS для всіх пристроїв
export async function syncStaffAndDepartmentsFromBas(): Promise<{
  departments: Department[];
  employees: Employee[];
}> {
  try {
    const data = await api.getStaffAndDepartments();
    if (data) {
      if (Array.isArray(data.departments) && data.departments.length > 0) {
        localStorage.setItem(STORAGE_DEPARTMENTS, JSON.stringify(data.departments));
      }
      if (Array.isArray(data.employees) && data.employees.length > 0) {
        localStorage.setItem(STORAGE_EMPLOYEES, JSON.stringify(data.employees));
      }
    }
  } catch {
    // при тимчасовій відсутності мережі працюємо з локальним кешем
  }
  return {
    departments: getDepartments(),
    employees: getEmployees(),
  };
}

function persistStaffAndDeptsToBas(departments: Department[], employees: Employee[]): void {
  api.saveStaffAndDepartments({ departments, employees }).catch(() => {});
}

export function getDepartments(): Department[] {
  try {
    const raw = localStorage.getItem(STORAGE_DEPARTMENTS);
    return raw ? JSON.parse(raw) : defaultDepartments;
  } catch {
    return defaultDepartments;
  }
}

export function saveDepartment(dept: Department): void {
  const all = getDepartments();
  const index = all.findIndex((d) => d.id === dept.id);
  const updated = index >= 0 ? all.map((d) => (d.id === dept.id ? dept : d)) : [...all, dept];
  localStorage.setItem(STORAGE_DEPARTMENTS, JSON.stringify(updated));
  persistStaffAndDeptsToBas(updated, getEmployees());
}

export function deleteDepartment(id: string): void {
  const updated = getDepartments().filter((d) => d.id !== id);
  localStorage.setItem(STORAGE_DEPARTMENTS, JSON.stringify(updated));
  persistStaffAndDeptsToBas(updated, getEmployees());
}

export function getEmployees(): Employee[] {
  try {
    const raw = localStorage.getItem(STORAGE_EMPLOYEES);
    return raw ? JSON.parse(raw) : defaultEmployees;
  } catch {
    return defaultEmployees;
  }
}

export function saveEmployee(emp: Employee): void {
  const all = getEmployees();
  const index = all.findIndex((e) => e.id === emp.id);
  const updated = index >= 0 ? all.map((e) => (e.id === emp.id ? emp : e)) : [...all, emp];
  localStorage.setItem(STORAGE_EMPLOYEES, JSON.stringify(updated));
  persistStaffAndDeptsToBas(getDepartments(), updated);
}

export function deleteEmployee(id: string): void {
  const updated = getEmployees().filter((e) => e.id !== id);
  localStorage.setItem(STORAGE_EMPLOYEES, JSON.stringify(updated));
  persistStaffAndDeptsToBas(getDepartments(), updated);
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
    employee: defaultEmployees[0],
    activeDepartmentId: defaultDepartments[0].id,
    loginTime: new Date().toISOString(),
  };
  localStorage.setItem(STORAGE_SESSION, JSON.stringify(defaultSession));
  return defaultSession;
}

export function logout(): void {
  localStorage.removeItem(STORAGE_SESSION);
}

export function setActiveDepartment(deptId: string): void {
  const session = getCurrentSession();
  session.activeDepartmentId = deptId;
  localStorage.setItem(STORAGE_SESSION, JSON.stringify(session));
}