import React from 'react';

export interface FilterBarProps {
  search: string;
  onSearchChange: (value: string) => void;
  statusFilter: string;
  onStatusChange: (status: string) => void;
  viewMode: 'table' | 'grid';
  onViewModeChange: (mode: 'table' | 'grid') => void;
  totalCount: number;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  search,
  onSearchChange,
  statusFilter,
  onStatusChange,
  viewMode,
  onViewModeChange,
  totalCount,
}) => {
  return (
    <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-4 bg-slate-800/80 p-4 rounded-xl border border-slate-700/80 shadow-lg">
      <div className="flex flex-1 items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <input
            type="text"
            placeholder="Пошук за №, назвою, тканиною..."
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-3 pr-4 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => onStatusChange(e.target.value)}
          className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-200 focus:outline-none cursor-pointer"
        >
          <option value="all">Усі статуси</option>
          <option value="Нове">Нове</option>
          <option value="В роботі">В роботі</option>
          <option value="В розкрої">В розкрої</option>
          <option value="В збірці">В збірці</option>
          <option value="Готово">Готово</option>
        </select>
      </div>

      <div className="flex items-center justify-between sm:justify-end gap-4">
        <span className="text-xs text-slate-400 font-medium">
          Знайдено: <b className="text-sky-400">{totalCount}</b>
        </span>

        <div className="flex items-center bg-slate-900 p-1 rounded-lg border border-slate-700">
          <button
            onClick={() => onViewModeChange('table')}
            className={`px-3 py-1 rounded text-xs font-semibold transition-colors ${
              viewMode === 'table' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Таблиця
          </button>
          <button
            onClick={() => onViewModeChange('grid')}
            className={`px-3 py-1 rounded text-xs font-semibold transition-colors ${
              viewMode === 'grid' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Картки
          </button>
        </div>
      </div>
    </div>
  );
};