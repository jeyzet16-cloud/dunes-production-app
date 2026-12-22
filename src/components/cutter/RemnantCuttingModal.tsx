import React, { useState, useMemo, useEffect } from 'react';
import type { FabricCutTaskItem } from '../../types/domain';
import type { RemnantItem } from '../../types/remnant';

interface RemnantCuttingModalProps {
  isOpen: boolean;
  remnant: RemnantItem | null;
  availableTasks: FabricCutTaskItem[];
  initialSelectedTaskIds?: string[];
  minRemnantWidthMm: number;
  allowZebraAdjust?: boolean;
  maxStripIncreaseMm?: number;
  maxStripDecreaseMm?: number;
  onClose: () => void;
  onConfirmCutFromRemnant: (payload: {
    remnant: RemnantItem;
    selectedTasks: Array<{
      task: FabricCutTaskItem;
      effectiveHeightMm: number;
    }>;
    remainingWidthMm: number;
    remainingHeightMm: number;
    disposeRemaining: boolean;
  }) => Promise<void>;
}

export const RemnantCuttingModal: React.FC<RemnantCuttingModalProps> = ({
  isOpen,
  remnant,
  availableTasks,
  initialSelectedTaskIds = [],
  minRemnantWidthMm = 100,
  allowZebraAdjust = false,
  maxStripIncreaseMm = 150,
  maxStripDecreaseMm = 50,
  onClose,
  onConfirmCutFromRemnant,
}) => {
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [zebraAdjustMm, setZebraAdjustMm] = useState<number>(0);
  const [disposeRemaining, setDisposeRemaining] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  const remnantWidthMm = remnant?.widthMm ?? 0;
  const remnantHeightMm = remnant?.heightMm ?? 0;

  // Усі непорізані деталі цієї тканини, які потенційно можуть поміститися в обрізок
  const candidateTasks = useMemo(() => {
    if (!remnant) return [];
    const maxAllowedH = remnant.heightMm + (allowZebraAdjust ? maxStripDecreaseMm : 0);
    return availableTasks.filter(
      (t) =>
        !t.isCut &&
        !Boolean((t as any).isSubmittedToBas) &&
        t.cutWidthMm <= remnant.widthMm &&
        t.cutHeightMm <= maxAllowedH
    );
  }, [remnant, availableTasks, allowZebraAdjust, maxStripDecreaseMm]);

  useEffect(() => {
    if (!isOpen || !remnant) return;
    setZebraAdjustMm(0);

    // Автоматично набираємо деталі по ширині обрізка, починаючи з запропонованих
    const autoPicked: string[] = [];
    let usedW = 0;

    const prioritized = [
      ...candidateTasks.filter((t) => initialSelectedTaskIds.includes(t.id)),
      ...candidateTasks.filter((t) => !initialSelectedTaskIds.includes(t.id)),
    ];

    for (const t of prioritized) {
      const gap = autoPicked.length > 0 ? 10 : 0;
      if (usedW + gap + t.cutWidthMm <= remnant.widthMm && t.cutHeightMm <= remnant.heightMm) {
        autoPicked.push(t.id);
        usedW += gap + t.cutWidthMm;
      }
    }

    setSelectedTaskIds(autoPicked);
  }, [isOpen, remnant?.id, candidateTasks, initialSelectedTaskIds]);

  const selectedTasks = useMemo(
    () => candidateTasks.filter((t) => selectedTaskIds.includes(t.id)),
    [candidateTasks, selectedTaskIds]
  );

  const totalUsedWidthMm = selectedTasks.reduce(
    (sum, t, idx) => sum + t.cutWidthMm + (idx > 0 ? 10 : 0),
    0
  );

  const maxPieceHeightMm =
    selectedTasks.length > 0
      ? Math.max(...selectedTasks.map((t) => Math.max(150, t.cutHeightMm + zebraAdjustMm)))
      : 0;

  const remainingWidthMm = Math.max(
    0,
    remnantWidthMm - totalUsedWidthMm - (selectedTasks.length > 0 ? 10 : 0)
  );
  const remainingHeightMm = remnantHeightMm;

  const widthFits = totalUsedWidthMm <= remnantWidthMm;
  const heightFits = maxPieceHeightMm <= remnantHeightMm;
  const isAllValid = selectedTasks.length > 0 && widthFits && heightFits;
  const isRemainingUsable = remainingWidthMm >= minRemnantWidthMm;

  useEffect(() => {
    setDisposeRemaining(!isRemainingUsable);
  }, [isRemainingUsable, remainingWidthMm]);

  // Перевірка на відкриття виконується СТРОГО ПІСЛЯ всіх хуків React
  if (!isOpen || !remnant) return null;

  const toggleTask = (taskId: string) => {
    setSelectedTaskIds((prev) =>
      prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]
    );
  };

  const handleConfirm = async () => {
    if (!isAllValid || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onConfirmCutFromRemnant({
        remnant,
        selectedTasks: selectedTasks.map((t) => ({
          task: t,
          effectiveHeightMm: Math.max(150, t.cutHeightMm + zebraAdjustMm),
        })),
        remainingWidthMm: disposeRemaining ? 0 : remainingWidthMm,
        remainingHeightMm,
        disposeRemaining: disposeRemaining || remainingWidthMm < minRemnantWidthMm,
      });
      onClose();
    } catch (err: any) {
      alert(`Помилка розкрою залишку: ${err.message || err}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4 select-none animate-fadeIn">
      <div className="bg-slate-900 border-2 border-amber-500 rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Шапка */}
        <div className="p-4 sm:p-5 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="p-2.5 bg-amber-500/20 border border-amber-500/40 rounded-2xl text-2xl">
              ♻️
            </span>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg font-black text-white">
                  Розкрій ділового залишку {remnant.code}
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-300 font-mono text-xs font-black">
                  Габарити обрізка: {remnant.widthMm} × {remnant.heightMm} мм
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Тканина: <b className="text-sky-400">{remnant.materialName}</b> | Оберіть одну або декілька деталей для розміщення на цьому шматку тканини.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-xs font-bold cursor-pointer"
          >
            ✕ Закрити
          </button>
        </div>

        {/* Тіло модалки */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1 bg-slate-950/40">
          {/* 1. Візуальна схема розміщення деталей на залишку */}
          <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-300">
                📐 Візуальна розкладка на обрізку ({remnant.widthMm} × {remnant.heightMm} мм):
              </span>
              <div className="font-mono flex items-center gap-3">
                <span className="text-slate-400">
                  Зайнято по ширині:{' '}
                  <b className={widthFits ? 'text-emerald-400' : 'text-rose-400'}>
                    {totalUsedWidthMm} / {remnant.widthMm} мм
                  </b>
                </span>
                <span className="text-slate-600">|</span>
                <span className="text-slate-400">
                  Залишок ширини:{' '}
                  <b className={isRemainingUsable ? 'text-amber-300' : 'text-slate-400'}>
                    {remainingWidthMm} мм {isRemainingUsable ? '(Діловий)' : '(Брухт)'}
                  </b>
                </span>
              </div>
            </div>

            {/* Графічна смуга залишку */}
            <div className="w-full h-40 bg-slate-900 rounded-2xl border-2 border-amber-500/60 relative flex overflow-hidden p-2 gap-1.5">
              {selectedTasks.map((t) => {
                const widthPct = Math.min(100, Math.max(12, (t.cutWidthMm / remnant.widthMm) * 100));
                const effH = Math.max(150, t.cutHeightMm + zebraAdjustMm);
                const heightPct = Math.min(100, Math.max(35, (effH / remnant.heightMm) * 100));
                const plisseStep = Number(t.plisseStepMm || 0);
                const plisseFolds =
                  plisseStep > 0
                    ? Math.ceil(effH / (plisseStep * 2) - 1e-9)
                    : Number(t.plisseFoldsCount || 0);

                return (
                  <div
                    key={t.id}
                    style={{ width: `${widthPct}%`, height: `${heightPct}%` }}
                    className={`rounded-xl border-2 p-2.5 flex flex-col justify-between transition-all ${
                      effH <= remnant.heightMm
                        ? 'bg-sky-950/80 border-sky-400 text-white'
                        : 'bg-rose-950/90 border-rose-500 text-rose-200'
                    }`}
                  >
                    <div>
                      <div className="font-mono font-black text-xs text-sky-300 truncate">
                        #{t.customerOrderNumber || t.orderNumber}
                      </div>
                      <div className="text-[10px] text-slate-300 truncate">{t.customerName}</div>
                    </div>
                    <div className="font-mono font-black text-sm text-amber-300">
                      ✂️ {t.cutWidthMm} × {effH} мм
                      {plisseFolds > 0 && (
                        <span className="block text-[11px] text-emerald-300 mt-0.5">
                          🪗 Відрахувати: {plisseFolds} скл. ({plisseStep}+{plisseStep})
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}

              {remainingWidthMm > 0 && widthFits && (
                <div
                  style={{ width: `${Math.max(10, (remainingWidthMm / remnant.widthMm) * 100)}%` }}
                  className={`h-full rounded-xl border border-dashed flex flex-col items-center justify-center p-2 text-center ${
                    isRemainingUsable
                      ? 'bg-amber-950/25 border-amber-500/70 text-amber-300'
                      : 'bg-rose-950/20 border-rose-500/50 text-rose-300'
                  }`}
                >
                  <span className="text-[10px] uppercase font-bold">
                    {isRemainingUsable ? '♻️ Залишок обрізка' : '🗑️ Тех. відхід'}
                  </span>
                  <span className="font-mono font-black text-xs mt-0.5">
                    {remainingWidthMm} × {remnant.heightMm} мм
                  </span>
                </div>
              )}
            </div>

            {!widthFits && (
              <div className="p-2.5 bg-rose-950/80 border border-rose-500 rounded-xl text-xs text-rose-200 font-bold">
                🛑 Сумарна ширина обраних деталей ({totalUsedWidthMm} мм) перевищує ширину обрізка ({remnant.widthMm} мм)! Зніміть зайву деталь.
              </div>
            )}

            {!heightFits && (
              <div className="p-2.5 bg-rose-950/80 border border-rose-500 rounded-xl text-xs text-rose-200 font-bold">
                🛑 Висота деталі ({maxPieceHeightMm} мм) перевищує довжину обрізка ({remnant.heightMm} мм)! Зменшіть запас намотки нижче.
              </div>
            )}
          </div>

          {/* 2. Підгонка по сітці День-Ніч / запасу намотки на обрізку */}
          {allowZebraAdjust && (
            <div className="bg-slate-900 border border-sky-500/50 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <span className="font-black text-sky-300 uppercase block">
                  🦓 Корекція висоти на обрізку (під сітку День-Ніч / запас намотки):
                </span>
                <span className="text-[11px] text-slate-400">
                  Дозволено від −{maxStripDecreaseMm} мм (з намотки) до +{maxStripIncreaseMm} мм (на сітку)
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[-50, -30, -20, 0, 20, 40, 60]
                  .filter((v) => v >= -maxStripDecreaseMm && v <= maxStripIncreaseMm)
                  .map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setZebraAdjustMm(preset)}
                      className={`px-2.5 py-1 rounded-lg font-mono font-bold text-xs border cursor-pointer ${
                        zebraAdjustMm === preset
                          ? 'bg-sky-600 border-sky-400 text-white'
                          : 'bg-slate-950 border-slate-700 text-slate-300'
                      }`}
                    >
                      {preset > 0 ? `+${preset}` : preset} мм
                    </button>
                  ))}
              </div>
            </div>
          )}

          {/* 3. Вибір деталей для розміщення на обрізку */}
          <div className="space-y-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-400 block">
              Деталі замовлень, які підходять під цей обрізок ({candidateTasks.length} шт):
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {candidateTasks.map((t) => {
                const isChecked = selectedTaskIds.includes(t.id);
                const effH = Math.max(150, t.cutHeightMm + zebraAdjustMm);
                const plisseStep = Number(t.plisseStepMm || 0);
                const plisseFolds =
                  plisseStep > 0
                    ? Math.ceil(effH / (plisseStep * 2) - 1e-9)
                    : Number(t.plisseFoldsCount || 0);

                return (
                  <label
                    key={t.id}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-3 cursor-pointer transition-all ${
                      isChecked
                        ? 'bg-sky-950/50 border-sky-500 text-white shadow-md'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleTask(t.id)}
                        className="w-4 h-4 rounded text-sky-500 bg-slate-950 border-slate-700"
                      />
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-black text-sky-400 text-xs">
                            #{t.customerOrderNumber || t.orderNumber}
                          </span>
                          <span className="text-xs font-bold text-white">({t.customerName})</span>
                        </div>
                        <div className="text-[11px] text-slate-400">{t.productName}</div>
                      </div>
                    </div>

                    <div className="text-right font-mono bg-slate-950 px-2.5 py-1 rounded-lg border border-slate-800">
                      <span className="font-black text-xs text-amber-300 block">
                        {t.cutWidthMm} × {effH} мм
                      </span>
                      {plisseFolds > 0 && (
                        <span className="text-[10px] font-black text-emerald-400 block">
                          🪗 {plisseFolds} скл. ({plisseStep}+{plisseStep})
                        </span>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          {/* 4. Доля залишку після різу */}
          <div className="p-3.5 bg-slate-900 rounded-2xl border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <span className="font-bold text-white block">
                Доля решти обрізка після вирізання ({remainingWidthMm} × {remnant.heightMm} мм):
              </span>
              <span className="text-[11px] text-slate-400">
                Норматив ділового залишку столу: ≥ {minRemnantWidthMm} мм
              </span>
            </div>

            <div className="flex items-center gap-2">
              {isRemainingUsable && (
                <button
                  type="button"
                  onClick={() => setDisposeRemaining(false)}
                  className={`px-3 py-1.5 rounded-xl font-bold text-xs border cursor-pointer ${
                    !disposeRemaining
                      ? 'bg-emerald-600 border-emerald-400 text-white'
                      : 'bg-slate-950 border-slate-700 text-slate-400'
                  }`}
                >
                  ♻️ Залишити {remainingWidthMm}×{remnant.heightMm} мм на стелажі
                </button>
              )}
              <button
                type="button"
                onClick={() => setDisposeRemaining(true)}
                className={`px-3 py-1.5 rounded-xl font-bold text-xs border cursor-pointer ${
                  disposeRemaining
                    ? 'bg-rose-600 border-rose-400 text-white'
                    : 'bg-slate-950 border-slate-700 text-slate-400'
                }`}
              >
                🗑️ Списати обрізок повністю (решта в брухт)
              </button>
            </div>
          </div>
        </div>

        {/* Футер */}
        <div className="p-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-400">
            Метраж з основного рулону <b className="text-emerald-400">НЕ списується</b> (використано запас стелажа).
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
            >
              Скасувати
            </button>
            <button
              type="button"
              disabled={!isAllValid || isSubmitting}
              onClick={handleConfirm}
              className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-black rounded-xl text-xs shadow-lg shadow-emerald-600/30 cursor-pointer active:scale-95"
            >
              {isSubmitting
                ? '⏳ Проведення в BAS...'
                : `✂️ Вирізати зі стелажа (${selectedTasks.length} шт) ➔ У пачку під стіл`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};