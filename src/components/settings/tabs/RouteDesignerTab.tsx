import React, { useState, useEffect, useMemo } from 'react';
import type {
  TechnologySettings,
  ProductionRoute,
  RouteStepConfig,
  RouteStepType,
  CatalogGroup,
  CatalogItem,
  CuttingTableConfig,
} from '../../../types/domain';
import { getDepartments } from '../../../utils/authManager';
import { saveTechnologySettingsToBas } from '../../../utils/fabricParser';

interface RouteDesignerTabProps {
  settings: TechnologySettings;
  catalogGroups: CatalogGroup[];
  catalogItems: CatalogItem[];
  onUpdateSettings: (updater: (prev: TechnologySettings) => TechnologySettings) => void;
}

export const RouteDesignerTab: React.FC<RouteDesignerTabProps> = ({
  settings,
  catalogGroups,
  catalogItems,
  onUpdateSettings,
}) => {
  const departments = useMemo(() => getDepartments(), []);
  const [selectedDeptId, setSelectedDeptId] = useState<string>(
    () => departments[0]?.id || 'dept-roller'
  );

  const [activeRouteId, setActiveRouteId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [showProductSelector, setShowProductSelector] = useState(false);
  const [activeStepMaterialsId, setActiveStepMaterialsId] = useState<string | null>(null);
  const [expandedFolderIds, setExpandedFolderIds] = useState<Record<string, boolean>>({});

  const toggleFolderExpanded = (id: string) => {
    setExpandedFolderIds((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  interface RouteGroupNode extends CatalogGroup {
    children: RouteGroupNode[];
  }

  const folderTree = useMemo<RouteGroupNode[]>(() => {
    const map = new Map<string, RouteGroupNode>();
    const roots: RouteGroupNode[] = [];

    catalogGroups.forEach((g) => {
      map.set(g.id, { ...g, children: [] });
    });

    catalogGroups.forEach((g) => {
      const node = map.get(g.id)!;
      if (g.parent_id && map.has(g.parent_id)) {
        map.get(g.parent_id)!.children.push(node);
      } else {
        roots.push(node);
      }
    });

    return roots;
  }, [catalogGroups]);

  const deptWorkstations = useMemo(() => {
    return (settings.cuttingTables || []).filter((t) => t.isActive !== false);
  }, [settings.cuttingTables]);

  const deptRoutes = useMemo(() => {
    return (settings.routes || []).filter((r) => r.departmentId === selectedDeptId);
  }, [settings.routes, selectedDeptId]);

  useEffect(() => {
    if (deptRoutes.length > 0 && !deptRoutes.some((r) => r.id === activeRouteId)) {
      setActiveRouteId(deptRoutes[0].id);
    } else if (deptRoutes.length === 0) {
      setActiveRouteId(null);
    }
  }, [selectedDeptId, deptRoutes, activeRouteId]);

  const activeRoute = deptRoutes.find((r) => r.id === activeRouteId) || null;

  // Автоматичне визначення типу операції та режиму старту етапу напряму з обраних Робочих Столів
  const deriveStepPropsFromTables = (
    poolIds: string[],
    isRepairRoute?: boolean,
    stepNumber?: number,
    allSteps?: RouteStepConfig[]
  ): Partial<RouteStepConfig> => {
    const selectedTables = deptWorkstations.filter((w) => poolIds.includes(w.id));
    if (selectedTables.length === 0) return {};

    const has2D = selectedTables.some((t) => t.is2dCutting);
    const hasZebra = selectedTables.some((t) => t.is2dCutting && t.isZebraTable);
    const hasPlisse = selectedTables.some((t) => t.is2dCutting && t.isPlisse2dTable);
    const has1DProfile = selectedTables.some((t) => t.is1dProfileCutting);
    const has1DRoll = selectedTables.some((t) => t.is1dRollCutting);
    const hasIntermediate = selectedTables.some((t) => t.isIntermediateTable);
    const hasRepair = selectedTables.some((t) => t.acceptsRepairDisassembly);
    const hasAssembly = selectedTables.some((t) => t.isAssemblyTable);
    const hasPack = selectedTables.some((t) => t.hasPackaging);

    let operationType: RouteStepType = 'assembly';
    if (isRepairRoute && hasRepair && !has2D && !has1DProfile && !has1DRoll) {
      operationType = 'repair_disassembly';
    } else if (has2D) {
      operationType = 'material_consuming';
    } else if (has1DProfile) {
      operationType = 'profile_1d';
    } else if (has1DRoll) {
      operationType = 'roll_1d';
    } else if (hasIntermediate) {
      operationType = 'labor_only';
    } else if (hasAssembly) {
      operationType = 'assembly';
    } else if (hasPack) {
      operationType = 'packaging';
    } else if (hasRepair) {
      operationType = 'labor_only';
    }

    const primaryTable: CuttingTableConfig | undefined = selectedTables[0];

    // Якщо на столі обрано "Паралельна збірка" — етап стартує паралельно без очікування;
    // якщо "Послідовна збірка" або "Проміжний етап" — автоматично вмикає Воронку попередніх етапів
    const isParallelByTable =
      hasAssembly && !has2D && !has1DProfile && !has1DRoll
        ? primaryTable?.assemblyMode === 'parallel'
        : hasIntermediate
        ? false
        : undefined;

    const prevSteps = (allSteps || []).filter((s) => s.stepNumber < (stepNumber || 1));
    const autoParallelPatch: Partial<RouteStepConfig> = {};
    if (isParallelByTable === true) {
      autoParallelPatch.isParallel = true;
      autoParallelPatch.dependsOnStepIds = [];
    } else if (isParallelByTable === false && prevSteps.length > 0) {
      autoParallelPatch.isParallel = false;
      autoParallelPatch.dependsOnStepIds = [prevSteps[prevSteps.length - 1].id];
    }

    return {
      operationType,
      isZebra: hasZebra,
      heightMarginMm:
        primaryTable?.heightMarginMm ??
        (hasPlisse ? 350 : hasZebra ? 200 : settings.defaultHeightMarginMm ?? 150),
      widthMarginMm: primaryTable?.widthMarginMm ?? settings.defaultWidthMarginMm ?? 0,
      allowRotation: Boolean(primaryTable?.allowRotation),
      cutting1dAlgorithm: primaryTable?.cutting1dAlgorithm || 'optimal',
      acceptsRepairDisassembly: Boolean(isRepairRoute && hasRepair),
      hasPackaging: hasPack,
      packagingMode: primaryTable?.packagingMode || 'standard',
      standardPackagingMarginMm: primaryTable?.standardPackagingMarginMm ?? 100,
      ...autoParallelPatch,
    };
  };

  const normalizeStepsOrder = (steps: RouteStepConfig[]): RouteStepConfig[] => {
    return steps.map((s, idx) => ({
      ...s,
      stepNumber: idx + 1,
      isDraftInitiator:
        idx === 0 || Boolean(s.isParallel && (!s.dependsOnStepIds || s.dependsOnStepIds.length === 0)),
      isFinalStep: idx === steps.length - 1,
    }));
  };

  const handleCreateRoute = () => {
    const newRouteId = `route-${Date.now()}`;
    const defaultWs = deptWorkstations[0]?.id || 'table-1';
    const derived = deriveStepPropsFromTables([defaultWs], false);
    const newRoute: ProductionRoute = {
      id: newRouteId,
      name: `Маршрут ${deptRoutes.length + 1}`,
      departmentId: selectedDeptId,
      folderIds: [],
      itemIds: [],
      isActive: true,
      isRepairRoute: false,
      steps: [
        {
          id: `step-${Date.now()}-1`,
          stepNumber: 1,
          name: 'Етап 1',
          statusName: 'Етап 1',
          operationType: derived.operationType || 'material_consuming',
          workstationId: defaultWs,
          workstationIds: [defaultWs],
          operatorRole: 'cutter_2d',
          isParallel: true,
          dependsOnStepIds: [],
          isDraftInitiator: true,
          isFinalStep: true,
          consumedFolderIds: [],
          consumedItemIds: [],
          ...derived,
        },
      ],
    };

    onUpdateSettings((prev) => ({
      ...prev,
      routes: [...(prev.routes || []), newRoute],
    }));
    setActiveRouteId(newRouteId);
  };

  const updateActiveRoute = (updater: (prev: ProductionRoute) => ProductionRoute) => {
    if (!activeRoute) return;
    onUpdateSettings((prev) => ({
      ...prev,
      routes: (prev.routes || []).map((r) => (r.id === activeRoute.id ? updater(r) : r)),
    }));
  };

  const handleDeleteRoute = (routeId: string) => {
    if (confirm('Видалити цей технологічний маршрут?')) {
      onUpdateSettings((prev) => ({
        ...prev,
        routes: (prev.routes || []).filter((r) => r.id !== routeId),
      }));
    }
  };

  const handleAddStep = () => {
    if (!activeRoute) return;
    const nextNumber = activeRoute.steps.length + 1;
    const defaultWs = deptWorkstations[0]?.id || 'table-1';
    const derived = deriveStepPropsFromTables([defaultWs], activeRoute.isRepairRoute);

    const newStep: RouteStepConfig = {
      id: `step-${Date.now()}-${nextNumber}`,
      stepNumber: nextNumber,
      name: `Етап ${nextNumber}`,
      statusName: `Етап ${nextNumber}`,
      operationType: derived.operationType || 'assembly',
      workstationId: defaultWs,
      workstationIds: [defaultWs],
      isParallel: false,
      dependsOnStepIds: nextNumber > 1 ? [activeRoute.steps[nextNumber - 2].id] : [],
      isDraftInitiator: false,
      isFinalStep: true,
      consumedFolderIds: [],
      consumedItemIds: [],
      ...derived,
    };

    updateActiveRoute((prev) => ({
      ...prev,
      steps: normalizeStepsOrder([...prev.steps, newStep]),
    }));
  };

  const handleUpdateStep = (stepId: string, patch: Partial<RouteStepConfig>) => {
    updateActiveRoute((prev) => ({
      ...prev,
      steps: prev.steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)),
    }));
  };

  const handleToggleStepWorkstation = (step: RouteStepConfig, wsId: string) => {
    const currentPool =
      step.workstationIds && step.workstationIds.length > 0
        ? step.workstationIds
        : [step.workstationId];

    const exists = currentPool.includes(wsId);
    let nextPool = exists ? currentPool.filter((id) => id !== wsId) : [...currentPool, wsId];
    if (nextPool.length === 0) {
      nextPool = [wsId];
    }

    const derived = deriveStepPropsFromTables(
      nextPool,
      activeRoute?.isRepairRoute,
      step.stepNumber,
      activeRoute?.steps
    );

    handleUpdateStep(step.id, {
      workstationId: nextPool[0],
      workstationIds: nextPool,
      ...derived,
    });
  };

  const handleDeleteStep = (stepId: string) => {
    if (!activeRoute) return;
    if (activeRoute.steps.length <= 1) {
      alert('У маршруті має залишатися хоча б один етап!');
      return;
    }
    updateActiveRoute((route) => {
      const filtered = route.steps
        .filter((s) => s.id !== stepId)
        .map((s) => ({
          ...s,
          dependsOnStepIds: (s.dependsOnStepIds || []).filter((id) => id !== stepId),
        }));
      return { ...route, steps: normalizeStepsOrder(filtered) };
    });
  };

  const handleToggleRouteProductFolder = (folderId: string) => {
    if (!activeRoute) return;
    const isFolderSelected = activeRoute.folderIds.includes(folderId);
    const itemsInThisFolder = catalogItems
      .filter((it) => it.group_id === folderId)
      .map((it) => it.id);

    updateActiveRoute((r) => ({
      ...r,
      folderIds: isFolderSelected
        ? r.folderIds.filter((id) => id !== folderId)
        : [...r.folderIds, folderId],
      itemIds: isFolderSelected
        ? r.itemIds.filter((id) => !itemsInThisFolder.includes(id))
        : r.itemIds,
    }));
  };

  const handleToggleRouteProductItem = (itemId: string, folderId: string) => {
    if (!activeRoute) return;
    updateActiveRoute((r) => {
      const isItemActive = r.itemIds.includes(itemId);
      const nextItems = isItemActive
        ? r.itemIds.filter((id) => id !== itemId)
        : [...r.itemIds, itemId];
      const nextFolders = r.folderIds.includes(folderId) ? r.folderIds : [...r.folderIds, folderId];
      return { ...r, folderIds: nextFolders, itemIds: nextItems };
    });
  };

  const handleToggleStepMaterialFolder = (stepId: string, folderId: string) => {
    if (!activeRoute) return;
    const targetStep = activeRoute.steps.find((s) => s.id === stepId);
    if (!targetStep) return;

    const currentFolders = targetStep.consumedFolderIds || [];
    const isSelected = currentFolders.includes(folderId);
    const itemsInFolder = catalogItems.filter((it) => it.group_id === folderId).map((it) => it.id);

    const nextFolders = isSelected
      ? currentFolders.filter((id) => id !== folderId)
      : [...currentFolders, folderId];
    const nextItems = isSelected
      ? (targetStep.consumedItemIds || []).filter((id) => !itemsInFolder.includes(id))
      : targetStep.consumedItemIds || [];

    handleUpdateStep(stepId, { consumedFolderIds: nextFolders, consumedItemIds: nextItems });
  };

  const handleToggleStepMaterialItem = (stepId: string, itemId: string, folderId: string) => {
    if (!activeRoute) return;
    const targetStep = activeRoute.steps.find((s) => s.id === stepId);
    if (!targetStep) return;

    const currentItems = targetStep.consumedItemIds || [];
    const currentFolders = targetStep.consumedFolderIds || [];

    const isItemActive = currentItems.includes(itemId);
    const nextItems = isItemActive
      ? currentItems.filter((id) => id !== itemId)
      : [...currentItems, itemId];
    const nextFolders = currentFolders.includes(folderId)
      ? currentFolders
      : [...currentFolders, folderId];

    handleUpdateStep(stepId, { consumedFolderIds: nextFolders, consumedItemIds: nextItems });
  };

  const handleSaveAllToBas = async () => {
    setIsSaving(true);
    try {
      await saveTechnologySettingsToBas(settings);
      alert('✅ Конфігурацію технологічних маршрутів та робочих столів успішно збережено в BAS!');
    } catch (err: any) {
      alert(`Помилка запису в BAS: ${err.message || err}`);
    } finally {
      setIsSaving(false);
    }
  };

  const renderTreeFolder = (
    node: RouteGroupNode,
    level = 0,
    selectedFolders: string[],
    selectedItems: string[],
    onToggleF: (fId: string) => void,
    onToggleI: (iId: string, fId: string) => void
  ): React.ReactNode => {
    const isFolderSelected = selectedFolders.includes(node.id);
    const folderItems = catalogItems.filter((it) => it.group_id === node.id);
    const selectedFolderItems = folderItems.filter((it) => selectedItems.includes(it.id));
    const isExpanded = Boolean(expandedFolderIds[node.id]);
    const hasChildren = node.children.length > 0;

    return (
      <div key={node.id} className="space-y-1">
        <div
          style={{ paddingLeft: `${level * 20 + 8}px` }}
          className={`flex items-center justify-between p-2 rounded-xl border transition-all ${
            isFolderSelected
              ? 'bg-slate-900 border-amber-500/70 shadow-sm'
              : 'bg-slate-950/70 border-slate-800/80 hover:bg-slate-900/40'
          }`}
        >
          <div className="flex items-center gap-2">
            {hasChildren || folderItems.length > 0 ? (
              <button
                type="button"
                onClick={() => toggleFolderExpanded(node.id)}
                className="w-5 h-5 flex items-center justify-center text-slate-400 hover:text-white rounded bg-slate-900 text-[10px] font-mono cursor-pointer"
              >
                {isExpanded ? '▼' : '▶'}
              </button>
            ) : (
              <span className="w-5 text-center text-slate-600 text-xs">•</span>
            )}

            <input
              type="checkbox"
              checked={isFolderSelected}
              onChange={() => onToggleF(node.id)}
              className="w-4 h-4 rounded bg-slate-900 border-slate-700 text-amber-500 focus:ring-0 cursor-pointer"
            />

            <span
              onClick={() => (hasChildren || folderItems.length > 0) && toggleFolderExpanded(node.id)}
              className={`text-xs font-bold cursor-pointer ${
                isFolderSelected ? 'text-amber-300' : 'text-slate-300'
              }`}
            >
              📁 {node.name}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {selectedFolderItems.length > 0 && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-950 border border-sky-800 text-sky-300 font-bold">
                Обрано: {selectedFolderItems.length} з {folderItems.length}
              </span>
            )}
            {folderItems.length > 0 && (
              <span className="text-[10px] font-mono text-slate-500">{folderItems.length} поз.</span>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="space-y-1">
            {folderItems.length > 0 && (
              <div
                style={{ paddingLeft: `${(level + 1) * 20 + 8}px` }}
                className="py-1 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2"
              >
                {folderItems.map((it) => {
                  const isItemChecked =
                    selectedItems.includes(it.id) ||
                    (isFolderSelected && selectedFolderItems.length === 0);

                  return (
                    <div
                      key={it.id}
                      onClick={() => onToggleI(it.id, node.id)}
                      className={`p-2 rounded-lg border text-xs cursor-pointer transition-all flex items-center gap-2 ${
                        isItemChecked
                          ? 'bg-slate-900 border-amber-500/70 text-white'
                          : 'bg-slate-950/60 border-slate-800 text-slate-400'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isItemChecked}
                        onChange={() => {}}
                        className="w-3.5 h-3.5 rounded bg-slate-950 border-slate-700 text-amber-500 focus:ring-0 cursor-pointer"
                      />
                      <span className="truncate">{it.name}</span>
                    </div>
                  );
                })}
              </div>
            )}

            {node.children.map((child) =>
              renderTreeFolder(
                child,
                level + 1,
                selectedFolders,
                selectedItems,
                onToggleF,
                onToggleI
              )
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6 select-none">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-6">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-800 pb-5">
          <div>
            <h2 className="text-lg font-black text-white flex items-center gap-2">
              <span>🔀</span> Конструктор технологічних маршрутів (Послідовність Столів)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              На кожному етапі достатньо обрати стіл та папки номенклатури BAS — виробничі модулі підтягуються зі столу автоматично.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800">
              <span className="text-xs text-slate-400 font-semibold">Цех:</span>
              <select
                value={selectedDeptId}
                onChange={(e) => setSelectedDeptId(e.target.value)}
                className="bg-slate-900 text-sky-400 font-bold text-xs focus:outline-none cursor-pointer"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={handleSaveAllToBas}
              disabled={isSaving}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center gap-1.5 cursor-pointer"
            >
              <span>{isSaving ? '⏳' : '💾'}</span>
              <span>{isSaving ? 'Збереження...' : 'Зберегти маршрути в BAS'}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 bg-slate-950/70 p-3 rounded-2xl border border-slate-800">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 max-w-3xl">
            {deptRoutes.length === 0 ? (
              <span className="text-xs text-slate-500 italic py-1">
                Для цього цеху ще не створено жодного маршруту.
              </span>
            ) : (
              deptRoutes.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setActiveRouteId(r.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer border flex items-center gap-1.5 ${
                    r.id === activeRouteId
                      ? 'bg-amber-500/20 border-amber-500 text-amber-300 shadow-md'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {r.isRepairRoute && <span>🛠️</span>}
                  <span>
                    {r.name} ({r.steps.length} кроків)
                  </span>
                </button>
              ))
            )}
          </div>

          <button
            type="button"
            onClick={handleCreateRoute}
            className="px-3.5 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-bold transition-all shadow-md shrink-0 flex items-center gap-1 cursor-pointer"
          >
            <span>+</span>
            <span>Новий маршрут</span>
          </button>
        </div>

        {activeRoute && (
          <div className="bg-slate-950 p-5 rounded-2xl border border-slate-800 space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-slate-900/80 p-4 rounded-xl border border-slate-800">
              <div className="flex-1 flex flex-wrap items-center gap-4">
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400 block font-bold uppercase">
                    Назва маршруту:
                  </label>
                  <input
                    type="text"
                    value={activeRoute.name}
                    onChange={(e) => updateActiveRoute((r) => ({ ...r, name: e.target.value }))}
                    className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white font-bold w-64 focus:border-amber-500 focus:outline-none"
                    placeholder="Наприклад: Ролети / День-Ніч / Ремонт..."
                  />
                </div>

                <label
                  className={`mt-4 flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs cursor-pointer transition-all ${
                    activeRoute.isRepairRoute
                      ? 'bg-amber-950/80 border-amber-500 text-amber-300 font-black'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(activeRoute.isRepairRoute)}
                    onChange={(e) => {
                      const isRep = e.target.checked;
                      updateActiveRoute((r) => ({
                        ...r,
                        isRepairRoute: isRep,
                      }));
                    }}
                    className="w-4 h-4 rounded text-amber-500 bg-slate-900 border-slate-700 cursor-pointer"
                  />
                  <span>🛠️ Це маршрут Ремонту / Сервісу</span>
                </label>
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowProductSelector(!showProductSelector);
                    setActiveStepMaterialsId(null);
                  }}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 cursor-pointer ${
                    showProductSelector
                      ? 'bg-amber-500 border-amber-400 text-slate-950 font-black'
                      : 'border-sky-600/60 bg-sky-950/40 hover:bg-sky-900/50 text-sky-300'
                  }`}
                >
                  <span>📦</span>
                  <span>
                    Прив&apos;язана продукція ({activeRoute.folderIds.length} папок /{' '}
                    {activeRoute.itemIds.length} товарів)
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleDeleteRoute(activeRoute.id)}
                  className="px-3 py-2 bg-red-950/60 hover:bg-red-900 text-red-300 border border-red-800 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  Видалити
                </button>
              </div>
            </div>

            {showProductSelector && (
              <div className="p-4 bg-slate-900 border border-sky-500/50 rounded-2xl space-y-4">
                <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                  <span className="text-xs font-bold text-white">
                    Відмітьте категорії готової продукції (або папку «Ремонт») у дереві BAS для цього маршруту:
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowProductSelector(false)}
                    className="text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    ✕ Згорнути
                  </button>
                </div>

                <div className="space-y-1 max-h-80 overflow-y-auto pr-1">
                  {folderTree.map((rootNode) =>
                    renderTreeFolder(
                      rootNode,
                      0,
                      activeRoute.folderIds,
                      activeRoute.itemIds,
                      handleToggleRouteProductFolder,
                      handleToggleRouteProductItem
                    )
                  )}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Послідовність етапів маршруту ({activeRoute.steps.length}):
                </span>

                <button
                  type="button"
                  onClick={handleAddStep}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                >
                  <span>+</span>
                  <span>Додати етап у маршрут</span>
                </button>
              </div>

              <div className="space-y-4">
                {activeRoute.steps.map((step, stepIdx) => {
                  const previousSteps = activeRoute.steps.filter(
                    (s) => s.stepNumber < step.stepNumber
                  );
                  const isFirst = stepIdx === 0;
                  const isLast = stepIdx === activeRoute.steps.length - 1;
                  const isSingle = activeRoute.steps.length === 1;
                  const isPickingMaterials = activeStepMaterialsId === step.id;

                  const consumedFolders = step.consumedFolderIds || [];
                  const consumedItems = step.consumedItemIds || [];
                  const selectedPoolIds =
                    step.workstationIds && step.workstationIds.length > 0
                      ? step.workstationIds
                      : [step.workstationId];

                  return (
                    <div
                      key={step.id}
                      className={`p-4 rounded-2xl border transition-all space-y-3.5 ${
                        isLast
                          ? 'bg-slate-900 border-emerald-500/70 shadow-lg'
                          : isFirst
                          ? 'bg-slate-900 border-amber-500/80 shadow-lg'
                          : 'bg-slate-900 border-slate-800'
                      }`}
                    >
                      {/* РЯДОК 1: Номер, Назва етапу, Статус та Видалити */}
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <span
                            className={`w-7 h-7 rounded-xl font-mono font-black text-xs flex items-center justify-center border ${
                              isLast
                                ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                : isFirst
                                ? 'bg-amber-500 text-slate-950 border-amber-400'
                                : 'bg-slate-950 text-slate-300 border-slate-800'
                            }`}
                          >
                            #{step.stepNumber}
                          </span>

                          <input
                            type="text"
                            value={step.name}
                            onChange={(e) =>
                              handleUpdateStep(step.id, {
                                name: e.target.value,
                                statusName: e.target.value,
                              })
                            }
                            className="bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5 text-xs text-white font-bold w-56 focus:border-amber-500 focus:outline-none"
                            placeholder="Назва етапу..."
                          />

                          <div className="flex items-center gap-1.5 bg-slate-950 px-2.5 py-1.5 rounded-xl border border-slate-800 text-xs">
                            <span className="text-slate-400">Статус:</span>
                            <input
                              type="text"
                              value={step.statusName ?? ''}
                              onChange={(e) =>
                                handleUpdateStep(step.id, { statusName: e.target.value })
                              }
                              placeholder={step.name}
                              className="bg-slate-900 border border-slate-700 rounded-lg px-2 py-0.5 text-xs text-amber-300 font-mono font-bold focus:outline-none w-36"
                            />
                          </div>

                          <span
                            className={`px-2.5 py-1 rounded-xl text-[11px] font-bold border ${
                              isSingle
                                ? 'bg-emerald-950/80 border-emerald-500/60 text-emerald-300'
                                : isLast
                                ? 'bg-emerald-950/80 border-emerald-500/60 text-emerald-300'
                                : isFirst
                                ? 'bg-amber-950/80 border-amber-500/60 text-amber-300'
                                : 'bg-slate-950 border-slate-800 text-slate-400'
                            }`}
                          >
                            {isSingle
                              ? '🟢 Старт + 🏁 Завершальний етап'
                              : isFirst
                              ? '🟢 Стартовий етап'
                              : isLast
                              ? '🏁 Завершальний етап (передає Диспетчеру)'
                              : '⚙️ Проміжний етап'}
                          </span>
                        </div>

                        {activeRoute.steps.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleDeleteStep(step.id)}
                            className="px-3 py-1.5 bg-rose-950/80 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/50 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1"
                          >
                            <span>🗑️</span>
                            <span>Видалити етап</span>
                          </button>
                        )}
                      </div>

                      {/* РЯДОК 2: ВИБІР РОБОЧОГО СТОЛУ (модулі підтягуються зі столу автоматично) */}
                      <div className="bg-slate-950/90 p-3.5 rounded-xl border border-slate-800 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-slate-300 font-bold">
                            🏢 Оберіть робочий стіл етапу (активні модулі столу підключаться автоматично):
                          </span>
                          {selectedPoolIds.length > 1 && (
                            <span className="text-[11px] font-mono text-emerald-400 bg-emerald-950/60 border border-emerald-800 px-2 py-0.5 rounded-lg">
                              🔗 Здвоєний пул ({selectedPoolIds.length} столи)
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {deptWorkstations.map((ws) => {
                            const isSelected = selectedPoolIds.includes(ws.id);
                            const tags: string[] = [];
                            if (ws.is2dCutting) {
                              tags.push(
                                ws.isPlisse2dTable
                                  ? '🪗 2D Плісе'
                                  : ws.isZebraTable
                                  ? '✂️ 2D ДН'
                                  : '✂️ 2D'
                              );
                            }
                            if (ws.is1dProfileCutting) tags.push('📐 1D-Профіль');
                            if (ws.is1dRollCutting) tags.push('🎞️ 1D-Рулони');
                            if (ws.isIntermediateTable) tags.push('⚙️ Проміжний');
                            if (ws.acceptsRepairDisassembly) tags.push('🔧 Ремонт');
                            if (ws.isAssemblyTable) {
                              tags.push(
                                ws.assemblyMode === 'parallel'
                                  ? '🛠️ Збірка (Паралельна)'
                                  : '🛠️ Збірка (Послідовна)'
                              );
                            }
                            if (ws.hasPackaging) tags.push('📦 Пакування');

                            return (
                              <button
                                key={ws.id}
                                type="button"
                                onClick={() => handleToggleStepWorkstation(step, ws.id)}
                                className={`px-3 py-2 rounded-xl font-bold border transition-all cursor-pointer flex items-center gap-2 ${
                                  isSelected
                                    ? 'bg-sky-600/30 border-sky-400 text-white shadow-md'
                                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                <span className="text-sky-300">{isSelected ? '✓' : '+'}</span>
                                <span>{ws.name}</span>
                                {tags.length > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-950/90 text-[10px] text-amber-300 font-mono">
                                    {tags.join(' • ')}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* РЯДОК 3: ПРИВ'ЯЗКА НОМЕНКЛАТУРИ ЕТАПУ З ДЕРЕВА BAS */}
                      <div className="bg-slate-950/70 p-3 rounded-xl border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="text-amber-400">📦</span>
                          <span className="text-slate-300 font-semibold">
                            Номенклатура етапу (сировина / комплектуючі з BAS, що йдуть на цей стіл):
                          </span>
                          <span className="font-mono text-sky-300 font-bold">
                            {consumedFolders.length} папок / {consumedItems.length} поз.
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveStepMaterialsId(isPickingMaterials ? null : step.id);
                            setShowProductSelector(false);
                          }}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer ${
                            isPickingMaterials
                              ? 'bg-amber-500 text-slate-950 border-amber-400'
                              : 'bg-slate-900 text-sky-300 border-slate-700 hover:border-sky-500'
                          }`}
                        >
                          {isPickingMaterials ? '✕ Закрити вибір' : "🔍 Прив'язати з дерева BAS"}
                        </button>
                      </div>

                      {isPickingMaterials && (
                        <div className="p-3.5 bg-slate-950 border border-amber-500/50 rounded-xl space-y-3">
                          <div className="flex justify-between items-center text-xs border-b border-slate-800 pb-1.5">
                            <span className="text-amber-300 font-bold">
                              Оберіть номенклатуру (тканини, профіль або комплектуючі) для етапу «{step.name}»:
                            </span>
                          </div>

                          <div className="space-y-1 max-h-64 overflow-y-auto pr-1">
                            {folderTree.map((rootNode) =>
                              renderTreeFolder(
                                rootNode,
                                0,
                                consumedFolders,
                                consumedItems,
                                (fId) => handleToggleStepMaterialFolder(step.id, fId),
                                (iId, fId) => handleToggleStepMaterialItem(step.id, iId, fId)
                              )
                            )}
                          </div>
                        </div>
                      )}

                      {/* РЯДОК 4: Черговість запуску етапу (Паралельний старт або Воронка) */}
                      <div className="p-2.5 bg-slate-950/80 rounded-xl border border-slate-850 text-xs flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-4">
                          <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                            <input
                              type="radio"
                              name={`parallel_${step.id}`}
                              checked={step.isParallel}
                              onChange={() =>
                                handleUpdateStep(step.id, {
                                  isParallel: true,
                                  dependsOnStepIds: [],
                                })
                              }
                              className="text-amber-500 focus:ring-0"
                            />
                            <span>🟢 Паралельний старт (одразу після запуску пачки)</span>
                          </label>

                          {previousSteps.length > 0 && (
                            <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                              <input
                                type="radio"
                                name={`parallel_${step.id}`}
                                checked={!step.isParallel}
                                onChange={() =>
                                  handleUpdateStep(step.id, {
                                    isParallel: false,
                                    dependsOnStepIds:
                                      step.dependsOnStepIds.length > 0
                                        ? step.dependsOnStepIds
                                        : [previousSteps[previousSteps.length - 1].id],
                                  })
                                }
                                className="text-amber-500 focus:ring-0"
                              />
                              <span>
                                ⏳ Чекає завершення попередніх етапів («Воронка»):
                              </span>
                            </label>
                          )}
                        </div>

                        {!step.isParallel && previousSteps.length > 0 && (
                          <div className="flex items-center gap-2">
                            {previousSteps.map((prev) => {
                              const isDep = step.dependsOnStepIds.includes(prev.id);
                              return (
                                <button
                                  key={prev.id}
                                  type="button"
                                  onClick={() => {
                                    const nextDeps = isDep
                                      ? step.dependsOnStepIds.filter((id) => id !== prev.id)
                                      : [...step.dependsOnStepIds, prev.id];
                                    handleUpdateStep(step.id, { dependsOnStepIds: nextDeps });
                                  }}
                                  className={`px-2.5 py-1 rounded-lg font-mono text-[11px] font-bold border transition-colors cursor-pointer ${
                                    isDep
                                      ? 'bg-amber-600 text-white border-amber-500'
                                      : 'bg-slate-900 text-slate-400 border-slate-800'
                                  }`}
                                >
                                  #{prev.stepNumber} {prev.name}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
