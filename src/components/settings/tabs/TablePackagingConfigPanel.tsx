import React, { useState, useMemo } from 'react';
import type {
  CuttingTableConfig,
  CatalogGroup,
  CatalogItem,
  TablePackagingRuleItem,
  TablePackagingRuleType,
} from '../../../types/domain';

interface TablePackagingConfigPanelProps {
  table: CuttingTableConfig;
  catalogGroups: CatalogGroup[];
  catalogItems: CatalogItem[];
  onUpdateTable: (patch: Partial<CuttingTableConfig>) => void;
}

interface FolderNode extends CatalogGroup {
  children: FolderNode[];
}

const isLinearUnit = (unit?: string): boolean => {
  const u = (unit || '').toLowerCase().trim();
  return u.includes('пог') || u === 'м' || u === 'м.п.' || u === 'мп';
};

export const TablePackagingConfigPanel: React.FC<TablePackagingConfigPanelProps> = ({
  table,
  catalogGroups,
  catalogItems,
  onUpdateTable,
}) => {
  const [isTreeOpen, setIsTreeOpen] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');

  const rules: TablePackagingRuleItem[] = table.packagingRules || [];
  const defaultMarginMm = table.standardPackagingMarginMm ?? 150;
  const allowUsed = table.allowUsedPackaging !== false;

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

  const defaultRuleForCatalogItem = (item: CatalogItem): TablePackagingRuleItem => {
    const linear = isLinearUnit(item.unit);
    return {
      itemId: item.id,
      name: item.name,
      unit: item.unit || (linear ? 'пог.м' : 'шт'),
      ruleType: linear ? 'by_size_per_curtain' : 'standard_variant',
      marginMm: linear ? defaultMarginMm : 0,
      fixedQtyPerCurtain: 1,
      defaultQty: 1,
    };
  };

  const handleToggleCatalogItem = (item: CatalogItem) => {
    const exists = rules.some((r) => r.itemId === item.id);
    const nextRules = exists
      ? rules.filter((r) => r.itemId !== item.id)
      : [...rules, defaultRuleForCatalogItem(item)];
    onUpdateTable({ packagingRules: nextRules });
  };

  // Рекурсивно збирає всі товари поточної папки та всіх її вкладених підпапок
  const collectBranchItems = (node: FolderNode): CatalogItem[] => {
    const direct = catalogItems.filter((it) => it.group_id === node.id);
    const fromChildren = node.children.flatMap((ch) => collectBranchItems(ch));
    return [...direct, ...fromChildren];
  };

  const handleToggleWholeFolder = (node: FolderNode) => {
    const branchItems = collectBranchItems(node);
    if (branchItems.length === 0) return;

    const allSelected = branchItems.every((it) => rules.some((r) => r.itemId === it.id));
    if (allSelected) {
      const removeIds = new Set(branchItems.map((it) => it.id));
      onUpdateTable({
        packagingRules: rules.filter((r) => !removeIds.has(r.itemId)),
      });
    } else {
      const existingIds = new Set(rules.map((r) => r.itemId));
      const added = branchItems
        .filter((it) => !existingIds.has(it.id))
        .map(defaultRuleForCatalogItem);
      onUpdateTable({
        packagingRules: [...rules, ...added],
      });
    }
  };

  const handleUpdateRule = (itemId: string, patch: Partial<TablePackagingRuleItem>) => {
    const nextRules = rules.map((r) => (r.itemId === itemId ? { ...r, ...patch } : r));
    onUpdateTable({ packagingRules: nextRules });
  };

  const handleRemoveRule = (itemId: string) => {
    onUpdateTable({
      packagingRules: rules.filter((r) => r.itemId !== itemId),
    });
  };

  const renderFolderNode = (node: FolderNode, depth = 0): React.ReactNode => {
    const folderItems = catalogItems.filter((it) => it.group_id === node.id);
    const branchItems = collectBranchItems(node);

    const q = searchQuery.trim().toLowerCase();
    const matchingDirectItems = q
      ? folderItems.filter((it) => it.name.toLowerCase().includes(q))
      : folderItems;

    const hasMatchingInBranch = q
      ? node.name.toLowerCase().includes(q) ||
        branchItems.some((it) => it.name.toLowerCase().includes(q))
      : true;

    if (!hasMatchingInBranch) return null;

    const isExpanded = Boolean(expandedFolders[node.id] || q);
    const selectedCount = branchItems.filter((it) =>
      rules.some((r) => r.itemId === it.id)
    ).length;

    return (
      <div key={node.id} className="space-y-1">
        <div
          style={{ marginLeft: `${depth * 16}px` }}
          className="flex items-center justify-between p-1.5 rounded-lg bg-slate-900/95 border border-slate-800 text-xs"
        >
          <div
            onClick={() =>
              setExpandedFolders((prev) => ({ ...prev, [node.id]: !prev[node.id] }))
            }
            className="flex items-center gap-2 cursor-pointer flex-1 min-w-0"
          >
            {node.children.length > 0 || folderItems.length > 0 ? (
              <span className="w-5 h-5 rounded bg-slate-950 text-sky-400 flex items-center justify-center font-mono text-[10px] shrink-0">
                {isExpanded ? '▼' : '▶'}
              </span>
            ) : (
              <span className="w-5 text-center text-slate-600 text-xs shrink-0">•</span>
            )}
            <span className="font-bold text-slate-200 truncate">📁 {node.name}</span>
            {node.children.length > 0 && (
              <span className="px-1.5 py-0.2 rounded bg-slate-950 border border-slate-700 text-[10px] font-mono text-amber-300 shrink-0">
                Підпапок: {node.children.length}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {selectedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-purple-950 border border-purple-600 text-purple-300 font-mono text-[10px] font-bold">
                Обрано: {selectedCount}
              </span>
            )}
            {branchItems.length > 0 && (
              <button
                type="button"
                onClick={() => handleToggleWholeFolder(node)}
                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-sky-300 text-[10px] font-bold cursor-pointer"
              >
                Усю гілку ({branchItems.length})
              </button>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="space-y-1">
            {/* 1. Спочатку завжди виводимо вкладені ПІДПАПКИ наступного рівня */}
            {node.children.map((ch) => renderFolderNode(ch, depth + 1))}

            {/* 2. Після підпапок виводимо товари поточної папки */}
            {matchingDirectItems.length > 0 && (
              <div
                style={{ marginLeft: `${(depth + 1) * 16}px` }}
                className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 py-1"
              >
                {matchingDirectItems.map((it) => {
                  const isChecked = rules.some((r) => r.itemId === it.id);
                  return (
                    <label
                      key={it.id}
                      className={`p-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 cursor-pointer ${
                        isChecked
                          ? 'bg-purple-950/60 border-purple-400 text-white font-bold'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 truncate">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleCatalogItem(it)}
                          className="w-3.5 h-3.5 rounded accent-purple-500 cursor-pointer"
                        />
                        <span className="truncate">{it.name}</span>
                      </div>
                      <span className="font-mono text-[10px] text-amber-300 shrink-0">
                        {it.unit || 'шт'}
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

  return (
    <div className="p-3 rounded-xl bg-slate-900/95 border border-purple-500/50 space-y-3 text-xs">
      {/* Верхній рядок: режим столу + Б/В тара + базовий запас мм */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
        <span className="font-black text-purple-300 flex items-center gap-1.5">
          <span>📦</span>
          <span>Налаштування пакування столу ({rules.length} поз.):</span>
        </span>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950 border border-emerald-600/60 text-emerald-300 font-bold cursor-pointer">
            <input
              type="checkbox"
              checked={allowUsed}
              onChange={(e) => onUpdateTable({ allowUsedPackaging: e.target.checked })}
              className="w-3.5 h-3.5 rounded accent-emerald-500 cursor-pointer"
            />
            <span>♻️ Дозволити Б/В тару (без списання)</span>
          </label>

          <button
            type="button"
            onClick={() => setIsTreeOpen(!isTreeOpen)}
            className={`px-2.5 py-1 rounded-lg font-bold border cursor-pointer transition-all ${
              isTreeOpen
                ? 'bg-amber-500 border-amber-400 text-slate-950'
                : 'bg-purple-950/80 hover:bg-purple-900 border-purple-500 text-purple-200'
            }`}
          >
            {isTreeOpen ? '✕ Згорнути каталог BAS' : '➕ Обрати упаковку з BAS'}
          </button>
        </div>
      </div>

      {/* Базовий запас довжини для рукава / погонажу */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-950 p-2.5 rounded-xl border border-slate-800">
        <div>
          <span className="text-[11px] font-bold text-white block">
            📏 Базовий запас довжини для пакування в м.п. (рукав ПЕ / картон під розмір):
          </span>
          <span className="text-[10px] text-slate-400">
            Додається до ширини виробу (наприклад: штора 800 мм + запас {defaultMarginMm} мм ={' '}
            {((800 + defaultMarginMm) / 1000).toFixed(2)} м.п.)
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-slate-400 text-[11px]">+</span>
          <input
            type="number"
            step="10"
            min="0"
            value={defaultMarginMm}
            onChange={(e) =>
              onUpdateTable({ standardPackagingMarginMm: Math.max(0, Number(e.target.value)) })
            }
            className="w-20 bg-slate-900 border border-purple-500/60 rounded-lg px-2 py-1 text-right text-amber-300 font-mono font-black"
          />
          <span className="text-slate-400 font-mono text-[11px]">мм</span>
        </div>
      </div>

      {/* Дерево вибору пакування з каталогу BAS */}
      {isTreeOpen && (
        <div className="p-3 bg-slate-950 border border-purple-500/60 rounded-xl space-y-2">
          <input
            type="text"
            placeholder="🔍 Пошук упаковки (рукав, коробка, стрейч, механізм)..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white focus:outline-none focus:border-purple-400"
          />
          <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
            {folderTree.map((root) => renderFolderNode(root, 0))}
          </div>
        </div>
      )}

      {/* Таблиця налаштованих правил по кожній позиції пакування */}
      {rules.length === 0 ? (
        <div className="p-2.5 bg-slate-950/60 border border-slate-800 rounded-xl text-[11px] text-slate-400">
          Позиції пакування ще не вибрані тут у картці столу (використовуватимуться позиції з етапу маршруту або натисніть «➕ Обрати упаковку з BAS»).
        </div>
      ) : (
        <div className="space-y-2">
          {rules.map((rule) => {
            const isBySize =
              rule.ruleType === 'by_size_per_curtain' || rule.ruleType === 'by_size_per_order';
            const isFixedPerCurtain = rule.ruleType === 'fixed_per_curtain';

            return (
              <div
                key={rule.itemId}
                className="p-2.5 bg-slate-950 border border-slate-800 rounded-xl flex flex-col gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-white truncate">{rule.name}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-amber-300 font-mono text-[10px] shrink-0">
                      {rule.unit}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveRule(rule.itemId)}
                    className="text-rose-400 hover:text-rose-300 font-bold text-xs px-1.5 cursor-pointer"
                    title="Прибрати зі столу"
                  >
                    ✕
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-900">
                  <select
                    value={rule.ruleType}
                    onChange={(e) =>
                      handleUpdateRule(rule.itemId, {
                        ruleType: e.target.value as TablePackagingRuleType,
                      })
                    }
                    className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-sky-300 font-bold cursor-pointer flex-1 min-w-[210px]"
                  >
                    <option value="standard_variant">
                      📦 Стандартний варіант (на вибір працівника)
                    </option>
                    <option value="by_size_per_curtain">
                      📐 Під розмір кожної штори + Запас мм (рукав м.п.)
                    </option>
                    <option value="by_size_per_order">
                      📏 Під габарит пачки + Запас мм (спільний короб/тубус)
                    </option>
                    <option value="fixed_per_curtain">
                      🎞️ Фіксована норма на 1 штору (стрейч-граната / скотч)
                    </option>
                  </select>

                  {isBySize && (
                    <div className="flex items-center gap-1.5 bg-slate-900 px-2.5 py-1 rounded-lg border border-amber-600/50">
                      <span className="text-[10px] text-amber-300 font-bold">
                        Запас довжини: +
                      </span>
                      <input
                        type="number"
                        step="10"
                        min="0"
                        value={rule.marginMm ?? defaultMarginMm}
                        onChange={(e) =>
                          handleUpdateRule(rule.itemId, {
                            marginMm: Math.max(0, Number(e.target.value)),
                          })
                        }
                        className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-right font-mono font-black text-amber-300"
                      />
                      <span className="text-[10px] text-slate-400 font-mono">мм</span>
                    </div>
                  )}

                  {isFixedPerCurtain && (
                    <div className="flex items-center gap-1.5 bg-slate-900 px-2.5 py-1 rounded-lg border border-teal-600/50">
                      <span className="text-[10px] text-teal-300 font-bold">
                        Норма на 1 штору:
                      </span>
                      <input
                        type="number"
                        step="0.01"
                        min="0.001"
                        value={rule.fixedQtyPerCurtain ?? 1}
                        onChange={(e) =>
                          handleUpdateRule(rule.itemId, {
                            fixedQtyPerCurtain: Math.max(0, Number(e.target.value)),
                          })
                        }
                        className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-right font-mono font-black text-teal-300"
                      />
                      <span className="text-[10px] text-slate-400 font-mono">{rule.unit}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};