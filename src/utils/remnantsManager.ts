import type { RemnantItem, RemnantMatchResult } from '../types/remnant';
import type { FabricCutTaskItem } from '../types/domain';
import { api } from '../api/client';
import { normalizeText } from './fabricParser';

let inMemoryRemnantsCache: RemnantItem[] = [];

export async function syncRemnantsFromBas(): Promise<RemnantItem[]> {
  try {
    const data = await api.getRemnants();
    inMemoryRemnantsCache = data.map((item: any) => {
      const mat = String(item.materialName || '').trim();
      const variant = String(item.variantName || '').trim();
      const fullMaterialName =
        variant && ! normalizeText(mat).includes(normalizeText(variant))
          ? `${mat} ${variant}`.trim()
          : mat;

      return {
        id: String(item.id),
        code: String(item.code || '#З-0000'),
        category: 'fabric',
        materialName: fullMaterialName,
        widthMm: Number(item.widthMm || Math.round((item.widthM || 0) * 1000)),
        heightMm: Number(item.heightMm || Math.round((item.heightM || 0) * 1000)),
        location: `Стіл: ${item.tableId || 'table-1'} (${item.operatorName || 'Розкрій'})`,
        createdAt: item.createdAt || new Date().toISOString(),
        isUsed: Boolean(item.isUsed || item.status === 'used'),
      };
    });
    return inMemoryRemnantsCache;
  } catch (err) {
    console.error('Помилка синхронізації залишків з BAF:', err);
    return inMemoryRemnantsCache;
  }
}

export function getAllRemnants(): RemnantItem[] {
  return inMemoryRemnantsCache;
}

export function getAvailableRemnants(materialName?: string): RemnantItem[] {
  return inMemoryRemnantsCache.filter((item) => {
    if (item.isUsed) return false;
    if (materialName) {
      const cleanFilter = normalizeText(materialName);
      const cleanMat = normalizeText(item.materialName);
      if (cleanMat !== cleanFilter) {
        return false;
      }
    }
    return true;
  });
}

export async function saveRemnantToBas(data: {
  materialName: string;
  variantName?: string;
  widthMm: number;
  heightMm: number;
  tableId?: string;
  operatorName?: string;
  seriesId?: string;
  seriesName?: string;
}): Promise<RemnantItem> {
  const uniqueCode = `#З-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Date.now().toString().slice(-4)}`;
  const result = await api.saveRemnant({ ...data, code: uniqueCode });
  const newRemnant: RemnantItem = {
    id: result.id,
    code: (result as any).code || uniqueCode,
    category: 'fabric',
    materialName: data.materialName,
    widthMm: data.widthMm,
    heightMm: data.heightMm,
    location: `Стіл: ${data.tableId || 'table-1'}`,
    createdAt: new Date().toISOString(),
    isUsed: false,
  };

  inMemoryRemnantsCache = [newRemnant, ...inMemoryRemnantsCache];
  return newRemnant;
}

export async function applyRemnantUsageInBas(
  remnantId: string,
  cutWidthMm: number,
  options?: {
    newWidthMm?: number;
    newHeightMm?: number;
    disposeRemaining?: boolean;
    cutTasks?: Array<{
      taskId: string;
      orderId: string;
      orderNumber: string;
      customerOrderNumber?: string;
      productName: string;
      cutWidthMm: number;
      cutHeightMm: number;
    }>;
    tableId?: string;
    operatorName?: string;
    fabricName?: string;
  }
): Promise<void> {
  const res = await api.useRemnant(remnantId, cutWidthMm, options);
  const cleanId = String(remnantId).trim().toLowerCase();

  const target = inMemoryRemnantsCache.find(
    (r) => r.id.toLowerCase() === cleanId || r.code.toLowerCase() === cleanId
  );
  if (target) {
    if (res.status === 'used' || options?.disposeRemaining || cutWidthMm >= 90000) {
      target.isUsed = true;
    } else {
      target.widthMm =
        options?.newWidthMm !== undefined
          ? options.newWidthMm
          : Math.max(0, target.widthMm - cutWidthMm - 10);
      if (options?.newHeightMm !== undefined && options.newHeightMm > 0) {
        target.heightMm = options.newHeightMm;
      }
      if (target.widthMm < 100) {
        target.isUsed = true;
      }
    }
  }
}

export function findRemnantMatchesForFabric(
  tasks: FabricCutTaskItem[],
  fabricName: string
): RemnantMatchResult[] {
  const rack = getAllRemnants();
  const cleanTargetName = normalizeText(fabricName);

  // Створюємо робочу копію доступних обрізків із залишком їхньої ширини
  const availablePool = rack
    .filter((r) => {
      const cleanRemnantMat = normalizeText(r.materialName || '');
      return cleanRemnantMat === cleanTargetName && !r.isUsed;
    })
    .map((r) => ({ ...r, remainingWidthMm: r.widthMm }));

  const matches: RemnantMatchResult[] = [];

  for (const t of tasks) {
    if (t.isCut || (t as any).isSubmittedToBas) continue;

    // Шукаємо обрізок, у якому вистачає невикористаної ширини та висоти
    const matchedRemnant = availablePool.find((r) => {
      return r.remainingWidthMm >= t.cutWidthMm && r.heightMm >= t.cutHeightMm;
    });

    if (matchedRemnant) {
      matches.push({
        taskId: t.id,
        orderNumber: t.customerOrderNumber || t.orderNumber,
        productName: t.productName,
        cutWidthMm: t.cutWidthMm,
        cutHeightMm: t.cutHeightMm,
        remnant: matchedRemnant,
      });

      // Віднімаємо ширину деталі (+10 мм на різ), щоб цей самий шматок не дублювався на інші штори
      matchedRemnant.remainingWidthMm = Math.max(
        0,
        matchedRemnant.remainingWidthMm - t.cutWidthMm - 10
      );
    }
  }

  return matches;
}