import type { FabricCutTaskItem, SavedStripLayout } from '../../types/domain';

export interface FabricDefectZone {
  id: string;
  stripIndex: number;
  absoluteYMm?: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  reason: string;
  isFullWidth?: boolean;
  strategy?: 'bypass' | 'extend' | 'defect_strip';
  createdAt: string;
}

export interface CutStripPiece {
  task: FabricCutTaskItem;
  xMm: number;
  widthMm: number;
  heightMm: number;
  baseHeightMm?: number;
  marginReducedMm?: number;
  visualHeight: number;
  heightDeltaMm: number;
  pocket: 'left' | 'right' | 'full';
}

export interface CutRemnantZone {
  xMm: number;
  widthMm: number;
  label: string;
  isScrap?: boolean;
}

export interface CutStrip {
  id: string;
  index: number;
  heightMm: number;
  baseHeightMm?: number;
  zebraAdjustMm?: number;
  yMm: number;
  schematicY: number;
  schematicHeight: number;
  pieces: CutStripPiece[];
  remnants: CutRemnantZone[];
  remnantStartX: number;
  remnantWidthMm: number;
  isFullyCut: boolean;
  isTechnical?: boolean;
  isTechnicalDefectStrip?: boolean;
}

export const STRIP_BASE_VISUAL_HEIGHT = 220;
export const STRIP_GAP = 30;

interface CalculateStripLayoutOptions {
  activeTasks: FabricCutTaskItem[];
  allTasks: FabricCutTaskItem[];
  rollWidthMm: number;
  trimLeft: number;
  trimRight: number;
  minRemnantWidthMm: number;
  maxHeightDifferenceMm: number;
  maxDefectExtensionMm?: number;
  defects: FabricDefectZone[];
  lockedStrips: SavedStripLayout[] | null;
  bufferedTaskIds: string[];
  strictQueueOrder?: boolean;
}

