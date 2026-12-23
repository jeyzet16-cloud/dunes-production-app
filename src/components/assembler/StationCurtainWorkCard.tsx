import React, { useRef } from 'react';
import { getPrimaryOrderNumber, getSecondaryBasNumber } from '../../utils/orderNumberHelper';
import type {
  ProductionOrder,
  ProductItem,
  RouteStepConfig,
  CuttingTableConfig,
} from '../../types/domain';
import { formatOrderStatusLabel, type ResolvedStepProductHandoff } from '../../utils/routeEngine';

export interface CurtainChecklistRow {
  key: string;
  category: 'upstream' | 'linear_1d' | 'hardware';
  badge: string;
  title: string;
  rightText: string;
  isChecked: boolean;
  upstreamIdx?: number;
  ownCompIdx?: number;
}

export interface OrderCurtainUnit {
  curtainNumber: number;
  curtainPieceId: string;
  prod: ProductItem;
  prodIdx: number;
  pieceIdx: number;
  widthMm: number;
  handoff: ResolvedStepProductHandoff;
  rows: CurtainChecklistRow[];
  allRowKeys: string[];
  checkedCount: number;
  isCurtainDone: boolean;
  isReadyFromUpstream: boolean;
  waitingUpstreamStepNames: string[];
  hasPendingRecut: boolean;
  pendingRecutLabels: string[];
}

interface StationCurtainWorkCardProps {
  order: ProductionOrder;
  routeName: string;
  step: RouteStepConfig | null;
  queueRank: number;
  waitingFor?: string[];
  curtainsList: OrderCurtainUnit[];
  activeCurtainIdx: number;
  onSelectCurtainIdx: (idx: number) => void;
  orderInBatchCount: number;
  activeTable: CuttingTableConfig | undefined;
  hasHybrid1DRollModule: boolean;
  pieceStates: Record<string, { isCut: boolean; isRotated: boolean }>;
  submittedHybridCutIds: Set<string>;
  busyOrderId: string | null;
  splitRatioPercent: number;
  checklistColumns: number;
  onUpdateSplitRatio: (nextRatio: number) => void;
  onToggleChecklistRow: (
    order: ProductionOrder,
    unit: OrderCurtainUnit,
    rowKey: string
  ) => void;
  onConfirmCurtainAssembly: (
    order: ProductionOrder,
    unit: OrderCurtainUnit,
    totalCurtainsInOrder: number
  ) => void;
  onToggleWholeCurtainFast: (
    order: ProductionOrder,
    unit: OrderCurtainUnit,
    totalCurtainsInOrder: number
  ) => void;
  onOpenDefectModal: (ctx: {
    order: ProductionOrder;
    product: ProductItem;
    pieceIndex: number;
    queueRank: number;
    handoff: ResolvedStepProductHandoff;
    initialMode?: 'upstream_recut' | 'own_component';
    initialUpstreamIdx?: number;
    initialOwnCompIdx?: number;
  }) => void;
  onSubmitHybrid1DRollAct: (
    order: ProductionOrder,
    materialName: string,
    variantName: string,
    fullKey: string,
    cutRows: Array<{ cutTaskId: string; curtainNumber: number; lengthMm: number }>
  ) => void;
  onTransferStationBatch: () => void;
  batchItemsCount: number;
}

