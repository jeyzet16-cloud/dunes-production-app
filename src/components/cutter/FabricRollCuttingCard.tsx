import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import type {
  FabricCutTaskItem,
  TechnologySettings,
  CuttingAct,
  RollStockItem,
  CuttingActRemnant,
  CuttingDeviationReason,
  BufferedCutPiece,
} from '../../types/domain';
import {
  InteractiveCuttingCanvas,
  type CutStrip,
  type FabricDefectZone,
} from './canvas/InteractiveCuttingCanvas';
import { StripFocusModal } from './canvas/StripFocusModal';
import { RemnantsRackModal } from './RemnantsRackModal';
import { RemnantCuttingModal } from './RemnantCuttingModal';
import type { RemnantItem } from '../../types/remnant';
import { CuttingDeviationModal } from './CuttingDeviationModal';
import { api } from '../../api/client';
import { BAS_BASE_URL, BAS_AUTH_HEADER } from '../../config';
import { getCurrentSession } from '../../utils/authManager';
import {
  findRemnantMatchesForFabric,
  saveRemnantToBas,
  applyRemnantUsageInBas,
  syncRemnantsFromBas,
} from '../../utils/remnantsManager';

interface FabricRollCuttingCardProps {
  tableId?: string;
  fabricName: string;
  tasks: FabricCutTaskItem[];
  rollWidthMm: number;
  settings: TechnologySettings;
  tableAutoToleranceMeters?: number;
  allowStripHeightAdjust?: boolean;
  maxStripIncreaseMm?: number;
  maxStripDecreaseMm?: number;
  isRevisionUnlocked?: boolean;
  isReadOnly?: boolean;
  availableRolls?: RollStockItem[];
  selectedRollId?: string;
  onSelectRoll?: (rollId: string) => void;
  onMoveTasksToNextRoll?: (taskIds: string[], targetRollId: string, switchToRoll?: boolean) => void;
  savedDefects?: FabricDefectZone[];
  savedLayout?: any[] | null;
  savedBaseline?: number;
  hasPendingPlanRequest?: boolean;
  bufferedPieces?: BufferedCutPiece[];
  onSaveBufferedPieces?: (pieces: BufferedCutPiece[]) => void;
  onStatusChange?: (orderId: string, newStatus: any) => void;
  onSaveLayout?: (fabricName: string, layout: any[] | null) => void;
  onSaveBaseline?: (fabricName: string, meters: number) => void;
  onRollWidthChange: (newWidth: number) => void;
  onRequestDefectUnlock?: () => void;
  onClearRevision?: (fabricName: string) => void;
  onRequestPlanChange?: (
    requestedMeters: number,
    overrunMeters: number,
    reason: string | CuttingDeviationReason,
    comment: string,
    overflowOrders?: any[],
    fittingMeters?: number
  ) => void;
  onToggleCut: (taskId: string) => void;
  onToggleRotate?: (taskId: string) => void;
  onApplyRotations?: (rotations: Record<string, boolean>) => void;
  onSaveDefects?: (fabricName: string, defects: FabricDefectZone[]) => void;
  onSaveRemnantAudit?: (auditItem: any) => void;
  onActSubmitted?: () => void;
  onTasksReordered?: (newTasks: FabricCutTaskItem[]) => void;
  onResetTaskOrder?: () => void;
  onReportDefect: (task: FabricCutTaskItem) => void;
  leftTopSlot?: React.ReactNode;
  leftBottomSlot?: React.ReactNode;
  rightTopSlot?: React.ReactNode;
  strictQueueOrder?: boolean;
}

