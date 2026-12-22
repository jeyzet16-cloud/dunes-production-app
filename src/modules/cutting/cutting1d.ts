export interface ProfileCutPiece {
  id: string;
  orderId: string;
  orderNumber: string;
  materialName: string;
  lengthMm: number;       // Чиста довжина заготовки (мм)
}

export interface CutBar1D {
  barIndex: number;
  pieces: ProfileCutPiece[];
  usedLengthMm: number;           // Витрачена довжина з урахуванням пропилу пили
  remainingLengthMm: number;      // Залишок довжини хлиста
  remnantCategory: 'scrap' | 'usable_remnant'; // Брухт (< 1000 мм) / Діловий хлист (>= 1000 мм)
}

export interface Cutting1DParams {
  stockBarLengthMm: number;       // Стандартна довжина хлиста (напр. 5000 або 6000 мм)
  sawBladeThicknessMm: number;    // Товщина пропилу пили (напр. 3 мм)
  minUsableBarLengthMm: number;   // Мінімальна довжина ділового хлиста (напр. 1000 мм)
  algorithm?: 'optimal' | 'linear'; // 'optimal' (Bin Packing) або 'linear' (Послідовний)
}

export interface Cutting1DResult {
  bars: CutBar1D[];
  totalBarsUsed: number;           // Кількість витрачених цілих хлистів
  totalScrapMm: number;            // Сумарний брухт (мм)
  usableRemnants: Array<{
    id: string;
    materialName: string;
    lengthMm: number;
  }>;
}

/**
 * Розраховує оптимальну 1D-порізку алюмінієвих/сталевих хлистів (First-Fit Decreasing)
 */
export function calculate1DCutting(
  pieces: ProfileCutPiece[],
  params: Cutting1DParams
): Cutting1DResult {
  if (pieces.length === 0) {
    return { bars: [], totalBarsUsed: 0, totalScrapMm: 0, usableRemnants: [] };
  }

  const materialName = pieces[0].materialName;
  const mode = params.algorithm || 'optimal';
  // Режим 1 ('optimal'): сортуємо за спаданням довжини і щільно докладаємо в усі відкриті хлисти.
  // Режим 2 ('linear'): зберігаємо точний порядок черги замовлень і ріжемо послідовно з поточного хлиста.
  const orderedPieces =
    mode === 'optimal' ? [...pieces].sort((a, b) => b.lengthMm - a.lengthMm) : [...pieces];
  const bars: CutBar1D[] = [];
  const usableRemnants: Cutting1DResult['usableRemnants'] = [];

  for (const piece of orderedPieces) {
    if (piece.lengthMm > params.stockBarLengthMm) {
      throw new Error(
        `Довжина деталі (${piece.lengthMm} мм) перевищує довжину хлиста (${params.stockBarLengthMm} мм)!`
      );
    }

    let placed = false;
    const requiredSpace = piece.lengthMm + params.sawBladeThicknessMm;

    if (mode === 'optimal') {
      for (const bar of bars) {
        if (bar.remainingLengthMm >= requiredSpace) {
          bar.pieces.push(piece);
          bar.usedLengthMm += requiredSpace;
          bar.remainingLengthMm -= requiredSpace;
          placed = true;
          break;
        }
      }
    } else {
      // Лінійний режим (як у 1D-рулонах): беремо лише останній відкритий хлист/партію
      const currentBar = bars[bars.length - 1];
      if (currentBar && currentBar.remainingLengthMm >= requiredSpace) {
        currentBar.pieces.push(piece);
        currentBar.usedLengthMm += requiredSpace;
        currentBar.remainingLengthMm -= requiredSpace;
        placed = true;
      }
    }

    if (!placed) {
      bars.push({
        barIndex: bars.length + 1,
        pieces: [piece],
        usedLengthMm: requiredSpace,
        remainingLengthMm: params.stockBarLengthMm - requiredSpace,
        remnantCategory: 'scrap',
      });
    }
  }

  // Оцінюємо залишки кожного хлиста
  let totalScrapMm = 0;

  bars.forEach((bar) => {
    if (bar.remainingLengthMm >= params.minUsableBarLengthMm) {
      bar.remnantCategory = 'usable_remnant';
      usableRemnants.push({
        id: `REMNANT-1D-${Date.now()}-${bar.barIndex}`,
        materialName,
        lengthMm: bar.remainingLengthMm,
      });
    } else {
      bar.remnantCategory = 'scrap';
      totalScrapMm += bar.remainingLengthMm;
    }
  });

  return {
    bars,
    totalBarsUsed: bars.length,
    totalScrapMm,
    usableRemnants,
  };
}