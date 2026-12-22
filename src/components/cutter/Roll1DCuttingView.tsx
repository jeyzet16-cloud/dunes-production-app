import React, { useState, useRef, useMemo } from 'react';
import type { CuttingDeviationReason } from '../../types/domain';
import type { RankedLinear1DCutTask, BarDefectEntry } from './Linear1DCuttingCard';
import { getPrimaryOrderNumber } from '../../utils/orderNumberHelper';
import { useWorkstationUILayout } from '../../utils/uiLayoutManager';

interface Roll1DCuttingViewProps {
  tableId: string;
  activeTasksForLayout: RankedLinear1DCutTask[];
  uncutRollTasks: RankedLinear1DCutTask[];
  confirmedPackKeys: string[];
  barDefects: BarDefectEntry[];
  totalDefectMm: number;
  totalDefectMeters: number;
  rollRemainingMeters: number;
  minRemnantLengthMm: number;
  isBaselineLocked: boolean;
  isBlockedByDefect: boolean;
  activeReasons: CuttingDeviationReason[];
  onToggleCut: (
    taskId: string | string[],
    options?: {
      confirmPack?: boolean;
      unconfirmPack?: boolean;
      forceCutValue?: boolean;
    }
  ) => void;
  onRemoveDefectEntry: (defectId: string) => void;
  onApplyCanvasDefect: (params: {
    startOffsetMm: number;
    defectLengthMm: number;
    saveCleanToRack: boolean;
    reasonId: string;
    comment: string;
  }) => Promise<void>;
  onApplySpoiledStrip: (params: {
    stripLengthMm: number;
    targetCutTaskId: string | null;
    reasonId: string;
    comment: string;
  }) => Promise<void>;
}

interface CurtainPackItem {
  groupKey: string;
  baseId: string;
  orderId: string;
  orderNumber: string;
  customerName: string;
  curtainNumber: number;
  queueRank: number;
  productName: string;
  productVariant: string;
  stripLengthMm: number;
  allTaskIds: string[];
  cutTaskIds: string[];
  uncutTaskIds: string[];
  isConfirmedInStack: boolean;
}

