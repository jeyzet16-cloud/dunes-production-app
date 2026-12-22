import React from 'react';
import type { ProductionOrder, UserRole } from '../types/domain';
import { parseFabricFromVariant } from '../utils/fabricParser';
import { parseSpecificationComponents } from '../utils/specificationParser';

interface OrderCardProps {
  order: ProductionOrder;
  role?: UserRole;
  onCancelDuplicateInBas?: (orderId: string, orderNumber: string) => void;
}

export const OrderCard: React.FC<OrderCardProps> = ({
  order,
  role = 'dispatcher',
  onCancelDuplicateInBas,
}) => {
  const products = order?.products || [];
  const isDuplicate = order.isDuplicate;
  const isUrgent = order.sortIndex === -1 || order.isUrgent;

  const getStageBadgeClass = (status: string | undefined) => {
    if (status === 'ready' || status === 'assembled') {
      return 'bg-emerald-950/80 border-emerald-600 text-emerald-300';
    }
    if (status === 'in_progress' || status === 'in_assembly') {
      return 'bg-sky-950/80 border-sky-500 text-sky-300 animate-pulse';
    }
    if (status === 'waiting_stock') {
      return 'bg-amber-950/80 border-amber-600 text-amber-300';
    }
    return 'bg-slate-900 border-slate-700 text-slate-500';
  };

  return (
    <div
      className={`bg-slate-800/90 rounded-xl border p-5 shadow-lg space-y-4 transition-all ${
        isUrgent
          ? 'border-amber-500 bg-amber-950/10 shadow-amber-900/20'
          : isDuplicate
          ? 'border-red-500/80 bg-red-950/20'
          : 'border-slate-700/80'
      }`}
    >
      <div className="flex justify-between items-start border-b border-slate-700/60 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-lg font-bold text-sky-400 font-mono">{order?.number}</h3>
            {isUrgent && (
              <span className="px-2 py-0.5 text-[10px] bg-amber-500 text-slate-950 font-black rounded animate-pulse">
                ⚡ ТЕРМІНОВО
              </span>
            )}
            {isDuplicate && (
              <span className="px-2 py-0.5 text-[10px] bg-red-900 text-red-200 rounded font-bold border border-red-700 animate-pulse">
                ⚠️ ДУБЛЬ ({order.duplicateOfNumber})
              </span>
            )}
          </div>
          <span className="text-xs text-slate-400 font-mono">{order?.date}</span>
        </div>

        <div className="flex flex-col items-end gap-2">
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-900 text-slate-200 border border-slate-700">
            {order?.status}
          </span>
          {isDuplicate && role === 'dispatcher' && onCancelDuplicateInBas && (
            <button
              onClick={() => onCancelDuplicateInBas(order.id, order.number)}
              className="text-[10px] bg-red-600 hover:bg-red-500 text-white font-bold px-2 py-1 rounded transition-colors"
            >
              🚫 Скасувати в BAS
            </button>
          )}
        </div>
      </div>

      {/* Трекер проходження дільниць */}
      <div className="grid grid-cols-3 gap-1.5 p-2 bg-slate-900/70 rounded-lg border border-slate-700/50 text-[10px] font-semibold text-center">
        <div className={`p-1 rounded border ${getStageBadgeClass(order.fabricStatus)}`}>
          🧵 Тканина: {order.fabricStatus === 'ready' ? 'Готово' : order.fabricStatus === 'in_progress' ? 'Ріжеться' : order.fabricStatus === 'waiting_stock' ? 'Дефіцит' : 'Очікує'}
        </div>
        <div className={`p-1 rounded border ${getStageBadgeClass(order.profileStatus)}`}>
          📐 Профіль: {order.profileStatus === 'ready' ? 'Готово' : order.profileStatus === 'in_progress' ? 'Ріжеться' : order.profileStatus === 'waiting_stock' ? 'Дефіцит' : 'Очікує'}
        </div>
        <div className={`p-1 rounded border ${getStageBadgeClass(order.assemblyStatus)}`}>
          🛠️ Збірка: {order.assemblyStatus === 'assembled' ? 'Готово' : order.assemblyStatus === 'in_assembly' ? 'Збирається' : 'Очікує'}
        </div>
      </div>

      <div className="space-y-4">
        {products.map((product, pIdx) => {
          const variantText = product?.variant || '';
          const productName = product?.name || '';
          const productQty = product?.quantity || 1;
          const parsedFabric = parseFabricFromVariant(variantText, productName);

          const rawComponents = product?.components || (product as any)?.items || [];
          const specComponents = parseSpecificationComponents(rawComponents, productQty);

          return (
            <div key={pIdx} className="bg-slate-900/60 p-3.5 rounded-lg border border-slate-700/50 space-y-2.5">
              <div className="flex justify-between items-start">
                <div>
                  <h4 className="font-semibold text-white text-sm">{productName}</h4>
                  <p className="text-amber-400 text-xs font-mono">{variantText}</p>
                </div>
                <span className="bg-slate-800 px-2 py-1 rounded text-xs font-bold text-sky-300 border border-slate-700">
                  {productQty} шт
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5 pt-1">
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
                      className="px-2 py-1 rounded text-xs bg-slate-800 border border-slate-700 text-slate-300"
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
            </div>
          );
        })}
      </div>
    </div>
  );
};