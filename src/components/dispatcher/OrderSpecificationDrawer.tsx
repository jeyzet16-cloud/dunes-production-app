import React, { useState } from 'react';
import type { ProductionOrder, ComponentSpecificationItem } from '../../types/domain';
import { api } from '../../api/client';
import { areAllRouteStepsCompleted } from '../../utils/routeEngine';
import { getPrimaryOrderNumber, getSecondaryBasNumber } from '../../utils/orderNumberHelper';


interface OrderSpecificationDrawerProps {
  order: ProductionOrder | null;
  onClose: () => void;
  onOrderUpdated?: () => void;
}

export const OrderSpecificationDrawer: React.FC<OrderSpecificationDrawerProps> = ({
  order,
  onClose,
  onOrderUpdated,
}) => {
  const [isConducting, setIsConducting] = useState(false);

  if (!order) return null;

  const orderDisplayNumber = getPrimaryOrderNumber(order);
  const secondaryBasNumber = getSecondaryBasNumber(order);
  const isReadyForRelease = areAllRouteStepsCompleted(order);

  // Фінальне проведення випуску замовлення в BAS
  const handleCompleteProduction = async () => {
    if (!window.confirm(`Підтвердити готовність замовлення #${orderDisplayNumber} та провести випуск у BAS?`)) {
      return;
    }

    setIsConducting(true);
    try {
      const res = await api.completeOrderProduction(order.id);
      alert(
        `✅ Замовлення #${orderDisplayNumber} успішно проведено!\n` +
        `Оприбутковано на склад готової продукції.\n` +
        `Проведено документів BAS: ${res.postedDocuments?.join(', ') || '1'}`
      );
      if (onOrderUpdated) onOrderUpdated();
      onClose();
    } catch (err: any) {
      alert(`Помилка проведення в BAS: ${err.message || err}`);
    } finally {
      setIsConducting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm animate-fadeIn select-none">
      <div className="w-full max-w-xl bg-slate-900 border-l border-slate-700 h-full flex flex-col shadow-2xl overflow-hidden">
        {/* Шапка */}
        <div className="p-5 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-sky-950 text-sky-400 border border-sky-800 font-bold">
                #{orderDisplayNumber}
              </span>
              {secondaryBasNumber && (
                <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-700">
                  {secondaryBasNumber}
                </span>
              )}
              <h2 className="text-base font-black text-white">Матеріальний склад чернетки</h2>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Покупець: <b className="text-slate-200">{order.customerName || 'Клієнт'}</b> | Виробів: {order.products.length} шт
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Робоча область перегляду матеріалів */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Стан по етапах */}
          <div className="bg-slate-950 p-3.5 rounded-2xl border border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-400">Технологічна готовність:</span>
            <div className="flex items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded font-mono font-bold ${
                  order.fabricStatus === 'ready'
                    ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                Тканина: {order.fabricStatus === 'ready' ? '✓ Порізано' : 'В процесі'}
              </span>
              <span
                className={`px-2 py-0.5 rounded font-mono font-bold ${
                  order.status === 'Готово'
                    ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                    : 'bg-amber-950 text-amber-300 border border-amber-800'
                }`}
              >
                {order.status}
              </span>
            </div>
          </div>

          {/* Вироби та комплектація (тільки перегляд) */}
          <div className="space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Специфікація списання матеріалів:
            </h3>

            {order.products.map((prod, pIdx) => (
              <div key={prod.id || pIdx} className="bg-slate-950/70 rounded-2xl border border-slate-800 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-white">{prod.name}</h4>
                    <span className="text-xs text-amber-400 font-mono">{prod.variant}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-sky-300 font-mono font-bold text-xs">
                    {prod.quantity} шт
                  </span>
                </div>

                {prod.components && prod.components.length > 0 && (
                  <div className="pt-2 border-t border-slate-900 space-y-2">
                    {prod.components.map((comp: ComponentSpecificationItem, cIdx: number) => {
                      const displayVal = comp.quantity ?? comp.totalQuantity;
                      const isFabric = comp.category === 'fabric';

                      return (
                        <div
                          key={cIdx}
                          className="flex items-center justify-between gap-2 text-xs py-1.5 px-3 rounded-xl bg-slate-900 border border-slate-800"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-bold uppercase ${
                                isFabric
                                  ? 'bg-indigo-950 text-indigo-300 border border-indigo-800'
                                  : comp.category === 'profile'
                                  ? 'bg-cyan-950 text-cyan-300 border border-cyan-800'
                                  : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              {isFabric ? 'Тканина' : comp.category === 'profile' ? 'Профіль' : 'Фурнітура'}
                            </span>
                            <span className="text-slate-200 font-medium">{comp.material}</span>
                          </div>

                          <div className="flex items-center gap-1.5 font-mono">
                            <span className="text-emerald-400 font-bold">{displayVal}</span>
                            <span className="text-slate-500 text-[11px]">{comp.unit}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Нижня панель дій */}
        <div className="p-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold cursor-pointer"
          >
            Закрити
          </button>

          {isReadyForRelease && order.status !== 'Готово' && (
            <button
              type="button"
              disabled={isConducting}
              onClick={handleCompleteProduction}
              className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-black rounded-xl text-xs shadow-lg shadow-emerald-600/30 flex items-center gap-2 cursor-pointer active:scale-95 transition-all"
            >
              <span>{isConducting ? '⏳' : '📦'}</span>
              <span>{isConducting ? 'Проведення в BAS...' : 'Запаковано (Провести випуск у BAS)'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};