export const Roll1DCuttingView: React.FC<Roll1DCuttingViewProps> = ({
  tableId,
  activeTasksForLayout,
  uncutRollTasks,
  confirmedPackKeys,
  barDefects,
  totalDefectMm,
  totalDefectMeters,
  rollRemainingMeters,
  minRemnantLengthMm,
  isBaselineLocked,
  isBlockedByDefect,
  activeReasons,
  onToggleCut,
  onRemoveDefectEntry,
  onApplyCanvasDefect,
  onApplySpoiledStrip,
}) => {
  const { layout } = useWorkstationUILayout(tableId);
  const ribbonRef = useRef<HTMLDivElement | null>(null);

  // Стан прямого виділення зони браку мишкою/пальцем на багатосмужковій стрічці
  const [dragSelectionMm, setDragSelectionMm] = useState<{
    startMm: number;
    endMm: number;
    isDragging: boolean;
  } | null>(null);

  const [selectedReasonId, setSelectedReasonId] = useState<string>(
    activeReasons[0]?.id || ''
  );
  const [customComment, setCustomComment] = useState<string>('');
  const [isApplyingDefect, setIsApplyingDefect] = useState<boolean>(false);

  const checkCanCut = (): boolean => {
    if (!isBaselineLocked) {
      alert(
        '🔒 Різ заблоковано! Спочатку натисніть кнопку «🔒 Зафіксувати план» у верхньому пульті.'
      );
      return false;
    }
    if (isBlockedByDefect) {
      alert(
        '🔒 Порізку заблоковано через перевищення ліміту браку! Спочатку погодьте відхилення.'
      );
      return false;
    }
    return true;
  };

  // Групування смужок у пачки по шторах
  const { completedPacks, activePacks } = useMemo(() => {
    const curtainMap = new Map<string, CurtainPackItem>();

    activeTasksForLayout.forEach((t) => {
      const key = `${t.orderId}__${t.curtainNumber || 1}`;
      const baseId = t.id.replace(/-s\d+$/, '');
      const isConfirmed =
        (t.stripsCountForCurtain || 1) <= 1 ? t.isCut : confirmedPackKeys.includes(baseId);

      const existing: CurtainPackItem = curtainMap.get(key) || {
        groupKey: key,
        baseId,
        orderId: t.orderId,
        orderNumber: getPrimaryOrderNumber(t),
        customerName: t.customerName,
        curtainNumber: t.curtainNumber || 1,
        queueRank: t.queueRank || 1,
        productName: t.productName,
        productVariant: t.productVariant || '',
        stripLengthMm: t.lengthMm,
        allTaskIds: [],
        cutTaskIds: [],
        uncutTaskIds: [],
        isConfirmedInStack: isConfirmed,
      };

      existing.allTaskIds.push(t.id);
      if (t.isCut) {
        existing.cutTaskIds.push(t.id);
      } else {
        existing.uncutTaskIds.push(t.id);
      }

      if (existing.allTaskIds.length === 1) {
        existing.isConfirmedInStack = existing.uncutTaskIds.length === 0;
      } else {
        existing.isConfirmedInStack =
          existing.uncutTaskIds.length === 0 && confirmedPackKeys.includes(baseId);
      }
      curtainMap.set(key, existing);
    });

    const all = Array.from(curtainMap.values());
    return {
      completedPacks: all.filter((p) => p.isConfirmedInStack),
      activePacks: all.filter((p) => !p.isConfirmedInStack),
    };
  }, [activeTasksForLayout, confirmedPackKeys]);

  // Формуємо безперервну стрічку з наступних 4 невідрізаних смужок підряд (щоб бачити стики та виділяти брак на 1, 2 чи 3 смугах)
  const upcomingRibbonStrips = useMemo(() => {
    const previewTasks = uncutRollTasks.slice(0, 4);
    let cursorMm = 0;
    return previewTasks.map((t, idx) => {
      const startMm = cursorMm;
      const endMm = cursorMm + t.lengthMm;
      cursorMm = endMm;
      return {
        idx: idx + 1,
        taskId: t.id,
        orderNumber: getPrimaryOrderNumber(t),
        curtainNumber: t.curtainNumber || 1,
        lengthMm: t.lengthMm,
        startMm,
        endMm,
      };
    });
  }, [uncutRollTasks]);

  const totalRibbonLengthMm = useMemo(() => {
    if (upcomingRibbonStrips.length === 0) return 2500;
    return upcomingRibbonStrips[upcomingRibbonStrips.length - 1].endMm;
  }, [upcomingRibbonStrips]);

  const rollRemainingMm = Math.round(rollRemainingMeters * 1000);

  const clientXToRibbonMm = (clientX: number): number => {
    if (!ribbonRef.current) return 0;
    const rect = ribbonRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round((ratio * totalRibbonLengthMm) / 10) * 10;
  };

  const handleRibbonPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !checkCanCut()) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const clickedMm = clientXToRibbonMm(e.clientX);
    setDragSelectionMm({
      startMm: clickedMm,
      endMm: Math.min(totalRibbonLengthMm, clickedMm + 200),
      isDragging: true,
    });
  };

  const handleRibbonPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragSelectionMm?.isDragging) return;
    const curMm = clientXToRibbonMm(e.clientX);
    setDragSelectionMm((prev) =>
      prev ? { ...prev, endMm: curMm } : null
    );
  };

  const handleRibbonPointerUp = () => {
    if (!dragSelectionMm?.isDragging) return;
    const rawMin = Math.min(dragSelectionMm.startMm, dragSelectionMm.endMm);
    const rawMax = Math.max(dragSelectionMm.startMm, dragSelectionMm.endMm);
    const length = Math.max(50, rawMax - rawMin);
    setDragSelectionMm({
      startMm: rawMin,
      endMm: Math.min(totalRibbonLengthMm, rawMin + length),
      isDragging: false,
    });
  };

  const selectionZone = useMemo(() => {
    if (!dragSelectionMm) return null;
    const startOffsetMm = Math.max(
      0,
      Math.min(dragSelectionMm.startMm, dragSelectionMm.endMm)
    );
    const endMm = Math.max(
      startOffsetMm + 50,
      Math.max(dragSelectionMm.startMm, dragSelectionMm.endMm)
    );
    const defectLengthMm = endMm - startOffsetMm;

    // Визначаємо, які саме смужки зачіпає виділений брак (1 смугу, стик між смугами, 2 чи 3 смуги)
    const affectedStrips = upcomingRibbonStrips.filter(
      (s) => startOffsetMm < s.endMm && endMm > s.startMm
    );

    const isUsableCleanPiece = startOffsetMm >= minRemnantLengthMm;

    return {
      startOffsetMm,
      endMm,
      defectLengthMm,
      affectedStrips,
      crossesSeam: affectedStrips.length > 1,
      isUsableCleanPiece,
    };
  }, [dragSelectionMm, upcomingRibbonStrips, minRemnantLengthMm]);

  const handleConfirmInlineDefect = async (saveCleanToRack: boolean) => {
    if (!selectionZone || isApplyingDefect) return;
    setIsApplyingDefect(true);
    try {
      await onApplyCanvasDefect({
        startOffsetMm: selectionZone.startOffsetMm,
        defectLengthMm: selectionZone.defectLengthMm,
        saveCleanToRack,
        reasonId: selectedReasonId || activeReasons[0]?.id || '',
        comment: customComment,
      });
      setDragSelectionMm(null);
      setCustomComment('');
    } finally {
      setIsApplyingDefect(false);
    }
  };

  const handleQuickSpoiledStrip = async (pack: CurtainPackItem) => {
    if (!checkCanCut() || isApplyingDefect) return;
    const lastCutId = pack.cutTaskIds[pack.cutTaskIds.length - 1] || null;
    const confirmSpoiled = window.confirm(
      `✂️ Списати 1 зіпсовану смужку (${pack.stripLengthMm} мм) у брак BAS на переріз${
        lastCutId ? ' та зменшити лічильник нарізаних смужок на -1' : ''
      }?`
    );
    if (!confirmSpoiled) return;

    setIsApplyingDefect(true);
    try {
      await onApplySpoiledStrip({
        stripLengthMm: pack.stripLengthMm,
        targetCutTaskId: lastCutId,
        reasonId: selectedReasonId || activeReasons[0]?.id || '',
        comment: `Переріз зіпсованої смужки (ЗК #${pack.orderNumber}, Штора #${pack.curtainNumber})`,
      });
    } finally {
      setIsApplyingDefect(false);
    }
  };

  const rulerHeightPx = layout.stripRulerHeightPx || 76;
  const packWidthPx = layout.packCardWidthPx || 340;

  return (
    <div className="bg-slate-950 border border-teal-500/40 rounded-2xl p-3.5 space-y-3.5 shadow-inner">
      {/* 1. БЕЗПЕРЕРВНА ІНТЕРАКТИВНА СТРІЧКА РОЗМОТКИ БОБІНИ НА 4 СМУЖКИ ВПЕРЕД */}
      {upcomingRibbonStrips.length > 0 && (
        <div className="p-3 rounded-2xl bg-slate-900 border border-teal-500/60 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500 text-slate-950 font-mono font-black">
                🟢 КРАЙ 0 мм ➔ СТРІЧКА РОЗМОТКИ ({upcomingRibbonStrips.length} смуги вперед: {totalRibbonLengthMm} мм)
              </span>
              <span className="text-slate-300">
                Протягніть мишкою або пальцем по стрічці в місці браку (на початку, в кінці, на стику або через 2–3 смуги):
              </span>
            </div>

            <div className="font-mono flex items-center gap-3 text-xs">
              <span className="text-slate-400">
                Залишок бобіни: <b className="text-teal-300">{rollRemainingMeters} пог.м</b>
              </span>
              <span className="text-slate-600">|</span>
              <span className="text-slate-400">
                Залишилось смуг: <b className="text-amber-300">{uncutRollTasks.length} шт</b>
              </span>
            </div>
          </div>

          {/* Жива шкала-полотно з 4 послідовних смужок */}
          <div
            ref={ribbonRef}
            onPointerDown={handleRibbonPointerDown}
            onPointerMove={handleRibbonPointerMove}
            onPointerUp={handleRibbonPointerUp}
            style={{ height: `${rulerHeightPx}px` }}
            className="relative w-full rounded-xl bg-slate-950 border-2 border-teal-400/80 hover:border-rose-400 cursor-crosshair overflow-hidden flex select-none touch-none"
          >
            {upcomingRibbonStrips.map((seg, idx) => {
              const widthPct = (seg.lengthMm / totalRibbonLengthMm) * 100;
              return (
                <div
                  key={seg.taskId}
                  style={{ width: `${widthPct}%` }}
                  className={`h-full relative flex flex-col justify-between p-2 border-r-2 border-dashed border-amber-400/80 pointer-events-none ${
                    idx === 0
                      ? 'bg-teal-950/70'
                      : idx % 2 === 1
                      ? 'bg-slate-900/90'
                      : 'bg-slate-950/90'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                    <span>{seg.startMm} мм</span>
                    <span className="px-1.5 py-0.2 rounded bg-slate-950 text-sky-300 font-bold">
                      Смуга #{seg.idx} (ЗК #{seg.orderNumber} • Шт.#{seg.curtainNumber})
                    </span>
                    <span className="text-amber-300 font-bold">✂️ {seg.endMm} мм</span>
                  </div>

                  <div className="flex items-center justify-center">
                    <span className="font-mono font-black text-xs text-white">
                      📏 {seg.lengthMm} мм
                    </span>
                  </div>
                </div>
              );
            })}

            {/* Маркер фізичного кінця бобіни, якщо він потрапляє в зону видимості стрічки */}
            {rollRemainingMm > 0 && rollRemainingMm < totalRibbonLengthMm && (
              <div
                style={{
                  left: `${(rollRemainingMm / totalRibbonLengthMm) * 100}%`,
                }}
                className="absolute inset-y-0 w-1 bg-rose-500 z-20 pointer-events-none flex flex-col items-center"
              >
                <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-mono font-black text-[9px] whitespace-nowrap shadow">
                  🛑 КІНЕЦЬ БОБІНИ ({rollRemainingMm} мм)
                </span>
              </div>
            )}

            {/* Візуальне підсвічування виділеної мишкою/пальцем зони браку + чистого куска перед нею */}
            {selectionZone && (
              <>
                {selectionZone.startOffsetMm > 0 && (
                  <div
                    style={{
                      left: '0%',
                      width: `${(selectionZone.startOffsetMm / totalRibbonLengthMm) * 100}%`,
                    }}
                    className="absolute inset-y-0 bg-emerald-500/25 border-r-2 border-emerald-400 z-10 pointer-events-none flex items-center justify-center"
                  >
                    <span className="px-2 py-0.5 rounded bg-slate-950/90 border border-emerald-400 text-emerald-300 font-mono font-black text-[10px]">
                      🟢 Чистий кусок: {selectionZone.startOffsetMm} мм
                    </span>
                  </div>
                )}

                <div
                  style={{
                    left: `${(selectionZone.startOffsetMm / totalRibbonLengthMm) * 100}%`,
                    width: `${Math.max(
                      3,
                      (selectionZone.defectLengthMm / totalRibbonLengthMm) * 100
                    )}%`,
                  }}
                  className="absolute inset-y-0 bg-rose-600/75 border-2 border-white z-20 pointer-events-none flex flex-col items-center justify-center px-1 text-center"
                >
                  <span className="font-mono font-black text-[11px] text-white drop-shadow">
                    ⚠️ БРАК {selectionZone.defectLengthMm} мм
                  </span>
                  <span className="font-mono text-[9px] text-rose-100">
                    ({selectionZone.startOffsetMm} ➔ {selectionZone.endMm} мм)
                  </span>
                </div>
              </>
            )}
          </div>

          {/* МИТТЄВА ПАНЕЛЬ ДІЙ ПРЯМО ПІД ВИДІЛЕНИМ БРАКОМ (БЕЗ МОДАЛЬНИХ ВІКОН) */}
          {selectionZone && !dragSelectionMm?.isDragging && (
            <div className="p-3 rounded-xl bg-rose-950/40 border-2 border-rose-500 space-y-2.5 animate-fadeIn">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-mono font-black">
                    ⚠️ Виділено зону на стрічці: {selectionZone.startOffsetMm} ➔ {selectionZone.endMm} мм
                  </span>
                  {selectionZone.crossesSeam && (
                    <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-black text-[10px]">
                      🔗 Зачіпає стик / {selectionZone.affectedStrips.length} смуги підряд
                    </span>
                  )}
                  <span className="text-slate-300 font-mono">
                    Довжина браку: <b className="text-rose-300">{selectionZone.defectLengthMm} мм</b> | Чистий відрізок до браку:{' '}
                    <b className={selectionZone.isUsableCleanPiece ? 'text-emerald-300' : 'text-amber-300'}>
                      {selectionZone.startOffsetMm} мм{' '}
                      {selectionZone.isUsableCleanPiece
                        ? `(♻️ Діловий ≥ ${minRemnantLengthMm} мм)`
                        : `(Коротший за норму ${minRemnantLengthMm} мм)`}
                    </b>
                  </span>
                </div>

                {/* Точне підлаштування цифр за потреби + вибір причини */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-400">Від 0 мм:</span>
                  <input
                    type="number"
                    step={10}
                    min={0}
                    value={selectionZone.startOffsetMm}
                    onChange={(e) => {
                      const newStart = Math.max(0, Number(e.target.value) || 0);
                      setDragSelectionMm({
                        startMm: newStart,
                        endMm: newStart + selectionZone.defectLengthMm,
                        isDragging: false,
                      });
                    }}
                    className="w-20 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 font-mono font-black text-amber-300 text-xs"
                  />
                  <span className="text-[11px] text-slate-400">Брак (мм):</span>
                  <input
                    type="number"
                    step={10}
                    min={10}
                    value={selectionZone.defectLengthMm}
                    onChange={(e) => {
                      const newLen = Math.max(10, Number(e.target.value) || 10);
                      setDragSelectionMm({
                        startMm: selectionZone.startOffsetMm,
                        endMm: selectionZone.startOffsetMm + newLen,
                        isDragging: false,
                      });
                    }}
                    className="w-20 bg-slate-950 border border-rose-500 rounded-lg px-2 py-1 font-mono font-black text-rose-300 text-xs"
                  />

                  <select
                    value={selectedReasonId}
                    onChange={(e) => setSelectedReasonId(e.target.value)}
                    className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-white text-xs"
                  >
                    {activeReasons.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    value={customComment}
                    onChange={(e) => setCustomComment(e.target.value)}
                    placeholder="Коментар..."
                    className="bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-white text-xs w-32"
                  />
                </div>
              </div>

              {/* Кнопки миттєвого рішення в 1 клік */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  {selectionZone.startOffsetMm >= 100 && (
                    <button
                      type="button"
                      disabled={isApplyingDefect}
                      onClick={() => handleConfirmInlineDefect(true)}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs cursor-pointer shadow-lg"
                    >
                      ♻️ Кусок до браку ({selectionZone.startOffsetMm} мм) ➔ На Стелаж BAF + Вирізати брак ({selectionZone.defectLengthMm} мм)
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isApplyingDefect}
                    onClick={() => handleConfirmInlineDefect(false)}
                    className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-xs cursor-pointer shadow-lg"
                  >
                    🗑️ Списати все до кінця браку ({selectionZone.endMm} мм) у відхід ➔ Новий край 0 мм
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setDragSelectionMm(null)}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs cursor-pointer"
                >
                  ✕ Скасувати виділення
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2. СПИСОК ЗАФІКСОВАНИХ БРАКІВ ТА ПЕРЕРІЗІВ ПО БОБІНІ */}
      {barDefects.length > 0 && (
        <div className="p-2.5 bg-rose-950/30 border border-rose-500/70 rounded-xl space-y-1.5">
          <div className="text-xs font-black text-rose-300">
            ⚠️ Зафіксовані вирізи браку та перерізи ({barDefects.length} шт | Списано у відхід: {totalDefectMm} мм = {totalDefectMeters} пог.м):
          </div>
          <div className="flex flex-wrap gap-2">
            {barDefects.map((def, dIdx) => {
              const wasteMm = def.lengthMm + (def.preDefectScrapMm || 0);
              return (
                <div
                  key={def.id}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-rose-500/60 flex items-center gap-2 text-xs font-mono"
                >
                  <span className="px-1.5 py-0.2 rounded bg-rose-600 text-white font-black text-[10px]">
                    {def.isSpoiledPiece ? `✂️ Переріз #${dIdx + 1}` : `⚠️ Брак #${dIdx + 1}`}
                  </span>
                  <b className="text-amber-300">{wasteMm} мм</b>
                  {def.savedRemnantCode && (
                    <span className="text-emerald-300 text-[10px] font-bold">
                      (♻️ {def.savedRemnantMm} мм ➔ {def.savedRemnantCode})
                    </span>
                  )}
                  <span className="text-slate-400 text-[11px] max-w-[220px] truncate" title={def.reasonName}>
                    {def.reasonName}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveDefectEntry(def.id)}
                    className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-rose-800 text-slate-400 hover:text-white font-bold cursor-pointer"
                    title="Видалити цей запис браку"
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. ПІДТВЕРДЖЕНІ ПАЧКИ ШТОР У СТОПЦІ ПІД СТОЛОМ */}
      {completedPacks.length > 0 && (
        <div className="p-2.5 bg-emerald-950/25 border border-emerald-700/50 rounded-xl space-y-1.5">
          <div className="text-[11px] font-bold text-emerald-300 flex items-center justify-between">
            <span>✓ Підтверджені пачки штор під столом ({completedPacks.length} штор):</span>
            <span className="text-[10px] text-slate-400">
              Клікніть по пачці, щоб повернути її назад на стіл
            </span>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {completedPacks.map((pack) => (
              <button
                key={pack.groupKey}
                type="button"
                onClick={() => {
                  if (checkCanCut()) {
                    onToggleCut(pack.allTaskIds, { unconfirmPack: true });
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-emerald-950 border border-emerald-600 text-emerald-200 font-mono text-[11px] font-bold shrink-0 cursor-pointer hover:bg-rose-950 hover:border-rose-500"
              >
                ✓ ЗК #{pack.orderNumber} • Штора #{pack.curtainNumber} ({pack.allTaskIds.length} шт × {pack.stripLengthMm} мм) ↩
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 4. КАРТКИ АКТИВНИХ ШТОР БІЛЯ НОЖА (З ПІДТВЕРДЖЕННЯМ ЯК У ЗБІРЦІ) */}
      {activePacks.length === 0 ? (
        <div className="py-8 text-center text-emerald-400 font-bold text-sm">
          ✅ Усі пачки штор підтверджено і покладено в стопку під стіл! Натисніть «Зафіксувати порізку ➔ BAS» зверху.
        </div>
      ) : (
        <div className="w-full bg-slate-900 rounded-xl border border-slate-700 p-3 flex items-stretch gap-3 overflow-x-auto">
          <div className="px-3 rounded-xl bg-emerald-500/20 border-2 border-emerald-400 text-emerald-300 flex flex-col items-center justify-center font-mono text-xs font-black shrink-0">
            <span>✂️ НІЖ</span>
            <span>0 мм</span>
          </div>

          {activePacks.map((pack, idx) => {
            const isFirstAtKnife = idx === 0;
            const totalCount = pack.allTaskIds.length;
            const cutCount = pack.cutTaskIds.length;
            const remCount = pack.uncutTaskIds.length;
            const isAllStripsCutReadyToConfirm = remCount === 0 && totalCount > 0;
            const totalPackMeters = Number(
              ((pack.stripLengthMm * totalCount) / 1000).toFixed(2)
            );

            return (
              <div
                key={pack.groupKey}
                style={{ width: `${packWidthPx}px` }}
                className={`shrink-0 rounded-2xl border-2 p-3.5 flex flex-col justify-between transition-all ${
                  !isBaselineLocked
                    ? 'bg-slate-950/60 border-slate-800 text-slate-400 opacity-75'
                    : isAllStripsCutReadyToConfirm
                    ? 'bg-emerald-950/90 border-emerald-400 text-white ring-2 ring-amber-400 shadow-xl'
                    : isFirstAtKnife
                    ? 'bg-teal-950/90 border-emerald-400 text-white ring-2 ring-emerald-400/40 shadow-xl'
                    : 'bg-slate-950 border-slate-700 text-slate-200'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-black text-xs text-sky-300">
                        ЗК #{pack.orderNumber}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-sky-500 text-slate-950 font-mono font-black text-[10px]">
                        Штора #{pack.curtainNumber}
                      </span>
                    </div>
                    {isAllStripsCutReadyToConfirm ? (
                      <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 font-black text-[9px] uppercase animate-pulse">
                        ⏳ Підтвердіть!
                      </span>
                    ) : isFirstAtKnife ? (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-400 text-slate-950 font-black text-[9px] uppercase">
                        🎯 Біля ножа
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 font-mono text-[10px] font-bold">
                        Черга #{pack.queueRank}
                      </span>
                    )}
                  </div>

                  <div className="p-2 rounded-xl bg-slate-900/90 border border-slate-800">
                    <div className="font-mono font-black text-amber-300 leading-tight dunes-scaled-dim">
                      📏 {pack.stripLengthMm} мм × {totalCount} смуг
                    </div>
                    <div className="text-[11px] font-mono text-emerald-300 font-bold mt-0.5">
                      Всього на штору: {totalPackMeters} пог.м
                    </div>
                  </div>

                  <div className="text-[11px] text-white font-bold truncate">
                    {pack.productName}
                  </div>
                  {pack.productVariant && (
                    <div
                      className="text-[10px] font-mono text-sky-300 truncate"
                      title={pack.productVariant}
                    >
                      {pack.productVariant}
                    </div>
                  )}
                </div>

                <div className="pt-2.5 mt-2 border-t border-white/10 space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-slate-300">Відрізано смуг:</span>
                    <span
                      className={`px-2 py-0.5 rounded border font-black ${
                        isAllStripsCutReadyToConfirm
                          ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                          : 'bg-slate-900 border-teal-500/60 text-amber-300'
                      }`}
                    >
                      {cutCount} / {totalCount} шт (зал. {remCount})
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {cutCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!checkCanCut()) return;
                          const lastCutId =
                            pack.cutTaskIds[pack.cutTaskIds.length - 1];
                          if (lastCutId) {
                            onToggleCut(lastCutId, { forceCutValue: false });
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-rose-950 border border-slate-700 text-rose-300 font-mono font-black text-xs cursor-pointer dunes-scaled-btn"
                      >
                        ↩ -1
                      </button>
                    )}

                    {remCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!checkCanCut()) return;
                          const nextUncutId = pack.uncutTaskIds[0];
                          if (nextUncutId) {
                            onToggleCut(nextUncutId, { forceCutValue: true });
                          }
                        }}
                        className="flex-1 py-1.5 px-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-black text-xs cursor-pointer shadow dunes-scaled-btn"
                      >
                        ✂️ +1 смуга ({pack.stripLengthMm} мм)
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleQuickSpoiledStrip(pack)}
                      className="px-2 py-1.5 rounded-xl bg-rose-950/90 hover:bg-rose-800 border border-rose-600/70 text-rose-200 font-bold text-[11px] cursor-pointer dunes-scaled-btn"
                      title="Списати зіпсовану смужку в брак BAS на переріз (-1 смуга)"
                    >
                      ⚠️ Переріз
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!isAllStripsCutReadyToConfirm}
                      onClick={() => {
                        if (!checkCanCut()) return;
                        onToggleCut(pack.allTaskIds, { confirmPack: true });
                      }}
                      className={`flex-1 py-2 px-2.5 rounded-xl font-black text-xs transition-all cursor-pointer shadow-md dunes-scaled-btn ${
                        isAllStripsCutReadyToConfirm
                          ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 ring-2 ring-amber-300 animate-pulse'
                          : 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed opacity-50'
                      }`}
                    >
                      ✅ Підтвердити Штору #{pack.curtainNumber} ({cutCount}/{totalCount})
                    </button>

                    {remCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!checkCanCut()) return;
                          onToggleCut(pack.allTaskIds, { confirmPack: true });
                        }}
                        className="py-2 px-2.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-black text-xs cursor-pointer shadow dunes-scaled-btn"
                      >
                        ⚡ Усі ({totalCount})
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};