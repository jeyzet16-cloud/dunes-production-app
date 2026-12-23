import type { ComponentSpecificationItem, SpecificationSnapshot } from '../types/domain';

/**
 * Генерує контрольний хеш специфікації для відстеження змін із BAS
 */
export function generateSpecHash(items: ComponentSpecificationItem[]): string {
  if (!items || items.length === 0) return '';
  const str = items
    .map((i) => `${i.material}_${i.variant || ''}_${i.unitQuantity}_${i.unit}`)
    .sort()
    .join('|');
  
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return hash.toString(36);
}

/**
 * Парсить компоненти зі Специфікації 1С/BAS з чітким розрахунком норми на 1 виріб
 */
export function parseSpecificationComponents(
  rawComponents: any[],
  productQuantity: number = 1
): ComponentSpecificationItem[] {
  if (!Array.isArray(rawComponents)) return [];

  const safeQty = productQuantity > 0 ? productQuantity : 1;

  return rawComponents.map((item) => {
    const material = item.material || item.name || item.title || item.product_name || 'Деталь';
    const variant = item.variant || '';
    const unit = item.unit || 'шт';
    const rawTotalQty = Number(item.quantity) || 1;

    // Якщо це поштучна деталь, яка дублюється в BAS як загальна сума (напр. 3.678 м на 3 ролети),
    // вираховуємо чисту норму на 1 шт для цехового табло
    const unitQuantity = Number((rawTotalQty / safeQty).toFixed(3));

    return {
      id: item.id,
      itemId: item.itemId || item.item_id,
      groupId: item.groupId || item.group_id,
      group: item.group || item.group_name,
      material,
      variant,
      unitQuantity,
      totalQuantity: rawTotalQty,
      unit,
      category: item.category || '',
    };
  });
}

/**
 * Створює незмінний знімок (Snapshot) специфікації в момент запуску замовлення
 */
export function createSpecificationSnapshot(
  components: ComponentSpecificationItem[]
): SpecificationSnapshot {
  const hash = generateSpecHash(components);
  return {
    snapshotHash: hash,
    createdAt: new Date().toISOString(),
    items: JSON.parse(JSON.stringify(components)),
  };
}