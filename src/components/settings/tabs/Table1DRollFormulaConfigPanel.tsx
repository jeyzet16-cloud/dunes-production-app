import React, { useState, useMemo } from 'react';
import type { CuttingTableConfig, CatalogGroup, CatalogItem } from '../../../types/domain';
import {
  evaluateExcelFormula,
  FORMULA_VARIABLES_CHEATSHEET,
  type Roll1DFormulaRule,
} from '../../../utils/roll1dFormulaEngine';

interface Table1DRollFormulaConfigPanelProps {
  table: CuttingTableConfig;
  catalogGroups: CatalogGroup[];
  catalogItems: CatalogItem[];
  onUpdateTable: (patch: Partial<CuttingTableConfig>) => void;
}

interface FolderNode extends CatalogGroup {
  children: FolderNode[];
}

type TreePickerMode = 'product' | 'material' | 'counter' | null;

export const Table1DRollFormulaConfigPanel: React.FC<Table1DRollFormulaConfigPanelProps> = ({
  table,
  catalogGroups,
  catalogItems,
  onUpdateTable,
}) => {
  const useFormulas = (table as any).use1dRollFormula !== false;
  const rules: Roll1DFormulaRule[] = (table as any).roll1dFormulas || [];

  const [activeRuleId, setActiveRuleId] = useState<string>(rules[0]?.id || '');
  const [focusedField, setFocusedField] = useState<'lengthFormula' | 'countFormula'>('lengthFormula');
  const [treePickerMode, setTreePickerMode] = useState<TreePickerMode>(null);
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [treeSearch, setTreeSearch] = useState('');

  // Параметри живого тестера
  const [testW, setTestW] = useState<number>(2450);
  const [testH, setTestH] = useState<number>(2500);
  const [testM, setTestM] = useState<number>(53.55);
  const [testC, setTestC] = useState<number>(0);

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

  const handleToggleMasterSwitch = (enabled: boolean) => {
    onUpdateTable({ use1dRollFormula: enabled } as any);
  };

  const handleAddRule = () => {
    const newRule: Roll1DFormulaRule = {
      id: `formula-1d-${Date.now()}`,
      name: `Формула #${rules.length + 1} (Вертикальні ламелі)`,
      enabled: true,
      productFolderIds: [],
      productItemIds: [],
      materialFolderIds: [],
      materialItemIds: [],
      counterFolderIds: [],
      counterItemIds: [],
      lengthFormula: 'H + 50',
      countFormula: 'ROUND(M_MM / L; 0)',
    };
    const next = [...rules, newRule];
    onUpdateTable({ use1dRollFormula: true, roll1dFormulas: next } as any);
    setActiveRuleId(newRule.id);
  };

  const handleUpdateActiveRule = (patch: Partial<Roll1DFormulaRule>) => {
    if (!activeRule) return;
    const next = rules.map((r) => (r.id === activeRule.id ? { ...r, ...patch } : r));
    onUpdateTable({ roll1dFormulas: next } as any);
  };

  const handleDeleteRule = (id: string) => {
    const next = rules.filter((r) => r.id !== id);
    onUpdateTable({ roll1dFormulas: next } as any);
    setActiveRuleId(next[0]?.id || '');
  };

  const insertSnippetIntoFocusedFormula = (snippet: string) => {
    if (!activeRule) return;
    const currentVal = activeRule[focusedField] || '';
    const needsSpace =
      currentVal.length > 0 && !currentVal.endsWith(' ') && !currentVal.endsWith('(') && !currentVal.endsWith(';');
    handleUpdateActiveRule({
      [focusedField]: `${currentVal}${needsSpace ? ' ' : ''}${snippet}`,
    });
  };

  // Отримання та оновлення масивів папок/товарів для відкритого режиму дерева BAS
  const getPickerSelection = (): { folders: string[]; items: string[] } => {
    if (!activeRule || !treePickerMode) return { folders: [], items: [] };
    if (treePickerMode === 'product') {
      return {
        folders: activeRule.productFolderIds || [],
        items: activeRule.productItemIds || [],
      };
    }
    if (treePickerMode === 'material') {
      return {
        folders: activeRule.materialFolderIds || [],
        items: activeRule.materialItemIds || [],
      };
    }
    return {
      folders: activeRule.counterFolderIds || [],
      items: activeRule.counterItemIds || [],
    };
  };

  const updatePickerSelection = (nextFolders: string[], nextItems: string[]) => {
    if (!activeRule || !treePickerMode) return;
    if (treePickerMode === 'product') {
      handleUpdateActiveRule({ productFolderIds: nextFolders, productItemIds: nextItems });
    } else if (treePickerMode === 'material') {
      handleUpdateActiveRule({ materialFolderIds: nextFolders, materialItemIds: nextItems });
    } else {
      handleUpdateActiveRule({ counterFolderIds: nextFolders, counterItemIds: nextItems });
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
              ? 'bg-teal-950/60 border-teal-500/80 text-teal-200'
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
              className="w-3.5 h-3.5 rounded accent-teal-500 cursor-pointer shrink-0"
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
                          ? 'bg-teal-950/70 border-teal-400 text-white font-bold'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 truncate">
                        <input
                          type="checkbox"
                          checked={isItemChecked}
                          onChange={() => {}}
                          className="w-3.5 h-3.5 rounded accent-teal-500 cursor-pointer"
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

  // Обчислення для живого тестера
  const testMm = Math.round(testM * 1000);
  const testCtx = {
    W: testW,
    H: testH,
    M: testM,
    M_MM: testMm,
    SUM_M: testM,
    SUM_M_MM: testMm,
    C: testC,
    Q: 1,
    L: testH + 50,
  };
  const previewLengthMm = activeRule
    ? Math.round(evaluateExcelFormula(activeRule.lengthFormula, testCtx))
    : 0;
  const previewCount = activeRule
    ? Math.round(
        evaluateExcelFormula(activeRule.countFormula, {
          ...testCtx,
          L: previewLengthMm > 0 ? previewLengthMm : 1,
        })
      )
    : 0;

  return (
    <div className="p-3.5 rounded-xl bg-slate-900/95 border border-teal-500/50 space-y-3.5 text-xs select-none">
      {/* Шапка та головний перемикач Використовувати формулу чи ні */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
        <div className="flex items-center gap-2">
          <span className="text-lg">🧮</span>
          <div>
            <div className="font-black text-teal-300">
              Формули розрахунку смуг та довжини для 1D-Рулонів (як в Excel)
            </div>
            <div className="text-[10px] text-slate-400">
              Прив&apos;яжіть формулу до виробів з BAS, щоб автоматично ділити загальний метраж тканини на кількість і довжину смужок.
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className={`px-3 py-1.5 rounded-xl border font-black cursor-pointer flex items-center gap-2 transition-all ${
              useFormulas
                ? 'bg-emerald-950 border-emerald-500 text-emerald-300'
                : 'bg-slate-950 border-slate-700 text-slate-400'
            }`}
          >
            <input
              type="checkbox"
              checked={useFormulas}
              onChange={(e) => handleToggleMasterSwitch(e.target.checked)}
              className="w-4 h-4 rounded accent-emerald-500 cursor-pointer"
            />
            <span>{useFormulas ? '🟢 Формули УВІМКНЕНО' : '⚪ Формули ВИМКНЕНО (1 штора = 1 відріз)'}</span>
          </label>

          <button
            type="button"
            onClick={handleAddRule}
            className="px-3 py-1.5 bg-teal-600 hover:bg-teal-500 text-white font-black rounded-xl cursor-pointer shadow"
          >
            + Додати формулу виробу
          </button>
        </div>
      </div>

      {useFormulas && rules.length === 0 && (
        <div className="p-4 text-center bg-slate-950/70 rounded-xl border border-slate-800 text-slate-400">
          Немає доданих формул. Натисніть <b>«+ Додати формулу виробу»</b> зверху, щоб прив&apos;язати розрахунок до папки BAS (наприклад, «Вертикальні 127 мм»).
        </div>
      )}

      {useFormulas && rules.length > 0 && (
        <div className="space-y-3">
          {/* Вкладки створених правил для різних виробів */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {rules.map((r) => {
              const isAct = activeRule?.id === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setActiveRuleId(r.id)}
                  className={`px-3 py-1.5 rounded-xl border font-bold whitespace-nowrap flex items-center gap-2 cursor-pointer transition-all ${
                    isAct
                      ? 'bg-teal-600/30 border-teal-400 text-white shadow'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={r.enabled}
                    onChange={(e) => {
                      e.stopPropagation();
                      const next = rules.map((item) =>
                        item.id === r.id ? { ...item, enabled: e.target.checked } : item
                      );
                      onUpdateTable({ roll1dFormulas: next } as any);
                    }}
                    className="w-3.5 h-3.5 rounded accent-emerald-500 cursor-pointer"
                    title="Увімкнути / вимкнути це правило"
                  />
                  <span>{r.name}</span>
                </button>
              );
            })}
          </div>

          {activeRule && (
            <div className="p-3.5 bg-slate-950 rounded-2xl border border-slate-800 space-y-3.5">
              {/* Назва правила + кнопки прив'язки до дерева BAS */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <input
                  type="text"
                  value={activeRule.name}
                  onChange={(e) => handleUpdateActiveRule({ name: e.target.value })}
                  className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-white font-bold w-64 focus:outline-none focus:border-teal-400"
                  placeholder="Назва формули (напр. Вертикальні 127 мм)..."
                />

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setTreePickerMode(treePickerMode === 'product' ? null : 'product')
                    }
                    className={`px-2.5 py-1.5 rounded-xl border font-bold cursor-pointer ${
                      treePickerMode === 'product'
                        ? 'bg-amber-500 border-amber-400 text-slate-950 font-black'
                        : 'bg-slate-900 border-sky-500/60 text-sky-300'
                    }`}
                  >
                    📦 Вироби з BAS ({activeRule.productFolderIds?.length || 0} пап. /{' '}
                    {activeRule.productItemIds?.length || 0} тов.)
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setTreePickerMode(treePickerMode === 'material' ? null : 'material')
                    }
                    className={`px-2.5 py-1.5 rounded-xl border font-bold cursor-pointer ${
                      treePickerMode === 'material'
                        ? 'bg-amber-500 border-amber-400 text-slate-950 font-black'
                        : 'bg-slate-900 border-teal-500/60 text-teal-300'
                    }`}
                  >
                    🧵 Тканини / Матеріали ({activeRule.materialFolderIds?.length || 0} пап. /{' '}
                    {activeRule.materialItemIds?.length || 0} тов.)
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setTreePickerMode(treePickerMode === 'counter' ? null : 'counter')
                    }
                    className={`px-2.5 py-1.5 rounded-xl border font-bold cursor-pointer ${
                      treePickerMode === 'counter'
                        ? 'bg-amber-500 border-amber-400 text-slate-950 font-black'
                        : 'bg-slate-900 border-purple-500/60 text-purple-300'
                    }`}
                  >
                    🔢 Деталь-лічильник C ({activeRule.counterFolderIds?.length || 0} пап. /{' '}
                    {activeRule.counterItemIds?.length || 0} тов.)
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

              {/* Відкрите дерево папок BAS для обраної кнопки (Вироби / Матеріали / Лічильник C) */}
              {treePickerMode && (
                <div className="p-3 bg-slate-900 border-2 border-amber-500/70 rounded-xl space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black text-amber-300">
                      {treePickerMode === 'product'
                        ? '📦 Оберіть папки або вироби в дереві BAS, для яких діє ця формула:'
                        : treePickerMode === 'material'
                        ? '🧵 Оберіть папки або матеріали в дереві BAS (якщо нічого не обрано — діє на всі 1D-тканини виробу):'
                        : '🔢 Оберіть у дереві BAS номенклатуру-лічильник C (напр. Вантаж ламелі, Тримач ламелі, Бігунок):'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTreePickerMode(null)}
                      className="text-slate-400 hover:text-white font-bold cursor-pointer"
                    >
                      ✕ Згорнути дерево
                    </button>
                  </div>

                  <input
                    type="text"
                    value={treeSearch}
                    onChange={(e) => setTreeSearch(e.target.value)}
                    placeholder="🔍 Швидкий пошук у дереві каталогу BAS..."
                    className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-1.5 text-white focus:outline-none focus:border-amber-400"
                  />

                  <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
                    {folderTree.map((rootNode) => renderBasTreeNode(rootNode, 0))}
                  </div>
                </div>
              )}

              {/* ШПАРГАЛКА ЗМІННИХ ТА ФУНКЦІЙ EXCEL */}
              <div className="p-3 bg-slate-900 rounded-xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black text-amber-300">
                    📌 Шпаргалка змінних та функцій Excel (натисніть, щоб вставити у{' '}
                    <u className="text-sky-300">
                      {focusedField === 'lengthFormula'
                        ? 'Формулу №1: Довжина 1 смужки'
                        : 'Формулу №2: Кількість смужок'}
                    </u>
                    ):
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                  {FORMULA_VARIABLES_CHEATSHEET.map((item) => (
                    <button
                      key={item.tag}
                      type="button"
                      onClick={() => insertSnippetIntoFocusedFormula(item.tag)}
                      className="p-1.5 rounded-lg bg-slate-950 hover:bg-teal-950/80 border border-slate-800 hover:border-teal-400 text-left transition-all cursor-pointer flex flex-col justify-between"
                    >
                      <div className="font-mono font-black text-teal-300 text-[11px]">
                        + {item.label}
                      </div>
                      <div className="text-[10px] text-slate-400 leading-tight mt-0.5">
                        {item.description}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Поля вводу двох формул */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1">
                  <label className="font-black text-amber-300 block">
                    1. Формула ДОВЖИНИ 1-ї смужки (L, у мм):
                  </label>
                  <input
                    type="text"
                    value={activeRule.lengthFormula}
                    onFocus={() => setFocusedField('lengthFormula')}
                    onChange={(e) => handleUpdateActiveRule({ lengthFormula: e.target.value })}
                    className={`w-full bg-slate-950 border rounded-xl px-3 py-2 font-mono font-black text-sm text-amber-300 focus:outline-none ${
                      focusedField === 'lengthFormula'
                        ? 'border-amber-400 ring-1 ring-amber-400/40'
                        : 'border-slate-700'
                    }`}
                    placeholder="Наприклад: H + 50"
                  />
                  <span className="text-[10px] text-slate-400 block">
                    Приклад для вертикальних: <b className="text-slate-200 font-mono">H + 50</b> або{' '}
                    <b className="text-slate-200 font-mono">IF(C &gt; 0; ROUND(SUM_M_MM / C; 0); H + 50)</b>
                  </span>
                </div>

                <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 space-y-1">
                  <label className="font-black text-sky-300 block">
                    2. Формула КІЛЬКОСТІ смужок кожної тканини (N, у шт):
                  </label>
                  <input
                    type="text"
                    value={activeRule.countFormula}
                    onFocus={() => setFocusedField('countFormula')}
                    onChange={(e) => handleUpdateActiveRule({ countFormula: e.target.value })}
                    className={`w-full bg-slate-950 border rounded-xl px-3 py-2 font-mono font-black text-sm text-sky-300 focus:outline-none ${
                      focusedField === 'countFormula'
                        ? 'border-sky-400 ring-1 ring-sky-400/40'
                        : 'border-slate-700'
                    }`}
                    placeholder="Наприклад: ROUND(M_MM / L; 0)"
                  />
                  <span className="text-[10px] text-slate-400 block">
                    Стандартно: <b className="text-slate-200 font-mono">ROUND(M_MM / L; 0)</b> — ділить метраж кожної тканини з 1С на довжину 1 смужки L.
                  </span>
                </div>
              </div>

              {/* Живий калькулятор-перевірка формули */}
              <div className="p-3 bg-slate-900/90 rounded-xl border border-teal-500/40 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-teal-300">
                    🧪 Жива перевірка формули (підставте дані замовлення):
                  </span>
                  <span className="px-3 py-1 rounded-lg bg-emerald-950 border border-emerald-500 font-mono font-black text-emerald-300">
                    ➔ Довжина 1 смужки L = {previewLengthMm} мм | Кількість N = {previewCount} шт
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                  <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800 flex items-center justify-between">
                    <span className="text-slate-400">W (мм):</span>
                    <input
                      type="number"
                      value={testW}
                      onChange={(e) => setTestW(Number(e.target.value) || 0)}
                      className="w-20 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-right text-white font-bold"
                    />
                  </div>
                  <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800 flex items-center justify-between">
                    <span className="text-slate-400">H (мм):</span>
                    <input
                      type="number"
                      value={testH}
                      onChange={(e) => setTestH(Number(e.target.value) || 0)}
                      className="w-20 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-right text-white font-bold"
                    />
                  </div>
                  <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800 flex items-center justify-between">
                    <span className="text-slate-400">M (пог.м):</span>
                    <input
                      type="number"
                      step="0.05"
                      value={testM}
                      onChange={(e) => setTestM(Number(e.target.value) || 0)}
                      className="w-20 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-right text-amber-300 font-bold"
                    />
                  </div>
                  <div className="bg-slate-950 p-1.5 rounded-lg border border-slate-800 flex items-center justify-between">
                    <span className="text-slate-400">Лічильник C:</span>
                    <input
                      type="number"
                      value={testC}
                      onChange={(e) => setTestC(Number(e.target.value) || 0)}
                      className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-right text-purple-300 font-bold"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};