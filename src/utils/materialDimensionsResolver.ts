import type { CatalogItem, GroupedMaterialStock } from '../types/domain';
import type { RemnantItem } from '../types/remnant';
import { getAllRemnants } from './remnantsManager';
import { normalizeText } from './fabricParser';

export interface Resolved1DMaterialPassport {
  itemId?: string;
  materialName: string;
  variantName: string;
  fullTitle: string;
  standardLengthMm: number;   // Стандартна довжина хлиста з BAS (напр. 6000 мм)
  standardWidthMm: number;    // Ширина перерізу профілю або стандартна ширина 1D-рулону (мм)
  standardHeightMm: number;   // Висота перерізу профілю з BAS (мм)
  profileShape: string;       // Форма профілю з доп. реквізитів BAS або за категорією
  crossSectionText: string;   // Напр. "Ø18 мм" або "19×25 мм"
}

export interface Linear1DCutTask {
  id: string;
  orderId: string;
  orderNumber: string;
  customerOrderNumber: string;
  customerRefNumber?: string;
  customerName: string;
  productName: string;
  productVariant?: string;
  materialName: string;
  variantName: string;
  fullMaterialKey: string;
  itemId?: string;
  groupId?: string;
  lengthMm: number;
  unit: string;
  isUrgent: boolean;
  isCut: boolean;
  isSubmittedToBas?: boolean;
  moduleType: 'profile_1d' | 'roll_1d';
  stripsCountForCurtain?: number;
  totalComponentMeters?: number;
  curtainKey?: string;
  curtainNumber?: number;
}

export interface Linear1DRemnantMatch {
  taskId: string;
  orderNumber: string;
  customerName: string;
  productName: string;
  requiredLengthMm: number;
  remnant: RemnantItem;
  remainingAfterCutMm: number;
}

/**
 * Витягує паспорт профілю або 1D-рулону з картки номенклатури BAS (Габарити ДхШхВ + Додаткові реквізити)
 */
export function resolve1DMaterialPassport(
  materialName: string,
  variantName: string = '',
  catalogItems: CatalogItem[],
  fallbackBarLengthMm: number = 6000
): Resolved1DMaterialPassport {
  const cleanMat = materialName.trim().toLowerCase();
  const matchedItem = catalogItems.find(
    (c) => c.name.trim().toLowerCase() === cleanMat || cleanMat.includes(c.name.trim().toLowerCase())
  );

  // 1. Довжина хлиста з поля "Габарити: Довжина" в BAS або з додаткового реквізиту
  let standardLengthMm = matchedItem?.length_mm && matchedItem.length_mm > 0
    ? matchedItem.length_mm
    : 0;

  let standardWidthMm = matchedItem?.width_mm && matchedItem.width_mm > 0
    ? matchedItem.width_mm
    : matchedItem?.roll_width_mm && matchedItem.roll_width_mm > 0 && matchedItem.roll_width_mm !== 2000
    ? matchedItem.roll_width_mm
    : 0;

  let standardHeightMm = matchedItem?.height_mm && matchedItem.height_mm > 0
    ? matchedItem.height_mm
    : 0;

  let profileShape = '';

  // 2. Перевіряємо додаткові реквізити картки номенклатури в BAS
  if (matchedItem?.additional_attributes) {
    for (const attr of matchedItem.additional_attributes) {
      const propName = attr.name.toLowerCase();
      const propVal = attr.value.trim();
      const numVal = parseFloat(propVal.replace(',', '.'));

      if (propName.includes('довжин') || propName.includes('хлист')) {
        if (!isNaN(numVal) && numVal > 0) {
          standardLengthMm = numVal < 50 ? Math.round(numVal * 1000) : Math.round(numVal);
        }
      } else if (propName.includes('ширин') || propName.includes('діаметр')) {
        if (!isNaN(numVal) && numVal > 0) {
          standardWidthMm = numVal < 5 ? Math.round(numVal * 1000) : Math.round(numVal);
        }
      } else if (propName.includes('форм') || propName.includes('переріз') || propName.includes('тип')) {
        profileShape = propVal;
      }
    }
  }

  // 3. Якщо діаметр вказаний прямо в назві (напр. "Труба 18 мм")
  if (standardWidthMm === 0) {
    const numMatch = materialName.match(/(\d+(?:[.,]\d+)?)\s*мм/i);
    if (numMatch) {
      standardWidthMm = Math.round(parseFloat(numMatch[1].replace(',', '.')));
    }
  }

  if (standardLengthMm <= 0) {
    standardLengthMm = fallbackBarLengthMm;
  }

  if (!profileShape) {
    const lower = materialName.toLowerCase();
    if (lower.includes('труб')) profileShape = 'Кругла труба';
    else if (lower.includes('балк')) profileShape = 'Нижня балка';
    else if (lower.includes('короб')) profileShape = 'Касетний короб';
    else if (lower.includes('направляюч')) profileShape = 'П-подібна направляюча';
    else if (lower.includes('профіл')) profileShape = 'З’єднувальний профіль';
    else profileShape = 'Стандартний переріз';
  }

  const crossSectionText =
    standardWidthMm > 0 && standardHeightMm > 0 && standardWidthMm !== standardHeightMm
      ? `${standardWidthMm}×${standardHeightMm} мм`
      : standardWidthMm > 0
      ? `Ø/${standardWidthMm} мм`
      : 'Стандарт';

  const fullTitle = `${materialName}${variantName ? ` (${variantName})` : ''}`.trim();

  return {
    itemId: matchedItem?.id,
    materialName,
    variantName,
    fullTitle,
    standardLengthMm,
    standardWidthMm,
    standardHeightMm,
    profileShape,
    crossSectionText,
  };
}