export function calculateStripLayout({
  activeTasks,
  allTasks,
  rollWidthMm,
  trimLeft,
  trimRight,
  minRemnantWidthMm,
  maxHeightDifferenceMm,
  defects,
  lockedStrips,
  bufferedTaskIds,
  strictQueueOrder = false,
}: CalculateStripLayoutOptions): CutStrip[] {
  if (!allTasks || allTasks.length === 0) return [];

  const usableLeft = trimLeft;
  const usableRight = rollWidthMm - trimRight;

  const computeRemnantsForStrip = (
    pieces: CutStripPiece[],
    stripDefects: FabricDefectZone[]
  ): CutRemnantZone[] => {
    const occupied: { startX: number; endX: number }[] = [];
    pieces.forEach((p) => occupied.push({ startX: p.xMm, endX: p.xMm + p.widthMm }));
    stripDefects.forEach((d) => {
      const defX = d.isFullWidth ? trimLeft : d.xMm;
      const defW = d.isFullWidth ? usableRight - usableLeft : d.widthMm;
      occupied.push({ startX: defX, endX: defX + defW });
    });
    occupied.sort((a, b) => a.startX - b.startX);

    const calculatedRemnants: CutRemnantZone[] = [];
    let cursorX = usableLeft;

    for (const occ of occupied) {
      const gap = occ.startX - cursorX;
      if (gap >= minRemnantWidthMm) {
        calculatedRemnants.push({ xMm: cursorX, widthMm: gap, label: `Залишок: ${gap} мм`, isScrap: false });
      } else if (gap >= 20) {
        calculatedRemnants.push({ xMm: cursorX, widthMm: gap, label: `Брухт: ${gap} мм`, isScrap: true });
      }
      cursorX = Math.max(cursorX, occ.endX + 10);
    }

    const tailGap = usableRight - cursorX;
    if (tailGap >= minRemnantWidthMm) {
      calculatedRemnants.push({ xMm: cursorX, widthMm: tailGap, label: `Залишок: ${tailGap} мм`, isScrap: false });
    } else if (tailGap >= 20) {
      calculatedRemnants.push({ xMm: cursorX, widthMm: tailGap, label: `Брухт: ${tailGap} мм`, isScrap: true });
    }

    return calculatedRemnants;
  };

  // 1. ВІДНОВЛЕННЯ ЗБЕРЕЖЕНИХ СМУГ (З ПІДТРИМКОЮ КОРЕКЦІЇ ВИСОТИ СІТКИ / НАМОТКИ zebraAdjustMm)
  const preservedStrips: CutStrip[] = [];
  const placedTaskIds = new Set<string>();
  let runningPhysicalY = 0;

  if (lockedStrips && Array.isArray(lockedStrips) && lockedStrips.length > 0) {
    for (const rawStrip of lockedStrips) {
      const validPieces: CutStripPiece[] = [];

      for (const p of rawStrip.pieces || []) {
        const tid = p.taskId || (p as any).task?.id;
        if (!tid || placedTaskIds.has(tid)) continue;

        const liveTask = allTasks.find((t) => t.id === tid);
        if (!liveTask) continue;

        const isPieceCut = Boolean(liveTask.isCut);
        const isPieceSubmitted = Boolean((liveTask as any).isSubmittedToBas);
        if (isPieceSubmitted) continue;

        if (!isPieceCut) {
          if (bufferedTaskIds.includes(tid)) continue;
          if (!activeTasks.some((at) => at.id === tid)) continue;
        }

        placedTaskIds.add(tid);

        const pieceW = p.widthMm || (liveTask.isRotated90 ? liveTask.cutHeightMm : liveTask.cutWidthMm);
        const origPieceH =
          p.baseHeightMm || (liveTask.isRotated90 ? liveTask.cutWidthMm : liveTask.cutHeightMm);

        validPieces.push({
          task: liveTask,
          xMm: p.xMm,
          widthMm: pieceW,
          heightMm: origPieceH,
          baseHeightMm: origPieceH,
          marginReducedMm: 0,
          visualHeight: STRIP_BASE_VISUAL_HEIGHT,
          heightDeltaMm: 0,
          pocket: p.pocket || 'full',
        });
      }

      const maxBasePieceH =
        validPieces.length > 0 ? Math.max(...validPieces.map((vp) => vp.baseHeightMm || vp.heightMm), 150) : 150;
      const zebraAdjustMm = Number(rawStrip.zebraAdjustMm || 0);
      const baseStripH = rawStrip.baseHeightMm
        ? Math.max(rawStrip.baseHeightMm, maxBasePieceH)
        : zebraAdjustMm !== 0
        ? maxBasePieceH
        : Math.max(rawStrip.heightMm || 150, maxBasePieceH);

      const finalStripH = Math.max(150, baseStripH + zebraAdjustMm);
      const currentStripY = runningPhysicalY;
      const stripBottom = currentStripY + finalStripH;

      const stripDefects = defects.filter((d) => {
        const defTop = d.absoluteYMm ?? (currentStripY + d.yMm);
        const defBottom = defTop + d.heightMm;
        return defTop < stripBottom && defBottom > currentStripY;
      });

      if (
        validPieces.length === 0 &&
        !rawStrip.isTechnical &&
        !rawStrip.isTechnicalDefectStrip &&
        !rawStrip.isFullyCut &&
        stripDefects.length === 0
      ) {
        continue;
      }

      runningPhysicalY += finalStripH;

      const schematicHeight = rawStrip.schematicHeight || STRIP_BASE_VISUAL_HEIGHT;
      const piecesWithVisual: CutStripPiece[] = validPieces.map((vp) => {
        const origH = vp.baseHeightMm || vp.heightMm;
        // Якщо смугу вкоротили за рахунок запасу намотки (zebraAdjustMm < 0), висота різу деталі зменшується до finalStripH
        const effectivePieceH = Math.min(origH, finalStripH);
        const marginReducedMm = Math.max(0, origH - effectivePieceH);
        const heightDeltaMm = Math.max(0, finalStripH - effectivePieceH);
        const visualStepDown = heightDeltaMm > 0 ? Math.min(65, Math.max(22, (heightDeltaMm / 350) * 55)) : 0;
        return {
          ...vp,
          heightMm: effectivePieceH,
          baseHeightMm: origH,
          marginReducedMm,
          heightDeltaMm,
          visualHeight: schematicHeight - visualStepDown,
        };
      });

      const remnants = computeRemnantsForStrip(piecesWithVisual, stripDefects);
      const totalRemnantWidth = remnants.reduce((sum, r) => sum + r.widthMm, 0);
      const primaryRemnantStart = remnants[0]?.xMm ?? usableLeft;

      const isEveryPieceCut =
        piecesWithVisual.length > 0
          ? piecesWithVisual.every((vp) => Boolean(vp.task?.isCut || (vp.task as any)?.isSubmittedToBas))
          : Boolean(rawStrip.isFullyCut);

      preservedStrips.push({
        id: rawStrip.id || `strip-${preservedStrips.length + 1}`,
        index: preservedStrips.length + 1,
        heightMm: finalStripH,
        baseHeightMm: baseStripH,
        zebraAdjustMm,
        yMm: currentStripY,
        schematicY: 0,
        schematicHeight,
        pieces: piecesWithVisual,
        remnants,
        remnantStartX: primaryRemnantStart,
        remnantWidthMm: totalRemnantWidth,
        isFullyCut: isEveryPieceCut,
        isTechnical: rawStrip.isTechnical,
        isTechnicalDefectStrip: rawStrip.isTechnicalDefectStrip,
      });
    }
  }

  // 2. ДИНАМІЧНИЙ РОЗРАХУНОК НЕРОЗМІЩЕНИХ ДЕТАЛЕЙ ТА СЦЕНАРІЇВ БРАКУ
  const rawUncutStrips: {
    index: number;
    pieces: { task: FabricCutTaskItem; xMm: number; widthMm: number; heightMm: number; pocket: 'left' | 'right' | 'full' }[];
    maxPieceHeightMm: number;
    yMm: number;
    customHeightMm?: number;
    isTechnicalDefectStrip?: boolean;
    isTechnical?: boolean;
  }[] = [];

  let currentStripIdx = preservedStrips.length + 1;
  let currentY = runningPhysicalY;

  let unplacedTasks = activeTasks.filter(
    (t) =>
      !placedTaskIds.has(t.id) &&
      !bufferedTaskIds.includes(t.id) &&
      !Boolean((t as any).isSubmittedToBas)
  );

  let safetyGuard = unplacedTasks.length * 6 + 100;

  const defectStripsQueue = defects
    .filter((d) => d.strategy === 'defect_strip' && (d.absoluteYMm ?? 0) + d.heightMm > currentY)
    .sort((a, b) => (a.absoluteYMm ?? 0) - (b.absoluteYMm ?? 0));

  while (
    (unplacedTasks.length > 0 || defectStripsQueue.some((d) => (d.absoluteYMm ?? 0) + d.heightMm > currentY)) &&
    safetyGuard-- > 0
  ) {
    const nextDefect = defectStripsQueue.find((d) => (d.absoluteYMm ?? 0) + d.heightMm > currentY);

    if (nextDefect && (nextDefect.absoluteYMm ?? 0) > currentY + 30) {
      const distToDefect = (nextDefect.absoluteYMm ?? 0) - currentY;

      const stripPieces: any[] = [];
      let maxH = 0;
      let curX = usableLeft;
      const nextQueue: FabricCutTaskItem[] = [];

      for (let i = 0; i < unplacedTasks.length; i++) {
        const t = unplacedTasks[i];
        const pW = t.isRotated90 ? t.cutHeightMm : t.cutWidthMm;
        const pH = t.isRotated90 ? t.cutWidthMm : t.cutHeightMm;
        const heightDelta = maxH > 0 ? Math.abs(maxH - pH) : 0;

        if (
          pH <= distToDefect &&
          curX + pW <= usableRight &&
          (maxH === 0 || heightDelta <= maxHeightDifferenceMm)
        ) {
          stripPieces.push({ task: t, xMm: curX, widthMm: pW, heightMm: pH, pocket: 'full' });
          curX += pW + 10;
          if (pH > maxH) maxH = pH;
        } else {
          if (strictQueueOrder) {
            nextQueue.push(...unplacedTasks.slice(i));
            break;
          }
          nextQueue.push(t);
        }
      }

      unplacedTasks = nextQueue;

      const finalH =
        stripPieces.length > 0 && distToDefect - maxH >= 150
          ? maxH
          : distToDefect;

      rawUncutStrips.push({
        index: currentStripIdx,
        pieces: stripPieces,
        maxPieceHeightMm: finalH,
        yMm: currentY,
        customHeightMm: finalH,
        isTechnical: stripPieces.length === 0,
      });

      currentY += finalH;
      currentStripIdx++;
      continue;
    }

    if (nextDefect) {
      const defQueueIdx = defectStripsQueue.findIndex((d) => d.id === nextDefect.id);
      if (defQueueIdx !== -1) defectStripsQueue.splice(defQueueIdx, 1);

      const defLeft = nextDefect.isFullWidth ? trimLeft : nextDefect.xMm;
      const defRight = nextDefect.isFullWidth ? usableRight : nextDefect.xMm + nextDefect.widthMm;

      const leftPocketEnd = Math.max(usableLeft, defLeft - 10);
      const rightPocketStart = Math.min(usableRight, defRight + 10);

      const defectStripHeight = Math.max(50, nextDefect.heightMm);
      const stripPieces: any[] = [];
      const nextQueue: FabricCutTaskItem[] = [];
      let leftCurX = usableLeft;
      let rightCurX = rightPocketStart;

      for (let i = 0; i < unplacedTasks.length; i++) {
        const t = unplacedTasks[i];
        const pW = t.isRotated90 ? t.cutHeightMm : t.cutWidthMm;
        const pH = t.isRotated90 ? t.cutWidthMm : t.cutHeightMm;
        let placed = false;

        if (pH <= defectStripHeight) {
          if (leftCurX + pW <= leftPocketEnd) {
            stripPieces.push({ task: t, xMm: leftCurX, widthMm: pW, heightMm: pH, pocket: 'left' });
            leftCurX += pW + 10;
            placed = true;
          } else if (rightCurX + pW <= usableRight) {
            stripPieces.push({ task: t, xMm: rightCurX, widthMm: pW, heightMm: pH, pocket: 'right' });
            rightCurX += pW + 10;
            placed = true;
          }
        }

        if (!placed) {
          if (strictQueueOrder) {
            nextQueue.push(...unplacedTasks.slice(i));
            break;
          }
          nextQueue.push(t);
        }
      }

      unplacedTasks = nextQueue;

      rawUncutStrips.push({
        index: currentStripIdx,
        pieces: stripPieces,
        maxPieceHeightMm: defectStripHeight,
        yMm: currentY,
        customHeightMm: defectStripHeight,
        isTechnicalDefectStrip: true,
        isTechnical: stripPieces.length === 0,
      });

      currentY += defectStripHeight;
      currentStripIdx++;
      continue;
    }

    if (unplacedTasks.length === 0) break;

    const sampleH = unplacedTasks[0].isRotated90 ? unplacedTasks[0].cutWidthMm : unplacedTasks[0].cutHeightMm;
    const estBottom = currentY + Math.max(sampleH, 150);

    const activeDefects = defects
      .filter((d) => {
        if (d.strategy === 'defect_strip') return false;
        const defTop = d.absoluteYMm ?? (currentY + d.yMm);
        const defBottom = defTop + d.heightMm;
        return defTop < estBottom && defBottom > currentY;
      })
      .sort((a, b) => a.xMm - b.xMm);

    const freeSegments: { startX: number; endX: number }[] = [];
    let segStart = usableLeft;

    for (const def of activeDefects) {
      const defLeft = Math.max(usableLeft, def.xMm - 10);
      const defRight = Math.min(usableRight, def.xMm + def.widthMm + 10);
      if (defLeft > segStart + 20) freeSegments.push({ startX: segStart, endX: defLeft });
      segStart = Math.max(segStart, defRight);
    }
    if (segStart < usableRight - 20) {
      freeSegments.push({ startX: segStart, endX: usableRight });
    }

    const stripPieces: any[] = [];
    let maxH = 0;
    const remainingQueue: FabricCutTaskItem[] = [];

    for (let i = 0; i < unplacedTasks.length; i++) {
      const task = unplacedTasks[i];
      const pieceW = task.isRotated90 ? task.cutHeightMm : task.cutWidthMm;
      const pieceH = task.isRotated90 ? task.cutWidthMm : task.cutHeightMm;
      let placed = false;

      const heightDelta = maxH > 0 ? Math.abs(maxH - pieceH) : 0;
      if (maxH === 0 || heightDelta <= maxHeightDifferenceMm) {
        for (let sIdx = 0; sIdx < freeSegments.length; sIdx++) {
          const seg = freeSegments[sIdx];
          if (seg.startX + pieceW <= seg.endX) {
            stripPieces.push({
              task,
              xMm: seg.startX,
              widthMm: pieceW,
              heightMm: pieceH,
              pocket: sIdx === 0 && activeDefects.length > 0 ? 'left' : 'right',
            });
            seg.startX += pieceW + 10;
            if (pieceH > maxH) maxH = pieceH;
            placed = true;
            break;
          }
        }
      }

      if (!placed) {
        if (strictQueueOrder) {
          remainingQueue.push(...unplacedTasks.slice(i));
          break;
        }
        remainingQueue.push(task);
      }
    }

    if (stripPieces.length === 0 && unplacedTasks.length > 0) {
      const forced = unplacedTasks[0];
      const pieceW = forced.isRotated90 ? forced.cutHeightMm : forced.cutWidthMm;
      const pieceH = forced.isRotated90 ? forced.cutWidthMm : forced.cutHeightMm;
      stripPieces.push({ task: forced, xMm: usableLeft, widthMm: pieceW, heightMm: pieceH, pocket: 'full' });
      maxH = pieceH;
      unplacedTasks = unplacedTasks.slice(1);
    } else {
      unplacedTasks = remainingQueue;
    }

    let finalHeight = Math.max(maxH, 150);

    const extendDefect = activeDefects.find((d) => d.strategy === 'extend');
    if (extendDefect) {
      const defTop = extendDefect.absoluteYMm ?? (currentY + extendDefect.yMm);
      const defectBottom = defTop + extendDefect.heightMm;
      const targetHeight = defectBottom - currentY;
      if (targetHeight > finalHeight) finalHeight = targetHeight;
    }

    rawUncutStrips.push({
      index: currentStripIdx,
      pieces: stripPieces,
      maxPieceHeightMm: finalHeight,
      yMm: currentY,
      customHeightMm: finalHeight,
    });

    currentY += finalHeight;
    currentStripIdx++;
  }

  // 3. ФІНАЛЬНЕ ЗВЕДЕННЯ ВСІХ СМУГ
  let runningSchematicY = 0;
  preservedStrips.forEach((s) => {
    s.schematicY = runningSchematicY;
    runningSchematicY += s.schematicHeight + STRIP_GAP;
  });

  const processedUncutStrips: CutStrip[] = rawUncutStrips.map((raw) => {
    const schematicY = runningSchematicY;
    const schematicHeight = STRIP_BASE_VISUAL_HEIGHT;
    runningSchematicY += schematicHeight + STRIP_GAP;

    const effectiveHeightMm = raw.customHeightMm ?? Math.max(raw.maxPieceHeightMm, 150);
    const stripBottom = raw.yMm + effectiveHeightMm;

    const stripDefects = defects.filter((d) => {
      const defTop = d.absoluteYMm ?? (raw.yMm + d.yMm);
      const defBottom = defTop + d.heightMm;
      return defTop < stripBottom && defBottom > raw.yMm;
    });

    const pieces: CutStripPiece[] = raw.pieces.map((p) => {
      const heightDeltaMm = Math.max(0, effectiveHeightMm - p.heightMm);
      const visualStepDown = heightDeltaMm > 0 ? Math.min(65, Math.max(22, (heightDeltaMm / 350) * 55)) : 0;
      const visualHeight = schematicHeight - visualStepDown;

      return {
        task: p.task,
        xMm: p.xMm,
        widthMm: p.widthMm,
        heightMm: p.heightMm,
        baseHeightMm: p.heightMm,
        marginReducedMm: 0,
        visualHeight,
        heightDeltaMm,
        pocket: p.pocket,
      };
    });

    const remnants = computeRemnantsForStrip(pieces, stripDefects);
    const totalRemnantWidth = remnants.reduce((sum, r) => sum + r.widthMm, 0);
    const primaryRemnantStart = remnants[0]?.xMm ?? usableLeft;

    return {
      id: `strip-${raw.index}`,
      index: raw.index,
      heightMm: effectiveHeightMm,
      baseHeightMm: effectiveHeightMm,
      zebraAdjustMm: 0,
      yMm: raw.yMm,
      schematicY,
      schematicHeight,
      pieces,
      remnants,
      remnantStartX: primaryRemnantStart,
      remnantWidthMm: totalRemnantWidth,
      isFullyCut:
        pieces.length > 0 &&
        pieces.every((p) => Boolean(p.task?.isCut || (p.task as any)?.isSubmittedToBas)),
      isTechnical: raw.isTechnical,
      isTechnicalDefectStrip: raw.isTechnicalDefectStrip,
    };
  });

  return [...preservedStrips, ...processedUncutStrips];
}