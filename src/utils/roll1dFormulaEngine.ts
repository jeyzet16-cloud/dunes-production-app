import type {
  ProductItem,
  ComponentSpecificationItem,
  CuttingTableConfig,
  TechnologySettings,
  CatalogItem,
  CatalogGroup,
} from '../types/domain';
import { doesItemMatchStepSelection } from './routeEngine';

export interface Roll1DFormulaRule {
  id: string;
  name: string;
  enabled: boolean;
  // Прив'язка до ВИРОБІВ з дерева BAS (папки та конкретні товари)
  productFolderIds: string[];
  productItemIds: string[];
  // Прив'язка до МАТЕРІАЛІВ / ТКАНИН з дерева BAS (якщо порожньо — діє для всіх 1D-матеріалів виробу)
  materialFolderIds: string[];
  materialItemIds: string[];
  // Прив'язка до НОМЕНКЛАТУРИ-ЛІЧИЛЬНИКА C з дерева BAS (напр. бігунок, вантаж ламелі, вішалка)
  counterFolderIds: string[];
  counterItemIds: string[];
  // Формули у стилі Excel
  lengthFormula: string; // Довжина 1 смужки L (мм), напр.: "H + 50" або "IF(C > 0; ROUND(SUM_M_MM / C); H + 50)"
  countFormula: string;  // Кількість смужок N (шт), напр.: "ROUND(M_MM / L)"
}

export interface FormulaVariablesContext {
  W: number;        // Ширина виробу з характеристики (мм)
  H: number;        // Висота виробу з характеристики (мм)
  M: number;        // Метраж поточної тканини на 1 виріб (пог.м)
  M_MM: number;     // Метраж поточної тканини на 1 виріб (мм)
  SUM_M: number;    // Сумарний метраж усіх 1D-тканин на 1 виріб (пог.м)
  SUM_M_MM: number; // Сумарний метраж усіх 1D-тканин на 1 виріб (мм)
  C: number;        // Кількість номенклатури-лічильника на 1 виріб (шт)
  Q: number;        // Кількість виробів у рядку замовлення (шт)
  L: number;        // Довжина 1 смужки (мм)
}

export const FORMULA_VARIABLES_CHEATSHEET: Array<{
  tag: string;
  label: string;
  description: string;
}> = [
  { tag: 'W', label: 'W (Ширина мм)', description: 'Чиста ширина виробу з характеристики в міліметрах' },
  { tag: 'H', label: 'H (Висота мм)', description: 'Чиста висота виробу з характеристики в міліметрах' },
  { tag: 'M_MM', label: 'M_MM (Метраж тканини в мм)', description: 'Метраж поточної тканини зі специфікації 1С на 1 виріб у мм' },
  { tag: 'M', label: 'M (Метраж тканини в м)', description: 'Метраж поточної тканини зі специфікації 1С на 1 виріб у пог.м' },
  { tag: 'SUM_M_MM', label: 'SUM_M_MM (Сума всіх тканин мм)', description: 'Сумарний метраж усіх тканин виробу в мм (коли в жалюзі 2–3 тканини)' },
  { tag: 'C', label: 'C (К-сть деталі-лічильника)', description: 'Кількість прив’язаної комплектуючої з BAS (вантаж ламелі, бігунок, тримач)' },
  { tag: 'L', label: 'L (Довжина 1 смужки мм)', description: 'Розрахована першою формулою довжина 1 смужки (для формули кількості)' },
  { tag: 'Q', label: 'Q (К-сть виробів)', description: 'Кількість однакових виробів у поточному рядку замовлення' },
  { tag: 'ROUND( ; 0)', label: 'ROUND(x)', description: 'Математичне округлення до цілого (як в Excel)' },
  { tag: 'ROUNDUP( ; 0)', label: 'ROUNDUP(x)', description: 'Округлення вгору до більшого цілого' },
  { tag: 'ROUNDDOWN( ; 0)', label: 'ROUNDDOWN(x)', description: 'Округлення вниз до меншого цілого' },
  { tag: 'IF(C > 0; ROUND(SUM_M_MM / C); H + 50)', label: 'IF(умова; так; ні)', description: 'Логічна умова Excel: якщо є лічильник C — ділить метраж на C, інакше H + 50' },
];

