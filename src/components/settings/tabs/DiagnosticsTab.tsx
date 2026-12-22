import React, { useState } from 'react';
import { api } from '../../../api/client';

interface EndpointStatus {
  name: string;
  url: string;
  status: 'idle' | 'loading' | 'success' | 'error';
  pingMs: number;
  details: string;
  error?: string;
  rawData?: any;
}

export const DiagnosticsTab: React.FC = () => {
  const [endpoints, setEndpoints] = useState<EndpointStatus[]>([
    { name: 'Замовлення на виробництво', url: '/orders', status: 'idle', pingMs: 0, details: 'Не перевірялось' },
    { name: 'Каталог і характеристики', url: '/catalog', status: 'idle', pingMs: 0, details: 'Не перевірялось' },
    { name: 'Залишки на складах', url: '/stock', status: 'idle', pingMs: 0, details: 'Не перевірялось' },
    { name: 'Довідник складів цеху', url: '/warehouses', status: 'idle', pingMs: 0, details: 'Не перевірялось' },
    { name: 'Акти розкрою (списання)', url: '/production-acts', status: 'idle', pingMs: 0, details: 'Не перевірялось' },
  ]);

  const [activeLog, setActiveLog] = useState<{ title: string; data: any } | null>(null);
  const [isRunningAll, setIsRunningAll] = useState(false);

  const runTest = async (index: number) => {
    const target = endpoints[index];
    setEndpoints((prev) =>
      prev.map((e, i) => (i === index ? { ...e, status: 'loading', error: undefined } : e))
    );

    const startTime = performance.now();
    try {
      let result: any = null;
      let summary = '';

      if (target.url === '/orders') {
        result = await api.getOrders();
        summary = `Отримано ${result.length} замовлень`;
      } else if (target.url === '/catalog') {
        result = await (api.getCatalog ? api.getCatalog() : Promise.resolve({ groups: [], items: [] }));
        summary = `Папок: ${result.groups?.length || 0}, Товарів: ${result.items?.length || 0}`;
      } else if (target.url === '/stock') {
        result = await api.getStock();
        summary = `Рядків залишку: ${Array.isArray(result) ? result.length : 0}`;
      } else if (target.url === '/warehouses') {
        result = await api.getWarehouses();
        summary = `Складів знайдено: ${result.length} (${result.join(', ') || 'порожньо'})`;
      } else if (target.url === '/production-acts') {
        result = await api.getPendingCuttingActs();
        summary = `Актів у черзі: ${result.length}`;
      }

      const ping = Math.round(performance.now() - startTime);

      setEndpoints((prev) =>
        prev.map((e, i) =>
          i === index
            ? {
                ...e,
                status: 'success',
                pingMs: ping,
                details: summary,
                rawData: result,
              }
            : e
        )
      );
    } catch (err: any) {
      const ping = Math.round(performance.now() - startTime);
      setEndpoints((prev) =>
        prev.map((e, i) =>
          i === index
            ? {
                ...e,
                status: 'error',
                pingMs: ping,
                details: 'Збій запиту',
                error: err.message || String(err),
                rawData: err,
              }
            : e
        )
      );
    }
  };

  const runAllTests = async () => {
    setIsRunningAll(true);
    for (let i = 0; i < endpoints.length; i++) {
      await runTest(i);
    }
    setIsRunningAll(false);
  };

  return (
    <div className="space-y-6">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <span>🩺</span> Діагностика інтеграції з базою BAS
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Перевірка доступності бойових HTTP-сервісів BAS, часу відгуку та коректності отриманих структур даних.
            </p>
          </div>

          <button
            type="button"
            onClick={runAllTests}
            disabled={isRunningAll}
            className="px-5 py-2.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all shadow-lg shadow-sky-600/20 flex items-center gap-2"
          >
            <span>{isRunningAll ? '⏳' : '🧪'}</span>
            <span>{isRunningAll ? 'Тестування...' : 'Перевірити всі сервіси'}</span>
          </button>
        </div>

        {/* Таблиця сервісів */}
        <div className="space-y-3">
          {endpoints.map((ep, idx) => (
            <div
              key={ep.url}
              className={`p-4 rounded-xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 transition-all ${
                ep.status === 'success'
                  ? 'bg-slate-950/80 border-emerald-500/40'
                  : ep.status === 'error'
                  ? 'bg-slate-950/80 border-rose-500/40'
                  : 'bg-slate-950/40 border-slate-800/80'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center text-sm font-mono">
                  {ep.status === 'loading' && <span className="animate-spin">⏳</span>}
                  {ep.status === 'success' && <span className="text-emerald-400">✓</span>}
                  {ep.status === 'error' && <span className="text-rose-400">✕</span>}
                  {ep.status === 'idle' && <span className="text-slate-600">•</span>}
                </div>

                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-200 text-sm">{ep.name}</span>
                    <span className="font-mono text-xs text-sky-400 bg-sky-950/60 border border-sky-800/50 px-2 py-0.5 rounded">
                      {ep.url}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {ep.details}
                    {ep.error && <span className="text-rose-400 font-semibold block mt-0.5">Помилка: {ep.error}</span>}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end">
                {ep.pingMs > 0 && (
                  <span
                    className={`font-mono text-xs px-2 py-1 rounded ${
                      ep.pingMs < 300
                        ? 'text-emerald-400 bg-emerald-950/40'
                        : ep.pingMs < 1000
                        ? 'text-amber-400 bg-amber-950/40'
                        : 'text-rose-400 bg-rose-950/40'
                    }`}
                  >
                    {ep.pingMs} мс
                  </span>
                )}

                {ep.rawData && (
                  <button
                    type="button"
                    onClick={() => setActiveLog({ title: ep.name, data: ep.rawData })}
                    className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 rounded-lg text-xs font-semibold"
                  >
                    JSON
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => runTest(idx)}
                  disabled={ep.status === 'loading' || isRunningAll}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white rounded-lg text-xs font-bold"
                >
                  Тест
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Модальне вікно перегляду сирого JSON */}
      {activeLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl max-w-3xl w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex justify-between items-center bg-slate-950">
              <h3 className="font-bold text-white text-sm">
                Відповідь сервера: <span className="text-sky-400">{activeLog.title}</span>
              </h3>
              <button
                type="button"
                onClick={() => setActiveLog(null)}
                className="text-slate-400 hover:text-white px-2 py-1 text-sm rounded hover:bg-slate-800"
              >
                ✕
              </button>
            </div>
            <div className="p-4 overflow-auto flex-1 bg-slate-950">
              <pre className="text-xs font-mono text-emerald-400 whitespace-pre-wrap">
                {JSON.stringify(activeLog.data, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};