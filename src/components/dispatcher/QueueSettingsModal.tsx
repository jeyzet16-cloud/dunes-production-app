import React, { useState } from 'react';
import {
  type MultiLevelQueueConfig,
  type OrderSortField,
  type FabricSortField,
  type SortRuleItem,
  ORDER_SORT_FIELDS,
  FABRIC_SORT_FIELDS,
  loadQueueConfig,
  saveQueueConfig,
  DEFAULT_QUEUE_CONFIG,
} from '../../utils/orderQueueManager';

interface QueueSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfigChanged: () => void;
}

export const QueueSettingsModal: React.FC<QueueSettingsModalProps> = ({
  isOpen,
  onClose,
  onConfigChanged,
}) => {
  const [config, setConfig] = useState<MultiLevelQueueConfig>(() => loadQueueConfig());
  const [activeTab, setActiveTab] = useState<'orders' | 'fabrics'>('orders');

  if (!isOpen) return null;

  const moveRule = <T,>(list: SortRuleItem<T>[], index: number, direction: 'up' | 'down'): SortRuleItem<T>[] => {
    const updated = [...list];
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= updated.length) return list;
    const temp = updated[index];
    updated[index] = updated[targetIdx];
    updated[targetIdx] = temp;
    return updated;
  };

  const toggleDirection = <T,>(list: SortRuleItem<T>[], index: number): SortRuleItem<T>[] => {
    return list.map((item, i) =>
      i === index ? { ...item, direction: item.direction === 'asc' ? 'desc' : 'asc' } : item
    );
  };

  const removeRule = <T,>(list: SortRuleItem<T>[], index: number): SortRuleItem<T>[] => {
    return list.filter((_, i) => i !== index);
  };

  const addOrderRule = (field: OrderSortField) => {
    if (config.orderRules.some((r) => r.field === field)) return;
    const defaultDir = field === 'isUrgent' || field === 'maxCutHeight' || field === 'totalAreaM2' ? 'desc' : 'asc';
    setConfig({
      ...config,
      orderRules: [...config.orderRules, { field, direction: defaultDir }],
    });
  };

  const addFabricRule = (field: FabricSortField) => {
    if (config.fabricRules.some((r) => r.field === field)) return;
    const defaultDir = field === 'cutHeightMm' || field === 'isUrgent' || field === 'areaM2' ? 'desc' : 'asc';
    setConfig({
      ...config,
      fabricRules: [...config.fabricRules, { field, direction: defaultDir }],
    });
  };

  const handleSave = () => {
    saveQueueConfig(config);
    onConfigChanged();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-3 sm:p-5 select-none animate-fadeIn">
      <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-4xl w-full p-6 shadow-2xl space-y-5 flex flex-col max-h-[92vh]">
        <div className="flex justify-between items-center border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-lg font-black text-white flex items-center gap-2">
              <span>⚙️</span> Конструктор правил сортування черги
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Складайте власний ланцюжок пріоритетів із доступних атрибутів замовлення.
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center text-sm"
          >
            ✕
          </button>
        </div>

        <div className="flex bg-slate-950 p-1.5 rounded-2xl border border-slate-800 gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className={`flex-1 py-2 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
              activeTab === 'orders' ? 'bg-sky-600 text-white shadow-md' : 'text-slate-400 hover:text-white'
            }`}
          >
            <span>📦</span>
            <span>Контур замовлень (Диспетчер / Комплектація)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('fabrics')}
            className={`flex-1 py-2 text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
              activeTab === 'fabrics' ? 'bg-amber-600 text-white shadow-md' : 'text-slate-400 hover:text-white'
            }`}
          >
            <span>🧵</span>
            <span>Контур розкрою тканини (Стіл розкрою)</span>
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 flex-1 overflow-y-auto pr-1">
          <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3 flex flex-col">
            <span className="text-xs font-bold text-sky-400 uppercase tracking-wider block">
              1. Активний ланцюжок сортування (Пріоритет зверху вниз):
            </span>

            <div className="space-y-2 flex-1 overflow-y-auto pr-1">
              {activeTab === 'orders' ? (
                config.orderRules.map((rule, idx) => {
                  const def = ORDER_SORT_FIELDS.find((f) => f.field === rule.field);
                  return (
                    <div
                      key={rule.field}
                      className="p-2.5 bg-slate-900 border border-slate-800 rounded-xl flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-md bg-sky-950 text-sky-400 font-mono font-bold flex items-center justify-center text-[10px]">
                          {idx + 1}
                        </span>
                        <span className="font-bold text-white">{def?.label || rule.field}</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfig({ ...config, orderRules: toggleDirection(config.orderRules, idx) })}
                          className={`px-2 py-1 rounded-md text-[10px] font-mono font-bold border ${
                            rule.direction === 'asc'
                              ? 'bg-slate-800 border-slate-700 text-slate-300'
                              : 'bg-amber-950/60 border-amber-800 text-amber-300'
                          }`}
                          title="Змінити напрямок"
                        >
                          {rule.direction === 'asc' ? 'А-Я (0-9) ↗' : 'Я-А (9-0) ↘'}
                        </button>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => setConfig({ ...config, orderRules: moveRule(config.orderRules, idx, 'up') })}
                          className="p-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-20 text-slate-300 rounded font-bold"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          disabled={idx === config.orderRules.length - 1}
                          onClick={() => setConfig({ ...config, orderRules: moveRule(config.orderRules, idx, 'down') })}
                          className="p-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-20 text-slate-300 rounded font-bold"
                        >
                          ▼
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfig({ ...config, orderRules: removeRule(config.orderRules, idx) })}
                          className="p-1 text-slate-500 hover:text-rose-400 font-bold"
                          title="Видалити правило"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  );
                })
              ) : (
                config.fabricRules.map((rule, idx) => {
                  const def = FABRIC_SORT_FIELDS.find((f) => f.field === rule.field);
                  return (
                    <div
                      key={rule.field}
                      className="p-2.5 bg-slate-900 border border-slate-800 rounded-xl flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-md bg-amber-950 text-amber-400 font-mono font-bold flex items-center justify-center text-[10px]">
                          {idx + 1}
                        </span>
                        <span className="font-bold text-white">{def?.label || rule.field}</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfig({ ...config, fabricRules: toggleDirection(config.fabricRules, idx) })}
                          className={`px-2 py-1 rounded-md text-[10px] font-mono font-bold border ${
                            rule.direction === 'asc'
                              ? 'bg-slate-800 border-slate-700 text-slate-300'
                              : 'bg-amber-950/60 border-amber-800 text-amber-300'
                          }`}
                        >
                          {rule.direction === 'asc' ? 'А-Я (0-9) ↗' : 'Я-А (9-0) ↘'}
                        </button>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => setConfig({ ...config, fabricRules: moveRule(config.fabricRules, idx, 'up') })}
                          className="p-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-20 text-slate-300 rounded font-bold"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          disabled={idx === config.fabricRules.length - 1}
                          onClick={() => setConfig({ ...config, fabricRules: moveRule(config.fabricRules, idx, 'down') })}
                          className="p-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-20 text-slate-300 rounded font-bold"
                        >
                          ▼
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfig({ ...config, fabricRules: removeRule(config.fabricRules, idx) })}
                          className="p-1 text-slate-500 hover:text-rose-400 font-bold"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3 flex flex-col">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider block">
              2. Доступні атрибути замовлення (Натисніть для додавання):
            </span>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 overflow-y-auto flex-1 pr-1">
              {activeTab === 'orders'
                ? ORDER_SORT_FIELDS.map((item) => {
                    const isAdded = config.orderRules.some((r) => r.field === item.field);
                    return (
                      <button
                        key={item.field}
                        type="button"
                        disabled={isAdded}
                        onClick={() => addOrderRule(item.field)}
                        className={`p-2.5 rounded-xl border text-left transition-all flex flex-col justify-between ${
                          isAdded
                            ? 'bg-slate-900/40 border-slate-800/60 opacity-40 cursor-not-allowed'
                            : 'bg-slate-900 border-slate-800 hover:border-sky-500/80 hover:bg-slate-850 cursor-pointer shadow-sm'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-xs text-white">{item.label}</span>
                          <span className="text-xs font-bold text-sky-400">{isAdded ? '✓' : '+'}</span>
                        </div>
                        <span className="text-[10px] text-slate-500 mt-1">{item.description}</span>
                      </button>
                    );
                  })
                : FABRIC_SORT_FIELDS.map((item) => {
                    const isAdded = config.fabricRules.some((r) => r.field === item.field);
                    return (
                      <button
                        key={item.field}
                        type="button"
                        disabled={isAdded}
                        onClick={() => addFabricRule(item.field)}
                        className={`p-2.5 rounded-xl border text-left transition-all flex flex-col justify-between ${
                          isAdded
                            ? 'bg-slate-900/40 border-slate-800/60 opacity-40 cursor-not-allowed'
                            : 'bg-slate-900 border-slate-800 hover:border-amber-500/80 hover:bg-slate-850 cursor-pointer shadow-sm'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-xs text-white">{item.label}</span>
                          <span className="text-xs font-bold text-amber-400">{isAdded ? '✓' : '+'}</span>
                        </div>
                        <span className="text-[10px] text-slate-500 mt-1">{item.description}</span>
                      </button>
                    );
                  })}
            </div>
          </div>
        </div>

        <div className="p-3 bg-slate-950 rounded-2xl border border-slate-800 space-y-2 text-xs">
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={config.autoEscalateOnStockArrival}
              onChange={(e) => setConfig({ ...config, autoEscalateOnStockArrival: e.target.checked })}
              className="w-4 h-4 rounded border-slate-700 text-amber-500 bg-slate-900"
            />
            <span className="text-slate-300 font-bold">
              Авто-ескалація: піднімати в «⚡ ТЕРМІНОВО» при оприбуткуванні дефіцитного матеріалу
            </span>
          </label>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={config.strictQueueEnforcement}
              onChange={(e) => setConfig({ ...config, strictQueueEnforcement: e.target.checked })}
              className="w-4 h-4 rounded border-slate-700 text-sky-500 bg-slate-900"
            />
            <span className="text-slate-300 font-bold">
              Суворий регламент: блокувати взяття нижчих замовлень майстрами
            </span>
          </label>
        </div>

        <div className="flex justify-between items-center pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={() => setConfig(DEFAULT_QUEUE_CONFIG)}
            className="text-xs text-slate-400 hover:text-amber-300 font-semibold underline"
          >
            Скинути до стандартних
          </button>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 text-slate-300 hover:bg-slate-700 rounded-xl text-xs font-bold"
            >
              Скасувати
            </button>
            <button
              onClick={handleSave}
              className="px-5 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-bold shadow-lg shadow-sky-600/30"
            >
              Зберегти правила
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};