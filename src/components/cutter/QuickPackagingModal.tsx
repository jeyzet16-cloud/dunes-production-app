import React, { useState, useMemo, useEffect } from 'react';
import type {
  RouteStepConfig,
  CatalogItem,
  ConsumedPackagingItem,
  CuttingTableConfig,
  TablePackagingRuleItem,
  ProductPackagingDimension,
} from '../../types/domain';
import { getTechnologySettings, getCachedCatalogGroups } from '../../utils/fabricParser';

interface QuickPackagingModalProps {
  isOpen: boolean;
  onClose: () => void;
  stepConfig: RouteStepConfig | null;
  tableConfig?: CuttingTableConfig;
  orderNumber: string;
  maxProductWidthMm: number;
  productDimensions?: ProductPackagingDimension[];
  catalogItems: CatalogItem[];
  onConfirm: (packaging: ConsumedPackagingItem[]) => void;
}

interface ExpandedCurtainPiece {
  curtainIndex: number;
  label: string;
  orderNumber: string;
  widthMm: number;
  bundleIndex: number;
}

interface BundleConfigState {
  bundleNumber: number;
  selectedRuleItemId: string;
  marginMm: number;
  mode: 'shared_sleeve' | 'per_curtain';
}

const isLinearUnit = (unit?: string): boolean => {
  const u = (unit || '').toLowerCase().trim();
  return u.includes('пог') || u === 'м' || u === 'м.п.' || u === 'мп';
};

