import React, { useState, useEffect } from 'react';
import type { RemnantItem } from '../../types/remnant';
import {
  getAllRemnants,
  syncRemnantsFromBas,
  applyRemnantUsageInBas,
} from '../../utils/remnantsManager';

interface RemnantsRackModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentMaterialFilter?: string;
}

export const RemnantsRackModal: React.FC<RemnantsRackModalProps> = ({
  isOpen,
  onClose,
  currentMaterialFilter,
}) => {
  const [remnants, setRemnants] = useState<RemnantItem[]>(getAllRemnants);
  const [isLoading, setIsLoading] = useState(false);
  const [filterType, setFilterType] = useState<'all' | 'active' | 'used'>('active');

  const loadRemnants = async () => {
    setIsLoading(true);
    try {
      const fresh = await syncRemnantsFromBas();
      setRemnants(fresh);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadRemnants();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const filtered = remnants.filter((r) => {
    if (filterType === 'active' && r.isUsed) return false;
    if (filterType === 'used' && !r.isUsed) return false;
    if (currentMaterialFilter) {
      const cleanFilter = currentMaterialFilter.toLowerCase().trim();
      const cleanMat = r.materialName.toLowerCase().trim();
      if (!cleanMat.includes(cleanFilter) && !cleanFilter.includes(cleanMat)) {
        return false;
      }
    }
    return true;
  });

  const handleDelete = async (id: string) => {
    if (confirm('Списати цей діловий залишок у брухт у базі BAF?')) {
      try {
        await applyRemnantUsageInBas(id, 99999);
        await loadRemnants();
      } catch (err: any) {
        alert(`Помилка списання в BAF: ${err.message || err}`);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4 animate-fadeIn select-none">
      <div className="bg-slate-900 border-2 border-amber-500/70 rounded-3xl max-w-4xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Шапка стелажа */}
        <div className="p-5 bg-slate-950 border-b border-slate-800 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <span className="p-2.5 bg-amber-500/20 text-amber-400 rounded-2xl text-2xl">
              ♻️
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-black text-white tracking-wide">
                  Стелаж ділових залишків (База BAF)
                </h2>
                {isLoading && (
                  <span className="text-xs text-amber-400 animate-pulse font-mono font-bold">
                    🔄 Оновлення з 1С...
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Облік корисних відрізків полотен у метрах. Доступні для розкрою на всіх столах цеху.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 transition-colors cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Фільтри */}
        <div className="p-4 bg-slate-900/80 border-b border-slate-800 flex flex-wrap justify-between items-center gap-3">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setFilterType('active')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                filterType === 'active'
                  ? 'bg-amber-600 text-white shadow-md'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              В наявності ({remnants.filter((r) => !r.isUsed).length})
            </button>
            <button
              onClick={() => setFilterType('used')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                filterType === 'used'
                  ? 'bg-amber-600 text-white shadow-md'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              Використані ({remnants.filter((r) => r.isUsed).length})
            </button>
            <button
              onClick={() => setFilterType('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                filterType === 'all'
                  ? 'bg-amber-600 text-white shadow-md'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              Всі ({remnants.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            {currentMaterialFilter && (
              <span className="text-xs bg-slate-950 border border-slate-700 px-3 py-1 rounded-xl text-sky-400 font-mono">
                Фільтр: {currentMaterialFilter}
              </span>
            )}
            <button
              onClick={loadRemnants}
              disabled={isLoading}
              className="px-3 py-1 bg-slate-800 hover:bg-slate-750 text-slate-300 rounded-xl text-xs font-semibold transition-colors cursor-pointer"
            >
              🔄 Оновити
            </button>
          </div>
        </div>

        {/* Список карток залишків */}
        <div className="p-5 overflow-y-auto space-y-3 flex-1 bg-slate-950/40">
          {filtered.length === 0 ? (
            <div className="py-16 text-center text-slate-500 text-xs">
              {isLoading ? 'Завантаження залишків з BAF...' : 'Залишків на стелажі за цим фільтром немає.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {filtered.map((r) => {
                const widthM = (r.widthMm / 1000).toFixed(3);
                const heightM = (r.heightMm / 1000).toFixed(3);
                const areaM2 = ((r.widthMm * r.heightMm) / 1_000_000).toFixed(3);

                return (
                  <div
                    key={r.id}
                    className={`p-4 rounded-2xl border transition-all flex flex-col justify-between gap-3 ${
                      r.isUsed
                        ? 'bg-slate-950/40 border-slate-800/80 opacity-50'
                        : 'bg-slate-900 border-amber-500/40 hover:border-amber-400 shadow-md'
                    }`}
                  >
                    <div>
                      <div className="flex justify-between items-start">
                        <span className="font-mono font-black text-amber-400 text-sm">
                          {r.code}
                        </span>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full font-bold uppercase ${
                            r.isUsed
                              ? 'bg-slate-800 text-slate-400'
                              : 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                          }`}
                        >
                          {r.isUsed ? 'Використано' : 'На стелажі'}
                        </span>
                      </div>

                      <h4 className="text-sm font-bold text-white mt-1">{r.materialName}</h4>
                      <p className="text-xs text-slate-400 mt-0.5">{r.location}</p>

                      <div className="mt-3 bg-slate-950 p-2.5 rounded-xl border border-slate-800 flex items-baseline justify-between">
                        <div>
                          <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                            Розмір (верстат / рулетка):
                          </span>
                          <span className="text-xl font-black text-amber-300 font-mono">
                            {r.widthMm} <span className="text-slate-500">×</span> {r.heightMm}{' '}
                            <span className="text-xs text-slate-400 font-sans">мм</span>
                          </span>
                        </div>

                        <div className="text-right">
                          <span className="text-[10px] text-slate-400 uppercase font-semibold block">
                            В обліку BAF:
                          </span>
                          <span className="text-xs font-bold text-sky-400 font-mono">
                            {widthM}м × {heightM}м ({areaM2} м²)
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-between items-center pt-2 border-t border-slate-800 text-xs">
                      <span className="text-[11px] text-slate-500 font-mono">
                        {new Date(r.createdAt).toLocaleDateString('uk-UA')}
                      </span>

                      {!r.isUsed && (
                        <button
                          onClick={() => handleDelete(r.id)}
                          className="text-red-400 hover:text-red-300 font-bold px-2 py-1 rounded hover:bg-red-950/50 transition-colors cursor-pointer"
                        >
                          Списати в брухт
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Нижня панель */}
        <div className="p-4 bg-slate-950 border-t border-slate-800 flex justify-end">
          <button
            onClick={onClose}
            className="px-6 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl text-xs transition-colors cursor-pointer"
          >
            Закрити
          </button>
        </div>
      </div>
    </div>
  );
};