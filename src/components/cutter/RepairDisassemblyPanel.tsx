import React, { useState, useMemo } from 'react';
import type { ProductionOrder, RepairRevisionPayload, RepairComponentDecision, RepairComponentAction, ConsumedPackagingItem, RouteStepConfig, } from '../../types/domain';
import { QuickPackagingModal } from './QuickPackagingModal';
import { analyzeRepairOrder, resolveNextStepStatusAfter, resolveProductRoute, resolveOrderInitialRouteStatus, classifyMaterialByRouteFolders, resolveStepEffectiveType, } from '../../utils/routeEngine';
import { getCachedCatalogItems, getTechnologySettings } from '../../utils/fabricParser';
import { api } from '../../api/client';

interface RepairDisassemblyPanelProps {
  orders: ProductionOrder[];
  workstationId: string;
  workstationName: string;
  operatorName: string;
  acceptsDisassembly: boolean;
  onOrderUpdated: () => void;
}

interface OrderRevisionDraft {
  cutWidthMm: number;
  cutHeightMm: number;
  components: RepairComponentDecision[];
  masterComment: string;
}

export const RepairDisassemblyPanel: React.FC<RepairDisassemblyPanelProps> = ({
  orders,
  workstationName,
  operatorName,
  acceptsDisassembly,
  onOrderUpdated,
}) => {
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [revisionDrafts, setRevisionDrafts] = useState<Record<string, OrderRevisionDraft>>({});
  const [addingItemIdByOrder, setAddingItemIdByOrder] = useState<Record<string, string>>({});
  const [packagingRepairContext, setPackagingRepairContext] = useState<{
    order: ProductionOrder;
    stepConfig: RouteStepConfig;
    maxWidthMm: number;
    nextStatus: string;
    isFinal: boolean;
  } | null>(null);

  const catalogItems = useMemo(() => getCachedCatalogItems(), []);
  const settings = useMemo(() => getTechnologySettings(), []);

  const activeFabricGroups = useMemo(
    () => new Set(settings.fabricGroupIds || []),
    [settings.fabricGroupIds]
  );

  const fabricCatalogOptions = useMemo(() => {
    return catalogItems.filter((item) => {
      if (activeFabricGroups.has(item.group_id)) return true;
      const cat = (item.category || '').toLowerCase();
      return cat === 'тканина';
    });
  }, [catalogItems, activeFabricGroups]);

  const buildInitialComponents = (
    order: ProductionOrder,
    analysis: ReturnType<typeof analyzeRepairOrder>
  ): RepairComponentDecision[] => {
    const list: RepairComponentDecision[] = [];
    const firstProd = order.products?.[0];

    (firstProd?.components || []).forEach((comp, idx) => {
      const matName = (comp.material || '').trim();
      if (!matName) return;
      const lower = matName.toLowerCase();
      // Розхідний скотч додається в 1С автоматично, в таблиці дефектовки показуємо основні вузли
      if (lower.includes('скотч')) return;

      const catItem = catalogItems.find(
        (c) => (comp.itemId && c.id === comp.itemId) || c.name.toLowerCase() === lower
      );
      const category = classifyMaterialByRouteFolders(
        {
          itemId: comp.itemId || catItem?.id,
          groupId: comp.groupId || catItem?.group_id,
          materialName: matName,
          unit: comp.unit,
        },
        settings,
        catalogItems
      );

      const rawQty = Number(comp.quantity ?? comp.totalQuantity ?? 1);
      const mmFromQty = rawQty > 20 ? Math.round(rawQty) : Math.round(rawQty * 1000);
      const fullMatTitle = `${matName}${comp.variant ? ` ${comp.variant}` : ''}`.trim();

      const defaultAction: RepairComponentAction =
        category === 'fabric'
          ? 'client_trim'
          : category === 'profile'
          ? 'client_trim'
          : 'replace_stock';

      list.push({
        id: `comp-${idx}-${comp.itemId || matName}`,
        itemId: comp.itemId || catItem?.id,
        material: matName,
        variant: comp.variant,
        category,
        action: defaultAction,
        widthMm: category === 'fabric' ? mmFromQty || analysis.initialWidthMm : undefined,
        heightMm: category === 'fabric' ? analysis.initialHeightMm || 1500 : undefined,
        lengthMm: category === 'profile' ? mmFromQty || analysis.initialWidthMm : undefined,
        quantity: rawQty,
        unit: comp.unit || (category === 'hardware' ? 'шт' : 'пог.м'),
        replacementItemId: comp.itemId || catItem?.id,
        replacementName: fullMatTitle,
      });
    });

    if (list.length === 0) {
      list.push({
        id: 'comp-default-fabric',
        material: analysis.detectedFabricName || 'Тканина виробу',
        category: 'fabric',
        action: 'client_trim',
        widthMm: analysis.initialWidthMm || 500,
        heightMm: analysis.initialHeightMm || 1500,
        quantity: Number(((analysis.initialWidthMm || 500) / 1000).toFixed(3)),
        unit: 'пог.м',
        replacementName: analysis.detectedFabricName || '',
      });
    }

    return list;
  };

  const getDraft = (
    order: ProductionOrder,
    analysis: ReturnType<typeof analyzeRepairOrder>
  ): OrderRevisionDraft => {
    if (revisionDrafts[order.id]) {
      return revisionDrafts[order.id];
    }
    return {
      cutWidthMm: analysis.initialWidthMm || 500,
      cutHeightMm: analysis.initialHeightMm || 1500,
      components: buildInitialComponents(order, analysis),
      masterComment: '',
    };
  };

  const updateDraft = (
    order: ProductionOrder,
    analysis: ReturnType<typeof analyzeRepairOrder>,
    patch: Partial<OrderRevisionDraft>
  ) => {
    const current = getDraft(order, analysis);
    setRevisionDrafts((prev) => ({
      ...prev,
      [order.id]: { ...current, ...patch },
    }));
  };

  const updateComponentDecision = (
    order: ProductionOrder,
    analysis: ReturnType<typeof analyzeRepairOrder>,
    compId: string,
    patch: Partial<RepairComponentDecision>
  ) => {
    const current = getDraft(order, analysis);
    const updatedComps = current.components.map((c) =>
      c.id === compId ? { ...c, ...patch } : c
    );

    const fabComp = updatedComps.find((c) => c.category === 'fabric');
    updateDraft(order, analysis, {
      components: updatedComps,
      cutWidthMm: fabComp?.widthMm || current.cutWidthMm,
      cutHeightMm: fabComp?.heightMm || current.cutHeightMm,
    });
  };

  const handleAddExtraComponent = (
    order: ProductionOrder,
    analysis: ReturnType<typeof analyzeRepairOrder>
  ) => {
    const chosenId = addingItemIdByOrder[order.id];
    if (!chosenId) return;
    const catItem = catalogItems.find((c) => c.id === chosenId);
    if (!catItem) return;

    const current = getDraft(order, analysis);
    const category = classifyMaterialByRouteFolders(
      {
        itemId: catItem.id,
        groupId: catItem.group_id,
        materialName: catItem.name,
        unit: catItem.unit,
      },
      settings,
      catalogItems
    );

    const newComp: RepairComponentDecision = {
      id: `comp-added-${Date.now()}`,
      itemId: catItem.id,
      material: catItem.name,
      category,
      action: 'replace_stock',
      widthMm: category === 'fabric' ? current.cutWidthMm : undefined,
      heightMm: category === 'fabric' ? current.cutHeightMm : undefined,
      lengthMm: category === 'profile' ? current.cutWidthMm : undefined,
      quantity: category === 'hardware' ? 1 : Number((current.cutWidthMm / 1000).toFixed(3)),
      unit: catItem.unit || (category === 'hardware' ? 'шт' : 'пог.м'),
      replacementItemId: catItem.id,
      replacementName: catItem.name,
    };

    updateDraft(order, analysis, {
      components: [...current.components, newComp],
    });
    setAddingItemIdByOrder((prev) => ({ ...prev, [order.id]: '' }));
  };

  // Виводимо вікно розбірки та підрізки ТІЛЬКИ на столі, за яким закріплено розбірку ремонту
  if (!acceptsDisassembly) {
    return null;
  }

  // 1. Черга на покомпонентну розбірку
  const disassemblyQueue = orders
    .map((order) => ({ order, analysis: analyzeRepairOrder(order) }))
    .filter(
      ({ order, analysis }) =>
        analysis.isRepair &&
        analysis.disassemblyState === 'waiting_disassembly' &&
        order.status !== 'Готово'
    );

  // 2. Черга проміжної підрізки матеріалу клієнта
  const intermediateTrimQueue = orders
    .map((order) => ({ order, analysis: analyzeRepairOrder(order) }))
    .filter(({ order, analysis }) => {
      if (order.status === 'Готово' || order.fabricStatus === 'ready') return false;
      const statusLower = (order.status || '').toLowerCase();
      return (
        statusLower.includes('підрізк') ||
        statusLower.includes('вкорочен') ||
        statusLower.includes('порізка профілю (ремонт)') ||
        (analysis.isRepair &&
          analysis.disassemblyState === 'disassembled' &&
          analysis.isClientMaterialTrimOnly)
      );
    });

  const handleConfirmDisassembled = async (
    order: ProductionOrder,
    analysis: ReturnType<typeof analyzeRepairOrder>
  ) => {
    const draft = getDraft(order, analysis);
    const fabComp = draft.components.find((c) => c.category === 'fabric');
    const profComps = draft.components.filter((c) => c.category === 'profile');
    const tubeComp = profComps.find((c) => c.material.toLowerCase().includes('труб')) || profComps[0];
    const barComp = profComps.find((c) => c.material.toLowerCase().includes('балк')) || profComps[1] || profComps[0];

    const fabricAction: 'none' | 'client_trim' | 'replace_roll' =
      !fabComp || fabComp.action === 'none'
        ? 'none'
        : fabComp.action === 'replace_stock'
        ? 'replace_roll'
        : 'client_trim';

    const profileAction: 'none' | 'client_trim' | 'replace_stock' = profComps.some(
      (p) => p.action === 'replace_stock'
    )
      ? 'replace_stock'
      : profComps.some((p) => p.action === 'client_trim')
      ? 'client_trim'
      : 'none';

    const cutWidthMm = fabComp?.widthMm || draft.cutWidthMm || 500;
    const cutHeightMm = fabComp?.heightMm || draft.cutHeightMm || 1500;
    const tubeLengthMm = tubeComp?.lengthMm || cutWidthMm;
    const barLengthMm = barComp?.lengthMm || cutWidthMm;

    if (fabricAction === 'replace_roll' && !(fabComp?.replacementName || '').trim()) {
      alert('Оберіть тканину для заміни з рулону!');
      return;
    }

    setProcessingId(order.id);
    try {
      const repairRoute = resolveProductRoute(
        order.products?.[0],
        settings,
        catalogItems,
        undefined,
        true
      );
      const rSteps = [...(repairRoute?.steps || [])].sort(
        (a, b) => a.stepNumber - b.stepNumber
      );
      const disassemblyStep = rSteps.find(
        (s) =>
          resolveStepEffectiveType(s, settings) === 'repair_disassembly' ||
          Boolean(s.acceptsRepairDisassembly)
      );
      const cut2DStep = rSteps.find(
        (s) => resolveStepEffectiveType(s, settings) === 'material_consuming'
      );
      const cut1DStep = rSteps.find((s) => {
        const t = resolveStepEffectiveType(s, settings);
        return t === 'profile_1d' || t === 'roll_1d';
      });
      const trimStep = rSteps.find(
        (s) =>
          resolveStepEffectiveType(s, settings) === 'labor_only' ||
          Boolean(s.isIntermediateClientTrim)
      );
      const assemblyStep =
        rSteps.find((s) => {
          const t = resolveStepEffectiveType(s, settings);
          return t === 'assembly' || t === 'packaging';
        }) || rSteps[rSteps.length - 1];

      let targetStepObj = assemblyStep;
      let skipFabric = true;

      if (fabricAction === 'replace_roll') {
        targetStepObj = cut2DStep || assemblyStep;
        skipFabric = false;
      } else if (fabricAction === 'client_trim' || profileAction === 'client_trim') {
        targetStepObj = trimStep || assemblyStep;
        skipFabric = false;
      } else if (profileAction === 'replace_stock') {
        targetStepObj = cut1DStep || assemblyStep;
        skipFabric = false;
      }

      const targetStatus = `В роботі: ${
        targetStepObj?.statusName || targetStepObj?.name || 'Збірка'
      }`;

      const normalizedDecisions: RepairComponentDecision[] = draft.components.map((c) => ({
        ...c,
        quantity:
          c.category === 'fabric'
            ? Number(((c.widthMm || cutWidthMm) / 1000).toFixed(3))
            : c.category === 'profile'
            ? Number(((c.lengthMm || cutWidthMm) / 1000).toFixed(3))
            : Number(c.quantity || 1),
      }));

      const revisionPayload: RepairRevisionPayload = {
        fabricAction,
        profileAction,
        cutWidthMm,
        cutHeightMm,
        tubeLengthMm,
        barLengthMm,
        selectedFabricName: (fabComp?.replacementName || fabComp?.material || '').trim(),
        selectedFabricItemId: fabComp?.replacementItemId || fabComp?.itemId,
        masterComment: draft.masterComment.trim(),
        componentDecisions: normalizedDecisions,
      };

      await api.sendStageEvent({
        orderId: order.id,
        orderNumber: order.number,
        stepId: disassemblyStep?.id,
        stage: 'repair_disassembly',
        status: 'completed',
        statusName: targetStatus,
        operator: operatorName,
        workplace: workstationName,
        skipFabric,
        repairRevision: revisionPayload,
        reason:
          `Дефектовку ремонту виконано (Полотно: ${cutWidthMm}×${cutHeightMm} мм` +
          `${profileAction !== 'none' ? `, Труба: ${tubeLengthMm} мм, Балка: ${barLengthMm} мм` : ''}). ` +
          `Наступний етап: ${targetStatus}`,
      });

      onOrderUpdated();
    } catch (err: any) {
      alert(`Помилка фіксації ревізії ремонту в BAS: ${err.message || err}`);
    } finally {
      setProcessingId(null);
    }
  };

  // Повернення замовлення назад на розбірку (якщо потрібно виправити розміри або дії по комплектуючих)
  const handleReopenDisassembly = async (order: ProductionOrder) => {
    setProcessingId(order.id);
    try {
      await api.sendStageEvent({
        orderId: order.id,
        orderNumber: order.number,
        stage: 'repair_disassembly',
        status: 'in_progress',
        statusName: resolveOrderInitialRouteStatus(order, settings),
        operator: operatorName,
        workplace: workstationName,
        reason: 'Повернено на повторну розбірку / уточнення розмірів комплектуючих',
      });
      onOrderUpdated();
    } catch (err: any) {
      alert(`Помилка повернення на розбірку: ${err.message || err}`);
    } finally {
      setProcessingId(null);
    }
  };

  const submitTrimCompletionToBas = async (
    order: ProductionOrder,
    nextStatus: string,
    isFinal: boolean,
    consumedPackaging: ConsumedPackagingItem[]
  ) => {
    setProcessingId(order.id);
    try {
      await api.sendStageEvent({
        orderId: order.id,
        orderNumber: order.number,
        stage: isFinal ? 'assembly' : 'repair_disassembly',
        status: 'completed',
        statusName: nextStatus,
        operator: operatorName,
        workplace: workstationName,
        skipFabric: true,
        consumedPackaging,
        reason: `Підрізку та комплектацію ремонту виконано. Статус: ${nextStatus}`,
      });

      onOrderUpdated();
    } catch (err: any) {
      alert(`Помилка фіксації підрізки в BAS: ${err.message || err}`);
    } finally {
      setProcessingId(null);
    }
  };

  const handleConfirmIntermediateTrimDone = async (
    order: ProductionOrder,
    analysis: ReturnType<typeof analyzeRepairOrder>
  ) => {
    const nextRouteInfo = resolveNextStepStatusAfter(order, 'intermediate_trim', settings);
    const route = resolveProductRoute(order.products?.[0], settings, catalogItems, undefined, true);
    const packStep =
      route?.steps?.find((s) => s.hasPackaging || s.operationType === 'packaging') ||
      nextRouteInfo.currentStep ||
      nextRouteInfo.nextStep;

    const currentTable = (settings.cuttingTables || []).find((t) => t.name === workstationName);
    const shouldOpenPackaging = Boolean(
      packStep?.hasPackaging ||
        packStep?.operationType === 'packaging' ||
        (nextRouteInfo.isFinal && currentTable?.hasPackaging)
    );

    const finalStatusName = nextRouteInfo.nextStatusName;

    if (shouldOpenPackaging) {
      const effectiveStep: RouteStepConfig = packStep || {
        id: 'repair-pack-step',
        stepNumber: 99,
        name: 'Пакування ремонту',
        operationType: 'packaging',
        workstationId: currentTable?.id || 'table-1',
        isParallel: false,
        dependsOnStepIds: [],
        hasPackaging: true,
        packagingMode: 'standard',
        standardPackagingMarginMm: 100,
      };

      setPackagingRepairContext({
        order,
        stepConfig: { ...effectiveStep, hasPackaging: true },
        maxWidthMm: analysis.initialWidthMm || 600,
        nextStatus: finalStatusName,
        isFinal: nextRouteInfo.isFinal,
      });
      return;
    }

    await submitTrimCompletionToBas(order, finalStatusName, nextRouteInfo.isFinal, []);
  };

  if (disassemblyQueue.length === 0 && intermediateTrimQueue.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4">
      {/* 1. РОБОЧЕ МІСЦЕ РОЗБІРКИ ТА ПОКОМПОНЕНТНОЇ ДЕФЕКТОВКИ РЕМОНТУ */}
      {disassemblyQueue.length > 0 && (
        <div className="bg-gradient-to-r from-indigo-950 via-slate-900 to-amber-950/80 border-2 border-amber-500/80 rounded-2xl p-4 shadow-2xl space-y-4 animate-fadeIn">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 pb-2.5">
            <div className="flex items-center gap-2.5">
              <span className="text-2xl">🔧</span>
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-amber-300">
                  Робоче місце розбірки виробу на комплектуючі ({disassemblyQueue.length} зам.)
                </h3>
                <p className="text-xs text-slate-300">
                  Вкажіть дію для кожної комплектуючої («Нічого», «Підрізати», «Замінити»). Зайві позиції автоматично видаляться із Замовлення на виробництво.
                </p>
              </div>
            </div>
            <span className="text-[11px] font-mono bg-slate-950 border border-amber-500/50 text-amber-300 px-2.5 py-1 rounded-xl font-bold">
              Стіл розбірки: {workstationName}
            </span>
          </div>

          <div className="space-y-4">
            {disassemblyQueue.map(({ order, analysis }) => {
              const isUrgent = Boolean(order.isUrgent || order.urgentRequest?.status === 'approved');
              const isBusy = processingId === order.id;
              const draft = getDraft(order, analysis);

              return (
                <div
                  key={order.id}
                  className={`p-4 rounded-2xl border space-y-4 shadow-xl ${
                    isUrgent
                      ? 'bg-red-950/60 border-2 border-red-500'
                      : 'bg-slate-950/95 border-amber-500/60'
                  }`}
                >
                  {/* Шапка замовлення */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-black text-sky-400 text-base">
                        #{order.customerOrderNumber || order.number}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500 text-amber-300 font-bold text-xs">
                        🛠️ {order.products.map((p) => `${p.name} (${p.quantity} шт)`).join('; ')}
                      </span>
                    </div>
                    <span className="text-xs text-slate-200 font-bold">
                      👤 Клієнт: {order.customerName}
                    </span>
                  </div>

                  {analysis.managerComment && (
                    <div className="p-2.5 bg-amber-950/50 border border-amber-500/60 rounded-xl text-xs text-amber-200">
                      <span className="font-black uppercase text-[10px] text-amber-400 block mb-0.5">
                        💬 Коментар менеджера з 1С:
                      </span>
                      <b>«{analysis.managerComment}»</b>
                    </div>
                  )}

                  {/* ПОКОМПОНЕНТНА ТАБЛИЦЯ ДЕФЕКТОВКИ */}
                  <div className="space-y-2">
                    <div className="text-xs font-black uppercase text-sky-400 tracking-wider">
                      Комплектуючі виробу та вибір дії по кожній позиції:
                    </div>

                    <div className="space-y-2">
                      {draft.components.map((comp) => (
                        <div
                          key={comp.id}
                          className={`p-3 rounded-xl border flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs ${
                            comp.action === 'none'
                              ? 'bg-slate-900/50 border-slate-800 text-slate-400'
                              : comp.action === 'client_trim'
                              ? 'bg-sky-950/30 border-sky-500/70 text-white'
                              : 'bg-amber-950/30 border-amber-500/80 text-white'
                          }`}
                        >
                          {/* Назва комплектуючої */}
                          <div className="min-w-[200px]">
                            <div className="flex items-center gap-1.5">
                              <span>
                                {comp.category === 'fabric'
                                  ? '🧵'
                                  : comp.category === 'profile'
                                  ? '🪚'
                                  : '⚙️'}
                              </span>
                              <span className="font-bold text-sm text-white">
                                {comp.material}
                                {comp.variant ? ` (${comp.variant})` : ''}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono text-slate-400 block mt-0.5">
                              За спекою: {comp.quantity} {comp.unit}
                            </span>
                          </div>

                          {/* 3 Кнопки дії: Нічого / Підрізати / Замінити */}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                updateComponentDecision(order, analysis, comp.id, { action: 'none' })
                              }
                              className={`px-3 py-1.5 rounded-lg font-bold text-xs border cursor-pointer transition-all ${
                                comp.action === 'none'
                                  ? 'bg-slate-700 border-slate-400 text-white shadow'
                                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                              }`}
                            >
                              ⚪ Нічого (Клієнта)
                            </button>

                            {comp.category !== 'hardware' && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateComponentDecision(order, analysis, comp.id, {
                                    action: 'client_trim',
                                  })
                                }
                                className={`px-3 py-1.5 rounded-lg font-bold text-xs border cursor-pointer transition-all ${
                                  comp.action === 'client_trim'
                                    ? 'bg-sky-600 border-sky-400 text-white shadow'
                                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                                }`}
                              >
                                🔄 Підрізати (Клієнта)
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() =>
                                updateComponentDecision(order, analysis, comp.id, {
                                  action: 'replace_stock',
                                })
                              }
                              className={`px-3 py-1.5 rounded-lg font-bold text-xs border cursor-pointer transition-all ${
                                comp.action === 'replace_stock'
                                  ? 'bg-amber-600 border-amber-400 text-slate-950 font-black shadow'
                                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                              }`}
                            >
                              ✂️ Замінити (Зі складу)
                            </button>
                          </div>

                          {/* Поля точних розмірів або вибору заміни */}
                          <div className="flex flex-wrap items-center gap-2">
                            {comp.category === 'fabric' && comp.action !== 'none' && (
                              <>
                                <div className="flex items-center gap-1 bg-slate-950 px-2 py-1 rounded-lg border border-slate-700">
                                  <span className="text-[10px] text-slate-400">Ш (мм):</span>
                                  <input
                                    type="number"
                                    value={comp.widthMm ?? 500}
                                    onChange={(e) =>
                                      updateComponentDecision(order, analysis, comp.id, {
                                        widthMm: Number(e.target.value) || 0,
                                      })
                                    }
                                    className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 font-mono font-black text-amber-300 text-center"
                                  />
                                </div>
                                <div className="flex items-center gap-1 bg-slate-950 px-2 py-1 rounded-lg border border-slate-700">
                                  <span className="text-[10px] text-slate-400">В (мм):</span>
                                  <input
                                    type="number"
                                    value={comp.heightMm ?? 1500}
                                    onChange={(e) =>
                                      updateComponentDecision(order, analysis, comp.id, {
                                        heightMm: Number(e.target.value) || 0,
                                      })
                                    }
                                    className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 font-mono font-black text-amber-300 text-center"
                                  />
                                </div>

                                {comp.action === 'replace_stock' && (
                                  <select
                                    value={comp.replacementItemId || ''}
                                    onChange={(e) => {
                                      const found = fabricCatalogOptions.find(
                                        (f) => f.id === e.target.value
                                      );
                                      if (found) {
                                        updateComponentDecision(order, analysis, comp.id, {
                                          replacementItemId: found.id,
                                          replacementName: found.name,
                                        });
                                      }
                                    }}
                                    className="bg-slate-950 border border-amber-500 rounded-lg px-2 py-1 text-xs text-amber-300 font-bold max-w-[160px]"
                                  >
                                    <option value={comp.replacementItemId || ''}>
                                      {comp.replacementName || 'Оберіть тканину...'}
                                    </option>
                                    {fabricCatalogOptions.map((f) => (
                                      <option key={f.id} value={f.id}>
                                        {f.name}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </>
                            )}

                            {comp.category === 'profile' && comp.action !== 'none' && (
                              <div className="flex items-center gap-1.5 bg-slate-950 px-2.5 py-1 rounded-lg border border-slate-700">
                                <span className="text-[10px] text-slate-400">Довжина (мм):</span>
                                <input
                                  type="number"
                                  value={comp.lengthMm ?? 500}
                                  onChange={(e) =>
                                    updateComponentDecision(order, analysis, comp.id, {
                                      lengthMm: Number(e.target.value) || 0,
                                    })
                                  }
                                  className="w-20 bg-slate-900 border border-slate-700 rounded px-2 py-0.5 font-mono font-black text-sky-300 text-center"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const fab = draft.components.find((c) => c.category === 'fabric');
                                    updateComponentDecision(order, analysis, comp.id, {
                                      lengthMm: fab?.widthMm || draft.cutWidthMm,
                                    });
                                  }}
                                  className="text-[10px] text-sky-400 hover:underline cursor-pointer"
                                  title="Зрівняти з шириною тканини"
                                >
                                  = Шир.
                                </button>
                              </div>
                            )}

                            {comp.category === 'hardware' && comp.action === 'replace_stock' && (
                              <div className="flex items-center gap-1.5 bg-slate-950 px-2.5 py-1 rounded-lg border border-slate-700">
                                <span className="text-[10px] text-slate-400">К-сть ({comp.unit}):</span>
                                <input
                                  type="number"
                                  step="0.1"
                                  value={comp.quantity}
                                  onChange={(e) =>
                                    updateComponentDecision(order, analysis, comp.id, {
                                      quantity: Number(e.target.value) || 1,
                                    })
                                  }
                                  className="w-16 bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 font-mono font-black text-amber-300 text-center"
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Додавання додаткової комплектуючої з каталогу BAS */}
                    <div className="flex flex-wrap items-center gap-2 pt-2">
                      <select
                        value={addingItemIdByOrder[order.id] || ''}
                        onChange={(e) =>
                          setAddingItemIdByOrder((prev) => ({
                            ...prev,
                            [order.id]: e.target.value,
                          }))
                        }
                        className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-slate-200 max-w-xs"
                      >
                        <option value="">➕ Додати комплектуючу з каталогу BAS на заміну...</option>
                        {catalogItems.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name} ({it.unit || 'шт'})
                          </option>
                        ))}
                      </select>
                      {addingItemIdByOrder[order.id] && (
                        <button
                          type="button"
                          onClick={() => handleAddExtraComponent(order, analysis)}
                          className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white font-bold rounded-xl text-xs cursor-pointer"
                        >
                          + Додати у список
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Коментар майстра + кнопка підтвердження */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-2 border-t border-slate-800">
                    <input
                      type="text"
                      placeholder="Примітка майстра після розбірки (необов'язково)..."
                      value={draft.masterComment}
                      onChange={(e) =>
                        updateDraft(order, analysis, { masterComment: e.target.value })
                      }
                      className="flex-1 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2.5 text-xs text-white placeholder-slate-500"
                    />

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleConfirmDisassembled(order, analysis)}
                      className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black rounded-xl text-xs shadow-lg shadow-emerald-600/30 cursor-pointer active:scale-95 whitespace-nowrap"
                    >
                      {isBusy
                        ? '⏳ Оновлення документів 1С...'
                        : '✅ Зафіксувати дефектовку ➔ Розіслати по етапах та оновити Замовлення в 1С'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. ПРОМІЖНИЙ ЕТАП: ПІДРІЗКА / ВКОРОЧЕННЯ МАТЕРІАЛУ КЛІЄНТА */}
      {intermediateTrimQueue.length > 0 && (
        <div className="bg-slate-900 border-2 border-sky-500/80 rounded-2xl p-4 shadow-xl space-y-3 animate-fadeIn">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xl">🔄</span>
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-sky-300">
                  Проміжний етап: Підрізка матеріалу клієнта ({intermediateTrimQueue.length})
                </h3>
                <p className="text-xs text-slate-400">
                  Вкоротіть комплектуючі клієнта за розмірами нижче та передайте на стіл Збірки:
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {intermediateTrimQueue.map(({ order, analysis }) => {
              const isBusy = processingId === order.id;
              return (
                <div
                  key={order.id}
                  className="p-3.5 bg-slate-950 border border-sky-600/60 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-black text-sky-400 text-xs">
                        #{order.customerOrderNumber || order.number}
                      </span>
                      <span className="text-xs font-bold text-white">({order.customerName})</span>
                    </div>
                    <div className="text-sm font-mono font-black text-amber-300">
                      ✂️ Полотно підрізати до: {analysis.initialWidthMm} × {analysis.initialHeightMm} мм
                    </div>
                    {analysis.profileActionAfterRevision !== 'none' && (
                      <div className="text-xs font-mono font-bold text-sky-300">
                        🪚 Профіль: Труба — {analysis.initialTubeLengthMm} мм | Балка — {analysis.initialBarLengthMm} мм
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleReopenDisassembly(order)}
                      className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold rounded-xl text-xs border border-amber-500/40 cursor-pointer whitespace-nowrap"
                      title="Повернути замовлення назад у таблицю розбірки для зміни розмірів та комплектуючих"
                    >
                      ↩ На розбірку
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleConfirmIntermediateTrimDone(order, analysis)}
                      className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black rounded-xl text-xs shadow-md cursor-pointer whitespace-nowrap"
                    >
                      {isBusy ? '⏳...' : '✅ Підрізку виконано ➔ Запакувати / Далі'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <QuickPackagingModal
        isOpen={Boolean(packagingRepairContext)}
        onClose={() => setPackagingRepairContext(null)}
        stepConfig={packagingRepairContext?.stepConfig || null}
        orderNumber={
          packagingRepairContext?.order.customerOrderNumber ||
          packagingRepairContext?.order.number ||
          ''
        }
        maxProductWidthMm={packagingRepairContext?.maxWidthMm || 600}
        catalogItems={catalogItems}
        onConfirm={(pack) => {
          if (!packagingRepairContext) return;
          const ctx = packagingRepairContext;
          setPackagingRepairContext(null);
          submitTrimCompletionToBas(ctx.order, ctx.nextStatus, ctx.isFinal, pack);
        }}
      />
    </div>
  );
};