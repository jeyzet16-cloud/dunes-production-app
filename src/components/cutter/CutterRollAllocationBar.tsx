import React from 'react';
import type {
  CutterNoticeItem,
  CutterPartialSplitRequest,
  RollStockItem,
  GroupedMaterialStock,
} from '../../types/domain';
import { getPrimaryOrderNumber } from '../../utils/orderNumberHelper';

export interface FabricOrderAllocationItem {
  orderId: string;
  orderNumber: string;
  customerOrderNumber?: string;
  customerRefNumber?: string;
  customerName?: string;
  items: any[];
  cutCountInOrder: number;
  isPartiallyCut: boolean;
  hasPartialSplitConflict: boolean;
  estimatedLengthM: number;
  isUrgent: boolean;
  assignedRollId: string;
  assignment: 'current' | 'next' | 'shortage';
  fitsInCurrent: boolean;
}

interface CutterAlertsBarProps {
  cutterNotices: CutterNoticeItem[];
  partialSplitConflicts: FabricOrderAllocationItem[];
  pendingPartialSplitRequest: CutterPartialSplitRequest | null;
  onSelectPhysicalRoll: (rollId: string) => void;
  onDismissNotice: (noticeId: string) => void;
  onSendPartialSplitRequest: (ord: FabricOrderAllocationItem) => void;
}