/**
 * Переводить кількість із рядка специфікації BAS у міліметри з урахуванням одиниці виміру
 * (виправляє помилку, коли метраж > 20 пог.м сприймався як міліметри)
 */
export function convertSpecQtyToMm(rawQty: number, unit?: string): number {
  if (!rawQty || rawQty <= 0) return 0;
  const u = (unit || '').toLowerCase().trim();
  if (u === 'мм' || u === 'mm') {
    return Math.round(rawQty);
  }
  if (u.includes('пог') || u === 'м' || u === 'м.п.' || u === 'мп') {
    return Math.round(rawQty * 1000);
  }
  return rawQty > 500 ? Math.round(rawQty) : Math.round(rawQty * 1000);
}

/**
 * Витягує чисті габарити виробу W (ширина, мм) та H (висота, мм) із рядка характеристики або коментаря BAS
 */
export function extractProductDimensionsMm(product: ProductItem): { widthMm: number; heightMm: number } {
  const variantStr = (product.variant || '').trim();
  if (!variantStr) return { widthMm: 0, heightMm: 0 };

  // Прибираємо службові суфікси керування в кінці характеристики (Праве, Ліве, Центр, Т1..Т9 тощо)
  const cleaned = variantStr
    .replace(/(?:\s+(?:ліве|праве|левое|правое|центр|л|п|[тt]\d+))+\s*$/i, '')
    .trim();

  // 1. Беремо дві останні габаритні цифри (Ширина W та Висота H) у кінці рядка (ігноруючи код кольору на кшталт "305")
  const tailMatch = cleaned.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)$/);
  if (tailMatch) {
    const rawW = parseFloat(tailMatch[1].replace(',', '.'));
    const rawH = parseFloat(tailMatch[2].replace(',', '.'));
    if (!isNaN(rawW) && !isNaN(rawH) && rawW > 0 && rawH > 0) {
      const widthMm = rawW > 20 ? Math.round(rawW) : Math.round(rawW * 1000);
      const heightMm = rawH > 20 ? Math.round(rawH) : Math.round(rawH * 1000);
      return { widthMm, heightMm };
    }
  }

  // 2. Резервний пошук: беремо два останні окремі числа в рядку
  const allNumbers = Array.from(cleaned.matchAll(/(?:^|\s)(\d+(?:[.,]\d+)?)(?=\s|$)/g)).map((m) =>
    parseFloat(m[1].replace(',', '.'))
  );
  if (allNumbers.length >= 2) {
    const rawW = allNumbers[allNumbers.length - 2];
    const rawH = allNumbers[allNumbers.length - 1];
    if (!isNaN(rawW) && !isNaN(rawH) && rawW > 0 && rawH > 0) {
      const widthMm = rawW > 20 ? Math.round(rawW) : Math.round(rawW * 1000);
      const heightMm = rawH > 20 ? Math.round(rawH) : Math.round(rawH * 1000);
      return { widthMm, heightMm };
    }
  }

  return { widthMm: 0, heightMm: 0 };
}

/**
 * Безпечний інтерпретатор математичних та логічних виразів у стилі Excel (підтримує вкладені IF, ROUND, ROUNDUP, ROUNDDOWN, MIN, MAX, ABS)
 */
