import React, { useState, useEffect } from 'react';
import type { GroupedMaterialStock, WarehouseDocumentsResponse } from '../../types/domain';
import { api } from '../../api/client';
import { StockTable } from './StockTable';
import { WarehouseDocumentsList } from './WarehouseDocumentsList';

interface WarehouseViewProps {
  onBackToQueue: () => void;
}

export const WarehouseView: React.FC<WarehouseViewProps> = ({ onBackToQueue }) => {
  const [activeTab, setActiveTab] = useState<'stock' | 'documents'>('stock');
  const [stock, setStock] = useState<GroupedMaterialStock[]>([]);
  const [documents, setDocuments] = useState<WarehouseDocumentsResponse>({
    receipts: [],
    purchase_orders: [],
  });
  const [isLoading, setIsLoading] = useState(false);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [detailedStock, docs] = await Promise.all([
        api.getDetailedStock(),
        api.getWarehouseDocuments(),
      ]);
      setStock(detailedStock || []);
      setDocuments(docs || { receipts: [], purchase_orders: [] });
    } catch (err: any) {
      console.error('Помилка завантаження складу:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  return (
    <div className="space-y-4">
      {/* Шапка розділу Склад */}
      <div className="bg-slate-900/90 border border-slate-800 p-4 sm:p-5 rounded-3xl shadow-2xl flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackToQueue}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-750 text-slate-300 hover:text-white text-xs font-bold border border-slate-700 transition-all flex items-center gap-1.5"
            >
              <span>←</span>
              <span>До черги замовлень</span>
            </button>
            <h2 className="text-xl font-black text-white flex items-center gap-2">
              <span>📦</span> Складський облік та рулони
            </h2>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Пряма синхронізація із BAF. Порулонний облік тканин, профілі, фурнітура та накладні.
          </p>
        </div>

        {/* Перемикач вкладок Залишки / Документи */}
        <div className="flex items-center gap-2 bg-slate-950 p-1.5 rounded-2xl border border-slate-800">
          <button
            type="button"
            onClick={() => setActiveTab('stock')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === 'stock'
                ? 'bg-amber-600 text-white shadow-lg shadow-amber-600/30'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <span>📊</span>
            <span>Залишки на складах ({stock.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('documents')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 ${
              activeTab === 'documents'
                ? 'bg-sky-600 text-white shadow-lg shadow-sky-600/30'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <span>📄</span>
            <span>Накладні та замовлення</span>
          </button>
        </div>
      </div>

      {/* Відображення вибраного екрана */}
      {activeTab === 'stock' ? (
        <StockTable stock={stock} isLoading={isLoading} onRefresh={loadData} />
      ) : (
        <WarehouseDocumentsList documents={documents} isLoading={isLoading} onRefresh={loadData} />
      )}
    </div>
  );
};