export const CutterAlertsBar: React.FC<CutterAlertsBarProps> = ({
  cutterNotices,
  partialSplitConflicts,
  pendingPartialSplitRequest,
  onSelectPhysicalRoll,
  onDismissNotice,
  onSendPartialSplitRequest,
}) => {
  if (cutterNotices.length === 0 && partialSplitConflicts.length === 0) {
    return null;
  }

  return (
    <div className="space-y-2">
      {cutterNotices.map((notice) => (
        <div
          key={notice.id}
          className={`p-3 rounded-2xl border-2 shadow-xl flex flex-wrap items-center justify-between gap-3 text-white ${
            notice.type === 'replace_fabric'
              ? 'bg-indigo-950/90 border-indigo-400'
              : notice.type === 'recut_full'
              ? 'bg-amber-950/90 border-amber-400'
              : 'bg-emerald-950/90 border-emerald-400'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <span className="text-xl">
              {notice.type === 'replace_fabric'
                ? '🔄'
                : notice.type === 'recut_full'
                ? '♻️'
                : '✂️'}
            </span>
            <div>
              <div className="text-xs font-black uppercase tracking-wider text-amber-300">
                {notice.title} (Замовлення #{notice.orderNumber})
              </div>
              <p className="text-xs text-slate-200 mt-0.5">{notice.message}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {notice.targetRollId && (
              <button
                type="button"
                onClick={() => onSelectPhysicalRoll(notice.targetRollId!)}
                className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-black cursor-pointer"
              >
                🧵 Перейти на #{notice.targetRollId}
              </button>
            )}
            <button
              type="button"
              onClick={() => onDismissNotice(notice.id)}
              className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-xl text-xs font-bold cursor-pointer"
            >
              ✓ Прийнято
            </button>
          </div>
        </div>
      ))}

      {partialSplitConflicts.length > 0 && (
        <div className="bg-gradient-to-r from-red-950 via-rose-900 to-amber-950 border-2 border-red-500 p-3.5 rounded-2xl text-white shadow-xl space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-xl">🚨</span>
            <div>
              <h3 className="text-xs font-black uppercase tracking-wider text-amber-300">
                Ризик різнотону (Не вистачає рулону на замовлення)
              </h3>
              <p className="text-[11px] text-slate-200">
                Частина виробів уже відрізана на поточному рулоні, але на решту метражу не вистачає.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {partialSplitConflicts.map((c) => {
              const isAlreadyRequested = Boolean(
                pendingPartialSplitRequest &&
                  pendingPartialSplitRequest.orderId === c.orderId
              );

              return (
                <div
                  key={c.orderId}
                  className="bg-slate-950/90 border border-red-500/80 p-2.5 rounded-xl flex items-center justify-between gap-2"
                >
                  <div className="text-xs">
                    <span className="font-mono font-black text-amber-400">
                      #{getPrimaryOrderNumber(c)}
                    </span>{' '}
                    <span className="font-bold text-white">({c.customerName})</span>
                    <div className="text-[10px] text-slate-300">
                      Відрізано:{' '}
                      <b className="text-emerald-400">
                        {c.cutCountInOrder}/{c.items.length} шт
                      </b>
                    </div>
                  </div>

                  {isAlreadyRequested ? (
                    <span className="px-2.5 py-1 bg-amber-950 border border-amber-500 text-amber-300 rounded-lg text-[11px] font-bold">
                      ⏳ Очікує рішення
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSendPartialSplitRequest(c)}
                      className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-black cursor-pointer"
                    >
                      🚨 Запит диспетчеру
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

interface CutterRollOrdersAllocationStripProps {
  activePhysicalRollId: string;
  activeRollCapacityMm: number;
  totalAllocatedMeters: number;
  fabricOrdersAllocation: FabricOrderAllocationItem[];
  currentFabricRolls: RollStockItem[];
  matchedGroups: GroupedMaterialStock[];
  getRollId: (r: RollStockItem | null | undefined) => string;
  onAssignOrderToRoll: (orderId: string, targetRollId: string) => void;
  onRequestTransferToBas: (orderId: string, neededMeters: number) => void;
  onReportShortageToBas: (orderId: string, missingMeters: number) => void;
}

export const CutterRollOrdersAllocationStrip: React.FC<
  CutterRollOrdersAllocationStripProps
> = ({
  activePhysicalRollId,
  activeRollCapacityMm,
  totalAllocatedMeters,
  fabricOrdersAllocation,
  currentFabricRolls,
  matchedGroups,
  getRollId,
  onAssignOrderToRoll,
  onRequestTransferToBas,
  onReportShortageToBas,
}) => {
  const otherShopRolls = currentFabricRolls.filter(
    (r) => getRollId(r) !== activePhysicalRollId && r.quantity > 0
  );
  const mainWarehouseMeters = matchedGroups.reduce(
    (sum, g) => sum + (g.totalMainStock ?? 0),
    0
  );
  const hasNextInShop = otherShopRolls.length > 0;
  const hasInMainWarehouse = !hasNextInShop && mainWarehouseMeters > 0;
  const isTotalShortage = !hasNextInShop && !hasInMainWarehouse;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex items-center gap-2 bg-slate-950 px-2.5 py-1 rounded-xl border border-slate-800 font-mono text-[11px]">
        <span className="font-black text-white">🎯 #{activePhysicalRollId}:</span>
        <span className="text-slate-400">
          Всього: <b className="text-white">{(activeRollCapacityMm / 1000).toFixed(1)}м</b>
        </span>
        <span className="text-slate-600">|</span>
        <span className="text-slate-400">
          Зайнято: <b className="text-emerald-400">{totalAllocatedMeters.toFixed(2)}м</b>
        </span>
        <span className="text-slate-600">|</span>
        <span className="text-slate-400">
          Залишок:{' '}
          <b className="text-amber-300">
            {Math.max(0, activeRollCapacityMm / 1000 - totalAllocatedMeters).toFixed(2)}м
          </b>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {fabricOrdersAllocation.map((ord) => {
          const isCurrent = ord.assignment === 'current';
          const isShortage = ord.assignment === 'shortage';

          return (
            <div
              key={ord.orderId}
              className={`px-2.5 py-1 rounded-xl border flex flex-wrap items-center gap-1.5 text-[11px] ${
                isCurrent
                  ? 'bg-slate-950 border-emerald-500/60'
                  : isShortage
                  ? 'bg-rose-950/30 border-rose-500/60'
                  : 'bg-sky-950/30 border-sky-500/60'
              }`}
            >
              <span className="font-mono font-black text-sky-400">
                #{getPrimaryOrderNumber(ord)}
              </span>
              <span className="text-slate-300 truncate max-w-[110px]">
                ({ord.customerName})
              </span>
              <span className="font-mono text-emerald-300 font-bold">
                {ord.cutCountInOrder}/{ord.items.length} шт (~{ord.estimatedLengthM}м)
              </span>

              {ord.cutCountInOrder === 0 && (
                <>
                  {currentFabricRolls.length > 1 ? (
                    <select
                      value={ord.assignedRollId}
                      onChange={(e) => onAssignOrderToRoll(ord.orderId, e.target.value)}
                      className="bg-slate-900 border border-slate-700 text-slate-200 rounded px-1.5 py-0.5 text-[10px] font-mono font-bold cursor-pointer"
                    >
                      {currentFabricRolls.map((r) => {
                        const rId = getRollId(r);
                        return (
                          <option key={rId} value={rId}>
                            На #{rId} ({r.quantity} м)
                          </option>
                        );
                      })}
                      <option value="shortage">⏳ У дефіцит</option>
                    </select>
                  ) : isCurrent ? (
                    <button
                      type="button"
                      onClick={() => onAssignOrderToRoll(ord.orderId, 'shortage')}
                      className="px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-[10px] font-bold cursor-pointer"
                    >
                      ➔ Відкласти
                    </button>
                  ) : null}

                  {isShortage && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onAssignOrderToRoll(ord.orderId, activePhysicalRollId)
                        }
                        className="px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[10px] font-bold cursor-pointer"
                      >
                        ⬅ На #{activePhysicalRollId}
                      </button>

                      {hasInMainWarehouse && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestTransferToBas(ord.orderId, ord.estimatedLengthM)
                          }
                          className="px-1.5 py-0.5 bg-amber-600 hover:bg-amber-500 text-white rounded text-[10px] font-black cursor-pointer"
                        >
                          🚚 Довіз ({ord.estimatedLengthM}м)
                        </button>
                      )}

                      {isTotalShortage && (
                        <button
                          type="button"
                          onClick={() =>
                            onReportShortageToBas(ord.orderId, ord.estimatedLengthM)
                          }
                          className="px-1.5 py-0.5 bg-rose-600 hover:bg-rose-500 text-white rounded text-[10px] font-black cursor-pointer"
                        >
                          🚨 Дефіцит BAS
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};