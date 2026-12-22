import React from 'react';
import { getPrimaryOrderNumber } from '../../utils/orderNumberHelper';

export interface BatchItemDetail {
  taskId: string;
  orderId: string;
  orderNumber: string;
  customerOrderNumber?: string;
  customerRefNumber?: string;
  customerName?: string;
  productName: string;
  qty: number;
  queueRank: number;
  prevOrderNumber?: string;
  cutWidthMm?: number;
  cutHeightMm?: number;
}

interface BatchStackModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: BatchItemDetail[];
  onTransfer: () => void;
  isSubmitting: boolean;
}

export const BatchStackModal: React.FC<BatchStackModalProps> = ({
  isOpen,
  onClose,
  items,
  onTransfer,
  isSubmitting,
}) => {
  if (!isOpen) return null;

  // Сортуємо пачку за чергою збірки: #1 знизу або зверху стопки
  const sortedStack = [...items].sort((a, b) => a.queueRank - b.queueRank);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4 select-none animate-fadeIn">
      <div className="bg-slate-900 border-2 border-sky-500/80 rounded-3xl max-w-2xl w-full p-6 shadow-2xl space-y-5 flex flex-col max-h-[90vh]">
        <div className="flex justify-between items-center border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-lg font-black text-white flex items-center gap-2">
              <span>📚</span> Схема укладання пачки для Збірки
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Складайте деталі у стопку так, щоб перше замовлення лежало на початку/зверху.
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center text-sm"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
          {sortedStack.length === 0 ? (
            <div className="text-center py-12 text-slate-500 text-xs">
              Пачка під столом порожня. Відріжте деталі зі смуги, щоб вони з&apos;явилися тут.
            </div>
          ) : (
            sortedStack.map((item, idx) => {
              const isFirst = idx === 0;

              return (
                <div
                  key={item.taskId}
                  className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 transition-all ${
                    isFirst
                      ? 'bg-emerald-950/40 border-emerald-500/80 shadow-md shadow-emerald-950/30'
                      : 'bg-slate-950 border-slate-800'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="flex flex-col items-center justify-center w-10 h-10 rounded-xl bg-slate-900 border border-slate-800">
                      <span className="text-[10px] text-slate-500 font-bold uppercase">Черга</span>
                      <span className="text-sm font-black text-sky-400 font-mono">#{item.queueRank}</span>
                    </div>

                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-white text-xs">
                          ЗК: #{getPrimaryOrderNumber(item)}
                        </span>
                        <span className="text-xs text-slate-400 font-medium">({item.customerName || 'Клієнт'})</span>
                        {isFirst ? (
                          <span className="px-2 py-0.5 rounded bg-emerald-500 text-[10px] font-black text-slate-950 uppercase">
                            🔝 Початок стопки
                          </span>
                        ) : item.prevOrderNumber ? (
                          <span className="text-[10px] text-slate-400 font-mono">
                            ⬇ Класти ПІСЛЯ: <b className="text-amber-300">#{item.prevOrderNumber}</b>
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-slate-300 mt-0.5">
                        {item.productName}{' '}
                        {item.cutWidthMm && item.cutHeightMm && (
                          <span className="font-mono text-amber-300">
                            ({item.cutWidthMm}×{item.cutHeightMm} мм)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <span className="px-2.5 py-1 bg-slate-900 text-slate-300 rounded-lg text-xs font-mono font-bold border border-slate-800">
                    {item.qty} шт
                  </span>
                </div>
              );
            })
          )}
        </div>

        <div className="flex justify-between items-center pt-3 border-t border-slate-800">
          <div className="text-xs text-slate-400 font-mono">
            Всього полотен під столом: <b className="text-white">{sortedStack.length}</b> шт
          </div>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 text-slate-300 hover:bg-slate-700 rounded-xl text-xs font-bold"
            >
              Закрити
            </button>
            <button
              onClick={onTransfer}
              disabled={sortedStack.length === 0 || isSubmitting}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white rounded-xl text-xs font-bold shadow-lg shadow-emerald-600/30 flex items-center gap-1.5"
            >
              <span>📦</span>
              <span>{isSubmitting ? 'Передача...' : 'Здати цю пачку на збірку'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};