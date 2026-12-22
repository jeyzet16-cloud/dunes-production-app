import React, { useState } from 'react';
import type { TechnologySettings, CatalogGroup, CatalogItem } from '../../types/domain';
import { getTechnologySettings, saveTechnologySettingsToBas } from '../../utils/fabricParser';
import { WarehouseAndTablesTab } from './tabs/WarehouseAndTablesTab';
import { SandboxTab } from './tabs/SandboxTab';
import { DiagnosticsTab } from './tabs/DiagnosticsTab';
import { RouteDesignerTab } from './tabs/RouteDesignerTab';

interface SettingsViewProps {
  catalogGroups: CatalogGroup[];
  catalogItems: CatalogItem[];
  warehouses: string[];
  onRefreshCatalog: () => Promise<void>;
  isRefreshingCatalog?: boolean;
}

type TabType = 'routes' | 'tables' | 'sandbox' | 'diagnostics';

export const SettingsView: React.FC<SettingsViewProps> = ({
  catalogGroups,
  catalogItems,
  warehouses,
  onRefreshCatalog,
  isRefreshingCatalog = false,
}) => {
  const [settings, setSettings] = useState<TechnologySettings>(getTechnologySettings);
  const [activeTab, setActiveTab] = useState<TabType>('routes');
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  const handleUpdate = (updater: (prev: TechnologySettings) => TechnologySettings) => {
    setSettings((prev) => {
      const next = updater(prev);
      setIsDirty(true);
      setSaveSuccess(false);
      return next;
    });
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await saveTechnologySettingsToBas(settings);
      if (settings.productionWarehouse) {
        localStorage.setItem('dunes_production_warehouse', settings.productionWarehouse);
      }
      setIsDirty(false);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err: any) {
      alert(`Помилка збереження в BAS: ${err.message || err}`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-16 select-none">
      {/* ЛИПКА ВЕРХНЯ ПАНЕЛЬ */}
      <div className="sticky top-0 z-40 bg-slate-900/95 backdrop-blur border-b border-slate-800 px-6 py-3 shadow-xl">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 overflow-x-auto py-1">
            <button
              type="button"
              onClick={() => setActiveTab('routes')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                activeTab === 'routes'
                  ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20 font-black'
                  : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
              }`}
            >
              🔀 Технологічні маршрути
              {settings.routes && settings.routes.length > 0 && (
                <span className="bg-slate-900/40 px-2 py-0.5 rounded text-xs font-mono font-bold">
                  {settings.routes.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('tables')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                activeTab === 'tables'
                  ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20 font-black'
                  : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
              }`}
            >
              🏢 Склади, столи та параметри
              <span className="bg-slate-900/40 px-2 py-0.5 rounded text-xs font-mono">
                {settings.cuttingTables.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('sandbox')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                activeTab === 'sandbox'
                  ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20 font-black'
                  : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
              }`}
            >
              🧪 Пісочниця (Sandbox)
            </button>
            
            <button
              type="button"
              onClick={() => setActiveTab('diagnostics')}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                activeTab === 'diagnostics'
                  ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20 font-black'
                  : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
              }`}
            >
              🩺 Діагностика BAS
            </button>
          </div>

          <div className="flex items-center gap-3 ml-auto">
            {isDirty && (
              <span className="text-xs text-amber-400 font-medium flex items-center gap-1.5 animate-pulse">
                <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                Є незбережені зміни
              </span>
            )}
            {saveSuccess && (
              <span className="text-xs text-emerald-400 font-medium flex items-center gap-1.5">
                ✓ Збережено в BAS!
              </span>
            )}

            {/* ОДНА кнопка оновлення каталогу */}
            <button
              type="button"
              disabled={isRefreshingCatalog}
              onClick={onRefreshCatalog}
              className="px-4 py-2 rounded-lg text-xs font-semibold bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-50 transition-all flex items-center gap-1.5 cursor-pointer"
              title="Оновити каталог номенклатури з BAS"
            >
              <span>{isRefreshingCatalog ? '⏳' : '🔄'}</span>
              <span>{isRefreshingCatalog ? 'Оновлення...' : 'Оновити каталог'}</span>
            </button>

            {/* ОДНА кнопка збереження налаштувань */}
            <button
              type="button"
              disabled={isSaving}
              onClick={handleSave}
              className={`px-5 py-2 rounded-lg text-xs font-bold flex items-center gap-2 transition-all shadow-lg cursor-pointer ${
                isDirty
                  ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 hover:brightness-110 shadow-amber-500/20 ring-2 ring-amber-400/50'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              <span>{isSaving ? '⏳' : '💾'}</span>
              <span>{isSaving ? 'Запис у BAS...' : 'Зберегти в BAS'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* РОБОЧА ЗОНА */}
      <div className="max-w-7xl mx-auto px-6 pt-6">
        {activeTab === 'routes' && (
          <RouteDesignerTab
            settings={settings}
            catalogGroups={catalogGroups}
            catalogItems={catalogItems}
            onUpdateSettings={handleUpdate}
          />
        )}

        {activeTab === 'tables' && (
          <WarehouseAndTablesTab
            settings={settings}
            warehouses={warehouses}
            catalogGroups={catalogGroups}
            catalogItems={catalogItems}
            onUpdateSettings={handleUpdate}
          />
        )}

        {activeTab === 'diagnostics' && <DiagnosticsTab />}

        {activeTab === 'sandbox' && <SandboxTab catalogItems={catalogItems} />}
      </div>
    </div>
  );
};