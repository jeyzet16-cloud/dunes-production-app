// Інтелектуальна «Чорна скринька» на базі IndexedDB з дедуплікацією та вивантаженням за періодами
import { getProductionWarehouseName } from './fabricParser';

export interface FlightLogEntry {
  id?: number;
  time: string;
  timeMs: number;
  type: 'CLICK' | 'INPUT' | 'API_REQ' | 'API_RES' | 'API_ERR' | 'ALERT' | 'CONFIRM' | 'ERROR';
  summary: string;
  details?: any;
}

export type FlightLogPeriodKey = '5m' | '20m' | '1h' | '6h' | '24h' | '7d' | '14d' | '30d';

interface PeriodOption {
  key: FlightLogPeriodKey;
  label: string;
  ms: number;
  keepFullGetArrays: boolean;
}

export const FLIGHT_LOG_PERIODS: PeriodOption[] = [
  { key: '5m', label: 'За останні 5 хвилин', ms: 5 * 60 * 1000, keepFullGetArrays: true },
  { key: '20m', label: 'За останні 20 хвилин', ms: 20 * 60 * 1000, keepFullGetArrays: true },
  { key: '1h', label: 'За останню 1 годину', ms: 60 * 60 * 1000, keepFullGetArrays: false },
  { key: '6h', label: 'За останні 6 годин', ms: 6 * 60 * 60 * 1000, keepFullGetArrays: false },
  { key: '24h', label: 'За останні 24 години (добу)', ms: 24 * 60 * 60 * 1000, keepFullGetArrays: false },
  { key: '7d', label: 'За 1 тиждень (7 днів)', ms: 7 * 24 * 60 * 60 * 1000, keepFullGetArrays: false },
  { key: '14d', label: 'За 2 тижні (14 днів)', ms: 14 * 24 * 60 * 60 * 1000, keepFullGetArrays: false },
  { key: '30d', label: 'За 1 місяць (30 днів)', ms: 30 * 24 * 60 * 60 * 1000, keepFullGetArrays: false },
];

const DB_NAME = 'dunes_flight_recorder_db';
const DB_VERSION = 1;
const STORE_NAME = 'logs';
const MAX_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // 30 днів
const COMPACT_THRESHOLD_MS = 20 * 60 * 1000; // Детальні GET-масиви зберігаємо повними 20 хв

let dbInstance: IDBDatabase | null = null;
let isInitialized = false;
const pendingQueue: FlightLogEntry[] = [];
const lastGetHashByUrl = new Map<string, string>();
let skippedDuplicatePolls = 0;

const safeClone = (data: any) => {
  if (data === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(data));
  } catch {
    return String(data);
  }
};