export function evaluateExcelFormula(
  formulaStr: string,
  context: FormulaVariablesContext
): number {
  if (!formulaStr || !formulaStr.trim()) return 0;

  let expr = formulaStr
    .trim()
    .replace(/;/g, ',')
    .replace(/<>/g, '!=')
    .replace(/(?<![<>!=])=(?!=)/g, '==')
    .replace(/\bIF\s*\(/gi, '__IF(')
    .replace(/\bROUNDUP\s*\(/gi, '__ROUNDUP(')
    .replace(/\bROUNDDOWN\s*\(/gi, '__ROUNDDOWN(')
    .replace(/\bROUND\s*\(/gi, '__ROUND(')
    .replace(/\bMIN\s*\(/gi, '__MIN(')
    .replace(/\bMAX\s*\(/gi, '__MAX(')
    .replace(/\bABS\s*\(/gi, '__ABS(');

  // Перевірка безпеки виразу: дозволені лише змінні контексту, функції, числа та оператори
  const stripped = expr
    .replace(/\b(__IF|__ROUNDUP|__ROUNDDOWN|__ROUND|__MIN|__MAX|__ABS|SUM_M_MM|SUM_M|M_MM|M|W|H|C|Q|L)\b/g, '')
    .replace(/[0-9+\-*/().,<>=!\s]/g, '');

  if (stripped.length > 0) {
    return 0;
  }

  const __IF = (cond: any, tVal: any, fVal: any) => (cond ? Number(tVal) : Number(fVal));
  const __ROUND = (val: number, digits = 0) => {
    const f = Math.pow(10, digits);
    return Math.round(Number(val) * f) / f;
  };
  const __ROUNDUP = (val: number, digits = 0) => {
    const f = Math.pow(10, digits);
    return Math.ceil(Number(val) * f - 1e-9) / f;
  };
  const __ROUNDDOWN = (val: number, digits = 0) => {
    const f = Math.pow(10, digits);
    return Math.floor(Number(val) * f + 1e-9) / f;
  };
  const __MIN = (...args: number[]) => Math.min(...args.map(Number));
  const __MAX = (...args: number[]) => Math.max(...args.map(Number));
  const __ABS = (val: number) => Math.abs(Number(val));

  try {
    const fn = new Function(
      'W',
      'H',
      'M',
      'M_MM',
      'SUM_M',
      'SUM_M_MM',
      'C',
      'Q',
      'L',
      '__IF',
      '__ROUND',
      '__ROUNDUP',
      '__ROUNDDOWN',
      '__MIN',
      '__MAX',
      '__ABS',
      `"use strict"; return Number(${expr});`
    );

    const res = fn(
      context.W,
      context.H,
      context.M,
      context.M_MM,
      context.SUM_M,
      context.SUM_M_MM,
      context.C,
      context.Q,
      context.L,
      __IF,
      __ROUND,
      __ROUNDUP,
      __ROUNDDOWN,
      __MIN,
      __MAX,
      __ABS
    );

    return typeof res === 'number' && isFinite(res) && !isNaN(res) ? res : 0;
  } catch {
    return 0;
  }
}

/**
 * Визначає довжину 1 смужки (мм) та кількість смужок для конкретного компонента виробу
 */
export function resolve1DComponentStrips(params: {
  product: ProductItem;
  component: ComponentSpecificationItem;
  table: CuttingTableConfig | undefined;
  settings: TechnologySettings;
  catalogItems: CatalogItem[];
  catalogGroups: CatalogGroup[];
}): {
  singleLengthMm: number;
  stripsPerCurtain: number;
  totalPiecesCount: number;
  matchedRuleName?: string;
} {
  const { product, component, table, catalogItems, catalogGroups } = params;
  const prodQty = Math.max(1, product.quantity || 1);
  const rawTotalQty = Number(component.quantity ?? component.totalQuantity ?? 0);
  const totalMmAllCurtains = convertSpecQtyToMm(rawTotalQty, component.unit);
  const singleCurtainTotalMm = totalMmAllCurtains / prodQty;
  const singleCurtainMeters = Number((singleCurtainTotalMm / 1000).toFixed(3));

  // Перевіряємо прямі вказівки в характеристиці компонента (якщо задані в 1С явно, напр. "21 шт 2550 мм")
  const explicitCountMatch = (component.variant || '').match(/(\d+)\s*шт/i);
  const explicitLenMatch = (component.variant || '').match(/(\d+(?:[.,]\d+)?)\s*мм/i);

  const isFormulaSystemEnabled = Boolean(table && (table as any).use1dRollFormula !== false);
  const configuredRules: Roll1DFormulaRule[] = (table && (table as any).roll1dFormulas) || [];

  // Знаходимо картку готового виробу та картку матеріалу в каталозі BAS
  const prodLower = (product.name || '').trim().toLowerCase();
  const prodCatItem = catalogItems.find(
    (c) => (product.itemId && c.id === product.itemId) || c.id === product.id || c.name.trim().toLowerCase() === prodLower
  );
  const prodItemId = product.itemId || prodCatItem?.id || product.id;
  const prodGroupId = product.groupId || prodCatItem?.group_id;

  const matLower = (component.material || '').trim().toLowerCase();
  const matCatItem = catalogItems.find(
    (c) => (component.itemId && c.id === component.itemId) || c.name.trim().toLowerCase() === matLower
  );
  const matItemId = component.itemId || matCatItem?.id;
  const matGroupId = component.groupId || matCatItem?.group_id;

  // Шукаємо активне правило, прив'язане до цього виробу та (опціонально) до цього матеріалу
  const matchedRule = isFormulaSystemEnabled
    ? configuredRules.find((rule) => {
        if (!rule.enabled) return false;
        const hasProdFilter =
          (rule.productFolderIds?.length || 0) > 0 || (rule.productItemIds?.length || 0) > 0;
        if (hasProdFilter) {
          const matchesProd = doesItemMatchStepSelection(
            prodItemId,
            prodGroupId,
            rule.productFolderIds || [],
            rule.productItemIds || [],
            catalogItems,
            catalogGroups
          );
          if (!matchesProd) return false;
        }

        const hasMatFilter =
          (rule.materialFolderIds?.length || 0) > 0 || (rule.materialItemIds?.length || 0) > 0;
        if (hasMatFilter) {
          const matchesMat = doesItemMatchStepSelection(
            matItemId,
            matGroupId,
            rule.materialFolderIds || [],
            rule.materialItemIds || [],
            catalogItems,
            catalogGroups
          );
          if (!matchesMat) return false;
        }
        return true;
      })
    : undefined;

  if (matchedRule) {
    const { widthMm: W, heightMm: H } = extractProductDimensionsMm(product);

    // Рахуємо сумарний метраж SUM_M_MM усіх споріднених погонних тканин у цьому виробі (для 2–3 тканин у жалюзі)
    let sumAllFabricsMmPerCurtain = 0;
    const hasMatFilterInRule =
      (matchedRule.materialFolderIds?.length || 0) > 0 ||
      (matchedRule.materialItemIds?.length || 0) > 0;

    (product.components || []).forEach((c) => {
      const u = (c.unit || '').toLowerCase().trim();
      const isLin = u.includes('пог') || u === 'м' || u === 'м.п.' || u === 'мп';
      if (!isLin) return;

      const cLower = (c.material || '').trim().toLowerCase();
      const cCat = catalogItems.find(
        (it) => (c.itemId && it.id === c.itemId) || it.name.trim().toLowerCase() === cLower
      );
      const cIId = c.itemId || cCat?.id;
      const cGId = c.groupId || cCat?.group_id;

      if (hasMatFilterInRule) {
        if (
          !doesItemMatchStepSelection(
            cIId,
            cGId,
            matchedRule.materialFolderIds || [],
            matchedRule.materialItemIds || [],
            catalogItems,
            catalogGroups
          )
        ) {
          return;
        }
      } else if (cGId !== matGroupId) {
        return;
      }

      const cRaw = Number(c.quantity ?? c.totalQuantity ?? 0);
      sumAllFabricsMmPerCurtain += convertSpecQtyToMm(cRaw, c.unit) / prodQty;
    });

    if (sumAllFabricsMmPerCurtain <= 0) {
      sumAllFabricsMmPerCurtain = singleCurtainTotalMm;
    }

    // Шукаємо кількість C прив'язаної номенклатури-лічильника в специфікації виробу
    let counterQtyPerCurtain = 0;
    if (
      (matchedRule.counterFolderIds?.length || 0) > 0 ||
      (matchedRule.counterItemIds?.length || 0) > 0
    ) {
      (product.components || []).forEach((c) => {
        const cLower = (c.material || '').trim().toLowerCase();
        const cCat = catalogItems.find(
          (it) => (c.itemId && it.id === c.itemId) || it.name.trim().toLowerCase() === cLower
        );
        const cIId = c.itemId || cCat?.id;
        const cGId = c.groupId || cCat?.group_id;

        if (
          doesItemMatchStepSelection(
            cIId,
            cGId,
            matchedRule.counterFolderIds || [],
            matchedRule.counterItemIds || [],
            catalogItems,
            catalogGroups
          )
        ) {
          const rawC = Number(c.quantity ?? c.totalQuantity ?? 0);
          counterQtyPerCurtain += rawC / prodQty;
        }
      });
    }

    const baseCtx: FormulaVariablesContext = {
      W,
      H,
      M: singleCurtainMeters,
      M_MM: Math.round(singleCurtainTotalMm),
      SUM_M: Number((sumAllFabricsMmPerCurtain / 1000).toFixed(3)),
      SUM_M_MM: Math.round(sumAllFabricsMmPerCurtain),
      C: Math.round(counterQtyPerCurtain),
      Q: prodQty,
      L: H > 0 ? H : Math.round(singleCurtainTotalMm),
    };

    const evalL = Math.round(evaluateExcelFormula(matchedRule.lengthFormula, baseCtx));
    const effectiveL = evalL > 0 ? evalL : Math.round(singleCurtainTotalMm);

    const evalCount = Math.round(
      evaluateExcelFormula(matchedRule.countFormula, {
        ...baseCtx,
        L: effectiveL,
      })
    );

    const stripsPerCurtain =
      evalCount > 0
        ? evalCount
        : effectiveL > 0
        ? Math.max(1, Math.round(singleCurtainTotalMm / effectiveL))
        : 1;

    return {
      singleLengthMm: effectiveL,
      stripsPerCurtain,
      totalPiecesCount: stripsPerCurtain * prodQty,
      matchedRuleName: matchedRule.name,
    };
  }

  // Стандартний режим (коли формула вимкнена або для виробу немає активної формули):
  // якщо в специфікації BAS задано Кількість деталей > 1 (напр. 2 труби / 2 балки), ділимо загальний метраж на цю кількість
  const detailsPerCurtain =
    Number(component.detailsCount || 0) > 1
      ? Math.round(Number(component.detailsCount))
      : 0;

  const totalPiecesCount =
    Number((component as any).stripsCount || (component as any).piecesCount || 0) ||
    (explicitCountMatch ? Number(explicitCountMatch[1]) : 0) ||
    (detailsPerCurtain > 1 ? detailsPerCurtain * prodQty : prodQty);

  const stripsPerCurtain = Math.max(1, Math.round(totalPiecesCount / prodQty));

  let singleLengthMm = 0;
  if (Number((component as any).stripLengthMm) > 0) {
    singleLengthMm = Math.round(Number((component as any).stripLengthMm));
  } else if (explicitLenMatch) {
    singleLengthMm = Math.round(parseFloat(explicitLenMatch[1].replace(',', '.')));
  } else {
    singleLengthMm = Math.round(totalMmAllCurtains / totalPiecesCount);
  }

  return {
    singleLengthMm,
    stripsPerCurtain,
    totalPiecesCount,
  };
}