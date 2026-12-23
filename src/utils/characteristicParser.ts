import type {
  ProductItem,
  ProductionOrder,
  TechnologySettings,
  CatalogItem,
  CatalogGroup,
} from '../types/domain';
import {
  getTechnologySettings,
  getCachedCatalogItems,
  getCachedCatalogGroups,
  normalizeText,
} from './fabricParser';
import {
  getRouteMaterialFolderSets,
  isFolderInTreeSet,
  resolveProductRoute,
  resolveStepEffectiveType,
} from './routeEngine';

export interface ParsedProductCharacteristics {
  productName: string;
  productItemId?: string;
  productGroupId?: string;
  systemColor: string;
  fabricOrMaterial: string;
  materialColor: string;
  orderWidthMm: number;
  orderHeightMm: number;
  cutWidthMm: number;
  cutHeightMm: number;
  areaM2: number;
  controlType: string;
  rawVariant: string;
  extraParams: Record<string, string | number>;
}

const CONTROL_SUFFIX_REGEX =
  /(?:\s+(ліве|праве|левое|правое|центр|л|п|[тt]\d+))+\s*$/i;

const SINGLE_CONTROL_TOKEN_REGEX = /^(ліве|праве|левое|правое|центр|л|п|[тt]\d+)$/i;

const parseNumberToMm = (raw: string | number | undefined | null): number => {
  if (raw === undefined || raw === null || raw === '') return 0;
  const num =
    typeof raw === 'number'
      ? raw
      : parseFloat(String(raw).replace(/\s+/g, '').replace(',', '.'));
  if (!isFinite(num) || isNaN(num) || num <= 0) return 0;
  return num > 20 ? Math.round(num) : Math.round(num * 1000);
};

/**
 * Універсальний парсер характеристик виробу з BAS:
 * 1) Спочатку бере структуровані реквізити (specAttributes / characteristicParams), якщо живий BAS їх віддає.
 * 2) Для незаповнених полів розбирає рядок variant + компоненти специфікації + каталог BAS
 *    без прив'язки до назв конкретних типів штор.
 */
