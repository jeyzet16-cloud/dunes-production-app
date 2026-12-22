import React, { useState, useEffect } from 'react';
import type { CutStrip } from './InteractiveCuttingCanvas';
import { getPrimaryOrderNumber, getSecondaryBasNumber } from '../../../utils/orderNumberHelper';

interface StripFocusModalProps {
  isOpen: boolean;
  strip: CutStrip | null;
  rollWidthMm: number;
  fabricName?: string;
  isReadOnly?: boolean;
  minRemnantWidthMm?: number;
  allowStripHeightAdjust?: boolean;
  maxStripIncreaseMm?: number;
  maxStripDecreaseMm?: number;
  maxRollLengthMm?: number;
  onAdjustStripHeight?: (stripIndex: number, deltaMm: number) => void;
  onClose: () => void;
  onTogglePieceCut: (taskId: string) => void;
  onToggleRotate?: (taskId: string) => void;
  onSaveRemnantToRack?: (widthMm: number, heightMm: number) => Promise<any> | void;
  onReportRemnantScrap?: (widthMm: number, heightMm: number, reason: string) => void;
  onCompleteTechnicalStrip?: (stripIndex: number) => void;
}

export const StripFocusModal: React.FC<StripFocusModalProps> = ({
  isOpen,
  strip,
  rollWidthMm,
  isReadOnly = false,
  minRemnantWidthMm = 100,
  allowStripHeightAdjust = false,
  maxStripIncreaseMm = 150,
  maxStripDecreaseMm = 50,
  maxRollLengthMm,
  onAdjustStripHeight,
  onClose,
  onTogglePieceCut,
  onToggleRotate,
  onSaveRemnantToRack,
  onReportRemnantScrap,
  onCompleteTechnicalStrip,
}) => {
  const [remnantDecisions, setRemnantDecisions] = useState<
    Record<number, { status: 'saved' | 'scrap'; code?: string; reason?: string }>
  >({});
  const [scrapReasons, setScrapReasons] = useState<Record<number, string>>({});
  const [customDeltaInput, setCustomDeltaInput] = useState<string>('0');

  useEffect(() => {
    setRemnantDecisions({});
    setScrapReasons({});
    if (strip) {
      setCustomDeltaInput(String(strip.zebraAdjustMm || 0));
    }
  }, [strip?.id, strip?.index, strip?.zebraAdjustMm, isOpen]);

  if (!isOpen || !strip) return null;

  const totalPieces = strip.pieces.length;
  const cutPiecesCount = strip.pieces.filter((p) => p.task.isCut).length;
  const isFullyCut =
    totalPieces > 0 ? cutPiecesCount === totalPieces : Boolean(strip.isFullyCut);

  const currentAdjustMm = Number(strip.zebraAdjustMm || 0);
  const baseHeightMm = Number(strip.baseHeightMm || strip.heightMm - currentAdjustMm);

  const minSafeMarginMm = strip.pieces.reduce((minMargin, p) => {
    const origCutH = p.baseHeightMm || p.heightMm;
    const pureOrderH = p.task.orderHeightMm || origCutH - 150;
    const availableMargin = Math.max(0, origCutH - pureOrderH);
    return Math.min(minMargin, availableMargin);
  }, maxStripDecreaseMm);

  const effectiveMaxDecreaseMm = Math.min(maxStripDecreaseMm, minSafeMarginMm);
  const effectiveMaxIncreaseMm = Math.max(0, maxStripIncreaseMm);

  const stripBaseEndMm = (strip.yMm || 0) + baseHeightMm;
  const rollShortageForBaseMm =
    maxRollLengthMm && stripBaseEndMm > maxRollLengthMm
      ? Math.round(stripBaseEndMm - maxRollLengthMm)
      : 0;
  const canRescueRollShortageWithMargin =
    rollShortageForBaseMm > 0 && rollShortageForBaseMm <= effectiveMaxDecreaseMm;

  const applyDeltaChange = (rawDelta: number) => {
    if (!onAdjustStripHeight || isReadOnly) return;
    const clamped = Math.max(
      -effectiveMaxDecreaseMm,
      Math.min(effectiveMaxIncreaseMm, Math.round(rawDelta))
    );
    setCustomDeltaInput(String(clamped));
    onAdjustStripHeight(strip.index, clamped);
  };

  const quickPresets = [-50, -30, -20, -10, 0, 10, 20, 30, 50, 80, 100].filter(
    (val) => val >= -effectiveMaxDecreaseMm && val <= effectiveMaxIncreaseMm
  );

  const remnantZones =
    strip.remnants && strip.remnants.length > 0
      ? strip.remnants.map((r, idx) => ({
          idx,
          widthMm: r.widthMm,
          label: r.label,
          isUsableByDefault: r.widthMm >= minRemnantWidthMm,
        }))
      : strip.remnantWidthMm > 0
      ? [
          {
            idx: 0,
            widthMm: strip.remnantWidthMm,
            label: `Залишок: ${strip.remnantWidthMm} мм`,
            isUsableByDefault: strip.remnantWidthMm >= minRemnantWidthMm,
          },
        ]
      : [];

  const handleSaveToRack = async (zoneIdx: number, widthMm: number) => {
    if (!onSaveRemnantToRack || isReadOnly) return;
    try {
      const res = await onSaveRemnantToRack(widthMm, strip.heightMm);
      const assignedCode = res?.code || `#З-${Date.now().toString().slice(-4)}`;
      setRemnantDecisions((prev) => ({
        ...prev,
        [zoneIdx]: { status: 'saved', code: assignedCode },
      }));
    } catch {
      // помилка вже обробляється у батьківському компоненті
    }
  };

  const handleMarkAsScrap = (zoneIdx: number, widthMm: number) => {
    if (isReadOnly) return;
    const reason = scrapReasons[zoneIdx] || 'Замʼятий край / пошкодження полотна';
    if (onReportRemnantScrap) {
      onReportRemnantScrap(widthMm, strip.heightMm, reason);
    }
    setRemnantDecisions((prev) => ({
      ...prev,
      [zoneIdx]: { status: 'scrap', reason },
    }));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-3 sm:p-6 select-none animate-fadeIn">
      <div className="bg-slate-900 border-2 border-sky-500/80 rounded-3xl max-w-6xl w-full flex flex-col shadow-2xl overflow-hidden max-h-[95vh]">
        {/* Шапка модального вікна */}
        <div className="p-4 sm:p-5 bg-slate-950 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="p-2.5 bg-sky-600/20 border border-sky-500/40 rounded-2xl text-2xl">
              ✂️
            </span>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl font-black text-white tracking-wide">
                  РОЗПУСК СМУГИ №{strip.index}
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-sky-500/20 border border-sky-400/40 text-sky-300 font-mono text-xs font-bold">
                  Фактична витяжка: {strip.heightMm} мм
                </span>
                {currentAdjustMm !== 0 && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-mono text-xs font-black border ${
                      currentAdjustMm > 0
                        ? 'bg-emerald-950 border-emerald-500 text-emerald-300'
                        : 'bg-amber-950 border-amber-500 text-amber-300'
                    }`}
                  >
                    {currentAdjustMm > 0
                      ? `🦓 На сітку: +${currentAdjustMm} мм (база: ${baseHeightMm} мм)`
                      : `⚡ З намотки: ${currentAdjustMm} мм (база: ${baseHeightMm} мм)`}
                  </span>
                )}
                {isReadOnly && (
                  <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 font-bold text-xs">
                    🔒 Тільки перегляд (Дефіцит)
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {isReadOnly
                  ? 'Попередній перегляд схеми розпуску. Різ заблоковано до появи тканини на складі.'
                  : 'Відокремте смугу ножем від рулону, виконайте поздовжні різи та зафіксуйте залишки.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="bg-slate-900 px-4 py-2 rounded-xl border border-slate-800 text-right">
              <span className="text-[11px] text-slate-400 block">Прогрес смуги:</span>
              <span
                className={`text-base font-black font-mono ${
                  isFullyCut ? 'text-emerald-400' : 'text-sky-400'
                }`}
              >
                {cutPiecesCount} / {totalPieces} готово
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-3 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-sm font-bold transition-colors cursor-pointer"
            >
              ✕ До рулону
            </button>
          </div>
        </div>

        {/* Робоча зона смуги */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-6 flex-1 bg-slate-950/40">
          {allowStripHeightAdjust && !isReadOnly && onAdjustStripHeight && (
            <div className="bg-gradient-to-r from-slate-900 via-sky-950/40 to-amber-950/30 border-2 border-sky-500/70 rounded-2xl p-4 shadow-xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="text-xl">🦓</span>
                  <div>
                    <h3 className="text-xs font-black uppercase tracking-wider text-sky-300">
                      Підгонка висоти смуги під сітку День-Ніч / запас намотки (без погодження диспетчера)
                    </h3>
                    <p className="text-[11px] text-slate-300">
                      Дозволено на столі: збільшення під сітку до{' '}
                      <b className="text-emerald-400 font-mono">+{effectiveMaxIncreaseMm} мм</b> | зменшення за рахунок намотки до{' '}
                      <b className="text-amber-300 font-mono">−{effectiveMaxDecreaseMm} мм</b>. План і списання в 1С оновлюються автоматично.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800 font-mono text-xs">
                  <span className="text-slate-400">База:</span>
                  <b className="text-slate-200">{baseHeightMm} мм</b>
                  <span className="text-slate-600">➔</span>
                  <span className="text-slate-400">Факт:</span>
                  <b className="text-amber-300 text-sm">{strip.heightMm} мм</b>
                </div>
              </div>

              {canRescueRollShortageWithMargin && currentAdjustMm > -rollShortageForBaseMm && (
                <div className="p-2.5 bg-amber-950/70 border border-amber-500 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-amber-200">
                    ⚠️ До фізичного кінця рулону не вистачає <b>{rollShortageForBaseMm} мм</b>. Ви можете взяти їх із запасу намотки на трубу:
                  </span>
                  <button
                    type="button"
                    onClick={() => applyDeltaChange(-rollShortageForBaseMm)}
                    className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-lg text-xs cursor-pointer shadow-md"
                  >
                    🎯 Підігнати під залишок рулону (−{rollShortageForBaseMm} мм з намотки)
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  {quickPresets.map((preset) => {
                    const isSelected = currentAdjustMm === preset;
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => applyDeltaChange(preset)}
                        className={`px-2.5 py-1.5 rounded-xl font-mono text-xs font-black border transition-all cursor-pointer ${
                          isSelected
                            ? preset === 0
                              ? 'bg-sky-600 border-sky-400 text-white shadow-md'
                              : preset > 0
                              ? 'bg-emerald-600 border-emerald-400 text-white shadow-md'
                              : 'bg-amber-600 border-amber-400 text-slate-950 shadow-md'
                            : preset < 0
                            ? 'bg-slate-950 hover:bg-amber-950/60 border-amber-800/70 text-amber-300'
                            : preset > 0
                            ? 'bg-slate-950 hover:bg-emerald-950/60 border-emerald-800/70 text-emerald-300'
                            : 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-300'
                        }`}
                      >
                        {preset > 0 ? `+${preset} мм` : preset === 0 ? '0 (База)' : `${preset} мм`}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 bg-slate-950 px-3 py-1 rounded-xl border border-slate-800 text-xs">
                  <span className="text-slate-400 font-semibold">Точно (мм):</span>
                  <input
                    type="number"
                    min={-effectiveMaxDecreaseMm}
                    max={effectiveMaxIncreaseMm}
                    value={customDeltaInput}
                    onChange={(e) => setCustomDeltaInput(e.target.value)}
                    onBlur={() => applyDeltaChange(Number(customDeltaInput) || 0)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        applyDeltaChange(Number(customDeltaInput) || 0);
                      }
                    }}
                    className="w-20 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-center font-mono font-black text-amber-300 focus:outline-none focus:border-sky-400"
                  />
                  <button
                    type="button"
                    onClick={() => applyDeltaChange(Number(customDeltaInput) || 0)}
                    className="px-2.5 py-1 bg-sky-600 hover:bg-sky-500 text-white font-bold rounded-lg text-xs cursor-pointer"
                  >
                    Застосувати
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 1. Полотна виробів */}
          <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 shadow-inner space-y-3">
            <div className="text-xs font-semibold text-slate-400 flex justify-between items-center">
              <span>Схема поздовжнього розкрою (зліва направо):</span>
              <span className="font-mono text-slate-500">Ширина тканини: {rollWidthMm} мм</span>
            </div>

            {strip.pieces.length === 0 ? (
              <div className="p-5 bg-slate-900 border border-amber-500/60 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4">
                <div>
                  <span className="text-xs font-black uppercase text-amber-300 tracking-wider block">
                    ✂️ Технічна смуга / Зона обходу браку ({strip.heightMm} мм)
                  </span>
                  <p className="text-xs text-slate-300 mt-1">
                    У цій смузі немає цілих полотен замовлень. Відокремте смугу ножем та збережіть ділові залишки з кишень на стелаж нижче.
                  </p>
                </div>
                {onCompleteTechnicalStrip && (
                  <button
                    type="button"
                    disabled={isReadOnly || strip.isFullyCut}
                    onClick={() => onCompleteTechnicalStrip(strip.index)}
                    className={`px-5 py-3 rounded-xl font-black text-xs whitespace-nowrap transition-all cursor-pointer ${
                      strip.isFullyCut
                        ? 'bg-emerald-950 border border-emerald-600 text-emerald-300'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/30 active:scale-95'
                    }`}
                  >
                    {strip.isFullyCut ? '✓ Технічну смугу відрізано' : '✂️ Відокремити технічну смугу (Відрізано)'}
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {strip.pieces.map((piece, pIdx) => {
                  const isCut = piece.task.isCut;
                  const isUrgent = Boolean(piece.task.isUrgent);
                  const orderedW = piece.task.orderWidthMm || piece.widthMm;
                  const orderedH = piece.task.orderHeightMm || piece.heightMm;
                  const taskMeta = piece.task as any;
                  const canRotate = Boolean(
                    piece.task.allowRotation && !isCut && !isReadOnly && onToggleRotate
                  );
                  const marginReduced = Number(piece.marginReducedMm || 0);
                  const plisseStepMm = Number(piece.task.plisseStepMm || 0);
                  const plisseFoldsCount =
                    plisseStepMm > 0
                      ? Math.ceil(piece.heightMm / (plisseStepMm * 2) - 1e-9)
                      : Number(piece.task.plisseFoldsCount || 0);

                  return (
                    <div
                      key={piece.task.id}
                      className={`relative p-5 rounded-2xl border-2 transition-all flex flex-col justify-between gap-4 ${
                        isCut
                          ? 'bg-emerald-950/40 border-emerald-600/70'
                          : isUrgent
                          ? 'bg-red-950/40 border-red-500 shadow-xl shadow-red-950/40 ring-2 ring-red-500/60'
                          : 'bg-slate-900 border-slate-700 hover:border-sky-500 shadow-lg'
                      }`}
                    >
                      <div>
                        <div className="flex justify-between items-start gap-2 border-b border-slate-800/80 pb-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono font-black text-sky-400 text-sm block">
                                Замовлення: #{getPrimaryOrderNumber(piece.task)}
                              </span>
                              {getSecondaryBasNumber(piece.task) && (
                                <span className="text-[11px] font-mono text-slate-400">
                                  ({getSecondaryBasNumber(piece.task)})
                                </span>
                              )}
                              {isUrgent && (
                                <span className="px-2 py-0.5 rounded-md bg-red-600 text-white font-black text-[11px] animate-pulse flex items-center gap-1 shadow-md shadow-red-600/50">
                                  🔥 ТЕРМІНОВО ⚡
                                </span>
                              )}
                            </div>
                            <span className="text-xs text-slate-300 font-semibold flex items-center gap-1 mt-0.5">
                              <span>👤</span> {piece.task.customerName || 'Покупець'}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {canRotate && (
                              <button
                                type="button"
                                onClick={() => onToggleRotate && onToggleRotate(piece.task.id)}
                                className="px-2 py-1 rounded-lg bg-sky-950 border border-sky-600 hover:bg-sky-900 text-sky-300 text-xs font-bold transition-all cursor-pointer"
                                title="Повернути полотно на 90°"
                              >
                                🔄 90°
                              </button>
                            )}
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">
                              #{pIdx + 1}
                            </span>
                          </div>
                        </div>

                        <div className="mt-2.5 p-2 bg-slate-950/90 rounded-xl border border-slate-800 text-xs flex items-center justify-between">
                          <span className="text-slate-300 font-mono">
                            {taskMeta?.queueRank === 1
                              ? '🟢 Місце №1 (Крайнє ліве)'
                              : `👉 Класти після: #${taskMeta?.prevOrderNumber || 'сусіднього'}`}
                          </span>
                          {piece.task.isRotated90 && (
                            <span className="px-1.5 py-0.2 rounded bg-sky-900 text-sky-200 text-[10px] font-bold">
                              🔄 Повернуто 90°
                            </span>
                          )}
                        </div>

                        <p className="text-sm font-bold text-white mt-2 leading-snug">
                          {piece.task.productName}
                        </p>

                        <div className="mt-1 text-xs font-bold text-amber-300 font-mono">
                          🪟 Виріб (чистий): {orderedW} × {orderedH} мм
                        </div>

                        <div className="mt-2 p-3 bg-slate-950 rounded-xl border border-slate-800 space-y-1">
                          <span className="text-[10px] text-slate-400 block uppercase tracking-wider">
                            Розмір чистового різу (з намоткою / припуском):
                          </span>
                          <span className="text-2xl font-black text-white font-mono tracking-tight block">
                            {piece.widthMm} <span className="text-sky-400">×</span> {piece.heightMm}{' '}
                            <span className="text-xs text-slate-400 font-sans">мм</span>
                          </span>
                          {marginReduced > 0 && (
                            <span className="inline-block px-2 py-0.5 rounded bg-amber-950 border border-amber-600 text-amber-300 font-mono font-bold text-[10px]">
                              ⚡ Запас намотки зменшено на −{marginReduced} мм (база: {piece.baseHeightMm} мм)
                            </span>
                          )}

                          {plisseFoldsCount > 0 && (
                            <div className="mt-2 p-2.5 rounded-xl bg-emerald-950/90 border-2 border-emerald-400 flex items-center justify-between gap-2">
                              <div>
                                <span className="text-[10px] font-bold uppercase text-emerald-300 block">
                                  🪗 Відрахувати в коробці ({plisseStepMm}+{plisseStepMm} мм):
                                </span>
                                <span className="text-2xl font-black font-mono text-white">
                                  {plisseFoldsCount} складок
                                </span>
                              </div>
                              <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-emerald-600 font-mono text-xs font-black text-amber-300">
                                Ширина: {piece.widthMm} мм
                              </span>
                            </div>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isReadOnly}
                        onClick={() => !isReadOnly && onTogglePieceCut(piece.task.id)}
                        className={`w-full py-3.5 rounded-xl font-black text-sm tracking-wide transition-all shadow-md flex items-center justify-center gap-2 cursor-pointer ${
                          isReadOnly
                            ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                            : isCut
                            ? 'bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-600/50 active:scale-95'
                            : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/30 active:scale-95'
                        }`}
                      >
                        <span>{isCut ? '↩' : '✂️'}</span>
                        <span>{isCut ? 'СКАСУВАТИ ВІДМІТКУ' : 'ВІДРІЗАНО'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* 2. Відомість здачі вільних ділянок та залишків смуги */}
          {remnantZones.length > 0 && (
            <div className="bg-slate-950 p-5 rounded-2xl border border-amber-500/60 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-xl">♻️</span>
                  <div>
                    <h3 className="text-sm font-black text-white uppercase tracking-wider">
                      Відомість здачі залишків смуги №{strip.index}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Норматив ділового відходу верстата: <b className="text-amber-400">≥ {minRemnantWidthMm} мм</b>.
                    </p>
                  </div>
                </div>
                <span className="text-xs font-mono text-slate-400 bg-slate-900 px-2.5 py-1 rounded-xl border border-slate-800">
                  Зон залишку: {remnantZones.length}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {remnantZones.map((zone) => {
                  const decision = remnantDecisions[zone.idx];
                  const areaM2 = ((zone.widthMm * strip.heightMm) / 1_000_000).toFixed(3);

                  return (
                    <div
                      key={zone.idx}
                      className={`p-4 rounded-2xl border transition-all flex flex-col justify-between gap-3 ${
                        decision?.status === 'saved'
                          ? 'bg-emerald-950/40 border-emerald-600 text-emerald-200'
                          : decision?.status === 'scrap'
                          ? 'bg-rose-950/30 border-rose-600 text-rose-200'
                          : zone.isUsableByDefault
                          ? 'bg-slate-900 border-amber-500/80 shadow-md'
                          : 'bg-slate-900/60 border-slate-800 text-slate-400'
                      }`}
                    >
                      <div>
                        <div className="flex justify-between items-start">
                          <div>
                            <span className="text-[10px] uppercase font-bold tracking-wider block text-slate-400">
                              {zone.isUsableByDefault ? '🟢 Розраховано як діловий' : '⚪ Технічний відхід'}
                            </span>
                            <span className="text-xl font-mono font-black text-white mt-0.5 block">
                              {zone.widthMm} × {strip.heightMm} мм{' '}
                              <span className="text-xs text-slate-400 font-sans">({areaM2} м²)</span>
                            </span>
                          </div>

                          {decision?.status === 'saved' && (
                            <span className="px-2.5 py-1 rounded-lg bg-emerald-900 border border-emerald-500 text-emerald-200 text-xs font-mono font-bold">
                              ✓ {decision.code}
                            </span>
                          )}
                          {decision?.status === 'scrap' && (
                            <span className="px-2.5 py-1 rounded-lg bg-rose-900 border border-rose-500 text-rose-200 text-xs font-bold">
                              🗑️ Списано в брухт
                            </span>
                          )}
                        </div>

                        {zone.isUsableByDefault && !decision && (
                          <div className="mt-3 space-y-1">
                            <label className="text-[10px] text-slate-400 block font-semibold">
                              Причина списання в брухт (якщо не кладеться на стелаж):
                            </label>
                            <select
                              value={scrapReasons[zone.idx] || ''}
                              onChange={(e) =>
                                setScrapReasons((prev) => ({ ...prev, [zone.idx]: e.target.value }))
                              }
                              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2 text-xs text-white focus:outline-none"
                            >
                              <option value="Замʼятий край / пошкодження полотна">❌ Замʼятий край / деформація</option>
                              <option value="Затяжка нитки / пляма">🧵 Затяжка нитки / пляма на залишку</option>
                              <option value="Косий зріз рулону">✂️ Косий зріз рулону</option>
                              <option value="Нестандартний розмір">📦 Неліквідний обрізок</option>
                            </select>
                          </div>
                        )}
                      </div>

                      {!decision && zone.isUsableByDefault && (
                        <div className="flex items-center gap-2 pt-2 border-t border-slate-800">
                          <button
                            type="button"
                            disabled={isReadOnly}
                            onClick={() => handleSaveToRack(zone.idx, zone.widthMm)}
                            className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs transition-all shadow-md cursor-pointer active:scale-95"
                          >
                            🏷️ На стелаж (Зберегти)
                          </button>
                          <button
                            type="button"
                            disabled={isReadOnly}
                            onClick={() => handleMarkAsScrap(zone.idx, zone.widthMm)}
                            className="px-3.5 py-2 bg-slate-800 hover:bg-rose-900 text-rose-300 font-bold rounded-xl text-xs transition-all border border-slate-700 cursor-pointer"
                          >
                            🗑️ У брухт
                          </button>
                        </div>
                      )}

                      {!decision && !zone.isUsableByDefault && (
                        <div className="text-[11px] text-slate-500 italic pt-1 border-t border-slate-800">
                          Ширина менша за норматив верстата ({minRemnantWidthMm} мм). Автоматично списується як брухт.
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Нижня панель */}
        <div className="p-4 bg-slate-950 border-t border-slate-800 flex justify-between items-center">
          <span className="text-xs text-slate-400">
            {isFullyCut ? '✅ Усі вироби цієї смуги відрізано.' : 'Відмічайте кожне готове полотно після чистового різу.'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-6 py-2.5 bg-sky-600 hover:bg-sky-500 text-white font-bold rounded-xl text-xs transition-colors cursor-pointer"
          >
            До загальної карти
          </button>
        </div>
      </div>
    </div>
  );
};