import React, { useState } from 'react';
import type { CatalogItem } from '../../../types/domain';
import { parseFabricFromVariant } from '../../../utils/fabricParser';

interface SandboxTabProps {
  catalogItems: CatalogItem[];
}

export const SandboxTab: React.FC<SandboxTabProps> = ({ catalogItems }) => {
  const [inputVariant, setInputVariant] = useState('Горіх ВН 23 ВН-2 0,33 1,25 Праве');
  const [productName, setProductName] = useState('ДеньНіч Mini');

  const result = parseFabricFromVariant(inputVariant, productName, catalogItems);

  return (
    <div className="space-y-6">
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-6">
        <h2 className="text-lg font-bold text-slate-100 mb-1 flex items-center gap-2">
          🧪 Тестова пісочниця розкрою (Sandbox)
        </h2>
        <p className="text-sm text-slate-400 mb-6">
          Введіть рядок характеристики, щоб перевірити пріоритет точної назви тканини та розрахований розкрій.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
          <div>
            <label className="text-xs text-slate-400 block mb-1">Рядок варіанта із замовлення BAS:</label>
            <input
              type="text"
              value={inputVariant}
              onChange={(e) => setInputVariant(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-sm text-amber-300 font-mono"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">Назва виробу (Номенклатура):</label>
            <input
              type="text"
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 text-sm text-slate-200"
            />
          </div>
        </div>

        {/* Результат */}
        {result ? (
          <div className="bg-slate-950 border border-emerald-500/30 rounded-xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <div className="text-xs text-slate-400 uppercase tracking-wider">Розпізнана тканина (Колір):</div>
              <div className="text-base font-bold text-emerald-400 mt-1">{result.fabricName}</div>
            </div>

            <div>
              <div className="text-xs text-slate-400 uppercase tracking-wider">Розмір виробу:</div>
              <div className="text-sm font-semibold text-slate-200 mt-1">
                {result.orderWidthM} м × {result.orderHeightM} м
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-400 uppercase tracking-wider">Розмір розкрою (з намоткою):</div>
              <div className="text-sm font-semibold text-amber-400 mt-1">
                {result.cutWidthM} м × {result.cutHeightM} м
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-slate-950 border border-rose-500/30 rounded-xl p-4 text-rose-400 text-sm">
            ❌ Не вдалося розпізнати розміри або тканину з цього рядка.
          </div>
        )}
      </div>
    </div>
  );
};