export const StationCurtainWorkCard: React.FC<StationCurtainWorkCardProps> = ({
  order,
  routeName,
  step,
  queueRank,
  waitingFor,
  curtainsList,
  activeCurtainIdx,
  onSelectCurtainIdx,
  orderInBatchCount,
  activeTable,
  hasHybrid1DRollModule,
  pieceStates,
  submittedHybridCutIds,
  busyOrderId,
  splitRatioPercent,
  checklistColumns,
  onUpdateSplitRatio,
  onToggleChecklistRow,
  onConfirmCurtainAssembly,
  onToggleWholeCurtainFast,
  onOpenDefectModal,
  onSubmitHybrid1DRollAct,
  onTransferStationBatch,
  batchItemsCount,
}) => {
  const splitContainerRef = useRef<HTMLDivElement | null>(null);

  const isUrgent = Boolean(
    order.isUrgent || order.urgentRequest?.status === 'approved'
  );

  const activeCurtain = curtainsList[activeCurtainIdx] || null;
  const nextCurtain =
    curtainsList[activeCurtainIdx + 1] ||
    curtainsList.find((c, cIdx) => cIdx !== activeCurtainIdx && !c.isCurtainDone) ||
    null;

  const completedCurtainsCount = curtainsList.filter((c) => c.isCurtainDone).length;
  const readyFromUpstreamCount = curtainsList.filter(
    (c) => c.isReadyFromUpstream
  ).length;

  const handleStartSplitDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    if (!splitContainerRef.current) return;
    const rect = splitContainerRef.current.getBoundingClientRect();

    const onMove = (moveEv: PointerEvent) => {
      const pct = Math.round(((moveEv.clientX - rect.left) / rect.width) * 100);
      const clamped = Math.max(35, Math.min(85, pct));
      onUpdateSplitRatio(clamped);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      className={`p-3.5 rounded-2xl border space-y-3 shadow-xl ${
        isUrgent
          ? 'bg-red-950/30 border-2 border-red-500'
          : 'bg-slate-900/95 border-slate-800'
      }`}
    >
      {/* Шапка замовлення */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="px-2 py-0.5 rounded-lg font-mono text-xs font-black bg-emerald-500 text-slate-950">
            Місце #{queueRank}
          </span>
          <span className="font-mono font-black text-sky-400 text-sm">
            ЗК #{getPrimaryOrderNumber(order)}
          </span>
          {getSecondaryBasNumber(order) && (
            <span className="text-[11px] font-mono text-slate-400">
              ({getSecondaryBasNumber(order)})
            </span>
          )}
          <span className="text-xs text-white font-bold">
            ({order.customerName || 'Покупець'})
          </span>
          <span className="px-2 py-0.5 rounded bg-sky-950 border border-sky-700 text-sky-300 text-[10px] font-bold">
            🔀 {routeName}
          </span>
          {step && (
            <span className="px-2 py-0.5 rounded bg-purple-950 border border-purple-700 text-purple-300 text-[10px] font-mono font-bold">
              Етап: {step.statusName || step.name}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          {readyFromUpstreamCount < curtainsList.length && (
            <span className="px-2.5 py-1 rounded-xl bg-amber-950/80 border border-amber-600 text-amber-300 text-[11px] font-bold">
              📥 З попер. етапу: {readyFromUpstreamCount}/{curtainsList.length} штор
            </span>
          )}
          <span className="text-slate-300 bg-slate-950 px-2.5 py-1 rounded-xl border border-slate-800">
            Виконано штор:{' '}
            <b className="text-emerald-400">
              {completedCurtainsCount}/{curtainsList.length}
            </b>
          </span>
          {orderInBatchCount > 0 && (
            <span className="px-2.5 py-1 rounded-xl bg-emerald-950 border border-emerald-500 text-emerald-300 font-black">
              Під столом: {orderInBatchCount} шт
            </span>
          )}
        </div>
      </div>

      {waitingFor && waitingFor.length > 0 ? (
        <div className="p-3.5 bg-amber-950/40 border border-amber-600/70 rounded-xl text-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-amber-200">
            <div>
              ⏳ Очікує передачі першої пачки з попередніх етапів:{' '}
              <b className="text-amber-300">{waitingFor.join(', ')}</b>
            </div>
            <span className="px-2.5 py-1 rounded bg-slate-950 border border-amber-700 font-mono text-[11px] text-amber-300">
              Статус ЗК: {formatOrderStatusLabel(order.status)}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-2 border-t border-amber-800/50">
            {curtainsList.map((previewUnit) => (
              <div
                key={previewUnit.curtainPieceId}
                className="p-2.5 rounded-xl bg-slate-950/90 border border-slate-800 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-black text-white">
                    Штора #{previewUnit.curtainNumber}: {previewUnit.prod.name}
                  </span>
                  <span className="text-[10px] font-mono text-sky-300">
                    {previewUnit.prod.variant}
                  </span>
                </div>
                <div className="space-y-1">
                  {previewUnit.rows.map((r) => (
                    <div
                      key={r.key}
                      className="px-2 py-1 rounded bg-slate-900 border border-slate-800/80 flex items-center justify-between gap-2 text-[10px] font-mono text-slate-300"
                    >
                      <span className="truncate">
                        <b className="text-amber-300">{r.badge}:</b> {r.title}
                      </span>
                      <span className="font-bold text-emerald-400 shrink-0">
                        {r.rightText}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Вкладки штор замовлення */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {curtainsList.map((cUnit, cIdx) => {
              const isFocused = cIdx === activeCurtainIdx;
              const isNextPreview =
                nextCurtain?.curtainPieceId === cUnit.curtainPieceId && !isFocused;

              return (
                <button
                  key={cUnit.curtainPieceId}
                  type="button"
                  onClick={() => onSelectCurtainIdx(cIdx)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-mono font-black whitespace-nowrap cursor-pointer transition-all flex items-center gap-1.5 dunes-scaled-btn ${
                    cUnit.hasPendingRecut
                      ? 'bg-amber-950 border-amber-400 text-amber-200'
                      : !cUnit.isReadyFromUpstream
                      ? 'bg-slate-950/50 border-amber-800/60 text-amber-400/80'
                      : isFocused
                      ? 'bg-sky-600 border-sky-300 text-white shadow-lg ring-2 ring-sky-400/50'
                      : cUnit.isCurtainDone
                      ? 'bg-emerald-950/70 border-emerald-600 text-emerald-300'
                      : isNextPreview
                      ? 'bg-slate-800 border-amber-500/60 text-amber-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <span>
                    {cUnit.hasPendingRecut
                      ? '🔄'
                      : !cUnit.isReadyFromUpstream
                      ? '⏳'
                      : isFocused
                      ? '🎯'
                      : cUnit.isCurtainDone
                      ? '✓'
                      : isNextPreview
                      ? '⏭️'
                      : '•'}
                  </span>
                  <span>Штора #{cUnit.curtainNumber}</span>
                  <span className="px-1.5 py-0.2 rounded bg-black/40 text-[10px]">
                    {!cUnit.isReadyFromUpstream
                      ? 'Чекає'
                      : `${cUnit.checkedCount}/${cUnit.rows.length || 1}`}
                  </span>
                </button>
              );
            })}
          </div>

          {activeCurtain && (
            <div
              ref={splitContainerRef}
              className="flex flex-col lg:flex-row gap-2 items-stretch"
            >
              {/* ЛІВА ЗОНА: АКТИВНА ШТОРА В РОБОТІ (ширина регулюється повзунком або перетягуванням межі) */}
              <div
                style={{ flexBasis: `${splitRatioPercent}%` }}
                className={`p-4 rounded-2xl border-2 flex flex-col justify-between gap-3 min-w-0 ${
                  activeCurtain.hasPendingRecut || !activeCurtain.isReadyFromUpstream
                    ? 'bg-amber-950/40 border-amber-500/80'
                    : activeCurtain.isCurtainDone
                    ? 'bg-emerald-950/35 border-emerald-500'
                    : 'bg-slate-950 border-sky-500/80 shadow-lg'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2.5 py-0.5 rounded-lg bg-sky-500 text-slate-950 font-mono font-black text-xs">
                          🎯 В РОБОТІ: ШТОРА #{activeCurtain.curtainNumber} з{' '}
                          {curtainsList.length}
                        </span>
                        <span className="text-sm font-black text-white">
                          {activeCurtain.prod.name}
                        </span>
                        {!activeCurtain.isReadyFromUpstream && (
                          <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-black text-[10px]">
                            ⏳ Чекає передачі з:{' '}
                            {activeCurtain.waitingUpstreamStepNames.join(', ')}
                          </span>
                        )}
                      </div>
                      {activeCurtain.prod.variant && (
                        <div className="font-mono text-amber-300 font-bold mt-1 dunes-scaled-dim">
                          📐 {activeCurtain.prod.variant} (Ширина: {activeCurtain.widthMm} мм)
                        </div>
                      )}
                      {activeCurtain.prod.specComment &&
                        activeCurtain.prod.specComment.trim() !== '' && (
                          <div className="p-2.5 rounded-xl bg-amber-950/55 border-2 border-amber-400/80 text-xs text-amber-100 space-y-1 shadow-sm">
                            <div className="font-black text-amber-300 flex items-center gap-1.5">
                              <span>🎨</span>
                              <span>Схема комбінації / примітка специфікації:</span>
                            </div>
                            <div className="font-mono text-[11.5px] leading-snug text-white break-words">
                              {activeCurtain.prod.specComment}
                            </div>
                          </div>
                        )}
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-xl font-mono font-black text-xs ${
                        activeCurtain.isCurtainDone
                          ? 'bg-emerald-500 text-slate-950'
                          : 'bg-slate-900 border border-slate-700 text-sky-300'
                      }`}
                    >
                      Вузлів: {activeCurtain.checkedCount}/
                      {activeCurtain.rows.length || 1}
                    </span>
                  </div>

                  {activeTable?.hasPackaging &&
                    (activeTable.packagingRules?.length || 0) > 0 && (
                      <div className="p-2 rounded-xl bg-purple-950/35 border border-purple-500/50 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-bold text-purple-200">
                          📦 Доступна упаковка столу:
                        </span>
                        <div className="flex flex-wrap gap-1.5 font-mono">
                          {(activeTable.packagingRules || []).map((r) => (
                            <span
                              key={r.itemId}
                              className="px-2 py-0.5 rounded bg-slate-950 border border-purple-500/50 text-purple-200"
                            >
                              {r.name} ({r.unit})
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                  {activeCurtain.rows.length === 0 ? (
                    <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-400">
                      Виконайте операцію етапу над виробом і натисніть кнопку завершення штори нижче.
                    </div>
                  ) : (
                    <div
                      style={{
                        display: 'grid',
                        gap: '0.45rem',
                        gridTemplateColumns: `repeat(${Math.max(
                          1,
                          checklistColumns
                        )}, minmax(0, 1fr))`,
                      }}
                    >
                      {activeCurtain.rows.map((row) => (
                        <div
                          key={row.key}
                          onClick={() =>
                            onToggleChecklistRow(order, activeCurtain, row.key)
                          }
                          className={`p-2 rounded-xl border flex items-center justify-between gap-1.5 cursor-pointer transition-all dunes-scaled-text ${
                            row.isChecked
                              ? 'bg-emerald-950/80 border-emerald-500 text-emerald-100 shadow-sm'
                              : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={row.isChecked}
                              onChange={() => {}}
                              className="w-4 h-4 rounded accent-emerald-500 cursor-pointer shrink-0"
                            />
                            <div className="truncate">
                              <div className="text-[9px] font-mono text-slate-400">
                                {row.badge}
                              </div>
                              <div className="font-bold truncate" title={row.title}>
                                {row.title}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <span className="font-mono font-black text-amber-300 text-xs bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">
                              {row.rightText}
                            </span>
                            <button
                              type="button"
                              title={`Зафіксувати брак або переріз для «${row.title}»`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenDefectModal({
                                  order,
                                  product: activeCurtain.prod,
                                  pieceIndex: activeCurtain.pieceIdx,
                                  queueRank,
                                  handoff: activeCurtain.handoff,
                                  initialMode:
                                    row.category === 'upstream'
                                      ? 'upstream_recut'
                                      : 'own_component',
                                  initialUpstreamIdx: row.upstreamIdx,
                                  initialOwnCompIdx: row.ownCompIdx,
                                });
                              }}
                              className="px-1.5 py-0.5 rounded bg-rose-950/90 hover:bg-rose-700 border border-rose-600/70 text-rose-200 text-[10px] font-bold cursor-pointer transition-colors"
                            >
                              ⚠️
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {hasHybrid1DRollModule &&
                    activeCurtain.handoff.ownLinear1DRolls.some((_rComp, rIdx) =>
                      curtainsList.some((cu) => {
                        const cutId = `${order.id}-hyb1d-${
                          cu.prod.id || cu.prodIdx
                        }-${rIdx}-${cu.pieceIdx}`;
                        const isChecked = Boolean(
                          pieceStates[`${cu.curtainPieceId}__roll_${rIdx}`]?.isCut ||
                            cu.isCurtainDone
                        );
                        return isChecked && !submittedHybridCutIds.has(cutId);
                      })
                    ) && (
                      <div className="p-2 rounded-xl bg-slate-900/90 border border-teal-500/40 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-teal-300 font-bold font-mono">
                          ✂️ Відрізані 1D-рулони готові до списання в BAS:
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {activeCurtain.handoff.ownLinear1DRolls.map((rComp, rIdx) => {
                            const cutRowsForMat = curtainsList
                              .map((cu) => ({
                                cutTaskId: `${order.id}-hyb1d-${
                                  cu.prod.id || cu.prodIdx
                                }-${rIdx}-${cu.pieceIdx}`,
                                curtainNumber: cu.curtainNumber,
                                lengthMm: rComp.singleLengthMm,
                                isChecked: Boolean(
                                  pieceStates[`${cu.curtainPieceId}__roll_${rIdx}`]
                                    ?.isCut || cu.isCurtainDone
                                ),
                              }))
                              .filter((x) => x.isChecked);

                            const unsubCount = cutRowsForMat.filter(
                              (x) => !submittedHybridCutIds.has(x.cutTaskId)
                            ).length;

                            if (unsubCount === 0) return null;

                            return (
                              <button
                                key={rComp.fullKey}
                                type="button"
                                onClick={() =>
                                  onSubmitHybrid1DRollAct(
                                    order,
                                    rComp.material,
                                    rComp.variant || '',
                                    rComp.fullKey,
                                    cutRowsForMat
                                  )
                                }
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black cursor-pointer"
                              >
                                ✂️ Списати {rComp.material} в BAS ({unsubCount} шт)
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                </div>

                {/* ДВІ ОКРЕМІ КНОПКИ ЗБІРКИ ШТОРИ + КНОПКА БРАКУ / ПЕРЕРІЗУ */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    disabled={
                      !activeCurtain.isReadyFromUpstream ||
                      (!activeCurtain.isCurtainDone &&
                        activeCurtain.checkedCount < activeCurtain.rows.length)
                    }
                    onClick={() =>
                      onConfirmCurtainAssembly(
                        order,
                        activeCurtain,
                        curtainsList.length
                      )
                    }
                    className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-black text-xs cursor-pointer shadow-md transition-all dunes-scaled-btn"
                  >
                    {activeCurtain.isCurtainDone
                      ? `✓ Штора #${activeCurtain.curtainNumber} у пачці під столом`
                      : activeCurtain.curtainNumber < curtainsList.length
                      ? `✅ Підтвердити Штору #${activeCurtain.curtainNumber} (${activeCurtain.checkedCount}/${activeCurtain.rows.length}) ➔ Штора #${
                          activeCurtain.curtainNumber + 1
                        }`
                      : `✅ Підтвердити Штору #${activeCurtain.curtainNumber} (${activeCurtain.checkedCount}/${activeCurtain.rows.length})`}
                  </button>

                  <button
                    type="button"
                    disabled={!activeCurtain.isReadyFromUpstream}
                    onClick={() =>
                      onToggleWholeCurtainFast(
                        order,
                        activeCurtain,
                        curtainsList.length
                      )
                    }
                    className="py-2.5 px-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white font-black text-xs cursor-pointer shadow-md transition-all dunes-scaled-btn"
                  >
                    {activeCurtain.isCurtainDone
                      ? '↩ Зняти відмітку'
                      : activeCurtain.curtainNumber < curtainsList.length
                      ? `⚡ Усі одразу ➔ Штора #${activeCurtain.curtainNumber + 1}`
                      : '⚡ Відмітити все одразу'}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onOpenDefectModal({
                        order,
                        product: activeCurtain.prod,
                        pieceIndex: activeCurtain.pieceIdx,
                        queueRank,
                        handoff: activeCurtain.handoff,
                      })
                    }
                    className="px-3.5 py-2.5 rounded-xl bg-rose-950 hover:bg-rose-800 border border-rose-600 text-rose-200 text-xs font-bold cursor-pointer shrink-0 dunes-scaled-btn"
                  >
                    ⚠️ Брак / Переріз
                  </button>
                </div>
              </div>

              {/* ІНТЕРАКТИВНИЙ РОЗДІЛЮВАЧ МІЖ АКТИВНОЮ І НАСТУПНОЮ ШТОРОЮ */}
              <div
                onPointerDown={handleStartSplitDrag}
                title="Потягніть вліво або вправо, щоб змінити пропорцію між Активною та Наступною шторою"
                className="hidden lg:flex w-2 cursor-ew-resize bg-slate-800 hover:bg-amber-400 rounded-full items-center justify-center transition-colors select-none"
              />

              {/* ПРАВА КОЛОНКА: НАСТУПНА ШТОРА */}
              <div
                style={{ flexBasis: `${100 - splitRatioPercent}%` }}
                className="p-4 rounded-2xl bg-slate-950/90 border border-slate-800 flex flex-col justify-between gap-3 min-w-0"
              >
                {nextCurtain ? (
                  <>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                        <span className="px-2.5 py-0.5 rounded-lg bg-amber-500/20 border border-amber-400/60 text-amber-300 font-mono font-black text-xs">
                          ⏭️ НАСТУПНА: ШТОРА #{nextCurtain.curtainNumber}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          {nextCurtain.checkedCount}/{nextCurtain.rows.length || 1} вузлів
                        </span>
                      </div>

                      <div>
                        <div className="text-xs font-black text-white">
                          {nextCurtain.prod.name}
                        </div>
                        {nextCurtain.prod.variant && (
                          <div className="text-[11px] font-mono text-sky-300 mt-0.5">
                            {nextCurtain.prod.variant}
                          </div>
                        )}
                        {nextCurtain.prod.specComment &&
                          nextCurtain.prod.specComment.trim() !== '' && (
                            <div className="mt-1 px-2 py-1 rounded-lg bg-amber-950/60 border border-amber-500/60 text-[10.5px] font-mono text-amber-200 line-clamp-2">
                              🎨 {nextCurtain.prod.specComment}
                            </div>
                          )}
                      </div>

                      {nextCurtain.prod.variant !== activeCurtain.prod.variant && (
                        <div className="p-2 rounded-xl bg-amber-950/80 border border-amber-400 text-[11px] text-amber-200 font-bold">
                          ⚠️ Увага: на Шторі #{nextCurtain.curtainNumber} змінюється розмір / характеристика!
                        </div>
                      )}

                      <div className="space-y-1 pt-1">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                          Комплект на Штору #{nextCurtain.curtainNumber}:
                        </span>
                        {nextCurtain.rows.slice(0, 6).map((r) => (
                          <div
                            key={r.key}
                            className="px-2 py-1 rounded bg-slate-900 border border-slate-800/90 flex items-center justify-between gap-1 text-[10px] font-mono text-slate-300"
                          >
                            <span className="truncate">{r.title}</span>
                            <b className="text-amber-300 shrink-0">{r.rightText}</b>
                          </div>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onSelectCurtainIdx(nextCurtain.curtainNumber - 1)
                      }
                      className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-black cursor-pointer transition-all dunes-scaled-btn"
                    >
                      Перемкнути на Штору #{nextCurtain.curtainNumber} ➔
                    </button>
                  </>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-center p-4 space-y-2.5">
                    <span className="text-2xl">🏁</span>
                    <div className="text-xs font-black text-emerald-400">
                      #{getPrimaryOrderNumber(order)}!
                    </div>
                    {batchItemsCount > 0 && (
                      <button
                        type="button"
                        disabled={Boolean(busyOrderId)}
                        onClick={onTransferStationBatch}
                        className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-xl text-xs shadow-lg cursor-pointer dunes-scaled-btn"
                      >
                        {activeTable?.hasPackaging
                          ? `📦 Запакувати та здати (${batchItemsCount} шт)`
                          : `📦 Здати готові штори далі (${batchItemsCount} шт)`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};