import React from 'react';
import type { FabricCutTaskItem } from '../../../types/domain';
import { getPrimaryOrderNumber } from '../../../utils/orderNumberHelper';
import {
  STRIP_GAP,
  type CutStrip,
  type CutStripPiece,
  type CutRemnantZone,
  type FabricDefectZone,
} from '../../../modules/cutting/stripLayoutCalculator';
import type { HoverStripDropInfo } from './InteractiveCuttingCanvas';

const LEFT_SIDEBAR_WIDTH = 68;

interface CanvasStripSvgListProps {
  svgRef: React.RefObject<SVGSVGElement | null>;
  rollWidthMm: number;
  totalSchematicHeight: number;
  trimLeft: number;
  trimRight: number;
  rulerTicks: number[];
  strips: CutStrip[];
  defects: FabricDefectZone[];
  canEditLayout: boolean;
  isReadOnly: boolean;
  isDefectMode: boolean;
  maxRollLengthMm?: number;
  dragState: {
    task: FabricCutTaskItem;
    pieceW: number;
    pieceH: number;
    sourceStripId: string;
    startClientX: number;
    startClientY: number;
    currentSvgX: number;
    currentSvgY: number;
    hasMoved: boolean;
  } | null;
  drawingRect: {
    stripIndex: number;
    startX: number;
    startY: number;
    currX: number;
    currY: number;
  } | null;
  hoveredSwapTarget: { strip: CutStrip; piece: CutStripPiece } | null;
  hoveredInsertGapIndex: number | null;
  activeHoverStripInfo: HoverStripDropInfo | null;
  onSvgPointerDown: (e: React.PointerEvent<SVGSVGElement>) => void;
  onSvgPointerMove: (e: React.PointerEvent<SVGSVGElement>) => void;
  onSvgPointerUp: () => void;
  onStartDrag: (
    e: React.PointerEvent,
    task: FabricCutTaskItem,
    pieceW: number,
    pieceH: number,
    stripId: string
  ) => void;
  onSendToBufferWithMeta: (
    task: FabricCutTaskItem,
    stripIndex: number,
    xMm: number,
    pieceW: number,
    pieceH: number
  ) => void;
  onToggleRotate?: (taskId: string) => void;
  onInsertStrip: (targetIndex: number, position: 'before' | 'after') => void;
  onDeleteEmptyStrip: (stripIndex: number) => void;
  onOpenEditDefect: (defect: FabricDefectZone) => void;
  onRemoveDefect: (id: string) => void;
}