/**
 * Підбирає 1D-залишки на стелажі суворо за: Номенклатура + Колір (Характеристика) + Довжина >= деталі
 * (Для 1D-залишків довжина зберігається в полі heightMm або widthMm запису стелажа)
 */
export function find1DRemnantMatches(
  tasks: Linear1DCutTask[],
  materialName: string,
  variantName: string,
  sawKerfMm: number = 3
): Linear1DRemnantMatch[] {
  const targetIdentity = normalizeText(
    `${materialName}${variantName ? ` ${variantName}` : ''}`.trim()
  );

  const availablePool = getAllRemnants()
    .filter((r) => {
      if (r.isUsed) return false;
      const remIdentity = normalizeText(r.materialName || '');
      return remIdentity === targetIdentity;
    })
    .map((r) => ({
      ...r,
      // Для 1D довжина шматка зберігається в heightMm
      availableLengthMm: Math.max(r.heightMm || 0, r.widthMm || 0),
    }));

  const matches: Linear1DRemnantMatch[] = [];

  for (const task of tasks) {
    if (task.isCut || task.isSubmittedToBas) continue;

    // Шукаємо найкоротший обрізок на стелажі, якого вистачає на цю деталь (Best-Fit)
    const suitable = availablePool
      .filter((r) => r.availableLengthMm >= task.lengthMm)
      .sort((a, b) => a.availableLengthMm - b.availableLengthMm)[0];

    if (suitable) {
      const remaining = Math.max(0, suitable.availableLengthMm - task.lengthMm - sawKerfMm);
      matches.push({
        taskId: task.id,
        orderNumber: task.customerOrderNumber || task.orderNumber,
        customerName: task.customerName,
        productName: task.productName,
        requiredLengthMm: task.lengthMm,
        remnant: {
          ...suitable,
          heightMm: suitable.availableLengthMm,
        },
        remainingAfterCutMm: remaining,
      });

      suitable.availableLengthMm = remaining;
    }
  }

  return matches;
}

/**
 * Знаходить складський запис у BAS для обраного 1D-матеріалу та кольору
 */
export function find1DStockGroup(
  materialName: string,
  variantName: string,
  warehouseStock: GroupedMaterialStock[]
): GroupedMaterialStock | undefined {
  const cleanMat = normalizeText(materialName);
  const cleanVar = normalizeText(variantName);

  return warehouseStock.find((s) => {
    const sMat = normalizeText(s.materialName);
    const sVar = normalizeText(s.variantName || '');
    if (cleanVar) {
      return sMat === cleanMat && sVar === cleanVar;
    }
    return sMat === cleanMat || `${sMat} ${sVar}`.trim() === cleanMat;
  });
}