export const QuickPackagingModal: React.FC<QuickPackagingModalProps> = ({
  isOpen,
  onClose,
  stepConfig,
  tableConfig,
  orderNumber,
  maxProductWidthMm,
  productDimensions = [],
  catalogItems,
  onConfirm,
}) => {
  const settings = useMemo(() => getTechnologySettings(), []);
  const catalogGroups = useMemo(() => getCachedCatalogGroups(), []);

  const assignedTable = useMemo<CuttingTableConfig | undefined>(() => {
    if (tableConfig) return tableConfig;
    if (!stepConfig) return undefined;
    return (settings.cuttingTables || []).find(
      (t) =>
        t.id === stepConfig.workstationId ||
        (Array.isArray(stepConfig.workstationIds) && stepConfig.workstationIds.includes(t.id))
    );
  }, [tableConfig, settings.cuttingTables, stepConfig]);

  const defaultTableMarginMm =
    assignedTable?.standardPackagingMarginMm ??
    stepConfig?.standardPackagingMarginMm ??
    100;

  const allowUsedPackaging = assignedTable?.allowUsedPackaging !== false;

  const initialCurtainPieces = useMemo<ExpandedCurtainPiece[]>(() => {
    const pieces: ExpandedCurtainPiece[] = [];
    const source =
      productDimensions && productDimensions.length > 0
        ? productDimensions.filter((d) => d.quantity > 0 && d.widthMm > 0)
        : [
            {
              orderNumber,
              productName: 'Штора',
              widthMm: maxProductWidthMm > 0 ? maxProductWidthMm : 1000,
              quantity: 1,
            },
          ];

    let counter = 0;
    source.forEach((d) => {
      const qty = Math.max(1, d.quantity || 1);
      for (let i = 0; i < qty; i++) {
        counter += 1;
        pieces.push({
          curtainIndex: counter,
          label: d.productName.startsWith('Штора #')
            ? d.productName
            : `Штора #${counter}: ${d.productName}`,
          orderNumber: d.orderNumber || orderNumber,
          widthMm: d.widthMm,
          bundleIndex: Math.floor((counter - 1) / 2) + 1,
        });
      }
    });
    return pieces;
  }, [productDimensions, orderNumber, maxProductWidthMm]);

  const effectiveRules = useMemo<TablePackagingRuleItem[]>(() => {
    if (assignedTable?.packagingRules && assignedTable.packagingRules.length > 0) {
      return assignedTable.packagingRules;
    }

    if (!stepConfig) return [];
    const directItemIds = new Set(stepConfig.consumedItemIds || []);
    const rootFolderIds = new Set<string>([
      ...(stepConfig.consumedFolderIds || []),
      ...(stepConfig.packagingFolderId ? [stepConfig.packagingFolderId] : []),
    ]);

    const parentMap = new Map<string, string | null | undefined>();
    catalogGroups.forEach((g) => parentMap.set(g.id, g.parent_id));

    const isGroupInBoundTree = (groupId?: string | null): boolean => {
      if (!groupId || rootFolderIds.size === 0) return false;
      let curr: string | null | undefined = groupId;
      let depth = 0;
      while (curr && depth < 15) {
        if (rootFolderIds.has(curr)) return true;
        curr = parentMap.get(curr);
        depth++;
      }
      return false;
    };

    const matchedItems =
      directItemIds.size > 0
        ? catalogItems.filter((it) => directItemIds.has(it.id))
        : rootFolderIds.size > 0
        ? catalogItems.filter((it) => isGroupInBoundTree(it.group_id))
        : [];

    return matchedItems.map((it) => {
      const linear = isLinearUnit(it.unit);
      const nameLower = it.name.toLowerCase();
      const isStretchOrTape =
        nameLower.includes('стрейч') ||
        nameLower.includes('гранат') ||
        nameLower.includes('скотч');

      return {
        itemId: it.id,
        name: it.name,
        unit: it.unit || (linear ? 'пог.м' : 'шт'),
        ruleType: isStretchOrTape
          ? 'fixed_per_curtain'
          : linear
          ? 'by_size_per_curtain'
          : 'standard_variant',
        marginMm: linear ? defaultTableMarginMm : 0,
        fixedQtyPerCurtain: 1,
        defaultQty: 1,
      };
    });
  }, [assignedTable, stepConfig, catalogItems, catalogGroups, defaultTableMarginMm]);

  const sleeveAndBoxRules = useMemo(
    () => effectiveRules.filter((r) => r.ruleType !== 'fixed_per_curtain'),
    [effectiveRules]
  );

  const fixedPerCurtainRules = useMemo(
    () => effectiveRules.filter((r) => r.ruleType === 'fixed_per_curtain'),
    [effectiveRules]
  );

  const [curtainAssignments, setCurtainAssignments] = useState<ExpandedCurtainPiece[]>([]);
  const [bundles, setBundles] = useState<BundleConfigState[]>([]);
  const [fixedEnabledMap, setFixedEnabledMap] = useState<Record<string, boolean>>({});
  const [extraItemId, setExtraItemId] = useState<string>('');
  const [extraItemQty, setExtraItemQty] = useState<number>(1);

  const defaultRuleId = sleeveAndBoxRules[0]?.itemId || '__USED__';

  const applyGroupingPerBundle = (maxPerBundle: number) => {
    const safeMax = Math.max(1, maxPerBundle);
    const updatedCurtains = initialCurtainPieces.map((c, idx) => ({
      ...c,
      bundleIndex: Math.floor(idx / safeMax) + 1,
    }));
    const totalBundles = Math.max(1, ...updatedCurtains.map((c) => c.bundleIndex));

    const newBundles: BundleConfigState[] = [];
    for (let b = 1; b <= totalBundles; b++) {
      const existing = bundles.find((x) => x.bundleNumber === b);
      const firstRule = sleeveAndBoxRules.find(
        (r) => r.itemId === (existing?.selectedRuleItemId || defaultRuleId)
      );
      newBundles.push({
        bundleNumber: b,
        selectedRuleItemId: existing?.selectedRuleItemId || defaultRuleId,
        marginMm: existing?.marginMm ?? firstRule?.marginMm ?? defaultTableMarginMm,
        mode: existing?.mode || 'shared_sleeve',
      });
    }

    setCurtainAssignments(updatedCurtains);
    setBundles(newBundles);
  };

  useEffect(() => {
    if (!isOpen) return;
    const defaultPerBundle =
      initialCurtainPieces.length > 2 ? 2 : initialCurtainPieces.length || 1;
    const updatedCurtains = initialCurtainPieces.map((c, idx) => ({
      ...c,
      bundleIndex: Math.floor(idx / defaultPerBundle) + 1,
    }));
    const totalBundles = Math.max(1, ...updatedCurtains.map((c) => c.bundleIndex));

    const initBundles: BundleConfigState[] = [];
    for (let b = 1; b <= totalBundles; b++) {
      const firstRule = sleeveAndBoxRules[0];
      initBundles.push({
        bundleNumber: b,
        selectedRuleItemId: firstRule?.itemId || '__USED__',
        marginMm: firstRule?.marginMm ?? defaultTableMarginMm,
        mode: 'shared_sleeve',
      });
    }

    const initFixed: Record<string, boolean> = {};
    fixedPerCurtainRules.forEach((r) => {
      initFixed[r.itemId] = true;
    });

    setCurtainAssignments(updatedCurtains);
    setBundles(initBundles);
    setFixedEnabledMap(initFixed);
    setExtraItemId('');
    setExtraItemQty(1);
  }, [
    isOpen,
    initialCurtainPieces,
    sleeveAndBoxRules,
    fixedPerCurtainRules,
    defaultTableMarginMm,
  ]);

  const handleAddEmptyBundle = () => {
    const nextNum = bundles.length + 1;
    const firstRule = sleeveAndBoxRules[0];
    setBundles((prev) => [
      ...prev,
      {
        bundleNumber: nextNum,
        selectedRuleItemId: firstRule?.itemId || '__USED__',
        marginMm: firstRule?.marginMm ?? defaultTableMarginMm,
        mode: 'shared_sleeve',
      },
    ]);
  };

  const handleMoveCurtainToBundle = (curtainIndex: number, targetBundleNumber: number) => {
    setCurtainAssignments((prev) =>
      prev.map((c) =>
        c.curtainIndex === curtainIndex ? { ...c, bundleIndex: targetBundleNumber } : c
      )
    );
  };

  const handleUpdateBundle = (bundleNumber: number, patch: Partial<BundleConfigState>) => {
    setBundles((prev) =>
      prev.map((b) => (b.bundleNumber === bundleNumber ? { ...b, ...patch } : b))
    );
  };

  const calculateBundleConsumption = (
    bundle: BundleConfigState
  ): {
    rule: TablePackagingRuleItem | null;
    curtains: ExpandedCurtainPiece[];
    maxWidthMm: number;
    quantity: number;
  } => {
    const curtains = curtainAssignments.filter((c) => c.bundleIndex === bundle.bundleNumber);
    const maxWidthMm = curtains.reduce((max, c) => Math.max(max, c.widthMm), 0);
    if (curtains.length === 0 || bundle.selectedRuleItemId === '__USED__') {
      return { rule: null, curtains, maxWidthMm, quantity: 0 };
    }

    const rule = sleeveAndBoxRules.find((r) => r.itemId === bundle.selectedRuleItemId) || null;
    if (!rule) return { rule: null, curtains, maxWidthMm, quantity: 0 };

    if (
      isLinearUnit(rule.unit) ||
      rule.ruleType === 'by_size_per_curtain' ||
      rule.ruleType === 'by_size_per_order'
    ) {
      if (bundle.mode === 'shared_sleeve') {
        const lenMeters = (maxWidthMm + bundle.marginMm) / 1000;
        return {
          rule,
          curtains,
          maxWidthMm,
          quantity: Number(Math.max(0.1, lenMeters).toFixed(2)),
        };
      } else {
        const sumMm = curtains.reduce((s, c) => s + c.widthMm + bundle.marginMm, 0);
        return {
          rule,
          curtains,
          maxWidthMm,
          quantity: Number(Math.max(0.1, sumMm / 1000).toFixed(2)),
        };
      }
    }

    return {
      rule,
      curtains,
      maxWidthMm,
      quantity: bundle.mode === 'shared_sleeve' ? 1 : curtains.length,
    };
  };

  const finalPackagingSummary = useMemo<ConsumedPackagingItem[]>(() => {
    const map = new Map<string, ConsumedPackagingItem>();

    bundles.forEach((b) => {
      const calc = calculateBundleConsumption(b);
      if (!calc.rule || calc.quantity <= 0) return;
      const existing = map.get(calc.rule.itemId);
      if (existing) {
        existing.quantity = Number((existing.quantity + calc.quantity).toFixed(2));
      } else {
        map.set(calc.rule.itemId, {
          materialId: calc.rule.itemId,
          materialName: calc.rule.name,
          quantity: calc.quantity,
          unit: calc.rule.unit || 'пог.м',
        });
      }
    });

    fixedPerCurtainRules.forEach((rule) => {
      if (!fixedEnabledMap[rule.itemId]) return;
      const qty = Number(
        ((rule.fixedQtyPerCurtain ?? 1) * curtainAssignments.length).toFixed(3)
      );
      if (qty <= 0) return;
      map.set(rule.itemId, {
        materialId: rule.itemId,
        materialName: rule.name,
        quantity: qty,
        unit: rule.unit || 'шт',
      });
    });

    if (extraItemId && extraItemQty > 0) {
      const foundExtra = catalogItems.find((c) => c.id === extraItemId);
      if (foundExtra) {
        map.set(foundExtra.id, {
          materialId: foundExtra.id,
          materialName: foundExtra.name,
          quantity: Number(extraItemQty),
          unit: foundExtra.unit || 'шт',
        });
      }
    }

    return Array.from(map.values());
  }, [
    bundles,
    curtainAssignments,
    fixedPerCurtainRules,
    fixedEnabledMap,
    extraItemId,
    extraItemQty,
    catalogItems,
  ]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4 select-none">
      <div className="bg-slate-900 border-2 border-purple-500/80 rounded-3xl max-w-3xl w-full p-5 sm:p-6 space-y-4 shadow-2xl max-h-[92vh] flex flex-col">
        {/* Шапка */}
        <div className="flex justify-between items-center border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">📦</span>
            <div>
              <h3 className="text-base font-black text-white">
                Пакування готових штор з-під столу ({curtainAssignments.length} шт)
              </h3>
              <p className="text-[11px] text-slate-400">
                Пост:{' '}
                <b className="text-purple-300">
                  {assignedTable?.name || stepConfig?.name || 'Пакування'}
                </b>{' '}
                | ЗК #{orderNumber}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Тіло конструктора пачок */}
        <div className="space-y-4 overflow-y-auto flex-1 pr-1 text-xs">
          {/* 1. Швидке розкладання штор по пачках (рукавах) */}
          <div className="p-3 bg-slate-950 rounded-2xl border border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-bold text-white block">
                📐 Розкладіть штори по пачках (тубусах / рукавах):
              </span>
              <span className="text-[11px] text-slate-400">
                У межах однієї пачки рукав рахується за найширшою шторою + запас мм
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => applyGroupingPerBundle(1)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 font-bold text-[11px] cursor-pointer"
              >
                По 1 шт у пачку
              </button>
              <button
                type="button"
                onClick={() => applyGroupingPerBundle(2)}
                className="px-2.5 py-1 rounded-lg bg-purple-700 hover:bg-purple-600 text-white font-black text-[11px] cursor-pointer"
              >
                По 2 шт у пачку
              </button>
              <button
                type="button"
                onClick={() => applyGroupingPerBundle(3)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 font-bold text-[11px] cursor-pointer"
              >
                По 3 шт у пачку
              </button>
              <button
                type="button"
                onClick={() => applyGroupingPerBundle(curtainAssignments.length || 1)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold text-[11px] cursor-pointer"
              >
                Усі в 1 пачку
              </button>
              <button
                type="button"
                onClick={handleAddEmptyBundle}
                className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-black text-[11px] cursor-pointer"
              >
                + Додати пачку
              </button>
            </div>
          </div>

          {/* 2. Картки кожної Пачки (Вантажного місця) */}
          <div className="space-y-3">
            {bundles.map((bundle) => {
              const calc = calculateBundleConsumption(bundle);
              const isUsedPackaging = bundle.selectedRuleItemId === '__USED__';

              return (
                <div
                  key={bundle.bundleNumber}
                  className="p-3.5 rounded-2xl bg-slate-950 border border-purple-500/60 space-y-3 shadow-md"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                    <div className="flex items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-lg bg-purple-600 text-white font-mono font-black text-xs">
                        📦 Пачка (Місце) #{bundle.bundleNumber}
                      </span>
                      <span className="text-slate-300 font-mono text-[11px]">
                        Штор у пачці: <b className="text-white">{calc.curtains.length} шт</b> | Макс. ширина:{' '}
                        <b className="text-amber-300">{calc.maxWidthMm} мм</b>
                      </span>
                    </div>

                    {calc.rule && calc.quantity > 0 ? (
                      <span className="px-2.5 py-1 rounded-lg bg-emerald-950 border border-emerald-600 text-emerald-300 font-mono font-black text-xs">
                        Списання: {calc.rule.name} — {calc.quantity} {calc.rule.unit}
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-slate-400 font-mono text-[11px]">
                        {isUsedPackaging ? '♻️ Б/В тара (0 списання)' : 'Пачка порожня'}
                      </span>
                    )}
                  </div>

                  {/* Штори в цій пачці */}
                  <div className="flex flex-wrap gap-1.5">
                    {calc.curtains.length === 0 ? (
                      <span className="text-[11px] text-slate-500 italic">
                        У цій пачці немає штор — перемістіть сюди штору з іншої пачки.
                      </span>
                    ) : (
                      calc.curtains.map((c) => (
                        <div
                          key={c.curtainIndex}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 flex items-center gap-2 text-[11px]"
                        >
                          <span className="font-bold text-white">{c.label}</span>
                          <span className="font-mono font-black text-amber-300">
                            {c.widthMm} мм
                          </span>
                          {bundles.length > 1 && (
                            <select
                              value={c.bundleIndex}
                              onChange={(e) =>
                                handleMoveCurtainToBundle(c.curtainIndex, Number(e.target.value))
                              }
                              className="bg-slate-950 border border-purple-500/50 rounded px-1.5 py-0.5 text-[10px] font-mono text-purple-200 cursor-pointer"
                              title="Перекласти цю штору в іншу пачку"
                            >
                              {bundles.map((bOpt) => (
                                <option key={bOpt.bundleNumber} value={bOpt.bundleNumber}>
                                  ➔ у Пачку #{bOpt.bundleNumber}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      ))
                    )}
                  </div>

                  {/* Вибір рукава / упаковки для цієї пачки */}
                  {calc.curtains.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-900">
                      <div className="flex flex-wrap items-center gap-2 flex-1">
                        <span className="text-slate-400 font-bold text-[11px]">
                          Упаковка пачки:
                        </span>
                        <select
                          value={bundle.selectedRuleItemId}
                          onChange={(e) => {
                            const newId = e.target.value;
                            const chosenRule = sleeveAndBoxRules.find((r) => r.itemId === newId);
                            handleUpdateBundle(bundle.bundleNumber, {
                              selectedRuleItemId: newId,
                              marginMm: chosenRule?.marginMm ?? bundle.marginMm,
                            });
                          }}
                          className="bg-slate-900 border border-purple-500/70 rounded-xl px-3 py-1.5 text-white font-bold cursor-pointer min-w-[180px]"
                        >
                          {sleeveAndBoxRules.map((r) => (
                            <option key={r.itemId} value={r.itemId}>
                              📦 {r.name} ({r.unit})
                            </option>
                          ))}
                          {allowUsedPackaging && (
                            <option value="__USED__">♻️ Б/В упаковка (без списання)</option>
                          )}
                        </select>

                        {!isUsedPackaging && calc.curtains.length > 1 && (
                          <select
                            value={bundle.mode}
                            onChange={(e) =>
                              handleUpdateBundle(bundle.bundleNumber, {
                                mode: e.target.value as 'shared_sleeve' | 'per_curtain',
                              })
                            }
                            className="bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-[11px] text-sky-300 font-bold cursor-pointer"
                          >
                            <option value="shared_sleeve">
                              📏 1 спільний рукав на пачку ({calc.maxWidthMm} мм + запас)
                            </option>
                            <option value="per_curtain">
                              📐 Окремий рукав на кожну штору ({calc.curtains.length} шт)
                            </option>
                          </select>
                        )}
                      </div>

                      {!isUsedPackaging && calc.rule && isLinearUnit(calc.rule.unit) && (
                        <div className="flex items-center gap-1.5 bg-slate-900 px-2.5 py-1 rounded-xl border border-slate-700">
                          <span className="text-[10px] text-slate-400">Запас +</span>
                          <input
                            type="number"
                            step="10"
                            min="0"
                            value={bundle.marginMm}
                            onChange={(e) =>
                              handleUpdateBundle(bundle.bundleNumber, {
                                marginMm: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-14 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-right font-mono font-bold text-amber-300"
                          />
                          <span className="text-[10px] text-slate-400 font-mono">мм</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* 3. Додаткова тара з каталогу BAS */}
          <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center gap-2">
            <select
              value={extraItemId}
              onChange={(e) => setExtraItemId(e.target.value)}
              className="flex-1 min-w-[200px] bg-slate-950 border border-slate-800 rounded-xl p-2 text-slate-300"
            >
              <option value="">
                ➕ Додати іншу упаковку з каталогу BAS (необов&apos;язково)...
              </option>
              {catalogItems.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} ({it.unit || 'шт'})
                </option>
              ))}
            </select>
            {extraItemId && (
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={extraItemQty}
                onChange={(e) => setExtraItemQty(Number(e.target.value) || 0)}
                className="w-24 bg-slate-950 border border-amber-500 rounded-xl p-2 text-right font-mono font-black text-amber-300"
              />
            )}
          </div>

          {/* 4. Підсумок до списання в документ Виробництво */}
          <div className="p-3 bg-emerald-950/30 border border-emerald-600/60 rounded-2xl flex flex-wrap items-center justify-between gap-2">
            <span className="text-emerald-300 font-bold">
              📋 Разом упаковка у списання BAS:
            </span>
            <div className="flex flex-wrap gap-2">
              {finalPackagingSummary.length === 0 ? (
                <span className="text-slate-400 font-mono">0 (Б/В тара без списання)</span>
              ) : (
                finalPackagingSummary.map((item, idx) => (
                  <span
                    key={idx}
                    className="px-2.5 py-1 rounded-lg bg-slate-950 border border-emerald-500/60 font-mono font-black text-white"
                  >
                    {item.materialName}:{' '}
                    <b className="text-emerald-400">
                      {item.quantity} {item.unit}
                    </b>
                  </span>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Нижня панель підтвердження */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
          >
            Скасувати
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {allowUsedPackaging && (
              <button
                type="button"
                onClick={() => onConfirm([])}
                className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-emerald-500/50 text-emerald-300 font-bold rounded-xl text-xs cursor-pointer"
              >
                ♻️ Усе в Б/В тару (0 списання)
              </button>
            )}

            <button
              type="button"
              onClick={() => onConfirm(finalPackagingSummary)}
              className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-xl text-xs shadow-lg shadow-emerald-600/30 cursor-pointer flex items-center gap-2"
            >
              <span>✓</span>
              <span>
                Підтвердити пакування ({curtainAssignments.length} штор) та записати в BAS
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};