export const FabricRollCuttingCard: React.FC<FabricRollCuttingCardProps> = ({
  tableId,
  fabricName,
  tasks,
  rollWidthMm: initialRollWidthMm,
  settings,
  tableAutoToleranceMeters = 1.0,
  allowStripHeightAdjust = false,
  maxStripIncreaseMm = 150,
  maxStripDecreaseMm = 50,
  isRevisionUnlocked = false,
  isReadOnly = false,
  hasPendingPlanRequest = false,
  savedDefects = [],
  bufferedPieces = [],
  availableRolls = [],
  onMoveTasksToNextRoll,
  savedLayout,
  onActSubmitted,
  onSaveBufferedPieces,
  savedBaseline = 0,
  selectedRollId,
  onSelectRoll,
  onClearRevision,
  onStatusChange,
  onSaveLayout,
  onSaveBaseline,
  onRollWidthChange,
  onRequestPlanChange,
  onToggleCut,
  onToggleRotate,
  onApplyRotations,
  onRequestDefectUnlock,
  onSaveDefects,
  onSaveRemnantAudit,
  onTasksReordered,
  onResetTaskOrder,
  onReportDefect,
  leftTopSlot,
  leftBottomSlot,
  rightTopSlot,
  strictQueueOrder = false,
}) => {
  const workspaceContainerRef = useRef<HTMLDivElement | null>(null);
  const [isWorkspaceFullscreen, setIsWorkspaceFullscreen] = useState<boolean>(false);

  const [selectedRollIndex, setSelectedRollIndex] = useState<number>(0);
  const [canvasPlanMeters, setCanvasPlanMeters] = useState<number>(0);
  const [canvasStrips, setCanvasStrips] = useState<CutStrip[]>([]);
  const [submittedTaskIds, setSubmittedTaskIds] = useState<Set<string>>(new Set());
  const [rackCutTaskIds, setRackCutTaskIds] = useState<Set<string>>(new Set());
  const [_baselineMeters, setBaselineMeters] = useState<number>(savedBaseline);

  useEffect(() => {
    setBaselineMeters(savedBaseline);
  }, [savedBaseline, fabricName]);

  useEffect(() => {
    const handleFsChange = () => {
      setIsWorkspaceFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const toggleWorkspaceFullscreen = useCallback(() => {
    if (!workspaceContainerRef.current) return;
    if (!document.fullscreenElement) {
      workspaceContainerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }, []);

  const [appliedDeviations, setAppliedDeviations] = useState<
    {
      reasonId: string;
      reasonName: string;
      approvalType: string;
      meters: number;
      comment?: string;
      isApproved: boolean;
    }[]
  >([]);

  const [selectedStrip, setSelectedStrip] = useState<CutStrip | null>(null);
  const [defectSelectTaskId, setDefectSelectTaskId] = useState<string>('');
  const [isRackModalOpen, setIsRackModalOpen] = useState(false);
  const [isDeviationModalOpen, setIsDeviationModalOpen] = useState(false);
  const [isSubmittingAct, setIsSubmittingAct] = useState(false);
  const [remnantRefreshKey, setRemnantRefreshKey] = useState(0);

  const [sessionSavedRemnants, setSessionSavedRemnants] = useState<CuttingActRemnant[]>([]);
  const [liveDefects, setLiveDefects] = useState<FabricDefectZone[]>([]);

  const [isPlanApprovalModalOpen, setIsPlanApprovalModalOpen] = useState(false);
  const [reasonsLibrary, setReasonsLibrary] = useState<string[]>([
    'Брак тканини в рулоні (плями / затяжка)',
    'Пошкоджений край рулону',
    'Технологічний зріз початку/кінця',
    'Косий зріз рулону від постачальника',
    'Перепад висот (додано окрему смугу)',
  ]);
  const [selectedReason, setSelectedReason] = useState<string>(
    'Брак тканини в рулоні (плями / затяжка)'
  );
  const [customReasonText, setCustomReasonText] = useState('');
  const [saveToLibraryCheckbox, setSaveToLibraryCheckbox] = useState(false);

  useEffect(() => {
    fetch(`${BAS_BASE_URL}/settings/routing?key=DEFECT_REASONS_LIBRARY`, {
      headers: { Authorization: BAS_AUTH_HEADER },
    })
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data) && data.length > 0) {
          setReasonsLibrary(data);
          setSelectedReason(data[0]);
        }
      })
      .catch(() => {});
  }, []);

  const getCardRollId = (r: RollStockItem | null | undefined, idx?: number): string => {
    if (!r) return '';
    return r.seriesName || r.seriesId || (r as any).rollId || (r as any).id || String(idx ?? '1');
  };

  useEffect(() => {
    if (selectedRollId && availableRolls.length > 0) {
      const foundIdx = availableRolls.findIndex(
        (r, idx) => getCardRollId(r, idx) === selectedRollId
      );
      if (foundIdx !== -1 && foundIdx !== selectedRollIndex) {
        setSelectedRollIndex(foundIdx);
      }
    }
  }, [selectedRollId, availableRolls, selectedRollIndex]);

  const activePhysicalRoll = useMemo(() => {
    if (!availableRolls || availableRolls.length === 0) return null;
    return availableRolls[selectedRollIndex] || availableRolls[0] || null;
  }, [availableRolls, selectedRollIndex]);

  const effectiveRollWidthMm = useMemo(() => {
    if (activePhysicalRoll && activePhysicalRoll.widthMm > 0) {
      return activePhysicalRoll.widthMm;
    }
    return initialRollWidthMm > 0 ? initialRollWidthMm : 2000;
  }, [activePhysicalRoll, initialRollWidthMm]);

  useEffect(() => {
    if (effectiveRollWidthMm !== initialRollWidthMm) {
      onRollWidthChange(effectiveRollWidthMm);
    }
  }, [effectiveRollWidthMm, initialRollWidthMm, onRollWidthChange]);

  useEffect(() => {
    syncRemnantsFromBas().then(() => setRemnantRefreshKey((prev) => prev + 1));
  }, [fabricName]);

  const remnantMatches = useMemo(() => {
    return findRemnantMatchesForFabric(tasks, fabricName);
  }, [tasks, fabricName, remnantRefreshKey]);

  const activeStrip = useMemo(() => {
    if (!selectedStrip) return null;
    const updatedPieces = selectedStrip.pieces.map((piece) => {
      const liveTask = tasks.find((t) => t.id === piece.task.id);
      return liveTask ? { ...piece, task: liveTask } : piece;
    });
    const isFullyCut =
      updatedPieces.length > 0
        ? updatedPieces.every((p) => p.task.isCut)
        : Boolean(selectedStrip.isFullyCut);
    return {
      ...selectedStrip,
      pieces: updatedPieces,
      isFullyCut,
    };
  }, [selectedStrip, tasks]);

  const allCompleted = tasks.length > 0 && tasks.every((t) => t.isCut);
  const cutCount = tasks.filter((t) => t.isCut).length;

  const pendingCutTasks = useMemo(() => {
    return tasks.filter((t) => {
      const isAlreadyInAct = Boolean((t as any).isSubmittedToBas) || submittedTaskIds.has(t.id);
      return t.isCut && !isAlreadyInAct;
    });
  }, [tasks, submittedTaskIds]);

  const calculatedStripsGeometry = useMemo(() => {
    const edgeTrim = settings.edgeTrimMm ?? 10;
    const usableWidth = effectiveRollWidthMm - edgeTrim * 2;

    const strips: { heightMm: number; hasCutPieces: boolean; pieceIds: string[] }[] = [];
    let curStripWidth = 0;
    let curStripHeight = 0;
    let curStripHasCut = false;
    let curPieceIds: string[] = [];

    for (const t of tasks) {
      if (curStripWidth > 0 && curStripWidth + t.cutWidthMm > usableWidth) {
        strips.push({
          heightMm: curStripHeight,
          hasCutPieces: curStripHasCut,
          pieceIds: curPieceIds,
        });
        curStripWidth = 0;
        curStripHeight = 0;
        curStripHasCut = false;
        curPieceIds = [];
      }
      curStripWidth += t.cutWidthMm;
      curStripHeight = Math.max(curStripHeight, t.cutHeightMm);
      curPieceIds.push(t.id);
      if (pendingCutTasks.some((pt) => pt.id === t.id)) {
        curStripHasCut = true;
      }
    }
    if (curStripWidth > 0) {
      strips.push({
        heightMm: curStripHeight,
        hasCutPieces: curStripHasCut,
        pieceIds: curPieceIds,
      });
    }

    const totalUnrolledMm = strips
      .filter((s) => s.hasCutPieces)
      .reduce((sum, s) => sum + s.heightMm, 0);
    const fullPlanUnrolledMm = strips.reduce((sum, s) => sum + s.heightMm, 0);

    return {
      strips,
      totalUnrolledMeters: Number((totalUnrolledMm / 1000).toFixed(2)),
      fullPlanMeters: Number((fullPlanUnrolledMm / 1000).toFixed(2)),
    };
  }, [tasks, pendingCutTasks, effectiveRollWidthMm, settings.edgeTrimMm]);

  const actualCutMetersToSubmit = useMemo(() => {
    const rollCutTasks = pendingCutTasks.filter((pt) => !rackCutTaskIds.has(pt.id));
    const activeStripsList: any[] =
      savedLayout && Array.isArray(savedLayout) && savedLayout.length > 0
        ? savedLayout
        : canvasStrips;

    const hasCutTechnicalStrip = activeStripsList.some(
      (s: any) => (!s.pieces || s.pieces.length === 0) && Boolean(s.isFullyCut)
    );

    if (rollCutTasks.length === 0 && !hasCutTechnicalStrip) return 0;

    if (activeStripsList.length > 0) {
      const cutStripHeightsMm = activeStripsList.reduce((sum: number, strip: any) => {
        const stripH = Number(strip.heightMm || 0);
        if (!strip.pieces || strip.pieces.length === 0) {
          return strip.isFullyCut ? sum + stripH : sum;
        }
        const cutPiecesInThisStrip = strip.pieces.filter((p: any) =>
          rollCutTasks.some((pt) => pt.id === (p.taskId || p.task?.id))
        );
        if (cutPiecesInThisStrip.length === 0) return sum;

        if (cutPiecesInThisStrip.length === strip.pieces.length) {
          return sum + stripH;
        }
        const totalStripW = strip.pieces.reduce(
          (w: number, p: any) => w + Number(p.widthMm || 0),
          0
        );
        const cutStripW = cutPiecesInThisStrip.reduce(
          (w: number, p: any) => w + Number(p.widthMm || 0),
          0
        );
        const ratio =
          totalStripW > 0
            ? cutStripW / totalStripW
            : cutPiecesInThisStrip.length / strip.pieces.length;
        return sum + Math.round(stripH * ratio);
      }, 0);

      if (cutStripHeightsMm > 0) {
        return Number((cutStripHeightsMm / 1000).toFixed(2));
      }
    }

    return calculatedStripsGeometry.totalUnrolledMeters;
  }, [
    savedLayout,
    canvasStrips,
    pendingCutTasks,
    rackCutTaskIds,
    calculatedStripsGeometry.totalUnrolledMeters,
  ]);

  const allowedTableTolerance = tableAutoToleranceMeters ?? 1.0;
  const physicalRollLengthM =
    activePhysicalRoll && activePhysicalRoll.quantity > 0 ? activePhysicalRoll.quantity : 0;
  const isExceedingPhysicalRoll =
    physicalRollLengthM > 0 && canvasPlanMeters > physicalRollLengthM;

  const calculatedOverrun = useMemo(() => {
    if (savedBaseline <= 0 || canvasPlanMeters <= 0 || canvasStrips.length === 0) return 0;
    const diff = canvasPlanMeters - savedBaseline;
    return diff > 0.05 ? Number(diff.toFixed(2)) : 0;
  }, [savedBaseline, canvasPlanMeters, canvasStrips.length]);

  const rollOverflowAnalysis = useMemo(() => {
    if (!isExceedingPhysicalRoll || physicalRollLengthM <= 0) {
      return {
        fittingMeters: canvasPlanMeters,
        missingMeters: 0,
        overflowOrders: [] as Array<{
          orderId: string;
          orderNumber: string;
          customerName?: string;
          totalPiecesCount: number;
          fittingPiecesCount: number;
          overflowPiecesCount: number;
          overflowTaskIds: string[];
          missingMeters: number;
        }>,
      };
    }

    const maxRollMm = Math.round(physicalRollLengthM * 1000);
    const missingMeters = Number(Math.max(0.05, canvasPlanMeters - physicalRollLengthM).toFixed(2));
    const bufferedIds = new Set(bufferedPieces.map((b) => b.taskId));
    const activeTasksOnCanvas = tasks.filter(
      (t) => !rackCutTaskIds.has(t.id) && !bufferedIds.has(t.id)
    );

    const overflowingTaskIds = new Set<string>();
    let fittingMm = 0;

    if (canvasStrips && canvasStrips.length > 0) {
      for (const strip of canvasStrips) {
        const sTop = strip.yMm || 0;
        const sBot = sTop + (strip.heightMm || 0);
        if (sBot > maxRollMm) {
          (strip.pieces || []).forEach((p: any) => {
            const tid = p.task?.id || p.taskId;
            if (tid) overflowingTaskIds.add(tid);
          });
        } else {
          fittingMm = Math.max(fittingMm, sBot);
        }
      }
    } else {
      let runningY = 0;
      for (const strip of calculatedStripsGeometry.strips) {
        const sBot = runningY + strip.heightMm;
        runningY = sBot;
        if (sBot > maxRollMm) {
          strip.pieceIds.forEach((tid) => overflowingTaskIds.add(tid));
        } else {
          fittingMm = Math.max(fittingMm, sBot);
        }
      }
    }

    const byOrder = new Map<
      string,
      {
        orderId: string;
        orderNumber: string;
        customerName?: string;
        totalPiecesCount: number;
        fittingPiecesCount: number;
        overflowPiecesCount: number;
        overflowTaskIds: string[];
        missingMeters: number;
      }
    >();

    activeTasksOnCanvas.forEach((t) => {
      const existing = byOrder.get(t.orderId) || {
        orderId: t.orderId,
        orderNumber: t.customerOrderNumber || t.orderNumber,
        customerName: t.customerName,
        totalPiecesCount: 0,
        fittingPiecesCount: 0,
        overflowPiecesCount: 0,
        overflowTaskIds: [],
        missingMeters,
      };
      existing.totalPiecesCount += 1;
      if (overflowingTaskIds.has(t.id)) {
        existing.overflowPiecesCount += 1;
        existing.overflowTaskIds.push(t.id);
      } else {
        existing.fittingPiecesCount += 1;
      }
      byOrder.set(t.orderId, existing);
    });

    const overflowOrders = Array.from(byOrder.values()).filter((o) => o.overflowPiecesCount > 0);
    const fittingMeters =
      fittingMm > 0
        ? Math.min(physicalRollLengthM, Number((fittingMm / 1000).toFixed(2)))
        : physicalRollLengthM;

    return { fittingMeters, missingMeters, overflowOrders };
  }, [
    isExceedingPhysicalRoll,
    physicalRollLengthM,
    canvasPlanMeters,
    canvasStrips,
    tasks,
    rackCutTaskIds,
    bufferedPieces,
    calculatedStripsGeometry.strips,
  ]);

  const persistCanvasStripsIfNeeded = useCallback(() => {
    if (onSaveLayout && canvasStrips && canvasStrips.length > 0) {
      const serialized = canvasStrips.map((s, idx) => ({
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
      onSaveLayout(fabricName, serialized);
    }
  }, [onSaveLayout, canvasStrips, fabricName]);

  const handleAdjustStripHeight = useCallback(
    (stripIndex: number, deltaMm: number) => {
      const sourceStrips: any[] =
        savedLayout && Array.isArray(savedLayout) && savedLayout.length > 0
          ? savedLayout
          : canvasStrips.map((s, idx) => ({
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

      if (sourceStrips.length === 0) return;

      const oldTotalMm = sourceStrips.reduce((sum, s) => sum + Number(s.heightMm || 0), 0);
      let runningY = 0;

      const updatedLayout = sourceStrips.map((s) => {
        const isTarget = s.index === stripIndex;
        const prevAdjust = Number(s.zebraAdjustMm || 0);
        const baseH = Number(s.baseHeightMm || s.heightMm - prevAdjust || 150);
        const nextAdjust = isTarget ? deltaMm : prevAdjust;
        const nextStripH = Math.max(150, baseH + nextAdjust);

        const curY = runningY;
        runningY += nextStripH;

        const updatedPieces = (s.pieces || []).map((p: any) => {
          const origPieceH = Number(p.baseHeightMm || p.heightMm || nextStripH);
          const effectivePieceH = Math.min(origPieceH, nextStripH);
          const marginReducedMm = Math.max(0, origPieceH - effectivePieceH);
          return {
            ...p,
            heightMm: effectivePieceH,
            baseHeightMm: origPieceH,
            marginReducedMm,
          };
        });

        return {
          ...s,
          heightMm: nextStripH,
          baseHeightMm: baseH,
          zebraAdjustMm: nextAdjust,
          yMm: curY,
          pieces: updatedPieces,
        };
      });

      const newTotalMm = runningY;
      const diffMeters = Number(((newTotalMm - oldTotalMm) / 1000).toFixed(2));

      if (onSaveLayout) onSaveLayout(fabricName, updatedLayout);

      if (savedBaseline > 0 && diffMeters !== 0 && onSaveBaseline) {
        const nextBaseline = Math.max(0.1, Number((savedBaseline + diffMeters).toFixed(2)));
        setBaselineMeters(nextBaseline);
        onSaveBaseline(fabricName, nextBaseline);
      }

      setSelectedStrip((prev) => {
        if (!prev || prev.index !== stripIndex) return prev;
        const targetUpdated = updatedLayout.find((u) => u.index === stripIndex);
        if (!targetUpdated) return prev;
        return {
          ...prev,
          heightMm: targetUpdated.heightMm,
          baseHeightMm: targetUpdated.baseHeightMm,
          zebraAdjustMm: targetUpdated.zebraAdjustMm,
          yMm: targetUpdated.yMm,
          pieces: prev.pieces.map((p) => {
            const up = targetUpdated.pieces.find(
              (tp: any) => (tp.taskId || tp.task?.id) === p.task.id
            );
            return up
              ? {
                  ...p,
                  heightMm: up.heightMm,
                  baseHeightMm: up.baseHeightMm,
                  marginReducedMm: up.marginReducedMm,
                }
              : p;
          }),
        };
      });
    },
    [savedLayout, canvasStrips, onSaveLayout, fabricName, savedBaseline, onSaveBaseline]
  );

  const handleLockBaseline = useCallback(() => {
    const plan =
      canvasPlanMeters > 0 ? canvasPlanMeters : calculatedStripsGeometry.totalUnrolledMeters;
    if (plan <= 0) return;
    persistCanvasStripsIfNeeded();
    setBaselineMeters(plan);
    if (onSaveBaseline) onSaveBaseline(fabricName, plan);
  }, [
    canvasPlanMeters,
    calculatedStripsGeometry.totalUnrolledMeters,
    fabricName,
    onSaveBaseline,
    persistCanvasStripsIfNeeded,
  ]);

  const handleApplyNewPlan = () => {
    const targetMeters =
      canvasPlanMeters > 0 ? canvasPlanMeters : calculatedStripsGeometry.totalUnrolledMeters;
    if (targetMeters <= 0) return;

    if (physicalRollLengthM > 0 && targetMeters > physicalRollLengthM) {
      alert(
        `🛑 ПЛАН ЗАБЛОКОВАНО! Розрахований метраж (${targetMeters.toFixed(
          2
        )} м) перевищує фізичну довжину рулону #${
          activePhysicalRoll?.seriesName || '1'
        } (${physicalRollLengthM.toFixed(2)} м)!`
      );
      setIsPlanApprovalModalOpen(true);
      return;
    }

    if (savedBaseline <= 0) {
      handleLockBaseline();
      if (onClearRevision) onClearRevision(fabricName);
      return;
    }

    if (calculatedOverrun <= allowedTableTolerance) {
      persistCanvasStripsIfNeeded();
      setBaselineMeters(targetMeters);
      if (onSaveBaseline) onSaveBaseline(fabricName, targetMeters);
      if (onClearRevision) onClearRevision(fabricName);
      alert(`✅ План оновлено та зафіксовано на ${targetMeters.toFixed(2)} м!`);
      return;
    }

    setIsPlanApprovalModalOpen(true);
  };

  const handleConfirmSendPlanRequest = async () => {
    const finalReason = customReasonText.trim() || selectedReason;
    const targetMeters =
      canvasPlanMeters > 0 ? canvasPlanMeters : calculatedStripsGeometry.totalUnrolledMeters;

    if (saveToLibraryCheckbox && customReasonText.trim()) {
      const updatedLib = Array.from(new Set([...reasonsLibrary, customReasonText.trim()]));
      setReasonsLibrary(updatedLib);
      fetch(`${BAS_BASE_URL}/settings/routing?key=DEFECT_REASONS_LIBRARY`, {
        method: 'POST',
        headers: {
          Authorization: BAS_AUTH_HEADER,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(updatedLib),
      }).catch(() => {});
    }

    if (onRequestPlanChange) {
      onRequestPlanChange(
        targetMeters,
        calculatedOverrun,
        finalReason,
        customReasonText.trim(),
        rollOverflowAnalysis.overflowOrders,
        rollOverflowAnalysis.fittingMeters
      );
    }

    setIsPlanApprovalModalOpen(false);
  };

  const hasPendingDispatcherApproval = useMemo(
    () => appliedDeviations.some((d) => !d.isApproved && d.approvalType === 'requires_dispatcher'),
    [appliedDeviations]
  );

  const currentOverrunMeters = 0;

  const handleConfirmDeviation = (reason: CuttingDeviationReason, comment: string) => {
    const isAuto = reason.approvalType === 'auto';
    const targetMeters =
      canvasPlanMeters > 0 ? canvasPlanMeters : calculatedStripsGeometry.totalUnrolledMeters;
    if (onRequestPlanChange) {
      onRequestPlanChange(targetMeters, currentOverrunMeters, reason.name, comment);
    }
    setAppliedDeviations((prev) => [
      ...prev,
      {
        reasonId: reason.id,
        reasonName: reason.name,
        approvalType: reason.approvalType,
        meters: currentOverrunMeters,
        comment,
        isApproved: isAuto,
      },
    ]);
    setIsDeviationModalOpen(false);
  };

  const [activeRemnantForModal, setActiveRemnantForModal] = useState<{
    remnant: RemnantItem;
    initialTaskIds: string[];
  } | null>(null);

  const handleOpenRemnantModal = (remnant: RemnantItem, taskIds: string[]) => {
    if (isReadOnly) return;
    setActiveRemnantForModal({ remnant, initialTaskIds: taskIds });
  };

  const handleConfirmCutFromRemnant = async ({
    remnant,
    selectedTasks,
    remainingWidthMm,
    remainingHeightMm,
    disposeRemaining,
  }: {
    remnant: RemnantItem;
    selectedTasks: Array<{ task: FabricCutTaskItem; effectiveHeightMm: number }>;
    remainingWidthMm: number;
    remainingHeightMm: number;
    disposeRemaining: boolean;
  }) => {
    const session = getCurrentSession();
    const totalUsedWidthMm = selectedTasks.reduce((s, item) => s + item.task.cutWidthMm, 0);
    const cutIds = selectedTasks.map((s) => s.task.id);
    const cutSet = new Set(cutIds);

    await applyRemnantUsageInBas(remnant.id, totalUsedWidthMm, {
      newWidthMm: remainingWidthMm,
      newHeightMm: remainingHeightMm,
      disposeRemaining,
      tableId: tableId || session.employee.workstationId || 'table-1',
      operatorName: session.employee.name,
      fabricName,
      cutTasks: selectedTasks.map(({ task, effectiveHeightMm }) => ({
        taskId: task.id,
        orderId: task.orderId,
        orderNumber: task.orderNumber,
        customerOrderNumber: task.customerOrderNumber,
        productName: task.productName,
        cutWidthMm: task.cutWidthMm,
        cutHeightMm: effectiveHeightMm,
      })),
    });

    setRackCutTaskIds((prev) => {
      const next = new Set(prev);
      cutIds.forEach((id) => next.add(id));
      return next;
    });
    setSubmittedTaskIds((prev) => {
      const next = new Set(prev);
      cutIds.forEach((id) => next.add(id));
      return next;
    });

    for (const { task } of selectedTasks) {
      if (!task.isCut) onToggleCut(task.id);
    }

    const sourceStrips: any[] =
      savedLayout && Array.isArray(savedLayout) && savedLayout.length > 0
        ? savedLayout
        : canvasStrips;

    const frozenCutStrips = sourceStrips
      .map((strip: any) => ({
        ...strip,
        pieces: (strip.pieces || []).filter((p: any) => !cutSet.has(p.taskId || p.task?.id)),
      }))
      .filter(
        (strip: any) =>
          strip.pieces.length > 0 &&
          (strip.isFullyCut || strip.pieces.every((p: any) => Boolean(p.task?.isCut)))
      );

    if (onSaveLayout) {
      onSaveLayout(fabricName, frozenCutStrips.length > 0 ? frozenCutStrips : null);
    }

    await syncRemnantsFromBas();
    setRemnantRefreshKey((prev) => prev + 1);
    if (onActSubmitted) onActSubmitted();
  };

  const handleSaveRemnantToRack = async (widthMm: number, heightMm: number) => {
    try {
      const session = getCurrentSession();
      const sampleTask = tasks[0];
      const created = await saveRemnantToBas({
        materialName: fabricName,
        variantName: (sampleTask as any)?.variant || '',
        widthMm,
        heightMm,
        tableId: tableId || session.employee.workstationId || 'table-1',
        operatorName: session.employee.name,
        seriesId: activePhysicalRoll?.seriesId,
        seriesName: activePhysicalRoll?.seriesName,
      });

      const areaM2 = Number(((widthMm * heightMm) / 1_000_000).toFixed(3));
      setSessionSavedRemnants((prev) => [
        ...prev,
        { id: created.id, code: created.code, widthMm, heightMm, areaM2 },
      ]);
      setRemnantRefreshKey((prev) => prev + 1);
      return created;
    } catch (err: any) {
      alert(`Помилка реєстрації залишку в BAF: ${err.message || err}`);
    }
  };

  const handleReportRemnantScrap = (widthMm: number, heightMm: number, reason: string) => {
    const session = getCurrentSession();
    const areaM2 = Number(((widthMm * heightMm) / 1_000_000).toFixed(3));
    if (onSaveRemnantAudit) {
      onSaveRemnantAudit({
        id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        stripIndex: activeStrip?.index || 1,
        widthMm,
        heightMm,
        areaM2,
        fabricName,
        suggestedCode: `#З-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`,
        calculatedCategory: 'usable_remnant' as const,
        masterDecision: 'scrap' as const,
        masterReason: reason,
        operatorName: session.employee.name,
        createdAt: new Date().toISOString(),
      });
    }
  };

  const handleTriggerDefect = () => {
    if (!defectSelectTaskId) return;
    const task = tasks.find((t) => t.id === defectSelectTaskId);
    if (task) {
      onReportDefect(task);
      setDefectSelectTaskId('');
    }
  };

  const handleConfirmStripCutAndSyncBas = async () => {
    if (pendingCutTasks.length === 0 || hasPendingDispatcherApproval) return;
    if (currentOverrunMeters > 0) {
      setIsDeviationModalOpen(true);
      return;
    }

    setIsSubmittingAct(true);
    try {
      const session = getCurrentSession();
      const targetProdWarehouse =
        (settings.productionWarehouse || '').trim() || 'Виробництво';
      const targetFgWarehouse =
        (settings.finishedGoodsWarehouse || '').trim() || targetProdWarehouse;

      const actPayload: CuttingAct = {
        id: `ACT-${Date.now()}`,
        tableId: tableId || session.employee.workstationId || 'table-1',
        operatorId: session.employee.id,
        operatorName: session.employee.name,
        fabricName,
        rollWidthMm: effectiveRollWidthMm,
        seriesId: activePhysicalRoll?.seriesId,
        productionWarehouse: targetProdWarehouse,
        finishedGoodsWarehouse: targetFgWarehouse,
        seriesName: activePhysicalRoll?.seriesName,
        totalUnrolledMeters: actualCutMetersToSubmit,
        totalUnrolledAreaM2: Number(
          ((actualCutMetersToSubmit * 1000 * effectiveRollWidthMm) / 1_000_000).toFixed(3)
        ),
        productsAreaM2: Number(
          pendingCutTasks
            .reduce((acc, t) => acc + (t.cutWidthMm * t.cutHeightMm) / 1_000_000, 0)
            .toFixed(3)
        ),
        remnantsAreaM2: Number(
          sessionSavedRemnants.reduce((acc, r) => acc + r.areaM2, 0).toFixed(3)
        ),
        defectsAreaM2: Number(
          liveDefects.reduce((acc, d) => acc + (d.widthMm * d.heightMm) / 1_000_000, 0).toFixed(3)
        ),
        scrapAreaM2: 0,
        wastePercentage: 0,
        items: pendingCutTasks.map((t) => ({
          taskId: t.id,
          orderId: t.orderId,
          orderNumber: t.orderNumber,
          customerOrderNumber: t.customerOrderNumber,
          productName: t.productName,
          cutWidthMm: t.cutWidthMm,
          cutHeightMm: t.cutHeightMm,
          areaM2: Number(((t.cutWidthMm * t.cutHeightMm) / 1_000_000).toFixed(3)),
        })),
        remnants: sessionSavedRemnants,
        defects: liveDefects.map((d) => ({
          id: d.id,
          reason: d.reason,
          widthMm: d.widthMm,
          heightMm: d.heightMm,
          areaM2: Number(((d.widthMm * d.heightMm) / 1_000_000).toFixed(3)),
        })),
        status: 'pending_review',
        createdAt: new Date().toISOString(),
      };

      await api.submitCuttingAct(actPayload);

      const newlySubmittedIds = new Set(pendingCutTasks.map((t) => t.id));
      setSubmittedTaskIds((prev) => {
        const next = new Set(prev);
        newlySubmittedIds.forEach((id) => next.add(id));
        return next;
      });

      const baseLayoutToClean: any[] =
        savedLayout && Array.isArray(savedLayout) && savedLayout.length > 0
          ? savedLayout
          : canvasStrips.map((cs) => ({
              ...cs,
              pieces: cs.pieces.map((p) => ({
                taskId: p.task.id,
                xMm: p.xMm,
                widthMm: p.widthMm,
                heightMm: p.heightMm,
                pocket: p.pocket,
              })),
            }));

      const completedStripIndices = new Set<number>();
      baseLayoutToClean.forEach((s: any) => {
        const origPieces = s.pieces || [];
        if (origPieces.length === 0) {
          if (s.isFullyCut) completedStripIndices.add(s.index);
        } else if (origPieces.every((p: any) => newlySubmittedIds.has(p.taskId || p.task?.id))) {
          completedStripIndices.add(s.index);
        }
      });

      let nextY = 0;
      let nextSchematicY = 0;
      const remainingStrips = baseLayoutToClean
        .filter((s: any) => !completedStripIndices.has(s.index))
        .map((s: any) => ({
          ...s,
          pieces: (s.pieces || []).filter(
            (p: any) => !newlySubmittedIds.has(p.taskId || p.task?.id)
          ),
        }))
        .filter(
          (s: any) =>
            s.pieces.length > 0 ||
            ((s.isTechnical || s.isTechnicalDefectStrip) && !s.isFullyCut)
        )
        .map((s: any, idx: number) => {
          const schH = s.schematicHeight || 220;
          const updatedStrip = {
            ...s,
            id: `strip-${idx + 1}`,
            index: idx + 1,
            yMm: nextY,
            schematicY: nextSchematicY,
            isFullyCut: false,
          };
          nextY += s.heightMm || 0;
          nextSchematicY += schH + 30;
          return updatedStrip;
        });

      if (onSaveLayout) {
        onSaveLayout(fabricName, remainingStrips.length > 0 ? remainingStrips : null);
      }

      if (onSaveBaseline) {
        const remainingBaseline =
          remainingStrips.length > 0 ? Number((nextY / 1000).toFixed(2)) : 0;
        setBaselineMeters(remainingBaseline);
        onSaveBaseline(fabricName, remainingBaseline);
      }

      if (onActSubmitted) onActSubmitted();
      alert(`✅ Розкрій зафіксовано в BAS! Списано +${actPayload.totalUnrolledMeters} м.`);
      setSessionSavedRemnants([]);
    } catch (err: any) {
      alert(`Помилка оновлення в BAS: ${err.message || err}`);
    } finally {
      setIsSubmittingAct(false);
    }
  };

  return (
    <div
      ref={workspaceContainerRef}
      className={`space-y-2 ${
        isWorkspaceFullscreen
          ? 'bg-slate-950 p-3 w-screen h-screen overflow-y-auto flex flex-col'
          : ''
      }`}
    >
      {/* РЯД 1: ОДНОРЯДКОВИЙ КОМПАКТНИЙ ПУЛЬТ РУЛОНУ ТА ДІЙ */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 shadow-lg">
        {/* Ліва група: Тканини + Вибір фізичного рулону + План */}
        <div className="flex flex-wrap items-center gap-2">
          {leftTopSlot}

          <span className="px-2 py-1 rounded-xl bg-slate-950 border border-sky-800 text-[11px] font-mono font-bold text-sky-400">
             Порізано: {cutCount}/{tasks.length}
          </span>

          {availableRolls.length > 0 ? (
            <div className="flex items-center gap-1.5 bg-slate-950 border border-emerald-600/70 px-2.5 py-1 rounded-xl">
              <span className="text-[11px] text-emerald-400 font-bold">🟢 Рулон:</span>
              <select
                value={selectedRollIndex}
                onChange={(e) => {
                  const newIdx = Number(e.target.value);
                  setSelectedRollIndex(newIdx);
                  const chosenRoll = availableRolls[newIdx];
                  if (chosenRoll && onSelectRoll) {
                    onSelectRoll(getCardRollId(chosenRoll, newIdx));
                  }
                  if (pendingCutTasks.length === 0 && onSaveLayout) {
                    onSaveLayout(fabricName, null);
                  }
                }}
                className="bg-slate-950 text-white font-mono font-bold text-xs focus:outline-none cursor-pointer"
              >
                {availableRolls.map((roll, idx) => (
                  <option key={roll.seriesId || idx} value={idx}>
                    #{roll.seriesName} ({roll.quantity} {roll.unit} | {roll.widthMm} мм)
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <span className="px-2.5 py-1 bg-slate-950 border border-slate-800 rounded-xl text-xs text-sky-400 font-mono font-bold">
              Ширина: {effectiveRollWidthMm} мм
            </span>
          )}

          {/* Статус або кнопка фіксації плану */}
          {hasPendingPlanRequest ? (
            <button
              type="button"
              onClick={() => setIsPlanApprovalModalOpen(true)}
              className="px-2.5 py-1 bg-amber-950 border border-amber-500 text-amber-300 rounded-xl font-bold text-xs cursor-pointer"
            >
              ⏳ Очікує диспетчера
            </button>
          ) : isExceedingPhysicalRoll ? (
            <button
              type="button"
              onClick={() => setIsPlanApprovalModalOpen(true)}
              className="px-2.5 py-1 bg-rose-700 hover:bg-rose-600 text-white font-black text-xs rounded-xl border border-rose-400 animate-pulse cursor-pointer"
            >
              🚨 Не влазить ({canvasPlanMeters.toFixed(2)} &gt; {physicalRollLengthM.toFixed(1)} м)
            </button>
          ) : savedBaseline > 0 && !isRevisionUnlocked ? (
            <div className="flex items-center gap-1.5 bg-slate-950 px-2.5 py-1 rounded-xl border border-emerald-600/60 text-xs font-mono">
              <span className="text-slate-300">🔒 План:</span>
              <b className="text-amber-300">{savedBaseline.toFixed(2)} м</b>
              {calculatedOverrun > 0 && (
                <button
                  type="button"
                  onClick={handleApplyNewPlan}
                  className="px-1.5 py-0.5 rounded bg-amber-500 text-slate-950 font-black text-[10px] cursor-pointer"
                >
                  +{calculatedOverrun}м
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={handleApplyNewPlan}
              className="px-3 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-xl shadow cursor-pointer"
            >
              🔒 Зафіксувати план (
              {(canvasPlanMeters > 0
                ? canvasPlanMeters
                : calculatedStripsGeometry.fullPlanMeters
              ).toFixed(2)}{' '}
              м)
            </button>
          )}
        </div>

        {/* Права група: Стелаж + Брак полотна + Списання в BAS + Пачка під столом */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsRackModalOpen(true)}
            className={`px-2.5 py-1 rounded-xl border text-xs font-bold cursor-pointer flex items-center gap-1 ${
              remnantMatches.length > 0
                ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            <span>♻️</span>
            <span>Стелаж ({remnantMatches.length})</span>
          </button>

          <div className="flex items-center gap-1 bg-slate-950 p-0.5 rounded-xl border border-slate-800">
            <select
              value={defectSelectTaskId}
              onChange={(e) => setDefectSelectTaskId(e.target.value)}
              className="bg-slate-900 text-slate-200 text-[11px] rounded-lg px-2 py-1 border border-slate-700 focus:outline-none max-w-[150px]"
            >
              <option value="">-- Полотно на брак --</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  #{t.customerOrderNumber || t.orderNumber} ({t.cutWidthMm}×{t.cutHeightMm})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleTriggerDefect}
              disabled={!defectSelectTaskId}
              className="px-2 py-1 bg-rose-950 hover:bg-rose-800 disabled:opacity-40 border border-rose-700 text-rose-200 rounded-lg text-[11px] font-bold cursor-pointer"
            >
              ⚠️ Брак
            </button>
          </div>

          <button
            type="button"
            disabled={
              pendingCutTasks.length === 0 ||
              isReadOnly ||
              hasPendingDispatcherApproval ||
              isSubmittingAct
            }
            onClick={handleConfirmStripCutAndSyncBas}
            className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shadow cursor-pointer ${
              pendingCutTasks.length > 0 && !isReadOnly
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed'
            }`}
          >
            <span>{isSubmittingAct ? '⏳' : pendingCutTasks.length > 0 ? '✂️' : '✓'}</span>
            <span>
              {isSubmittingAct
                ? 'Запис...'
                : pendingCutTasks.length > 0
                ? `Зафіксувати відріз (+${actualCutMetersToSubmit} м) ➔ BAS`
                : 'Усе в BAS'}
            </span>
          </button>

          {rightTopSlot}
        </div>
      </div>

      {/* РЯД 2: КОМПАКТНА СМУЖКА БАЛАНСУ ЗАМОВЛЕНЬ НА РУЛОНІ ТА ЗБІГІВ СТЕЛАЖА */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/90 border border-slate-800 rounded-xl px-3 py-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
          {leftBottomSlot}
        </div>

        {remnantMatches.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 bg-amber-950/40 border border-amber-500/60 px-2.5 py-1 rounded-xl">
            <span className="font-black text-amber-300 text-[11px]">
              ♻️ Обрізки на стелажі ({remnantMatches.length}):
            </span>
            {remnantMatches.map((m) => (
              <button
                key={m.taskId}
                type="button"
                disabled={isReadOnly}
                onClick={() =>
                  handleOpenRemnantModal(
                    m.remnant,
                    remnantMatches
                      .filter((rm) => rm.remnant.id === m.remnant.id)
                      .map((rm) => rm.taskId)
                  )
                }
                className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-lg text-[10px] cursor-pointer"
              >
                📐 #{m.orderNumber} ({m.cutWidthMm}×{m.cutHeightMm}) із {m.remnant.code} — Взяти
              </button>
            ))}
          </div>
        )}
      </div>

      {/* РЯД 3: СХЕМА РОЗКРОЮ СМУГ (ОДРАЗУ НА ПЕРШОМУ ЕКРАНІ НА 100% ШИРИНИ) */}
      <div className="w-full flex-1 min-h-0">
        <InteractiveCuttingCanvas
          key={`${fabricName}_${getCardRollId(activePhysicalRoll)}_${effectiveRollWidthMm}`}
          tasks={tasks.filter(
            (t) =>
              !rackCutTaskIds.has(t.id) &&
              !submittedTaskIds.has(t.id) &&
              !Boolean((t as any).isSubmittedToBas)
          )}
          rollWidthMm={effectiveRollWidthMm}
          fabricName={fabricName}
          availableRolls={availableRolls}
          activeRollId={getCardRollId(activePhysicalRoll)}
          isFullWorkspace={isWorkspaceFullscreen}
          onToggleFullWorkspace={toggleWorkspaceFullscreen}
          onTransferBufferedToRoll={(taskIds, targetRollId, switchToRoll) => {
            if (onMoveTasksToNextRoll) {
              onMoveTasksToNextRoll(taskIds, targetRollId, switchToRoll);
            }
          }}
          savedDefects={savedDefects}
          edgeTrimMm={settings.edgeTrimMm ?? 10}
          edgeTrimLeftMm={settings.edgeTrimMm ?? 10}
          edgeTrimRightMm={settings.edgeTrimMm ?? 10}
          minRemnantWidthMm={settings.minRemnantWidthMm ?? 100}
          maxHeightDifferenceMm={settings.maxHeightDifferenceMm ?? 300}
          maxRollLengthMm={
            activePhysicalRoll && activePhysicalRoll.quantity > 0
              ? activePhysicalRoll.quantity * 1000
              : undefined
          }
          isBaselineLocked={
            savedBaseline > 0 && !isRevisionUnlocked && !hasPendingPlanRequest
          }
          hasPendingPlanRequest={hasPendingPlanRequest}
          isRevisionUnlocked={isRevisionUnlocked}
          deviationReasons={settings.deviationReasons || []}
          savedLayout={savedLayout}
          bufferedPieces={bufferedPieces}
          onBufferedPiecesChange={onSaveBufferedPieces}
          onLayoutChange={(layout) => onSaveLayout && onSaveLayout(fabricName, layout)}
          onSelectStrip={(strip) => setSelectedStrip(strip)}
          onTasksReordered={onTasksReordered}
          onResetTaskOrder={onResetTaskOrder}
          onToggleRotate={onToggleRotate}
          onApplyRotations={onApplyRotations}
          onRequestDefectUnlock={onRequestDefectUnlock}
          strictQueueOrder={strictQueueOrder}
          onPlanLengthCalculated={(m, liveStrips) => {
            setCanvasPlanMeters(m);
            if (liveStrips) setCanvasStrips(liveStrips);
          }}
          onDefectsUpdated={(updatedDefects) => {
            setLiveDefects(updatedDefects);
            if (onSaveDefects) onSaveDefects(fabricName, updatedDefects);
          }}
          onActionWithReason={async (
            action: string,
            reason: CuttingDeviationReason,
            meta?: any
          ) => {
            if (reason.approvalType === 'requires_dispatcher') {
              const task = meta?.task;
              const session = getCurrentSession();
              try {
                if (task) {
                  await api.sendStageEvent({
                    orderId: task.orderId,
                    orderNumber: task.orderNumber,
                    itemId: task.id,
                    stage: 'cutting_fabric',
                    status: 'paused',
                    statusName: 'На паузі',
                    operator: session.employee.name,
                    workplace:
                      settings.cuttingTables.find(
                        (t) => t.id === session.employee.workstationId
                      )?.name || 'Стіл розкрою',
                    reason: `Запит зміни розкладки [${action}]: ${reason.name}`,
                  });
                  if (onStatusChange) onStatusChange(task.orderId, 'На паузі');
                }
              } catch {}
            }
          }}
        />
      </div>

      {allCompleted && (
        <div className="p-2.5 bg-emerald-950/60 border border-emerald-600/80 rounded-2xl text-center text-xs font-black text-emerald-300">
          ✅ Усі полотна з рулону &quot;{fabricName}&quot; порізано та підготовлено до збірки!
        </div>
      )}

      {/* Модальне вікно погодження плану / перевищення рулону */}
      {isPlanApprovalModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4 select-none">
          <div className="bg-slate-900 border-2 border-rose-500/90 rounded-3xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-black text-white">
                {isExceedingPhysicalRoll
                  ? '🚨 Перевищення довжини рулону'
                  : '⚖️ Погодження зміни плану розкрою'}
              </h3>
              <button
                type="button"
                onClick={() => setIsPlanApprovalModalOpen(false)}
                className="text-slate-400 hover:text-white p-1"
              >
                ✕
              </button>
            </div>

            <div className="p-3 bg-slate-950 rounded-2xl border border-slate-800 text-xs font-mono space-y-1">
              <div className="flex justify-between text-slate-400">
                <span>Базовий план:</span>
                <b className="text-white">
                  {savedBaseline > 0 ? `${savedBaseline.toFixed(2)} м` : 'Ще не фіксувався'}
                </b>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Поточна довжина смуг:</span>
                <b className="text-amber-300">{canvasPlanMeters.toFixed(2)} м</b>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">Причина:</label>
              <select
                value={selectedReason}
                onChange={(e) => setSelectedReason(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white"
              >
                {reasonsLibrary.map((r, idx) => (
                  <option key={idx} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <input
              type="text"
              placeholder="Коментар для диспетчера..."
              value={customReasonText}
              onChange={(e) => setCustomReasonText(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
            />

            {customReasonText.trim().length > 0 && (
              <label className="flex items-center gap-2 cursor-pointer text-xs text-sky-300">
                <input
                  type="checkbox"
                  checked={saveToLibraryCheckbox}
                  onChange={(e) => setSaveToLibraryCheckbox(e.target.checked)}
                  className="w-3.5 h-3.5 rounded bg-slate-950 border-slate-700 text-sky-600 focus:ring-0 cursor-pointer"
                />
                <span>💾 Зберегти цю причину в мої шаблони (в базу 1С)</span>
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsPlanApprovalModalOpen(false)}
                className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
              >
                Скасувати
              </button>
              <button
                type="button"
                onClick={handleConfirmSendPlanRequest}
                className="px-5 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-black cursor-pointer"
              >
                Надіслати запит диспетчеру
              </button>
            </div>
          </div>
        </div>
      )}

      <StripFocusModal
        isOpen={Boolean(activeStrip)}
        strip={activeStrip}
        rollWidthMm={effectiveRollWidthMm}
        fabricName={fabricName}
        isReadOnly={isReadOnly}
        minRemnantWidthMm={settings.minRemnantWidthMm ?? 100}
        allowStripHeightAdjust={allowStripHeightAdjust}
        maxStripIncreaseMm={maxStripIncreaseMm}
        maxStripDecreaseMm={maxStripDecreaseMm}
        maxRollLengthMm={
          activePhysicalRoll && activePhysicalRoll.quantity > 0
            ? Math.round(activePhysicalRoll.quantity * 1000)
            : undefined
        }
        onAdjustStripHeight={handleAdjustStripHeight}
        onClose={() => setSelectedStrip(null)}
        onTogglePieceCut={onToggleCut}
        onToggleRotate={onToggleRotate}
        onSaveRemnantToRack={handleSaveRemnantToRack}
        onReportRemnantScrap={handleReportRemnantScrap}
        onCompleteTechnicalStrip={(stripIndex) => {
          if (!onSaveLayout) return;
          const baseList =
            savedLayout && savedLayout.length > 0 ? savedLayout : canvasStrips;
          const updated = baseList.map((s: any) =>
            s.index === stripIndex ? { ...s, isFullyCut: true } : s
          );
          onSaveLayout(fabricName, updated);
          setSelectedStrip((prev) =>
            prev && prev.index === stripIndex ? { ...prev, isFullyCut: true } : prev
          );
        }}
      />

      <RemnantCuttingModal
        isOpen={Boolean(activeRemnantForModal)}
        remnant={activeRemnantForModal?.remnant || null}
        availableTasks={tasks}
        initialSelectedTaskIds={activeRemnantForModal?.initialTaskIds || []}
        minRemnantWidthMm={settings.minRemnantWidthMm ?? 100}
        allowZebraAdjust={allowStripHeightAdjust}
        maxStripIncreaseMm={maxStripIncreaseMm}
        maxStripDecreaseMm={maxStripDecreaseMm}
        onClose={() => setActiveRemnantForModal(null)}
        onConfirmCutFromRemnant={handleConfirmCutFromRemnant}
      />

      <RemnantsRackModal
        isOpen={isRackModalOpen}
        onClose={() => setIsRackModalOpen(false)}
        currentMaterialFilter={fabricName}
      />

      <CuttingDeviationModal
        isOpen={isDeviationModalOpen}
        onClose={() => setIsDeviationModalOpen(false)}
        deviationMeters={currentOverrunMeters}
        reasons={settings.deviationReasons || []}
        onConfirm={handleConfirmDeviation}
      />
    </div>
  );
};