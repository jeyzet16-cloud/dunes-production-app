import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import type {
  FabricCutTaskItem,
  BufferedCutPiece,
  CuttingDeviationReason,
  SavedStripLayout,
  RollStockItem,
} from '../../../types/domain';
import { DefectModal, type PendingDefectData } from './DefectModal';
import { CanvasBufferPanel } from './CanvasBufferPanel';
import { CanvasStripSvgList } from './CanvasStripSvgList';
import {
  calculateStripLayout,
  optimize2DStripLayout,
  STRIP_BASE_VISUAL_HEIGHT,
  STRIP_GAP,
  type CutStrip,
  type CutStripPiece,
  type CutRemnantZone,
  type FabricDefectZone,
} from '../../../modules/cutting/stripLayoutCalculator';

export type { CutStrip, CutStripPiece, CutRemnantZone, FabricDefectZone };
export { STRIP_BASE_VISUAL_HEIGHT, STRIP_GAP };

export interface HoverStripDropInfo {
  stripId: string;
  fits: boolean;
  zoneName: string;
  remainingAfterDrop: number;
  deficit: number;
}

export interface ActionWithReasonMeta {
  task?: FabricCutTaskItem;
  targetTaskId?: string;
  targetStripId?: string;
}

interface InteractiveCuttingCanvasProps {
  tasks: FabricCutTaskItem[];
  rollWidthMm: number;
  fabricName: string;
  edgeTrimMm?: number;
  maxRollLengthMm?: number;
  edgeTrimLeftMm?: number;
  edgeTrimRightMm?: number;
  hasPendingPlanRequest?: boolean;
  minRemnantWidthMm?: number;
  maxHeightDifferenceMm?: number;
  maxDefectExtensionMm?: number;
  savedLayout?: SavedStripLayout[] | null;
  savedDefects?: FabricDefectZone[];
  isReadOnly?: boolean;
  bufferedPieces?: BufferedCutPiece[];
  onBufferedPiecesChange?: (pieces: BufferedCutPiece[]) => void;
  availableRolls?: RollStockItem[];
  activeRollId?: string;
  isFullWorkspace?: boolean;
  onToggleFullWorkspace?: () => void;
  onTransferBufferedToRoll?: (
    taskIds: string[],
    targetRollId: string,
    switchToRoll?: boolean
  ) => void;
  isRevisionUnlocked?: boolean;
  isBaselineLocked?: boolean;
  deviationReasons?: CuttingDeviationReason[];
  onEdgeTrimChange?: (left: number, right: number) => void;
  onLayoutChange?: (layout: SavedStripLayout[]) => void;
  onSelectStrip: (strip: CutStrip) => void;
  onToggleRotate?: (taskId: string) => void;
  onApplyRotations?: (rotations: Record<string, boolean>) => void;
  onTasksReordered?: (newTasks: FabricCutTaskItem[]) => void;
  onResetTaskOrder?: () => void;
  onRequestDefectUnlock?: () => void;
  onDefectsUpdated?: (defects: FabricDefectZone[]) => void;
  onActionWithReason?: (
    action: string,
    reason: CuttingDeviationReason,
    meta?: ActionWithReasonMeta
  ) => void;
  onPlanLengthCalculated?: (meters: number, strips?: CutStrip[]) => void;
  strictQueueOrder?: boolean;
}

interface DragState {
  task: FabricCutTaskItem;
  pieceW: number;
  pieceH: number;
  sourceStripId: string;
  startClientX: number;
  startClientY: number;
  currentSvgX: number;
  currentSvgY: number;
  hasMoved: boolean;
}

