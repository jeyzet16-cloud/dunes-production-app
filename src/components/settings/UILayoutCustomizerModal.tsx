import React, { useState, useEffect } from 'react';
import {
  useWorkstationUILayout,
  useUILayoutEditMode,
  saveWorkstationUILayoutToBas,
  resetWorkstationUILayoutInBas,
  SECTION_LABELS,
  DEFAULT_WIDGETS_MAP,
} from '../../utils/uiLayoutManager';

interface UILayoutCustomizerModalProps {
  isOpen: boolean;
  onClose: () => void;
  tableId: string;
  tableName: string;
  employeeId: string;
  employeeName: string;
  isAdmin?: boolean;
}

const COLOR_PRESETS = [
  { label: 'Стандарт', bg: '#0f172a', border: '#1e293b', text: '#f8fafc', accent: '#0284c7' },
  { label: 'Глибокий Чорний', bg: '#020617', border: '#334155', text: '#ffffff', accent: '#f59e0b' },
  { label: 'Смарагдовий Цех', bg: '#022c22', border: '#10b981', text: '#ecfdf5', accent: '#059669' },
  { label: 'Індиго Контраст', bg: '#1e1b4b', border: '#6366f1', text: '#eef2ff', accent: '#4f46e5' },
  { label: 'Графіт Теплий', bg: '#1c1917', border: '#f59e0b', text: '#fafaf9', accent: '#d97706' },
];

