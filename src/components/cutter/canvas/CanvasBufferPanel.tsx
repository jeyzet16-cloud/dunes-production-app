import React from 'react';
import type { BufferedCutPiece, RollStockItem } from '../../../types/domain';
import type { CutStrip } from '../../../modules/cutting/stripLayoutCalculator';

interface CanvasBufferPanelProps {
  strips: CutStrip[];
  activeTasksCount: number;
  fabricName: string;
  rollWidthMm: number;
  totalLengthMm: number;
  canEditLayout: boolean;
  trimLeft: number;
  trimRight: number;
  onLeftTrimChange: (val: number) => void;
  onRightTrimChange: (val: number) => void;
  zoomScale: number;
  onZoomChange: (updater: (prev: number) => number) => void;
  onZoomReset: () => void;
  isReadOnly: boolean;
  isBaselineLocked: boolean;
  isRevisionUnlocked: boolean;
  isDefectMode: boolean;
  onToggleDefectMode: () => void;
  onRequestDefectUnlock?: () => void;
  isFullScreenActive: boolean;
  onToggleFullscreen: () => void;
  bufferedPieces: BufferedCutPiece[];
  otherAvailableRolls: RollStockItem[];
  targetTransferRollId: string;
  onTargetTransferRollChange: (id: string) => void;
  onTransferBufferedToRoll?: (
    taskIds: string[],
    targetRollId: string,
    switchToRoll?: boolean
  ) => void;
  onRestoreToOriginalPlace: (piece: BufferedCutPiece) => void;
  onRestoreToFreeSlot: (piece: BufferedCutPiece) => void;
  onRestoreToEndOfQueue: (piece: BufferedCutPiece) => void;
  getCanvasRollId: (r: RollStockItem | null | undefined, idx?: number) => string;
  onOptimizeLayout?: () => void;
  onResetToQueueOrder?: () => void;
  hasCustomOrOptimizedLayout?: boolean;
  optimizationFeedback?: string | null;
  onDismissOptimizationFeedback?: () => void;
  canOptimize?: boolean;
}

