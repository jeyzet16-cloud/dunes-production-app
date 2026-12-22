import React, { useState, useEffect } from 'react';
import type { ProductionOrder, CutterPartialSplitRequest } from '../../types/domain';
import { getPrimaryOrderNumber } from '../../utils/orderNumberHelper';

type AlertTabId =
  | 'urgent'
  | 'manager_decisions'
  | 'plan_requests'
  | 'split_requests'
  | 'remnant_audits'
  | 'waiting_manager';

interface AlertTabItem {
  id: AlertTabId;
  label: string;
  icon: string;
  count: number;
  badgeClass: string;
}

interface DispatcherAlertsCenterProps {
  liveOrders: ProductionOrder[];
  pendingUrgentOrders: ProductionOrder[];
  cutterPlanRequests: any[];
  cutterPartialSplitRequests: any[];
  cutterRemnantAudits: any[];
  getOrderCutPiecesCount: (ord: ProductionOrder) => number;
  isFabricMaterialChange: (
    order: ProductionOrder,
    req?: ProductionOrder['materialChangeRequest']
  ) => boolean;
  onStatusChange: (orderId: string, newStatus: ProductionOrder['status']) => void;
  onApproveMaterialChange: (order: ProductionOrder, action: 'rack' | 'keep') => void;
  onCancelOrRejectMaterialChange: (
    order: ProductionOrder,
    decision: 'cancelled' | 'rejected'
  ) => void;
  onApprovePlanIncrease: (req: any, moveOverflowToNextRoll: boolean) => void;
  onRejectPlanIncrease: (req: any) => void;
  onEscalateToManager: (
    request: CutterPartialSplitRequest & { tableId?: string }
  ) => void;
  onApproveRemnantScrap: (audit: any) => void;
  onRejectScrapAndSendToRack: (audit: any) => void;
  onQuickApproveUrgency: (orderId: string) => void;
  onQuickRejectUrgency: (orderId: string) => void;
  onQuickConfirmCancelUrgency: (orderId: string) => void;
  onQuickRejectCancelUrgency: (orderId: string) => void;
}

