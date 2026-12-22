import React, { useState } from 'react';
import type { WarehouseDocumentsResponse } from '../../types/domain';

interface WarehouseDocumentsListProps {
  documents: WarehouseDocumentsResponse;
  isLoading: boolean;
  onRefresh: () => void;
}

export const WarehouseDocumentsList: React.FC<WarehouseDocumentsListProps> = ({
  documents,
  isLoading,
  onRefresh,
}) => {
  const [docTab, setDocTab] = useState<'receipts' | 'purchase_orders'>('receipts');

  return (
    <div className="space-y-4">
      {/* Перемикач журналів */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/90 p-4 rounded-2xl border border-slate-800">
        <div className="flex items-center gap-2 bg-slate-950 p-1.5 rounded-xl border border-slate-800">
          <button
            type="button"
            onClick={() => setDocTab('receipts')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              docTab === 'receipts'
                ? 'bg-emerald-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <span>📥</span>
            <span>Надходження рулонів ({documents.receipts.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setDocTab('purchase_orders')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              docTab === 'purchase_orders'
                ? 'bg-sky-600 text-white shadow-md'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <span>🚚</span>
            <span>Замовлення постачальникам ({documents.purchase_orders.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-sky-400 rounded-xl text-xs font-bold border border-slate-700 transition-all flex items-center gap-1.5"
        >
          <span>{isLoading ? '⏳' : '🔄'}</span>
          <span>Оновити документи</span>
        </button>
      </div>

      {/* Журнал прибуткових накладних */}
      {docTab === 'receipts' && (
        <div className="space-y-3">
          {documents.receipts.length === 0 ? (
            <div className="py-16 text-center text-slate-500 text-xs bg-slate-900/40 rounded-2xl border border-slate-800">
              Прибуткових накладних ще не зареєстровано.
            </div>
          ) : (
            documents.receipts.map((rec) => (
              <div
                key={rec.id}
                className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3 shadow-md"
              >
                <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-800 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-white text-sm">
                      Накладна #{rec.number}
                    </span>
                    <span className="text-xs text-slate-400">
                      від {new Date(rec.date).toLocaleDateString('uk-UA')}
                    </span>
                    <span className="text-xs font-bold text-amber-300">
                      Постачальник: {rec.supplier}
                    </span>
                  </div>
                  <span className="text-xs px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-sky-300 font-mono">
                    Склад: {rec.warehouse}
                  </span>
                </div>

                {/* Таблиця рулонів у накладній */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {rec.items.map((it, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 bg-slate-900 rounded-xl border border-slate-800 text-xs flex justify-between items-center"
                    >
                      <div>
                        <span className="font-bold text-slate-200 block">{it.material}</span>
                        {it.variant && (
                          <span className="text-[11px] text-amber-400 font-mono block">
                            {it.variant}
                          </span>
                        )}
                        {it.series && (
                          <span className="text-[10px] text-sky-300 font-mono block mt-0.5">
                            Партія: #{it.series}
                          </span>
                        )}
                      </div>
                      <div className="text-right font-mono">
                        <span className="text-emerald-400 font-bold block">
                          {it.quantity} {it.unit}
                        </span>
                        {it.width_mm ? (
                          <span className="text-[10px] text-slate-400 font-bold block">
                            {it.width_mm} мм
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Журнал замовлень постачальникам */}
      {docTab === 'purchase_orders' && (
        <div className="space-y-3">
          {documents.purchase_orders.length === 0 ? (
            <div className="py-16 text-center text-slate-500 text-xs bg-slate-900/40 rounded-2xl border border-slate-800">
              Замовлень постачальникам немає.
            </div>
          ) : (
            documents.purchase_orders.map((po) => (
              <div
                key={po.id}
                className="bg-slate-950 p-4 rounded-2xl border border-slate-800 space-y-3 shadow-md"
              >
                <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-800 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-sky-400 text-sm">
                      Замовлення #{po.number}
                    </span>
                    <span className="text-xs text-slate-400">
                      від {new Date(po.date).toLocaleDateString('uk-UA')}
                    </span>
                    <span className="text-xs font-bold text-white">
                      Постачальник: {po.supplier}
                    </span>
                  </div>
                  <span className="text-xs px-2.5 py-0.5 rounded-full bg-amber-950 border border-amber-700 text-amber-300 font-bold">
                    {po.status || 'В обробці'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {po.items.map((it, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 bg-slate-900 rounded-xl border border-slate-800 text-xs flex justify-between items-center"
                    >
                      <span className="font-bold text-slate-300">{it.material}</span>
                      <span className="font-mono font-bold text-amber-300">
                        {it.quantity} {it.unit}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};