export const CanvasBufferPanel: React.FC<CanvasBufferPanelProps> = ({
  strips,
  activeTasksCount,
  fabricName,
  rollWidthMm,
  totalLengthMm,
  canEditLayout,
  trimLeft,
  trimRight,
  onLeftTrimChange,
  onRightTrimChange,
  zoomScale,
  onZoomChange,
  onZoomReset,
  isReadOnly,
  isBaselineLocked,
  isRevisionUnlocked,
  isDefectMode,
  onToggleDefectMode,
  onRequestDefectUnlock,
  isFullScreenActive,
  onToggleFullscreen,
  bufferedPieces,
  otherAvailableRolls,
  targetTransferRollId,
  onTargetTransferRollChange,
  onTransferBufferedToRoll,
  onRestoreToOriginalPlace,
  onRestoreToFreeSlot,
  onRestoreToEndOfQueue,
  getCanvasRollId,
  onOptimizeLayout,
  onResetToQueueOrder,
  hasCustomOrOptimizedLayout = false,
  optimizationFeedback = null,
  onDismissOptimizationFeedback,
  canOptimize = false,
}) => {
  return (
    <>
      {/* 1. Компактна верхня панель схеми розкрою */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 bg-slate-900/95 px-3.5 py-2 rounded-2xl border border-slate-800">
        <div className="flex items-center gap-2.5">
          <span className="text-lg">🗺️</span>
          <div>
            <span className="text-[10px] text-slate-400 block font-bold uppercase tracking-wider">
              Схема розкрою ({strips.length} смуг, {activeTasksCount} полотен):
            </span>
            <span className="text-xs font-black text-white font-mono">
              {fabricName}{' '}
              <span className="text-sky-400">
                ({rollWidthMm} мм × {(totalLengthMm / 1000).toFixed(2)} м)
              </span>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-700/80 px-2.5 py-1 rounded-xl text-xs sm:text-sm min-h-[42px]">
            <span className="text-slate-300">Кромка: ⬅</span>
            <input
              type="number"
              disabled={!canEditLayout}
              value={trimLeft}
              onChange={(e) => onLeftTrimChange(Number(e.target.value) || 0)}
              className="w-14 min-h-[34px] bg-slate-900 text-amber-400 font-bold font-mono text-center rounded-lg py-0.5 border border-slate-700 focus:outline-none disabled:opacity-40"
            />
            <span className="text-slate-600">|</span>
            <span className="text-slate-300">➡</span>
            <input
              type="number"
              disabled={!canEditLayout}
              value={trimRight}
              onChange={(e) => onRightTrimChange(Number(e.target.value) || 0)}
              className="w-14 min-h-[34px] bg-slate-900 text-amber-400 font-bold font-mono text-center rounded-lg py-0.5 border border-slate-700 focus:outline-none disabled:opacity-40"
            />
            <span className="text-slate-400 font-mono text-xs">мм</span>
          </div>

          <div className="flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800 gap-1">
            <button
              type="button"
              onClick={() =>
                onZoomChange((prev) => Math.max(0.6, Number((prev - 0.15).toFixed(2))))
              }
              className="min-w-[42px] min-h-[42px] text-slate-200 hover:text-white font-black text-base rounded-lg hover:bg-slate-800 cursor-pointer flex items-center justify-center"
            >
              −
            </button>
            <button
              type="button"
              onClick={onZoomReset}
              className="min-h-[42px] px-2.5 text-xs sm:text-sm font-mono font-bold text-sky-400 cursor-pointer"
            >
              {Math.round(zoomScale * 100)}%
            </button>
            <button
              type="button"
              onClick={() =>
                onZoomChange((prev) => Math.min(1.6, Number((prev + 0.15).toFixed(2))))
              }
              className="min-w-[42px] min-h-[42px] text-slate-200 hover:text-white font-black text-base rounded-lg hover:bg-slate-800 cursor-pointer flex items-center justify-center"
            >
              +
            </button>
          </div>

          {onOptimizeLayout && (
            <button
              type="button"
              disabled={isReadOnly || !canEditLayout || !canOptimize}
              onClick={onOptimizeLayout}
              title="Оптимально перерозкласти невідрізані деталі на рулоні з урахуванням кромки, допуску висот, залишків та дозволеного повороту"
              className={`min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-black transition-all border flex items-center gap-1.5 dunes-scaled-btn ${
                isReadOnly || !canEditLayout || !canOptimize
                  ? 'bg-slate-900 border-slate-800 text-slate-600 cursor-not-allowed opacity-50'
                  : 'bg-emerald-600/20 hover:bg-emerald-600/35 border-emerald-500/70 text-emerald-200 shadow-sm cursor-pointer'
              }`}
            >
              <span>🧩</span>
              <span>Оптимізувати розкрій</span>
            </button>
          )}

          {onResetToQueueOrder && hasCustomOrOptimizedLayout && canEditLayout && !isReadOnly && (
            <button
              type="button"
              onClick={onResetToQueueOrder}
              title="Повернути стандартний порядок деталей по черзі диспетчера"
              className="min-h-[42px] px-3 py-2 rounded-xl text-xs sm:text-sm font-bold bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 flex items-center gap-1.5 cursor-pointer dunes-scaled-btn"
            >
              <span>↩️</span>
              <span>По черзі</span>
            </button>
          )}

          <button
            type="button"
            disabled={isReadOnly}
            onClick={() => {
              if (isBaselineLocked && !isRevisionUnlocked) {
                if (onRequestDefectUnlock) {
                  onRequestDefectUnlock();
                } else {
                  alert(
                    '🔒 План зафіксовано! Щоб позначити брак на рулоні та перерахувати смуги, запросіть дозвіл у головного диспетчера.'
                  );
                }
                return;
              }
              onToggleDefectMode();
            }}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all border flex items-center gap-1.5 dunes-scaled-btn ${
              isReadOnly
                ? 'bg-slate-900 border-slate-800 text-slate-600 cursor-not-allowed opacity-50'
                : isBaselineLocked && !isRevisionUnlocked
                ? 'bg-amber-950/80 hover:bg-amber-900 border-amber-500/80 text-amber-300 shadow-lg shadow-amber-950/50 cursor-pointer'
                : isDefectMode
                ? 'bg-red-600 text-white border-red-400 shadow-lg shadow-red-600/30 animate-pulse cursor-pointer'
                : 'bg-slate-900 text-red-400 border-red-900/60 hover:bg-red-950/40 cursor-pointer'
            }`}
          >
            <span>{isBaselineLocked && !isRevisionUnlocked ? '📢' : '⚠️'}</span>
            <span>
              {isBaselineLocked && !isRevisionUnlocked
                ? 'Повідомити про брак диспетчеру'
                : isDefectMode
                ? 'Виділіть брак (Активно)'
                : 'Позначити брак'}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            className="min-h-[42px] px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs sm:text-sm font-black transition-all flex items-center gap-1.5 shadow-md shadow-sky-600/30 cursor-pointer dunes-scaled-btn"
          >
            <span>⛶</span>
            <span>{isFullScreenActive ? 'Згорнути' : 'На весь екран'}</span>
          </button>
        </div>
      </div>

      {optimizationFeedback && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl bg-emerald-950/70 border border-emerald-500/60 text-emerald-200 text-xs sm:text-sm font-bold shadow">
          <span>{optimizationFeedback}</span>
          {onDismissOptimizationFeedback && (
            <button
              type="button"
              onClick={onDismissOptimizationFeedback}
              className="min-w-[34px] min-h-[34px] rounded-lg bg-emerald-900/60 hover:bg-emerald-800 text-emerald-100 font-bold cursor-pointer flex items-center justify-center shrink-0"
            >
              ✕
            </button>
          )}
        </div>
      )}

      {/* 2. Компактний буфер очікування над полотном */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl px-3 py-2 space-y-2 shadow-inner">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm">📦</span>
            <span className="text-xs sm:text-sm font-black text-white tracking-wide">
              Буфер очікування ({bufferedPieces.length} шт):
            </span>
            {bufferedPieces.length === 0 && (
              <span className="text-xs text-slate-400">
                порожньо — натисніть кнопку ⏳ на деталі, щоб тимчасово зняти її зі столу
              </span>
            )}
          </div>

          {bufferedPieces.length > 0 &&
            otherAvailableRolls.length > 0 &&
            onTransferBufferedToRoll && (
              <div className="flex flex-wrap items-center gap-2 bg-slate-950 border border-sky-500/60 px-2.5 py-1.5 rounded-xl">
                <span className="text-xs font-bold text-sky-300">
                  🧵 Перенести буфер на:
                </span>
                <select
                  value={targetTransferRollId}
                  onChange={(e) => onTargetTransferRollChange(e.target.value)}
                  className="min-h-[42px] bg-slate-900 text-white font-mono font-bold text-xs px-2.5 py-1 rounded-lg border border-slate-700 focus:outline-none cursor-pointer"
                >
                  {otherAvailableRolls.map((r, idx) => {
                    const rId = getCanvasRollId(r, idx);
                    return (
                      <option key={rId} value={rId}>
                        #{r.seriesName} ({r.quantity} {r.unit})
                      </option>
                    );
                  })}
                </select>

                <button
                  type="button"
                  disabled={isReadOnly || !targetTransferRollId}
                  onClick={() => {
                    if (!targetTransferRollId) return;
                    onTransferBufferedToRoll(
                      bufferedPieces.map((bp) => bp.taskId),
                      targetTransferRollId,
                      false
                    );
                  }}
                  className="min-h-[42px] px-3 py-1.5 bg-sky-700 hover:bg-sky-600 text-white rounded-xl text-xs font-black cursor-pointer"
                >
                  📤 Перенести всі ({bufferedPieces.length} шт)
                </button>

                <button
                  type="button"
                  disabled={isReadOnly || !targetTransferRollId}
                  onClick={() => {
                    if (!targetTransferRollId) return;
                    onTransferBufferedToRoll(
                      bufferedPieces.map((bp) => bp.taskId),
                      targetTransferRollId,
                      true
                    );
                  }}
                  className="min-h-[42px] px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-black cursor-pointer"
                >
                  📤 Перенести й відкрити ➔
                </button>
              </div>
            )}
        </div>

        {bufferedPieces.length > 0 && (
          <div className="dunes-dynamic-cards-grid pt-1">
            {bufferedPieces.map((p) => {
              const originalStrip = strips.find((s) => s.index === p.originalStripIndex);
              const isOriginalStripCut = Boolean(
                originalStrip?.isFullyCut ||
                  originalStrip?.pieces.some(
                    (piece: any) =>
                      piece.task.isCut || (piece.task as any).isSubmittedToBas
                  )
              );

              return (
                <div
                  key={p.taskId}
                  className="bg-slate-950 border border-amber-500/60 rounded-xl p-2 flex flex-col justify-between gap-1.5 shadow-md"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-black text-sky-400">
                      #{p.customerOrderNumber || p.orderNumber}
                    </span>
                    <span className="font-mono text-amber-300 font-bold text-[11px]">
                      {p.widthMm} × {p.heightMm} мм
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-800">
                    <button
                      type="button"
                      disabled={isOriginalStripCut || !canEditLayout}
                      onClick={() => onRestoreToOriginalPlace(p)}
                      className="flex-1 min-h-[42px] px-2.5 py-1.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-30 text-white rounded-xl text-xs font-bold cursor-pointer dunes-scaled-btn"
                    >
                      ↩ На своє
                    </button>
                    <button
                      type="button"
                      disabled={!canEditLayout}
                      onClick={() => onRestoreToFreeSlot(p)}
                      className="flex-1 min-h-[42px] px-2.5 py-1.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-30 text-white rounded-xl text-xs font-bold cursor-pointer dunes-scaled-btn"
                    >
                      ⚡ У вільне
                    </button>
                    <button
                      type="button"
                      disabled={!canEditLayout}
                      onClick={() => onRestoreToEndOfQueue(p)}
                      className="min-h-[42px] px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-200 rounded-xl text-xs font-bold cursor-pointer dunes-scaled-btn"
                    >
                      🔚 В кінець
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
};