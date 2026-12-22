import React, { useState, useMemo, useEffect } from 'react';
import type {
  ProductionOrder,
  ProductItem,
  CuttingDeviationReason,
  RecutRequestItem,
} from '../../types/domain';
import type { ResolvedStepProductHandoff, StepIncomingPart } from '../../utils/routeEngine';

interface DefectRecutModalProps {
  isOpen: boolean;
  onClose: () => void;
  order: ProductionOrder;
  product: ProductItem;
  pieceIndex: number;
  queueRank: number;
  handoff: ResolvedStepProductHandoff;
  initialMode?: 'upstream_recut' | 'own_component';
  initialUpstreamIdx?: number;
  initialOwnCompIdx?: number;
  currentTableName: string;
  operatorName: string;
  reasons: CuttingDeviationReason[];
  onConfirmOwnDefect: (params: {
    materialName: string;
    variant?: string;
    itemId?: string;
    quantity: number;
    unit: string;
    isLinearRoll?: boolean;
    defectLengthMm?: number;
    reasonName: string;
    requiresDispatcher: boolean;
    comment: string;
  }) => Promise<void>;
  onConfirmUpstreamRecut: (recutItems: RecutRequestItem[]) => Promise<void>;
}

export const DefectRecutModal: React.FC<DefectRecutModalProps> = ({
  isOpen,
  onClose,
  order,
  product,
  pieceIndex,
  queueRank,
  handoff,
  initialMode,
  initialUpstreamIdx,
  initialOwnCompIdx,
  currentTableName,
  operatorName,
  reasons,
  onConfirmOwnDefect,
  onConfirmUpstreamRecut,
}) => {
  const hasUpstream = handoff.incomingFromUpstream.length > 0;
  const hasOwnComponents = handoff.ownBoundComponents.length > 0;

  const [mode, setMode] = useState<'upstream_recut' | 'own_component'>('own_component');
  const [selectedUpstreamIdx, setSelectedUpstreamIdx] = useState<number[]>([0]);
  const [blame, setBlame] = useState<'previous_stage' | 'current_stage'>('previous_stage');

  const [selectedOwnCompIdx, setSelectedOwnCompIdx] = useState<number>(0);
  const [ownDefectQty, setOwnDefectQty] = useState<number>(1);
  const [ownDefectMm, setOwnDefectMm] = useState<number>(250);

  const activeReasons = useMemo(() => {
    const list = (reasons || []).filter((r) => r.isActive !== false);
    if (list.length > 0) return list;
    return [
      {
        id: 'def-prev-stage',
        name: 'Пропущений брак попереднього етапу / фабричний дефект деталі',
        approvalType: 'auto' as const,
        isActive: true,
      },
      {
        id: 'def-curr-stage',
        name: 'Пошкоджено під час операції на поточному столі',
        approvalType: 'auto' as const,
        isActive: true,
      },
      {
        id: 'def-critical',
        name: 'Критичний брак партії (потребує рішення диспетчера)',
        approvalType: 'requires_dispatcher' as const,
        isActive: true,
      },
    ];
  }, [reasons]);

  const [reasonId, setReasonId] = useState<string>('');
  const [comment, setComment] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;

    const resolvedMode =
      initialMode === 'upstream_recut' && hasUpstream
        ? 'upstream_recut'
        : initialMode === 'own_component' && hasOwnComponents
        ? 'own_component'
        : hasOwnComponents
        ? 'own_component'
        : 'upstream_recut';

    setMode(resolvedMode);

    if (typeof initialUpstreamIdx === 'number' && handoff.incomingFromUpstream[initialUpstreamIdx]) {
      setSelectedUpstreamIdx([initialUpstreamIdx]);
    } else {
      setSelectedUpstreamIdx(hasUpstream ? [0] : []);
    }

    const targetOwnIdx =
      typeof initialOwnCompIdx === 'number' && handoff.ownBoundComponents[initialOwnCompIdx]
        ? initialOwnCompIdx
        : 0;
    setSelectedOwnCompIdx(targetOwnIdx);

    const chosenComp = handoff.ownBoundComponents[targetOwnIdx];
    if (chosenComp) {
      if (chosenComp.isLinearRoll) {
        setOwnDefectMm(chosenComp.singleLengthMm || 300);
        setOwnDefectQty(chosenComp.unitQuantity || 1);
      } else {
        setOwnDefectQty(chosenComp.unitQuantity || 1);
      }
    }

    setReasonId(activeReasons[0]?.id || '');
    setComment('');
  }, [
    isOpen,
    initialMode,
    initialUpstreamIdx,
    initialOwnCompIdx,
    hasUpstream,
    hasOwnComponents,
    handoff.incomingFromUpstream,
    handoff.ownBoundComponents,
    activeReasons,
  ]);

  if (!isOpen) return null;

  const selectedOwnComp = handoff.ownBoundComponents[selectedOwnCompIdx];
  const isSelectedOwnLinear = Boolean(selectedOwnComp?.isLinearRoll);

  const toggleUpstreamSelection = (idx: number) => {
    setSelectedUpstreamIdx((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]
    );
  };

  const handleSubmit = async () => {
    const chosenReason =
      activeReasons.find((r) => r.id === reasonId) || activeReasons[0];

    setIsSubmitting(true);
    try {
      if (mode === 'upstream_recut') {
        if (selectedUpstreamIdx.length === 0) {
          alert('Оберіть хоча б одну заготовку з попереднього етапу для повернення на переріз!');
          setIsSubmitting(false);
          return;
        }

        const nowIso = new Date().toISOString();
        const recuts: RecutRequestItem[] = selectedUpstreamIdx
          .map((idx) => handoff.incomingFromUpstream[idx])
          .filter((p): p is StepIncomingPart => Boolean(p))
          .map((part, i) => ({
            id: `recut-${order.id}-${product.id || 'p'}-${pieceIndex}-${Date.now()}-${i}`,
            orderId: order.id,
            orderNumber: order.number,
            customerOrderNumber: order.customerOrderNumber || order.number,
            customerName: order.customerName || 'Покупець',
            productId: String(product.id || '1'),
            productName: product.name,
            productVariant: product.variant,
            pieceIndex,
            queueRank,
            targetStepId: part.fromStepId,
            targetStepName: part.fromStepName,
            targetTableId: part.fromTableId,
            targetType: part.targetType,
            materialName: part.materialName,
            variantName: part.variantName,
            itemId: part.itemId,
            groupId: part.groupId,
            widthMm: part.widthMm,
            heightMm: part.heightMm,
            lengthMm: part.lengthMm,
            quantity: 1,
            unit: part.unit,
            reason: `${chosenReason.name}${comment.trim() ? ` (${comment.trim()})` : ''}`,
            blame,
            requestedBy: operatorName,
            requestedFromTable: currentTableName,
            requestedAt: nowIso,
            status: 'pending_recut',
          }));

        await onConfirmUpstreamRecut(recuts);
      } else {
        if (!selectedOwnComp) {
          alert('Оберіть комплектуючу поточного етапу!');
          setIsSubmitting(false);
          return;
        }

        const finalQty = isSelectedOwnLinear
          ? Number((ownDefectMm / 1000).toFixed(3))
          : ownDefectQty;

        if (finalQty <= 0) {
          alert('Вкажіть розмір / кількість браку більше 0!');
          setIsSubmitting(false);
          return;
        }

        await onConfirmOwnDefect({
          materialName: selectedOwnComp.material,
          variant: selectedOwnComp.variant,
          itemId: selectedOwnComp.itemId,
          quantity: finalQty,
          unit: selectedOwnComp.unit,
          isLinearRoll: isSelectedOwnLinear,
          defectLengthMm: isSelectedOwnLinear ? ownDefectMm : undefined,
          reasonName: chosenReason.name,
          requiresDispatcher: chosenReason.approvalType === 'requires_dispatcher',
          comment: comment.trim(),
        });
      }
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4 select-none">
      <div className="bg-slate-900 border-2 border-rose-500/80 rounded-2xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-black text-white flex items-center gap-2">
              <span>⚠️</span>
              <span>Фіксація браку комплектуючої / Переріз заготовки</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5 font-mono">
              ЗК #{order.customerOrderNumber || order.number} | Місце #{queueRank} | Штора #{pieceIndex + 1} ({product.name})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white rounded-lg text-xs font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Перемикач типу браку (доступні обидва або передобрання з натиснутого рядка) */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!hasOwnComponents}
            onClick={() => setMode('own_component')}
            className={`p-2.5 rounded-xl border text-xs font-bold text-left transition-all cursor-pointer disabled:opacity-40 ${
              mode === 'own_component'
                ? 'bg-rose-950/80 border-rose-400 text-rose-200 shadow-md'
                : 'bg-slate-950 border-slate-800 text-slate-400'
            }`}
          >
            <div className="font-black">🔩 1. Брак комплектуючої столу</div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Механізм, вантаж, з&apos;єднувач, жилка, ланцюжок, скотч
            </div>
          </button>

          <button
            type="button"
            disabled={!hasUpstream}
            onClick={() => setMode('upstream_recut')}
            className={`p-2.5 rounded-xl border text-xs font-bold text-left transition-all cursor-pointer disabled:opacity-40 ${
              mode === 'upstream_recut'
                ? 'bg-amber-950/80 border-amber-400 text-amber-200 shadow-md'
                : 'bg-slate-950 border-slate-800 text-slate-400'
            }`}
          >
            <div className="font-black">🔄 2. Переріз із попереднього етапу</div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Повернути полотно 2D, трубу, балку або вузол на переріз
            </div>
          </button>
        </div>

        {mode === 'own_component' ? (
          <div className="space-y-3 text-xs">
            <div>
              <label className="text-slate-300 font-bold block mb-1">
                На якій комплектуючій виявлено брак:
              </label>
              <select
                value={selectedOwnCompIdx}
                onChange={(e) => {
                  const idx = Number(e.target.value);
                  setSelectedOwnCompIdx(idx);
                  const c = handoff.ownBoundComponents[idx];
                  if (c) {
                    if (c.isLinearRoll) {
                      setOwnDefectMm(c.singleLengthMm || 300);
                    } else {
                      setOwnDefectQty(c.unitQuantity || 1);
                    }
                  }
                }}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-white font-bold"
              >
                {handoff.ownBoundComponents.map((c, idx) => (
                  <option key={idx} value={idx}>
                    {c.isLinearRoll ? '🎞️ ' : '🔩 '}
                    {c.material}
                    {c.variant ? ` (${c.variant})` : ''} — норма на 1 штору:{' '}
                    {c.isLinearRoll ? `${c.singleLengthMm} мм (${c.unitQuantity} ${c.unit})` : `${c.unitQuantity} ${c.unit}`}
                  </option>
                ))}
              </select>
            </div>

            {isSelectedOwnLinear ? (
              <div>
                <label className="text-slate-300 font-bold block mb-1">
                  Довжина бракованого відрізка від краю 0 мм (мм):
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="10"
                    min="10"
                    value={ownDefectMm}
                    onChange={(e) => setOwnDefectMm(Math.max(0, Number(e.target.value)))}
                    className="flex-1 bg-slate-950 border border-rose-500/70 rounded-xl p-2.5 text-base font-mono font-black text-rose-300"
                  />
                  <span className="px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 font-mono text-amber-300 font-bold">
                    = {(ownDefectMm / 1000).toFixed(3)} {selectedOwnComp?.unit || 'пог.м'}
                  </span>
                </div>
              </div>
            ) : (
              <div>
                <label className="text-slate-300 font-bold block mb-1">
                  Кількість бракованих одиниць на списання ({selectedOwnComp?.unit || 'шт'}):
                </label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={ownDefectQty}
                  onChange={(e) => setOwnDefectQty(Math.max(0, Number(e.target.value)))}
                  className="w-full bg-slate-950 border border-rose-500/70 rounded-xl p-2.5 text-base font-mono font-black text-rose-300"
                />
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="space-y-1.5">
              <span className="text-slate-300 font-bold block">
                Відмітьте заготовку з попереднього етапу, яку потрібно перерізати:
              </span>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {handoff.incomingFromUpstream.map((part, idx) => {
                  const isChecked = selectedUpstreamIdx.includes(idx);
                  return (
                    <div
                      key={`${part.fromStepId}-${idx}`}
                      onClick={() => toggleUpstreamSelection(idx)}
                      className={`p-2.5 rounded-xl border cursor-pointer flex items-center justify-between gap-2 transition-all ${
                        isChecked
                          ? 'bg-amber-950/60 border-amber-400 text-white'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {}}
                          className="w-4 h-4 rounded"
                        />
                        <div>
                          <div className="font-bold text-white">{part.title}</div>
                          <div className="text-[10px] font-mono text-emerald-400">
                            З етапу #{part.fromStepNumber} «{part.fromStepName}»
                          </div>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 font-mono font-black text-amber-300 shrink-0">
                        {part.dimensionsText}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="text-slate-400 font-bold block mb-1">На чиєму етапі виник брак:</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setBlame('previous_stage')}
                  className={`p-2 rounded-xl border font-bold cursor-pointer ${
                    blame === 'previous_stage'
                      ? 'bg-sky-950 border-sky-400 text-sky-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  ⏪ Пропустив попередній етап
                </button>
                <button
                  type="button"
                  onClick={() => setBlame('current_stage')}
                  className={`p-2 rounded-xl border font-bold cursor-pointer ${
                    blame === 'current_stage'
                      ? 'bg-amber-950 border-amber-400 text-amber-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400'
                  }`}
                >
                  🛠️ Пошкоджено на цьому столі
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Причина та коментар */}
        <div className="space-y-2.5 text-xs pt-1 border-t border-slate-800">
          <div>
            <label className="text-slate-400 font-bold block mb-1">Причина з довідника BAS:</label>
            <select
              value={reasonId}
              onChange={(e) => setReasonId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2.5 text-white"
            >
              {activeReasons.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.approvalType === 'requires_dispatcher' ? '🔒 ' : '⚡ '}
                  {r.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-slate-400 block mb-1">Коментар майстра (необов&apos;язково):</label>
            <input
              type="text"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Деталі дефекту..."
              className="w-full bg-slate-950 border border-slate-700 rounded-xl p-2 text-white"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
          >
            Скасувати
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={handleSubmit}
            className="px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white rounded-xl text-xs font-black cursor-pointer shadow-lg shadow-rose-600/30"
          >
            {isSubmitting
              ? 'Запис у BAS...'
              : mode === 'upstream_recut'
              ? '🔄 Відправити на терміновий переріз'
              : '⚠️ Зафіксувати брак у BAS'}
          </button>
        </div>
      </div>
    </div>
  );
};