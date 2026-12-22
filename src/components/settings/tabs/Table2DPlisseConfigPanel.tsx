import React, { useState, useMemo } from 'react';
import type {
  CuttingTableConfig,
  CatalogGroup,
  CatalogItem,
  Plisse2DFoldRule,
  Plisse2DRoundingMode,
} from '../../../types/domain';
import { calculatePlisseFoldsCount } from '../../../utils/plisse2dFormulaEngine';

interface Table2DPlisseConfigPanelProps {
  table: CuttingTableConfig;
  catalogGroups: CatalogGroup[];
  catalogItems: CatalogItem[];
  onUpdateTable: (patch: Partial<CuttingTableConfig>) => void;
}

interface FolderNode extends CatalogGroup {
  children: FolderNode[];
}

type TreePickerMode = 'material' | 'product' | null;

export const Table2DPlisseConfigPanel: React.FC<Table2DPlisseConfigPanelProps> = ({
  table,
  catalogGroups,
  catalogItems,
  onUpdateTable,
}) => {
  const defaultSideMm = table.plissePleatStepMm ?? 20;
  const defaultRounding: Plisse2DRoundingMode = table.plisseRoundingMode || 'ceil';
  const rules: Plisse2DFoldRule[] = table.plisse2dRules || [];

  const [activeRuleId, setActiveRuleId] = useState<string>(rules[0]?.id || '');
  const [treePickerMode, setTreePickerMode] = useState<TreePickerMode>(null);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [treeSearch, setTreeSearch] = useState('');

  // Живий тестер для перевірки розрахунку складок
  const [testWidthMm, setTestWidthMm] = useState<number>(800);
  const [testOrderHeightMm, setTestOrderHeightMm] = useState<number>(2150);

  const activeRule = rules.find((r) => r.id === activeRuleId) || rules[0] || null;

  const folderTree = useMemo<FolderNode[]>(() => {
    const map = new Map<string, FolderNode>();
    const roots: FolderNode[] = [];
    catalogGroups.forEach((g) => map.set(g.id, { ...g, children: [] }));
    catalogGroups.forEach((g) => {
      const node = map.get(g.id)!;
      if (g.parent_id && map.has(g.parent_id)) {
        map.get(g.parent_id)!.children.push(node);
      } else {
        roots.push(node);
      }
    });
    return roots;
  }, [catalogGroups]);

  const handleAddRule = () => {
    const newRule: Plisse2DFoldRule = {
      id: `plisse-rule-${Date.now()}`,
      name: `Правило #${rules.length + 1} (Тканина 15+15 мм)`,
      enabled: true,
      pleatSideMm: 15,
      roundingMode: 'ceil',
      materialFolderIds: [],
      materialItemIds: [],
      productFolderIds: [],
      productItemIds: [],
    };
    const next = [...rules, newRule];
    onUpdateTable({ plisse2dRules: next });
    setActiveRuleId(newRule.id);
  };

  const handleUpdateActiveRule = (patch: Partial<Plisse2DFoldRule>) => {
    if (!activeRule) return;
    const next = rules.map((r) => (r.id === activeRule.id ? { ...r, ...patch } : r));
    onUpdateTable({ plisse2dRules: next });
  };

  const handleDeleteRule = (id: string) => {
    const next = rules.filter((r) => r.id !== id);
    onUpdateTable({ plisse2dRules: next });
    setActiveRuleId(next[0]?.id || '');
  };

  const getPickerSelection = (): { folders: string[]; items: string[] } => {
    if (!activeRule || !treePickerMode) return { folders: [], items: [] };
    if (treePickerMode === 'material') {
      return {
        folders: activeRule.materialFolderIds || [],
        items: activeRule.materialItemIds || [],
      };
    }
    return {
      folders: activeRule.productFolderIds || [],
      items: activeRule.productItemIds || [],
    };
  };

  const updatePickerSelection = (nextFolders: string[], nextItems: string[]) => {
    if (!activeRule || !treePickerMode) return;
    if (treePickerMode === 'material') {
      handleUpdateActiveRule({ materialFolderIds: nextFolders, materialItemIds: nextItems });
    } else {
      handleUpdateActiveRule({ productFolderIds: nextFolders, productItemIds: nextItems });
    }
  };

  const handleToggleFolderInTree = (folderId: string) => {
    const { folders, items } = getPickerSelection();
    const isSelected = folders.includes(folderId);
    const itemsInFolder = catalogItems.filter((it) => it.group_id === folderId).map((it) => it.id);
    const nextFolders = isSelected
      ? folders.filter((id) => id !== folderId)
      : [...folders, folderId];
    const nextItems = isSelected
      ? items.filter((id) => !itemsInFolder.includes(id))
      : items;
    updatePickerSelection(nextFolders, nextItems);
  };

  const handleToggleItemInTree = (itemId: string, folderId: string) => {
    const { folders, items } = getPickerSelection();
    const isItemActive = items.includes(itemId);
    const nextItems = isItemActive ? items.filter((id) => id !== itemId) : [...items, itemId];
    const nextFolders = folders.includes(folderId) ? folders : [...folders, folderId];
    updatePickerSelection(nextFolders, nextItems);
  };

  const collectBranchItems = (node: FolderNode): CatalogItem[] => {
    const direct = catalogItems.filter((it) => it.group_id === node.id);
    const childrenItems = node.children.flatMap((ch) => collectBranchItems(ch));
    return [...direct, ...childrenItems];
  };

  const renderBasTreeNode = (node: FolderNode, depth = 0): React.ReactNode => {
    const { folders, items } = getPickerSelection();
    const isFolderChecked = folders.includes(node.id);
    const directItems = catalogItems.filter((it) => it.group_id === node.id);
    const branchItems = collectBranchItems(node);

    const q = treeSearch.trim().toLowerCase();
    const hasMatchInBranch = q
      ? node.name.toLowerCase().includes(q) ||
        branchItems.some((it) => it.name.toLowerCase().includes(q))
      : true;

    if (!hasMatchInBranch) return null;

    const matchingDirectItems = q
      ? directItems.filter((it) => it.name.toLowerCase().includes(q))
      : directItems;

    const isExpanded = Boolean(expandedFolders[node.id] || q);
    const checkedDirectItems = directItems.filter((it) => items.includes(it.id));

    return (
      <div key={node.id} className="space-y-1">
        <div
          style={{ marginLeft: `${depth * 16}px` }}
          className={`flex items-center justify-between p-1.5 rounded-lg border text-xs ${
            isFolderChecked
              ? 'bg-amber-950/60 border-amber-500/80 text-amber-200'
              : 'bg-slate-900 border-slate-800 text-slate-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {node.children.length > 0 || directItems.length > 0 ? (
              <button
                type="button"
                onClick={() =>
                  setExpandedFolders((prev) => ({ ...prev, [node.id]: !prev[node.id] }))
                }
                className="w-5 h-5 rounded bg-slate-950 text-sky-400 flex items-center justify-center font-mono text-[10px] cursor-pointer shrink-0"
              >
                {isExpanded ? '▼' : '▶'}
              </button>
            ) : (
              <span className="w-5 text-center text-slate-600 text-xs shrink-0">•</span>
            )}

            <input
              type="checkbox"
              checked={isFolderChecked}
              onChange={() => handleToggleFolderInTree(node.id)}
              className="w-3.5 h-3.5 rounded accent-amber-500 cursor-pointer shrink-0"
            />

            <span
              onClick={() =>
                (node.children.length > 0 || directItems.length > 0) &&
                setExpandedFolders((prev) => ({ ...prev, [node.id]: !prev[node.id] }))
              }
              className="font-bold truncate cursor-pointer"
            >
              📁 {node.name}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-[10px] font-mono">
            {checkedDirectItems.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-sky-950 border border-sky-700 text-sky-300 font-bold">
                Товарів: {checkedDirectItems.length}/{directItems.length}
              </span>
            )}
            {directItems.length > 0 && (
              <span className="text-slate-500">{directItems.length} поз.</span>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="space-y-1">
            {node.children.map((ch) => renderBasTreeNode(ch, depth + 1))}

            {matchingDirectItems.length > 0 && (
              <div
                style={{ marginLeft: `${(depth + 1) * 16}px` }}
                className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 py-1"
              >
                {matchingDirectItems.map((it) => {
                  const isItemChecked =
                    items.includes(it.id) || (isFolderChecked && checkedDirectItems.length === 0);
                  return (
                    <label
                      key={it.id}
                      onClick={() => handleToggleItemInTree(it.id, node.id)}
                      className={`p-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 cursor-pointer ${
                        isItemChecked
                          ? 'bg-amber-950/70 border-amber-400 text-white font-bold'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 truncate">
                        <input
                          type="checkbox"
                          checked={isItemChecked}
                          onChange={() => {}}
                          className="w-3.5 h-3.5 rounded accent-amber-500 cursor-pointer"
                        />
                        <span className="truncate">{it.name}</span>
                      </div>
                      <span className="font-mono text-[10px] text-amber-300 shrink-0">
                        {it.unit || 'пог.м'}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const marginHeightMm = table.heightMarginMm ?? 350;
  const totalTestCutHeightMm = testOrderHeightMm + marginHeightMm;
  const activeTestSideMm = activeRule ? activeRule.pleatSideMm : defaultSideMm;
  const activeTestRounding = activeRule ? activeRule.roundingMode : defaultRounding;

  const testCalc = calculatePlisseFoldsCount(
    totalTestCutHeightMm,
    activeTestSideMm,
    activeTestRounding
  );

  return (
    <div className="p-3.5 rounded-xl bg-slate-950 border border-amber-500/60 space-y-3.5 text-xs select-none">
      {/* Шапка та базові параметри Плісе на столі */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
        <div className="flex items-center gap-2">
          <span className="text-lg">🪗</span>
          <div>
            <div className="font-black text-amber-300">
              Режим 2D-Столу Плісе: Підрахунок кількості складок (S + S) замість рулетки
            </div>
            <div className="text-[10px] text-slate-400">
              1 повна складка в коробці = 2 грані (напр. 20 + 20 = 40 мм). Висота з припуском ділиться на (S + S) і округлюється вгору.
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleAddRule}
          className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl cursor-pointer shadow"
        >
          + Інший крок для тканини
        </button>
      </div>

      {/* Стандартний крок складки столу та режим округлення за замовчуванням */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-900/90 p-3 rounded-xl border border-slate-800">
        <div>
          <span className="text-[11px] font-bold text-slate-300 block mb-1.5">
            📏 Базова грань складки S за замовчуванням (1 складка = S + S):
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {[15, 20, 22, 25].map((stepVal) => (
              <button
                key={stepVal}
                type="button"
                onClick={() => onUpdateTable({ plissePleatStepMm: stepVal })}
                className={`px-2.5 py-1 rounded-lg font-mono font-black border cursor-pointer ${
                  defaultSideMm === stepVal
                    ? 'bg-amber-500 border-amber-300 text-slate-950 shadow'
                    : 'bg-slate-950 border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                {stepVal}+{stepVal} ({stepVal * 2} мм)
              </button>
            ))}
            <input
              type="number"
              min={5}
              max={100}
              value={defaultSideMm}
              onChange={(e) =>
                onUpdateTable({ plissePleatStepMm: Math.max(5, Number(e.target.value) || 20) })
              }
              className="w-16 bg-slate-950 border border-amber-500/60 rounded-lg px-2 py-1 text-right font-mono font-black text-amber-300"
              title="Власна глибина 1 грані в мм"
            />
          </div>
        </div>

        <div>
          <span className="text-[11px] font-bold text-slate-300 block mb-1.5">
            🔼 Округлення неповної складки:
          </span>
          <select
            value={defaultRounding}
            onChange={(e) =>
              onUpdateTable({ plisseRoundingMode: e.target.value as Plisse2DRoundingMode })
            }
            className="w-full bg-slate-950 border border-emerald-500/60 rounded-xl px-3 py-1.5 text-emerald-300 font-bold cursor-pointer"
          >
            <option value="ceil">🔼 Завжди ВГОРУ до цілої складки (ROUNDUP — рекомендовано)</option>
            <option value="round">🔄 Математичне до цілої складки (ROUND)</option>
            <option value="half_up">📐 До півскладки / 1 грані (крок 0.5 складки)</option>
          </select>
        </div>
      </div>

      {/* Індивідуальні правила для окремих колекцій тканин (напр. 15 мм замість 20 мм) */}
      {rules.length > 0 && (
        <div className="space-y-2.5 pt-1 border-t border-slate-800">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            <span className="text-[11px] font-bold text-slate-400 mr-1">
              Правила для тканин:
            </span>
            {rules.map((r) => {
              const isAct = activeRule?.id === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setActiveRuleId(r.id)}
                  className={`px-3 py-1 rounded-xl border font-bold whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                    isAct
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200 shadow'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <span>{r.name}</span>
                  <span className="px-1.5 py-0.2 rounded bg-slate-950 font-mono text-[10px] text-amber-300">
                    {r.pleatSideMm}+{r.pleatSideMm} мм
                  </span>
                </button>
              );
            })}
          </div>

          {activeRule && (
            <div className="p-3 bg-slate-900 rounded-xl border border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="text"
                  value={activeRule.name}
                  onChange={(e) => handleUpdateActiveRule({ name: e.target.value })}
                  className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-white font-bold w-56"
                />

                <div className="flex items-center gap-1.5 font-mono">
                  <span className="text-slate-400 text-[11px]">Грань S (мм):</span>
                  <input
                    type="number"
                    min={5}
                    max={100}
                    value={activeRule.pleatSideMm}
                    onChange={(e) =>
                      handleUpdateActiveRule({
                        pleatSideMm: Math.max(5, Number(e.target.value) || 20),
                      })
                    }
                    className="w-16 bg-slate-950 border border-amber-500 rounded-lg px-2 py-1 text-right font-black text-amber-300"
                  />
                  <span className="text-amber-300 font-bold">
                    (= {activeRule.pleatSideMm * 2} мм складка)
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setTreePickerMode(treePickerMode === 'material' ? null : 'material')
                    }
                    className={`px-2.5 py-1.5 rounded-xl border font-bold cursor-pointer ${
                      treePickerMode === 'material'
                        ? 'bg-amber-500 border-amber-400 text-slate-950 font-black'
                        : 'bg-slate-950 border-teal-500/60 text-teal-300'
                    }`}
                  >
                    🧵 Тканини з BAS ({activeRule.materialFolderIds?.length || 0} пап. /{' '}
                    {activeRule.materialItemIds?.length || 0} тов.)
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setTreePickerMode(treePickerMode === 'product' ? null : 'product')
                    }
                    className={`px-2.5 py-1.5 rounded-xl border font-bold cursor-pointer ${
                      treePickerMode === 'product'
                        ? 'bg-amber-500 border-amber-400 text-slate-950 font-black'
                        : 'bg-slate-950 border-sky-500/60 text-sky-300'
                    }`}
                  >
                    📦 Вироби ({activeRule.productFolderIds?.length || 0} пап.)
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteRule(activeRule.id)}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-950/70 hover:bg-rose-800 border border-rose-700 text-rose-200 font-bold cursor-pointer"
                  >
                    🗑️
                  </button>
                </div>
              </div>

              {treePickerMode && (
                <div className="p-3 bg-slate-950 border-2 border-amber-500/70 rounded-xl space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-amber-300">
                      {treePickerMode === 'material'
                        ? '🧵 Оберіть папки або тканини Плісе з цим кроком складки:'
                        : '📦 Оберіть папки або системи Плісе з цим кроком складки:'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTreePickerMode(null)}
                      className="text-slate-400 hover:text-white font-bold cursor-pointer"
                    >
                      ✕ Згорнути
                    </button>
                  </div>

                  <input
                    type="text"
                    value={treeSearch}
                    onChange={(e) => setTreeSearch(e.target.value)}
                    placeholder="🔍 Пошук тканини або папки в каталозі BAS..."
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-white"
                  />

                  <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                    {folderTree.map((rootNode) => renderBasTreeNode(rootNode, 0))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Живий тестер для майстра */}
      <div className="p-3 bg-slate-900/90 rounded-xl border border-emerald-500/50 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-bold text-emerald-300">
            🧪 Як це бачитиме порізчик на 2D-столі:
          </span>
          <div className="px-3 py-1 rounded-xl bg-emerald-950 border border-emerald-400 font-mono font-black text-sm text-white">
            ✂️ Ширина: <span className="text-amber-300">{testWidthMm} мм</span> | 🪗 Відрахувати:{' '}
            <span className="text-emerald-300">{testCalc.roundedFolds} складок</span>{' '}
            <span className="text-[11px] text-slate-300">
              ({testCalc.pleatSideMm}+{testCalc.pleatSideMm} мм • точно {testCalc.exactFolds})
            </span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
          <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800 flex items-center justify-between">
            <span className="text-slate-400">Ширина W (мм):</span>
            <input
              type="number"
              value={testWidthMm}
              onChange={(e) => setTestWidthMm(Number(e.target.value) || 0)}
              className="w-20 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-right text-white font-bold"
            />
          </div>
          <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800 flex items-center justify-between">
            <span className="text-slate-400">Чиста висота H (мм):</span>
            <input
              type="number"
              value={testOrderHeightMm}
              onChange={(e) => setTestOrderHeightMm(Number(e.target.value) || 0)}
              className="w-20 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-right text-white font-bold"
            />
          </div>
          <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800 flex items-center justify-between">
            <span className="text-slate-400">З припуском (+{marginHeightMm} мм):</span>
            <b className="text-amber-300">{totalTestCutHeightMm} мм</b>
          </div>
        </div>
      </div>
    </div>
  );
};