export const InteractiveCuttingCanvas: React.FC<InteractiveCuttingCanvasProps> = ({
  tasks,
  rollWidthMm,
  fabricName,
  maxRollLengthMm,
  edgeTrimMm = 10,
  edgeTrimLeftMm,
  edgeTrimRightMm,
  hasPendingPlanRequest = false,
  minRemnantWidthMm = 100,
  isRevisionUnlocked = false,
  maxHeightDifferenceMm = 300,
  maxDefectExtensionMm = 400,
  isBaselineLocked = false,
  isReadOnly = false,
  bufferedPieces: externalBufferedPieces,
  onBufferedPiecesChange: externalSaveBuffered,
  availableRolls = [],
  activeRollId = '',
  isFullWorkspace = false,
  onToggleFullWorkspace,
  onTransferBufferedToRoll,
  deviationReasons: _deviationReasons = [],
  savedDefects = [],
  savedLayout,
  onLayoutChange,
  onEdgeTrimChange,
  onSelectStrip,
  onTasksReordered,
  onResetTaskOrder,
  onDefectsUpdated,
  onActionWithReason: _onActionWithReason,
  onRequestDefectUnlock,
  onToggleRotate,
  onApplyRotations,
  onPlanLengthCalculated,
  strictQueueOrder = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const justDraggedRef = useRef(false);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [zoomScale, setZoomScale] = useState<number>(1.0);
  const [isDefectMode, setIsDefectMode] = useState(false);
  const [optimizationFeedback, setOptimizationFeedback] = useState<string | null>(null);

  const isFullScreenActive = isFullscreen || isFullWorkspace;
  const canEditLayout = !isBaselineLocked || isRevisionUnlocked;

  const [trimLeft, setTrimLeft] = useState<number>(
    () => edgeTrimLeftMm ?? edgeTrimMm ?? 10
  );
  const [trimRight, setTrimRight] = useState<number>(
    () => edgeTrimRightMm ?? edgeTrimMm ?? 10
  );

  const [defects, setDefects] = useState<FabricDefectZone[]>(
    () => savedDefects || []
  );
  const [lockedStrips, setLockedStrips] = useState<SavedStripLayout[] | null>(
    () => savedLayout || null
  );

  useEffect(() => {
    setDefects(savedDefects || []);
    setOptimizationFeedback(null);
  }, [savedDefects, fabricName, activeRollId]);

  useEffect(() => {
    if (!optimizationFeedback) return;
    const t = setTimeout(() => setOptimizationFeedback(null), 6000);
    return () => clearTimeout(t);
  }, [optimizationFeedback]);

  useEffect(() => {
    setLockedStrips(savedLayout || null);
  }, [savedLayout, fabricName, activeRollId]);

  const getCanvasRollId = (
    r: RollStockItem | null | undefined,
    idx?: number
  ): string => {
    if (!r) return '';
    return (
      r.seriesName ||
      r.seriesId ||
      (r as any).rollId ||
      (r as any).id ||
      String(idx ?? '1')
    );
  };

  const otherAvailableRolls = useMemo(() => {
    return availableRolls.filter(
      (r, idx) => getCanvasRollId(r, idx) !== activeRollId && r.quantity > 0
    );
  }, [availableRolls, activeRollId]);

  const [targetTransferRollId, setTargetTransferRollId] = useState<string>('');

  useEffect(() => {
    if (otherAvailableRolls.length > 0) {
      const firstOtherId = getCanvasRollId(otherAvailableRolls[0], 0);
      if (
        !targetTransferRollId ||
        !otherAvailableRolls.some(
          (r, i) => getCanvasRollId(r, i) === targetTransferRollId
        )
      ) {
        setTargetTransferRollId(firstOtherId);
      }
    } else {
      setTargetTransferRollId('');
    }
  }, [otherAvailableRolls, targetTransferRollId]);

  const saveLockedLayout = (toSave: SavedStripLayout[]) => {
    setLockedStrips(toSave);
    if (onLayoutChange) onLayoutChange(toSave);
  };

  const handleLeftTrimChange = (val: number) => {
    if (!canEditLayout) return;
    const safeVal = Math.max(0, Math.min(Math.floor(rollWidthMm / 3), val));
    setTrimLeft(safeVal);
    setLockedStrips(null);
    if (onEdgeTrimChange) onEdgeTrimChange(safeVal, trimRight);
  };

  const handleRightTrimChange = (val: number) => {
    if (!canEditLayout) return;
    const safeVal = Math.max(0, Math.min(Math.floor(rollWidthMm / 3), val));
    setTrimRight(safeVal);
    setLockedStrips(null);
    if (onEdgeTrimChange) onEdgeTrimChange(trimLeft, safeVal);
  };

  const [internalBufferedPieces, setInternalBufferedPieces] = useState<
    BufferedCutPiece[]
  >([]);
  const bufferedPieces = externalBufferedPieces ?? internalBufferedPieces;

  const saveBufferedPiecesState = (updated: BufferedCutPiece[]) => {
    if (externalSaveBuffered) {
      externalSaveBuffered(updated);
    } else {
      setInternalBufferedPieces(updated);
    }
  };

  const bufferedTaskIds = useMemo(
    () => bufferedPieces.map((p) => p.taskId),
    [bufferedPieces]
  );

  const activeTasks = useMemo(() => {
    return tasks.filter((t) => !bufferedTaskIds.includes(t.id));
  }, [tasks, bufferedTaskIds]);

  const strips = useMemo(() => {
    return calculateStripLayout({
      activeTasks,
      allTasks: tasks,
      rollWidthMm,
      trimLeft,
      trimRight,
      minRemnantWidthMm,
      maxHeightDifferenceMm,
      maxDefectExtensionMm,
      defects,
      lockedStrips,
      bufferedTaskIds,
      strictQueueOrder,
    });
  }, [
    activeTasks,
    tasks,
    rollWidthMm,
    trimLeft,
    trimRight,
    minRemnantWidthMm,
    maxHeightDifferenceMm,
    maxDefectExtensionMm,
    defects,
    lockedStrips,
    bufferedTaskIds,
    strictQueueOrder,
  ]);

  const handleSendToBufferWithMeta = (
    task: FabricCutTaskItem,
    stripIndex: number,
    xMm: number,
    pieceW: number,
    pieceH: number
  ) => {
    if (
      isReadOnly ||
      !canEditLayout ||
      task.isCut ||
      (task as any).isSubmittedToBas
    ) {
      return;
    }

    const newPiece: BufferedCutPiece = {
      taskId: task.id,
      orderNumber: task.orderNumber,
      customerOrderNumber: task.customerOrderNumber,
      customerName: task.customerName,
      productName: task.productName,
      widthMm: pieceW,
      heightMm: pieceH,
      originalStripIndex: stripIndex,
      originalX: xMm,
      bufferedAt: new Date().toISOString(),
    };

    const updated = bufferedPieces
      .filter((p) => p.taskId !== task.id)
      .concat(newPiece);
    saveBufferedPiecesState(updated);

    const baseStrips = lockedStrips || strips;
    const usableLeft = trimLeft;
    const usableRight = rollWidthMm - trimRight;

    const compacted: SavedStripLayout[] = baseStrips.map((strip: any) => {
      const remainingPieces = (strip.pieces || []).filter(
        (p: any) => p.taskId !== task.id && p.task?.id !== task.id
      );
      let curX = usableLeft;
      const piecesWithNewPos = remainingPieces.map((p: any) => {
        const px = curX;
        curX += p.widthMm + 10;
        return { ...p, xMm: px };
      });

      const lastPiece = piecesWithNewPos[piecesWithNewPos.length - 1];
      const remnantStartX = lastPiece
        ? lastPiece.xMm + lastPiece.widthMm + 10
        : usableLeft;
      const remnantWidthMm = Math.max(0, usableRight - remnantStartX);

      return {
        ...strip,
        pieces: piecesWithNewPos,
        remnantStartX,
        remnantWidthMm,
        remnants:
          remnantWidthMm >= 20
            ? [
                {
                  xMm: remnantStartX,
                  widthMm: remnantWidthMm,
                  label:
                    remainingPieces.length === 0
                      ? `Порожня смуга: ${remnantWidthMm} мм`
                      : `Залишок: ${remnantWidthMm} мм`,
                },
              ]
            : [],
      };
    });

    saveLockedLayout(compacted);
  };

  const handleInsertStrip = (
    targetIndex: number,
    position: 'before' | 'after'
  ) => {
    if (isBaselineLocked) return;

    const currentList: any[] =
      lockedStrips && lockedStrips.length > 0 ? lockedStrips : strips;
    const insertIdx =
      position === 'before' ? Math.max(0, targetIndex - 1) : targetIndex;

    const usableLeft = trimLeft;
    const usableRight = rollWidthMm - trimRight;
    const fullWidth = usableRight - usableLeft;

    const neighborH = currentList[Math.max(0, insertIdx - 1)]?.heightMm || 1500;
    const newStrip: SavedStripLayout = {
      index: 0,
      heightMm: neighborH,
      yMm: 0,
      schematicY: 0,
      schematicHeight: STRIP_BASE_VISUAL_HEIGHT,
      pieces: [],
      remnants: [
        {
          xMm: usableLeft,
          widthMm: fullWidth,
          label: `Порожня смуга: ${fullWidth} мм`,
        },
      ],
      remnantStartX: usableLeft,
      remnantWidthMm: fullWidth,
    };

    const updated = [...currentList];
    updated.splice(insertIdx, 0, newStrip);

    let curSchematicY = 0;
    let curPhysicalY = 0;
    const reindexed: SavedStripLayout[] = updated.map((s, idx) => {
      const schY = curSchematicY;
      const physY = curPhysicalY;
      curSchematicY += STRIP_BASE_VISUAL_HEIGHT + STRIP_GAP;
      curPhysicalY += s.heightMm;

      return {
        ...s,
        id: `strip-${idx + 1}`,
        index: idx + 1,
        yMm: physY,
        schematicY: schY,
        schematicHeight: STRIP_BASE_VISUAL_HEIGHT,
      };
    });

    saveLockedLayout(reindexed);
  };

  const handleDeleteEmptyStrip = (stripIndex: number) => {
    if (isBaselineLocked) return;

    const currentList: any[] =
      lockedStrips && lockedStrips.length > 0 ? lockedStrips : strips;
    const filtered = currentList.filter((s) => s.index !== stripIndex);

    let curSchematicY = 0;
    let curPhysicalY = 0;
    const reindexed: SavedStripLayout[] = filtered.map((s, idx) => {
      const schY = curSchematicY;
      const physY = curPhysicalY;
      curSchematicY += STRIP_BASE_VISUAL_HEIGHT + STRIP_GAP;
      curPhysicalY += s.heightMm;

      return {
        ...s,
        id: `strip-${idx + 1}`,
        index: idx + 1,
        yMm: physY,
        schematicY: schY,
        schematicHeight: STRIP_BASE_VISUAL_HEIGHT,
      };
    });

    saveLockedLayout(reindexed);
  };

  const handleRestoreFromBuffer = (taskId: string) => {
    saveBufferedPiecesState(bufferedPieces.filter((p) => p.taskId !== taskId));
    setLockedStrips(null);
  };

  const serializeStripsToSavedLayout = useCallback(
    (stripsToSave: CutStrip[]): SavedStripLayout[] => {
      return stripsToSave.map((s, idx) => ({
        id: `strip-${idx + 1}`,
        index: idx + 1,
        heightMm: s.heightMm,
        baseHeightMm: s.baseHeightMm ?? s.heightMm,
        zebraAdjustMm: s.zebraAdjustMm ?? 0,
        yMm: s.yMm,
        schematicY: s.schematicY,
        schematicHeight: s.schematicHeight,
        pieces: s.pieces.map((p) => ({
          taskId: p.task.id,
          xMm: p.xMm,
          widthMm: p.widthMm,
          heightMm: p.heightMm,
          baseHeightMm: p.baseHeightMm ?? p.heightMm,
          marginReducedMm: p.marginReducedMm ?? 0,
          pocket: p.pocket,
        })),
        remnants: s.remnants,
        remnantStartX: s.remnantStartX,
        remnantWidthMm: s.remnantWidthMm,
        isFullyCut: s.isFullyCut,
        isTechnical: s.isTechnical,
        isTechnicalDefectStrip: s.isTechnicalDefectStrip,
      }));
    },
    []
  );

  const executeDirectSwap = (taskAId: string, taskBId: string) => {
    if (taskAId === taskBId) return;
    const taskA = tasks.find((t: any) => t.id === taskAId);
    const taskB = tasks.find((t: any) => t.id === taskBId);
    if (!taskA || !taskB) return;

    const usableLeft = trimLeft;
    const usableRight = rollWidthMm - trimRight;

    const updatedStrips = strips.map((strip: any) => {
      const hasA = strip.pieces.some(
        (p: any) => (p.task?.id || p.taskId) === taskAId
      );
      const hasB = strip.pieces.some(
        (p: any) => (p.task?.id || p.taskId) === taskBId
      );
      if (!hasA && !hasB) return strip;

      const newPieces = strip.pieces.map((p: any) => {
        const curId = p.task?.id || p.taskId;
        if (curId === taskAId) {
          const w = taskB.isRotated90 ? taskB.cutHeightMm : taskB.cutWidthMm;
          const h = taskB.isRotated90 ? taskB.cutWidthMm : taskB.cutHeightMm;
          return { ...p, task: taskB, taskId: taskB.id, widthMm: w, heightMm: h };
        }
        if (curId === taskBId) {
          const w = taskA.isRotated90 ? taskA.cutHeightMm : taskA.cutWidthMm;
          const h = taskA.isRotated90 ? taskA.cutWidthMm : taskA.cutHeightMm;
          return { ...p, task: taskA, taskId: taskA.id, widthMm: w, heightMm: h };
        }
        return p;
      });

      let curX = usableLeft;
      const repositioned = newPieces.map((p: any) => {
        const px = curX;
        curX += p.widthMm + 10;
        return { ...p, xMm: px };
      });

      const maxH =
        repositioned.length > 0
          ? Math.max(...repositioned.map((p: any) => p.heightMm), 150)
          : 150;
      const lastPiece = repositioned[repositioned.length - 1];
      const remX = lastPiece ? lastPiece.xMm + lastPiece.widthMm + 10 : usableLeft;
      const remW = Math.max(0, usableRight - remX);

      return {
        ...strip,
        heightMm: maxH,
        pieces: repositioned,
        remnantStartX: remX,
        remnantWidthMm: remW,
        remnants:
          remW >= minRemnantWidthMm
            ? [{ xMm: remX, widthMm: remW, label: `Залишок: ${remW} мм` }]
            : [],
      };
    });

    let curSchematicY = 0;
    const toSave: SavedStripLayout[] = updatedStrips.map((s: any, idx: number) => {
      const schematicY = curSchematicY;
      curSchematicY += s.schematicHeight + STRIP_GAP;
      return {
        index: idx + 1,
        heightMm: s.heightMm,
        yMm: s.yMm,
        schematicY,
        schematicHeight: s.schematicHeight,
        pieces: s.pieces.map((p: any) => ({
          taskId: p.task?.id || p.taskId,
          xMm: p.xMm,
          widthMm: p.widthMm,
          heightMm: p.heightMm,
          pocket: p.pocket || 'full',
        })),
        remnants: s.remnants,
        remnantStartX: s.remnantStartX,
        remnantWidthMm: s.remnantWidthMm,
        isTechnical: s.isTechnical,
        isTechnicalDefectStrip: s.isTechnicalDefectStrip,
      };
    });

    saveLockedLayout(toSave);

    const newTasksList = [...tasks];
    const idxA = newTasksList.findIndex((t: any) => t.id === taskAId);
    const idxB = newTasksList.findIndex((t: any) => t.id === taskBId);
    if (idxA !== -1 && idxB !== -1) {
      newTasksList[idxA] = taskB;
      newTasksList[idxB] = taskA;
      if (onTasksReordered) onTasksReordered(newTasksList);
    }
  };

  const executeDirectMove = (taskId: string, targetStripId: string) => {
    handleRestoreFromBuffer(taskId);
    const movingTask = tasks.find((t: any) => t.id === taskId);
    if (!movingTask) return;

    const usableLeft = trimLeft;
    const usableRight = rollWidthMm - trimRight;
    const w = movingTask.isRotated90 ? movingTask.cutHeightMm : movingTask.cutWidthMm;
    const h = movingTask.isRotated90 ? movingTask.cutWidthMm : movingTask.cutHeightMm;

    const withoutTask = strips.map((strip: any) => ({
      ...strip,
      pieces: strip.pieces.filter(
        (p: any) => (p.task?.id || p.taskId) !== taskId
      ),
    }));

    const originalTargetStrip = withoutTask.find((s: any) => s.id === targetStripId);
    const prevLastPiece =
      originalTargetStrip && originalTargetStrip.pieces.length > 0
        ? originalTargetStrip.pieces[originalTargetStrip.pieces.length - 1]
        : null;

    const updated = withoutTask
      .map((strip: any) => {
        const pieces = [...strip.pieces];

        if (strip.id === targetStripId) {
          pieces.push({
            task: movingTask,
            taskId: movingTask.id,
            xMm: 0,
            widthMm: w,
            heightMm: h,
            visualHeight: strip.schematicHeight,
            heightDeltaMm: 0,
            pocket: 'full' as const,
          });
        }

        const stripBottom = strip.yMm + strip.heightMm;
        const stripDefs = defects
          .filter((d) => {
            const top = d.absoluteYMm ?? strip.yMm + d.yMm;
            const bot = top + d.heightMm;
            return top < stripBottom && bot > strip.yMm;
          })
          .sort((a, b) => a.xMm - b.xMm);

        let curX = usableLeft;
        const repositioned = pieces.map((p: any) => {
          for (const def of stripDefs) {
            const defL = Math.max(usableLeft, def.xMm - 10);
            const defR = Math.min(usableRight, def.xMm + def.widthMm + 10);
            if (curX + p.widthMm > defL && curX < defR) {
              curX = defR;
            }
          }
          const px = curX;
          curX += p.widthMm + 10;
          return { ...p, xMm: px };
        });

        const maxH =
          repositioned.length > 0
            ? Math.max(...repositioned.map((p) => p.heightMm), 150)
            : 150;

        const occupiedZones: { startX: number; endX: number }[] = [];
        repositioned.forEach((p) =>
          occupiedZones.push({ startX: p.xMm, endX: p.xMm + p.widthMm })
        );
        stripDefs.forEach((d) =>
          occupiedZones.push({ startX: d.xMm, endX: d.xMm + d.widthMm })
        );
        occupiedZones.sort((a, b) => a.startX - b.startX);

        const newRemnants: CutRemnantZone[] = [];
        let cursorX = usableLeft;

        for (const occ of occupiedZones) {
          const gap = occ.startX - cursorX;
          if (gap >= minRemnantWidthMm) {
            newRemnants.push({
              xMm: cursorX,
              widthMm: gap,
              label: `Залишок: ${gap} мм`,
              isScrap: false,
            });
          } else if (gap >= 20) {
            newRemnants.push({
              xMm: cursorX,
              widthMm: gap,
              label: `Брухт: ${gap} мм`,
              isScrap: true,
            });
          }
          cursorX = Math.max(cursorX, occ.endX + 10);
        }

        const tailGap = usableRight - cursorX;
        if (tailGap >= minRemnantWidthMm) {
          newRemnants.push({
            xMm: cursorX,
            widthMm: tailGap,
            label: `Залишок: ${tailGap} мм`,
            isScrap: false,
          });
        } else if (tailGap >= 20) {
          newRemnants.push({
            xMm: cursorX,
            widthMm: tailGap,
            label: `Брухт: ${tailGap} мм`,
            isScrap: true,
          });
        }

        const totalRemWidth = newRemnants.reduce((sum, r) => sum + r.widthMm, 0);
        const remStartX = newRemnants[0]?.xMm ?? usableLeft;

        return {
          ...strip,
          heightMm: Math.max(strip.heightMm || 150, maxH),
          pieces: repositioned,
          remnantStartX: remStartX,
          remnantWidthMm: totalRemWidth,
          remnants: newRemnants,
        };
      })
      .filter(
        (s: any) =>
          s.pieces.length > 0 ||
          s.isTechnical ||
          s.isTechnicalDefectStrip ||
          (s.remnantWidthMm && s.remnantWidthMm > 0)
      );

    let curSchematicY = 0;
    const toSave: SavedStripLayout[] = updated.map((s: any, idx: number) => {
      const schematicY = curSchematicY;
      curSchematicY += s.schematicHeight + STRIP_GAP;
      return {
        id: `strip-${idx + 1}`,
        index: idx + 1,
        heightMm: s.heightMm,
        yMm: s.yMm,
        schematicY,
        schematicHeight: s.schematicHeight,
        pieces: s.pieces.map((p: any) => ({
          taskId: p.task?.id || p.taskId,
          xMm: p.xMm,
          widthMm: p.widthMm,
          heightMm: p.heightMm,
          pocket: p.pocket || 'full',
        })),
        remnants: s.remnants,
        remnantStartX: s.remnantStartX,
        remnantWidthMm: s.remnantWidthMm,
        isTechnical: s.isTechnical,
        isTechnicalDefectStrip: s.isTechnicalDefectStrip,
      };
    });

    saveLockedLayout(toSave);

    const remainingTasks = tasks.filter((t: any) => t.id !== taskId);
    const insertIdx = prevLastPiece
      ? remainingTasks.findIndex(
          (t: any) => t.id === (prevLastPiece.task?.id || prevLastPiece.taskId)
        )
      : -1;

    const newTasks = [...remainingTasks];
    if (insertIdx !== -1) {
      newTasks.splice(insertIdx + 1, 0, movingTask);
    } else {
      newTasks.push(movingTask);
    }

    if (onTasksReordered) onTasksReordered(newTasks);
  };

  const executeInsertStripWithPiece = (taskId: string, insertAtIndex: number) => {
    handleRestoreFromBuffer(taskId);
    const movingTask = tasks.find((t: any) => t.id === taskId);
    if (!movingTask) return;

    const usableLeft = trimLeft;
    const usableRight = rollWidthMm - trimRight;
    const w = movingTask.isRotated90 ? movingTask.cutHeightMm : movingTask.cutWidthMm;
    const h = movingTask.isRotated90 ? movingTask.cutWidthMm : movingTask.cutHeightMm;

    const currentList: any[] =
      lockedStrips && lockedStrips.length > 0 ? lockedStrips : strips;
    const cleaned = currentList.map((s: any) => ({
      ...s,
      pieces: (s.pieces || []).filter(
        (p: any) => (p.task?.id || p.taskId) !== taskId
      ),
    }));

    const remnantStartX = usableLeft + w + 10;
    const remnantWidthMm = Math.max(0, usableRight - remnantStartX);

    const newStripObj: SavedStripLayout = {
      index: 0,
      heightMm: Math.max(h, 150),
      yMm: 0,
      schematicY: 0,
      schematicHeight: STRIP_BASE_VISUAL_HEIGHT,
      pieces: [
        {
          taskId: movingTask.id,
          xMm: usableLeft,
          widthMm: w,
          heightMm: h,
          pocket: 'full' as const,
        },
      ],
      remnantStartX,
      remnantWidthMm,
      remnants:
        remnantWidthMm >= minRemnantWidthMm
          ? [
              {
                xMm: remnantStartX,
                widthMm: remnantWidthMm,
                label: `Залишок: ${remnantWidthMm} мм`,
              },
            ]
          : [],
    };

    const updated = [...cleaned];
    updated.splice(insertAtIndex, 0, newStripObj);

    let curSchematicY = 0;
    let curPhysY = 0;
    const reindexed: SavedStripLayout[] = updated.map((s, idx) => {
      const schY = curSchematicY;
      const physY = curPhysY;
      curSchematicY += STRIP_BASE_VISUAL_HEIGHT + STRIP_GAP;
      curPhysY += s.heightMm;

      return {
        ...s,
        id: `strip-${idx + 1}`,
        index: idx + 1,
        yMm: physY,
        schematicY: schY,
        schematicHeight: STRIP_BASE_VISUAL_HEIGHT,
      };
    });

    saveLockedLayout(reindexed);

    const remainingTasks = tasks.filter((t: any) => t.id !== taskId);
    remainingTasks.splice(insertAtIndex, 0, movingTask);
    if (onTasksReordered) onTasksReordered(remainingTasks);
  };

  const handleRestoreToOriginalPlace = (piece: BufferedCutPiece) => {
    if (isReadOnly) return;
    const targetStrip = strips.find((s) => s.index === piece.originalStripIndex);
    if (!targetStrip) {
      alert(
        `Смугу №${piece.originalStripIndex} не знайдено! Використайте повернення у вільне місце або в кінець.`
      );
      return;
    }
    const isStripCut =
      targetStrip.isFullyCut ||
      targetStrip.pieces.some(
        (p: any) => p.task?.isCut || (p.task as any)?.isSubmittedToBas
      );
    if (isStripCut) {
      alert(
        `⛔ Заборонено! Смуга №${piece.originalStripIndex} уже відрізана ножем.`
      );
      return;
    }
    saveBufferedPiecesState(
      bufferedPieces.filter((p) => p.taskId !== piece.taskId)
    );
    executeDirectMove(piece.taskId, targetStrip.id);
  };

  const handleRestoreToFreeSlot = (piece: BufferedCutPiece) => {
    if (isReadOnly) return;
    const usableRight = rollWidthMm - trimRight;
    const candidateStrip = strips.find((s) => {
      const isStripCut =
        s.isFullyCut ||
        s.pieces.some(
          (p: any) => p.task?.isCut || (p.task as any)?.isSubmittedToBas
        );
      if (isStripCut) return false;
      const lastPiece = s.pieces[s.pieces.length - 1];
      const startX = lastPiece
        ? lastPiece.xMm + lastPiece.widthMm + 10
        : trimLeft;
      const availableW = Math.max(0, usableRight - startX);
      return availableW >= piece.widthMm;
    });

    if (!candidateStrip) {
      alert(
        `Немає непорізаної смуги з вільним місцем під ширину ${piece.widthMm} мм! Оберіть «🔚 В кінець».`
      );
      return;
    }
    saveBufferedPiecesState(
      bufferedPieces.filter((p) => p.taskId !== piece.taskId)
    );
    executeDirectMove(piece.taskId, candidateStrip.id);
  };

  const handleRestoreToEndOfQueue = (piece: BufferedCutPiece) => {
    if (isReadOnly) return;
    const movingTask = tasks.find((t) => t.id === piece.taskId);
    if (!movingTask) return;

    saveBufferedPiecesState(
      bufferedPieces.filter((p) => p.taskId !== piece.taskId)
    );

    const usableLeft = trimLeft;
    const usableRight = rollWidthMm - trimRight;
    const maxAllowedWidth = usableRight - usableLeft;
    const w = movingTask.isRotated90 ? movingTask.cutHeightMm : movingTask.cutWidthMm;

    const lastStrip = strips.length > 0 ? strips[strips.length - 1] : null;
    const isLastStripCut = Boolean(
      lastStrip &&
        (lastStrip.isFullyCut ||
          lastStrip.pieces.some((p: any) => p.task?.isCut))
    );
    const lastStripUsedW = lastStrip
      ? lastStrip.pieces.reduce((sum: number, p: any) => sum + p.widthMm + 10, 0)
      : 0;
    const canFitInLast = Boolean(
      lastStrip && !isLastStripCut && lastStripUsedW + w <= maxAllowedWidth
    );

    if (canFitInLast && lastStrip) {
      executeDirectMove(piece.taskId, lastStrip.id);
    } else {
      executeInsertStripWithPiece(piece.taskId, strips.length);
    }
  };

  const [drawingRect, setDrawingRect] = useState<{
    stripIndex: number;
    startX: number;
    startY: number;
    currX: number;
    currY: number;
  } | null>(null);

  const [pendingDefect, setPendingDefect] = useState<PendingDefectData | null>(
    null
  );
  const [dragState, setDragState] = useState<DragState | null>(null);

  const saveDefects = (updated: FabricDefectZone[]) => {
    setDefects(updated);
    if (onDefectsUpdated) onDefectsUpdated(updated);
  };

  const handleRemoveDefect = (id: string) => {
    const updatedDefects = defects.filter((d) => d.id !== id);
    const frozenCutOnly: SavedStripLayout[] = serializeStripsToSavedLayout(
      strips.filter(
        (s) =>
          s.isFullyCut ||
          s.pieces.some((p) => p.task.isCut || (p.task as any).isSubmittedToBas)
      )
    );
    const recalculated = calculateStripLayout({
      activeTasks,
      allTasks: tasks,
      rollWidthMm,
      trimLeft,
      trimRight,
      minRemnantWidthMm,
      maxHeightDifferenceMm,
      maxDefectExtensionMm,
      defects: updatedDefects,
      lockedStrips: frozenCutOnly,
      bufferedTaskIds,
      strictQueueOrder,
    });
    saveDefects(updatedDefects);
    saveLockedLayout(serializeStripsToSavedLayout(recalculated));
  };

  const getSvgCoordinates = useCallback((clientX: number, clientY: number) => {
    if (!svgRef.current) return { x: 0, y: 0 };
    const pt = svgRef.current.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svgRef.current.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const svgP = pt.matrixTransform(ctm.inverse());
    return { x: Math.round(svgP.x), y: Math.round(svgP.y) };
  }, []);

  useEffect(() => {
    const handleFsChange = () =>
      setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', handleFsChange);
    return () =>
      document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const totalLengthMm = useMemo(() => {
    if (strips.length === 0) return 0;
    return strips.reduce((max, s) => Math.max(max, s.yMm + s.heightMm), 0);
  }, [strips]);

  useEffect(() => {
    if (onPlanLengthCalculated) {
      onPlanLengthCalculated(Number((totalLengthMm / 1000).toFixed(2)), strips);
    }
  }, [totalLengthMm, strips, onPlanLengthCalculated]);

  const totalSchematicHeight = useMemo(() => {
    if (strips.length === 0) return 600;
    const last = strips[strips.length - 1];
    return last.schematicY + last.schematicHeight + 40;
  }, [strips]);

  const rulerTicks = useMemo(() => {
    const ticks = [];
    for (let x = 0; x <= rollWidthMm; x += 100) ticks.push(x);
    return ticks;
  }, [rollWidthMm]);

  const hoveredSwapTarget = useMemo(() => {
    if (!dragState || !dragState.hasMoved) return null;
    for (const strip of strips) {
      if (
        dragState.currentSvgY >= strip.schematicY &&
        dragState.currentSvgY <= strip.schematicY + strip.schematicHeight
      ) {
        for (const piece of strip.pieces) {
          if (piece.task.id === dragState.task.id) continue;
          if (piece.task.isCut || (piece.task as any).isSubmittedToBas) continue;
          if (
            dragState.currentSvgX >= piece.xMm &&
            dragState.currentSvgX <= piece.xMm + piece.widthMm
          ) {
            return { strip, piece };
          }
        }
      }
    }
    return null;
  }, [dragState, strips]);

  const hoveredInsertGapIndex = useMemo<number | null>(() => {
    if (!dragState || !dragState.hasMoved || hoveredSwapTarget || isReadOnly)
      return null;
    if (strips.length === 0) return 0;

    const firstStrip = strips[0];
    if (dragState.currentSvgY <= firstStrip.schematicY + 25) return 0;

    for (let i = 0; i < strips.length - 1; i++) {
      const boundaryY = strips[i].schematicY + strips[i].schematicHeight;
      if (
        dragState.currentSvgY >= boundaryY - 25 &&
        dragState.currentSvgY <= boundaryY + STRIP_GAP + 25
      ) {
        return i + 1;
      }
    }

    const lastStrip = strips[strips.length - 1];
    if (
      dragState.currentSvgY >=
      lastStrip.schematicY + lastStrip.schematicHeight - 25
    ) {
      return strips.length;
    }

    return null;
  }, [dragState, hoveredSwapTarget, strips, isReadOnly]);

  const activeHoverStripInfo = useMemo<HoverStripDropInfo | null>(() => {
    if (
      !dragState ||
      !dragState.hasMoved ||
      hoveredSwapTarget ||
      hoveredInsertGapIndex !== null
    ) {
      return null;
    }

    const targetStrip = strips.find(
      (s) =>
        dragState.currentSvgY > s.schematicY + 25 &&
        dragState.currentSvgY < s.schematicY + s.schematicHeight - 25
    );
    if (!targetStrip) return null;

    const hasCutInStrip = targetStrip.pieces.some(
      (p: CutStripPiece) => p.task.isCut || (p.task as any).isSubmittedToBas
    );
    if (hasCutInStrip) {
      return {
        stripId: targetStrip.id,
        fits: false,
        zoneName: 'порізаній смузі (зміни заборонено)',
        remainingAfterDrop: 0,
        deficit: dragState.pieceW,
      };
    }

    const stripDefects = defects.filter(
      (d) => d.stripIndex === targetStrip.index
    );
    const localDef = stripDefects[0];
    const usableLeft = trimLeft;
    const usableRight = rollWidthMm - trimRight;

    let availableWidth = 0;
    let zoneName = 'смузі';

    if (!localDef) {
      const otherPieces = targetStrip.pieces.filter(
        (p: CutStripPiece) => p.task.id !== dragState.task.id
      );
      const lastOther = otherPieces[otherPieces.length - 1];
      const nextX = lastOther
        ? lastOther.xMm + lastOther.widthMm + 10
        : usableLeft;
      availableWidth = Math.max(0, usableRight - nextX);
    } else if (dragState.currentSvgX < localDef.xMm) {
      const leftPieces = targetStrip.pieces.filter(
        (p: CutStripPiece) =>
          p.task.id !== dragState.task.id && p.xMm < localDef.xMm
      );
      const lastLeft = leftPieces[leftPieces.length - 1];
      const nextX = lastLeft
        ? lastLeft.xMm + lastLeft.widthMm + 10
        : usableLeft;
      availableWidth = Math.max(0, localDef.xMm - 10 - nextX);
      zoneName = 'лівій кишені';
    } else {
      const rightPieces = targetStrip.pieces.filter(
        (p: CutStripPiece) =>
          p.task.id !== dragState.task.id && p.xMm > localDef.xMm
      );
      const startRight = localDef.xMm + localDef.widthMm + 10;
      const lastRight = rightPieces[rightPieces.length - 1];
      const nextX = lastRight
        ? lastRight.xMm + lastRight.widthMm + 10
        : startRight;
      availableWidth = Math.max(0, usableRight - nextX);
      zoneName = 'правій кишені';
    }

    const fits = dragState.pieceW <= availableWidth;

    return {
      stripId: targetStrip.id,
      fits,
      zoneName,
      remainingAfterDrop: availableWidth - dragState.pieceW,
      deficit: dragState.pieceW - availableWidth,
    };
  }, [
    dragState,
    hoveredSwapTarget,
    hoveredInsertGapIndex,
    strips,
    defects,
    trimLeft,
    trimRight,
    rollWidthMm,
  ]);

  useEffect(() => {
    if (!dragState) return;

    const handleGlobalPointerMove = (e: PointerEvent) => {
      const dist = Math.hypot(
        e.clientX - dragState.startClientX,
        e.clientY - dragState.startClientY
      );
      const { x, y } = getSvgCoordinates(e.clientX, e.clientY);

      setDragState((prev) =>
        prev
          ? {
              ...prev,
              currentSvgX: x,
              currentSvgY: y,
              hasMoved: prev.hasMoved || dist > 6,
            }
          : null
      );
    };

    const handleGlobalPointerUp = () => {
      if (!dragState) return;

      if (dragState.hasMoved && onTasksReordered) {
        justDraggedRef.current = true;
        setTimeout(() => {
          justDraggedRef.current = false;
        }, 150);

        if (hoveredInsertGapIndex !== null) {
          executeInsertStripWithPiece(dragState.task.id, hoveredInsertGapIndex);
          setDragState(null);
          return;
        }

        if (hoveredSwapTarget) {
          const taskA = dragState.task;
          const taskB = hoveredSwapTarget.piece.task;
          const stripA = strips.find((s: any) =>
            s.pieces.some((p: any) => (p.task?.id || p.taskId) === taskA.id)
          );
          const stripB = hoveredSwapTarget.strip;
          const usableW = rollWidthMm - trimLeft - trimRight;

          const wA = taskA.isRotated90 ? taskA.cutHeightMm : taskA.cutWidthMm;
          const wB = taskB.isRotated90 ? taskB.cutHeightMm : taskB.cutWidthMm;

          if (stripA && stripA.id !== stripB.id) {
            const widthInA =
              stripA.pieces.reduce((sum: number, p: any) => {
                const pW =
                  (p.task?.id || p.taskId) === taskA.id ? wB : p.widthMm;
                return sum + pW + 10;
              }, 0) - 10;

            const widthInB =
              stripB.pieces.reduce((sum: number, p: any) => {
                const pW =
                  (p.task?.id || p.taskId) === taskB.id ? wA : p.widthMm;
                return sum + pW + 10;
              }, 0) - 10;

            if (widthInA > usableW || widthInB > usableW) {
              alert(
                `⛔ Заборонено! Після обміну деталі не вміщаються в ширину рулону (${usableW} мм).`
              );
              setDragState(null);
              return;
            }
          }

          executeDirectSwap(taskA.id, taskB.id);
          setDragState(null);
          return;
        } else if (activeHoverStripInfo) {
          const targetStrip = strips.find(
            (s: any) => s.id === activeHoverStripInfo.stripId
          );
          if (!targetStrip || !activeHoverStripInfo.fits) {
            if (targetStrip && !activeHoverStripInfo.fits) {
              alert(
                `⛔ Заборонено! Деталь завширшки ${dragState.pieceW} мм не влазить у цю смугу (дефіцит: ${activeHoverStripInfo.deficit} мм).`
              );
            }
            setDragState(null);
            return;
          }

          executeDirectMove(dragState.task.id, targetStrip.id);
          setDragState(null);
          return;
        }
      }

      setDragState(null);
    };

    window.addEventListener('pointermove', handleGlobalPointerMove);
    window.addEventListener('pointerup', handleGlobalPointerUp);

    return () => {
      window.removeEventListener('pointermove', handleGlobalPointerMove);
      window.removeEventListener('pointerup', handleGlobalPointerUp);
    };
  }, [
    dragState,
    hoveredSwapTarget,
    hoveredInsertGapIndex,
    activeHoverStripInfo,
    strips,
    tasks,
    getSvgCoordinates,
    onTasksReordered,
  ]);

  const handleStartDrag = (
    e: React.PointerEvent,
    task: FabricCutTaskItem,
    pieceW: number,
    pieceH: number,
    stripId: string
  ) => {
    if (isDefectMode || e.button !== 0 || isReadOnly) return;
    if (!canEditLayout || task.isCut || (task as any).isSubmittedToBas) return;
    e.stopPropagation();
    const { x, y } = getSvgCoordinates(e.clientX, e.clientY);
    setDragState({
      task,
      pieceW,
      pieceH,
      sourceStripId: stripId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      currentSvgX: x,
      currentSvgY: y,
      hasMoved: false,
    });
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDefectMode || e.button !== 0) return;
    const { x, y } = getSvgCoordinates(e.clientX, e.clientY);
    const clickedStrip = strips.find(
      (s) => y >= s.schematicY && y <= s.schematicY + s.schematicHeight
    );
    if (!clickedStrip) return;
    setDrawingRect({
      stripIndex: clickedStrip.index,
      startX: x,
      startY: y,
      currX: x,
      currY: y,
    });
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDefectMode || !drawingRect) return;
    const { x, y } = getSvgCoordinates(e.clientX, e.clientY);
    setDrawingRect((prev) => (prev ? { ...prev, currX: x, currY: y } : null));
  };

  const handleSvgPointerUp = () => {
    if (!isDefectMode || !drawingRect) return;
    const startStrip = strips.find((s) => s.index === drawingRect.stripIndex);
    if (!startStrip) {
      setDrawingRect(null);
      return;
    }

    const x = Math.max(
      trimLeft,
      Math.min(drawingRect.startX, drawingRect.currX)
    );
    const widthMm = Math.abs(drawingRect.currX - drawingRect.startX);
    const minY = Math.min(drawingRect.startY, drawingRect.currY);
    const maxY = Math.max(drawingRect.startY, drawingRect.currY);

    const topStrip =
      strips.find(
        (s) =>
          minY >= s.schematicY &&
          minY <= s.schematicY + s.schematicHeight + STRIP_GAP
      ) || startStrip;
    const botStrip =
      strips.find(
        (s) =>
          maxY >= s.schematicY &&
          maxY <= s.schematicY + s.schematicHeight + STRIP_GAP
      ) || strips[strips.length - 1];

    const topScale =
      topStrip.schematicHeight / Math.max(topStrip.heightMm, 150);
    const botScale =
      botStrip.schematicHeight / Math.max(botStrip.heightMm, 150);

    const localTopY = Math.max(
      0,
      Math.min(
        topStrip.heightMm,
        Math.round((minY - topStrip.schematicY) / topScale)
      )
    );
    const localBotY = Math.max(
      0,
      Math.min(
        botStrip.heightMm,
        Math.round((maxY - botStrip.schematicY) / botScale)
      )
    );

    const absTopY = topStrip.yMm + localTopY;
    const absBotY = botStrip.yMm + localBotY;
    const physicalHeight = Math.max(20, absBotY - absTopY);
    const topStripBottom = topStrip.yMm + topStrip.heightMm;
    const excessHeight = Math.max(
      0,
      absTopY + physicalHeight - topStripBottom
    );

    if (widthMm > 15 && physicalHeight > 10) {
      const usableW = rollWidthMm - trimLeft - trimRight;
      const isFull = widthMm >= usableW * 0.8;

      setPendingDefect({
        stripIndex: topStrip.index,
        absoluteYMm: absTopY,
        xMm: isFull ? trimLeft : Math.round(x / 10) * 10,
        yMm: Math.round(localTopY / 10) * 10,
        widthMm: isFull ? usableW : Math.round(widthMm / 10) * 10,
        heightMm: Math.round(physicalHeight / 10) * 10,
        reason: isFull
          ? 'Брак на всю ширину рулону'
          : 'Пляма / затяжка на тканині',
        isFullWidth: isFull,
        strategy: isFull ? 'defect_strip' : 'bypass',
        excessHeightMm: excessHeight,
      });
    }

    setDrawingRect(null);
  };

  const handleOpenEditDefect = (defect: FabricDefectZone) => {
    const absY = defect.absoluteYMm ?? defect.yMm;
    const activeCutOriginY = strips.find((s) => !s.isFullyCut)?.yMm ?? 0;
    const cutOffsetY = Math.max(0, absY - activeCutOriginY);
    const parentStrip =
      strips.find((s) => absY >= s.yMm && absY < s.yMm + s.heightMm) ||
      strips[0];
    const stripBottom = parentStrip.yMm + parentStrip.heightMm;
    const excessHeight = Math.max(0, absY + defect.heightMm - stripBottom);

    setPendingDefect({
      id: defect.id,
      stripIndex: parentStrip.index,
      absoluteYMm: absY,
      xMm: defect.xMm,
      yMm: cutOffsetY,
      widthMm: defect.widthMm,
      heightMm: defect.heightMm,
      reason: defect.reason,
      isFullWidth: Boolean(defect.isFullWidth),
      strategy: defect.strategy || 'defect_strip',
      excessHeightMm: excessHeight,
    });
  };

  const handleConfirmDefectModal = () => {
    if (!pendingDefect) return;
    const usableW = rollWidthMm - trimLeft - trimRight;
    const strategy = pendingDefect.strategy || 'defect_strip';
    const isEditing = Boolean(pendingDefect.id);
    const targetDefectId = pendingDefect.id || `defect-${Date.now()}`;

    const frozenCutStripsList = strips.filter(
      (s) =>
        s.isFullyCut ||
        s.pieces.some((p) => p.task.isCut || (p.task as any).isSubmittedToBas)
    );
    const lastFrozen = frozenCutStripsList[frozenCutStripsList.length - 1];
    const activeCutOriginY = lastFrozen
      ? lastFrozen.yMm + lastFrozen.heightMm
      : 0;

    const inputY = Math.max(0, pendingDefect.yMm || 0);
    const absY = activeCutOriginY + inputY;
    const parentStrip =
      strips.find((s) => absY >= s.yMm && absY < s.yMm + s.heightMm) ||
      strips[0];

    const defectToSave: FabricDefectZone = {
      id: targetDefectId,
      stripIndex: parentStrip ? parentStrip.index : pendingDefect.stripIndex || 1,
      absoluteYMm: absY,
      xMm: pendingDefect.isFullWidth ? trimLeft : pendingDefect.xMm,
      yMm: inputY,
      widthMm: pendingDefect.isFullWidth ? usableW : pendingDefect.widthMm,
      heightMm: pendingDefect.heightMm,
      reason: pendingDefect.reason,
      isFullWidth: pendingDefect.isFullWidth,
      strategy,
      createdAt: new Date().toISOString(),
    };

    const updatedDefects = isEditing
      ? defects.map((d) => (d.id === targetDefectId ? defectToSave : d))
      : [...defects, defectToSave];

    const frozenCutOnly = serializeStripsToSavedLayout(frozenCutStripsList);

    const recalculatedStrips = calculateStripLayout({
      activeTasks,
      allTasks: tasks,
      rollWidthMm,
      trimLeft,
      trimRight,
      minRemnantWidthMm,
      maxHeightDifferenceMm,
      maxDefectExtensionMm,
      defects: updatedDefects,
      lockedStrips: frozenCutOnly,
      bufferedTaskIds,
      strictQueueOrder,
    });

    saveDefects(updatedDefects);
    saveLockedLayout(serializeStripsToSavedLayout(recalculatedStrips));
    setPendingDefect(null);
    setIsDefectMode(false);
  };

  const activeFirstStrip = strips.find((s) => !s.isFullyCut) || strips[0];

  const uncutActiveTasksCount = useMemo(
    () =>
      activeTasks.filter(
        (t) => !t.isCut && !Boolean((t as any).isSubmittedToBas)
      ).length,
    [activeTasks]
  );

  const handleOptimizeLayout = () => {
    if (isReadOnly || !canEditLayout) return;
    const res = optimize2DStripLayout({
      activeTasks,
      allTasks: tasks,
      rollWidthMm,
      trimLeft,
      trimRight,
      minRemnantWidthMm,
      maxHeightDifferenceMm,
      maxDefectExtensionMm,
      defects,
      lockedStrips,
      bufferedTaskIds,
    });

    const baseM = (res.baselineLengthMm / 1000).toFixed(2);
    const optM = (res.optimizedLengthMm / 1000).toFixed(2);

    if (res.changed) {
      if (Object.keys(res.rotatedTaskIds).length > 0 && onApplyRotations) {
        onApplyRotations(res.rotatedTaskIds);
      }
      saveLockedLayout(serializeStripsToSavedLayout(res.strips));
      if (res.savedMm > 0) {
        const savedM = (res.savedMm / 1000).toFixed(2);
        setOptimizationFeedback(
          `✅ Оптимізовано: економія ${savedM} м (було ${baseM} м ➔ ${optM} м, смуг: ${res.baselineStripCount} ➔ ${res.optimizedStripCount})`
        );
      } else {
        setOptimizationFeedback(
          `✅ Оптимізовано розташування смуг і залишків (${optM} м, смуг: ${res.optimizedStripCount})`
        );
      }
    } else {
      setOptimizationFeedback(`✓ Поточна розкладка по черзі вже оптимальна (${baseM} м)`);
    }
  };

  const handleResetToQueueOrder = () => {
    if (isReadOnly || !canEditLayout) return;
    const frozenCutStrips = strips.filter(
      (s) =>
        s.isFullyCut ||
        s.pieces.some((p) => Boolean(p.task?.isCut || (p.task as any)?.isSubmittedToBas))
    );
    if (frozenCutStrips.length > 0) {
      saveLockedLayout(serializeStripsToSavedLayout(frozenCutStrips));
    } else {
      saveLockedLayout([]);
    }
    if (onResetTaskOrder) {
      onResetTaskOrder();
    }
    setOptimizationFeedback('↩️ Повернуто стандартний порядок черги диспетчера');
  };

  return (
    <div
      ref={containerRef}
      className={`bg-slate-950 border border-slate-800 rounded-3xl p-3 shadow-2xl flex flex-col gap-2.5 relative select-none ${
        isFullscreen ? 'w-screen h-screen overflow-auto p-4' : ''
      }`}
    >
      <CanvasBufferPanel
        strips={strips}
        activeTasksCount={activeTasks.length}
        fabricName={fabricName}
        rollWidthMm={rollWidthMm}
        totalLengthMm={totalLengthMm}
        canEditLayout={canEditLayout}
        trimLeft={trimLeft}
        trimRight={trimRight}
        onLeftTrimChange={handleLeftTrimChange}
        onRightTrimChange={handleRightTrimChange}
        zoomScale={zoomScale}
        onZoomChange={(updater) => setZoomScale(updater)}
        onZoomReset={() => setZoomScale(1.0)}
        isReadOnly={isReadOnly}
        isBaselineLocked={isBaselineLocked}
        isRevisionUnlocked={isRevisionUnlocked}
        isDefectMode={isDefectMode}
        onToggleDefectMode={() => setIsDefectMode(!isDefectMode)}
        onRequestDefectUnlock={onRequestDefectUnlock}
        isFullScreenActive={isFullScreenActive}
        onToggleFullscreen={onToggleFullWorkspace || toggleFullscreen}
        bufferedPieces={bufferedPieces}
        otherAvailableRolls={otherAvailableRolls}
        targetTransferRollId={targetTransferRollId}
        onTargetTransferRollChange={setTargetTransferRollId}
        onTransferBufferedToRoll={onTransferBufferedToRoll}
        onRestoreToOriginalPlace={handleRestoreToOriginalPlace}
        onRestoreToFreeSlot={handleRestoreToFreeSlot}
        onRestoreToEndOfQueue={handleRestoreToEndOfQueue}
        getCanvasRollId={getCanvasRollId}
        onOptimizeLayout={handleOptimizeLayout}
        onResetToQueueOrder={handleResetToQueueOrder}
        hasCustomOrOptimizedLayout={Boolean(lockedStrips && lockedStrips.length > 0)}
        optimizationFeedback={optimizationFeedback}
        onDismissOptimizationFeedback={() => setOptimizationFeedback(null)}
        canOptimize={uncutActiveTasksCount >= 2}
      />

      {/* Стіл розкрою смуг з динамічною висотою з конструктора вигляду */}
      <div className="w-full relative flex-1 min-h-0">
        <div
          ref={scrollContainerRef}
          style={{
            height: isFullScreenActive
              ? '76vh'
              : 'var(--ui-canvas-h, 64vh)',
          }}
          className="w-full border border-slate-800 rounded-2xl bg-slate-900/40 overflow-auto relative"
        >
          <div
            style={{
              width: `${100 * zoomScale}%`,
              minWidth: '880px',
              transition: 'width 0.12s ease-out',
            }}
          >
            <CanvasStripSvgList
              svgRef={svgRef}
              rollWidthMm={rollWidthMm}
              totalSchematicHeight={totalSchematicHeight}
              trimLeft={trimLeft}
              trimRight={trimRight}
              rulerTicks={rulerTicks}
              strips={strips}
              defects={defects}
              canEditLayout={canEditLayout}
              isReadOnly={isReadOnly}
              isDefectMode={isDefectMode}
              maxRollLengthMm={maxRollLengthMm}
              dragState={dragState}
              drawingRect={drawingRect}
              hoveredSwapTarget={hoveredSwapTarget}
              hoveredInsertGapIndex={hoveredInsertGapIndex}
              activeHoverStripInfo={activeHoverStripInfo}
              onSvgPointerDown={handleSvgPointerDown}
              onSvgPointerMove={handleSvgPointerMove}
              onSvgPointerUp={handleSvgPointerUp}
              onStartDrag={handleStartDrag}
              onSendToBufferWithMeta={handleSendToBufferWithMeta}
              onToggleRotate={onToggleRotate}
              onInsertStrip={handleInsertStrip}
              onDeleteEmptyStrip={handleDeleteEmptyStrip}
              onOpenEditDefect={handleOpenEditDefect}
              onRemoveDefect={handleRemoveDefect}
            />
          </div>
        </div>
      </div>

      {/* Нижня панель різу смуги */}
      {activeFirstStrip &&
        (() => {
          const stripExceedsRoll = Boolean(
            maxRollLengthMm &&
              activeFirstStrip.yMm + activeFirstStrip.heightMm > maxRollLengthMm
          );

          return (
            <div className="bg-slate-900/95 border border-slate-800 p-3 rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-xl">
              <div className="flex items-center gap-3">
                <span className="p-2 bg-sky-500/20 text-sky-400 rounded-xl font-bold font-mono text-xs">
                  Черга різу: Смуга #{activeFirstStrip.index}
                </span>
                <span className="text-xs text-slate-300">
                  Загальна довжина розкладки:{' '}
                  <b
                    className={`font-mono text-sm ${
                      maxRollLengthMm && totalLengthMm > maxRollLengthMm
                        ? 'text-rose-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {(totalLengthMm / 1000).toFixed(2)} м
                  </b>{' '}
                  <span className="text-slate-500 font-mono">
                    ({totalLengthMm} мм)
                  </span>
                </span>
              </div>

              {stripExceedsRoll &&
              maxRollLengthMm &&
              activeFirstStrip.yMm +
                activeFirstStrip.heightMm -
                maxRollLengthMm >
                100 ? (
                <div className="px-6 py-2.5 rounded-xl font-black text-xs bg-rose-950 border-2 border-rose-500 text-rose-300 shadow-lg flex items-center gap-2 animate-pulse">
                  <span>🛑</span>
                  <span>
                    РІЗ ЗАБЛОКОВАНО: СМУГА ВИХОДИТЬ ЗА ДОВЖИНУ РУЛОНУ (
                    {activeFirstStrip.yMm + activeFirstStrip.heightMm} &gt;{' '}
                    {maxRollLengthMm} мм)
                  </span>
                </div>
              ) : hasPendingPlanRequest ? (
                <div className="px-6 py-2.5 rounded-xl font-black text-xs bg-amber-950 border-2 border-amber-500/80 text-amber-300 shadow-lg flex items-center gap-2 animate-pulse">
                  <span>⏳</span>
                  <span>РІЗ ЗАБЛОКОВАНО: ОЧІКУЄТЬСЯ ПОГОДЖЕННЯ ДИСПЕТЧЕРА</span>
                </div>
              ) : !isBaselineLocked ? (
                <div className="px-6 py-2.5 rounded-xl font-black text-xs bg-slate-800 border-2 border-amber-500/80 text-amber-300 shadow-lg flex items-center gap-2">
                  <span>🔒</span>
                  <span>РІЗ ЗАБЛОКОВАНО: ЗАТВЕРДІТЬ ПЛАН ДЛЯ СТАРТУ</span>
                </div>
              ) : isReadOnly ? (
                <button
                  type="button"
                  disabled
                  className="px-6 py-2.5 rounded-xl font-black text-xs bg-slate-800 border border-slate-700 text-slate-500 cursor-not-allowed flex items-center gap-2"
                >
                  <span>🔒</span>
                  <span>РІЗ ЗАБЛОКОВАНО (ДЕФІЦИТ ТКАНИНИ)</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    saveLockedLayout(serializeStripsToSavedLayout(strips));
                    onSelectStrip(activeFirstStrip);
                  }}
                  className={`px-6 py-2.5 rounded-xl font-black text-xs tracking-wider transition-all shadow-lg flex items-center gap-2 cursor-pointer dunes-scaled-btn ${
                    activeFirstStrip.isFullyCut
                      ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700'
                      : 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-600/30 active:scale-95'
                  }`}
                >
                  <span>✂️</span>
                  <span>
                    {activeFirstStrip.isFullyCut
                      ? `ПЕРЕГЛЯНУТИ СМУГУ №${activeFirstStrip.index}`
                      : `ВІДРІЗАТИ СМУГУ №${activeFirstStrip.index} (${activeFirstStrip.heightMm} мм)`}
                  </span>
                </button>
              )}
            </div>
          );
        })()}

      <DefectModal
        pendingDefect={pendingDefect}
        rollWidthMm={rollWidthMm}
        trimLeft={trimLeft}
        trimRight={trimRight}
        maxAllowedExtensionMm={maxDefectExtensionMm}
        onChange={(updated) => setPendingDefect(updated)}
        onClose={() => setPendingDefect(null)}
        onConfirm={handleConfirmDefectModal}
      />
    </div>
  );
};