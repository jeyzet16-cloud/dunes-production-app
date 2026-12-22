import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { ProductionOrder, OrderChatMessage } from '../../types/domain';
import {getPrimaryOrderNumber, getSecondaryBasNumber, matchesOrderSearch,} from '../../utils/orderNumberHelper';
import { api } from '../../api/client';

interface CommunicationHubModalProps {
  orders: ProductionOrder[];
  initialOrder: ProductionOrder | null;
  onClose: () => void;
}

// Безпечний генератор UUID для HTTP (Tailscale) та HTTPS
const generateSafeId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch {
      // fallback при обмеженнях безпеки браузера
    }
  }
  return 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);
};

// Глобальний кеш повідомлень у пам'яті сеансу (зберігає історію між відкриттями)
const chatCache = new Map<string, OrderChatMessage[]>();

const getCacheKey = (order: ProductionOrder | null): string => {
  const rawFilter = order ? (order.customerOrderNumber || order.number) : undefined;
  return rawFilter ? rawFilter.replace(/#/g, '').trim() : '__all__';
};

export const CommunicationHubModal: React.FC<CommunicationHubModalProps> = ({
  orders,
  initialOrder,
  onClose,
}) => {
  const [selectedOrder, setSelectedOrder] = useState<ProductionOrder | null>(initialOrder);
  const [searchQuery, setSearchQuery] = useState('');
  
  // Миттєва ініціалізація з кешу: нуль затримок і жодного порожнього екрана
  const [messages, setMessages] = useState<OrderChatMessage[]>(
    () => chatCache.get(getCacheKey(initialOrder)) || []
  );
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState<boolean>(
    () => !chatCache.has(getCacheKey(initialOrder))
  );

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatScrollContainerRef = useRef<HTMLDivElement>(null);
  const shouldScrollSmooth = useRef(false);

  // Автоматичне фокусування на замовленні при відкритті чату з картки
  useEffect(() => {
    setSelectedOrder(initialOrder);
  }, [initialOrder]);

  // Фільтрація списку замовлень на лівій панелі
  const filteredOrders = useMemo(() => {
    return orders.filter((o) => matchesOrderSearch(o, searchQuery));
  }, [orders, searchQuery]);

  // Завантаження повідомлень: загальний потік або конкретне замовлення
  const loadMessages = async () => {
    const currentKey = getCacheKey(selectedOrder);
    try {
      const rawFilter = selectedOrder ? (selectedOrder.customerOrderNumber || selectedOrder.number) : undefined;
      const orderFilter = rawFilter ? rawFilter.replace(/#/g, '').trim() : undefined;
      const data = await api.getChatMessages(orderFilter);
      if (data && Array.isArray(data)) {
        chatCache.set(currentKey, data);
        setMessages(data);
      }
    } catch {
      // ігноруємо тимчасові мережеві збої опитування
    }
  };

  useEffect(() => {
    const key = getCacheKey(selectedOrder);
    const cached = chatCache.get(key);

    if (cached) {
      setMessages(cached);
      setIsLoading(false);
    } else {
      setMessages([]);
      setIsLoading(true);
    }

    shouldScrollSmooth.current = false;
    loadMessages().finally(() => setIsLoading(false));

    const timer = setInterval(loadMessages, 4000); // автооновлення кожні 4 сек
    return () => clearInterval(timer);
  }, [selectedOrder]);

  // Сповіщення у вкладці браузера
  useEffect(() => {
    if (messages.length > 0) {
      const lastMsg = messages[messages.length - 1];
      if (lastMsg.role !== 'dispatcher') {
        document.title = `💬 Нове повідомлення (#${lastMsg.orderNumber || 'Цех'})!`;
        const t = setTimeout(() => {
          document.title = 'Панель Виробництва Дюнес';
        }, 4000);
        return () => clearTimeout(t);
      }
    }
  }, [messages]);

  // Миттєве позиціонування скролу в самий низ ДО відображення браузером (без ривків)
  useLayoutEffect(() => {
    if (chatScrollContainerRef.current) {
      if (!shouldScrollSmooth.current) {
        chatScrollContainerRef.current.scrollTop = chatScrollContainerRef.current.scrollHeight;
      } else {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        shouldScrollSmooth.current = false;
      }
    }
  }, [messages]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;

    const text = inputText.trim();
    setInputText('');

    const targetNumber = selectedOrder ? (selectedOrder.customerOrderNumber || selectedOrder.number) : '';
    const targetClient = selectedOrder ? (selectedOrder.customerName || '') : '';

    const optimisticMsg: OrderChatMessage = {
      id: generateSafeId(),
      sender: 'Диспетчер',
      role: 'dispatcher',
      message: text,
      orderNumber: targetNumber,
      clientName: targetClient,
      timestamp: new Date().toISOString(),
    };

    shouldScrollSmooth.current = true;
    setMessages((prev) => {
      const next = [...prev, optimisticMsg];
      chatCache.set(getCacheKey(selectedOrder), next);
      return next;
    });

    try {
      await api.sendChatMessage({
        message: text,
        sender: 'Диспетчер',
        role: 'dispatcher',
        orderNumber: targetNumber,
        clientName: targetClient,
      });
      // Одразу підтягуємо підтверджений стан із бази 1С
      loadMessages();
    } catch (err: any) {
      alert(`Помилка відправки: ${err.message}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-3">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-5xl h-[88vh] flex flex-col shadow-2xl overflow-hidden">
        
        {/* ШАПКА ХАБУ */}
        <div className="flex items-center justify-between px-5 py-3 bg-slate-950 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="text-xl">🏭</span>
            <div>
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Загальний чат виробництва та офісу
              </h3>
              <p className="text-[11px] text-slate-400">
                {selectedOrder
                  ? `Фільтр: повідомлення по замовленню #${getPrimaryOrderNumber(selectedOrder)}`
                  : 'Стрічка всіх повідомлень цеху'}
              </p>
            </div>
          </div>
          
          <button
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-semibold transition-colors"
          >
            ✕ Закрити
          </button>
        </div>

        <div className="flex flex-1 overflow-hidden">
          {/* ЛІВА КОЛОНКА */}
          <div className="w-80 border-r border-slate-800 flex flex-col bg-slate-950/50">
            <div className="p-2.5 border-b border-slate-800 flex flex-col gap-2">
              <button
                onClick={() => setSelectedOrder(null)}
                className={`w-full py-2 px-3 rounded-xl text-xs font-bold transition-all flex items-center justify-between border ${
                  selectedOrder === null
                    ? 'bg-amber-500/20 border-amber-500 text-amber-300 shadow-md shadow-amber-950/20'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700'
                }`}
              >
                <span>📢 Загальний потік (Всі)</span>
                <span className="text-[10px] bg-slate-800 px-1.5 py-0.5 rounded text-slate-300">Всі</span>
              </button>

              <input
                type="text"
                placeholder="🔍 Пошук замовлення..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-800/40">
              {filteredOrders.map((o) => {
                const isSelected = selectedOrder?.id === o.id;
                return (
                  <button
                    key={o.id}
                    onClick={() => setSelectedOrder(o)}
                    className={`w-full text-left p-3 transition-all flex flex-col gap-1 ${
                      isSelected
                        ? 'bg-sky-500/10 border-l-4 border-sky-400 text-white'
                        : 'hover:bg-slate-900/60 text-slate-400'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono font-bold text-xs text-sky-400">
                          #{getPrimaryOrderNumber(o)}
                        </span>
                        {getSecondaryBasNumber(o) && (
                          <span className="font-mono text-[10px] text-slate-400">
                            ({getSecondaryBasNumber(o)})
                          </span>
                        )}
                      </div>
                      {o.isUrgent && (
                        <span className="text-[9px] px-1.5 py-0.2 rounded bg-red-600 text-white font-bold">
                          ⚡
                        </span>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300 truncate max-w-[170px]">
                        {o.customerName || 'Покупець'}
                      </span>
                      <span className="text-[10px] text-slate-500">{o.status}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* ПРАВА КОЛОНКА */}
          <div className="flex-1 flex flex-col bg-slate-900/40">
            {selectedOrder && (
              <div className="px-4 py-2 bg-sky-950/40 border-b border-sky-800/50 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span className="text-sky-300 font-bold">Прив'язка до:</span>
                  <span className="px-2 py-0.5 rounded bg-sky-900 text-sky-200 font-mono font-black">
                    #{getPrimaryOrderNumber(selectedOrder)}
                  </span>
                  <span className="text-slate-300">({selectedOrder.customerName})</span>
                </div>
                <button
                  onClick={() => setSelectedOrder(null)}
                  className="text-[11px] text-slate-400 hover:text-white underline cursor-pointer"
                >
                  Скинути до загального
                </button>
              </div>
            )}

            <div ref={chatScrollContainerRef} className="flex-1 overflow-y-auto p-4 space-y-3">
              {isLoading && messages.length === 0 ? (
                <div className="text-center text-slate-500 text-xs py-8">Завантаження повідомлень...</div>
              ) : messages.length === 0 ? (
                <div className="text-center text-slate-500 text-xs py-12">
                  Повідомлень поки немає. Напишіть щось у чат!
                </div>
              ) : (
                messages.map((m) => {
                  const isMe = m.role === 'dispatcher';
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col max-w-[78%] ${
                        isMe ? 'ml-auto items-end' : 'mr-auto items-start'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mb-1">
                        <span className="font-bold text-slate-300">{m.sender}</span>
                        {m.orderNumber && (
                          <button
                            type="button"
                            onClick={() => {
                              const cleanTarget = m.orderNumber!.replace(/#/g, '').trim().toLowerCase();
                              const found = orders.find(
                                (o) => (o.customerOrderNumber || o.number).replace(/#/g, '').trim().toLowerCase() === cleanTarget
                              );
                              if (found) setSelectedOrder(found);
                            }}
                            className="px-1.5 py-0.2 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-mono font-bold border border-amber-500/50 cursor-pointer transition-colors"
                            title="Перейти до листування по цьому замовленню"
                          >
                            #{m.orderNumber} ↗
                          </button>
                        )}
                        <span>•</span>
                        <span>
                          {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      <div
                        className={`p-3 rounded-2xl text-xs leading-relaxed ${
                          isMe
                            ? 'bg-amber-600 text-white rounded-tr-none shadow-md'
                            : 'bg-slate-800 text-slate-200 rounded-tl-none border border-slate-700/80'
                        }`}
                      >
                        {m.message}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            <form onSubmit={handleSendMessage} className="p-3 bg-slate-950 border-t border-slate-800 flex gap-2">
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={
                  selectedOrder
                    ? `Повідомлення щодо #{getPrimaryOrderNumber(selectedOrder)}...`
                    : 'Загальне повідомлення в цех та офіс...'
                }
                className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                className="px-5 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded-xl shadow-lg transition-all cursor-pointer"
              >
                Надіслати
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CommunicationHubModal;