export const UILayoutCustomizerModal: React.FC<UILayoutCustomizerModalProps> = ({
  isOpen,
  onClose,
  tableId,
  tableName,
  employeeId,
  employeeName,
  isAdmin = false,
}) => {
  const {
    layout,
    updateLiveLayout,
    updateWidgetConfig,
    updateElementStyle,
  } = useWorkstationUILayout(tableId, employeeId);

  const {
    inspectorMode,
    selectedWidgetId,
    selectedElementKey,
    activeCanvasWidgets,
    setEditMode,
    setSelectedWidgetId,
    setSelectedElementKey,
  } = useUILayoutEditMode();

  const [activeTab, setActiveTab] = useState<'widget' | 'element' | 'global'>('widget');
  const [isMinimized, setIsMinimized] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Вмикаємо живі рамки перетягування та розтягування на всьому екрані при відкритті конструктора
  useEffect(() => {
    setEditMode(isOpen);
    return () => {
      if (!isOpen) setEditMode(false);
    };
  }, [isOpen, setEditMode]);

  useEffect(() => {
    if (selectedElementKey) {
      setActiveTab('element');
      setIsMinimized(false);
    } else if (selectedWidgetId) {
      setActiveTab('widget');
    }
  }, [selectedWidgetId, selectedElementKey]);

  if (!isOpen) return null;

  const widgetOptions =
    activeCanvasWidgets.length > 0
      ? activeCanvasWidgets
      : Object.entries(SECTION_LABELS).map(([id, title]) => ({ id, title }));

  const targetWidgetId =
    selectedWidgetId && widgetOptions.some((w) => w.id === selectedWidgetId)
      ? selectedWidgetId
      : widgetOptions.some((w) => w.id === 'main_canvas')
      ? 'main_canvas'
      : widgetOptions[0]?.id || 'main_canvas';

  const activeWidget = layout.widgets?.[targetWidgetId] ||
    DEFAULT_WIDGETS_MAP[targetWidgetId] || {
      id: targetWidgetId,
      order: 1,
      colSpan: 24,
      widthPct: 100,
      heightPx: 0,
      zoom: 1,
      fontScale: 1,
      buttonScale: 1,
    };

  const activeColSpan = Math.max(
    4,
    Math.min(
      24,
      Math.round(
        activeWidget.colSpan || ((activeWidget.widthPct ?? 100) / 100) * 24
      )
    )
  );
  const activeWidthPct = Math.round((activeColSpan / 24) * 100);

  const orderedWidgetIds = [...widgetOptions]
    .sort((a, b) => {
      const ordA =
        layout.widgets?.[a.id]?.order ?? DEFAULT_WIDGETS_MAP[a.id]?.order ?? 50;
      const ordB =
        layout.widgets?.[b.id]?.order ?? DEFAULT_WIDGETS_MAP[b.id]?.order ?? 50;
      return ordA - ordB;
    })
    .map((w) => w.id);

  const currentWidgetOrderIdx = orderedWidgetIds.indexOf(targetWidgetId);

  const handleMoveTargetWidgetOrder = (delta: -1 | 1) => {
    if (currentWidgetOrderIdx < 0) return;
    const nextIdx = currentWidgetOrderIdx + delta;
    if (nextIdx < 0 || nextIdx >= orderedWidgetIds.length) return;

    const reordered = [...orderedWidgetIds];
    const [moved] = reordered.splice(currentWidgetOrderIdx, 1);
    reordered.splice(nextIdx, 0, moved);

    const nextWidgets = { ...layout.widgets };
    reordered.forEach((id, i) => {
      const base = nextWidgets[id] ||
        DEFAULT_WIDGETS_MAP[id] || {
          id,
          order: i + 1,
          colSpan: 24,
          widthPct: 100,
          heightPx: 0,
          offsetX: 0,
          offsetY: 0,
          zoom: 1,
          fontScale: 1,
          buttonScale: 1,
        };
      nextWidgets[id] = {
        ...base,
        id,
        offsetX: 0,
        offsetY: 0,
        order: i + 1,
      };
    });

    updateLiveLayout({
      widgets: nextWidgets,
      sectionOrder: reordered as any,
    });
  };

  const activeElementStyle = selectedElementKey
    ? layout.elementStyles?.[selectedElementKey] || { key: selectedElementKey }
    : null;

  const handleSaveToBas = async (asTableDefault = false) => {
    setIsSaving(true);
    setStatusMessage(null);
    try {
      await saveWorkstationUILayoutToBas(tableId, employeeId, layout, asTableDefault);
      setStatusMessage(
        asTableDefault
          ? `✅ Збережено в BAS як еталон для поста «${tableName}»!`
          : `✅ Профіль майстра «${employeeName}» для поста «${tableName}» збережено в BAS!`
      );
      setTimeout(() => setStatusMessage(null), 3500);
    } catch (err: any) {
      alert(`Помилка збереження в BAS: ${err.message || err}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = async () => {
    if (!window.confirm(`Скинути особисті налаштування вигляду майстра «${employeeName}» для поста «${tableName}»?`)) {
      return;
    }
    await resetWorkstationUILayoutInBas(tableId, employeeId);
    setStatusMessage('🔄 Повернуто стандартні налаштування вигляду.');
  };

  return (
    <div
      data-constructor-ui="true"
      className="fixed bottom-3 right-3 z-50 w-full max-w-lg bg-slate-900/95 backdrop-blur-md border-2 border-amber-400 rounded-3xl shadow-2xl p-4 text-xs text-slate-100 select-none space-y-3"
    >
      {/* Шапка Студії-Конструктора з відображенням активного поста та імені майстра */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
        <div className="flex items-center gap-2">
          <span className="text-lg">🎨</span>
          <div>
            <h3 className="text-sm font-black text-white">
              2D-Конструктор: {tableName}
            </h3>
            <p className="text-[10px] text-amber-300 font-mono">
              👤 Профіль: <b>{employeeName}</b> • Тягніть блоки за шапку або за кутик ◢
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setIsMinimized(!isMinimized)}
            className="px-2 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold cursor-pointer"
            title="Згорнути панель, щоб не заважала перетягувати блоки мишкою"
          >
            {isMinimized ? '🔼 Розгорнути' : '🔽 Мінімізувати'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 rounded-xl bg-slate-800 hover:bg-rose-800 text-slate-300 hover:text-white font-bold cursor-pointer"
          >
            ✕ Вийти
          </button>
        </div>
      </div>

      {/* Перемикач режиму мишки: Блоки 2D-сітки чи Окремі кнопки/текст */}
      <div className="grid grid-cols-3 gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800">
        <button
          type="button"
          onClick={() => {
            setEditMode(true, 'widgets');
            setActiveTab('widget');
          }}
          className={`py-1.5 px-2 rounded-lg font-bold cursor-pointer transition-all ${
            activeTab === 'widget'
              ? 'bg-amber-500 text-slate-950 font-black shadow'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          ✋ 1. Блоки та Сітка (Мишкою)
        </button>

        <button
          type="button"
          onClick={() => {
            setEditMode(true, 'elements');
            setActiveTab('element');
          }}
          className={`py-1.5 px-2 rounded-lg font-bold cursor-pointer transition-all ${
            activeTab === 'element' || inspectorMode === 'elements'
              ? 'bg-emerald-500 text-slate-950 font-black shadow'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          🎯 2. Клік по кнопці/тексту
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('global')}
          className={`py-1.5 px-2 rounded-lg font-bold cursor-pointer transition-all ${
            activeTab === 'global'
              ? 'bg-sky-500 text-slate-950 font-black shadow'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          🎨 3. Загальна Тема і Стопка
        </button>
      </div>

      {!isMinimized && (
        <div className="space-y-3 max-h-[54vh] overflow-y-auto pr-1">
          {/* ВКЛАДКА 1: НАЛАШТУВАННЯ ОБРАНОГО БЛОКУ, КРОКУ СІТКИ ТА ЗСУВУ ВГОРУ/ВНИЗ */}
          {activeTab === 'widget' && (
            <div className="space-y-2.5">
              {/* Крок сітки та зазор між вікнами */}
              <div className="grid grid-cols-2 gap-2 bg-slate-950 p-2 rounded-xl border border-slate-800">
                <div>
                  <span className="text-[10px] text-slate-400 font-bold block mb-1">
                    📐 Крок сітки мишки (Точність):
                  </span>
                  <div className="flex gap-1">
                    {[1, 5, 10, 20].map((step) => (
                      <button
                        key={step}
                        type="button"
                        onClick={() => updateLiveLayout({ gridStepPx: step })}
                        className={`flex-1 py-1 rounded font-mono text-[10px] font-black border cursor-pointer ${
                          (layout.gridStepPx || 5) === step
                            ? 'bg-emerald-500 text-slate-950 border-emerald-300'
                            : 'bg-slate-900 border-slate-800 text-slate-400'
                        }`}
                      >
                        {step}px
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[10px] font-bold mb-1">
                    <span className="text-slate-400">Зазор між вікнами:</span>
                    <span className="font-mono text-amber-300">
                      {layout.gridGapPx ?? 10} px
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={24}
                    step={2}
                    value={layout.gridGapPx ?? 10}
                    onChange={(e) =>
                      updateLiveLayout({ gridGapPx: Number(e.target.value) })
                    }
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                </div>
              </div>

              {/* Вибір блоку поточного столу */}
              <div className="flex items-center justify-between gap-2 bg-slate-950 p-2 rounded-xl border border-slate-800">
                <span className="font-bold text-slate-300 shrink-0">Обране вікно:</span>
                <select
                  value={targetWidgetId}
                  onChange={(e) => setSelectedWidgetId(e.target.value)}
                  className="flex-1 bg-slate-900 border border-amber-500/60 rounded-lg px-2.5 py-1 text-amber-300 font-bold cursor-pointer"
                >
                  {widgetOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.title}
                    </option>
                  ))}
                </select>
              </div>

              {/* Порядок у сітці (без накладання) + швидкі кнопки ширини */}
              <div className="p-2.5 bg-slate-950 rounded-xl border border-emerald-500/40 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-emerald-300">
                    ↕ Порядок у сітці (позиція{' '}
                    {currentWidgetOrderIdx >= 0 ? currentWidgetOrderIdx + 1 : 1} із{' '}
                    {orderedWidgetIds.length || 1}):
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={currentWidgetOrderIdx <= 0}
                      onClick={() => handleMoveTargetWidgetOrder(-1)}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-emerald-700 disabled:opacity-35 border border-slate-700 text-white font-bold text-[11px] cursor-pointer"
                    >
                      ⬆ Вище
                    </button>
                    <button
                      type="button"
                      disabled={
                        currentWidgetOrderIdx < 0 ||
                        currentWidgetOrderIdx >= orderedWidgetIds.length - 1
                      }
                      onClick={() => handleMoveTargetWidgetOrder(1)}
                      className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-emerald-700 disabled:opacity-35 border border-slate-700 text-white font-bold text-[11px] cursor-pointer"
                    >
                      ⬇ Нижче
                    </button>
                  </div>
                </div>

                <div>
                  <span className="text-[10px] text-slate-400 font-bold block mb-1">
                    Швидка ширина вікна (24-колонкова сітка без накладання):
                  </span>
                  <div className="grid grid-cols-6 gap-1">
                    {(
                      [
                        { pct: 25, span: 6 },
                        { pct: 33, span: 8 },
                        { pct: 50, span: 12 },
                        { pct: 67, span: 16 },
                        { pct: 75, span: 18 },
                        { pct: 100, span: 24 },
                      ] as const
                    ).map((preset) => (
                      <button
                        key={preset.span}
                        type="button"
                        onClick={() =>
                          updateWidgetConfig(targetWidgetId, {
                            colSpan: preset.span,
                            widthPct: preset.pct,
                          })
                        }
                        className={`py-1 rounded-lg font-mono text-[10px] font-black border cursor-pointer ${
                          activeColSpan === preset.span
                            ? 'bg-amber-500 text-slate-950 border-amber-300 shadow'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                        }`}
                      >
                        {preset.pct}%
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Ширина по 24-колонковій сітці та Висота (px) */}
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2.5 bg-slate-950 rounded-xl border border-slate-800 space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>↔ Ширина:</span>
                    <span className="font-mono text-amber-300">
                      {activeWidthPct}% ({activeColSpan}/24)
                    </span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={24}
                    step={1}
                    value={activeColSpan}
                    onChange={(e) => {
                      const nextSpan = Number(e.target.value);
                      updateWidgetConfig(targetWidgetId, {
                        colSpan: nextSpan,
                        widthPct: Math.round((nextSpan / 24) * 100),
                      });
                    }}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                </div>

                <div className="p-2.5 bg-slate-950 rounded-xl border border-slate-800 space-y-1">
                  <div className="flex items-center justify-between gap-1 font-bold">
                    <span>↕ Висота:</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-sky-300">
                        {activeWidget.heightPx > 0 ? `${activeWidget.heightPx} px` : 'Авто'}
                      </span>
                      {activeWidget.heightPx > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            updateWidgetConfig(targetWidgetId, { heightPx: 0 })
                          }
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-sky-700 text-[10px] text-sky-200 cursor-pointer"
                          title="Повернути автоматичну висоту"
                        >
                          ↕ Авто
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1200}
                    step={layout.gridStepPx || 5}
                    value={activeWidget.heightPx || 0}
                    onChange={(e) =>
                      updateWidgetConfig(targetWidgetId, {
                        heightPx: Number(e.target.value),
                      })
                    }
                    className="w-full accent-sky-500 cursor-pointer"
                  />
                </div>
              </div>

              {/* Масштаб (Zoom), Шрифт та Розмір кнопок цього блоку */}
              <div className="grid grid-cols-3 gap-2">
                <div className="p-2 bg-slate-950 rounded-xl border border-slate-800 space-y-1">
                  <div className="flex justify-between font-bold text-[11px]">
                    <span>🔍 Zoom:</span>
                    <span className="font-mono text-emerald-300">
                      {Math.round((activeWidget.zoom || 1) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.75}
                    max={1.45}
                    step={0.05}
                    value={activeWidget.zoom || 1}
                    onChange={(e) =>
                      updateWidgetConfig(targetWidgetId, {
                        zoom: Number(e.target.value),
                      })
                    }
                    className="w-full accent-emerald-500 cursor-pointer"
                  />
                </div>

                <div className="p-2 bg-slate-950 rounded-xl border border-slate-800 space-y-1">
                  <div className="flex justify-between font-bold text-[11px]">
                    <span>🔤 Шрифт:</span>
                    <span className="font-mono text-sky-300">
                      {Math.round((activeWidget.fontScale || 1) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.8}
                    max={1.7}
                    step={0.05}
                    value={activeWidget.fontScale || 1}
                    onChange={(e) =>
                      updateWidgetConfig(targetWidgetId, {
                        fontScale: Number(e.target.value),
                      })
                    }
                    className="w-full accent-sky-500 cursor-pointer"
                  />
                </div>

                <div className="p-2 bg-slate-950 rounded-xl border border-slate-800 space-y-1">
                  <div className="flex justify-between font-bold text-[11px]">
                    <span>🔘 Кнопки:</span>
                    <span className="font-mono text-amber-300">
                      {Math.round((activeWidget.buttonScale || 1) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.8}
                    max={1.7}
                    step={0.05}
                    value={activeWidget.buttonScale || 1}
                    onChange={(e) =>
                      updateWidgetConfig(targetWidgetId, {
                        buttonScale: Number(e.target.value),
                      })
                    }
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                </div>
              </div>

              {/* Кольори фону, рамки, тексту та кнопок обраного блоку */}
              <div className="p-2.5 bg-slate-950 rounded-xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-300">
                    🎨 Кольори цього блоку (Фон / Рамка / Текст / Кнопки):
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateWidgetConfig(targetWidgetId, {
                        bgColor: undefined,
                        borderColor: undefined,
                        textColor: undefined,
                        accentColor: undefined,
                      })
                    }
                    className="text-[10px] text-slate-400 hover:text-white underline cursor-pointer"
                  >
                    Скинути кольори
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  <label className="flex items-center gap-1.5 bg-slate-900 p-1.5 rounded-lg border border-slate-800 cursor-pointer">
                    <input
                      type="color"
                      value={activeWidget.bgColor || '#0f172a'}
                      onChange={(e) =>
                        updateWidgetConfig(targetWidgetId, { bgColor: e.target.value })
                      }
                      className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
                    />
                    <span className="text-[10px] font-bold">Фон</span>
                  </label>

                  <label className="flex items-center gap-1.5 bg-slate-900 p-1.5 rounded-lg border border-slate-800 cursor-pointer">
                    <input
                      type="color"
                      value={activeWidget.borderColor || '#38bdf8'}
                      onChange={(e) =>
                        updateWidgetConfig(targetWidgetId, {
                          borderColor: e.target.value,
                        })
                      }
                      className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
                    />
                    <span className="text-[10px] font-bold">Рамка</span>
                  </label>

                  <label className="flex items-center gap-1.5 bg-slate-900 p-1.5 rounded-lg border border-slate-800 cursor-pointer">
                    <input
                      type="color"
                      value={activeWidget.textColor || '#ffffff'}
                      onChange={(e) =>
                        updateWidgetConfig(targetWidgetId, { textColor: e.target.value })
                      }
                      className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
                    />
                    <span className="text-[10px] font-bold">Текст</span>
                  </label>

                  <label className="flex items-center gap-1.5 bg-slate-900 p-1.5 rounded-lg border border-slate-800 cursor-pointer">
                    <input
                      type="color"
                      value={activeWidget.accentColor || '#0284c7'}
                      onChange={(e) =>
                        updateWidgetConfig(targetWidgetId, {
                          accentColor: e.target.value,
                        })
                      }
                      className="w-6 h-6 rounded cursor-pointer bg-transparent border-0"
                    />
                    <span className="text-[10px] font-bold">Кнопки</span>
                  </label>
                </div>

                <div className="flex flex-wrap gap-1 pt-1">
                  {COLOR_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() =>
                        updateWidgetConfig(targetWidgetId, {
                          bgColor: p.bg,
                          borderColor: p.border,
                          textColor: p.text,
                          accentColor: p.accent,
                        })
                      }
                      className="px-2 py-1 rounded-lg border border-slate-700 text-[10px] font-bold cursor-pointer hover:border-amber-400"
                      style={{ backgroundColor: p.bg, color: p.text }}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

                    {/* ВКЛАДКА 2: ТОЧКОВЕ НАЛАШТУВАННЯ, ПЕРЕТЯГУВАННЯ ТА ПРИХОВУВАННЯ ОКРЕМИХ КНОПОК І НАПИСІВ */}
          {activeTab === 'element' && (
            <div className="space-y-2.5">
              <div className="p-2.5 bg-emerald-950/40 border border-emerald-500/70 rounded-xl text-emerald-200 text-[11px] leading-snug">
                🎯 <b>Як рухати кнопки всередині блоків мишкою:</b>
                <br />• <b>Перетягування:</b> затисніть будь-яку кнопку чи напис лівою кнопкою миші і тягніть у потрібне місце.
                <br />• <b>Розмір кнопки мишкою:</b> потягніть за правий нижній край кнопки (або з клавішею <b>Shift</b>).
              </div>

              {!selectedElementKey || !activeElementStyle ? (
                <div className="py-5 text-center text-slate-400 bg-slate-950 rounded-xl border border-slate-800">
                  👆 Клікніть або потягніть мишкою будь-яку кнопку чи заголовок на екрані
                </div>
              ) : (
                <div className="p-3 bg-slate-950 rounded-xl border border-amber-500/60 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1.5">
                    <span className="font-mono font-black text-amber-300 truncate">
                      🎯 {activeElementStyle.label || selectedElementKey}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          updateElementStyle(selectedElementKey, {
                            hidden: !activeElementStyle.hidden,
                          })
                        }
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          activeElementStyle.hidden
                            ? 'bg-emerald-600 text-white'
                            : 'bg-rose-950 border border-rose-600 text-rose-200'
                        }`}
                      >
                        {activeElementStyle.hidden ? '👁️ Показати' : '🙈 Сховати'}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          updateElementStyle(selectedElementKey, null);
                          setSelectedElementKey(null);
                        }}
                        className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold cursor-pointer"
                      >
                        🔄 Скинути
                      </button>
                    </div>
                  </div>

                  {/* Порядок кнопки в рядку (Вліво / Вправо) та Зсув X/Y */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="p-2 bg-slate-900 rounded-lg border border-slate-800">
                      <span className="text-[10px] text-slate-400 block mb-1 font-bold">
                        Порядок у рядку:
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            updateElementStyle(selectedElementKey, {
                              order: (activeElementStyle.order || 0) - 1,
                            })
                          }
                          className="flex-1 py-1 bg-slate-950 hover:bg-sky-700 rounded font-black cursor-pointer"
                        >
                          ⬅
                        </button>
                        <span className="font-mono font-bold text-amber-300 px-1">
                          {activeElementStyle.order || 0}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            updateElementStyle(selectedElementKey, {
                              order: (activeElementStyle.order || 0) + 1,
                            })
                          }
                          className="flex-1 py-1 bg-slate-950 hover:bg-sky-700 rounded font-black cursor-pointer"
                        >
                          ➡
                        </button>
                      </div>
                    </div>

                    <div className="p-2 bg-slate-900 rounded-lg border border-slate-800">
                      <div className="flex justify-between text-[10px] font-bold mb-1">
                        <span className="text-slate-400">Зсув X:</span>
                        <span className="font-mono text-sky-300">
                          {activeElementStyle.offsetX || 0}px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-300}
                        max={300}
                        step={layout.gridStepPx || 1}
                        value={activeElementStyle.offsetX || 0}
                        onChange={(e) =>
                          updateElementStyle(selectedElementKey, {
                            offsetX: Number(e.target.value),
                          })
                        }
                        className="w-full accent-sky-500 cursor-pointer"
                      />
                    </div>

                    <div className="p-2 bg-slate-900 rounded-lg border border-slate-800">
                      <div className="flex justify-between text-[10px] font-bold mb-1">
                        <span className="text-slate-400">Зсув Y:</span>
                        <span className="font-mono text-emerald-300">
                          {activeElementStyle.offsetY || 0}px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-250}
                        max={250}
                        step={layout.gridStepPx || 1}
                        value={activeElementStyle.offsetY || 0}
                        onChange={(e) =>
                          updateElementStyle(selectedElementKey, {
                            offsetY: Number(e.target.value),
                          })
                        }
                        className="w-full accent-emerald-500 cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Ширина, Висота, Шрифт і Відступи кнопки */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                        <span>Ширина кнопки:</span>
                        <span className="font-mono text-amber-300">
                          {activeElementStyle.widthPx
                            ? `${activeElementStyle.widthPx}px`
                            : 'Авто'}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={420}
                        step={4}
                        value={activeElementStyle.widthPx || 0}
                        onChange={(e) => {
                          const w = Number(e.target.value);
                          updateElementStyle(selectedElementKey, {
                            widthPx: w > 24 ? w : undefined,
                          });
                        }}
                        className="w-full accent-amber-500 cursor-pointer"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                        <span>Висота кнопки:</span>
                        <span className="font-mono text-sky-300">
                          {activeElementStyle.heightPx
                            ? `${activeElementStyle.heightPx}px`
                            : 'Авто'}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={120}
                        step={2}
                        value={activeElementStyle.heightPx || 0}
                        onChange={(e) => {
                          const h = Number(e.target.value);
                          updateElementStyle(selectedElementKey, {
                            heightPx: h > 16 ? h : undefined,
                          });
                        }}
                        className="w-full accent-sky-500 cursor-pointer"
                      />
                    </div>

                    <div>
                      <span className="text-[10px] text-slate-400 block mb-0.5">
                        Розмір шрифту ({activeElementStyle.fontSizePx || 12} px):
                      </span>
                      <input
                        type="range"
                        min={9}
                        max={28}
                        step={1}
                        value={activeElementStyle.fontSizePx || 12}
                        onChange={(e) =>
                          updateElementStyle(selectedElementKey, {
                            fontSizePx: Number(e.target.value),
                          })
                        }
                        className="w-full accent-amber-500 cursor-pointer"
                      />
                    </div>

                    <div>
                      <span className="text-[10px] text-slate-400 block mb-0.5">
                        Внутрішні відступи ({activeElementStyle.paddingX ?? 10} px):
                      </span>
                      <input
                        type="range"
                        min={2}
                        max={36}
                        step={2}
                        value={activeElementStyle.paddingX ?? 10}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          updateElementStyle(selectedElementKey, {
                            paddingX: v,
                            paddingY: Math.round(v * 0.5),
                          });
                        }}
                        className="w-full accent-emerald-500 cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* Кольори окремої кнопки */}
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <label className="flex items-center gap-1.5 bg-slate-900 p-1.5 rounded-lg border border-slate-800 cursor-pointer">
                      <input
                        type="color"
                        value={activeElementStyle.bgColor || '#0284c7'}
                        onChange={(e) =>
                          updateElementStyle(selectedElementKey, {
                            bgColor: e.target.value,
                          })
                        }
                        className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                      />
                      <span>Фон</span>
                    </label>

                    <label className="flex items-center gap-1.5 bg-slate-900 p-1.5 rounded-lg border border-slate-800 cursor-pointer">
                      <input
                        type="color"
                        value={activeElementStyle.textColor || '#ffffff'}
                        onChange={(e) =>
                          updateElementStyle(selectedElementKey, {
                            textColor: e.target.value,
                          })
                        }
                        className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                      />
                      <span>Текст</span>
                    </label>

                    <label className="flex items-center gap-1.5 bg-slate-900 p-1.5 rounded-lg border border-slate-800 cursor-pointer">
                      <input
                        type="color"
                        value={activeElementStyle.borderColor || '#38bdf8'}
                        onChange={(e) =>
                          updateElementStyle(selectedElementKey, {
                            borderColor: e.target.value,
                          })
                        }
                        className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
                      />
                      <span>Рамка</span>
                    </label>
                  </div>
                </div>
              )}

              {/* Список прихованих кнопок/елементів для швидкого повернення */}
              {Object.values(layout.elementStyles || {}).some((el) => el.hidden) && (
                <div className="p-2.5 bg-slate-950 rounded-xl border border-rose-500/40 space-y-1.5">
                  <span className="text-[10px] font-bold text-rose-300 block">
                    🙈 Сховані елементи (клікніть, щоб повернути):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.values(layout.elementStyles || {})
                      .filter((el) => el.hidden)
                      .map((el) => (
                        <button
                          key={el.key}
                          type="button"
                          onClick={() =>
                            updateElementStyle(el.key, { hidden: false })
                          }
                          className="px-2 py-1 rounded-lg bg-slate-900 hover:bg-emerald-900 border border-slate-700 text-[10px] text-slate-200 cursor-pointer"
                        >
                          👁️ {el.label || el.key}
                        </button>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ВКЛАДКА 3: ЗАГАЛЬНА ТЕМА, ПОВЗУНКИ ПРОКРУТКИ, НАПРЯМОК ЧЕРГИ ТА СТОПКИ */}
          {activeTab === 'global' && (
            <div className="space-y-2.5">
              {/* Налаштування повзунків прокрутки (скролбарів) */}
              <div className="p-2.5 bg-slate-950 rounded-xl border border-slate-800 space-y-1.5">
                <span className="text-slate-300 block font-bold">
                  ↕ Вигляд повзунків прокрутки (Скролбарів):
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'hidden', label: '👻 Невидимі' },
                      { id: 'thin_dark', label: '🌑 Тонкі в колір' },
                      { id: 'thin_accent', label: '✨ Акцентні' },
                    ] as const
                  ).map((mode) => (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => updateLiveLayout({ scrollbarMode: mode.id })}
                      className={`py-1.5 px-2 rounded-lg font-bold border cursor-pointer ${
                        (layout.scrollbarMode || 'thin_dark') === mode.id
                          ? 'bg-amber-500 border-amber-300 text-slate-950 font-black'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Налаштування єдиної панелі черги */}
              <div className="p-2.5 bg-slate-950 rounded-xl border border-slate-800 space-y-2.5">
                <span className="text-slate-200 block font-bold">
                  📏 Єдина панель черги (позиція, режим та авто-відкриття):
                </span>

                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { id: 'top', label: '⬆ Зверху' },
                      { id: 'bottom', label: '⬇ Знизу' },
                      { id: 'left', label: '⬅ Зліва' },
                      { id: 'right', label: '➡ Справа' },
                    ] as const
                  ).map((pos) => (
                    <button
                      key={pos.id}
                      type="button"
                      onClick={() => {
                        if (pos.id === 'top' || pos.id === 'bottom') {
                          const prevBox =
                            layout.widgets?.queue_strip || DEFAULT_WIDGETS_MAP.queue_strip;
                          updateLiveLayout({
                            queueDockPosition: pos.id,
                            queueStripPosition: pos.id,
                            widgets: {
                              ...(layout.widgets || {}),
                              queue_strip: {
                                ...prevBox,
                                order: pos.id === 'bottom' ? 90 : 1,
                              },
                            },
                          });
                        } else {
                          updateLiveLayout({
                            queueDockPosition: pos.id,
                            drawerPosition: pos.id,
                          });
                        }
                      }}
                      className={`py-1.5 px-2 rounded-lg font-bold border cursor-pointer ${
                        (layout.queueDockPosition || 'top') === pos.id
                          ? 'bg-sky-600 border-sky-400 text-white'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {pos.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateLiveLayout({
                        queueVisibilityMode: 'pinned',
                        queueStripPosition:
                          layout.queueDockPosition === 'bottom' ? 'bottom' : 'top',
                      })
                    }
                    className={`py-1.5 px-2 rounded-lg font-bold border cursor-pointer ${
                      (layout.queueVisibilityMode || 'pinned') === 'pinned'
                        ? 'bg-emerald-600 border-emerald-400 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    📌 Фіксована
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateLiveLayout({
                        queueVisibilityMode: 'auto_hide',
                        queueStripPosition: 'collapsed',
                      })
                    }
                    className={`py-1.5 px-2 rounded-lg font-bold border cursor-pointer ${
                      layout.queueVisibilityMode === 'auto_hide'
                        ? 'bg-amber-600 border-amber-400 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    🙈 Ховається
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateLiveLayout({ queueAutoOpenOnCut: false })}
                    className={`py-1.5 px-2 rounded-lg font-bold border cursor-pointer ${
                      !layout.queueAutoOpenOnCut
                        ? 'bg-slate-700 border-slate-400 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    🔕 Не відкривати при різі
                  </button>
                  <button
                    type="button"
                    onClick={() => updateLiveLayout({ queueAutoOpenOnCut: true })}
                    className={`py-1.5 px-2 rounded-lg font-bold border cursor-pointer ${
                      layout.queueAutoOpenOnCut
                        ? 'bg-sky-600 border-sky-400 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    🔔 Відкривати при різі
                  </button>
                </div>

                {layout.queueVisibilityMode === 'auto_hide' && layout.queueAutoOpenOnCut && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-400 font-bold">Автозакриття:</span>
                    {[
                      { sec: 0, label: 'Вручну' },
                      { sec: 4, label: '4 сек' },
                      { sec: 6, label: '6 сек' },
                    ].map((opt) => (
                      <button
                        key={opt.sec}
                        type="button"
                        onClick={() => updateLiveLayout({ queueAutoCloseSeconds: opt.sec })}
                        className={`px-2 py-1 rounded-lg font-bold border cursor-pointer ${
                          (layout.queueAutoCloseSeconds ?? 4) === opt.sec
                            ? 'bg-amber-600 border-amber-400 text-white'
                            : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-800/80">
                  {(
                    [
                      { id: 'left_to_right', label: '➡ В ряд (Зліва направо)' },
                      { id: 'wrap', label: '🧩 Плиткою' },
                      { id: 'top_to_bottom', label: '⬇ Зверху вниз (#1→#N)' },
                      { id: 'bottom_to_top', label: '⬆ Знизу вверх' },
                    ] as const
                  ).map((dir) => (
                    <button
                      key={dir.id}
                      type="button"
                      onClick={() => updateLiveLayout({ queueFlowDirection: dir.id })}
                      className={`py-1.5 px-2 rounded-lg font-bold border text-left cursor-pointer ${
                        (layout.queueFlowDirection || 'left_to_right') === dir.id
                          ? 'bg-sky-600 border-sky-400 text-white'
                          : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {dir.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="p-2 bg-slate-950 rounded-xl border border-slate-800">
                  <span className="text-slate-400 block mb-1 font-bold">Шрифт системи:</span>
                  <select
                    value={layout.fontFamily || 'Inter, system-ui, sans-serif'}
                    onChange={(e) => updateLiveLayout({ fontFamily: e.target.value })}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg p-1.5 text-white font-bold"
                  >
                    <option value="Inter, system-ui, sans-serif">Стандартний (Inter)</option>
                    <option value="'JetBrains Mono', monospace">Інженерний Моноширинний</option>
                    <option value="Arial, Helvetica, sans-serif">Широкий Контрастний (Arial)</option>
                    <option value="Georgia, serif">Класичний з засічками</option>
                  </select>
                </div>

                <div className="p-2 bg-slate-950 rounded-xl border border-slate-800">
                  <span className="text-slate-400 block mb-1 font-bold">
                    Карток у ряд (списки):
                  </span>
                  <div className="flex gap-1">
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => updateLiveLayout({ cardsPerRow: n })}
                        className={`flex-1 py-1 rounded font-mono font-black border cursor-pointer ${
                          layout.cardsPerRow === n
                            ? 'bg-sky-600 border-sky-400 text-white'
                            : 'bg-slate-900 border-slate-800 text-slate-400'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="p-2 bg-slate-950 rounded-xl border border-slate-800 space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>Ширина карток черги:</span>
                    <span className="font-mono text-amber-300">{layout.queueCardWidthPx}px</span>
                  </div>
                  <input
                    type="range"
                    min={165}
                    max={360}
                    step={5}
                    value={layout.queueCardWidthPx}
                    onChange={(e) =>
                      updateLiveLayout({ queueCardWidthPx: Number(e.target.value) })
                    }
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                </div>

                <div className="p-2 bg-slate-950 rounded-xl border border-slate-800 space-y-1">
                  <div className="flex justify-between font-bold">
                    <span>Ширина бічної панелі черги:</span>
                    <span className="font-mono text-sky-300">{layout.drawerWidthPx}px</span>
                  </div>
                  <input
                    type="range"
                    min={280}
                    max={600}
                    step={10}
                    value={layout.drawerWidthPx}
                    onChange={(e) =>
                      updateLiveLayout({ drawerWidthPx: Number(e.target.value) })
                    }
                    className="w-full accent-sky-500 cursor-pointer"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {statusMessage && (
        <div className="p-2 rounded-xl bg-emerald-950/90 border border-emerald-500 text-emerald-200 font-bold text-center">
          {statusMessage}
        </div>
      )}

      {/* Нижня панель збереження в регістр BAS */}
      <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleReset}
          className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-rose-950 text-slate-300 hover:text-rose-200 font-bold cursor-pointer"
        >
          🔄 Скинути все
        </button>

        <div className="flex items-center gap-1.5">
          {isAdmin && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => handleSaveToBas(true)}
              className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-black cursor-pointer shadow"
            >
              📌 Зберегти як еталон столу
            </button>
          )}

          <button
            type="button"
            disabled={isSaving}
            onClick={() => handleSaveToBas(false)}
            className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black cursor-pointer shadow-lg"
          >
            {isSaving ? '⏳ Запис...' : '💾 Зберегти в BAS'}
          </button>
        </div>
      </div>
    </div>
  );
};