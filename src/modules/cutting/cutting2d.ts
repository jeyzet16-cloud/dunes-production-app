export interface FabricCutPiece {
  id: string;
  orderId: string;
  orderNumber: string;
  productName: string;
  widthMm: number;        // Чиста ширина полотна (мм)
  heightMm: number;       // Висота з урахуванням намотки папки (мм)
}

export interface CutRow2D {
  rowIndex: number;
  pieces: FabricCutPiece[];
  rowHeightMm: number;            // Висота ряду = максимальна висота полотна в рядку
  usedWidthMm: number;            // Сумарна ширина полотен у рядку
  sideRemnantMm: number;          // Залишок по ширині рулону
  remnantCategory: 'scrap' | 'usable_remnant' | 'full_remnant'; // Брухт / Діловий відхід / Корисний залишок
  heightDiffWarning?: string;     // Попередження про критичний перепад висот
}

export interface Cutting2DParams {
  rollWidthMm: number;             // Ширина рулону (напр. 2000, 2500, 3000 мм)
  edgeTrimMm: number;              // Технологічна обрізка по краях рулону (напр. 10 мм з кожного боку)
  maxHeightDifferenceMm: number;   // Максимально припустимий перепад висот у рядку (напр. 300 мм)
  minRemnantWidthMm: number;       // Поріг нижче якого залишок — це брухт (напр. 100 мм)
  maxRemnantWidthMm: number;       // Поріг вище якого залишок — діловий (напр. 400 мм)
}

export interface Cutting2DResult {
  rows: CutRow2D[];
  totalConsumedMeters: number;     // Сумарна довжина використаного рулону (пог. м)
  totalScrapAreaM2: number;        // Площа чистого браку (м²)
  usableRemnants: Array<{
    id: string;
    widthMm: number;
    heightMm: number;
    areaM2: number;
  }>;
}

/**
 * Розраховує оптимальну 2D-викладку полотен тканини на рулоні
 */
export function calculate2DCutting(
  pieces: FabricCutPiece[],
  params: Cutting2DParams
): Cutting2DResult {
  const effectiveRollWidth = params.rollWidthMm - params.edgeTrimMm * 2;
  if (effectiveRollWidth <= 0) {
    throw new Error('Некоректна ширина рулону з урахуванням обрізки кромок!');
  }

  // Сортуємо полотна за спаданням висоти для максимальної щільності викладки
  const sortedPieces = [...pieces].sort((a, b) => b.heightMm - a.heightMm);

  const rows: CutRow2D[] = [];
  const usableRemnants: Cutting2DResult['usableRemnants'] = [];

  let currentRowPieces: FabricCutPiece[] = [];
  let currentWidth = 0;
  let currentRowMaxHeight = 0;
  let currentRowMinHeight = Infinity;

  const finalizeRow = () => {
    if (currentRowPieces.length === 0) return;

    const sideRemnant = effectiveRollWidth - currentWidth;
    let remnantCategory: CutRow2D['remnantCategory'] = 'scrap';

    if (sideRemnant < params.minRemnantWidthMm) {
      remnantCategory = 'scrap';
    } else if (sideRemnant <= params.maxRemnantWidthMm) {
      remnantCategory = 'usable_remnant';
      usableRemnants.push({
        id: `REMNANT-2D-${Date.now()}-${rows.length + 1}`,
        widthMm: sideRemnant,
        heightMm: currentRowMaxHeight,
        areaM2: Number(((sideRemnant * currentRowMaxHeight) / 1_000_000).toFixed(3)),
      });
    } else {
      remnantCategory = 'full_remnant';
    }

    const heightDiff = currentRowMaxHeight - currentRowMinHeight;
    const warning =
      heightDiff > params.maxHeightDifferenceMm
        ? `⚠️ Перепад висот у рядку (${heightDiff} мм) перевищує ліміт (${params.maxHeightDifferenceMm} мм)`
        : undefined;

    rows.push({
      rowIndex: rows.length + 1,
      pieces: currentRowPieces,
      rowHeightMm: currentRowMaxHeight,
      usedWidthMm: currentWidth,
      sideRemnantMm: sideRemnant,
      remnantCategory,
      heightDiffWarning: warning,
    });

    currentRowPieces = [];
    currentWidth = 0;
    currentRowMaxHeight = 0;
    currentRowMinHeight = Infinity;
  };

  for (const piece of sortedPieces) {
    if (piece.widthMm > effectiveRollWidth) {
      throw new Error(
        `Ширина полотна (${piece.widthMm} мм) перевищує корисну ширину рулону (${effectiveRollWidth} мм)!`
      );
    }

    // Перевіряємо чи вміщається полотно за шириною у поточний рядок
    if (currentWidth + piece.widthMm <= effectiveRollWidth) {
      currentRowPieces.push(piece);
      currentWidth += piece.widthMm;
      currentRowMaxHeight = Math.max(currentRowMaxHeight, piece.heightMm);
      currentRowMinHeight = Math.min(currentRowMinHeight, piece.heightMm);
    } else {
      // Закриваємо поточний рядок та відкриваємо новий
      finalizeRow();
      currentRowPieces.push(piece);
      currentWidth = piece.widthMm;
      currentRowMaxHeight = piece.heightMm;
      currentRowMinHeight = piece.heightMm;
    }
  }

  finalizeRow();

  // Підсумок витрат
  const totalConsumedMm = rows.reduce((acc, r) => acc + r.rowHeightMm, 0);
  const totalConsumedMeters = Number((totalConsumedMm / 1000).toFixed(2));

  // Розрахунок площі чистого браку (м²)
  let totalScrapAreaM2 = 0;
  rows.forEach((r) => {
    if (r.remnantCategory === 'scrap' && r.sideRemnantMm > 0) {
      totalScrapAreaM2 += (r.sideRemnantMm * r.rowHeightMm) / 1_000_000;
    }
  });

  return {
    rows,
    totalConsumedMeters,
    totalScrapAreaM2: Number(totalScrapAreaM2.toFixed(3)),
    usableRemnants,
  };
}