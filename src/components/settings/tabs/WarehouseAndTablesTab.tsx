import React, { useState, useMemo } from 'react';
import { Table1DRollFormulaConfigPanel } from './Table1DRollFormulaConfigPanel';
import { Table2DPlisseConfigPanel } from './Table2DPlisseConfigPanel';
import type {
  TechnologySettings,
  AssemblyTableMode,
  CatalogGroup,
  CatalogItem,
  DeficitControlConfig,
  DeficitControlMode,
} from '../../../types/domain';
import { TablePackagingConfigPanel } from './TablePackagingConfigPanel';

interface WarehouseAndTablesTabProps {
  settings: TechnologySettings;
  warehouses: string[];
  catalogGroups?: CatalogGroup[];
  catalogItems?: CatalogItem[];
  onUpdateSettings: (updater: (prev: TechnologySettings) => TechnologySettings) => void;
}

export const WarehouseAndTablesTab: React.FC<WarehouseAndTablesTabProps> = ({
  settings,
  warehouses,
  catalogGroups = [],
  catalogItems = [],
  onUpdateSettings,
}) => {
  const [newTableName, setNewTableName] = useState('');
  const [newTableIs2D, setNewTableIs2D] = useState(false);
  const [newTableIs1DProfile, setNewTableIs1DProfile] = useState(false);
  const [newTableIs1DRoll, setNewTableIs1DRoll] = useState(false);
  const [newTableIsIntermediate, setNewTableIsIntermediate] = useState(false);
  const [newTableAcceptsRepair, setNewTableAcceptsRepair] = useState(false);
  const [newTableIsAssembly, setNewTableIsAssembly] = useState(false);
  const [newTableAssemblyMode, setNewTableAssemblyMode] =
    useState<AssemblyTableMode>('sequential');
  const [newTableHasPackaging, setNewTableHasPackaging] = useState(false);

  const [deficitFolderSearch, setDeficitFolderSearch] = useState('');
  const [deficitItemSearch, setDeficitItemSearch] = useState('');
  const [deficitItemFolderFilter, setDeficitItemFolderFilter] = useState('');

  const deficitControl: DeficitControlConfig = settings.deficitControl || {
    mode: 'all',
    folderIds: [],
    itemIds: [],
  };

  const folderPathMap = useMemo(() => {
    const byId = new Map<string, CatalogGroup>();
    catalogGroups.forEach((g) => byId.set(g.id, g));
    const map = new Map<string, string>();
    const resolvePath = (id: string, depth = 0): string => {
      if (map.has(id)) return map.get(id)!;
      const g = byId.get(id);
      if (!g) return '';
      if (g.path) {
        map.set(id, g.path);
        return g.path;
      }
      if (g.parent_id && byId.has(g.parent_id) && depth < 10) {
        const parentPath = resolvePath(g.parent_id, depth + 1);
        const full = parentPath ? `${parentPath} / ${g.name}` : g.name;
        map.set(id, full);
        return full;
      }
      map.set(id, g.name);
      return g.name;
    };
    catalogGroups.forEach((g) => resolvePath(g.id));
    return map;
  }, [catalogGroups]);

  const sortedDeficitFolders = useMemo(() => {
    const q = deficitFolderSearch.trim().toLowerCase();
    return [...catalogGroups]
      .map((g) => ({ ...g, fullPath: folderPathMap.get(g.id) || g.name }))
      .filter((g) => !q || g.fullPath.toLowerCase().includes(q) || g.name.toLowerCase().includes(q))
      .sort((a, b) => a.fullPath.localeCompare(b.fullPath, 'uk'));
  }, [catalogGroups, folderPathMap, deficitFolderSearch]);

  const filteredDeficitItems = useMemo(() => {
    const q = deficitItemSearch.trim().toLowerCase();
    return catalogItems
      .filter((item) => {
        if (deficitItemFolderFilter && item.group_id !== deficitItemFolderFilter) return false;
        if (!q) return true;
        return (
          (item.name || '').toLowerCase().includes(q) ||
          (item.code || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'uk'));
  }, [catalogItems, deficitItemSearch, deficitItemFolderFilter]);

  const updateDeficitControl = (updater: (cur: DeficitControlConfig) => DeficitControlConfig) => {
    onUpdateSettings((prev) => {
      const cur: DeficitControlConfig = prev.deficitControl || {
        mode: 'all',
        folderIds: [],
        itemIds: [],
      };
      return {
        ...prev,
        deficitControl: updater(cur),
      };
    });
  };

  const setDeficitMode = (mode: DeficitControlMode) => {
    updateDeficitControl((cur) => ({ ...cur, mode }));
  };

  const toggleDeficitFolder = (folderId: string) => {
    updateDeficitControl((cur) => {
      const exists = cur.folderIds.includes(folderId);
      return {
        ...cur,
        folderIds: exists
          ? cur.folderIds.filter((id) => id !== folderId)
          : [...cur.folderIds, folderId],
      };
    });
  };

  const toggleDeficitItem = (itemId: string) => {
    updateDeficitControl((cur) => {
      const exists = cur.itemIds.includes(itemId);
      return {
        ...cur,
        itemIds: exists
          ? cur.itemIds.filter((id) => id !== itemId)
          : [...cur.itemIds, itemId],
      };
    });
  };

  const handleAddTable = () => {
    if (!newTableName.trim()) return;
    const newId = `table-${Date.now()}`;

    onUpdateSettings((prev) => ({
      ...prev,
      cuttingTables: [
        ...prev.cuttingTables,
        {
          id: newId,
          name: newTableName.trim(),
          folderIds: [],
          defaultRollWidthMm: 2000,
          isActive: true,
          is2dCutting: newTableIs2D,
          isZebraTable: false,
          isPlisse2dTable: false,
          plissePleatStepMm: 20,
          plisseRoundingMode: 'ceil',
          allowRotation: false,
          heightMarginMm: prev.defaultHeightMarginMm ?? 150,
          widthMarginMm: prev.defaultWidthMarginMm ?? 0,
          is1dProfileCutting: newTableIs1DProfile,
          cutting1dAlgorithm: 'linear',
          queueExecutionMode: 'strict_queue',
          defaultBarLengthMm: 6000,
          sawBladeThicknessMm: prev.sawBladeThicknessMm ?? 3,
          minRemnantLengthMm: prev.minRemnantLengthMm ?? 1000,
          is1dRollCutting: newTableIs1DRoll,
          isIntermediateTable: newTableIsIntermediate,
          acceptsRepairDisassembly: newTableAcceptsRepair,
          isAssemblyTable: newTableIsAssembly,
          assemblyMode: newTableAssemblyMode,
          hasPackaging: newTableHasPackaging,
          packagingMode: 'standard',
          standardPackagingMarginMm: 100,
          maxStripIncreaseMm: 150,
          maxStripDecreaseMm: 50,
          edgeTrimMm: prev.edgeTrimMm ?? 10,
          maxHeightDifferenceMm: prev.maxHeightDifferenceMm ?? 300,
          minRemnantWidthMm: prev.minRemnantWidthMm ?? 100,
          maxRemnantWidthMm: prev.maxRemnantWidthMm ?? 400,
          maxAutoDeviationMeters: 1.0,
        },
      ],
    }));
    setNewTableName('');
  };

  const handleDeleteTable = (id: string) => {
    if (settings.cuttingTables.length <= 1) return;
    onUpdateSettings((prev) => ({
      ...prev,
      cuttingTables: prev.cuttingTables.filter((t) => t.id !== id),
    }));
  };

  const updateTableQueueMode = (
    tableId: string,
    mode: 'optimize' | 'strict_queue',
    sync1DAlgorithm = false
  ) => {
    onUpdateSettings((prev) => ({
      ...prev,
      cuttingTables: prev.cuttingTables.map((t) => {
        if (t.id !== tableId) return t;
        return {
          ...t,
          queueExecutionMode: mode,
          ...(sync1DAlgorithm
            ? { cutting1dAlgorithm: mode === 'optimize' ? 'optimal' : 'linear' }
            : {}),
        };
      }),
    }));
  };

  const toggleTableFlag = (
    tableId: string,
    field:
      | 'is2dCutting'
      | 'isZebraTable'
      | 'isPlisse2dTable'
      | 'allowRotation'
      | 'is1dProfileCutting'
      | 'is1dRollCutting'
      | 'isIntermediateTable'
      | 'acceptsRepairDisassembly'
      | 'isAssemblyTable'
      | 'hasPackaging'
  ) => {
    onUpdateSettings((prev) => ({
      ...prev,
      cuttingTables: prev.cuttingTables.map((t) =>
        t.id === tableId ? { ...t, [field]: !Boolean(t[field]) } : t
      ),
    }));
  };

  const updateTableAssemblyMode = (tableId: string, mode: AssemblyTableMode) => {
    onUpdateSettings((prev) => ({
      ...prev,
      cuttingTables: prev.cuttingTables.map((t) =>
        t.id === tableId ? { ...t, assemblyMode: mode } : t
      ),
    }));
  };

  const updateTableParam = (
    tableId: string,
    field:
      | 'edgeTrimMm'
      | 'maxHeightDifferenceMm'
      | 'minRemnantWidthMm'
      | 'maxRemnantWidthMm'
      | 'defaultRollWidthMm'
      | 'maxDefectExtensionMm'
      | 'maxAutoDeviationMeters'
      | 'maxStripIncreaseMm'
      | 'maxStripDecreaseMm'
      | 'heightMarginMm'
      | 'widthMarginMm'
      | 'defaultBarLengthMm'
      | 'sawBladeThicknessMm'
      | 'minRemnantLengthMm'
      | 'standardPackagingMarginMm',
    value: number
  ) => {
    onUpdateSettings((prev) => ({
      ...prev,
      cuttingTables: prev.cuttingTables.map((t) =>
        t.id === tableId ? { ...t, [field]: value } : t
      ),
    }));
  };

  return (
    <div className="space-y-6 select-none">
      {/* 1. Блок налаштування складів BAS */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
        <div>
          <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
            <span>🏭</span> Складська маршрутизація (BAS)
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Склади з довідника BAS для автоматичної підстановки в документи виробництва («Списати з» та «Одержувач»).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-amber-300 block">
              1. Склад цеху (Точка списання сировини та матеріалів):
            </label>
            <select
              value={settings.productionWarehouse || ''}
              onChange={(e) =>
                onUpdateSettings((prev) => ({ ...prev, productionWarehouse: e.target.value }))
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-amber-300 font-semibold focus:outline-none cursor-pointer"
            >
              <option value="">-- Оберіть склад --</option>
              {warehouses.map((wh) => (
                <option key={`prod-${wh}`} value={wh}>
                  {wh}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-bold text-emerald-400 block">
              2. Склад готової продукції (Одержувач випуску):
            </label>
            <select
              value={settings.finishedGoodsWarehouse || ''}
              onChange={(e) =>
                onUpdateSettings((prev) => ({ ...prev, finishedGoodsWarehouse: e.target.value }))
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-emerald-300 font-semibold focus:outline-none cursor-pointer"
            >
              <option value="">-- Оберіть склад --</option>
              {warehouses.map((wh) => (
                <option key={`fg-${wh}`} value={wh}>
                  {wh}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 1.5. Контроль дефіциту матеріалів по папках та номенклатурі BAS */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
              <span>🛡️</span> Контроль дефіциту матеріалів (папки та номенклатура BAS)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Визначає, які папки або конкретні позиції з довідника BAS враховуються при перевірці дефіциту, запуску пачок і перенесенні в «Дефіцит / Пауза». Неконтрольовані позиції відображаються як довідкові (ІНФО) і не блокують запуск.
            </p>
          </div>
          {deficitControl.mode !== 'all' &&
            (deficitControl.folderIds.length > 0 || deficitControl.itemIds.length > 0) && (
              <button
                type="button"
                onClick={() =>
                  updateDeficitControl((cur) => ({ ...cur, folderIds: [], itemIds: [] }))
                }
                className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-rose-950 border border-slate-700 text-slate-300 hover:text-rose-200 text-xs font-bold cursor-pointer"
              >
                ✕ Очистити вибір ({deficitControl.folderIds.length + deficitControl.itemIds.length})
              </button>
            )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {(
            [
              {
                id: 'all',
                icon: '🌐',
                title: 'Усі матеріали',
                desc: 'Перевіряється вся номенклатура специфікації (тканини, профілі, фурнітура)',
              },
              {
                id: 'selected_only',
                icon: '✅',
                title: 'Тільки обрані папки / позиції',
                desc: 'Дефіцит рахується лише по обраних папках (із підпапками) та окремій номенклатурі',
              },
              {
                id: 'exclude_selected',
                icon: '🚫',
                title: 'Усі, крім ігнорованих',
                desc: 'Перевіряються всі матеріали, окрім обраних папок/позицій (напр., дрібна фурнітура)',
              },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setDeficitMode(opt.id)}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                deficitControl.mode === opt.id
                  ? opt.id === 'exclude_selected'
                    ? 'bg-amber-950/60 border-amber-400 text-amber-100 shadow'
                    : 'bg-sky-950/70 border-sky-400 text-sky-100 shadow'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              <div className="font-bold text-xs flex items-center gap-1.5">
                <span>{opt.icon}</span>
                <span>{opt.title}</span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1 leading-snug">{opt.desc}</p>
            </button>
          ))}
        </div>

        {deficitControl.mode !== 'all' && (
          <div className="space-y-3 pt-1">
            {/* Вибрані теги папок і номенклатури */}
            {(deficitControl.folderIds.length > 0 || deficitControl.itemIds.length > 0) && (
              <div className="flex flex-wrap gap-1.5 p-2.5 rounded-xl bg-slate-950 border border-slate-800">
                {deficitControl.folderIds.map((fId) => (
                  <span
                    key={`sel-f-${fId}`}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                      deficitControl.mode === 'exclude_selected'
                        ? 'bg-amber-950/70 border-amber-600/70 text-amber-200'
                        : 'bg-sky-950/70 border-sky-600/70 text-sky-200'
                    }`}
                  >
                    <span>📁 {folderPathMap.get(fId) || fId}</span>
                    <button
                      type="button"
                      onClick={() => toggleDeficitFolder(fId)}
                      className="hover:text-white cursor-pointer"
                      title="Прибрати папку"
                    >
                      ✕
                    </button>
                  </span>
                ))}
                {deficitControl.itemIds.map((itemId) => {
                  const found = catalogItems.find((c) => c.id === itemId);
                  return (
                    <span
                      key={`sel-i-${itemId}`}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                        deficitControl.mode === 'exclude_selected'
                          ? 'bg-rose-950/70 border-rose-600/70 text-rose-200'
                          : 'bg-emerald-950/70 border-emerald-600/70 text-emerald-200'
                      }`}
                    >
                      <span>📦 {found?.name || itemId}</span>
                      <button
                        type="button"
                        onClick={() => toggleDeficitItem(itemId)}
                        className="hover:text-white cursor-pointer"
                        title="Прибрати позицію"
                      >
                        ✕
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* 1. Папки номенклатури BAS */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-sky-300">
                    📁 Папки номенклатури BAS ({deficitControl.folderIds.length} обрано)
                  </span>
                  <span className="text-[10px] text-slate-500">Включає всі підпапки</span>
                </div>
                <input
                  type="text"
                  value={deficitFolderSearch}
                  onChange={(e) => setDeficitFolderSearch(e.target.value)}
                  placeholder="🔍 Пошук папки BAS..."
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                />
                <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                  {sortedDeficitFolders.length === 0 ? (
                    <div className="text-xs text-slate-500 py-4 text-center">
                      Папки BAS не знайдені (натисніть «Оновити каталог»)
                    </div>
                  ) : (
                    sortedDeficitFolders.map((folder) => {
                      const checked = deficitControl.folderIds.includes(folder.id);
                      return (
                        <label
                          key={folder.id}
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                            checked
                              ? deficitControl.mode === 'exclude_selected'
                                ? 'bg-amber-950/50 border-amber-500/70 text-amber-100'
                                : 'bg-sky-950/50 border-sky-500/70 text-sky-100'
                              : 'bg-slate-900/60 border-slate-800/80 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDeficitFolder(folder.id)}
                            className="w-4 h-4 rounded bg-slate-950 border-slate-700 accent-sky-500 shrink-0 cursor-pointer"
                          />
                          <span className="truncate" title={folder.fullPath}>
                            {folder.fullPath}
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              {/* 2. Конкретна номенклатура BAS */}
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-300">
                    📦 Окрема номенклатура BAS ({deficitControl.itemIds.length} обрано)
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Знайдено: {filteredDeficitItems.length}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={deficitItemSearch}
                    onChange={(e) => setDeficitItemSearch(e.target.value)}
                    placeholder="🔍 Назва або код номенклатури..."
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                  <select
                    value={deficitItemFolderFilter}
                    onChange={(e) => setDeficitItemFolderFilter(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none cursor-pointer"
                  >
                    <option value="">Усі папки BAS</option>
                    {sortedDeficitFolders.map((f) => (
                      <option key={`filt-${f.id}`} value={f.id}>
                        {f.fullPath}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                  {filteredDeficitItems.length === 0 ? (
                    <div className="text-xs text-slate-500 py-4 text-center">
                      Позицій не знайдено
                    </div>
                  ) : (
                    <>
                      {filteredDeficitItems.slice(0, 80).map((item) => {
                        const checked = deficitControl.itemIds.includes(item.id);
                        const folderLabel = folderPathMap.get(item.group_id);
                        return (
                          <label
                            key={item.id}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                              checked
                                ? deficitControl.mode === 'exclude_selected'
                                  ? 'bg-rose-950/50 border-rose-500/70 text-rose-100'
                                  : 'bg-emerald-950/50 border-emerald-500/70 text-emerald-100'
                                : 'bg-slate-900/60 border-slate-800/80 text-slate-300 hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleDeficitItem(item.id)}
                                className="w-4 h-4 rounded bg-slate-950 border-slate-700 accent-emerald-500 shrink-0 cursor-pointer"
                              />
                              <span className="truncate font-medium">{item.name}</span>
                            </div>
                            {folderLabel && (
                              <span className="text-[10px] text-slate-500 truncate max-w-[140px] shrink-0">
                                {folderLabel}
                              </span>
                            )}
                          </label>
                        );
                      })}
                      {filteredDeficitItems.length > 80 && (
                        <div className="text-[10px] text-slate-500 text-center py-1">
                          Показано перші 80 із {filteredDeficitItems.length} — скористайтесь пошуком або фільтром папки
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 2. Картки Робочих Столів */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 shadow-xl space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
            <span>🏢</span> Робочі місця (Столи) та режими їхньої роботи
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Режим кожного столу (2D, Плісе, 1D-Профіль, 1D-Рулони, Проміжний етап, Паралельна або Послідовна Збірка, Пакування) налаштовується виключно тут.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          {settings.cuttingTables.map((table) => {
            const is2D = Boolean(table.is2dCutting);
            const isZebra = Boolean(table.isZebraTable);
            const isPlisse2D = Boolean(table.isPlisse2dTable);
            const allowRot = Boolean(table.allowRotation);
            const is1DProfile = Boolean(table.is1dProfileCutting);
            const is1DRoll = Boolean(table.is1dRollCutting);
            const isIntermediate = Boolean(table.isIntermediateTable);
            const hasRepair = Boolean(table.acceptsRepairDisassembly);
            const hasAssembly = Boolean(table.isAssemblyTable);
            const assemblyMode: AssemblyTableMode = table.assemblyMode || 'sequential';
            const hasPack = Boolean(table.hasPackaging);

            return (
              <div
                key={table.id}
                className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-3 shadow-lg"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h3 className="font-black text-white text-sm">{table.name}</h3>
                    <span className="text-[10px] text-slate-500 font-mono">({table.id})</span>
                  </div>
                  {settings.cuttingTables.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteTable(table.id)}
                      className="text-xs text-rose-400 hover:text-rose-300 cursor-pointer px-2 py-0.5 rounded hover:bg-rose-950/40"
                    >
                      Видалити
                    </button>
                  )}
                </div>

                {/* Панель тумблерів-модулів столу */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => toggleTableFlag(table.id, 'is2dCutting')}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                      is2D
                        ? 'bg-sky-950 border-sky-400 text-sky-200 shadow'
                        : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <span>{is2D ? '✓' : '+'}</span>
                    <span>✂️ 2D-Розкрій</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleTableFlag(table.id, 'is1dProfileCutting')}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                      is1DProfile
                        ? 'bg-cyan-950 border-cyan-400 text-cyan-200 shadow'
                        : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <span>{is1DProfile ? '✓' : '+'}</span>
                    <span>📐 1D-Профіль</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleTableFlag(table.id, 'is1dRollCutting')}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                      is1DRoll
                        ? 'bg-teal-950 border-teal-400 text-teal-200 shadow'
                        : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <span>{is1DRoll ? '✓' : '+'}</span>
                    <span>🎞️ 1D-Рулони</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleTableFlag(table.id, 'isIntermediateTable')}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                      isIntermediate
                        ? 'bg-indigo-950 border-indigo-400 text-indigo-200 shadow'
                        : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <span>{isIntermediate ? '✓' : '+'}</span>
                    <span>⚙️ Проміжний етап</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleTableFlag(table.id, 'isAssemblyTable')}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                      hasAssembly
                        ? 'bg-emerald-950 border-emerald-400 text-emerald-200 shadow'
                        : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <span>{hasAssembly ? '✓' : '+'}</span>
                    <span>🛠️ Збірка</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleTableFlag(table.id, 'acceptsRepairDisassembly')}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                      hasRepair
                        ? 'bg-amber-950 border-amber-400 text-amber-200 shadow'
                        : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <span>{hasRepair ? '✓' : '+'}</span>
                    <span>🔧 Ремонт / Дефектовка</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleTableFlag(table.id, 'hasPackaging')}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                      hasPack
                        ? 'bg-purple-950 border-purple-400 text-purple-200 shadow'
                        : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    <span>{hasPack ? '✓' : '+'}</span>
                    <span>📦 Пакування</span>
                  </button>
                </div>

                {/* МОДУЛЬ 2D-РОЗКРОЮ */}
                {is2D && (
                  <div className="p-3 rounded-xl bg-slate-900/90 border border-sky-500/40 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-sky-300">✂️ Параметри 2D-Розкрою на столі:</span>
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex items-center gap-1.5 cursor-pointer text-amber-200">
                          <input
                            type="checkbox"
                            checked={isZebra}
                            onChange={() => toggleTableFlag(table.id, 'isZebraTable')}
                            className="w-3.5 h-3.5 rounded text-amber-500 bg-slate-950 border-slate-700 cursor-pointer"
                          />
                          <span className="font-bold">🦓 День-Ніч (H×2)</span>
                        </label>

                        <label className="flex items-center gap-1.5 cursor-pointer text-emerald-300">
                          <input
                            type="checkbox"
                            checked={isPlisse2D}
                            onChange={() => toggleTableFlag(table.id, 'isPlisse2dTable')}
                            className="w-3.5 h-3.5 rounded text-emerald-500 bg-slate-950 border-slate-700 cursor-pointer"
                          />
                          <span className="font-bold">🪗 Плісе (Складки S+S)</span>
                        </label>

                        <label className="flex items-center gap-1.5 cursor-pointer text-sky-200">
                          <input
                            type="checkbox"
                            checked={allowRot}
                            onChange={() => toggleTableFlag(table.id, 'allowRotation')}
                            className="w-3.5 h-3.5 rounded text-sky-500 bg-slate-950 border-slate-700 cursor-pointer"
                          />
                          <span className="font-bold">🔄 Дозволити 90°</span>
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="bg-slate-950 p-2 rounded-lg border border-amber-700/60">
                        <span className="text-amber-300 text-[10px] font-bold block">
                          Намотка / Припуск H (мм):
                        </span>
                        <input
                          type="number"
                          value={
                            table.heightMarginMm ??
                            (isPlisse2D
                              ? 350
                              : isZebra
                              ? 200
                              : settings.defaultHeightMarginMm ?? 150)
                          }
                          onChange={(e) =>
                            updateTableParam(table.id, 'heightMarginMm', Number(e.target.value))
                          }
                          className="w-full bg-slate-900 border border-amber-600/60 rounded px-1.5 py-0.5 text-right text-amber-300 font-mono font-bold"
                        />
                      </div>

                      <div className="bg-slate-950 p-2 rounded-lg border border-slate-800">
                        <span className="text-slate-400 text-[10px] block">
                          Припуск ширини (мм):
                        </span>
                        <input
                          type="number"
                          value={table.widthMarginMm ?? settings.defaultWidthMarginMm ?? 0}
                          onChange={(e) =>
                            updateTableParam(table.id, 'widthMarginMm', Number(e.target.value))
                          }
                          className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-right text-slate-200 font-mono font-bold"
                        />
                      </div>

                      <div className="bg-slate-950 p-2 rounded-lg border border-slate-800">
                        <span className="text-slate-400 text-[10px] block">Ширина столу (мм):</span>
                        <input
                          type="number"
                          value={table.defaultRollWidthMm}
                          onChange={(e) =>
                            updateTableParam(table.id, 'defaultRollWidthMm', Number(e.target.value))
                          }
                          className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-right text-sky-300 font-mono font-bold"
                        />
                      </div>

                      <div className="bg-slate-950 p-2 rounded-lg border border-slate-800">
                        <span className="text-emerald-400 text-[10px] font-bold block">
                          Авто-ліміт браку (м):
                        </span>
                        <input
                          type="number"
                          step="0.1"
                          value={table.maxAutoDeviationMeters ?? 1.0}
                          onChange={(e) =>
                            updateTableParam(
                              table.id,
                              'maxAutoDeviationMeters',
                              Number(e.target.value)
                            )
                          }
                          className="w-full bg-slate-900 border border-emerald-700/60 rounded px-1.5 py-0.5 text-right text-emerald-300 font-mono font-bold"
                        />
                      </div>
                    </div>

                    {isPlisse2D && (
                      <Table2DPlisseConfigPanel
                        table={table}
                        catalogGroups={catalogGroups}
                        catalogItems={catalogItems}
                        onUpdateTable={(patch) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            cuttingTables: prev.cuttingTables.map((t) =>
                              t.id === table.id ? { ...t, ...patch } : t
                            ),
                          }))
                        }
                      />
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                      <span className="text-xs font-bold text-slate-300">
                        Порядок розкладання деталей на столі:
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateTableQueueMode(table.id, 'optimize')}
                          className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                            table.queueExecutionMode === 'optimize'
                              ? 'bg-sky-950 border-sky-400 text-sky-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                          }`}
                        >
                          🧩 Оптимізація
                        </button>
                        <button
                          type="button"
                          onClick={() => updateTableQueueMode(table.id, 'strict_queue')}
                          className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                            table.queueExecutionMode !== 'optimize'
                              ? 'bg-amber-950 border-amber-400 text-amber-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                          }`}
                        >
                          📏 Суворо по черзі
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* МОДУЛЬ 1D-ПРОФІЛЮ */}
                {is1DProfile && (
                  <div className="p-3 rounded-xl bg-slate-900/90 border border-cyan-500/40 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-cyan-300">📐 Режим 1D-Профілю на столі:</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateTableQueueMode(table.id, 'optimize', true)}
                          className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                            table.queueExecutionMode === 'optimize'
                              ? 'bg-cyan-950 border-cyan-400 text-cyan-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                          }`}
                        >
                          🧩 Оптимальний
                        </button>
                        <button
                          type="button"
                          onClick={() => updateTableQueueMode(table.id, 'strict_queue', true)}
                          className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                            table.queueExecutionMode !== 'optimize'
                              ? 'bg-teal-950 border-teal-400 text-teal-200'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                          }`}
                        >
                          📏 Лінійний (по черзі)
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="bg-slate-950 p-2 rounded-lg border border-slate-800">
                        <span className="text-slate-400 text-[10px] block">Базовий хлист (мм):</span>
                        <input
                          type="number"
                          value={table.defaultBarLengthMm ?? 6000}
                          onChange={(e) =>
                            updateTableParam(table.id, 'defaultBarLengthMm', Number(e.target.value))
                          }
                          className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-right text-cyan-300 font-mono font-bold"
                        />
                      </div>
                      <div className="bg-slate-950 p-2 rounded-lg border border-slate-800">
                        <span className="text-slate-400 text-[10px] block">Диск пили (мм):</span>
                        <input
                          type="number"
                          value={table.sawBladeThicknessMm ?? settings.sawBladeThicknessMm ?? 3}
                          onChange={(e) =>
                            updateTableParam(
                              table.id,
                              'sawBladeThicknessMm',
                              Number(e.target.value)
                            )
                          }
                          className="w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-right text-slate-200 font-mono"
                        />
                      </div>
                      <div className="bg-slate-950 p-2 rounded-lg border border-amber-700/60">
                        <span className="text-amber-300 text-[10px] font-bold block">
                          Межа брухту (мм):
                        </span>
                        <input
                          type="number"
                          value={table.minRemnantLengthMm ?? settings.minRemnantLengthMm ?? 1000}
                          onChange={(e) =>
                            updateTableParam(table.id, 'minRemnantLengthMm', Number(e.target.value))
                          }
                          className="w-full bg-slate-900 border border-amber-600/60 rounded px-1.5 py-0.5 text-right text-amber-300 font-mono font-bold"
                        />
                      </div>
                      <div className="bg-slate-950 p-2 rounded-lg border border-emerald-700/60">
                        <span className="text-emerald-300 text-[10px] font-bold block">
                          Авто-ліміт браку (м):
                        </span>
                        <input
                          type="number"
                          step="0.1"
                          value={table.maxAutoDeviationMeters ?? 1.0}
                          onChange={(e) =>
                            updateTableParam(
                              table.id,
                              'maxAutoDeviationMeters',
                              Number(e.target.value)
                            )
                          }
                          className="w-full bg-slate-900 border border-emerald-600/60 rounded px-1.5 py-0.5 text-right text-emerald-300 font-mono font-bold"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* МОДУЛЬ 1D-РУЛОНІВ ТА КОНСТРУКТОР EXCEL-ФОРМУЛ СМУГ */}
                {is1DRoll && (
                  <div className="space-y-2.5">
                    <div className="p-3 rounded-xl bg-slate-900/90 border border-teal-500/40 space-y-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-teal-300">🎞️ Режим 1D-Рулонів на столі:</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => updateTableQueueMode(table.id, 'strict_queue', true)}
                            className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                              table.queueExecutionMode !== 'optimize'
                                ? 'bg-teal-950 border-teal-400 text-teal-200'
                                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                            }`}
                          >
                            📏 Суворо по черзі
                          </button>
                          <button
                            type="button"
                            onClick={() => updateTableQueueMode(table.id, 'optimize', true)}
                            className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                              table.queueExecutionMode === 'optimize'
                                ? 'bg-cyan-950 border-cyan-400 text-cyan-200'
                                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                            }`}
                          >
                            🧩 Оптимізація
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="bg-slate-950 p-2 rounded-lg border border-slate-800">
                          <span className="text-teal-300 text-[10px] font-bold block">
                            🎞️ Межа брухту / діловий відрізок (мм):
                          </span>
                          <input
                            type="number"
                            value={table.minRemnantLengthMm ?? settings.minRemnantLengthMm ?? 1000}
                            onChange={(e) =>
                              updateTableParam(table.id, 'minRemnantLengthMm', Number(e.target.value))
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-right text-teal-300 font-mono font-bold"
                          />
                        </div>
                        <div className="bg-slate-950 p-2 rounded-lg border border-slate-800">
                          <span className="text-emerald-300 text-[10px] font-bold block">
                            Авто-ліміт браку (м):
                          </span>
                          <input
                            type="number"
                            step="0.1"
                            value={table.maxAutoDeviationMeters ?? 1.0}
                            onChange={(e) =>
                              updateTableParam(
                                table.id,
                                'maxAutoDeviationMeters',
                                Number(e.target.value)
                              )
                            }
                            className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-right text-emerald-300 font-mono font-bold"
                          />
                        </div>
                      </div>
                    </div>

                    <Table1DRollFormulaConfigPanel
                      table={table}
                      catalogGroups={catalogGroups}
                      catalogItems={catalogItems}
                      onUpdateTable={(patch) =>
                        onUpdateSettings((prev) => ({
                          ...prev,
                          cuttingTables: prev.cuttingTables.map((t) =>
                            t.id === table.id ? { ...t, ...patch } : t
                          ),
                        }))
                      }
                    />
                  </div>
                )}

                {/* МОДУЛЬ ПРОМІЖНОГО ЕТАПУ */}
                {isIntermediate && (
                  <div className="p-3 rounded-xl bg-slate-900/90 border border-indigo-500/40 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-indigo-300">
                        ⚙️ Режим Проміжного етапу (Поклейка / Свердління / Доробка заготовок):
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Приймає деталі з попереднього етапу в тій самій черговості Зліва ➔ Направо, додає розхідники (прив&apos;язані в маршруті) та має кнопку повернення браку на переріз.
                    </p>
                    <div className="flex items-center justify-between bg-slate-950 p-2 rounded-lg border border-slate-800">
                      <span className="text-[11px] text-emerald-300 font-bold">
                        Авто-ліміт списання браку розхідників на столі (шт / пог.м):
                      </span>
                      <input
                        type="number"
                        step="0.5"
                        value={table.maxAutoDeviationMeters ?? 2.0}
                        onChange={(e) =>
                          updateTableParam(
                            table.id,
                            'maxAutoDeviationMeters',
                            Number(e.target.value)
                          )
                        }
                        className="w-20 bg-slate-900 border border-emerald-600/60 rounded px-2 py-0.5 text-right text-emerald-300 font-mono font-bold"
                      />
                    </div>
                  </div>
                )}

                {/* МОДУЛЬ ЗБІРКИ */}
                {hasAssembly && (
                  <div className="p-3 rounded-xl bg-slate-900/90 border border-emerald-500/40 space-y-2.5 text-xs">
                    <div className="flex flex-col gap-1.5">
                      <span className="font-bold text-emerald-300">
                        🛠️ Режим роботи столу Збірки:
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => updateTableAssemblyMode(table.id, 'parallel')}
                          className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                            assemblyMode === 'parallel'
                              ? 'bg-emerald-950 border-emerald-400 text-emerald-200 shadow-md'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <div className="font-black text-[11px]">
                            🟢 1. Паралельна збірка (Нові комплектуючі)
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            Збирає вузли/механізми зі складської комплектації паралельно з порізкою та передає далі.
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => updateTableAssemblyMode(table.id, 'sequential')}
                          className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                            assemblyMode === 'sequential'
                              ? 'bg-sky-950 border-sky-400 text-sky-200 shadow-md'
                              : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <div className="font-black text-[11px]">
                            🔗 2. Послідовна збірка (Продовження)
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            Бере готові деталі/вузли з попередніх етапів (1D, 2D або попередньої Збірки) + додає комплектуючі.
                          </div>
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between bg-slate-950 p-2 rounded-lg border border-slate-800">
                      <span className="text-[11px] text-emerald-300 font-bold">
                        Авто-ліміт списання браку комплектуючих на столі (шт / пог.м):
                      </span>
                      <input
                        type="number"
                        step="1"
                        value={table.maxAutoDeviationMeters ?? 2.0}
                        onChange={(e) =>
                          updateTableParam(
                            table.id,
                            'maxAutoDeviationMeters',
                            Number(e.target.value)
                          )
                        }
                        className="w-20 bg-slate-900 border border-emerald-600/60 rounded px-2 py-0.5 text-right text-emerald-300 font-mono font-bold"
                      />
                    </div>
                  </div>
                )}

                {/* МОДУЛЬ ПАКУВАННЯ */}
                {hasPack && (
                  <TablePackagingConfigPanel
                    table={table}
                    catalogGroups={catalogGroups}
                    catalogItems={catalogItems}
                    onUpdateTable={(patch) =>
                      onUpdateSettings((prev) => ({
                        ...prev,
                        cuttingTables: prev.cuttingTables.map((t) =>
                          t.id === table.id ? { ...t, ...patch } : t
                        ),
                      }))
                    }
                  />
                )}
              </div>
            );
          })}
        </div>

        {/* Форма додавання нового столу */}
        <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3 mt-4">
          <div className="text-xs font-bold text-slate-300">
            ➕ Додати нове робоче місце та одразу обрати модулі:
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <input
              type="text"
              placeholder="Наприклад: Стіл Плісе / Збірка ролет..."
              value={newTableName}
              onChange={(e) => setNewTableName(e.target.value)}
              className="w-full sm:w-64 bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-sky-500"
            />

            <label className="flex items-center gap-1.5 cursor-pointer text-xs text-sky-300">
              <input
                type="checkbox"
                checked={newTableIs2D}
                onChange={(e) => setNewTableIs2D(e.target.checked)}
                className="w-4 h-4 rounded text-sky-600 bg-slate-900 border-slate-700"
              />
              <span>✂️ 2D-Розкрій</span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer text-xs text-cyan-300">
              <input
                type="checkbox"
                checked={newTableIs1DProfile}
                onChange={(e) => setNewTableIs1DProfile(e.target.checked)}
                className="w-4 h-4 rounded text-cyan-500 bg-slate-900 border-slate-700"
              />
              <span>📐 1D-Профіль</span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer text-xs text-teal-300">
              <input
                type="checkbox"
                checked={newTableIs1DRoll}
                onChange={(e) => setNewTableIs1DRoll(e.target.checked)}
                className="w-4 h-4 rounded text-teal-500 bg-slate-900 border-slate-700"
              />
              <span>🎞️ 1D-Рулони</span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer text-xs text-indigo-300">
              <input
                type="checkbox"
                checked={newTableIsIntermediate}
                onChange={(e) => setNewTableIsIntermediate(e.target.checked)}
                className="w-4 h-4 rounded text-indigo-500 bg-slate-900 border-slate-700"
              />
              <span>⚙️ Проміжний етап</span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer text-xs text-emerald-300">
              <input
                type="checkbox"
                checked={newTableIsAssembly}
                onChange={(e) => setNewTableIsAssembly(e.target.checked)}
                className="w-4 h-4 rounded text-emerald-500 bg-slate-900 border-slate-700"
              />
              <span>🛠️ Збірка</span>
            </label>

            {newTableIsAssembly && (
              <select
                value={newTableAssemblyMode}
                onChange={(e) => setNewTableAssemblyMode(e.target.value as AssemblyTableMode)}
                className="bg-slate-900 border border-emerald-500/60 rounded-lg px-2 py-1 text-xs text-emerald-300 font-bold"
              >
                <option value="sequential">🔗 Послідовна (з попередніх етапів)</option>
                <option value="parallel">🟢 Паралельна (нові комплектуючі)</option>
              </select>
            )}

            <label className="flex items-center gap-1.5 cursor-pointer text-xs text-amber-300">
              <input
                type="checkbox"
                checked={newTableAcceptsRepair}
                onChange={(e) => setNewTableAcceptsRepair(e.target.checked)}
                className="w-4 h-4 rounded text-amber-500 bg-slate-900 border-slate-700"
              />
              <span>🔧 Ремонт</span>
            </label>

            <label className="flex items-center gap-1.5 cursor-pointer text-xs text-purple-300">
              <input
                type="checkbox"
                checked={newTableHasPackaging}
                onChange={(e) => setNewTableHasPackaging(e.target.checked)}
                className="w-4 h-4 rounded text-purple-500 bg-slate-900 border-slate-700"
              />
              <span>📦 Пакування</span>
            </label>

            <button
              type="button"
              onClick={handleAddTable}
              className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-black transition-colors cursor-pointer shadow-md"
            >
              + Додати стіл
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};