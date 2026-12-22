import React, { useState, useEffect } from 'react';
import type { ProductionOrder, OrderStageHistoryEvent } from '../../types/domain';
import { api } from '../../api/client';
import { getTechnologySettings } from '../../utils/fabricParser';
import { getPrimaryOrderNumber } from '../../utils/orderNumberHelper';

interface OrderHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  order: ProductionOrder | null;
}

const STAGE_LABELS: Record<string, string> = {
  cutting_fabric: 'Розкрій тканини',
  cutting_profile: 'Порізка труби / профілю',
  alignment: 'Вирівнювання полотна',
  assembly: 'Складання ролети',
  qa: 'Контроль якості (ВТК)',
  packing: 'Пакування',
  general: 'Виробнича лінія',
};

const STATUS_ICONS: Record<string, { label: string; icon: string; color: string }> = {
  accepted: { label: 'Прийнято в роботу', icon: '🟢', color: 'text-emerald-400 bg-emerald-950/40 border-emerald-800' },
  transferred: { label: 'Здано в пачці / буфер', icon: '📦', color: 'text-sky-400 bg-sky-950/40 border-sky-800' },
  completed: { label: 'Виконано повністю', icon: '✅', color: 'text-emerald-300 bg-emerald-950 border-emerald-600' },
  defect: { label: 'Зафіксовано брак', icon: '⚠️', color: 'text-rose-400 bg-rose-950/50 border-rose-800' },
  paused: { label: 'Призупинено', icon: '⏸', color: 'text-amber-400 bg-amber-950/40 border-amber-800' },
};

export const OrderHistoryModal: React.FC<OrderHistoryModalProps> = ({
  isOpen,
  onClose,
  order,
}) => {
  const [events, setEvents] = useState<OrderStageHistoryEvent[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && order) {
      setIsLoading(true);
      setError(null);
      api
        .getOrderHistory(order.id || order.number)
        .then((res) => {
          setEvents(res.events || []);
        })
        .catch((err) => {
          setError(err.message || 'Не вдалося завантажити історію з BAS');
        })
        .finally(() => {
          setIsLoading(false);
        });
    }
  }, [isOpen, order]);

  if (!isOpen || !order) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4 select-none animate-fadeIn">
      <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-2xl w-full p-6 shadow-2xl space-y-5 flex flex-col max-h-[88vh]">
        <div className="flex justify-between items-center border-b border-slate-800 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xl">📜</span>
              <h3 className="text-lg font-black text-white">
                Паспорт та історія подій: #{getPrimaryOrderNumber(order)}
              </h3>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Клієнт: <b className="text-white">{order.customerName || 'Покупець'}</b> | Вхідний BAS:{' '}
              <span className="font-mono text-sky-400">{order.number}</span>
              {order.customerRefNumber && (
                <>
                  {' '}
                  | За даними клієнта:{' '}
                  <span className="font-mono font-bold text-amber-300">#{order.customerRefNumber}</span>
                </>
              )}
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center text-sm"
          >
            ✕
          </button>
        </div>

        {/* Стрічка подій */}
        <div className="flex-1 overflow-y-auto space-y-3 pr-1">
          {isLoading ? (
            <div className="text-center py-12 text-slate-400 text-xs flex justify-center items-center gap-2">
              <span className="animate-spin text-base">⏳</span> Запит історії з регістра BAS...
            </div>
          ) : error ? (
            <div className="p-4 bg-rose-950/60 border border-rose-800 rounded-2xl text-xs text-rose-200">
              ⚠️ {error}
            </div>
          ) : events.length === 0 ? (
            <div className="text-center py-12 text-slate-500 text-xs">
              Записів у регістрі статусів BAS за цим замовленням ще немає. Майстри ще не фіксували операцій.
            </div>
          ) : (
            <div className="relative border-l-2 border-slate-800 ml-4 pl-4 space-y-4 my-2">
              {events.map((ev, idx) => {
                const statusMeta = STATUS_ICONS[ev.status] || {
                  label: ev.status,
                  icon: '•',
                  color: 'text-slate-300 bg-slate-800 border-slate-700',
                };
                const settings = getTechnologySettings();
                const matchedStep = ev.stepId
                  ? (settings.routes || [])
                      .flatMap((r) => r.steps || [])
                      .find((s) => s.id === ev.stepId)
                  : undefined;
                const stageName =
                  matchedStep?.name ||
                  matchedStep?.statusName ||
                  ev.workplace ||
                  STAGE_LABELS[ev.stage] ||
                  ev.stage;
                const dateFormatted = new Date(ev.timestamp).toLocaleString('uk-UA', {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                });

                return (
                  <div key={ev.eventId || idx} className="relative">
                    {/* Точка на шкалі */}
                    <div className="absolute -left-[25px] top-1.5 w-4 h-4 rounded-full bg-slate-900 border-2 border-sky-500" />

                    <div className="bg-slate-950 border border-slate-800 p-3.5 rounded-2xl space-y-1.5">
                      <div className="flex flex-wrap justify-between items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border flex items-center gap-1 ${statusMeta.color}`}>
                          <span>{statusMeta.icon}</span>
                          <span>{statusMeta.label}</span>
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">{dateFormatted}</span>
                      </div>

                      <div className="text-xs text-slate-200 font-bold">
                        Етап: <span className="text-sky-300">{stageName}</span>
                      </div>

                      <div className="text-[11px] text-slate-400 flex flex-wrap gap-x-4 gap-y-1">
                        <span>
                          Майстер: <b className="text-slate-300">{ev.operator}</b>
                        </span>
                        <span>
                          Стіл / Зона: <b className="text-slate-300">{ev.workplace}</b>
                        </span>
                        {ev.quantity > 0 && (
                          <span>
                            Кількість: <b className="text-amber-300 font-mono">{ev.quantity} шт</b>
                          </span>
                        )}
                      </div>

                      {ev.reason && (
                        <div className="mt-2 p-2 bg-slate-900 rounded-xl border border-slate-800 text-[11px] text-amber-200">
                          Примітка: {ev.reason}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex justify-between items-center pt-2 border-t border-slate-800">
          <span className="text-xs text-slate-500 font-mono">
            Всього подій: <b className="text-slate-300">{events.length}</b>
          </span>
          <button
            onClick={onClose}
            className="px-5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold transition-colors"
          >
            Закрити
          </button>
        </div>
      </div>
    </div>
  );
};