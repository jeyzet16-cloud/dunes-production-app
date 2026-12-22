export interface OrderNumberCarrier {
  customerRefNumber?: string | null;
  customerOrderNumber?: string | null;
  orderNumber?: string | null;
  number?: string | null;
  customerName?: string | null;
}

/**
 * Головний номер замовлення для всіх екранів ERP:
 * пріоритет має № Покупця (сайт, напр. 26/26, 4/26);
 * якщо його немає (ручне замовлення) — повертає системний номер БАС.
 */
export function getPrimaryOrderNumber(obj: OrderNumberCarrier | null | undefined): string {
  if (!obj) return '';
  const ref = String(obj.customerRefNumber || '').trim();
  if (ref) return ref;
  return String(obj.customerOrderNumber || obj.orderNumber || obj.number || '').trim();
}

/**
 * Другорядний (системний) номер БАС для дрібного підпису поруч із № Покупця.
 * Повертає null, якщо № Покупця не заповнений або збігається з номером БАС.
 */
export function getSecondaryBasNumber(obj: OrderNumberCarrier | null | undefined): string | null {
  if (!obj) return null;
  const ref = String(obj.customerRefNumber || '').trim();
  if (!ref) return null;
  const bas = String(obj.customerOrderNumber || obj.orderNumber || obj.number || '').trim();
  return bas && bas !== ref ? bas : null;
}

/**
 * Парсер формату «Номер/Рік» (напр. 7062/25 -> 2025/7062, 4/26 -> 2026/4)
 */
function parseNumberSlashYear(raw: string): { year: number; seq: number } | null {
  const m = raw.trim().match(/^(\d+)\s*\/\s*(\d{2,4})$/);
  if (!m) return null;
  const seq = parseInt(m[1], 10);
  const rawYear = parseInt(m[2], 10);
  const year = rawYear < 100 ? 2000 + rawYear : rawYear;
  return { year, seq };
}

/**
 * Порівняння № Покупця із правильним сортуванням за роком і номером:
 * 7062/25 -> 1/26 -> 4/26 -> 26/26. Порожні номери завжди йдуть внизу списку.
 */
export function compareCustomerRefNumbers(
  aRaw: string | null | undefined,
  bRaw: string | null | undefined,
  direction: 'asc' | 'desc' = 'asc'
): number {
  const a = String(aRaw || '').trim();
  const b = String(bRaw || '').trim();

  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;

  const pA = parseNumberSlashYear(a);
  const pB = parseNumberSlashYear(b);

  let diff = 0;
  if (pA && pB) {
    diff = pA.year !== pB.year ? pA.year - pB.year : pA.seq - pB.seq;
  } else {
    diff = a.localeCompare(b, undefined, { numeric: true });
  }

  return direction === 'asc' ? diff : -diff;
}

/**
 * Універсальний пошук по № Покупця, номеру БАС та ПІБ клієнта
 */
export function matchesOrderSearch(obj: OrderNumberCarrier, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    String(obj.customerRefNumber || '').toLowerCase().includes(q) ||
    String(obj.customerOrderNumber || '').toLowerCase().includes(q) ||
    String(obj.orderNumber || '').toLowerCase().includes(q) ||
    String(obj.number || '').toLowerCase().includes(q) ||
    String(obj.customerName || '').toLowerCase().includes(q)
  );
}