export const DispatcherAlertsCenter: React.FC<DispatcherAlertsCenterProps> = ({
  liveOrders,
  pendingUrgentOrders,
  cutterPlanRequests,
  cutterPartialSplitRequests,
  cutterRemnantAudits,
  getOrderCutPiecesCount,
  isFabricMaterialChange,
  onStatusChange,
  onApproveMaterialChange,
  onCancelOrRejectMaterialChange,
  onApprovePlanIncrease,
  onRejectPlanIncrease,
  onEscalateToManager,
  onApproveRemnantScrap,
  onRejectScrapAndSendToRack,
  onQuickApproveUrgency,
  onQuickRejectUrgency,
  onQuickConfirmCancelUrgency,
  onQuickRejectCancelUrgency,
}) => {
  const waitingManagerOrders = liveOrders.filter(
    (o) => o.status === 'На погодженні зміни' && !o.materialChangeRequest
  );
  const managerDecisionOrders = liveOrders.filter((o) =>
    Boolean(o.materialChangeRequest)
  );

  const planOverflowOrderIds = new Set(
    cutterPlanRequests.flatMap((r) =>
      (r.overflowOrders || []).map((o: any) => o.orderId)
    )
  );
  const uniqueSplitRequests = cutterPartialSplitRequests.filter(
    (req) => !planOverflowOrderIds.has(req.orderId)
  );

  const allTabs: AlertTabItem[] = [
    {
      id: 'urgent',
      label: 'Терміновість',
      icon: '🚨',
      count: pendingUrgentOrders.length,
      badgeClass: 'bg-red-600 text-white border-red-400',
    },
    {
      id: 'manager_decisions',
      label: 'Рішення з 1С',
      icon: '🔄',
      count: managerDecisionOrders.length,
      badgeClass: 'bg-amber-500 text-slate-950 border-amber-300',
    },
    {
      id: 'plan_requests',
      label: 'План / Рулон',
      icon: '⚖️',
      count: cutterPlanRequests.length,
      badgeClass: 'bg-rose-600 text-white border-rose-400',
    },
    {
      id: 'split_requests',
      label: 'Розрив ЗК',
      icon: '✂️',
      count: uniqueSplitRequests.length,
      badgeClass: 'bg-red-700 text-white border-red-400',
    },
    {
      id: 'remnant_audits',
      label: 'Аудит залишків',
      icon: '🧐',
      count: cutterRemnantAudits.length,
      badgeClass: 'bg-amber-600 text-white border-amber-400',
    },
    {
      id: 'waiting_manager',
      label: 'У менеджера в 1С',
      icon: '📞',
      count: waitingManagerOrders.length,
      badgeClass: 'bg-slate-800 text-amber-300 border-amber-500/60',
    },
  ];

  const tabs = allTabs.filter((t) => t.count > 0);

  const [activeTabId, setActiveTabId] = useState<AlertTabId>('urgent');
  const [isCollapsed, setIsCollapsed] = useState<boolean>(false);

  useEffect(() => {
    if (tabs.length > 0 && !tabs.some((t) => t.id === activeTabId)) {
      setActiveTabId(tabs[0].id);
    }
  }, [tabs, activeTabId]);

  if (tabs.length === 0) return null;

  const currentTab = tabs.find((t) => t.id === activeTabId) || tabs[0];

  return (
    <div className="bg-slate-900/95 border-2 border-amber-500/80 rounded-2xl p-3 shadow-2xl space-y-2.5 text-white select-none">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-black uppercase tracking-wider text-amber-300 mr-1">
            ⚡ Центр рішень:
          </span>
          {tabs.map((tab) => {
            const isSelected = tab.id === currentTab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTabId(tab.id);
                  setIsCollapsed(false);
                }}
                className={`px-3 py-1.5 rounded-xl border text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                  isSelected
                    ? `${tab.badgeClass} shadow-lg ring-2 ring-white/40`
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                <span>{tab.icon}</span>
                <span>{tab.label}</span>
                <span className="px-1.5 py-0.2 rounded-full bg-black/40 font-mono text-[10px]">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setIsCollapsed(!isCollapsed)}
          className="px-2.5 py-1 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
        >
          {isCollapsed ? '▼ Розгорнути' : '▲ Згорнути'}
        </button>
      </div>

      {!isCollapsed && (
        <div className="pt-2 border-t border-slate-800">
          {currentTab.id === 'urgent' && (
            <div className="dunes-dynamic-cards-grid">
              {pendingUrgentOrders.map((ord) => (
                <div
                  key={ord.id}
                  className="bg-slate-950 border border-red-500/80 p-3 rounded-xl flex flex-col justify-between gap-2 shadow-lg"
                >
                  <div>
                    <div className="flex justify-between items-center">
                      <span className="font-mono font-black text-sky-400 text-xs">
                        #{getPrimaryOrderNumber(ord)}
                      </span>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-red-600 text-white">
                        {ord.urgentRequest?.status === 'cancel_requested'
                          ? '⚠️ ВІДМІНА'
                          : '⚡ ЗАПИТ'}
                      </span>
                    </div>
                    <div className="text-xs text-white font-semibold mt-1">
                      👤 {ord.customerName || 'Покупець'}
                    </div>
                    <div className="text-[11px] text-amber-300 mt-0.5">
                      Менеджер: <b>{ord.urgentRequest?.requestedBy || 'Офіс'}</b>
                      {ord.urgentRequest?.reason && (
                        <span> — «{ord.urgentRequest.reason}»</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1.5 border-t border-slate-800">
                    {ord.urgentRequest?.status === 'cancel_requested' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => onQuickConfirmCancelUrgency(ord.id)}
                          className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg cursor-pointer"
                        >
                          ✅ Зняти терміновість
                        </button>
                        <button
                          type="button"
                          onClick={() => onQuickRejectCancelUrgency(ord.id)}
                          className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-lg cursor-pointer"
                        >
                          ✕ Залишити ⚡
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => onQuickApproveUrgency(ord.id)}
                          className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg cursor-pointer"
                        >
                          ✅ Погодити ⚡
                        </button>
                        <button
                          type="button"
                          onClick={() => onQuickRejectUrgency(ord.id)}
                          className="px-3 py-1.5 bg-rose-900 hover:bg-rose-800 text-rose-200 text-xs font-bold rounded-lg cursor-pointer"
                        >
                          ✕ Відхилити
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {currentTab.id === 'manager_decisions' && (
            <div className="dunes-dynamic-cards-grid">
              {managerDecisionOrders.map((ord) => {
                const req = ord.materialChangeRequest!;
                const cutPieces = getOrderCutPiecesCount(ord);
                const totalPieces = (ord.products || []).reduce(
                  (sum, p) => sum + (p.quantity || 1),
                  0
                );
                const isFabric = isFabricMaterialChange(ord, req);

                return (
                  <div
                    key={ord.id}
                    className="bg-slate-950 border border-amber-400/80 p-3 rounded-xl flex flex-col justify-between gap-2.5 shadow-xl"
                  >
                    <div>
                      <div className="flex justify-between items-center">
                        <span className="font-mono font-black text-amber-400 text-xs">
                          #{getPrimaryOrderNumber(ord)} ({ord.customerName})
                        </span>
                        <span className="text-[10px] font-mono bg-amber-950 border border-amber-600 text-amber-300 px-2 py-0.5 rounded">
                          {req.manager || 'Менеджер'}
                        </span>
                      </div>

                      <div className="mt-1.5 p-2 bg-slate-900 rounded-lg border border-slate-800 text-xs font-mono space-y-0.5">
                        {!isFabric ? (
                          <div className="text-sky-300">
                            🔧 Комплектуюча: <b>{req.oldMaterial}</b> ➔{' '}
                            <b className="text-emerald-400">{req.newMaterial}</b>
                          </div>
                        ) : req.mode === 'split_approved' ? (
                          <div className="text-emerald-400 font-bold">
                            ✂️ СЦЕНАРІЙ 3: Доріз залишку на іншому рулоні ({req.oldMaterial})
                          </div>
                        ) : req.mode === 'recut_full' ? (
                          <div className="text-amber-300 font-bold">
                            ♻️ СЦЕНАРІЙ 2: Повний перекрій з нового рулону ({req.oldMaterial})
                          </div>
                        ) : (
                          <div className="text-emerald-400 font-bold">
                            🔄 СЦЕНАРІЙ 1 (Заміна тканини): {req.oldMaterial} ➔{' '}
                            {req.newMaterial}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-400">
                          Порізано на столі: <b className="text-white">{cutPieces}/{totalPieces} шт</b>
                        </div>
                      </div>
                      {req.reason && (
                        <div className="text-[11px] text-amber-200 mt-1">
                          Коментар: <i>«{req.reason}»</i>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col gap-1.5 pt-1.5 border-t border-slate-800">
                      {!isFabric ? (
                        <button
                          type="button"
                          onClick={() => onApproveMaterialChange(ord, 'keep')}
                          className="w-full py-1.5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-black rounded-lg cursor-pointer"
                        >
                          🔧 Погодити заміну комплектуючої
                        </button>
                      ) : req.mode === 'split_approved' ? (
                        <button
                          type="button"
                          onClick={() => onApproveMaterialChange(ord, 'keep')}
                          className="w-full py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black rounded-lg cursor-pointer"
                        >
                          ✂️ Виконати Сценарій 3 (Доріз)
                        </button>
                      ) : req.mode === 'recut_full' ? (
                        <button
                          type="button"
                          onClick={() => onApproveMaterialChange(ord, 'rack')}
                          className="w-full py-1.5 bg-amber-600 hover:bg-amber-500 text-slate-950 text-xs font-black rounded-lg cursor-pointer"
                        >
                          ♻️ Виконати Сценарій 2 (Перекрій)
                        </button>
                      ) : (
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => onApproveMaterialChange(ord, 'rack')}
                            className="flex-1 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-bold rounded-lg cursor-pointer"
                          >
                            🔄 Замінити (порізане на стелаж)
                          </button>
                          {cutPieces > 0 && (
                            <button
                              type="button"
                              onClick={() => onApproveMaterialChange(ord, 'keep')}
                              className="flex-1 py-1.5 bg-sky-700 hover:bg-sky-600 text-white text-[11px] font-bold rounded-lg cursor-pointer"
                            >
                              ✂️ Тільки залишок
                            </button>
                          )}
                        </div>
                      )}

                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onCancelOrRejectMaterialChange(ord, 'cancelled')
                          }
                          className="flex-1 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-bold rounded-lg cursor-pointer"
                        >
                          ↩️ Скасувати
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onCancelOrRejectMaterialChange(ord, 'rejected')
                          }
                          className="px-2.5 py-1 bg-rose-950/80 hover:bg-rose-900 text-rose-300 text-[10px] font-bold rounded-lg cursor-pointer"
                        >
                          ✕ Відхилити
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {currentTab.id === 'plan_requests' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {cutterPlanRequests.map((req, idx) => {
                const hasOverflow =
                  Array.isArray(req.overflowOrders) && req.overflowOrders.length > 0;
                const hasSplitOrderConflict =
                  hasOverflow &&
                  req.overflowOrders.some(
                    (ov: any) => ov.fittingPiecesCount > 0 && ov.overflowPiecesCount > 0
                  );

                return (
                  <div
                    key={idx}
                    className="bg-slate-950 border border-amber-500/80 p-3.5 rounded-xl flex flex-col justify-between gap-2.5 shadow-xl"
                  >
                    <div className="space-y-2">
                      <div className="flex justify-between items-center text-xs font-mono">
                        <span className="font-black text-amber-400">
                          {req.fabricName}{' '}
                          {req.currentRollId ? `(Рулон #${req.currentRollId})` : ''}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-sky-300 text-[10px]">
                          {req.tableName}
                        </span>
                      </div>

                      <div className="p-2 bg-slate-900 rounded-lg border border-slate-800 text-xs font-mono">
                        План: <b>{req.currentBaseline} м</b> ➔ Розкладка:{' '}
                        <b className="text-amber-300">{req.requestedMeters} м</b>
                        {req.overrunMeters > 0 && (
                          <span className="text-rose-400 font-bold ml-1">
                            (+{req.overrunMeters} м)
                          </span>
                        )}
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {req.reason} {req.comment ? `(${req.comment})` : ''}
                        </div>
                      </div>

                      {hasOverflow &&
                        req.overflowOrders.map((ov: any) => (
                          <div
                            key={ov.orderId}
                            className="p-2 bg-rose-950/40 rounded-lg border border-rose-500/70 text-xs space-y-1.5"
                          >
                            <div className="flex justify-between font-mono">
                              <span className="font-black text-sky-300">
                                ЗК #{ov.orderNumber} ({ov.customerName})
                              </span>
                              <span className="text-rose-300 font-bold">
                                Не влазить: {ov.overflowPiecesCount}/{ov.totalPiecesCount} шт (~
                                {ov.missingMeters} м)
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                onEscalateToManager({
                                  orderId: ov.orderId,
                                  orderNumber: ov.orderNumber,
                                  customerName: ov.customerName,
                                  fabricName: req.fabricName,
                                  cutPiecesCount: ov.fittingPiecesCount,
                                  totalPiecesCount: ov.totalPiecesCount,
                                  missingMeters: ov.missingMeters,
                                  currentRollId: req.currentRollId || '1',
                                  nextRollId: req.nextRollId,
                                  rollStorageKey: req.rollStorageKey,
                                  fittingMeters: req.fittingMeters,
                                  overflowTaskIds: ov.overflowTaskIds,
                                  requestedAt: req.requestedAt,
                                  tableId: req.tableId,
                                })
                              }
                              className="w-full py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-black rounded-lg cursor-pointer"
                            >
                              📞 Передати менеджеру в 1С на узгодження з клієнтом
                            </button>
                          </div>
                        ))}
                    </div>

                    <div className="flex items-center gap-2 pt-2 border-t border-slate-800">
                      {!hasSplitOrderConflict && hasOverflow && req.nextRollId ? (
                        <button
                          type="button"
                          onClick={() => onApprovePlanIncrease(req, true)}
                          className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black rounded-lg cursor-pointer"
                        >
                          ✅ Погодити ({req.fittingMeters} м) + Перенести на #{req.nextRollId}
                        </button>
                      ) : !hasOverflow ? (
                        <button
                          type="button"
                          onClick={() => onApprovePlanIncrease(req, false)}
                          className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black rounded-lg cursor-pointer"
                        >
                          {req.requestedMeters > 0
                            ? `✅ Погодити план (${req.fittingMeters || req.requestedMeters} м)`
                            : '✅ Дозволити коригування'}
                        </button>
                      ) : null}

                      <button
                        type="button"
                        onClick={() => onRejectPlanIncrease(req)}
                        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-rose-300 text-xs font-bold rounded-lg cursor-pointer"
                      >
                        ✕ Відхилити
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {currentTab.id === 'split_requests' && (
            <div className="dunes-dynamic-cards-grid">
              {uniqueSplitRequests.map((req, idx) => (
                <div
                  key={idx}
                  className="bg-slate-950 border border-red-500/80 p-3 rounded-xl flex flex-col justify-between gap-2.5"
                >
                  <div className="text-xs space-y-1">
                    <div className="flex justify-between font-mono">
                      <span className="font-black text-amber-400">#{req.orderNumber}</span>
                      <span className="text-sky-300">{req.tableName}</span>
                    </div>
                    <div className="font-bold text-white">
                      {req.customerName} • {req.fabricName}
                    </div>
                    <div className="font-mono text-[11px] text-rose-300">
                      Відрізано: {req.cutPiecesCount}/{req.totalPiecesCount} шт | Бракує: ~
                      {req.missingMeters} м
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEscalateToManager(req)}
                    className="w-full py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-black rounded-lg cursor-pointer"
                  >
                    📞 Передати менеджеру на погодження з клієнтом
                  </button>
                </div>
              ))}
            </div>
          )}

          {currentTab.id === 'remnant_audits' && (
            <div className="dunes-dynamic-cards-grid">
              {cutterRemnantAudits.map((audit) => (
                <div
                  key={audit.id}
                  className="bg-slate-950 border border-amber-500/80 p-3 rounded-xl flex flex-col justify-between gap-2"
                >
                  <div className="text-xs">
                    <div className="flex justify-between font-mono text-[11px] text-sky-400">
                      <span>
                        {audit.tableName} (Смуга #{audit.stripIndex})
                      </span>
                      <span>{audit.operatorName}</span>
                    </div>
                    <div className="font-bold text-white mt-0.5">{audit.fabricName}</div>
                    <div className="font-mono font-black text-amber-300 text-sm">
                      {audit.widthMm} × {audit.heightMm} мм ({audit.areaM2} м²)
                    </div>
                    <div className="text-[11px] text-rose-200 mt-1">
                      Причина: «{audit.masterReason}»
                    </div>
                  </div>
                  <div className="flex gap-1.5 pt-1.5 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => onRejectScrapAndSendToRack(audit)}
                      className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black rounded-lg cursor-pointer"
                    >
                      ♻️ На стелаж (BAF)
                    </button>
                    <button
                      type="button"
                      onClick={() => onApproveRemnantScrap(audit)}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-rose-900 text-rose-300 text-xs font-bold rounded-lg cursor-pointer"
                    >
                      🗑️ У брухт
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {currentTab.id === 'waiting_manager' && (
            <div className="dunes-dynamic-cards-grid">
              {waitingManagerOrders.map((ord) => {
                const cutPieces = getOrderCutPiecesCount(ord);
                const totalPieces = (ord.products || []).reduce(
                  (sum, p) => sum + (p.quantity || 1),
                  0
                );
                return (
                  <div
                    key={ord.id}
                    className="p-2.5 bg-slate-950 rounded-xl border border-amber-700/60 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-black text-amber-400">
                        #{getPrimaryOrderNumber(ord)}
                      </span>{' '}
                      <span className="text-slate-300 font-bold">
                        ({ord.customerName})
                      </span>
                      <div className="text-[10px] text-slate-400 font-mono">
                        Порізано: {cutPieces}/{totalPieces} шт | ⏳ Очікує відповіді з 1С
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onStatusChange(ord.id, 'В розкрої')}
                      className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[10px] font-bold cursor-pointer"
                    >
                      ↩️ Повернути
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};