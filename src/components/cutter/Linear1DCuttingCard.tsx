import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { getPrimaryOrderNumber } from '../../utils/orderNumberHelper';
import type {
  TechnologySettings,
  CatalogItem,
  GroupedMaterialStock,
  Cutting1DAlgorithm,
  CuttingAct,
  CuttingDeviationReason,
} from '../../types/domain';
import {
  resolve1DMaterialPassport,
  find1DRemnantMatches,
  find1DStockGroup,
  type Linear1DCutTask,
  type Linear1DRemnantMatch,
} from '../../utils/materialDimensionsResolver';
import {
  saveRemnantToBas,
  applyRemnantUsageInBas,
  syncRemnantsFromBas,
  getAvailableRemnants,
} from '../../utils/remnantsManager';
import { RemnantsRackModal } from './RemnantsRackModal';
import { CuttingDeviationModal } from './CuttingDeviationModal';
import { Roll1DCuttingView } from './Roll1DCuttingView';
import { getCurrentSession } from '../../utils/authManager';
import { getProductionWarehouseName } from '../../utils/fabricParser';
import { api } from '../../api/client';

export type RankedLinear1DCutTask = Linear1DCutTask & {
  queueRank?: number;
  curtainNumber?: number;
  productVariant?: string;
};

export interface BarDefectEntry {
  id: string;
  barIndex: number;
  edge: 'left' | 'right';
  offsetMm: number;
  lengthMm: number;
  preDefectScrapMm: number;
  savedRemnantMm?: number;
  savedRemnantCode?: string;
  isSpoiledPiece?: boolean;
  reasonName: string;
  requiresDispatcher: boolean;
  approved: boolean;
}

interface BarRenderSegment {
  type: 'piece' | 'defect';
  startMm: number;
  lengthMm: number;
  piece?: {
    id: string;
    orderId: string;
    orderNumber: string;
    materialName: string;
    lengthMm: number;
  };
  defect?: BarDefectEntry;
}

interface Computed1DBar {
  barIndex: number;
  segments: BarRenderSegment[];
  pieces: Array<{
    id: string;
    orderId: string;
    orderNumber: string;
    materialName: string;
    lengthMm: number;
  }>;
  usedLengthMm: number;
  defectLengthMm: number;
  remainingLengthMm: number;
}

interface Linear1DCuttingCardProps {
  tableId: string;
  tableName?: string;
  moduleType: 'profile_1d' | 'roll_1d';
  materialName: string;
  variantName: string;
  tasks: RankedLinear1DCutTask[];
  confirmedPackKeys?: string[];
  savedDefects?: BarDefectEntry[];
  onSaveDefects?: (defects: BarDefectEntry[]) => void;
  catalogItems: CatalogItem[];
  warehouseStock: GroupedMaterialStock[];
  settings: TechnologySettings;
  defaultAlgorithm?: Cutting1DAlgorithm;
  defaultBarLengthMm?: number;
  sawBladeThicknessMm?: number;
  minRemnantLengthMm?: number;
  tableAutoToleranceMeters?: number;
  savedBaselineMeters?: number;
  onSaveBaseline?: (key: string, meters: number) => void;
  onToggleCut: (
    taskId: string | string[],
    options?: {
      confirmPack?: boolean;
      unconfirmPack?: boolean;
      forceCutValue?: boolean;
    }
  ) => void;
  onActSubmitted: () => void;
  leftTopSlot?: React.ReactNode;
  rightTopSlot?: React.ReactNode;
  orderStatusById?: Record<string, string>;
}