export const CanvasStripSvgList: React.FC<CanvasStripSvgListProps> = ({
  svgRef,
  rollWidthMm,
  totalSchematicHeight,
  trimLeft,
  trimRight,
  rulerTicks,
  strips,
  defects,
  canEditLayout,
  isReadOnly,
  isDefectMode,
  maxRollLengthMm,
  dragState,
  drawingRect,
  hoveredSwapTarget,
  hoveredInsertGapIndex,
  activeHoverStripInfo,
  onSvgPointerDown,
  onSvgPointerMove,
  onSvgPointerUp,
  onStartDrag,
  onSendToBufferWithMeta,
  onToggleRotate,
  onInsertStrip,
  onDeleteEmptyStrip,
  onOpenEditDefect,
  onRemoveDefect,
}) => {
  return (
    <svg
      ref={svgRef}
      viewBox={`-${LEFT_SIDEBAR_WIDTH} -50 ${rollWidthMm + LEFT_SIDEBAR_WIDTH} ${
        totalSchematicHeight + 50
      }`}
      onPointerDown={onSvgPointerDown}
      onPointerMove={onSvgPointerMove}
      onPointerUp={onSvgPointerUp}
      className={`w-full h-auto select-none ${
        isDefectMode || Boolean(dragState) ? 'touch-none ' : ''
      }${
        isDefectMode
          ? 'cursor-crosshair'
          : dragState
          ? 'cursor-grabbing'
          : 'cursor-default'
      }`}
    >
      <defs>
        <pattern
          id="diagHatch"
          width="10"
          height="10"
          patternTransform="rotate(45 0 0)"
          patternUnits="userSpaceOnUse"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="10"
            stroke="#f59e0b"
            strokeWidth="1.5"
            opacity="0.4"
          />
        </pattern>
        <pattern
          id="wasteHatch"
          width="6"
          height="6"
          patternTransform="rotate(45 0 0)"
          patternUnits="userSpaceOnUse"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="6"
            stroke="#ef4444"
            strokeWidth="1"
            opacity="0.35"
          />
        </pattern>
        <pattern
          id="stepCutHatch"
          width="8"
          height="8"
          patternTransform="rotate(45 0 0)"
          patternUnits="userSpaceOnUse"
        >
          <line
            x1="0"
            y1="0"
            x2="0"
            y2="8"
            stroke="#94a3b8"
            strokeWidth="1"
            opacity="0.25"
          />
        </pattern>
      </defs>

      <rect
        x="0"
        y="-45"
        width={rollWidthMm}
        height="35"
        fill="#0f172a"
        stroke="#334155"
        strokeWidth="1.5"
      />
      {rulerTicks.map((x) => {
        const isMajor = x % 500 === 0;
        return (
          <g key={`ruler-${x}`}>
            <line
              x1={x}
              y1={isMajor ? -45 : -35}
              x2={x}
              y2="-10"
              stroke={isMajor ? '#94a3b8' : '#475569'}
              strokeWidth={isMajor ? 2.5 : 1.2}
            />
            {isMajor && (
              <text
                x={x + 6}
                y="-22"
                fill="#cbd5e1"
                fontSize="24"
                fontFamily="monospace"
                fontWeight="900"
              >
                {x}
              </text>
            )}
          </g>
        );
      })}

      <rect
        x={-LEFT_SIDEBAR_WIDTH + 4}
        y="-45"
        width={LEFT_SIDEBAR_WIDTH - 8}
        height="35"
        rx="6"
        fill="#0f172a"
        stroke="#334155"
        strokeWidth="1.5"
      />
      <text
        x={-LEFT_SIDEBAR_WIDTH / 2}
        y="-22"
        fill="#94a3b8"
        fontSize="14"
        fontWeight="900"
        textAnchor="middle"
      >
        ↕ СМУГА
      </text>

      <rect
        x="0"
        y="0"
        width={trimLeft}
        height={totalSchematicHeight}
        fill="url(#wasteHatch)"
      />
      <rect
        x={rollWidthMm - trimRight}
        y="0"
        width={trimRight}
        height={totalSchematicHeight}
        fill="url(#wasteHatch)"
      />

      {canEditLayout && hoveredInsertGapIndex === 0 && (
        <g className="pointer-events-none animate-pulse">
          <rect
            x={trimLeft}
            y={-38}
            width={rollWidthMm - trimLeft - trimRight}
            height="32"
            rx="8"
            fill="#0284c7"
            fillOpacity="0.9"
            stroke="#38bdf8"
            strokeWidth="3"
          />
          <text
            x={rollWidthMm / 2}
            y={-17}
            fill="#ffffff"
            fontSize="15"
            fontWeight="900"
            fontFamily="sans-serif"
            textAnchor="middle"
          >
            ➕ ВІДПУСТІТЬ, ЩОБ СТВОРИТИ СМУГУ №1 (НА ПОЧАТКУ РУЛОНУ)
          </text>
        </g>
      )}

      {strips.map((strip, sIdx) => {
        const isFinished = strip.isFullyCut;
        const isHovered = activeHoverStripInfo?.stripId === strip.id;
        const canDrop = activeHoverStripInfo?.fits;
        const stripBottom = strip.yMm + strip.heightMm;
        const stripDefects = defects.filter((d) => {
          const defTop = d.absoluteYMm ?? strip.yMm + d.yMm;
          const defBottom = defTop + d.heightMm;
          return defTop < stripBottom && defBottom > strip.yMm;
        });

        const badgeW = 56;
        const badgeH = 200;
        const badgeX = -LEFT_SIDEBAR_WIDTH + (LEFT_SIDEBAR_WIDTH - badgeW) / 2;
        const badgeY = strip.schematicY + (strip.schematicHeight - badgeH) / 2;
        const centerX = badgeX + badgeW / 2;
        const centerY = badgeY + badgeH / 2;

        return (
          <g key={strip.id}>
            <g className="pointer-events-none select-none">
              <rect
                x={badgeX}
                y={badgeY}
                width={badgeW}
                height={badgeH}
                rx="10"
                fill="#0b1329"
                stroke={isFinished ? '#059669' : '#38bdf8'}
                strokeWidth="2.5"
              />
              <text
                x={centerX}
                y={centerY}
                textAnchor="middle"
                dominantBaseline="central"
                transform={`rotate(-90, ${centerX}, ${centerY})`}
                fontFamily="monospace"
                fontWeight="900"
              >
                <tspan fill={isFinished ? '#34d399' : '#38bdf8'} fontSize="16">
                  СМУГА №{strip.index} ❘{' '}
                </tspan>
                <tspan fill="#fde047" fontSize="26">
                  {strip.heightMm} мм
                </tspan>
              </text>
            </g>

            <rect
              x="0"
              y={strip.schematicY}
              width={rollWidthMm}
              height={strip.schematicHeight}
              fill={isFinished ? '#064e3b12' : '#0f172a50'}
              stroke={
                isHovered
                  ? canDrop
                    ? '#10b981'
                    : '#ef4444'
                  : isFinished
                  ? '#059669'
                  : '#334155'
              }
              strokeWidth={isHovered ? '3.5' : '1.8'}
              strokeDasharray={isFinished ? 'none' : '4 4'}
            />

            {canEditLayout && (
              <g className="cursor-pointer">
                <rect
                  x={badgeX}
                  y={badgeY - 26}
                  width={badgeW}
                  height="28"
                  rx="6"
                  fill="#0f172a"
                  stroke="#38bdf8"
                  strokeWidth="1.5"
                  className="hover:fill-sky-800 transition-colors"
                  onClick={(e) => {
                    e.stopPropagation();
                    onInsertStrip(strip.index, 'before');
                  }}
                />
                <text
                  x={centerX}
                  y={badgeY - 7}
                  fill="#38bdf8"
                  fontSize="14"
                  fontWeight="900"
                  textAnchor="middle"
                  className="pointer-events-none"
                >
                  + ↑
                </text>

                <rect
                  x={badgeX}
                  y={badgeY + badgeH - 2}
                  width={badgeW}
                  height="28"
                  rx="6"
                  fill="#0f172a"
                  stroke="#38bdf8"
                  strokeWidth="1.5"
                  className="hover:fill-sky-800 transition-colors"
                  onClick={(e) => {
                    e.stopPropagation();
                    onInsertStrip(strip.index, 'after');
                  }}
                />
                <text
                  x={centerX}
                  y={badgeY + badgeH + 17}
                  fill="#38bdf8"
                  fontSize="14"
                  fontWeight="900"
                  textAnchor="middle"
                  className="pointer-events-none"
                >
                  + ↓
                </text>
              </g>
            )}

            {strip.remnants.map((rem: CutRemnantZone, rIdx: number) => {
              const isScrap = rem.isScrap;
              return (
                <g
                  key={`rem-${strip.id}-${rIdx}`}
                  className="pointer-events-none select-none"
                >
                  <rect
                    x={rem.xMm}
                    y={strip.schematicY}
                    width={rem.widthMm}
                    height={strip.schematicHeight}
                    fill={isScrap ? 'url(#wasteHatch)' : 'url(#diagHatch)'}
                    stroke={isScrap ? '#ef4444' : '#f59e0b'}
                    strokeWidth={isScrap ? '1.5' : '2'}
                    pointerEvents="none"
                  />
                  <text
                    x={rem.xMm + rem.widthMm / 2}
                    y={strip.schematicY + strip.schematicHeight / 2}
                    fill={isScrap ? '#fca5a5' : '#fef08a'}
                    fontSize={rem.widthMm < 130 ? '14' : '24'}
                    fontWeight="900"
                    fontFamily="monospace"
                    textAnchor="middle"
                    dominantBaseline="central"
                    pointerEvents="none"
                  >
                    {rem.label}
                  </text>
                </g>
              );
            })}

            {strip.pieces.length === 0 &&
              !strip.isTechnical &&
              !strip.isTechnicalDefectStrip &&
              stripDefects.length === 0 && (
                <g>
                  <rect
                    x={trimLeft}
                    y={strip.schematicY + 8}
                    width={rollWidthMm - trimLeft - trimRight}
                    height={strip.schematicHeight - 16}
                    rx="14"
                    fill="#0b1329"
                    fillOpacity="0.75"
                    stroke="#38bdf8"
                    strokeWidth="2"
                    strokeDasharray="8 6"
                    className="pointer-events-none"
                  />
                  <text
                    x={rollWidthMm / 2}
                    y={strip.schematicY + 70}
                    fill="#cbd5e1"
                    fontSize="22"
                    fontWeight="bold"
                    fontFamily="sans-serif"
                    textAnchor="middle"
                    className="pointer-events-none"
                  >
                    📭 Смуга №{strip.index} спорожніла (Висота: {strip.heightMm} мм)
                  </text>
                  {canEditLayout && (
                    <g
                      className="cursor-pointer group"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteEmptyStrip(strip.index);
                      }}
                    >
                      <rect
                        x={rollWidthMm / 2 - 160}
                        y={strip.schematicY + 115}
                        width="320"
                        height="52"
                        rx="14"
                        fill="#881337"
                        stroke="#f43f5e"
                        strokeWidth="2"
                        className="group-hover:fill-rose-700 transition-colors shadow-lg"
                      />
                      <text
                        x={rollWidthMm / 2}
                        y={strip.schematicY + 147}
                        fill="#ffffff"
                        fontSize="17"
                        fontWeight="900"
                        fontFamily="sans-serif"
                        textAnchor="middle"
                        className="pointer-events-none"
                      >
                        🗑️ ВИДАЛИТИ ПОРОЖНЮ СМУГУ №{strip.index}
                      </text>
                    </g>
                  )}
                </g>
              )}

            {stripDefects.map((d) => {
              const scaleY =
                strip.schematicHeight / Math.max(strip.heightMm, 150);
              const defAbsTop = d.absoluteYMm ?? strip.yMm + d.yMm;
              const defAbsBottom = defAbsTop + d.heightMm;

              const segTopMm = Math.max(strip.yMm, defAbsTop);
              const segBottomMm = Math.min(
                strip.yMm + strip.heightMm,
                defAbsBottom
              );
              const segHeightMm = Math.max(20, segBottomMm - segTopMm);

              const localOffsetMm = segTopMm - strip.yMm;
              const visualY = strip.schematicY + localOffsetMm * scaleY;
              const visualH = Math.max(26, segHeightMm * scaleY);

              const defectX = d.isFullWidth ? trimLeft : d.xMm;
              const defectW = d.isFullWidth
                ? rollWidthMm - trimLeft - trimRight
                : d.widthMm;

              return (
                <g
                  key={`${d.id}_strip_${strip.index}`}
                  className="cursor-pointer group"
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    onOpenEditDefect(d);
                  }}
                >
                  <rect
                    x={defectX}
                    y={visualY}
                    width={defectW}
                    height={visualH}
                    fill="#ef4444"
                    fillOpacity="0.65"
                    stroke="#ef4444"
                    strokeWidth="2.5"
                    strokeDasharray="6 3"
                    rx="6"
                  />
                  <text
                    x={defectX + 10}
                    y={visualY + Math.min(18, visualH / 2 + 5)}
                    fill="#ffffff"
                    fontSize="15"
                    fontWeight="900"
                    fontFamily="monospace"
                    className="pointer-events-none"
                  >
                    ⚠️ БРАК {defectW}×{d.heightMm} мм{' '}
                    {d.strategy ? `[${d.strategy}]` : ''}
                  </text>

                  {canEditLayout && (
                    <>
                      <g
                        className="cursor-pointer hover:opacity-90"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenEditDefect(d);
                        }}
                      >
                        <rect
                          x={defectX + defectW - 90}
                          y={visualY + 3}
                          width="40"
                          height="36"
                          rx="8"
                          fill="#0369a1"
                          stroke="#38bdf8"
                          strokeWidth="1.5"
                        />
                        <text
                          x={defectX + defectW - 70}
                          y={visualY + 26}
                          fill="#ffffff"
                          fontSize="18"
                          fontWeight="900"
                          textAnchor="middle"
                          className="pointer-events-none"
                        >
                          ✏️
                        </text>
                      </g>
                      <g
                        className="cursor-pointer hover:opacity-90"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveDefect(d.id);
                        }}
                      >
                        <rect
                          x={defectX + defectW - 44}
                          y={visualY + 3}
                          width="40"
                          height="36"
                          rx="8"
                          fill="#b91c1c"
                          stroke="#fca5a5"
                          strokeWidth="1.5"
                        />
                        <text
                          x={defectX + defectW - 24}
                          y={visualY + 27}
                          fill="#ffffff"
                          fontSize="18"
                          fontWeight="900"
                          textAnchor="middle"
                          className="pointer-events-none"
                        >
                          ✕
                        </text>
                      </g>
                    </>
                  )}
                </g>
              );
            })}

            {strip.pieces.map((piece: CutStripPiece) => {
              const isCut = piece.task.isCut;
              const isSubmittedToBas = Boolean(
                (piece.task as any).isSubmittedToBas
              );
              const isPieceLocked = isCut || isSubmittedToBas;
              const plisseSideMm = piece.task.plisseStepMm || 0;
              const plisseFolds =
                plisseSideMm > 0
                  ? Math.ceil(piece.heightMm / (plisseSideMm * 2) - 1e-9)
                  : piece.task.plisseFoldsCount || 0;

              const isUrgent = Boolean(piece.task.isUrgent);
              const isBeingDragged = dragState?.task.id === piece.task.id;
              const isTargetForSwap =
                hoveredSwapTarget?.piece.task.id === piece.task.id;
              const clientDocNum = getPrimaryOrderNumber(piece.task);
              const clientName = piece.task.customerName || 'Покупець';

              const orderedW = piece.task.orderWidthMm || piece.widthMm;
              const orderedH = piece.task.orderHeightMm || piece.heightMm;

              const isWide = piece.widthMm >= 620;
              const isNarrow = piece.widthMm < 280;
              const isMedium = !isWide && !isNarrow;

              const passportWidth = isWide
                ? Math.min(360, Math.floor(piece.widthMm * 0.42))
                : piece.widthMm;
              const cutBlockX = piece.xMm + passportWidth + 12;
              const cutBlockW = Math.max(
                160,
                piece.widthMm - passportWidth - 24
              );

              const stepDiffHeight = strip.schematicHeight - piece.visualHeight;

              return (
                <g
                  key={piece.task.id}
                  style={{ pointerEvents: isDefectMode ? 'none' : undefined }}
                  onPointerDown={(e) => {
                    if (isPieceLocked || isDefectMode) return;
                    onStartDrag(
                      e,
                      piece.task,
                      piece.widthMm,
                      piece.heightMm,
                      strip.id
                    );
                  }}
                  onDoubleClick={(e) => {
                    if (isPieceLocked || isReadOnly) return;
                    e.stopPropagation();
                    onSendToBufferWithMeta(
                      piece.task,
                      strip.index,
                      piece.xMm,
                      piece.widthMm,
                      piece.heightMm
                    );
                  }}
                  className={
                    isPieceLocked
                      ? 'cursor-default select-none'
                      : 'cursor-grab active:cursor-grabbing select-none'
                  }
                  opacity={isBeingDragged ? 0.25 : 1}
                >
                  <rect
                    x={piece.xMm}
                    y={strip.schematicY}
                    width={piece.widthMm}
                    height={piece.visualHeight}
                    rx="10"
                    fill={
                      isTargetForSwap
                        ? '#78350f'
                        : isPieceLocked
                        ? '#064e3b'
                        : isUrgent
                        ? '#3f0c0c'
                        : '#151f32'
                    }
                    stroke={
                      isTargetForSwap
                        ? '#f59e0b'
                        : isPieceLocked
                        ? '#10b981'
                        : isUrgent
                        ? '#ef4444'
                        : '#334155'
                    }
                    strokeWidth={
                      isTargetForSwap ? '4' : isUrgent ? '3.5' : '2.5'
                    }
                  />

                  {piece.heightDeltaMm > 0 && (
                    <g>
                      <rect
                        x={piece.xMm}
                        y={strip.schematicY + piece.visualHeight}
                        width={piece.widthMm}
                        height={stepDiffHeight}
                        fill="url(#stepCutHatch)"
                        stroke="#475569"
                        strokeWidth="1"
                        strokeDasharray="4 4"
                      />
                      <text
                        x={piece.xMm + piece.widthMm / 2}
                        y={
                          strip.schematicY +
                          piece.visualHeight +
                          stepDiffHeight / 2
                        }
                        fill="#cbd5e1"
                        fontSize={Math.max(12, Math.min(18, stepDiffHeight - 6))}
                        fontWeight="bold"
                        fontFamily="monospace"
                        textAnchor="middle"
                        dominantBaseline="central"
                      >
                        −{piece.heightDeltaMm} мм різниця
                      </text>
                    </g>
                  )}

                  {isWide && (
                    <>
                      <g>
                        <rect
                          x={piece.xMm + 8}
                          y={strip.schematicY + 8}
                          width={passportWidth - 8}
                          height={piece.visualHeight - 16}
                          rx="8"
                          fill={isUrgent ? '#2a0808' : '#0b1329'}
                          fillOpacity="0.85"
                          stroke={isUrgent ? '#ef4444' : '#1e293b'}
                          strokeWidth={isUrgent ? '2' : '1.5'}
                        />
                        {(piece.task.queueRank || piece.task.curtainNumber) && (
                          <g>
                            <rect
                              x={piece.xMm + 16}
                              y={strip.schematicY + 14}
                              width={Math.min(passportWidth - 28, 220)}
                              height="28"
                              rx="6"
                              fill="#065f46"
                              stroke="#34d399"
                              strokeWidth="1.5"
                            />
                            <text
                              x={piece.xMm + 26}
                              y={strip.schematicY + 34}
                              fill="#ecfdf5"
                              fontSize="16"
                              fontWeight="900"
                              fontFamily="monospace"
                            >
                              {piece.task.queueRank ? `Місце #${piece.task.queueRank}` : ''}
                              {piece.task.queueRank && piece.task.curtainNumber ? ' • ' : ''}
                              {piece.task.curtainNumber ? `Шт.#${piece.task.curtainNumber}` : ''}
                            </text>
                          </g>
                        )}
                        <text
                          x={piece.xMm + 20}
                          y={strip.schematicY + (piece.task.queueRank || piece.task.curtainNumber ? 74 : 44)}
                          fill={
                            isTargetForSwap
                              ? '#fef08a'
                              : isUrgent
                              ? '#fca5a5'
                              : '#ffffff'
                          }
                          fontSize="28"
                          fontWeight="900"
                          fontFamily="monospace"
                        >
                          ЗК: #{clientDocNum}
                        </text>
                        <text
                          x={piece.xMm + 20}
                          y={strip.schematicY + (piece.task.queueRank || piece.task.curtainNumber ? 108 : 80)}
                          fill="#38bdf8"
                          fontSize="20"
                          fontWeight="bold"
                        >
                          👤 {clientName}
                        </text>
                        <text
                          x={piece.xMm + 20}
                          y={strip.schematicY + (piece.task.queueRank || piece.task.curtainNumber ? 142 : 116)}
                          fill="#94a3b8"
                          fontSize="18"
                          fontWeight="bold"
                        >
                          🏷️ {piece.task.productName}
                        </text>
                      </g>

                      <g>
                        <rect
                          x={cutBlockX}
                          y={strip.schematicY + 8}
                          width={cutBlockW}
                          height={piece.visualHeight - 16}
                          rx="10"
                          fill="#0f172a"
                          stroke={isPieceLocked ? '#059669' : '#38bdf8'}
                          strokeWidth="2"
                        />
                        <text
                          x={cutBlockX + cutBlockW / 2}
                          y={strip.schematicY + 94}
                          fill="#fde047"
                          fontSize="26"
                          fontWeight="900"
                          fontFamily="monospace"
                          textAnchor="middle"
                        >
                          🪟 Виріб: {orderedW} × {orderedH} мм
                        </text>
                        <text
                          x={cutBlockX + cutBlockW / 2}
                          y={strip.schematicY + 154}
                          fill={isPieceLocked ? '#a7f3d0' : '#ffffff'}
                          fontSize="46"
                          fontWeight="900"
                          fontFamily="monospace"
                          textAnchor="middle"
                        >
                          {plisseFolds > 0 ? (
                            <>
                              ✂️ Ш: {piece.widthMm} мм ❘ 🪗 {plisseFolds} скл.
                              <tspan fontSize="20" fill="#34d399">
                                {' '}
                                ({plisseSideMm}+{plisseSideMm})
                              </tspan>
                            </>
                          ) : (
                            <>
                              ✂️ {piece.widthMm} × {piece.heightMm}
                              <tspan fontSize="24" fill="#94a3b8">
                                {' '}
                                мм
                              </tspan>
                            </>
                          )}
                        </text>
                      </g>

                      {!isPieceLocked && (
                        <>
                          <rect
                            x={piece.xMm + piece.widthMm - 184}
                            y={strip.schematicY + 12}
                            width="48"
                            height="44"
                            rx="8"
                            fill="#1e293b"
                            stroke="#fbbf24"
                            strokeWidth="2"
                            className="cursor-pointer hover:fill-amber-600"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSendToBufferWithMeta(
                                piece.task,
                                strip.index,
                                piece.xMm,
                                piece.widthMm,
                                piece.heightMm
                              );
                            }}
                          />
                          <text
                            x={piece.xMm + piece.widthMm - 160}
                            y={strip.schematicY + 41}
                            fill="#fef08a"
                            fontSize="22"
                            textAnchor="middle"
                            className="pointer-events-none"
                          >
                            ⏳
                          </text>
                        </>
                      )}

                      {piece.task.allowRotation &&
                        canEditLayout &&
                        !isPieceLocked && (
                          <>
                            <rect
                              x={piece.xMm + piece.widthMm - 240}
                              y={strip.schematicY + 12}
                              width="48"
                              height="44"
                              rx="8"
                              fill="#0369a1"
                              stroke="#38bdf8"
                              strokeWidth="2"
                              className="cursor-pointer hover:fill-sky-500"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (onToggleRotate)
                                  onToggleRotate(piece.task.id);
                              }}
                            />
                            <text
                              x={piece.xMm + piece.widthMm - 216}
                              y={strip.schematicY + 41}
                              fill="#ffffff"
                              fontSize="22"
                              textAnchor="middle"
                              className="pointer-events-none"
                            >
                              🔄
                            </text>
                          </>
                        )}

                      <rect
                        x={piece.xMm + piece.widthMm - 128}
                        y={strip.schematicY + 12}
                        width="118"
                        height="44"
                        rx="8"
                        fill={isPieceLocked ? '#059669' : '#1e293b'}
                        stroke={isPieceLocked ? '#10b981' : '#334155'}
                        strokeWidth="1.5"
                      />
                      <text
                        x={piece.xMm + piece.widthMm - 69}
                        y={strip.schematicY + 40}
                        fill="#ffffff"
                        fontSize="15"
                        fontWeight="900"
                        textAnchor="middle"
                      >
                        {isPieceLocked ? '✓ ПОРІЗАНО' : 'У ЧЕРЗІ'}
                      </text>
                    </>
                  )}

                  {isMedium && (
                    <g>
                      {(piece.task.queueRank || piece.task.curtainNumber) && (
                        <text
                          x={piece.xMm + 14}
                          y={strip.schematicY + 24}
                          fill="#6ee7b7"
                          fontSize="14"
                          fontWeight="900"
                          fontFamily="monospace"
                        >
                          {piece.task.queueRank ? `Місце #${piece.task.queueRank}` : ''}
                          {piece.task.queueRank && piece.task.curtainNumber ? ' • ' : ''}
                          {piece.task.curtainNumber ? `Шт.#${piece.task.curtainNumber}` : ''}
                        </text>
                      )}
                      <text
                        x={piece.xMm + 14}
                        y={strip.schematicY + (piece.task.queueRank || piece.task.curtainNumber ? 48 : 36)}
                        fill={
                          isTargetForSwap
                            ? '#fef08a'
                            : isUrgent
                            ? '#fca5a5'
                            : '#ffffff'
                        }
                        fontSize="22"
                        fontWeight="900"
                        fontFamily="monospace"
                      >
                        ЗК: #{clientDocNum}
                      </text>
                      <text
                        x={piece.xMm + 14}
                        y={strip.schematicY + 70}
                        fill="#38bdf8"
                        fontSize="15"
                        fontWeight="bold"
                      >
                        👤{' '}
                        {clientName.length > 16
                          ? `${clientName.substring(0, 16)}...`
                          : clientName}
                      </text>

                      {!isPieceLocked && (
                        <>
                          <rect
                            x={piece.xMm + piece.widthMm - 154}
                            y={strip.schematicY + 10}
                            width="48"
                            height="44"
                            rx="8"
                            fill="#1e293b"
                            stroke="#fbbf24"
                            strokeWidth="2"
                            className="cursor-pointer hover:fill-amber-600"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSendToBufferWithMeta(
                                piece.task,
                                strip.index,
                                piece.xMm,
                                piece.widthMm,
                                piece.heightMm
                              );
                            }}
                          />
                          <text
                            x={piece.xMm + piece.widthMm - 130}
                            y={strip.schematicY + 39}
                            fill="#fef08a"
                            fontSize="22"
                            textAnchor="middle"
                            className="pointer-events-none"
                          >
                            ⏳
                          </text>
                        </>
                      )}

                      <rect
                        x={piece.xMm + piece.widthMm - 100}
                        y={strip.schematicY + 10}
                        width="92"
                        height="44"
                        rx="8"
                        fill={isPieceLocked ? '#059669' : '#1e293b'}
                        stroke={isPieceLocked ? '#10b981' : '#334155'}
                        strokeWidth="1.5"
                      />
                      <text
                        x={piece.xMm + piece.widthMm - 54}
                        y={strip.schematicY + 37}
                        fill="#ffffff"
                        fontSize="13"
                        fontWeight="900"
                        textAnchor="middle"
                      >
                        {isPieceLocked ? '✓ РІЗ' : 'ЧЕРГА'}
                      </text>

                      <rect
                        x={piece.xMm + 10}
                        y={strip.schematicY + 80}
                        width={piece.widthMm - 20}
                        height="38"
                        rx="8"
                        fill="#0b1329"
                        stroke="#1e293b"
                        strokeWidth="1"
                      />
                      <text
                        x={piece.xMm + 20}
                        y={strip.schematicY + 106}
                        fill="#fde047"
                        fontSize="19"
                        fontWeight="900"
                        fontFamily="monospace"
                      >
                        🪟 Виріб: {orderedW} × {orderedH} мм
                      </text>

                      <text
                        x={piece.xMm + piece.widthMm / 2}
                        y={strip.schematicY + 168}
                        fill={isPieceLocked ? '#a7f3d0' : '#ffffff'}
                        fontSize={Math.min(
                          46,
                          Math.max(32, Math.floor(piece.widthMm / 11))
                        )}
                        fontWeight="900"
                        fontFamily="monospace"
                        textAnchor="middle"
                      >
                        {plisseFolds > 0 ? (
                          <>
                            ✂️ Ш: {piece.widthMm} мм ❘ 🪗 {plisseFolds} скл.
                            <tspan fontSize="20" fill="#34d399">
                              {' '}
                              ({plisseSideMm}+{plisseSideMm})
                            </tspan>
                          </>
                        ) : (
                          <>
                            ✂️ {piece.widthMm} × {piece.heightMm}
                            <tspan fontSize="22" fill="#94a3b8">
                              {' '}
                              мм
                            </tspan>
                          </>
                        )}
                      </text>
                    </g>
                  )}

                  {isNarrow && (
                    <g>
                      {!isPieceLocked && (
                        <>
                          <rect
                            x={piece.xMm + piece.widthMm / 2 - 24}
                            y={strip.schematicY + 6}
                            width="48"
                            height="40"
                            rx="8"
                            fill="#1e293b"
                            stroke="#fbbf24"
                            strokeWidth="2"
                            className="cursor-pointer hover:fill-amber-600"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSendToBufferWithMeta(
                                piece.task,
                                strip.index,
                                piece.xMm,
                                piece.widthMm,
                                piece.heightMm
                              );
                            }}
                          />
                          <text
                            x={piece.xMm + piece.widthMm / 2}
                            y={strip.schematicY + 33}
                            fill="#fef08a"
                            fontSize="20"
                            textAnchor="middle"
                            className="pointer-events-none"
                          >
                            ⏳
                          </text>
                        </>
                      )}
                      <g
                        transform={`rotate(-90, ${
                          piece.xMm + piece.widthMm / 2
                        }, ${strip.schematicY + piece.visualHeight / 2 + 16})`}
                      >
                        <text
                          x={piece.xMm + piece.widthMm / 2}
                          y={strip.schematicY + piece.visualHeight / 2 + 4}
                          fill="#ffffff"
                          fontSize="22"
                          fontWeight="900"
                          fontFamily="monospace"
                          textAnchor="middle"
                        >
                          {plisseFolds > 0 ? (
                            <>
                              ✂️ Ш: {piece.widthMm} мм ❘ 🪗 {plisseFolds} скл.
                            </>
                          ) : (
                            <>
                              ✂️ {piece.widthMm} × {piece.heightMm}
                            </>
                          )}
                        </text>
                        <text
                          x={piece.xMm + piece.widthMm / 2}
                          y={strip.schematicY + piece.visualHeight / 2 + 30}
                          fill="#fde047"
                          fontSize="15"
                          fontWeight="900"
                          fontFamily="monospace"
                          textAnchor="middle"
                        >
                          {piece.task.queueRank ? `#${piece.task.queueRank} ` : ''}
                          {piece.task.curtainNumber ? `Шт.#${piece.task.curtainNumber} ` : ''}
                          | #{clientDocNum}
                        </text>
                      </g>
                    </g>
                  )}
                </g>
              );
            })}

            <line
              x1="0"
              y1={strip.schematicY + strip.schematicHeight}
              x2={rollWidthMm}
              y2={strip.schematicY + strip.schematicHeight}
              stroke={isFinished ? '#059669' : '#e11d48'}
              strokeWidth="3.5"
              strokeDasharray="8 4"
            />

            {maxRollLengthMm &&
              strip.yMm + strip.heightMm > maxRollLengthMm && (
                <g className="pointer-events-none">
                  <rect
                    x={0}
                    y={strip.schematicY}
                    width={rollWidthMm}
                    height={strip.schematicHeight}
                    fill="#ef4444"
                    fillOpacity="0.12"
                    stroke="#ef4444"
                    strokeWidth="2"
                    strokeDasharray="10 5"
                  />
                  <rect
                    x={rollWidthMm / 2 - 190}
                    y={strip.schematicY + 8}
                    width="380"
                    height="34"
                    rx="8"
                    fill="#b91c1c"
                    stroke="#ffffff"
                    strokeWidth="1.5"
                  />
                  <text
                    x={rollWidthMm / 2}
                    y={strip.schematicY + 31}
                    fill="#ffffff"
                    fontSize="16"
                    fontWeight="900"
                    fontFamily="monospace"
                    textAnchor="middle"
                  >
                    🛑 ПЕРЕХОДИТЬ НА НАСТУПНИЙ РУЛОН
                  </text>
                </g>
              )}

            {canEditLayout &&
              sIdx < strips.length - 1 &&
              (() => {
                const gapY = strip.schematicY + strip.schematicHeight;
                const isHoveredGap = hoveredInsertGapIndex === sIdx + 1;

                if (isHoveredGap) {
                  return (
                    <g
                      key={`gap-active-${sIdx}`}
                      className="pointer-events-none animate-pulse"
                    >
                      <rect
                        x={trimLeft}
                        y={gapY - 6}
                        width={rollWidthMm - trimLeft - trimRight}
                        height="42"
                        rx="10"
                        fill="#0284c7"
                        fillOpacity="0.9"
                        stroke="#38bdf8"
                        strokeWidth="3"
                      />
                      <text
                        x={rollWidthMm / 2}
                        y={gapY + 20}
                        fill="#ffffff"
                        fontSize="15"
                        fontWeight="900"
                        fontFamily="sans-serif"
                        textAnchor="middle"
                      >
                        ➕ ВІДПУСТІТЬ ДЛЯ ВКЛИНЕННЯ НОВОЇ СМУГИ МІЖ №
                        {strip.index} ТА №{strip.index + 1}
                      </text>
                    </g>
                  );
                }

                if (!dragState) {
                  return (
                    <g
                      key={`gap-btn-${sIdx}`}
                      className="cursor-pointer group"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInsertStrip(strip.index, 'after');
                      }}
                    >
                      <line
                        x1={trimLeft}
                        y1={gapY + STRIP_GAP / 2}
                        x2={rollWidthMm - trimRight}
                        y2={gapY + STRIP_GAP / 2}
                        stroke="#334155"
                        strokeWidth="1"
                        strokeDasharray="4 4"
                      />
                      <rect
                        x={rollWidthMm / 2 - 140}
                        y={gapY + STRIP_GAP / 2 - 12}
                        width="280"
                        height="24"
                        rx="12"
                        fill="#0f172a"
                        stroke="#334155"
                        strokeWidth="1"
                      />
                      <text
                        x={rollWidthMm / 2}
                        y={gapY + STRIP_GAP / 2 + 4}
                        fill="#94a3b8"
                        fontSize="11"
                        fontWeight="bold"
                        textAnchor="middle"
                        className="pointer-events-none"
                      >
                        ➕ Вставити смугу між №{strip.index} та №
                        {strip.index + 1}
                      </text>
                    </g>
                  );
                }

                return null;
              })()}
          </g>
        );
      })}

      {canEditLayout &&
        strips.length > 0 &&
        hoveredInsertGapIndex === strips.length &&
        (() => {
          const lastStrip = strips[strips.length - 1];
          const endY = lastStrip.schematicY + lastStrip.schematicHeight + 6;
          return (
            <g className="pointer-events-none animate-pulse">
              <rect
                x={trimLeft}
                y={endY}
                width={rollWidthMm - trimLeft - trimRight}
                height="40"
                rx="10"
                fill="#0284c7"
                fillOpacity="0.9"
                stroke="#38bdf8"
                strokeWidth="3"
              />
              <text
                x={rollWidthMm / 2}
                y={endY + 25}
                fill="#ffffff"
                fontSize="15"
                fontWeight="900"
                fontFamily="sans-serif"
                textAnchor="middle"
              >
                ➕ ВІДПУСТІТЬ, ЩОБ ДОДАТИ СМУГУ В КІНЦІ РУЛОНУ
              </text>
            </g>
          );
        })()}

      {drawingRect && (
        <rect
          x={Math.min(drawingRect.startX, drawingRect.currX)}
          y={Math.min(drawingRect.startY, drawingRect.currY)}
          width={Math.abs(drawingRect.currX - drawingRect.startX)}
          height={Math.abs(drawingRect.currY - drawingRect.startY)}
          fill="#ef4444"
          fillOpacity="0.45"
          stroke="#ffffff"
          strokeWidth="2.5"
          strokeDasharray="5 3"
        />
      )}

      {dragState &&
        (() => {
          const isSwap = Boolean(hoveredSwapTarget);
          const isInsertGap = hoveredInsertGapIndex !== null;
          const hasHover = Boolean(activeHoverStripInfo);
          const fits = activeHoverStripInfo?.fits;

          let bgColor = '#0284c7';
          let statusText = `#${getPrimaryOrderNumber(dragState.task)}`;
          let subStatus = `Різ: ${dragState.pieceW} × ${dragState.pieceH} мм`;

          if (isInsertGap) {
            bgColor = '#0284c7';
            statusText = `➕ НОВИЙ РЯД (СМУГА №${hoveredInsertGapIndex + 1})`;
            subStatus = `Відпустіть для створення окремої смуги`;
          } else if (isSwap && hoveredSwapTarget) {
            bgColor = '#d97706';
            statusText = `⇄ ЗАМІНА З #${getPrimaryOrderNumber(hoveredSwapTarget.piece.task)}`;
            subStatus = `Поміняти місцями (${dragState.pieceW}×${dragState.pieceH} мм)`;
          } else if (hasHover && activeHoverStripInfo) {
            if (fits) {
              bgColor = '#059669';
              statusText = `✓ ВМІЩАЄТЬСЯ (+${activeHoverStripInfo.remainingAfterDrop} мм)`;
              subStatus = `Різ: ${dragState.pieceW}×${dragState.pieceH} мм (${activeHoverStripInfo.zoneName})`;
            } else {
              bgColor = '#dc2626';
              statusText = `🚫 НЕ ВЛАЗИТЬ (дефіцит: -${activeHoverStripInfo.deficit} мм)`;
              subStatus = `Різ: ${dragState.pieceW}×${dragState.pieceH} мм (${activeHoverStripInfo.zoneName})`;
            }
          }

          const orderedW = dragState.task.orderWidthMm || dragState.pieceW;
          const orderedH = dragState.task.orderHeightMm || dragState.pieceH;
          const phantomHeight = 155;

          return (
            <g
              transform={`translate(${
                dragState.currentSvgX - dragState.pieceW / 2
              }, ${dragState.currentSvgY - phantomHeight / 2})`}
              className="pointer-events-none select-none"
              opacity="0.88"
            >
              <rect
                width={dragState.pieceW}
                height={phantomHeight}
                rx="12"
                fill={bgColor}
                stroke="#ffffff"
                strokeWidth={isInsertGap ? '4' : '3'}
                strokeDasharray={isInsertGap ? '8 4' : 'none'}
              />
              <text
                x={dragState.pieceW / 2}
                y="32"
                fill="#ffffff"
                fontSize="20"
                fontWeight="900"
                fontFamily="monospace"
                textAnchor="middle"
              >
                {statusText}
              </text>
              <text
                x={dragState.pieceW / 2}
                y="70"
                fill="#fef08a"
                fontSize="22"
                fontWeight="bold"
                fontFamily="monospace"
                textAnchor="middle"
              >
                Виріб: {orderedW} × {orderedH} мм
              </text>
              <text
                x={dragState.pieceW / 2}
                y="112"
                fill="#ffffff"
                fontSize="36"
                fontWeight="900"
                fontFamily="monospace"
                textAnchor="middle"
              >
                ✂️ {dragState.pieceW} × {dragState.pieceH} мм
              </text>
              <text
                x={dragState.pieceW / 2}
                y="138"
                fill="#f1f5f9"
                fontSize="15"
                fontWeight="bold"
                textAnchor="middle"
              >
                {subStatus}
              </text>
            </g>
          );
        })()}
    </svg>
  );
};