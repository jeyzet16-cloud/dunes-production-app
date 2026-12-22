import React, { useState, useRef, useEffect } from 'react';
import {
  useWorkstationUILayout,
  useUILayoutEditMode,
  SECTION_LABELS,
  DEFAULT_WIDGETS_MAP,
  type WidgetBoxConfig,
  type ElementCustomStyle,
} from '../../utils/uiLayoutManager';

export interface WorkspaceWidgetItem {
  id: string;
  title?: string;
  defaultColSpan?: number;
  defaultOrder?: number;
  content: React.ReactNode;
}

interface WorkspaceGridCanvasProps {
  tableId?: string;
  employeeId?: string;
  widgets: WorkspaceWidgetItem[];
}

export const WorkspaceGridCanvas: React.FC<WorkspaceGridCanvasProps> = ({
  tableId,
  employeeId,
  widgets,
}) => {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const {
    layout,
    updateLiveLayout,
    updateWidgetConfig,
    updateElementStyle,
  } = useWorkstationUILayout(tableId, employeeId);

  const {
    isEditMode,
    inspectorMode,
    selectedWidgetId,
    selectedElementKey,
    setSelectedWidgetId,
    setSelectedElementKey,
  } = useUILayoutEditMode();

  const [draggedWidgetId, setDraggedWidgetId] = useState<string | null>(null);
  const [dropTargetInfo, setDropTargetInfo] = useState<{
    targetId: string;
    zone: 'left' | 'right' | 'top' | 'bottom';
  } | null>(null);

  // Застосування індивідуального положення (X/Y), порядку, розмірів та кольорів до кожної кнопки/елемента
  useEffect(() => {
    if (!gridRef.current) return;
    const container = gridRef.current;

    const allElements = container.querySelectorAll<HTMLElement>(
      'button, select, input, h2, h3, [data-ui-key]'
    );

    allElements.forEach((el) => {
      if (el.closest('[data-constructor-ui="true"]')) return;
      const textKey = (
        el.innerText ||
        el.getAttribute('title') ||
        el.getAttribute('placeholder') ||
        ''
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 40);
      const key =
        el.getAttribute('data-ui-key') ||
        (textKey ? `el_${el.tagName}_${textKey}` : '');
      if (!key) return;
      el.setAttribute('data-dunes-el-key', key);

      const custom = layout.elementStyles?.[key];
      if (custom) {
        if (custom.hidden && !isEditMode) {
          el.style.display = 'none';
          return;
        } else {
          el.style.display = '';
        }

        el.style.opacity = custom.hidden && isEditMode ? '0.35' : '';
        el.style.order =
          custom.order !== undefined ? String(custom.order) : '';

        const tx = custom.offsetX || 0;
        const ty = custom.offsetY || 0;
        const sc = custom.scale || 1;
        if (tx !== 0 || ty !== 0 || sc !== 1) {
          el.style.transform = `translate(${tx}px, ${ty}px) scale(${sc})`;
          el.style.position = 'relative';
          el.style.zIndex = '25';
        } else {
          el.style.transform = '';
          el.style.position = '';
          el.style.zIndex = '';
        }

        el.style.fontSize = custom.fontSizePx ? `${custom.fontSizePx}px` : '';
        if (custom.paddingX !== undefined) {
          el.style.paddingLeft = `${custom.paddingX}px`;
          el.style.paddingRight = `${custom.paddingX}px`;
        } else {
          el.style.paddingLeft = '';
          el.style.paddingRight = '';
        }
        if (custom.paddingY !== undefined) {
          el.style.paddingTop = `${custom.paddingY}px`;
          el.style.paddingBottom = `${custom.paddingY}px`;
        } else {
          el.style.paddingTop = '';
          el.style.paddingBottom = '';
        }
        el.style.width = custom.widthPx ? `${custom.widthPx}px` : '';
        el.style.height = custom.heightPx ? `${custom.heightPx}px` : '';
        el.style.backgroundColor = custom.bgColor || '';
        el.style.color = custom.textColor || '';
        el.style.borderColor = custom.borderColor || '';
        el.style.borderRadius =
          custom.borderRadiusPx !== undefined
            ? `${custom.borderRadiusPx}px`
            : '';
      } else {
        el.style.display = '';
        el.style.opacity = '';
        el.style.order = '';
        el.style.transform = '';
        el.style.position = '';
        el.style.zIndex = '';
        el.style.fontSize = '';
        el.style.paddingLeft = '';
        el.style.paddingRight = '';
        el.style.paddingTop = '';
        el.style.paddingBottom = '';
        el.style.width = '';
        el.style.height = '';
        el.style.backgroundColor = '';
        el.style.color = '';
        el.style.borderColor = '';
        el.style.borderRadius = '';
      }

      if (isEditMode && inspectorMode === 'elements') {
        el.style.cursor = 'move';
        if (selectedElementKey === key) {
          el.style.outline = '2.5px solid #f59e0b';
          el.style.outlineOffset = '2px';
        } else {
          el.style.outline = '1px dashed rgba(56, 189, 248, 0.45)';
          el.style.outlineOffset = '1px';
        }
      } else {
        el.style.cursor = '';
        el.style.outline = '';
        el.style.outlineOffset = '';
      }
    });
  });

  // Пряме перетягування (Drag X/Y) або розтягування (Resize W/H за правий нижній кутик) будь-якої кнопки мишкою
  const handleContainerPointerDownCapture = (
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (!isEditMode || inspectorMode !== 'elements' || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (!target || target.closest('[data-constructor-ui="true"]')) return;

    const interactive =
      (target.closest(
        '[data-dunes-el-key], button, select, input, h2, h3, [data-ui-key]'
      ) as HTMLElement) || target;

    let key = interactive.getAttribute('data-dunes-el-key');
    const readableLabel = (
      interactive.innerText ||
      interactive.getAttribute('title') ||
      'Елемент'
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40);

    if (!key) {
      key = `el_${interactive.tagName}_${readableLabel}`;
      interactive.setAttribute('data-dunes-el-key', key);
    }

    e.preventDefault();
    e.stopPropagation();
    setSelectedElementKey(key);

    const rect = interactive.getBoundingClientRect();
    const isBottomRightCornerResize =
      e.clientX >= rect.right - 16 && e.clientY >= rect.bottom - 16;

    const startX = e.clientX;
    const startY = e.clientY;
    const curStyle: ElementCustomStyle = layout.elementStyles?.[key] || {
      key,
      label: readableLabel,
    };
    const initOffsetX = curStyle.offsetX || 0;
    const initOffsetY = curStyle.offsetY || 0;
    const initWidth = curStyle.widthPx || Math.round(rect.width);
    const initHeight = curStyle.heightPx || Math.round(rect.height);
    const stepPx = Math.max(1, layout.gridStepPx || 1);

    const onMove = (moveEv: PointerEvent) => {
      const dx = Math.round((moveEv.clientX - startX) / stepPx) * stepPx;
      const dy = Math.round((moveEv.clientY - startY) / stepPx) * stepPx;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;

      if (isBottomRightCornerResize || moveEv.shiftKey) {
        updateElementStyle(key!, {
          label: readableLabel,
          widthPx: Math.max(28, initWidth + dx),
          heightPx: Math.max(20, initHeight + dy),
        });
      } else {
        updateElementStyle(key!, {
          label: readableLabel,
          offsetX: initOffsetX + dx,
          offsetY: initOffsetY + dy,
        });
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleContainerClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isEditMode || inspectorMode !== 'elements') return;
    const target = e.target as HTMLElement | null;
    if (!target || target.closest('[data-constructor-ui="true"]')) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const resolvedList = widgets
    .map((item, idx) => {
      const saved: Partial<WidgetBoxConfig> = layout.widgets?.[item.id] || {};
      const def = DEFAULT_WIDGETS_MAP[item.id];
      const isHiddenByLegacy = (layout.hiddenSections || []).includes(
        item.id as any
      );
      const colSpanVal =
        saved.colSpan ?? item.defaultColSpan ?? def?.colSpan ?? 24;
      const widthPctVal =
        saved.widthPct ?? Math.round((colSpanVal / 24) * 100);

      const box: WidgetBoxConfig = {
        id: item.id,
        order: saved.order ?? item.defaultOrder ?? def?.order ?? idx + 1,
        colSpan: colSpanVal,
        widthPct: Math.max(12, Math.min(100, widthPctVal)),
        heightPx: saved.heightPx ?? def?.heightPx ?? 0,
        offsetX: saved.offsetX ?? 0,
        offsetY: saved.offsetY ?? 0,
        zoom: saved.zoom ?? layout.fontScale ?? 1,
        fontScale: saved.fontScale ?? layout.fontScale ?? 1,
        buttonScale: saved.buttonScale ?? layout.buttonScale ?? 1,
        bgColor: saved.bgColor,
        borderColor: saved.borderColor,
        textColor: saved.textColor,
        accentColor: saved.accentColor,
        borderWidthPx: saved.borderWidthPx,
        borderRadiusPx: saved.borderRadiusPx,
        paddingPx: saved.paddingPx,
        hidden: saved.hidden ?? isHiddenByLegacy,
      };

      return { item, box };
    })
    .sort((a, b) => a.box.order - b.box.order);

  const handleDropOnWidget = (
    sourceId: string,
    targetId: string,
    zone: 'left' | 'right' | 'top' | 'bottom'
  ) => {
    if (!sourceId || sourceId === targetId) return;

    const currentOrdered = resolvedList.map((r) => ({ ...r.box }));
    const srcObj = currentOrdered.find((w) => w.id === sourceId);
    const tgtObj = currentOrdered.find((w) => w.id === targetId);
    if (!srcObj || !tgtObj) return;

    const srcW = srcObj.widthPct ?? Math.round((srcObj.colSpan / 24) * 100);
    const tgtW = tgtObj.widthPct ?? Math.round((tgtObj.colSpan / 24) * 100);

    if (zone === 'left' || zone === 'right') {
      if (srcW > 65 && tgtW > 65) {
        srcObj.widthPct = 50;
        srcObj.colSpan = 12;
        tgtObj.widthPct = 50;
        tgtObj.colSpan = 12;
      } else if (srcW + tgtW > 100) {
        srcObj.widthPct = Math.max(20, 100 - tgtW);
        srcObj.colSpan = Math.max(4, Math.round((srcObj.widthPct / 100) * 24));
      }
    }

    const withoutSource = currentOrdered.filter((w) => w.id !== sourceId);
    const targetIdx = withoutSource.findIndex((w) => w.id === targetId);
    const insertIdx =
      zone === 'left' || zone === 'top' ? targetIdx : targetIdx + 1;

    withoutSource.splice(insertIdx, 0, srcObj);

    const nextWidgetsMap: Record<string, WidgetBoxConfig> = {
      ...layout.widgets,
    };
    withoutSource.forEach((w, i) => {
      nextWidgetsMap[w.id] = {
        ...w,
        order: i + 1,
      };
    });

    updateLiveLayout({
      widgets: nextWidgetsMap,
      sectionOrder: withoutSource.map((w) => w.id as any),
    });
  };

  const startMouseResize = (
    e: React.PointerEvent,
    box: WidgetBoxConfig,
    direction: 'width' | 'height' | 'both'
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const widgetEl = (e.currentTarget as HTMLElement).closest(
      '[data-widget-box="true"]'
    ) as HTMLElement | null;
    if (!gridRef.current || !widgetEl) return;

    const gridRect = gridRef.current.getBoundingClientRect();
    const widgetRect = widgetEl.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startWidthPct =
      box.widthPct ?? Math.round((box.colSpan / 24) * 100);
    const startHeight = box.heightPx > 0 ? box.heightPx : widgetRect.height;
    const stepPx = Math.max(1, layout.gridStepPx || 5);

    setSelectedWidgetId(box.id);

    const onMove = (moveEv: PointerEvent) => {
      const patch: Partial<WidgetBoxConfig> = {};
      if (direction === 'width' || direction === 'both') {
        const rawDeltaPx = moveEv.clientX - startX;
        const snappedDeltaPx = Math.round(rawDeltaPx / stepPx) * stepPx;
        const deltaPct = Math.round((snappedDeltaPx / gridRect.width) * 100);
        const nextPct = Math.max(15, Math.min(100, startWidthPct + deltaPct));
        patch.widthPct = nextPct;
        patch.colSpan = Math.max(
          3,
          Math.min(24, Math.round((nextPct / 100) * 24))
        );
      }
      if (direction === 'height' || direction === 'both') {
        const rawDeltaH = moveEv.clientY - startY;
        const snappedDeltaH = Math.round(rawDeltaH / stepPx) * stepPx;
        patch.heightPx = Math.max(
          60,
          Math.min(1600, Math.round(startHeight + snappedDeltaH))
        );
      }
      updateWidgetConfig(box.id, patch);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startMouseFreeOffsetMove = (
    e: React.PointerEvent,
    box: WidgetBoxConfig
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startY = e.clientY;
    const initOffsetX = box.offsetX || 0;
    const initOffsetY = box.offsetY || 0;
    const stepPx = Math.max(1, layout.gridStepPx || 5);

    setSelectedWidgetId(box.id);

    const onMove = (moveEv: PointerEvent) => {
      const dx = Math.round((moveEv.clientX - startX) / stepPx) * stepPx;
      const dy = Math.round((moveEv.clientY - startY) / stepPx) * stepPx;
      updateWidgetConfig(box.id, {
        offsetX: initOffsetX + dx,
        offsetY: initOffsetY + dy,
      });
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const gapPx = layout.gridGapPx ?? (layout.compactMode ? 6 : 10);

  return (
    <div
      ref={gridRef}
      onPointerDownCapture={handleContainerPointerDownCapture}
      onClickCapture={handleContainerClickCapture}
      style={{
        fontFamily: layout.fontFamily || 'Inter, system-ui, sans-serif',
        backgroundColor: layout.globalBgColor || undefined,
        display: 'grid',
        gridTemplateColumns: 'repeat(100, minmax(0, 1fr))',
        gap: `${gapPx}px`,
      }}
      className="items-start transition-all w-full"
    >
      {resolvedList.map(({ item, box }) => {
        if (box.hidden && !isEditMode) return null;

        const isSelected = isEditMode && selectedWidgetId === item.id;
        const isDropTarget =
          isEditMode &&
          dropTargetInfo?.targetId === item.id &&
          draggedWidgetId !== item.id;
        const label = item.title || SECTION_LABELS[item.id] || item.id;
        const hasCustomColors = Boolean(
          box.bgColor || box.borderColor || box.textColor || box.accentColor
        );

        const spanCols100 = Math.max(
          12,
          Math.min(100, box.widthPct ?? Math.round((box.colSpan / 24) * 100))
        );
        const offX = box.offsetX || 0;
        const offY = box.offsetY || 0;

        const customInlineStyle: React.CSSProperties & Record<string, any> = {
          gridColumn: `span ${spanCols100} / span ${spanCols100}`,
          height: box.heightPx > 0 ? `${box.heightPx}px` : undefined,
          overflowY: box.heightPx > 0 ? 'auto' : undefined,
          marginTop: offY !== 0 ? `${offY}px` : undefined,
          marginLeft: offX !== 0 ? `${offX}px` : undefined,
          '--w-font-scale': String(box.fontScale || 1),
          '--w-btn-scale': String(box.buttonScale || 1),
          '--w-bg': box.bgColor || undefined,
          '--w-border': box.borderColor || undefined,
          '--w-text': box.textColor || undefined,
          '--w-accent': box.accentColor || undefined,
          '--w-radius':
            box.borderRadiusPx !== undefined
              ? `${box.borderRadiusPx}px`
              : undefined,
          '--w-border-w':
            box.borderWidthPx !== undefined
              ? `${box.borderWidthPx}px`
              : undefined,
        };

        return (
          <div
            key={item.id}
            data-widget-box="true"
            style={customInlineStyle}
            onClick={(e) => {
              if (isEditMode && inspectorMode === 'widgets') {
                e.stopPropagation();
                setSelectedWidgetId(item.id);
              }
            }}
            onDragOver={(e) => {
              if (
                !isEditMode ||
                !draggedWidgetId ||
                draggedWidgetId === item.id
              ) {
                return;
              }
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = (e.clientX - rect.left) / rect.width;
              const relY = (e.clientY - rect.top) / rect.height;

              let zone: 'left' | 'right' | 'top' | 'bottom' = 'bottom';
              if (relX < 0.25) zone = 'left';
              else if (relX > 0.75) zone = 'right';
              else if (relY < 0.5) zone = 'top';
              else zone = 'bottom';

              setDropTargetInfo({ targetId: item.id, zone });
            }}
            onDragLeave={() => {
              if (dropTargetInfo?.targetId === item.id) {
                setDropTargetInfo(null);
              }
            }}
            onDrop={(e) => {
              if (!isEditMode || !draggedWidgetId) return;
              e.preventDefault();
              const zone = dropTargetInfo?.zone || 'bottom';
              handleDropOnWidget(draggedWidgetId, item.id, zone);
              setDraggedWidgetId(null);
              setDropTargetInfo(null);
            }}
            className={`relative min-w-0 transition-all ${
              hasCustomColors ? 'dunes-custom-widget' : ''
            } ${box.hidden ? 'opacity-40 grayscale' : ''} ${
              isEditMode
                ? isSelected
                  ? 'ring-2 ring-amber-400 rounded-2xl bg-amber-500/5 pt-8 pb-2 px-1 z-20'
                  : 'ring-1 ring-dashed ring-sky-500/60 hover:ring-amber-400/80 rounded-2xl pt-8 pb-2 px-1'
                : ''
            }`}
          >
            {isDropTarget && dropTargetInfo && (
              <div
                className={`absolute z-40 pointer-events-none bg-emerald-500/30 border-2 border-emerald-400 rounded-2xl flex items-center justify-center font-black text-xs text-white shadow-xl ${
                  dropTargetInfo.zone === 'left'
                    ? 'inset-y-0 left-0 w-1/2'
                    : dropTargetInfo.zone === 'right'
                    ? 'inset-y-0 right-0 w-1/2'
                    : dropTargetInfo.zone === 'top'
                    ? 'inset-x-0 top-0 h-1/2'
                    : 'inset-x-0 bottom-0 h-1/2'
                }`}
              >
                {dropTargetInfo.zone === 'left' &&
                  '⬅ Поставити ЗЛІВА (пліч-о-пліч)'}
                {dropTargetInfo.zone === 'right' &&
                  '➡ Поставити СПРАВА (пліч-о-пліч)'}
                {dropTargetInfo.zone === 'top' && '⬆ Поставити ЗВЕРХУ'}
                {dropTargetInfo.zone === 'bottom' && '⬇ Поставити ЗНИЗУ'}
              </div>
            )}

            {isEditMode && (
              <div
                data-constructor-ui="true"
                draggable
                onDragStart={(e) => {
                  setDraggedWidgetId(item.id);
                  setSelectedWidgetId(item.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => {
                  setDraggedWidgetId(null);
                  setDropTargetInfo(null);
                }}
                className={`absolute top-0 inset-x-0 h-7 px-2 rounded-t-2xl flex items-center justify-between gap-1.5 text-[10px] font-mono z-30 cursor-grab active:cursor-grabbing select-none ${
                  isSelected
                    ? 'bg-amber-500 text-slate-950 font-black'
                    : 'bg-slate-900/95 border-b border-sky-500/40 text-sky-300'
                }`}
              >
                <div className="flex items-center gap-1.5 truncate">
                  <span title="Перетягніть на інший блок, щоб поміняти місцями">
                    ✋
                  </span>
                  <span className="truncate font-bold">{label}</span>
                  <span className="px-1.5 py-0.2 rounded bg-black/30 text-[9px] text-white">
                    Ш:{spanCols100}%
                    {box.heightPx > 0 ? ` • В:${box.heightPx}px` : ''}
                    {offX !== 0 || offY !== 0 ? ` • Зсув:${offX},${offY}px` : ''}
                  </span>
                </div>

                <div
                  className="flex items-center gap-1 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div
                    onPointerDown={(e) => startMouseFreeOffsetMove(e, box)}
                    onDoubleClick={() =>
                      updateWidgetConfig(item.id, { offsetX: 0, offsetY: 0 })
                    }
                    title="Затисніть лівою кнопкою миші і тягніть вікно ВГОРУ / ВНИЗ / ВЛІВО / ВПРАВО (подвійний клік — скинути зсув)"
                    className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[10px] cursor-move shadow flex items-center gap-1"
                  >
                    <span>✥</span>
                    <span>Зсув X/Y</span>
                  </div>

                  {(offX !== 0 || offY !== 0) && (
                    <button
                      type="button"
                      onClick={() =>
                        updateWidgetConfig(item.id, { offsetX: 0, offsetY: 0 })
                      }
                      className="px-1.5 py-0.5 rounded bg-black/40 text-amber-200 text-[9px] hover:bg-black/70 cursor-pointer"
                      title="Скинути зсув X/Y в 0"
                    >
                      0,0
                    </button>
                  )}

                  {[33, 50, 67, 100].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      onClick={() =>
                        updateWidgetConfig(item.id, { widthPct: pct })
                      }
                      className={`px-1.5 py-0.5 rounded text-[9px] font-black cursor-pointer ${
                        Math.abs(spanCols100 - pct) <= 2
                          ? 'bg-slate-950 text-amber-300 border border-amber-400'
                          : 'bg-black/25 text-white hover:bg-black/50'
                      }`}
                    >
                      {pct}%
                    </button>
                  ))}

                  {box.heightPx > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        updateWidgetConfig(item.id, { heightPx: 0 })
                      }
                      className="px-1.5 py-0.5 rounded bg-black/30 text-white text-[9px] hover:bg-black/60 cursor-pointer"
                      title="Скинути висоту в Авто"
                    >
                      ↕Авто
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      updateWidgetConfig(item.id, { hidden: !box.hidden })
                    }
                    className="px-1.5 py-0.5 rounded bg-black/30 hover:bg-rose-700 text-white text-[9px] cursor-pointer"
                    title={box.hidden ? 'Показати блок' : 'Сховати блок'}
                  >
                    {box.hidden ? '👁️' : '🙈'}
                  </button>
                </div>
              </div>
            )}

            <div
              style={{
                zoom: box.zoom && box.zoom !== 1 ? box.zoom : undefined,
                padding:
                  box.paddingPx !== undefined ? `${box.paddingPx}px` : undefined,
              }}
              className="dunes-widget-body w-full h-full"
            >
              {item.content}
            </div>

            {isEditMode && (
              <div
                data-constructor-ui="true"
                onPointerDown={(e) => startMouseResize(e, box, 'width')}
                title="Потягніть мишкою вліво або вправо, щоб плавно змінити ширину вікна (крок 1%)"
                className="absolute top-7 bottom-2 -right-1.5 w-3 cursor-ew-resize bg-sky-500/30 hover:bg-amber-400 rounded-full z-30 flex items-center justify-center transition-colors"
              >
                <span className="text-[9px] text-slate-950 font-black select-none">
                  ⋮
                </span>
              </div>
            )}

            {isEditMode && (
              <div
                data-constructor-ui="true"
                onPointerDown={(e) => startMouseResize(e, box, 'height')}
                onDoubleClick={() => updateWidgetConfig(box.id, { heightPx: 0 })}
                title="Потягніть мишкою вгору/вниз для зміни висоти (подвійний клік — Авто-висота)"
                className="absolute bottom-0 inset-x-4 h-2.5 cursor-ns-resize bg-sky-500/30 hover:bg-amber-400 rounded-full z-30 flex items-center justify-center transition-colors"
              />
            )}

            {isEditMode && (
              <div
                data-constructor-ui="true"
                onPointerDown={(e) => startMouseResize(e, box, 'both')}
                title="Потягніть за кутик мишкою, щоб одночасно змінити ширину і висоту блоку"
                className="absolute -bottom-1 -right-1 w-5 h-5 cursor-nwse-resize bg-amber-500 hover:bg-amber-300 text-slate-950 rounded-br-xl rounded-tl-lg z-40 flex items-center justify-center font-black text-[10px] shadow-lg"
              >
                ◢
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
