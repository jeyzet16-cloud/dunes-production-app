import React from 'react';
import type { ProductionOrder, UserRole } from '../types/domain';
import { parseFabricFromVariant } from '../utils/fabricParser';
import { parseSpecificationComponents } from '../utils/specificationParser';

interface OrderTableProps {
  orders: ProductionOrder[];
  role: UserRole;
  onCancelDuplicateInBas?: (orderId: string, orderNumber: string) => void;
}

export const OrderTable: React.FC<OrderTableProps> = ({
  orders = [],
  role,
  onCancelDuplicateInBas,
}) => {
  return (
    <div className="overflow-x-auto bg-slate-800/80 rounded-xl border border-slate-700/80 shadow-lg">
      <table className="w-full text-left border-collapse text-xs sm:text-sm">
        <thead>
          <tr className="border-b border-slate-700 bg-slate-900/60 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
            <th className="p-3">№ / Дата</th>
            <th className="p-3">Статус та Дільниці</th>
            <th className="p-3">Виріб та Розміри / Варіант</th>
            <th className="p-3 text-center">К-сть</th>
            <th className="p-3">Комплектуючі зі Специфікації (Норма на 1 шт)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-700/60 text-slate-200">
          {orders.map((order) => {
            const products = order?.products || [];
            const isDuplicate = order.isDuplicate;
            const isUrgent = order.sortIndex === -1 || order.isUrgent;

            return products.map((product, pIdx) => {
              const variantText = product?.variant || '';
              const productName = product?.name || '';
              const productQty = product?.quantity || 1;
              const parsedFabric = parseFabricFromVariant(variantText, productName);

              const rawComponents = product?.components || (product as any)?.items || [];
              const specComponents = parseSpecificationComponents(rawComponents, productQty);

              return (
                <tr
                  key={`${order.id}-${pIdx}`}
                  className={`hover:bg-slate-800/50 transition-colors ${
                    isUrgent
                      ? 'bg-amber-950/10 border-l-4 border-l-amber-500'
                      : isDuplicate
                      ? 'bg-red-950/20 border-l-4 border-l-red-500'
                      : ''
                  }`}
                >
                  {pIdx === 0 && (
                    <>
                      <td
                        rowSpan={products.length}
                        className="p-3 align-top font-mono font-medium text-sky-400 whitespace-nowrap"
                      >
                        <div className="flex items-center gap-1.5">
                          <span>{order.number}</span>
                          {isUrgent && (
                            <span className="px-1.5 py-0.5 text-[10px] bg-amber-500 text-slate-950 rounded font-black">
                              ⚡
                            </span>
                          )}
                          {isDuplicate && (
                            <span
                              title={`Дублікат замовлення ${order.duplicateOfNumber}`}
                              className="px-1.5 py-0.5 text-[10px] bg-red-900/80 text-red-200 rounded font-bold border border-red-700 animate-pulse"
                            >
                              ⚠️ ДУБЛЬ
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 font-normal mt-0.5">{order.date}</div>

                        {isDuplicate && role === 'dispatcher' && onCancelDuplicateInBas && (
                          <button
                            onClick={() => onCancelDuplicateInBas(order.id, order.number)}
                            className="mt-2 text-[10px] bg-red-600 hover:bg-red-500 text-white font-bold px-2 py-1 rounded transition-colors block"
                          >
                            🚫 Скасувати в BAS
                          </button>
                        )}
                      </td>

                      <td rowSpan={products.length} className="p-3 align-top whitespace-nowrap space-y-1.5">
                        <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-900 text-slate-200 border border-slate-700 inline-block">
                          {order.status}
                        </span>

                        <div className="text-[10px] space-y-0.5 text-slate-400 font-mono">
                          <div>🧵 Тканина: <b className="text-slate-200">{order.fabricStatus || 'pending'}</b></div>
                          <div>📐 Профіль: <b className="text-slate-200">{order.profileStatus || 'pending'}</b></div>
                          <div>🛠️ Збірка: <b className="text-slate-200">{order.assemblyStatus || 'blocked'}</b></div>
                        </div>
                      </td>
                    </>
                  )}

                  <td className="p-3 font-medium">
                    <div className="text-white font-semibold">{productName}</div>
                    <div className="text-amber-400 text-xs mt-0.5 font-mono">{variantText}</div>
                  </td>

                  <td className="p-3 text-center font-bold text-white whitespace-nowrap">
                    <span className="px-2 py-1 bg-slate-900 border border-slate-700 rounded-lg text-sky-300">
                      {productQty} шт
                    </span>
                  </td>

                  <td className="p-3">
                    <div className="flex flex-wrap gap-1.5">
                      {specComponents.map((item, iIdx) => {
                        const rawMaterial = item.material;
                        const isFabric =
                          rawMaterial.toLowerCase().includes('тканина') ||
                          rawMaterial.toLowerCase().includes('ткань');

                        if (isFabric && parsedFabric) {
                          return (
                            <span
                              key={iIdx}
                              className="px-2 py-1 rounded text-xs bg-emerald-950/80 border border-emerald-500/60 text-emerald-300 font-semibold shadow-sm"
                            >
                              🧵 {parsedFabric.displayText}
                            </span>
                          );
                        }

                        const colorTitle = item.variant ? ` (${item.variant})` : '';

                        return (
                          <span
                            key={iIdx}
                            className="px-2 py-1 rounded text-xs bg-slate-900 border border-slate-700 text-slate-300"
                          >
                            {item.material}
                            {colorTitle}{' '}
                            <b className="text-sky-400">
                              {item.unitQuantity} {item.unit}
                            </b>
                          </span>
                        );
                      })}
                    </div>
                  </td>
                </tr>
              );
            });
          })}
        </tbody>
      </table>
    </div>
  );
};