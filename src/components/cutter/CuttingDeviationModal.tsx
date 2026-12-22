import React, { useState } from 'react';
import type { CuttingDeviationReason } from '../../types/domain';

interface CuttingDeviationModalProps {
  isOpen: boolean;
  onClose: () => void;
  deviationMeters: number;
  reasons: CuttingDeviationReason[];
  onConfirm: (reason: CuttingDeviationReason, comment: string) => void;
}

export const CuttingDeviationModal: React.FC<CuttingDeviationModalProps> = ({
  isOpen,
  onClose,
  deviationMeters,
  reasons,
  onConfirm,
}) => {
  const [selectedReasonId, setSelectedReasonId] = useState<string>(reasons[0]?.id || '');
  const [comment, setComment] = useState('');

  if (!isOpen) return null;

  const activeReason = reasons.find((r) => r.id === selectedReasonId) || reasons[0];
  const isRequiresDispatcher = activeReason?.approvalType === 'requires_dispatcher';

  const handleConfirm = () => {
    if (!activeReason) return;
    onConfirm(activeReason, comment.trim());
    setComment('');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 animate-fadeIn select-none">
      <div className="bg-slate-900 border-2 border-amber-500/80 rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">⚖️</span>
            <div>
              <h3 className="text-base font-black text-white">Фіксація відхилення метражу</h3>
              <p className="text-xs text-amber-400 font-mono font-bold">
                Перевитрата понад план: +{deviationMeters.toFixed(2)} м
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800"
          >
            ✕
          </button>
        </div>

        <div className="space-y-3">
          <label className="text-xs font-bold text-slate-300 block">
            Оберіть причину збільшення списання:
          </label>

          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {reasons.map((r) => {
              const isSelected = r.id === selectedReasonId;
              const isAuto = r.approvalType === 'auto';

              return (
                <div
                  key={r.id}
                  onClick={() => setSelectedReasonId(r.id)}
                  className={`p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'bg-amber-950/60 border-amber-500 text-white shadow-md'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-sm">{isAuto ? '⚡' : '🔒'}</span>
                    <span className="text-xs font-semibold">{r.name}</span>
                  </div>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold whitespace-nowrap ${
                      isAuto
                        ? 'bg-sky-950 text-sky-300 border border-sky-800'
                        : 'bg-rose-950 text-rose-300 border border-rose-800'
                    }`}
                  >
                    {isAuto ? 'Авто' : 'Диспетчер'}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Попередження про блокування */}
          {isRequiresDispatcher && (
            <div className="p-3 bg-rose-950/60 border border-rose-600/80 rounded-xl text-xs text-rose-200 flex items-center gap-2">
              <span className="text-lg">⏳</span>
              <span>
                Ця причина вимагає погодження диспетчера. Стіл розкрою буде призупинено до відповіді.
              </span>
            </div>
          )}

          <div>
            <label className="text-xs text-slate-400 block mb-1">
              Коментар майстра (необов&apos;язково):
            </label>
            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Деталі (номер рулону, характер браку)..."
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold cursor-pointer"
          >
            Скасувати
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className={`px-5 py-2 font-black rounded-xl text-xs shadow-lg transition-all cursor-pointer ${
              isRequiresDispatcher
                ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-600/30'
                : 'bg-amber-600 hover:bg-amber-500 text-slate-950 shadow-amber-600/30'
            }`}
          >
            {isRequiresDispatcher ? 'Надіслати запит диспетчеру' : 'Зафіксувати відхилення'}
          </button>
        </div>
      </div>
    </div>
  );
};