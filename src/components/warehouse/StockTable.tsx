import React, { useState, useMemo } from 'react';
import type { GroupedMaterialStock } from '../../types/domain';

interface StockTableProps {
  stock: GroupedMaterialStock[];
  isLoading: boolean;
  onRefresh: () => void;
}

export const StockTable: React.FC<StockTableProps> = ({ stock, isLoading, onRefresh }) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'fabric' | 'profile' | 'hardware'>('all');
  const [warehouseFilter, setWarehouseFilter] = useState<'all' | 'production' | 'main'>('all');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const filteredStock = useMemo(() => {
    return stock.filter((item) => {
      // 1. Фільтр за категорією
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;

      // 2. Фільтр за складом
      if (warehouseFilter === 'production' && item.totalProductionStock <= 0) return false;
      if (warehouseFilter === 'main' && item.totalMainStock <= 0) return false;

      // 3. Текстовий пошук
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = item.materialName.toLowerCase().includes(q);
        const matchVariant = (item.variantName || '').toLowerCase().includes(q);
        const matchRoll = item.rolls.some((r) => r.seriesName.toLowerCase().includes(q));
        if (!matchName && !matchVariant && !matchRoll) return false;
      }

      return true;
    });
  }, [stock, categoryFilter, warehouseFilter, searchQuery]);

  return (
    <div className="space-y-4">
      {/* Панель керування, пошуку та фільтрів */}
      <div className="bg-slate-900/90 border border-slate-800 p-4 rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-xl">
        <div className="flex-1 min-w-[260px]">
          <input
            type="text"
            placeholder="🔍 Швидкий пошук (тканина, артикул, рулон #)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500"
          />
        </div>

        {/* Фільтр категорій */}
        <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
          {(['all', 'fabric', 'profile', 'hardware'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                categoryFilter === cat
                  ? 'bg-amber-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {cat === 'all' && 'Всі матеріали'}
              {cat === 'fabric' && '🧵 Тканини'}
              {cat === 'profile' && '🪚 Профілі/Труби'}
              {cat === 'hardware' && '⚙️ Фурнітура'}
            </button>
          ))}
        </div>

        {/* Фільтр складів */}
        <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
          <button
            type="button"
            onClick={() => setWarehouseFilter('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              warehouseFilter === 'all' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Всі склади
          </button>
          <button
            type="button"
            onClick={() => setWarehouseFilter('production')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              warehouseFilter === 'production' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            🏭 Цех
          </button>
          <button
            type="button"
            onClick={() => setWarehouseFilter('main')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
              warehouseFilter === 'main' ? 'bg-sky-700 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            🏢 Основний
          </button>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-sky-400 rounded-xl text-xs font-bold border border-slate-700 transition-all flex items-center gap-1.5"
        >
          <span>{isLoading ? '⏳' : '🔄'}</span>
          <span>Оновити</span>
        </button>
      </div>

      {/* Список залишків */}
      {filteredStock.length === 0 ? (
        <div className="py-20 text-center text-slate-500 text-xs bg-slate-900/40 rounded-2xl border border-slate-800">
          {isLoading ? 'Завантаження залишків з BAS...' : 'За вашим запитом матеріалів не знайдено.'}
        </div>
      ) : (
        <div className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-950/60 shadow-xl">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-900/90 text-slate-400 font-bold border-b border-slate-800">
                <th className="p-3.5">Матеріал / Характеристика</th>
                <th className="p-3.5 text-center">Категорія</th>
                <th className="p-3.5 text-center">В цеху (Виробництво)</th>
                <th className="p-3.5 text-center">Основний склад</th>
                <th className="p-3.5 text-center">Загальний баланс</th>
                <th className="p-3.5 text-right">Фізичні рулони</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredStock.map((item) => {
                const rowKey = `${item.itemId}_${item.variantId || 'novar'}`;
                const isExpanded = !!expandedKeys[rowKey];
                const totalStock = Number((item.totalProductionStock + item.totalMainStock).toFixed(3));
                const hasRolls = item.rolls && item.rolls.length > 0;

                return (
                  <React.Fragment key={rowKey}>
                    <tr
                      className={`hover:bg-slate-900/60 transition-colors ${
                        isExpanded ? 'bg-slate-900/40' : ''
                      }`}
                    >
                      <td className="p-3.5">
                        <div className="flex items-center gap-2">
                          {hasRolls && (
                            <button
                              type="button"
                              onClick={() => toggleExpand(rowKey)}
                              className="w-5 h-5 rounded bg-slate-800 hover:bg-slate-700 text-sky-400 font-black flex items-center justify-center text-xs"
                            >
                              {isExpanded ? '▼' : '▶'}
                            </button>
                          )}
                          <div>
                            <span className="font-bold text-white text-sm block">
                              {item.materialName}
                            </span>
                            {item.variantName && (
                              <span className="text-[11px] text-amber-400 font-mono">
                                Арт: {item.variantName}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="p-3.5 text-center">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                            item.category === 'fabric'
                              ? 'bg-indigo-950 text-indigo-300 border border-indigo-800'
                              : item.category === 'profile'
                              ? 'bg-cyan-950 text-cyan-300 border border-cyan-800'
                              : 'bg-slate-800 text-slate-300'
                          }`}
                        >
                          {item.category === 'fabric'
                            ? 'Тканина'
                            : item.category === 'profile'
                            ? 'Профіль'
                            : 'Фурнітура'}
                        </span>
                      </td>

                      <td className="p-3.5 text-center font-mono font-bold text-emerald-400">
                        {item.totalProductionStock} {item.unit}
                      </td>

                      <td className="p-3.5 text-center font-mono text-slate-300">
                        {item.totalMainStock} {item.unit}
                      </td>

                      <td className="p-3.5 text-center font-mono font-black text-amber-300">
                        {totalStock} {item.unit}
                      </td>

                      <td className="p-3.5 text-right font-mono">
                        {hasRolls ? (
                          <button
                            type="button"
                            onClick={() => toggleExpand(rowKey)}
                            className="px-2.5 py-1 rounded-lg bg-sky-950/70 border border-sky-800 hover:border-sky-600 text-sky-300 text-xs font-bold"
                          >
                            🧵 {item.rolls.length} рул. {isExpanded ? '▲' : '▼'}
                          </button>
                        ) : (
                          <span className="text-slate-600 text-[11px]">—</span>
                        )}
                      </td>
                    </tr>

                    {/* Розгорнутий список рулонів тканини */}
                    {isExpanded && hasRolls && (
                      <tr className="bg-slate-950/90">
                        <td colSpan={6} className="p-3 pl-10 border-b border-slate-800">
                          <div className="bg-slate-900/90 border border-sky-900/60 rounded-xl p-3 space-y-2">
                            <span className="text-[11px] font-bold uppercase text-sky-400 tracking-wider block">
                              Фізичні рулони на залишку ({item.rolls.length} шт):
                            </span>
                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                              {item.rolls.map((roll, rIdx) => (
                                <div
                                  key={roll.seriesId || rIdx}
                                  className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex justify-between items-center text-xs"
                                >
                                  <div>
                                    <span className="font-mono font-bold text-amber-400 block">
                                      #{roll.seriesName}
                                    </span>
                                    <span className="text-[10px] text-slate-400 block mt-0.5">
                                      {roll.warehouse || 'Склад не вказано'}
                                    </span>
                                  </div>
                                  <div className="text-right font-mono">
                                    <span className="text-white font-black text-sm block">
                                      {roll.quantity} {roll.unit}
                                    </span>
                                    <span className="text-[10px] text-sky-300 font-bold block">
                                      Ширина: {roll.widthMm > 0 ? `${roll.widthMm} мм` : 'Не вказана'}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};