// Швидкий хеш рядка для порівняння фонових GET-відповідей
const fastHash = (str: string): string => {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${str.length}_${(h >>> 0).toString(16)}`;
};

// Стиснення великих GET-відповідей для довгострокового зберігання (> 20 хв)
const compactDetailsForLongTerm = (summary: string, details: any): any => {
  if (!details || typeof details !== 'object') return details;

  if (summary.includes('GET') && summary.includes('/orders') && Array.isArray(details)) {
    return {
      _compacted: true,
      ordersCount: details.length,
      ordersSummary: details.map((o: any) => ({
        number: o.number,
        customerOrder: o.customer_order_number,
        status: o.status,
        fabricStatus: o.fabricStatus,
        progress: o.progress_percent,
      })),
    };
  }

  if (summary.includes('GET') && summary.includes('/stock') && Array.isArray(details)) {
    return {
      _compacted: true,
      stockRowsCount: details.length,
      rollsInProduction: details
        .filter((s: any) => String(s.warehouse || '').toLowerCase().includes('виробництв') && s.series)
        .map((s: any) => ({ series: s.series, qty: s.quantity, unit: s.unit })),
    };
  }

  if (summary.includes('GET') && summary.includes('/production/acts') && details.acts) {
    return {
      _compacted: true,
      actsCount: Array.isArray(details.acts) ? details.acts.length : 0,
      cutTaskIdsCount: Array.isArray(details.cutTaskIds) ? details.cutTaskIds.length : 0,
    };
  }

  return details;
};

// Відкриття реальної бази IndexedDB
const openRecorderDB = (): Promise<IDBDatabase> => {
  if (dbInstance) return Promise.resolve(dbInstance);

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
        store.createIndex('timeMs', 'timeMs', { unique: false });
      }
    };

    request.onsuccess = () => {
      dbInstance = request.result;
      resolve(dbInstance);
    };

    request.onerror = () => {
      reject(request.error);
    };
  });
};

// Запис події в IndexedDB через реальну транзакцію
const writeEntryToDB = (entry: FlightLogEntry) => {
  if (!dbInstance) {
    pendingQueue.push(entry);
    return;
  }

  try {
    const tx = dbInstance.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.add(entry);
  } catch {
    pendingQueue.push(entry);
  }
};

const flushPendingQueue = () => {
  if (!dbInstance || pendingQueue.length === 0) return;
  try {
    const tx = dbInstance.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    while (pendingQueue.length > 0) {
      const item = pendingQueue.shift();
      if (item) store.add(item);
    }
  } catch {}
};

// Автоматичне очищення записів старіших за 30 днів
const pruneOldLogs = async () => {
  try {
    const db = await openRecorderDB();
    const cutoffMs = Date.now() - MAX_RETENTION_MS;
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('timeMs');
    const range = IDBKeyRange.upperBound(cutoffMs);

    const cursorReq = index.openCursor(range);
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
  } catch {}
};

const addLog = (type: FlightLogEntry['type'], summary: string, details?: any) => {
  const now = new Date();
  const entry: FlightLogEntry = {
    time: now.toISOString(),
    timeMs: now.getTime(),
    type,
    summary,
    details: safeClone(details),
  };
  writeEntryToDB(entry);
};

// Отримання записів за обраний проміжок часу з бази IndexedDB
const getLogsForPeriodMs = async (periodMs: number): Promise<FlightLogEntry[]> => {
  const db = await openRecorderDB();
  const sinceMs = Date.now() - periodMs;

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('timeMs');
    const range = IDBKeyRange.lowerBound(sinceMs);
    const req = index.getAll(range);

    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
};

export const initFlightRecorder = () => {
  if (isInitialized || typeof window === 'undefined') return;
  isInitialized = true;

  openRecorderDB()
    .then(() => {
      flushPendingQueue();
      pruneOldLogs();
      // Періодичне автоочищення старих записів кожні 15 хвилин
      setInterval(pruneOldLogs, 15 * 60 * 1000);
    })
    .catch(() => {});

  addLog('CLICK', '🚀 Сеанс розпочато (Чорна скринька IndexedDB активна)', {
    url: window.location.href,
  });

  // 1. Запис кліків по кнопках та елементах керування
  window.addEventListener(
    'click',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (!target || target.closest('#dunes-flight-recorder-modal')) return;
      const btn = target.closest('button, a, [role="button"]') as HTMLElement | null;
      if (btn) {
        const text = (btn.innerText || btn.getAttribute('title') || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 120);
        if (text) {
          addLog('CLICK', `Натиснуто: "${text}"`, { tag: btn.tagName });
        }
      }
    },
    true
  );

  // 2. Запис змін у полях вводу та селекторах (вибір рулону, метражу, складу)
  window.addEventListener(
    'change',
    (e) => {
      const target = e.target as HTMLInputElement | HTMLSelectElement | null;
      if (!target || target.closest('#dunes-flight-recorder-modal')) return;
      if (target.tagName === 'SELECT' || target.tagName === 'INPUT') {
        const val = target.type === 'checkbox' ? String((target as HTMLInputElement).checked) : target.value;
        const label = target.getAttribute('placeholder') || target.getAttribute('title') || target.name || target.tagName;
        addLog('INPUT', `Змінено значення [${label}]: "${String(val).slice(0, 80)}"`);
      }
    },
    true
  );

  // 3. Перехоплення alert() та confirm()
  const origAlert = window.alert;
  window.alert = function (message?: any) {
    addLog('ALERT', String(message));
    return origAlert.apply(this, arguments as any);
  };

  const origConfirm = window.confirm;
  window.confirm = function (message?: string) {
    const res = origConfirm.apply(this, arguments as any);
    addLog('CONFIRM', `${res ? '[ТАК]' : '[НІ]'} ${String(message)}`);
    return res;
  };

  // 4. Розумне перехоплення запитів до 1С/BAS з відсіканням дублікатів
  const origFetch = window.fetch;
  window.fetch = async function (input: RequestInfo | URL, init?: RequestInit) {
    const url = typeof input === 'string' ? input : (input as Request).url || String(input);
    const method = (init?.method || 'GET').toUpperCase();
    const cleanUrl = url.replace(/^https?:\/\/[^/]+/, '');

    let reqBody: any = undefined;
    if (init?.body && typeof init.body === 'string') {
      try {
        reqBody = JSON.parse(init.body);
      } catch {
        reqBody = init.body;
      }
    }

    // Усі POST/PUT/DELETE записуємо ЗАВЖДИ на вході
    if (method !== 'GET') {
      addLog('API_REQ', `${method} ${cleanUrl}`, reqBody);
    }

    try {
      const response = await origFetch.apply(this, arguments as any);
      const clone = response.clone();

      clone
        .text()
        .then((txt) => {
          // Якщо помилка сервера (4xx / 5xx) — записуємо завжди!
          if (!response.ok) {
            let errParsed: any = txt;
            try {
              errParsed = JSON.parse(txt);
            } catch {}
            addLog('API_ERR', `${response.status} ${method} ${cleanUrl}`, errParsed);
            return;
          }

          // Для GET-запитів: перевіряємо, чи змінилися дані порівняно з минулим разом
          if (method === 'GET') {
            const currentHash = fastHash(txt);
            const prevHash = lastGetHashByUrl.get(cleanUrl);
            if (prevHash === currentHash) {
              skippedDuplicatePolls++;
              return; // Дані ідентичні — не засмічуємо лог!
            }
            lastGetHashByUrl.set(cleanUrl, currentHash);
          }

          let parsed: any = txt;
          try {
            parsed = JSON.parse(txt);
          } catch {}

          if (cleanUrl.includes('/catalog') && parsed && parsed.items) {
            parsed = { groupsCount: parsed.groups?.length, itemsCount: parsed.items?.length };
          }

          addLog('API_RES', `${response.status} ${method} ${cleanUrl}`, parsed);
        })
        .catch(() => {});

      return response;
    } catch (err: any) {
      addLog('API_ERR', `ЗБІЙ МЕРЕЖІ ${method} ${cleanUrl}`, err?.message || String(err));
      throw err;
    }
  };

  // 5. Запис системних помилок виконання
  window.addEventListener('error', (e) => {
    addLog('ERROR', e.message || 'Помилка виконання', {
      filename: e.filename,
      lineno: e.lineno,
    });
  });
};

// Експорт файлу за обраний період
export const exportFlightLogByPeriod = async (periodKey: FlightLogPeriodKey) => {
  const period = FLIGHT_LOG_PERIODS.find((p) => p.key === periodKey) || FLIGHT_LOG_PERIODS[1];
  const rawEvents = await getLogsForPeriodMs(period.ms);
  const nowMs = Date.now();

  const processedEvents = rawEvents.map((ev) => {
    const isOlderThan20m = nowMs - ev.timeMs > COMPACT_THRESHOLD_MS;
    const shouldCompact = !period.keepFullGetArrays || isOlderThan20m;
    return {
      time: ev.time,
      type: ev.type,
      summary: ev.summary,
      details: shouldCompact ? compactDetailsForLongTerm(ev.summary, ev.details) : ev.details,
    };
  });

  const dump = {
    exportedAt: new Date().toISOString(),
    selectedPeriod: period.label,
    periodCode: period.key,
    totalEventsInFile: processedEvents.length,
    skippedIdenticalBackgroundPolls: skippedDuplicatePolls,
    localStorageSnapshot: {
      activeSession: localStorage.getItem('dunes_active_session_v1'),
      activeTable: localStorage.getItem('dunes_active_cutting_table_id'),
      productionWarehouse: getProductionWarehouseName(),
    },
    events: processedEvents,
  };

  const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const timeStr = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  a.href = url;
  a.download = `dunes_log_${period.key}_${timeStr}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

// Відкриття вікна вибору часового діапазону при кліку на кнопку «📼 Вивантажити лог»
export const downloadFlightLog = async () => {
  const existing = document.getElementById('dunes-flight-recorder-modal');
  if (existing) existing.remove();

  const allMonthEvents = await getLogsForPeriodMs(MAX_RETENTION_MS).catch(() => [] as FlightLogEntry[]);
  const nowMs = Date.now();

  const overlay = document.createElement('div');
  overlay.id = 'dunes-flight-recorder-modal';
  overlay.className =
    'fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4';

  const card = document.createElement('div');
  card.className =
    'bg-slate-900 border border-slate-700 rounded-2xl max-w-md w-full p-5 shadow-2xl text-slate-100';

  card.innerHTML = `
    <div class="flex items-center justify-between pb-3 mb-3 border-b border-slate-800">
      <div class="flex items-center gap-2">
        <span class="text-xl">📼</span>
        <div>
          <h3 class="text-sm font-black uppercase tracking-wider text-white">Чорна скринька (IndexedDB)</h3>
          <p class="text-[11px] text-slate-400">Відфільтровано холостих дублів: <b class="text-emerald-400">${skippedDuplicatePolls}</b></p>
        </div>
      </div>
      <button id="dunes-log-close" class="text-slate-400 hover:text-white px-2 py-1 text-lg font-bold cursor-pointer">✕</button>
    </div>
    <p class="text-xs text-slate-300 mb-3">Оберіть період для вивантаження запису:</p>
    <div id="dunes-log-periods" class="grid grid-cols-1 gap-1.5 max-h-[60vh] overflow-y-auto pr-1"></div>
  `;

  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const closeBtn = card.querySelector('#dunes-log-close');
  closeBtn?.addEventListener('click', () => overlay.remove());
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) overlay.remove();
  });

  const listContainer = card.querySelector('#dunes-log-periods')!;
  FLIGHT_LOG_PERIODS.forEach((p) => {
    const count = allMonthEvents.filter((ev) => nowMs - ev.timeMs <= p.ms).length;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      'flex items-center justify-between w-full px-3.5 py-2.5 rounded-xl bg-slate-800/90 hover:bg-rose-950/90 border border-slate-700 hover:border-rose-500/70 text-left transition-all cursor-pointer group';
    btn.innerHTML = `
      <div>
        <div class="text-xs font-bold text-white group-hover:text-rose-200">${p.label}</div>
        <div class="text-[10px] text-slate-400">${
          p.keepFullGetArrays ? 'Повна деталізація всіх зліпків' : 'Стиснуті GET-зліпки + всі дії та POST'
        }</div>
      </div>
      <span class="text-xs font-mono font-black px-2 py-0.5 rounded-lg bg-slate-950 text-sky-400 border border-slate-700">
        ${count} подій
      </span>
    `;
    btn.addEventListener('click', async () => {
      await exportFlightLogByPeriod(p.key);
      overlay.remove();
    });
    listContainer.appendChild(btn);
  });
};