export function parseProductCharacteristics(
  product: ProductItem | undefined,
  customSettings?: TechnologySettings,
  customCatalog?: CatalogItem[],
  customGroups?: CatalogGroup[],
  isRepairOrder = false
): ParsedProductCharacteristics {
  if (!product) {
    return {
      productName: '',
      systemColor: '',
      fabricOrMaterial: '',
      materialColor: '',
      orderWidthMm: 0,
      orderHeightMm: 0,
      cutWidthMm: 0,
      cutHeightMm: 0,
      areaM2: 0,
      controlType: '',
      rawVariant: '',
      extraParams: {},
    };
  }

  const settings = customSettings || getTechnologySettings();
  const catalogItems = customCatalog || getCachedCatalogItems();
  const catalogGroups = customGroups || getCachedCatalogGroups();

  const prodNameLower = (product.name || '').trim().toLowerCase();
  const prodCatItem = catalogItems.find(
    (c) =>
      (product.itemId && c.id === product.itemId) ||
      c.id === product.id ||
      (c.name || '').trim().toLowerCase() === prodNameLower
  );

  const productItemId = product.itemId || prodCatItem?.id;
  const productGroupId = product.groupId || prodCatItem?.group_id;

  const extraParams: Record<string, string | number> = {};
  let systemColor = '';
  let fabricOrMaterial = '';
  let materialColor = '';
  let orderWidthMm = 0;
  let orderHeightMm = 0;
  let controlType = '';

  const applyNamedParam = (rawKey: string, rawVal: string | number) => {
    const key = rawKey.trim();
    if (!key) return;
    extraParams[key] = rawVal;
    const keyLower = key.toLowerCase();
    const valStr = String(rawVal ?? '').trim();
    if (!valStr) return;

    if (
      (keyLower.includes('ширин') || keyLower === 'width_mm' || keyLower === 'width') &&
      !keyLower.includes('габарит')
    ) {
      const mm = parseNumberToMm(rawVal);
      if (mm > 0 && orderWidthMm === 0) orderWidthMm = mm;
    } else if (
      keyLower.includes('висот') ||
      keyLower.includes('высот') ||
      keyLower === 'height_mm' ||
      keyLower === 'height'
    ) {
      const mm = parseNumberToMm(rawVal);
      if (mm > 0 && orderHeightMm === 0) orderHeightMm = mm;
    } else if (
      (keyLower.includes('колір') || keyLower.includes('цвет')) &&
      keyLower.includes('систем')
    ) {
      if (!systemColor) systemColor = valStr;
    } else if (keyLower === 'system_color' || keyLower === 'systemcolor') {
      if (!systemColor) systemColor = valStr;
    } else if (
      (keyLower.includes('колір') || keyLower.includes('цвет')) &&
      (keyLower.includes('тканин') || keyLower.includes('ткан'))
    ) {
      if (!materialColor) materialColor = valStr;
    } else if (
      keyLower.includes('тканин') ||
      keyLower.includes('ткань') ||
      keyLower === 'fabric_name' ||
      keyLower === 'fabric'
    ) {
      if (!fabricOrMaterial) fabricOrMaterial = valStr;
    } else if (
      keyLower.includes('керув') ||
      keyLower.includes('управл') ||
      keyLower === 'control_type' ||
      keyLower === 'control'
    ) {
      if (!controlType) controlType = valStr;
    }
  };

  // 1. Структуровані поля з живого BAS (якщо передані)
  if (product.characteristicParams) {
    Object.entries(product.characteristicParams).forEach(([k, v]) => {
      applyNamedParam(k, v);
    });
  }
  if (Array.isArray(product.specAttributes)) {
    product.specAttributes.forEach((attr) => {
      applyNamedParam(attr.name, attr.value);
    });
  }

  // 2. Універсальний розбір рядка характеристики + специфікації
  const rawVariant = (product.variant || '').replace(/^\s*\(\|\)\s*$/g, '').trim();
  let workingText = rawVariant;

  if (workingText) {
    const ctrlMatch = workingText.match(CONTROL_SUFFIX_REGEX);
    if (ctrlMatch) {
      const tokens = ctrlMatch[0]
        .trim()
        .split(/\s+/)
        .filter((tok) => SINGLE_CONTROL_TOKEN_REGEX.test(tok));
      if (!controlType && tokens.length > 0) {
        controlType = tokens.join(' ');
      }
      workingText = workingText.slice(0, ctrlMatch.index).trim();
    }

    const tailDimsMatch = workingText.match(
      /(?:^|\s)(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)\s*$/
    );
    if (tailDimsMatch && tailDimsMatch.index !== undefined) {
      const wMm = parseNumberToMm(tailDimsMatch[1]);
      const hMm = parseNumberToMm(tailDimsMatch[2]);
      if (orderWidthMm === 0 && wMm > 0) orderWidthMm = wMm;
      if (orderHeightMm === 0 && hMm > 0) orderHeightMm = hMm;
      workingText = workingText.slice(0, tailDimsMatch.index).trim();
    } else if (orderWidthMm === 0 || orderHeightMm === 0) {
      const standaloneNums = Array.from(
        workingText.matchAll(/(?:^|\s)(\d+(?:[.,]\d+)?)(?=\s|$)/g)
      ).map((m) => parseNumberToMm(m[1]));
      if (standaloneNums.length >= 2) {
        if (orderWidthMm === 0) orderWidthMm = standaloneNums[standaloneNums.length - 2];
        if (orderHeightMm === 0) orderHeightMm = standaloneNums[standaloneNums.length - 1];
      }
    }
  }

  // Резервні габарити з коментаря специфікації (ревізія цеху / ремонт)
  if ((orderWidthMm === 0 || orderHeightMm === 0) && product.specComment) {
    const commentText = product.specComment.replace(/(\d)[\s\u00A0]+(\d)/g, '$1$2');
    const revMatch = commentText.match(
      /\[РЕВІЗІЯ ЦЕХУ:\s*(\d+)\s*x\s*(\d+)\s*мм(?:\s*\|\s*Тканина:\s*([^|\]]+))?/i
    );
    if (revMatch) {
      if (orderWidthMm === 0) orderWidthMm = Number(revMatch[1]) || 0;
      if (orderHeightMm === 0) orderHeightMm = Number(revMatch[2]) || 0;
      if (!fabricOrMaterial && revMatch[3]) {
        fabricOrMaterial = revMatch[3].trim();
      }
    }
  }

  // Підбір основного матеріалу/тканини за компонентами специфікації та каталогом BAS
  const { folders2D, items2D, folders1D, items1D } = getRouteMaterialFolderSets(settings);
  const components = product.components || [];

  const getCompCatalog = (comp: NonNullable<ProductItem['components']>[number]) =>
    catalogItems.find(
      (c) =>
        (comp.itemId && c.id === comp.itemId) ||
        (c.name || '').trim().toLowerCase() === (comp.material || '').trim().toLowerCase()
    );

  const validComps = components.filter((c) => {
    const m = (c.material || '').trim().toLowerCase();
    return Boolean(m) && m !== 'тканина' && m !== 'ткань';
  });

  const is2DComp = (c: NonNullable<ProductItem['components']>[number]) => {
    const cat = getCompCatalog(c);
    const itemId = c.itemId || cat?.id;
    const groupId = c.groupId || cat?.group_id;
    const catStr = (c.category || cat?.category || '').toLowerCase().trim();
    return (
      Boolean(itemId && items2D.has(itemId)) ||
      Boolean(groupId && isFolderInTreeSet(groupId, folders2D, catalogGroups)) ||
      catStr === 'fabric' ||
      catStr === 'тканина' ||
      catStr === 'ткань'
    );
  };

  const is1DComp = (c: NonNullable<ProductItem['components']>[number]) => {
    const cat = getCompCatalog(c);
    const itemId = c.itemId || cat?.id;
    const groupId = c.groupId || cat?.group_id;
    const catStr = (c.category || cat?.category || '').toLowerCase().trim();
    const unitLower = (c.unit || '').toLowerCase().trim();
    const isLinearUnit =
      unitLower.includes('пог') || unitLower === 'м' || unitLower === 'м.п.' || unitLower === 'мп';
    return (
      Boolean(itemId && items1D.has(itemId)) ||
      Boolean(groupId && isFolderInTreeSet(groupId, folders1D, catalogGroups)) ||
      catStr === 'profile' ||
      isLinearUnit
    );
  };

  const primaryComp =
    validComps.find(is2DComp) ||
    validComps.find(is1DComp) ||
    validComps[0] ||
    undefined;

  const candidateNames = new Set<string>();
  validComps.forEach((c) => {
    if (c.material) candidateNames.add(c.material.trim());
  });
  catalogItems.forEach((c) => {
    if (
      items2D.has(c.id) ||
      items1D.has(c.id) ||
      isFolderInTreeSet(c.group_id, folders2D, catalogGroups) ||
      isFolderInTreeSet(c.group_id, folders1D, catalogGroups)
    ) {
      if (c.name) candidateNames.add(c.name.trim());
    }
  });

  if (workingText) {
    const normWorking = normalizeText(workingText);
    const matchedName = Array.from(candidateNames)
      .filter((name) => name.length >= 2 && normWorking.includes(normalizeText(name)))
      .sort((a, b) => b.length - a.length)[0];

    if (matchedName) {
      const tokens = workingText.split(/\s+/);
      const normTarget = normalizeText(matchedName);
      let foundStartIdx = -1;
      let foundEndIdx = -1;

      for (let i = 0; i < tokens.length; i++) {
        for (let j = i + 1; j <= tokens.length; j++) {
          const sliceNorm = normalizeText(tokens.slice(i, j).join(' '));
          if (sliceNorm === normTarget) {
            foundStartIdx = i;
            foundEndIdx = j;
            break;
          }
        }
        if (foundStartIdx !== -1) break;
      }

      if (foundStartIdx !== -1) {
        if (!systemColor && foundStartIdx > 0) {
          systemColor = tokens.slice(0, foundStartIdx).join(' ').trim();
        }
        if (!fabricOrMaterial) {
          fabricOrMaterial = tokens.slice(foundStartIdx, foundEndIdx).join(' ').trim();
        }
        if (!materialColor && foundEndIdx < tokens.length) {
          materialColor = tokens.slice(foundEndIdx).join(' ').trim();
        }
      } else if (!fabricOrMaterial) {
        fabricOrMaterial = workingText;
      }
    } else if (!fabricOrMaterial) {
      fabricOrMaterial = workingText;
    }
  }

  if (!fabricOrMaterial && primaryComp) {
    fabricOrMaterial = primaryComp.material.trim();
  }
  if (!materialColor && primaryComp?.variant) {
    materialColor = primaryComp.variant.trim();
  }

  // Розрахунок габаритів розкрою з урахуванням маршруту/столу (без хардкоду по типу штори)
  const route = resolveProductRoute(
    product,
    settings,
    catalogItems,
    catalogGroups,
    isRepairOrder
  );
  const cut2DStep = route?.steps?.find(
    (s) => resolveStepEffectiveType(s, settings) === 'material_consuming'
  );
  const cut2DTable = cut2DStep
    ? (settings.cuttingTables || []).find(
        (t) =>
          t.id === cut2DStep.workstationId ||
          (Array.isArray(cut2DStep.workstationIds) && cut2DStep.workstationIds.includes(t.id))
      )
    : undefined;

  let cutWidthMm = orderWidthMm;
  let cutHeightMm = orderHeightMm;
  if (orderWidthMm > 0 || orderHeightMm > 0) {
    if (cut2DTable || cut2DStep) {
      const isZebra = Boolean(cut2DTable?.isZebraTable ?? cut2DStep?.isZebra);
      const isPlisse = Boolean(cut2DTable?.isPlisse2dTable);
      const hMargin =
        cut2DTable?.heightMarginMm ??
        cut2DStep?.heightMarginMm ??
        (isPlisse ? 350 : isZebra ? 200 : settings.defaultHeightMarginMm ?? 150);
      const wMargin =
        cut2DTable?.widthMarginMm ??
        cut2DStep?.widthMarginMm ??
        settings.defaultWidthMarginMm ??
        0;
      cutWidthMm = orderWidthMm > 0 ? orderWidthMm + wMargin : 0;
      cutHeightMm =
        orderHeightMm > 0
          ? isZebra
            ? orderHeightMm * 2 + hMargin
            : orderHeightMm + hMargin
          : 0;
    }
  }

  const areaM2 =
    cutWidthMm > 0 && cutHeightMm > 0
      ? Number(((cutWidthMm * cutHeightMm) / 1_000_000).toFixed(3))
      : 0;

  return {
    productName: (product.name || '').trim(),
    productItemId,
    productGroupId,
    systemColor: systemColor.trim(),
    fabricOrMaterial: fabricOrMaterial.trim(),
    materialColor: materialColor.trim(),
    orderWidthMm,
    orderHeightMm,
    cutWidthMm,
    cutHeightMm,
    areaM2,
    controlType: controlType.trim(),
    rawVariant,
    extraParams,
  };
}

/**
 * Повертає перелік унікальних назв додаткових реквізитів, які фактично приходять із БАС
 * у поточних замовленнях (для вибору в конструкторі правил черги).
 */
export function collectAvailableCharacteristicParamKeys(
  orders: ProductionOrder[]
): string[] {
  const keys = new Set<string>();
  orders.forEach((ord) => {
    (ord.products || []).forEach((prod) => {
      if (prod.characteristicParams) {
        Object.keys(prod.characteristicParams).forEach((k) => {
          if (k.trim()) keys.add(k.trim());
        });
      }
      if (Array.isArray(prod.specAttributes)) {
        prod.specAttributes.forEach((attr) => {
          if (attr.name && attr.name.trim()) keys.add(attr.name.trim());
        });
      }
    });
  });
  return Array.from(keys).sort((a, b) => a.localeCompare(b));
}