export const Linear1DCuttingCard: React.FC<Linear1DCuttingCardProps> = ({
  tableId,
  tableName = 'Стіл 1D-порізки',
  moduleType,
  materialName,
  variantName,
  tasks,
  confirmedPackKeys = [],
  savedDefects = [],
  onSaveDefects,
  catalogItems,
  warehouseStock,
  settings,
  defaultAlgorithm = 'optimal',
  defaultBarLengthMm = 6000,
  sawBladeThicknessMm = 3,
  minRemnantLengthMm = 1000,
  tableAutoToleranceMeters = 1.0,
  savedBaselineMeters = 0,
  onSaveBaseline,
  onToggleCut,
  onActSubmitted,
  leftTopSlot,
  rightTopSlot,
  orderStatusById,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }, []);

  const algorithm: Cutting1DAlgorithm = defaultAlgorithm;

  const [selectedRollIndex, setSelectedRollIndex] = useState<number>(0);
  const [rackCutTaskIds, setRackCutTaskIds] = useState<Set<string>>(new Set());
  const [submittedTaskIds, setSubmittedTaskIds] = useState<Set<string>>(new Set());
  const [savedBarRemnants, setSavedBarRemnants] = useState<Record<number, string>>({});
  const [remnantRefreshKey, setRemnantRefreshKey] = useState<number>(0);

  const [barDefects, setBarDefects] = useState<BarDefectEntry[]>(() => savedDefects || []);

  useEffect(() => {
    setBarDefects(savedDefects || []);
  }, [savedDefects, materialName, variantName]);

  const updateBarDefects = (next: BarDefectEntry[]) => {
    setBarDefects(next);
    if (onSaveDefects) onSaveDefects(next);
  };

  // Пряме виділення зони браку мишкою/пальцем на хлисті профілю (без модальних вікон)
  const [barDragDefect, setBarDragDefect] = useState<{
    barIndex: number;
    startMm: number;
    endMm: number;
    isDragging: boolean;
  } | null>(null);
  const [barDefectReasonId, setBarDefectReasonId] = useState<string>('');

  const [isRackModalOpen, setIsRackModalOpen] = useState<boolean>(false);
  const [isDeviationModalOpen, setIsDeviationModalOpen] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const activeReasons = useMemo(() => {
    const list = (settings.deviationReasons || []).filter((r) => r.isActive !== false);
    if (list.length > 0) return list;
    return [
      {
        id: 'default-1d-defect',
        name: 'Механічне пошкодження / гнутий профіль / фабричний брак',
        approvalType: 'auto' as const,
        isActive: true,
      },
      {
        id: 'default-1d-human',
        name: 'Помилка чистового різу (людський фактор)',
        approvalType: 'auto' as const,
        isActive: true,
      },
      {
        id: 'default-1d-shortage',
        name: 'Хлист/рулон коротший за обліковий розмір',
        approvalType: 'requires_dispatcher' as const,
        isActive: true,
      },
    ];
  }, [settings.deviationReasons]);

  useEffect(() => {
    if (!barDefectReasonId && activeReasons.length > 0) {
      setBarDefectReasonId(activeReasons[0].id);
    }
  }, [activeReasons, barDefectReasonId]);

  useEffect(() => {
    syncRemnantsFromBas().then(() => setRemnantRefreshKey((k) => k + 1));
  }, [materialName, variantName]);

  const passport = useMemo(
    () => resolve1DMaterialPassport(materialName, variantName, catalogItems, defaultBarLengthMm),
    [materialName, variantName, catalogItems, defaultBarLengthMm]
  );

  const stockGroup = useMemo(
    () => find1DStockGroup(materialName, variantName, warehouseStock),
    [materialName, variantName, warehouseStock]
  );

  const workshopRolls = useMemo(() => {
    if (!stockGroup?.rolls) return [];
    return stockGroup.rolls.filter((r) => {
      const w = (r.warehouse || '').toLowerCase();
      return r.quantity > 0 && (w.includes('виробництв') || w.includes('цех'));
    });
  }, [stockGroup]);

  const activeRollBatch = workshopRolls[selectedRollIndex] || workshopRolls[0] || null;

  const effectiveStockLengthMm = useMemo(() => {
    if (moduleType === 'roll_1d') {
      if (activeRollBatch && activeRollBatch.quantity > 0) {
        return Math.round(activeRollBatch.quantity * 1000);
      }
      if (stockGroup && stockGroup.totalProductionStock > 0) {
        return Math.round(stockGroup.totalProductionStock * 1000);
      }
      return 0;
    }
    return passport.standardLengthMm > 0 ? passport.standardLengthMm : defaultBarLengthMm;
  }, [moduleType, activeRollBatch, stockGroup, passport.standardLengthMm, defaultBarLengthMm]);

  const effectiveKerfMm = moduleType === 'roll_1d' ? 0 : sawBladeThicknessMm;

  const remnantMatches = useMemo(
    () => find1DRemnantMatches(tasks, materialName, variantName, effectiveKerfMm),
    [tasks, materialName, variantName, effectiveKerfMm, remnantRefreshKey]
  );

  const rackRemnantsForMaterialCount = useMemo(() => {
    const all = getAvailableRemnants();
    const normMat = materialName.toLowerCase().trim();
    const normVar = (variantName || '').toLowerCase().trim();
    return all.filter((r) => {
      const rMat = (r.materialName || '').toLowerCase();
      return (
        (rMat.includes(normMat) || normMat.includes(rMat)) &&
        (!normVar || rMat.includes(normVar))
      );
    }).length;
  }, [materialName, variantName, remnantRefreshKey]);

  const activeTasksForLayout = useMemo(
    () =>
      tasks.filter(
        (t) =>
          !rackCutTaskIds.has(t.id) &&
          !submittedTaskIds.has(t.id) &&
          !Boolean(t.isSubmittedToBas)
      ),
    [tasks, rackCutTaskIds, submittedTaskIds]
  );

  const cutRollTasks = useMemo(
    () => (moduleType === 'roll_1d' ? activeTasksForLayout.filter((t) => t.isCut) : []),
    [moduleType, activeTasksForLayout]
  );

  const uncutRollTasks = useMemo(() => {
    if (moduleType !== 'roll_1d') return [];
    const list = activeTasksForLayout.filter((t) => !t.isCut);
    if (algorithm === 'optimal') {
      return [...list].sort((a, b) => {
        if (a.isUrgent !== b.isUrgent) return a.isUrgent ? -1 : 1;
        return b.lengthMm - a.lengthMm;
      });
    }
    return list;
  }, [moduleType, activeTasksForLayout, algorithm]);

  // Розрахунок розкладки 1D-Профілю з кишенями до та після браку
  const profileBarsResult = useMemo<Computed1DBar[]>(() => {
    if (moduleType !== 'profile_1d') return [];
    const stockLen = Math.max(effectiveStockLengthMm, 1000);

    const orderedInput =
      algorithm === 'optimal'
        ? [...activeTasksForLayout].sort((a, b) => {
            if (a.isUrgent !== b.isUrgent) return a.isUrgent ? -1 : 1;
            return b.lengthMm - a.lengthMm;
          })
        : [...activeTasksForLayout];

    const buildBarPockets = (barIdx: number) => {
      const defs = barDefects.filter((d) => d.barIndex === barIdx);
      const intervals = defs
        .map((d) => {
          const start =
            d.edge === 'left'
              ? Math.max(0, Math.min(stockLen, d.offsetMm))
              : Math.max(0, stockLen - d.offsetMm - d.lengthMm);
          const end = Math.min(stockLen, start + d.lengthMm);
          return { start, end, defect: d };
        })
        .sort((a, b) => a.start - b.start);

      const pockets: Array<{
        startMm: number;
        capacityMm: number;
        usedMm: number;
        pieces: BarRenderSegment[];
      }> = [];
      let cursor = 0;

      for (const iv of intervals) {
        if (iv.start > cursor) {
          pockets.push({
            startMm: cursor,
            capacityMm: iv.start - cursor,
            usedMm: 0,
            pieces: [],
          });
        }
        cursor = Math.max(cursor, iv.end);
      }

      if (cursor < stockLen) {
        pockets.push({
          startMm: cursor,
          capacityMm: stockLen - cursor,
          usedMm: 0,
          pieces: [],
        });
      }

      return { pockets, intervals };
    };

    const rawBars: Array<{
      barIndex: number;
      pockets: ReturnType<typeof buildBarPockets>['pockets'];
      intervals: ReturnType<typeof buildBarPockets>['intervals'];
    }> = [];

    for (const t of orderedInput) {
      const pieceObj = {
        id: t.id,
        orderId: t.orderId,
        orderNumber: getPrimaryOrderNumber(t),
        materialName: passport.fullTitle,
        lengthMm: t.lengthMm,
      };
      const reqMm = t.lengthMm + effectiveKerfMm;
      let placed = false;

      const candidateBars =
        algorithm === 'optimal'
          ? rawBars
          : rawBars.length > 0
          ? [rawBars[rawBars.length - 1]]
          : [];

      for (const bar of candidateBars) {
        const fittingPocket = bar.pockets.find(
          (p) => p.capacityMm - p.usedMm >= reqMm || p.capacityMm - p.usedMm >= t.lengthMm
        );
        if (fittingPocket) {
          const takeMm = Math.min(fittingPocket.capacityMm - fittingPocket.usedMm, reqMm);
          fittingPocket.pieces.push({
            type: 'piece',
            startMm: fittingPocket.startMm + fittingPocket.usedMm,
            lengthMm: t.lengthMm,
            piece: pieceObj,
          });
          fittingPocket.usedMm += takeMm;
          placed = true;
          break;
        }
      }

      if (!placed) {
        let newBarIdx = rawBars.length + 1;
        let built = buildBarPockets(newBarIdx);
        let pocket = built.pockets.find((p) => p.capacityMm >= t.lengthMm);

        if (!pocket) {
          rawBars.push({ barIndex: newBarIdx, ...built });
          newBarIdx = rawBars.length + 1;
          built = buildBarPockets(newBarIdx);
          pocket = built.pockets[0];
        }

        if (pocket) {
          const takeMm = Math.min(pocket.capacityMm, reqMm);
          pocket.pieces.push({
            type: 'piece',
            startMm: pocket.startMm,
            lengthMm: t.lengthMm,
            piece: pieceObj,
          });
          pocket.usedMm += takeMm;
        }
        rawBars.push({ barIndex: newBarIdx, ...built });
      }
    }

    return rawBars.map((rb) => {
      const segments: BarRenderSegment[] = [];
      const allPieces: Computed1DBar['pieces'] = [];
      let usedLengthMm = 0;

      rb.pockets.forEach((p) => {
        p.pieces.forEach((seg) => {
          segments.push(seg);
          if (seg.piece) allPieces.push(seg.piece);
        });
        usedLengthMm += p.usedMm;
      });

      rb.intervals.forEach((iv) => {
        segments.push({
          type: 'defect',
          startMm: iv.start,
          lengthMm: iv.end - iv.start,
          defect: iv.defect,
        });
      });

      segments.sort((a, b) => a.startMm - b.startMm);

      const defectLengthMm = rb.intervals.reduce((s, iv) => s + (iv.end - iv.start), 0);
      const remainingLengthMm = Math.max(0, stockLen - usedLengthMm - defectLengthMm);

      return {
        barIndex: rb.barIndex,
        segments,
        pieces: allPieces,
        usedLengthMm,
        defectLengthMm,
        remainingLengthMm,
      };
    });
  }, [
    moduleType,
    effectiveStockLengthMm,
    algorithm,
    activeTasksForLayout,
    barDefects,
    passport.fullTitle,
    effectiveKerfMm,
  ]);

  const totalDefectMm = useMemo(
    () => barDefects.reduce((acc, d) => acc + d.lengthMm + (d.preDefectScrapMm || 0), 0),
    [barDefects]
  );
  const totalDefectMeters = useMemo(
    () => Number((totalDefectMm / 1000).toFixed(3)),
    [totalDefectMm]
  );

  const calculatedPlanMeters = useMemo(() => {
    const pureTasksMm = activeTasksForLayout.reduce(
      (acc, t) => acc + t.lengthMm + effectiveKerfMm,
      0
    );
    return Number(((pureTasksMm + totalDefectMm) / 1000).toFixed(3));
  }, [activeTasksForLayout, effectiveKerfMm, totalDefectMm]);

  const isBaselineLocked = savedBaselineMeters > 0;
  const planOverrunMeters = useMemo(() => {
    if (!isBaselineLocked) return 0;
    const diff = calculatedPlanMeters - savedBaselineMeters;
    return diff > 0.01 ? Number(diff.toFixed(3)) : 0;
  }, [isBaselineLocked, calculatedPlanMeters, savedBaselineMeters]);

  const handleLockInitialPlan = () => {
    if (calculatedPlanMeters <= 0) return;
    if (onSaveBaseline) {
      onSaveBaseline(passport.fullTitle, calculatedPlanMeters);
    }
  };

  const isBlockedByDefect = useMemo(() => {
    const hasUnapprovedDispatcherDefect = barDefects.some(
      (d) => d.requiresDispatcher && !d.approved
    );
    const exceedsAutoLimit =
      totalDefectMeters > tableAutoToleranceMeters &&
      barDefects.some((d) => !d.approved);
    return hasUnapprovedDispatcherDefect || exceedsAutoLimit;
  }, [barDefects, totalDefectMeters, tableAutoToleranceMeters]);

  const pendingCutTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          t.isCut &&
          !rackCutTaskIds.has(t.id) &&
          !submittedTaskIds.has(t.id) &&
          !Boolean(t.isSubmittedToBas)
      ),
    [tasks, rackCutTaskIds, submittedTaskIds]
  );

  const rollRemainingMeters = useMemo(() => {
    const cutMm = cutRollTasks.reduce((s, t) => s + t.lengthMm, 0);
    const remMm = Math.max(0, effectiveStockLengthMm - cutMm - totalDefectMm);
    return Number((remMm / 1000).toFixed(2));
  }, [effectiveStockLengthMm, cutRollTasks, totalDefectMm]);

  const {
    pureCutProductsMeters,
    activeBarsScrapMeters,
    activeBarsUsableRemnantMeters,
    totalWriteOffMeters,
  } = useMemo(() => {
    const pureMm = pendingCutTasks.reduce((acc, t) => acc + t.lengthMm + effectiveKerfMm, 0);
    let scrapMm = 0;
    let usableMm = 0;

    if (moduleType === 'profile_1d') {
      profileBarsResult.forEach((bar) => {
        const barHasCutPiece = bar.pieces.some((p) =>
          pendingCutTasks.some((pt) => pt.id === p.id)
        );
        const allBarPiecesCut =
          bar.pieces.length > 0 &&
          bar.pieces.every((p) => tasks.find((t) => t.id === p.id)?.isCut);

        if (barHasCutPiece && allBarPiecesCut) {
          if (bar.remainingLengthMm >= minRemnantLengthMm) {
            usableMm += bar.remainingLengthMm;
          } else if (bar.remainingLengthMm > 0) {
            scrapMm += bar.remainingLengthMm;
          }
        }
      });
    }

    return {
      pureCutProductsMeters: Number((pureMm / 1000).toFixed(3)),
      activeBarsScrapMeters: Number((scrapMm / 1000).toFixed(3)),
      activeBarsUsableRemnantMeters: Number((usableMm / 1000).toFixed(3)),
      totalWriteOffMeters: Number(((pureMm + scrapMm + totalDefectMm) / 1000).toFixed(3)),
    };
  }, [
    pendingCutTasks,
    effectiveKerfMm,
    moduleType,
    profileBarsResult,
    tasks,
    minRemnantLengthMm,
    totalDefectMm,
  ]);

  const handleSafePieceClick = (taskIdOrIds: string | string[]) => {
    if (!isBaselineLocked) {
      alert('🔒 Спочатку натисніть кнопку «🔒 Зафіксувати план» у верхньому пульті!');
      return;
    }
    if (isBlockedByDefect) {
      alert('🔒 Порізку заблоковано через перевищення ліміту браку! Спочатку погодьте відхилення.');
      return;
    }
    onToggleCut(taskIdOrIds);
  };

  const handleUse1DRemnant = async (match: Linear1DRemnantMatch) => {
    if (!isBaselineLocked || isBlockedByDefect) {
      handleSafePieceClick(match.taskId);
      return;
    }
    const session = getCurrentSession();
    const isRemainingUsable = match.remainingAfterCutMm >= minRemnantLengthMm;
    const disposeRemaining = !isRemainingUsable;

    try {
      await applyRemnantUsageInBas(match.remnant.id, match.requiredLengthMm, {
        newWidthMm: match.remnant.widthMm || passport.standardWidthMm || 0,
        newHeightMm: disposeRemaining ? 0 : match.remainingAfterCutMm,
        disposeRemaining,
        tableId,
        operatorName: session.employee.name,
        fabricName: passport.fullTitle,
        cutTasks: [
          {
            taskId: match.taskId,
            orderId: tasks.find((t) => t.id === match.taskId)?.orderId || '',
            orderNumber: match.orderNumber,
            customerOrderNumber: match.orderNumber,
            productName: match.productName,
            cutWidthMm: passport.standardWidthMm || 100,
            cutHeightMm: match.requiredLengthMm,
          },
        ],
      });

      setRackCutTaskIds((prev) => new Set(prev).add(match.taskId));
      setSubmittedTaskIds((prev) => new Set(prev).add(match.taskId));

      const targetTask = tasks.find((t) => t.id === match.taskId);
      if (targetTask && !targetTask.isCut) {
        onToggleCut(match.taskId);
      }

      await syncRemnantsFromBas();
      setRemnantRefreshKey((k) => k + 1);
      onActSubmitted();
    } catch (err: any) {
      alert(`Помилка списання залишку зі стелажа: ${err.message || err}`);
    }
  };

  const handleSaveBarRemnantToRack = async (barIndex: number, remainingLengthMm: number) => {
    try {
      const session = getCurrentSession();
      const created = await saveRemnantToBas({
        materialName,
        variantName,
        widthMm: passport.standardWidthMm > 0 ? passport.standardWidthMm : 0,
        heightMm: remainingLengthMm,
        tableId,
        operatorName: session.employee.name,
        seriesId: activeRollBatch?.seriesId,
        seriesName: activeRollBatch?.seriesName,
      });

      setSavedBarRemnants((prev) => ({ ...prev, [barIndex]: created.code }));
      setRemnantRefreshKey((k) => k + 1);
    } catch (err: any) {
      alert(`Помилка збереження 1D-залишку на стелаж: ${err.message || err}`);
    }
  };

  const handleRemoveDefectEntry = (defectId: string) => {
    const target = barDefects.find((d) => d.id === defectId);
    if (!target) return;
    const nextList = barDefects.filter((d) => d.id !== defectId);
    updateBarDefects(nextList);

    if (isBaselineLocked && onSaveBaseline) {
      const removedMm = target.lengthMm + (target.preDefectScrapMm || 0);
      const nextBase = Math.max(
        0.1,
        Number((savedBaselineMeters - removedMm / 1000).toFixed(3))
      );
      onSaveBaseline(passport.fullTitle, nextBase);
    }
  };

  const registerDefectEntryInBas = async (entry: BarDefectEntry) => {
    const nextDefects = [...barDefects, entry];
    updateBarDefects(nextDefects);

    const addedWasteMm = entry.lengthMm + (entry.preDefectScrapMm || 0);
    if (!entry.requiresDispatcher && isBaselineLocked && onSaveBaseline) {
      const updatedBaseline = Number(
        (savedBaselineMeters + addedWasteMm / 1000).toFixed(3)
      );
      onSaveBaseline(passport.fullTitle, updatedBaseline);
    }

    const session = getCurrentSession();
    const sampleTask = tasks[0];
    try {
      if (sampleTask) {
        const resolvedStatusName = entry.requiresDispatcher
          ? 'На паузі'
          : orderStatusById?.[sampleTask.orderId] ||
            tableName ||
            'В роботі';
        await api.sendStageEvent({
          orderId: sampleTask.orderId,
          orderNumber: sampleTask.orderNumber,
          stage: 'cutting_profile',
          status: 'defect',
          statusName: resolvedStatusName,
          operator: session.employee.name,
          workplace: tableName,
          quantity: Number((addedWasteMm / 1000).toFixed(3)),
          reason: `Брак 1D (${passport.fullTitle}): ${entry.reasonName}`,
        });
      }

      if (entry.requiresDispatcher && sampleTask) {
        await api.sendChatMessage({
          sender: `${tableName} (${session.employee.name})`,
          role: 'cutter',
          orderNumber: sampleTask.customerOrderNumber,
          clientName: sampleTask.customerName,
          message: `🚨 Брак 1D (${passport.fullTitle}): ${addedWasteMm} мм. ${entry.reasonName}. Очікує погодження!`,
        });
      }
    } catch {}
  };

  // Підтвердження браку, виділеного мишкою на хлисті 1D-профілю
  const handleConfirmProfileBarDefect = async () => {
    if (!barDragDefect) return;
    const startMm = Math.max(0, Math.min(barDragDefect.startMm, barDragDefect.endMm));
    const endMm = Math.min(
      effectiveStockLengthMm,
      Math.max(startMm + 50, Math.max(barDragDefect.startMm, barDragDefect.endMm))
    );
    const lengthMm = endMm - startMm;
    const selectedReason =
      activeReasons.find((r) => r.id === barDefectReasonId) || activeReasons[0];
    const newTotalMeters = Number(((totalDefectMm + lengthMm) / 1000).toFixed(3));
    const needsDispatcher =
      selectedReason.approvalType === 'requires_dispatcher' ||
      newTotalMeters > tableAutoToleranceMeters;

    await registerDefectEntryInBas({
      id: `def1d-${Date.now()}`,
      barIndex: barDragDefect.barIndex,
      edge: 'left',
      offsetMm: startMm,
      lengthMm,
      preDefectScrapMm: 0,
      reasonName: `${selectedReason.name} [Хлист #${barDragDefect.barIndex}: ${startMm} ➔ ${endMm} мм (${lengthMm} мм)]`,
      requiresDispatcher: needsDispatcher,
      approved: !needsDispatcher,
    });
    setBarDragDefect(null);
  };

  const executeSubmit1DAct = async (deviationComment?: string) => {
    if (pendingCutTasks.length === 0 || isSubmitting) return;
    setIsSubmitting(true);

    try {
      const session = getCurrentSession();
      const targetProdWarehouse = getProductionWarehouseName(settings);
      const targetFgWarehouse = settings.finishedGoodsWarehouse || targetProdWarehouse;

      const defectRecords = barDefects.map((d) => ({
        id: d.id,
        reason: d.reasonName,
        widthMm: passport.standardWidthMm || 100,
        heightMm: d.lengthMm + (d.preDefectScrapMm || 0),
        areaM2: Number(((d.lengthMm + (d.preDefectScrapMm || 0)) / 1000).toFixed(3)),
      }));

      if (deviationComment) {
        defectRecords.push({
          id: `dev-${Date.now()}`,
          reason: deviationComment,
          widthMm: passport.standardWidthMm || 100,
          heightMm: Math.round(totalDefectMeters * 1000),
          areaM2: totalDefectMeters,
        });
      }

      const actPayload: CuttingAct = {
        id: `ACT1D-${Date.now()}`,
        tableId,
        operatorId: session.employee.id,
        operatorName: session.employee.name,
        fabricName: materialName,
        rollWidthMm: passport.standardWidthMm || 100,
        seriesId: moduleType === 'roll_1d' ? activeRollBatch?.seriesId : undefined,
        seriesName:
          moduleType === 'roll_1d'
            ? activeRollBatch?.seriesName || variantName
            : variantName,
        productionWarehouse: targetProdWarehouse,
        finishedGoodsWarehouse: targetFgWarehouse,
        totalUnrolledMeters: totalWriteOffMeters,
        totalUnrolledAreaM2: totalWriteOffMeters,
        productsAreaM2: pureCutProductsMeters,
        remnantsAreaM2: activeBarsUsableRemnantMeters,
        defectsAreaM2: totalDefectMeters,
        scrapAreaM2: activeBarsScrapMeters,
        wastePercentage:
          totalWriteOffMeters > 0
            ? Math.round(
                ((activeBarsScrapMeters + totalDefectMeters) / totalWriteOffMeters) * 100
              )
            : 0,
        items: pendingCutTasks.map((t) => ({
          taskId: t.id,
          orderId: t.orderId,
          orderNumber: t.orderNumber,
          customerOrderNumber: t.customerOrderNumber,
          productName: t.productName,
          cutWidthMm: passport.standardWidthMm || 100,
          cutHeightMm: t.lengthMm,
          areaM2: Number((t.lengthMm / 1000).toFixed(3)),
        })),
        remnants: [],
        defects: defectRecords,
        status: 'pending_review',
        createdAt: new Date().toISOString(),
      };

      await api.submitCuttingAct(actPayload);

      const newlySubmitted = new Set(pendingCutTasks.map((t) => t.id));
      setSubmittedTaskIds((prev) => {
        const next = new Set(prev);
        newlySubmitted.forEach((id) => next.add(id));
        return next;
      });
      updateBarDefects([]);

      if (onSaveBaseline) {
        const remainingUncutTasks = tasks.filter(
          (t) =>
            !newlySubmitted.has(t.id) &&
            !rackCutTaskIds.has(t.id) &&
            !submittedTaskIds.has(t.id) &&
            !Boolean(t.isSubmittedToBas)
        );
        const remMeters = Number(
          (
            remainingUncutTasks.reduce((s, t) => s + t.lengthMm + effectiveKerfMm, 0) / 1000
          ).toFixed(3)
        );
        onSaveBaseline(passport.fullTitle, remMeters);
      }

      onActSubmitted();
      alert(
        `✅ 1D-Порізку зафіксовано в BAS!\n` +
          `Матеріал: ${passport.fullTitle}\n` +
          `• Списано всього: ${totalWriteOffMeters} пог.м (${pendingCutTasks.length} дет.)`
      );
    } catch (err: any) {
      alert(`Помилка запису 1D-акта в BAS: ${err.message || err}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDeviation = async (reason: CuttingDeviationReason, comment: string) => {
    setIsDeviationModalOpen(false);
    const fullNote = `${reason.name}${comment ? `: ${comment}` : ''} (+${totalDefectMeters} м)`;

    if (reason.approvalType === 'requires_dispatcher') {
      const sample = pendingCutTasks[0] || tasks[0];
      const session = getCurrentSession();
      if (sample) {
        await api.sendChatMessage({
          sender: `${tableName} (${session.employee.name})`,
          role: 'cutter',
          orderNumber: sample.customerOrderNumber,
          clientName: sampleTaskCustomerName(sample),
          message: `🚨 Запит перевитрати 1D (${passport.fullTitle}): +${totalDefectMeters} м. Причина: ${fullNote}`,
        });
      }
      alert(`⏳ Запит на погодження перевитрати (+${totalDefectMeters} м) надіслано Диспетчеру!`);
      return;
    }

    updateBarDefects(barDefects.map((d) => ({ ...d, approved: true })));
    if (onSaveBaseline) {
      onSaveBaseline(passport.fullTitle, calculatedPlanMeters);
    }
  };

  const sampleTaskCustomerName = (t: RankedLinear1DCutTask) => t.customerName || 'Покупець';

  return (
    <div
      ref={containerRef}
      className={`space-y-2.5 select-none ${
        isFullscreen ? 'bg-slate-950 p-3 w-screen h-screen overflow-y-auto flex flex-col' : ''
      }`}
    >
      {/* РЯД 1: ЄДИНИЙ ОДНОРЯДКОВИЙ ПУЛЬТ 1D-СТОЛУ (як на 2D столі) */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 shadow-lg">
        <div className="flex flex-wrap items-center gap-2">
          {leftTopSlot}

          <span className="px-2 py-1 rounded-xl bg-slate-950 border border-cyan-800 text-[11px] font-mono font-bold text-cyan-300">
            Готово: {tasks.filter((t) => t.isCut).length}/{tasks.length}
          </span>

          {moduleType === 'roll_1d' && workshopRolls.length > 0 && (
            <div className="flex items-center gap-1.5 bg-slate-950 border border-teal-600/70 px-2.5 py-1 rounded-xl text-xs">
              <span className="text-teal-300 font-bold text-[11px]">🎞️ Бобіна:</span>
              <select
                value={selectedRollIndex}
                onChange={(e) => setSelectedRollIndex(Number(e.target.value))}
                className="bg-slate-950 text-white font-mono font-bold text-xs focus:outline-none cursor-pointer"
              >
                {workshopRolls.map((r, idx) => (
                  <option key={r.seriesId || idx} value={idx}>
                    #{r.seriesName} ({r.quantity} {r.unit})
                  </option>
                ))}
              </select>
            </div>
          )}

          {!isBaselineLocked ? (
            <button
              type="button"
              onClick={handleLockInitialPlan}
              className="min-h-[44px] px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow cursor-pointer animate-pulse dunes-scaled-btn"
            >
              🔒 Зафіксувати план ({calculatedPlanMeters} м)
            </button>
          ) : (
            <span className="min-h-[44px] flex items-center px-3 py-1.5 rounded-xl bg-slate-950 border border-emerald-600/70 text-emerald-300 font-mono text-xs sm:text-sm font-bold">
              🔒 План: {savedBaselineMeters} м
              {planOverrunMeters > 0 && (
                <b className="text-rose-400 ml-1">(+{planOverrunMeters} м)</b>
              )}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsRackModalOpen(true)}
            className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-bold cursor-pointer flex items-center gap-1.5 dunes-scaled-btn ${
              remnantMatches.length > 0
                ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                : 'bg-slate-950 border-slate-800 text-slate-200 hover:text-white'
            }`}
          >
            <span>♻️</span>
            <span>Стелаж ({rackRemnantsForMaterialCount})</span>
          </button>

          <button
            type="button"
            disabled={
              !isBaselineLocked ||
              pendingCutTasks.length === 0 ||
              isSubmitting ||
              isBlockedByDefect
            }
            onClick={() =>
              isBlockedByDefect ? setIsDeviationModalOpen(true) : executeSubmit1DAct()
            }
            className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-black transition-all flex items-center gap-1.5 shadow cursor-pointer dunes-scaled-btn ${
              isBlockedByDefect
                ? 'bg-rose-950 text-rose-300 border border-rose-600'
                : pendingCutTasks.length > 0 && isBaselineLocked
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed'
            }`}
          >
            <span>{isSubmitting ? '⏳' : isBlockedByDefect ? '🔒' : '✂️'}</span>
            <span>
              {isSubmitting
                ? 'Запис...'
                : isBlockedByDefect
                ? 'Погодити брак'
                : pendingCutTasks.length > 0
                ? `Зафіксувати (+${totalWriteOffMeters} м) ➔ BAS`
                : 'Усе в BAS'}
            </span>
          </button>

          {rightTopSlot}

          <button
            type="button"
            onClick={toggleFullscreen}
            className="min-h-[44px] px-3.5 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs sm:text-sm font-black cursor-pointer"
            title="Розгорнути робочий стіл на весь екран"
          >
            ⛶ {isFullscreen ? 'Згорнути' : 'Екран'}
          </button>
        </div>
      </div>

      {/* РЯД 2: КОМПАКТНА СМУЖКА БАЛАНСУ В ЦЕХУ ТА ЗБІГІВ СТЕЛАЖА */}
      {(remnantMatches.length > 0 || isBlockedByDefect) && (
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/90 border border-slate-800 rounded-xl px-3 py-1.5 text-xs">
          {isBlockedByDefect && (
            <div className="flex items-center gap-2 text-rose-200 font-bold">
              <span>
                🔒 Брак <b>{totalDefectMm} мм ({totalDefectMeters} м)</b> перевищує авто-ліміт ({tableAutoToleranceMeters} м):
              </span>
              <button
                type="button"
                onClick={() => setIsDeviationModalOpen(true)}
                className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-lg cursor-pointer"
              >
                Погодити
              </button>
            </div>
          )}

          {remnantMatches.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-black text-amber-300 text-[11px]">
                ♻️ Підходящі обрізки на стелажі ({remnantMatches.length}):
              </span>
              {remnantMatches.map((m) => (
                <button
                  key={m.taskId}
                  type="button"
                  onClick={() => handleUse1DRemnant(m)}
                  className="px-2.5 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-lg text-[10px] cursor-pointer"
                >
                  📐 #{m.orderNumber} ({m.requiredLengthMm} мм) із {m.remnant.code} ({m.remnant.heightMm} мм) — Взяти
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* РЯД 3: РОБОЧА ЗОНА 1D-ПРОФІЛЮ АБО 1D-РУЛОНІВ */}
      {moduleType === 'profile_1d' ? (
        <div className="space-y-3">
          {profileBarsResult.map((bar) => {
            const usedPct = Math.min(
              100,
              Math.round(
                ((bar.usedLengthMm + bar.defectLengthMm) / effectiveStockLengthMm) * 100
              )
            );
            const isUsableRemnant = bar.remainingLengthMm >= minRemnantLengthMm;
            const barUncutIds = bar.pieces
              .map((p) => p.id)
              .filter((id) => !tasks.find((t) => t.id === id)?.isCut);
            const allBarCut = barUncutIds.length === 0 && bar.pieces.length > 0;
            const savedCode = savedBarRemnants[bar.barIndex];
            const activeDragForBar =
              barDragDefect?.barIndex === bar.barIndex ? barDragDefect : null;

            return (
              <div
                key={bar.barIndex}
                className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5 space-y-2.5 shadow-inner"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-lg bg-cyan-950 border border-cyan-700 text-cyan-300 font-mono font-black">
                      Хлист #{bar.barIndex} ({effectiveStockLengthMm} мм)
                    </span>
                    <span className="text-slate-400 font-mono">
                      Зайнято: <b className="text-white">{bar.usedLengthMm} мм</b> ({usedPct}%)
                    </span>
                    <span className="text-[11px] text-slate-400">
                      (Протягніть мишкою по лінійці хлиста, щоб позначити брак у будь-якому місці)
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 font-mono">
                    {!allBarCut && barUncutIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleSafePieceClick(barUncutIds)}
                        className="px-3 py-1 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-black text-xs cursor-pointer shadow dunes-scaled-btn"
                      >
                        ✂️ Відрізати весь хлист #{bar.barIndex} ({barUncutIds.length} дет.)
                      </button>
                    )}

                    <span
                      className={
                        isUsableRemnant ? 'text-amber-300 font-bold' : 'text-rose-400/90'
                      }
                    >
                      Залишок: {bar.remainingLengthMm} мм
                    </span>

                    {isUsableRemnant &&
                      (savedCode ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-950 border border-emerald-600 text-emerald-300 font-bold">
                          ✓ Стелаж: {savedCode}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            handleSaveBarRemnantToRack(bar.barIndex, bar.remainingLengthMm)
                          }
                          className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-slate-950 font-black cursor-pointer"
                        >
                          🏷️ На стелаж ({bar.remainingLengthMm} мм)
                        </button>
                      ))}
                  </div>
                </div>

                {/* Інтерактивна шкала хлиста (0 -> 6000 мм) для миттєвого виділення браку мишкою/пальцем */}
                <div
                  onPointerDown={(e) => {
                    if (e.button !== 0 || !isBaselineLocked) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    const mm = Math.round((ratio * effectiveStockLengthMm) / 10) * 10;
                    setBarDragDefect({
                      barIndex: bar.barIndex,
                      startMm: mm,
                      endMm: Math.min(effectiveStockLengthMm, mm + 200),
                      isDragging: true,
                    });
                  }}
                  onPointerMove={(e) => {
                    if (!activeDragForBar?.isDragging) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    const mm = Math.round((ratio * effectiveStockLengthMm) / 10) * 10;
                    setBarDragDefect((prev) => (prev ? { ...prev, endMm: mm } : null));
                  }}
                  onPointerUp={() => {
                    if (!activeDragForBar?.isDragging) return;
                    setBarDragDefect((prev) =>
                      prev ? { ...prev, isDragging: false } : null
                    );
                  }}
                  className="relative w-full h-12 bg-slate-900 rounded-xl border-2 border-cyan-500/60 hover:border-rose-400 cursor-crosshair flex items-center justify-between px-3 font-mono text-xs text-slate-300 overflow-hidden select-none touch-none"
                >
                  <span>0 мм</span>
                  <span className="text-rose-200 font-bold text-center px-2">
                    🎯 Проведіть пальцем або мишкою для позначення браку на хлисті #{bar.barIndex}
                  </span>
                  <span>{effectiveStockLengthMm} мм</span>

                  {activeDragForBar && (
                    <div
                      style={{
                        left: `${
                          (Math.min(activeDragForBar.startMm, activeDragForBar.endMm) /
                            effectiveStockLengthMm) *
                          100
                        }%`,
                        width: `${Math.max(
                          2,
                          (Math.abs(activeDragForBar.endMm - activeDragForBar.startMm) /
                            effectiveStockLengthMm) *
                            100
                        )}%`,
                      }}
                      className="absolute inset-y-0 bg-rose-600/80 border-x-2 border-white flex items-center justify-center text-white font-black text-xs"
                    >
                      ⚠️ {Math.abs(activeDragForBar.endMm - activeDragForBar.startMm)} мм
                    </div>
                  )}
                </div>

                {/* Вбудована панель підтвердження браку на хлисті */}
                {activeDragForBar && !activeDragForBar.isDragging && (
                  <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
                    <div className="flex items-center gap-2 font-mono">
                      <span className="text-rose-200 font-bold">
                        ⚠️ Брак на Хлисті #{bar.barIndex}:
                      </span>
                      <input
                        type="number"
                        value={Math.min(activeDragForBar.startMm, activeDragForBar.endMm)}
                        onChange={(e) => {
                          const s = Math.max(0, Number(e.target.value) || 0);
                          const len = Math.abs(
                            activeDragForBar.endMm - activeDragForBar.startMm
                          );
                          setBarDragDefect({
                            ...activeDragForBar,
                            startMm: s,
                            endMm: s + len,
                          });
                        }}
                        className="w-24 min-h-[42px] bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-amber-300 font-black"
                      />
                      <span>➔</span>
                      <input
                        type="number"
                        value={Math.max(activeDragForBar.startMm, activeDragForBar.endMm)}
                        onChange={(e) => {
                          const end = Math.max(50, Number(e.target.value) || 50);
                          setBarDragDefect({
                            ...activeDragForBar,
                            endMm: end,
                          });
                        }}
                        className="w-24 min-h-[42px] bg-slate-950 border border-rose-500 rounded-lg px-2 py-1 text-rose-300 font-black"
                      />
                      <span>мм</span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleConfirmProfileBarDefect}
                        className="min-h-[44px] px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white font-black rounded-xl cursor-pointer"
                      >
                        ✓ Зафіксувати брак і перерахувати кишені хлиста
                      </button>
                      <button
                        type="button"
                        onClick={() => setBarDragDefect(null)}
                        className="min-w-[44px] min-h-[44px] bg-slate-800 text-slate-200 rounded-xl font-bold cursor-pointer flex items-center justify-center"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )}

                {/* Деталі та дефекти на хлисті */}
                <div className="w-full min-h-[112px] bg-slate-900 rounded-xl border border-slate-700 p-2 flex items-stretch gap-2 overflow-x-auto touch-pan-x">
                  {bar.segments.map((seg, sIdx) => {
                    if (seg.type === 'defect' && seg.defect) {
                      const defW = Math.max(
                        12,
                        (seg.lengthMm / effectiveStockLengthMm) * 100
                      );
                      return (
                        <div
                          key={`def-${seg.defect.id}-${sIdx}`}
                          style={{ width: `${defW}%` }}
                          className="min-w-[140px] rounded-xl border-2 border-rose-500 bg-rose-950/80 flex flex-col items-center justify-between p-2 text-center font-mono text-xs text-rose-200"
                        >
                          <div className="flex items-center justify-between w-full">
                            <span className="font-black text-xs">⚠️ БРАК</span>
                            <button
                              type="button"
                              onClick={() => handleRemoveDefectEntry(seg.defect!.id)}
                              className="min-w-[36px] min-h-[36px] rounded-lg bg-rose-800 hover:bg-rose-600 text-white font-bold cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                          <b className="text-sm text-white">{seg.lengthMm} мм</b>
                          <span className="text-xs text-rose-300">
                            {seg.startMm} ➔ {seg.startMm + seg.lengthMm} мм
                          </span>
                        </div>
                      );
                    }

                    const piece = seg.piece!;
                    const liveTask = tasks.find((t) => t.id === piece.id);
                    const isCut = Boolean(liveTask?.isCut);
                    const queueRank = liveTask?.queueRank || 1;
                    const widthPct = Math.max(
                      14,
                      Math.min(100, (piece.lengthMm / effectiveStockLengthMm) * 100)
                    );

                    return (
                      <div
                        key={piece.id}
                        onClick={() => handleSafePieceClick(piece.id)}
                        style={{ width: `${widthPct}%` }}
                        className={`min-w-[180px] rounded-xl border-2 p-3 flex flex-col justify-between cursor-pointer transition-all ${
                          !isBaselineLocked
                            ? 'bg-slate-950/60 border-slate-800 text-slate-400 opacity-75'
                            : isCut
                            ? 'bg-emerald-950/90 border-emerald-400 text-emerald-100 shadow-md'
                            : liveTask?.isUrgent
                            ? 'bg-rose-950/90 border-rose-500 text-white ring-1 ring-amber-400'
                            : 'bg-slate-950 border-cyan-500/80 hover:border-cyan-400 text-white'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-mono font-black text-xs sm:text-sm text-sky-300">
                            #{piece.orderNumber}
                          </span>
                          <span className="px-2 py-0.5 rounded text-xs font-mono font-black bg-emerald-500 text-slate-950">
                            Місце #{queueRank} • Шт.#{liveTask?.curtainNumber || 1}
                          </span>
                        </div>

                        <div className="my-1">
                          <div className="font-mono font-black text-amber-300 leading-tight dunes-scaled-dim">
                            {piece.lengthMm} мм
                          </div>
                          <div className="text-xs text-slate-300 truncate">
                            {liveTask?.productName || ''}
                          </div>
                        </div>

                        <div className="pt-1.5 border-t border-white/10 text-xs font-bold">
                          {isCut ? (
                            <span className="text-emerald-300 font-black">
                              ✓ У стопці #{queueRank}
                            </span>
                          ) : (
                            <span className="text-cyan-300">
                              ✂️ Різати ➔ #{queueRank}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {bar.remainingLengthMm > 0 && (
                    <div
                      style={{
                        width: `${Math.max(
                          10,
                          (bar.remainingLengthMm / effectiveStockLengthMm) * 100
                        )}%`,
                      }}
                      className={`min-w-[110px] rounded-xl border border-dashed flex flex-col items-center justify-center p-2 text-center font-mono text-[11px] ${
                        isUsableRemnant
                          ? 'bg-amber-950/30 border-amber-500/70 text-amber-300'
                          : 'bg-rose-950/20 border-rose-800/60 text-rose-300/80'
                      }`}
                    >
                      <span className="font-bold">
                        {isUsableRemnant ? '♻️ Діловий' : '🗑️ Брухт'}
                      </span>
                      <b className="text-xs">{bar.remainingLengthMm} мм</b>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Roll1DCuttingView
          tableId={tableId}
          activeTasksForLayout={activeTasksForLayout}
          uncutRollTasks={uncutRollTasks}
          confirmedPackKeys={confirmedPackKeys}
          barDefects={barDefects}
          totalDefectMm={totalDefectMm}
          totalDefectMeters={totalDefectMeters}
          rollRemainingMeters={rollRemainingMeters}
          minRemnantLengthMm={minRemnantLengthMm}
          isBaselineLocked={isBaselineLocked}
          isBlockedByDefect={isBlockedByDefect}
          activeReasons={activeReasons}
          onToggleCut={onToggleCut}
          onRemoveDefectEntry={handleRemoveDefectEntry}
          onApplyCanvasDefect={async ({
            startOffsetMm,
            defectLengthMm,
            saveCleanToRack,
            reasonId,
            comment,
          }) => {
            const selectedReason =
              activeReasons.find((r) => r.id === reasonId) || activeReasons[0];
            const session = getCurrentSession();

            let preDefectScrapMm = 0;
            let savedRemnantMm = 0;
            let savedRemnantCode: string | undefined = undefined;

            if (startOffsetMm > 0) {
              if (saveCleanToRack && startOffsetMm >= 100) {
                const createdRem = await saveRemnantToBas({
                  materialName,
                  variantName,
                  widthMm: passport.standardWidthMm > 0 ? passport.standardWidthMm : 127,
                  heightMm: startOffsetMm,
                  tableId,
                  operatorName: session.employee.name,
                  seriesId: activeRollBatch?.seriesId,
                  seriesName: activeRollBatch?.seriesName,
                });
                savedRemnantMm = startOffsetMm;
                savedRemnantCode = createdRem.code;
                setRemnantRefreshKey((k) => k + 1);
              } else {
                preDefectScrapMm = startOffsetMm;
              }
            }

            const addedWasteMm = defectLengthMm + preDefectScrapMm;
            const newTotalMeters = Number(
              ((totalDefectMm + addedWasteMm) / 1000).toFixed(3)
            );
            const needsDispatcher =
              selectedReason.approvalType === 'requires_dispatcher' ||
              newTotalMeters > tableAutoToleranceMeters;

            const reasonText = `${selectedReason.name} [Від 0 мм: ${startOffsetMm} ➔ ${
              startOffsetMm + defectLengthMm
            } мм${
              savedRemnantCode
                ? `, чистий кусок ${savedRemnantMm} мм ➔ Стелаж ${savedRemnantCode}`
                : preDefectScrapMm > 0
                ? `, тех. відхід до браку ${preDefectScrapMm} мм`
                : ''
            }]${comment.trim() ? ` (${comment.trim()})` : ''}`;

            await registerDefectEntryInBas({
              id: `def1d-${Date.now()}`,
              barIndex: cutRollTasks.length + 1,
              edge: 'left',
              offsetMm: startOffsetMm,
              lengthMm: defectLengthMm,
              preDefectScrapMm,
              savedRemnantMm: savedRemnantMm > 0 ? savedRemnantMm : undefined,
              savedRemnantCode,
              isSpoiledPiece: false,
              reasonName: reasonText,
              requiresDispatcher: needsDispatcher,
              approved: !needsDispatcher,
            });
          }}
          onApplySpoiledStrip={async ({
            stripLengthMm,
            targetCutTaskId,
            reasonId,
            comment,
          }) => {
            const selectedReason =
              activeReasons.find((r) => r.id === reasonId) || activeReasons[0];
            const newTotalMeters = Number(
              ((totalDefectMm + stripLengthMm) / 1000).toFixed(3)
            );
            const needsDispatcher =
              selectedReason.approvalType === 'requires_dispatcher' ||
              newTotalMeters > tableAutoToleranceMeters;

            if (targetCutTaskId) {
              onToggleCut(targetCutTaskId, { forceCutValue: false });
            }

            await registerDefectEntryInBas({
              id: `def1d-${Date.now()}`,
              barIndex: cutRollTasks.length + 1,
              edge: 'left',
              offsetMm: 0,
              lengthMm: stripLengthMm,
              preDefectScrapMm: 0,
              isSpoiledPiece: true,
              reasonName: `${selectedReason.name} [Зіпсована смужка на переріз: ${stripLengthMm} мм] (${comment})`,
              requiresDispatcher: needsDispatcher,
              approved: !needsDispatcher,
            });
          }}
        />
      )}

      <RemnantsRackModal
        isOpen={isRackModalOpen}
        onClose={() => setIsRackModalOpen(false)}
        currentMaterialFilter={passport.fullTitle}
      />

      <CuttingDeviationModal
        isOpen={isDeviationModalOpen}
        onClose={() => setIsDeviationModalOpen(false)}
        deviationMeters={totalDefectMeters}
        reasons={activeReasons}
        onConfirm={handleConfirmDeviation}
      />
    </div>
  );
};