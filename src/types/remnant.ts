export interface RemnantItem {
  id: string;
  code: string; // e.g. REM-2D-0104
  category: 'fabric' | 'profile' | 'slat';
  materialName: string;
  widthMm: number;
  heightMm: number; // Для профілів (1D) heightMm виступає довжиною
  location: string; // Стелаж / Комірка в цеху
  createdAt: string;
  isUsed: boolean;
  usedByOrderId?: string;
  usedAt?: string;
}

export interface RemnantMatchResult {
  taskId: string;
  orderNumber: string;
  productName: string;
  cutWidthMm: number;
  cutHeightMm: number;
  remnant: RemnantItem;
}