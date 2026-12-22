import React, { useState, useEffect } from 'react';

export type DefectStrategy = 'bypass' | 'extend' | 'defect_strip';

export interface PendingDefectData {
  id?: string; // Якщо є id — це редагування існуючого дефекту
  stripIndex: number;
  xMm: number;
  absoluteYMm?: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  reason: string;
  isFullWidth: boolean;
  strategy: DefectStrategy;
  excessHeightMm?: number;
}

interface DefectModalProps {
  pendingDefect: PendingDefectData | null;
  rollWidthMm: number;
  trimLeft: number;
  trimRight: number;
  maxAllowedExtensionMm?: number;
  onChange: (updated: PendingDefectData) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export const DefectModal: React.FC<DefectModalProps> = ({
  pendingDefect,
  rollWidthMm,
  trimLeft,
  trimRight,
  maxAllowedExtensionMm = 400,
  onChange,
  onClose,
  onConfirm,
}) => {
  if (!pendingDefect) return null;

  const usableW = rollWidthMm - trimLeft - trimRight;
  const excess = pendingDefect.excessHeightMm ?? 0;
  const isEditing = Boolean(pendingDefect.id);

  const [selectedStrategy, setSelectedStrategy] = useState<DefectStrategy>(
    pendingDefect.strategy || (pendingDefect.isFullWidth ? 'defect_strip' : 'bypass')
  );

  useEffect(() => {
    if (pendingDefect.strategy) {
      setSelectedStrategy(pendingDefect.strategy);
    }
  }, [pendingDefect.strategy]);

  const handleSelectStrategy = (strat: DefectStrategy) => {
    setSelectedStrategy(strat);
    onChange({
      ...pendingDefect,
      strategy: strat,
      isFullWidth: strat === 'defect_strip' && pendingDefect.widthMm >= usableW * 0.8,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4 select-none animate-fadeIn">
      <div className="bg-slate-900 border-2 border-red-500/80 rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
        <div className="flex justify-between items-center border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <span className="text-xl">📍</span>
            <h3 className="text-base font-black text-white">
              {isEditing
                ? `Редагування браку в смузі №${pendingDefect.stripIndex}`
                : `Фіксація браку в смузі №${pendingDefect.stripIndex}`}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Геометричні параметри */}
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="text-slate-400 block mb-1 font-semibold">Відступ зліва (X, мм):</label>
            <input
              type="number"
              value={pendingDefect.xMm}
              onChange={(e) =>
                onChange({ ...pendingDefect, xMm: Number(e.target.value) || 0 })
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2 font-mono text-white focus:outline-none focus:border-red-500"
            />
          </div>

          <div>
            <label className="text-slate-400 block mb-1 font-semibold">Відступ від різу (Y, мм):</label>
            <input
              type="number"
              value={pendingDefect.yMm}
              onChange={(e) =>
                onChange({ ...pendingDefect, yMm: Number(e.target.value) || 0 })
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2 font-mono text-white focus:outline-none focus:border-red-500"
            />
          </div>

          <div>
            <label className="text-slate-400 block mb-1 font-semibold">Ширина браку (W, мм):</label>
            <input
              type="number"
              value={pendingDefect.widthMm}
              onChange={(e) =>
                onChange({ ...pendingDefect, widthMm: Number(e.target.value) || 10 })
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2 font-mono text-white focus:outline-none focus:border-red-500"
            />
          </div>

          <div>
            <label className="text-slate-400 block mb-1 font-semibold">Довжина браку (H, мм):</label>
            <input
              type="number"
              value={pendingDefect.heightMm}
              onChange={(e) =>
                onChange({ ...pendingDefect, heightMm: Number(e.target.value) || 10 })
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2 font-mono text-white focus:outline-none focus:border-red-500"
            />
          </div>
        </div>

        {/* 3 ТЕХНОЛОГІЧНІ СЦЕНАРІЇ */}
        <div className="space-y-2 pt-1 border-t border-slate-800">
          <label className="text-xs font-bold text-slate-300 block">
            Оберіть сценарій проходження дефекту:
          </label>

          <div className="grid grid-cols-1 gap-2">
            {/* Сценарій 1 */}
            <button
              type="button"
              onClick={() => handleSelectStrategy('bypass')}
              className={`p-3 rounded-xl border text-left text-xs transition-all flex items-start justify-between gap-2 cursor-pointer ${
                selectedStrategy === 'bypass'
                  ? 'bg-sky-950/60 border-sky-500 text-white shadow-md'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
              }`}
            >
              <div>
                <span className="font-bold block text-sky-300">1. 🔄 Обійти дефект (Створити кишені на смугах)</span>
                <span className="text-[10px] text-slate-400 mt-0.5 block leading-tight">
                  Деталі розсуваються вліво та вправо від браку. Деталі, що не вміщаються в кишені, летять у Буфер. Довжина рулону не збільшується.
                </span>
              </div>
              <span className="text-xs font-mono font-bold">{selectedStrategy === 'bypass' ? '✓' : ''}</span>
            </button>

            {/* Сценарій 2 */}
            <button
              type="button"
              onClick={() => handleSelectStrategy('extend')}
              className={`p-3 rounded-xl border text-left text-xs transition-all flex items-start justify-between gap-2 cursor-pointer ${
                selectedStrategy === 'extend'
                  ? 'bg-amber-950/60 border-amber-500 text-white shadow-md'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
              }`}
            >
              <div>
                <span className="font-bold block text-amber-300">
                  2. 📏 Додати до висоти смуги ({excess > 0 ? `+${excess} мм` : 'Невелике подовження'})
                </span>
                <span className="text-[10px] text-slate-400 mt-0.5 block leading-tight">
                  Подовжує смугу на всю висоту дефекту з утворенням сходинки підрізки.
                  {excess > maxAllowedExtensionMm && (
                    <span className="text-amber-400 font-bold block mt-0.5">
                      ⚠️️ Перевищує ліміт столу ({excess} &gt; {maxAllowedExtensionMm} мм) — зафіксує відхилення в BAS.
                    </span>
                  )}
                </span>
              </div>
              <span className="text-xs font-mono font-bold">{selectedStrategy === 'extend' ? '✓' : ''}</span>
            </button>

            {/* Сценарій 3 */}
            <button
              type="button"
              onClick={() => handleSelectStrategy('defect_strip')}
              className={`p-3 rounded-xl border text-left text-xs transition-all flex items-start justify-between gap-2 cursor-pointer ${
                selectedStrategy === 'defect_strip'
                  ? 'bg-rose-950/60 border-rose-500 text-white shadow-md'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700'
              }`}
            >
              <div>
                <span className="font-bold block text-rose-300">
                  3. ✂️ Смуга дефекту з робочими кишенями (Технічний різ)
                </span>
                <span className="text-[10px] text-slate-400 mt-0.5 block leading-tight">
                  Створює смугу ДО браку, окрему смугу ДЕФЕКТУ ({pendingDefect.heightMm} мм) з кишенями по боках та продовжує розкрій ПІСЛЯ браку.
                </span>
              </div>
              <span className="text-xs font-mono font-bold">{selectedStrategy === 'defect_strip' ? '✓' : ''}</span>
            </button>
          </div>
        </div>

        {/* Причина браку */}
        <div className="pt-1">
          <label className="text-xs text-slate-400 block mb-1 font-semibold">Причина браку:</label>
          <select
            value={pendingDefect.reason}
            onChange={(e) => onChange({ ...pendingDefect, reason: e.target.value })}
            className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-red-500 cursor-pointer"
          >
            <option value="Пляма / затяжка на тканині">❌ Пляма / затяжка нитки (фабричний дефект)</option>
            <option value="Заводський брак рулону">🧵 Заводський брак рулону (нерівний кант / смуга)</option>
            <option value="Пошкоджений край рулону">✂️ Пошкоджений край рулону</option>
            <option value="Технологічний зріз">🔄 Технологічний зріз початку/кінця</option>
          </select>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold cursor-pointer"
          >
            Скасувати
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="px-5 py-2 bg-red-600 hover:bg-red-500 text-white rounded-xl text-xs font-black shadow-lg shadow-red-600/30 transition-all cursor-pointer active:scale-95"
          >
            {isEditing ? 'Зберегти зміни' : 'Зафіксувати брак'}
          </button>
        </div>
      </div>
    </div>
  );
};