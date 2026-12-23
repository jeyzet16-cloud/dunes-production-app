import React, { useState, useEffect, useMemo } from 'react';
import type { CatalogGroup, CatalogItem, ProductionOrder } from '../../types/domain';
import {
  type MultiLevelQueueConfig,
  type OrderSortField,
  type FabricSortField,
  type ItemSortField,
  type SortRuleItem,
  type ProductTypeQueueProfile,
  ORDER_SORT_FIELDS,
  FABRIC_SORT_FIELDS,
  loadQueueConfig,
  syncQueueConfigFromBas,
  saveQueueConfig,
  DEFAULT_QUEUE_CONFIG,
  resolveQueueProfileForProduct,
} from '../../utils/orderQueueManager';
import {
  getCachedCatalogGroups,
  getCachedCatalogItems,
  getTechnologySettings,
} from '../../utils/fabricParser';
import {
  collectAvailableCharacteristicParamKeys,
  parseProductCharacteristics,
} from '../../utils/characteristicParser';

interface QueueSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfigChanged: () => void;
  catalogGroups?: CatalogGroup[];
  catalogItems?: CatalogItem[];
  orders?: ProductionOrder[];
}

interface FolderNode extends CatalogGroup {
  children: FolderNode[];
}

export const QueueSettingsModal: React.FC<QueueSettingsModalProps> = ({
  isOpen,
  onClose,
  onConfigChanged,
  catalogGroups,
  catalogItems,
  orders = [],
}) => {
  const [config, setConfig] = useState<MultiLevelQueueConfig>(() => loadQueueConfig());
  const [activeTab, setActiveTab] = useState<'orders' | 'fabrics' | 'profiles'>('orders');
  const [activeProfileId, setActiveProfileId] = useState<string>('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>('');
  const [treeSearch, setTreeSearch] = useState('');
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [customParamDraft, setCustomParamDraft] = useState('');

  const resolvedGroups = useMemo(
    () => (catalogGroups && catalogGroups.length > 0 ? catalogGroups : getCachedCatalogGroups()),
    [catalogGroups, isOpen]
  );
  const resolvedItems = useMemo(
    () => (catalogItems && catalogItems.length > 0 ? catalogItems : getCachedCatalogItems()),
    [catalogItems, isOpen]
  );

  const availableCustomParamKeys = useMemo(
    () => collectAvailableCharacteristicParamKeys(orders),
    [orders]
  );

  useEffect(() => {
    if (!isOpen) return;
    setSaveError('');
    const current = loadQueueConfig();
    setConfig(current);
    setActiveProfileId(current.productProfiles?.[0]?.id || '');

    let cancelled = false;
    setIsSyncing(true);
    syncQueueConfigFromBas()
      .then((fresh) => {
        if (cancelled) return;
        setConfig(fresh);
        setActiveProfileId((prev) =>
          prev && (fresh.productProfiles || []).some((p) => p.id === prev)
            ? prev
            : fresh.productProfiles?.[0]?.id || ''
        );
      })
      .finally(() => {
        if (!cancelled) setIsSyncing(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  const folderTree = useMemo<FolderNode[]>(() => {
    const map = new Map<string, FolderNode>();
    const roots: FolderNode[] = [];
    resolvedGroups.forEach((g) => map.set(g.id, { ...g, children: [] }));
    resolvedGroups.forEach((g) => {
      const node = map.get(g.id)!;
      if (g.parent_id && map.has(g.parent_id)) {
        map.get(g.parent_id)!.children.push(node);
      } else {
        roots.push(node);
      }
    });
    return roots;
  }, [resolvedGroups]);

  const profiles = config.productProfiles || [];
  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0] || null;

  const previewMatches = useMemo(() => {
    if (!activeProfile || orders.length === 0) return [];
    const settings = getTechnologySettings();
    const matches: Array<{
      orderNumber: string;
      parsed: ReturnType<typeof parseProductCharacteristics>;
    }> = [];
    for (const ord of orders) {
      for (const prod of ord.products || []) {
        const matched = resolveQueueProfileForProduct(
          prod,
          { ...config, productProfiles: [activeProfile] },
          resolvedItems,
          resolvedGroups
        );
        if (matched && matched.id === activeProfile.id) {
          matches.push({
            orderNumber: ord.customerRefNumber || ord.customerOrderNumber || ord.number,
            parsed: parseProductCharacteristics(
              prod,
              settings,
              resolvedItems,
              resolvedGroups,
              Boolean(ord.isRepair)
            ),
          });
          if (matches.length >= 6) return matches;
        }
      }
    }
    return matches;
  }, [activeProfile, orders, config, resolvedItems, resolvedGroups]);

  if (!isOpen) return null;

  const moveRule = <T,>(
    list: SortRuleItem<T>[],
    index: number,
    direction: 'up' | 'down'
  ): SortRuleItem<T>[] => {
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
    const defaultDir =
      field === 'isUrgent' || field === 'maxCutHeight' || field === 'totalAreaM2' ? 'desc' : 'asc';
    setConfig({
      ...config,
      orderRules: [...config.orderRules, { field, direction: defaultDir }],
    });
  };

  const addFabricRule = (field: FabricSortField, customParamName?: string) => {
    if (field === 'customParam') {
      const cleanName = (customParamName || '').trim();
      if (!cleanName) return;
      if (
        config.fabricRules.some(
          (r) =>
            r.field === 'customParam' &&
            (r.customParamName || '').toLowerCase() === cleanName.toLowerCase()
        )
      ) {
        return;
      }
      setConfig({
        ...config,
        fabricRules: [
          ...config.fabricRules,
          { field: 'customParam', direction: 'asc', customParamName: cleanName },
        ],
      });
      setCustomParamDraft('');
      return;
    }
    if (config.fabricRules.some((r) => r.field === field)) return;
    const defaultDir =
      field === 'cutHeightMm' ||
      field === 'orderHeightMm' ||
      field === 'isUrgent' ||
      field === 'areaM2'
        ? 'desc'
        : 'asc';
    setConfig({
      ...config,
      fabricRules: [...config.fabricRules, { field, direction: defaultDir }],
    });
  };

  const handleAddProfile = () => {
    const newProfile: ProductTypeQueueProfile = {
      id: `qprofile-${Date.now()}`,
      name: `Профіль штор #${profiles.length + 1}`,
      enabled: true,
      productFolderIds: [],
      productItemIds: [],
      orderRules: [],
      itemRules: [
        { field: 'fabricName', direction: 'asc' },
        { field: 'orderWidthMm', direction: 'desc' },
      ],
    };
    setConfig({
      ...config,
      productProfiles: [...profiles, newProfile],
    });
    setActiveProfileId(newProfile.id);
  };

  const handleUpdateActiveProfile = (patch: Partial<ProductTypeQueueProfile>) => {
    if (!activeProfile) return;
    setConfig({
      ...config,
      productProfiles: profiles.map((p) => (p.id === activeProfile.id ? { ...p, ...patch } : p)),
    });
  };

  const handleDeleteProfile = (id: string) => {
    const next = profiles.filter((p) => p.id !== id);
    setConfig({ ...config, productProfiles: next });
    setActiveProfileId(next[0]?.id || '');
  };

  const toggleProfileFolder = (folderId: string) => {
    if (!activeProfile) return;
    const set = new Set(activeProfile.productFolderIds || []);
    if (set.has(folderId)) set.delete(folderId);
    else set.add(folderId);
    handleUpdateActiveProfile({ productFolderIds: Array.from(set) });
  };

  const toggleProfileItem = (itemId: string) => {
    if (!activeProfile) return;
    const set = new Set(activeProfile.productItemIds || []);
    if (set.has(itemId)) set.delete(itemId);
    else set.add(itemId);
    handleUpdateActiveProfile({ productItemIds: Array.from(set) });
  };

  const addProfileItemRule = (field: ItemSortField, customParamName?: string) => {
    if (!activeProfile) return;
    if (field === 'customParam') {
      const cleanName = (customParamName || '').trim();
      if (!cleanName) return;
      if (
        activeProfile.itemRules.some(
          (r) =>
            r.field === 'customParam' &&
            (r.customParamName || '').toLowerCase() === cleanName.toLowerCase()
        )
      ) {
        return;
      }
      handleUpdateActiveProfile({
        itemRules: [
          ...activeProfile.itemRules,
          { field: 'customParam', direction: 'asc', customParamName: cleanName },
        ],
      });
      setCustomParamDraft('');
      return;
    }
    if (activeProfile.itemRules.some((r) => r.field === field)) return;
    const defaultDir =
      field === 'cutHeightMm' ||
      field === 'orderHeightMm' ||
      field === 'isUrgent' ||
      field === 'areaM2'
        ? 'desc'
        : 'asc';
    handleUpdateActiveProfile({
      itemRules: [...activeProfile.itemRules, { field, direction: defaultDir }],
    });
  };

  const addProfileOrderRule = (field: OrderSortField) => {
    if (!activeProfile) return;
    if ((activeProfile.orderRules || []).some((r) => r.field === field)) return;
    const defaultDir =
      field === 'isUrgent' || field === 'maxCutHeight' || field === 'totalAreaM2' ? 'desc' : 'asc';
    handleUpdateActiveProfile({
      orderRules: [...(activeProfile.orderRules || []), { field, direction: defaultDir }],
    });
  };

  const handleSave = async () => {
    setSaveError('');
    setIsSaving(true);
    try {
      await saveQueueConfig(config);
      onConfigChanged();
      onClose();
    } catch (err: any) {
      setSaveError(err?.message || 'Помилка збереження правил черги в BAS');
    } finally {
      setIsSaving(false);
    }
  };

  const searchLower = treeSearch.trim().toLowerCase();

  const matchesSearchInBranch = (node: FolderNode): boolean => {
    if (!searchLower) return true;
    if ((node.name || '').toLowerCase().includes(searchLower)) return true;
    if (
      resolvedItems.some(
        (it) => it.group_id === node.id && (it.name || '').toLowerCase().includes(searchLower)
      )
    ) {
      return true;
    }
    return node.children.some(matchesSearchInBranch);
  };

  const renderFolderNode = (node: FolderNode, depth = 0): React.ReactNode => {
    if (!activeProfile || !matchesSearchInBranch(node)) return null;
    const isExpanded = Boolean(expandedFolders[node.id] || searchLower.length > 0);
    const isFolderChecked = (activeProfile.productFolderIds || []).includes(node.id);
    const folderItems = resolvedItems.filter(
      (it) =>
        it.group_id === node.id &&
        (!searchLower || (it.name || '').toLowerCase().includes(searchLower))
    );

    return (
      <div key={node.id} style={{ paddingLeft: depth > 0 ? 14 : 0 }} className="space-y-1">
        <div className="flex items-center gap-2 py-1.5 px-2 rounded-xl hover:bg-slate-800/80">
          <button
            type="button"
            onClick={() =>
              setExpandedFolders((prev) => ({ ...prev, [node.id]: !prev[node.id] }))
            }
            className="min-w-[36px] min-h-[36px] rounded-lg bg-slate-900 border border-slate-700 text-slate-300 text-xs font-bold flex items-center justify-center cursor-pointer"
          >
            {node.children.length > 0 || folderItems.length > 0 ? (isExpanded ? '▾' : '▸') : '·'}
          </button>
          <label className="flex items-center gap-2 flex-1 cursor-pointer text-xs sm:text-sm">
            <input
              type="checkbox"
              checked={isFolderChecked}
              onChange={() => toggleProfileFolder(node.id)}
              className="w-5 h-5 rounded border-slate-600 text-emerald-500 bg-slate-900 shrink-0"
            />
            <span className="font-bold text-amber-200 truncate">📁 {node.name}</span>
          </label>
        </div>

        {isExpanded && (
          <div className="space-y-1 border-l border-slate-800 ml-4 pl-2">
            {node.children.map((ch) => renderFolderNode(ch, depth + 1))}
            {folderItems.map((it) => {
              const isItemChecked = (activeProfile.productItemIds || []).includes(it.id);
              return (
                <label
                  key={it.id}
                  className="flex items-center gap-2 py-1.5 px-2 rounded-xl hover:bg-slate-800/70 cursor-pointer text-xs sm:text-sm"
                >
                  <input
                    type="checkbox"
                    checked={isItemChecked}
                    onChange={() => toggleProfileItem(it.id)}
                    className="w-5 h-5 rounded border-slate-600 text-sky-500 bg-slate-900 shrink-0"
                  />
                  <span className="text-slate-200 truncate">{it.name}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const renderRuleList = <T extends string>(
    rules: SortRuleItem<T>[],
    defs: Array<{ field: T; label: string }>,
    accentClass: string,
    onChange: (next: SortRuleItem<T>[]) => void
  ) => (
    <div className="space-y-2">
      {rules.length === 0 && (
        <div className="p-4 rounded-xl border border-dashed border-slate-700 text-xs sm:text-sm text-slate-400 text-center">
          Правила не задані — буде використано загальний ланцюжок
        </div>
      )}
      {rules.map((rule, idx) => {
        const def = defs.find((f) => f.field === rule.field);
        const label =
          rule.field === 'customParam' && rule.customParamName
            ? `🧩 ${rule.customParamName}`
            : def?.label || rule.field;
        return (
          <div
            key={`${rule.field}-${rule.customParamName || idx}`}
            className="p-2.5 bg-slate-900 border border-slate-800 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-7 h-7 rounded-lg font-mono font-bold flex items-center justify-center text-xs shrink-0 ${accentClass}`}
              >
                {idx + 1}
              </span>
              <span className="font-bold text-white truncate">{label}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onChange(toggleDirection(rules, idx))}
                className={`min-h-[42px] px-3 py-1.5 rounded-xl text-xs font-mono font-bold border cursor-pointer ${
                  rule.direction === 'asc'
                    ? 'bg-slate-800 border-slate-700 text-slate-200'
                    : 'bg-amber-950/60 border-amber-700 text-amber-300'
                }`}
                title="Змінити напрямок сортування"
              >
                {rule.direction === 'asc' ? 'А-Я / 0-9 ↗' : 'Я-А / 9-0 ↘'}
              </button>
              <button
                type="button"
                disabled={idx === 0}
                onClick={() => onChange(moveRule(rules, idx, 'up'))}
                className="min-w-[42px] min-h-[42px] bg-slate-800 hover:bg-slate-700 disabled:opacity-25 text-slate-200 rounded-xl font-bold cursor-pointer"
                title="Вище"
              >
                ▲
              </button>
              <button
                type="button"
                disabled={idx === rules.length - 1}
                onClick={() => onChange(moveRule(rules, idx, 'down'))}
                className="min-w-[42px] min-h-[42px] bg-slate-800 hover:bg-slate-700 disabled:opacity-25 text-slate-200 rounded-xl font-bold cursor-pointer"
                title="Нижче"
              >
                ▼
              </button>
              <button
                type="button"
                onClick={() => onChange(removeRule(rules, idx))}
                className="min-w-[42px] min-h-[42px] bg-rose-950/40 hover:bg-rose-900/70 text-rose-300 rounded-xl font-bold cursor-pointer"
                title="Видалити правило"
              >
                ✕
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderCustomParamAdder = (onAdd: (key: string) => void) => (
    <div className="p-3 bg-slate-900/80 border border-slate-700 rounded-xl space-y-2">
      <div className="text-xs font-bold text-indigo-300">
        🧩 Додатковий реквізит характеристики БАС
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          value={customParamDraft}
          onChange={(e) => setCustomParamDraft(e.target.value)}
          placeholder="Назва параметра (напр. Колір карниза)"
          className="flex-1 min-w-[180px] min-h-[42px] px-3 rounded-xl bg-slate-950 border border-slate-700 text-xs sm:text-sm text-white focus:outline-none focus:border-indigo-500"
        />
        <button
          type="button"
          onClick={() => onAdd(customParamDraft)}
          disabled={!customParamDraft.trim()}
          className="min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs sm:text-sm font-bold cursor-pointer"
        >
          + Додати
        </button>
      </div>
      {availableCustomParamKeys.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {availableCustomParamKeys.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => onAdd(key)}
              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-950 border border-indigo-700/70 hover:border-indigo-400 text-xs text-indigo-200 font-medium cursor-pointer"
            >
              + {key}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-2 sm:p-5 select-none animate-fadeIn">
      <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-6xl w-full p-4 sm:p-6 shadow-2xl space-y-4 flex flex-col max-h-[94vh]">
        <div className="flex justify-between items-start gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-lg sm:text-xl font-black text-white flex items-center gap-2">
              <span>⚙️</span> Конструктор правил сортування черги
              {isSyncing && (
                <span className="text-xs font-medium text-sky-400 bg-sky-950/60 border border-sky-700 px-2 py-0.5 rounded-lg">
                  ⏳ Синхронізація з BAS...
                </span>
              )}
            </h3>
            <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
              Усі правила зберігаються в BAS. Профілі прив'язуються жорстко до папок і товарів каталогу BAS.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center text-base font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="flex flex-wrap bg-slate-950 p-1.5 rounded-2xl border border-slate-800 gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            className={`flex-1 min-w-[200px] min-h-[44px] px-3 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer ${
              activeTab === 'orders'
                ? 'bg-sky-600 text-white shadow-md'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <span>📦</span>
            <span>Загальна черга замовлень</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('fabrics')}
            className={`flex-1 min-w-[200px] min-h-[44px] px-3 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer ${
              activeTab === 'fabrics'
                ? 'bg-amber-600 text-white shadow-md'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <span>🧵</span>
            <span>Загальне сортування деталей</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('profiles')}
            className={`flex-1 min-w-[240px] min-h-[44px] px-3 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer ${
              activeTab === 'profiles'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <span>🪟</span>
            <span>Профілі по типах штор ({profiles.length})</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto pr-1 min-h-0">
          {activeTab !== 'profiles' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3 flex flex-col">
                <span className="text-xs sm:text-sm font-bold text-sky-400 uppercase tracking-wider block">
                  1. Активний ланцюжок сортування (пріоритет зверху вниз):
                </span>
                {activeTab === 'orders'
                  ? renderRuleList(
                      config.orderRules,
                      ORDER_SORT_FIELDS,
                      'bg-sky-950 text-sky-300',
                      (next) => setConfig({ ...config, orderRules: next })
                    )
                  : renderRuleList(
                      config.fabricRules,
                      FABRIC_SORT_FIELDS,
                      'bg-amber-950 text-amber-300',
                      (next) => setConfig({ ...config, fabricRules: next })
                    )}
              </div>

              <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3 flex flex-col">
                <span className="text-xs sm:text-sm font-bold text-slate-300 uppercase tracking-wider block">
                  2. Доступні атрибути (натисніть, щоб додати):
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {activeTab === 'orders'
                    ? ORDER_SORT_FIELDS.map((item) => {
                        const isAdded = config.orderRules.some((r) => r.field === item.field);
                        return (
                          <button
                            key={item.field}
                            type="button"
                            disabled={isAdded}
                            onClick={() => addOrderRule(item.field)}
                            className={`min-h-[56px] p-3 rounded-xl border text-left transition-all flex flex-col justify-between ${
                              isAdded
                                ? 'bg-slate-900/40 border-slate-800/60 opacity-40 cursor-not-allowed'
                                : 'bg-slate-900 border-slate-800 hover:border-sky-500 cursor-pointer shadow-sm'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-bold text-xs sm:text-sm text-white">
                                {item.label}
                              </span>
                              <span className="text-sm font-bold text-sky-400">
                                {isAdded ? '✓' : '+'}
                              </span>
                            </div>
                            <span className="text-xs text-slate-400 mt-1">{item.description}</span>
                          </button>
                        );
                      })
                    : FABRIC_SORT_FIELDS.filter((f) => f.field !== 'customParam').map((item) => {
                        const isAdded = config.fabricRules.some((r) => r.field === item.field);
                        return (
                          <button
                            key={item.field}
                            type="button"
                            disabled={isAdded}
                            onClick={() => addFabricRule(item.field)}
                            className={`min-h-[56px] p-3 rounded-xl border text-left transition-all flex flex-col justify-between ${
                              isAdded
                                ? 'bg-slate-900/40 border-slate-800/60 opacity-40 cursor-not-allowed'
                                : 'bg-slate-900 border-slate-800 hover:border-amber-500 cursor-pointer shadow-sm'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-bold text-xs sm:text-sm text-white">
                                {item.label}
                              </span>
                              <span className="text-sm font-bold text-amber-400">
                                {isAdded ? '✓' : '+'}
                              </span>
                            </div>
                            <span className="text-xs text-slate-400 mt-1">{item.description}</span>
                          </button>
                        );
                      })}
                </div>
                {activeTab === 'fabrics' &&
                  renderCustomParamAdder((key) => addFabricRule('customParam', key))}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
              {/* Список профілів */}
              <div className="xl:col-span-3 bg-slate-950 p-3 rounded-2xl border border-slate-800 space-y-2.5 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-bold text-emerald-400">
                    Профілі типів штор
                  </span>
                  <button
                    type="button"
                    onClick={handleAddProfile}
                    className="min-h-[42px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold cursor-pointer"
                  >
                    + Новий
                  </button>
                </div>

                {profiles.length === 0 ? (
                  <div className="p-4 text-xs sm:text-sm text-slate-400 border border-dashed border-slate-800 rounded-xl text-center">
                    Створіть профіль і прив'яжіть його до папок або конкретних товарів із BAS
                  </div>
                ) : (
                  <div className="space-y-2">
                    {profiles.map((prof) => {
                      const isSelected = activeProfile?.id === prof.id;
                      const linksCount =
                        (prof.productFolderIds?.length || 0) + (prof.productItemIds?.length || 0);
                      return (
                        <button
                          key={prof.id}
                          type="button"
                          onClick={() => setActiveProfileId(prof.id)}
                          className={`w-full min-h-[54px] p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-emerald-950/60 border-emerald-500 text-white'
                              : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-xs sm:text-sm truncate">
                              {prof.enabled ? '🟢' : '⚪'} {prof.name}
                            </span>
                            <span className="text-xs text-slate-400 font-mono shrink-0">
                              {linksCount} поз.
                            </span>
                          </div>
                          <div className="text-xs text-slate-400 mt-1">
                            Деталей: {prof.itemRules?.length || 0} • Замовл.:{' '}
                            {prof.orderRules?.length || 0}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Редактор активного профілю */}
              <div className="xl:col-span-9 space-y-4">
                {!activeProfile ? (
                  <div className="bg-slate-950 p-10 rounded-2xl border border-slate-800 text-center text-slate-400 text-sm">
                    Оберіть або створіть профіль сортування для типу штори.
                  </div>
                ) : (
                  <>
                    <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 flex flex-wrap items-center gap-3">
                      <input
                        type="text"
                        value={activeProfile.name}
                        onChange={(e) => handleUpdateActiveProfile({ name: e.target.value })}
                        placeholder="Назва профілю"
                        className="flex-1 min-w-[220px] min-h-[42px] px-3 rounded-xl bg-slate-900 border border-slate-700 text-sm font-bold text-white focus:outline-none focus:border-emerald-500"
                      />
                      <label className="flex items-center gap-2 min-h-[42px] px-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer text-xs sm:text-sm text-slate-200 font-bold">
                        <input
                          type="checkbox"
                          checked={activeProfile.enabled}
                          onChange={(e) =>
                            handleUpdateActiveProfile({ enabled: e.target.checked })
                          }
                          className="w-5 h-5 rounded border-slate-600 text-emerald-500 bg-slate-950"
                        />
                        Активний
                      </label>
                      <button
                        type="button"
                        onClick={() => handleDeleteProfile(activeProfile.id)}
                        className="min-h-[42px] px-3.5 rounded-xl bg-rose-950/70 hover:bg-rose-900 border border-rose-700 text-rose-200 text-xs sm:text-sm font-bold cursor-pointer"
                      >
                        🗑️ Видалити
                      </button>
                    </div>

                    {/* Прив'язка до дерева каталогу БАС */}
                    <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs sm:text-sm font-bold text-amber-300">
                          🌳 Прив'язка до папок / товарів каталогу BAS (папок:{' '}
                          {activeProfile.productFolderIds?.length || 0}, товарів:{' '}
                          {activeProfile.productItemIds?.length || 0})
                        </span>
                        <input
                          type="text"
                          value={treeSearch}
                          onChange={(e) => setTreeSearch(e.target.value)}
                          placeholder="Пошук у каталозі BAS..."
                          className="min-w-[220px] min-h-[42px] px-3 rounded-xl bg-slate-900 border border-slate-700 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-500"
                        />
                      </div>

                      <div className="max-h-56 overflow-y-auto pr-1 space-y-1 border border-slate-800/80 rounded-xl p-2 bg-slate-900/40">
                        {folderTree.length > 0 ? (
                          folderTree.map((root) => renderFolderNode(root, 0))
                        ) : (
                          <div className="p-4 text-xs sm:text-sm text-slate-400 text-center">
                            Каталог BAS ще не завантажено або порожній.
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Правила сортування деталей та замовлень */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                      <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3">
                        <span className="text-xs sm:text-sm font-bold text-amber-400 block">
                          ✂️ Порядок деталей / виробів для цього типу штор
                        </span>
                        {renderRuleList(
                          activeProfile.itemRules || [],
                          FABRIC_SORT_FIELDS,
                          'bg-amber-950 text-amber-300',
                          (next) => handleUpdateActiveProfile({ itemRules: next })
                        )}
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {FABRIC_SORT_FIELDS.filter((f) => f.field !== 'customParam').map(
                            (def) => {
                              const added = (activeProfile.itemRules || []).some(
                                (r) => r.field === def.field
                              );
                              return (
                                <button
                                  key={def.field}
                                  type="button"
                                  disabled={added}
                                  onClick={() => addProfileItemRule(def.field)}
                                  className={`min-h-[38px] px-2.5 py-1 rounded-lg border text-xs font-bold ${
                                    added
                                      ? 'opacity-35 border-slate-800 text-slate-500 cursor-not-allowed'
                                      : 'bg-slate-900 border-slate-700 hover:border-amber-500 text-slate-200 cursor-pointer'
                                  }`}
                                >
                                  + {def.label}
                                </button>
                              );
                            }
                          )}
                        </div>
                        {renderCustomParamAdder((key) => addProfileItemRule('customParam', key))}
                      </div>

                      <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3">
                        <span className="text-xs sm:text-sm font-bold text-sky-400 block">
                          📦 Порядок замовлень (опційно, перекриває загальний)
                        </span>
                        {renderRuleList(
                          activeProfile.orderRules || [],
                          ORDER_SORT_FIELDS,
                          'bg-sky-950 text-sky-300',
                          (next) => handleUpdateActiveProfile({ orderRules: next })
                        )}
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {ORDER_SORT_FIELDS.map((def) => {
                            const added = (activeProfile.orderRules || []).some(
                              (r) => r.field === def.field
                            );
                            return (
                              <button
                                key={def.field}
                                type="button"
                                disabled={added}
                                onClick={() => addProfileOrderRule(def.field)}
                                className={`min-h-[38px] px-2.5 py-1 rounded-lg border text-xs font-bold ${
                                  added
                                    ? 'opacity-35 border-slate-800 text-slate-500 cursor-not-allowed'
                                    : 'bg-slate-900 border-slate-700 hover:border-sky-500 text-slate-200 cursor-pointer'
                                }`}
                              >
                                + {def.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Живий попередній перегляд розібраних характеристик */}
                    <div className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-2.5">
                      <span className="text-xs sm:text-sm font-bold text-emerald-400 block">
                        👁️ Попередній перегляд розібраних характеристик з поточних замовлень
                      </span>
                      {previewMatches.length === 0 ? (
                        <div className="text-xs sm:text-sm text-slate-400">
                          Немає збігів серед поточних замовлень для обраних папок/товарів БАС.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {previewMatches.map((m, idx) => (
                            <div
                              key={`${m.orderNumber}-${idx}`}
                              className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-xs space-y-1"
                            >
                              <div className="font-bold text-white flex justify-between gap-2">
                                <span className="truncate">{m.parsed.productName}</span>
                                <span className="font-mono text-sky-400 shrink-0">
                                  #{m.orderNumber}
                                </span>
                              </div>
                              <div className="text-slate-300 flex flex-wrap gap-x-3 gap-y-0.5">
                                {m.parsed.fabricOrMaterial && (
                                  <span>🧵 {m.parsed.fabricOrMaterial}</span>
                                )}
                                {m.parsed.systemColor && <span>🎨 {m.parsed.systemColor}</span>}
                                {m.parsed.controlType && <span>🕹️ {m.parsed.controlType}</span>}
                                <span>
                                  📏 {m.parsed.orderWidthMm}×{m.parsed.orderHeightMm} мм
                                </span>
                              </div>
                              {Object.keys(m.parsed.extraParams || {}).length > 0 && (
                                <div className="text-indigo-300 font-mono text-[11px]">
                                  {Object.entries(m.parsed.extraParams)
                                    .slice(0, 4)
                                    .map(([k, v]) => `${k}: ${v}`)
                                    .join(' • ')}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="p-3 bg-slate-950 rounded-2xl border border-slate-800 space-y-2.5 text-xs sm:text-sm">
          <label className="flex items-center gap-3 cursor-pointer min-h-[36px]">
            <input
              type="checkbox"
              checked={config.autoEscalateOnStockArrival}
              onChange={(e) =>
                setConfig({ ...config, autoEscalateOnStockArrival: e.target.checked })
              }
              className="w-5 h-5 rounded border-slate-600 text-amber-500 bg-slate-900 shrink-0"
            />
            <span className="text-slate-200 font-bold">
              Авто-ескалація: піднімати в «⚡ ТЕРМІНОВО» при оприбуткуванні дефіцитного матеріалу
            </span>
          </label>
          <label className="flex items-center gap-3 cursor-pointer min-h-[36px]">
            <input
              type="checkbox"
              checked={config.strictQueueEnforcement}
              onChange={(e) =>
                setConfig({ ...config, strictQueueEnforcement: e.target.checked })
              }
              className="w-5 h-5 rounded border-slate-600 text-sky-500 bg-slate-900 shrink-0"
            />
            <span className="text-slate-200 font-bold">
              Суворий регламент: блокувати взяття нижчих замовлень майстрами
            </span>
          </label>
        </div>

        {saveError && (
          <div className="p-3 rounded-xl bg-rose-950/70 border border-rose-500/70 text-rose-200 text-xs sm:text-sm font-bold">
            ⚠️ {saveError}
          </div>
        )}

        <div className="flex flex-wrap justify-between items-center gap-3 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={() => setConfig(DEFAULT_QUEUE_CONFIG)}
            className="min-h-[42px] px-3 text-xs sm:text-sm text-slate-300 hover:text-amber-300 font-semibold underline cursor-pointer"
          >
            Скинути до стандартних
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="min-h-[44px] px-5 py-2 bg-slate-800 text-slate-200 hover:bg-slate-700 rounded-xl text-xs sm:text-sm font-bold cursor-pointer"
            >
              Скасувати
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="min-h-[44px] px-6 py-2 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white rounded-xl text-xs sm:text-sm font-bold shadow-lg shadow-sky-600/30 cursor-pointer"
            >
              {isSaving ? '⏳ Збереження в BAS...' : 'Зберегти правила в BAS'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};