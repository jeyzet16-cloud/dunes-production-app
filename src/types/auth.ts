export type EmployeeRole = 'dispatcher' | 'cutter_2d' | 'cutter_1d' | 'assembler' | 'admin';

export interface Department {
  id: string;
  name: string;
  warehouseName: string;
  productCategories: string[];
  workstationIds: string[];
  isActive: boolean;
  createdAt: string;
}

export interface Employee {
  id: string;
  name: string;
  role: EmployeeRole;
  departmentId?: string;
  workstationId?: string;
  workstationIds?: string[]; // Закріплені робочі столи / етапи працівника
  pinCode: string;
  login?: string;
  password?: string;
  isActive: boolean;
}

export interface AuthSession {
  employee: Employee;
  activeDepartmentId?: string;
  loginTime: string;
}