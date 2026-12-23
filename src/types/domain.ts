export type UserRole = 'dispatcher' | 'cutter' | 'cutter_1d' | 'assembler';

export type WorkstationType = 'fabric_2d' | 'profile_1d' | 'assembly' | 'qc_packing' | 'combined';

export type LaunchScope = 'all' | 'fabric_only' | 'profile_only' | 'defer_deficit';
export type DeviationApprovalType = 'auto' | 'requires_dispatcher';

export interface WorkstationConfig {
  id: string;
  name: string;
  type: WorkstationType;
  allowedCategories: ('fabric' | 'profile' | 'hardware' | 'other')[];
  isActive: boolean;
}

export interface OrderMaterialChangeRequest {
  id?: string;
  itemId?: string;
  oldItemId?: string;
  newItemId?: string;
  oldGroupId?: string;
  newGroupId?: string;
  isFabric?: boolean;
  oldMaterial?: string;
  newMaterial?: string;
  mode?: 'full' | 'partial' | 'split_approved' | 'recut_full';
  quantity?: number;
  manager?: string;
  reason?: string;
  date?: string;
}

export interface BufferedCutPiece {
  taskId: string;
  orderNumber: string;
  customerOrderNumber?: string;
  customerName?: string;
  productName: string;
  widthMm: number;
  heightMm: number;
  originalStripIndex: number;
  originalX: number;
  bufferedAt: string;
}

export type PackagingMode = 'fixed' | 'standard' | 'custom';

export type TablePackagingRuleType =
  | 'standard_variant'     // Стандартний варіант (працівник сам обирає варіант і кількість, напр. 6 видів пакування механізмів)
  | 'by_size_per_curtain'  // Під розмір кожної штори + запас мм (напр. рукав ПЕ в пог.м на кожну штору)
  | 'by_size_per_order'    // Під габарит пачки / макс. ширину + запас мм (напр. спільний тубус / гофрокартон у пог.м)
  | 'fixed_per_curtain';   // Фіксована норма на 1 штору (напр. стрейч-граната, скотч, заглушки)

export interface TablePackagingRuleItem {
  itemId: string;
  name: string;
  unit: string;
  ruleType: TablePackagingRuleType;
  marginMm?: number;           // Індивідуальний запас довжини для м.п. (напр. +150 або +200 мм на рукав)
  fixedQtyPerCurtain?: number; // Норма витрати на 1 штору (для fixed_per_curtain)
  defaultQty?: number;         // Кількість за замовчуванням при виборі стандартного варіанта
}

export interface ProductPackagingDimension {
  orderNumber?: string;
  productName: string;
  widthMm: number;
  heightMm?: number;
  quantity: number;
}

export interface FixedPackagingItem {
  itemId: string;
  name: string;
  quantity: number;
  unit: string;
}

export interface ConsumedPackagingItem {
  materialId?: string;
  materialName: string;
  quantity: number;
  unit: string;
}

export type CuttingActionType =
  | 'mark_defect'
  | 'swap_reorder'
  | 'send_to_buffer'
  | 'cancel_item'
  | 'roll_shortage';

export interface CuttingDeviationReason {
  id: string;
  name: string;
  approvalType: DeviationApprovalType;
  targetAction?: CuttingActionType;
  defaultMeters?: number;
  isActive: boolean;
}

export interface ComponentSpecificationItem {
  id?: string;
  itemId?: string;
  groupId?: string;
  group?: string;
  material: string;
  variant?: string;
  unitQuantity: number;
  totalQuantity: number;
  quantity?: number;
  detailsCount?: number;
  unit: string;
  category?: 'fabric' | 'profile' | 'hardware' | 'other';
}

export type OrderComponent = ComponentSpecificationItem;

export interface SpecificationSnapshot {
  snapshotHash: string;
  createdAt: string;
  items: ComponentSpecificationItem[];
}

export type WorkstationStatus = 'pending' | 'waiting_disassembly' | 'in_progress' | 'ready' | 'waiting_stock';
export type AssemblyFlowStatus = 'blocked' | 'ready' | 'in_assembly' | 'assembled';

export interface ProductItem {
  id: string;
  itemId?: string;
  groupId?: string;
  groupName?: string;
  category?: string;
  specification?: string;
  specComment?: string;
  name: string;
  variant: string;
  quantity: number;
  fabricStatus?: WorkstationStatus;
  profileStatus?: WorkstationStatus;
  assemblyStatus?: AssemblyFlowStatus;
  specAttributes?: Array<{ name: string; value: string | number }>;
  characteristicParams?: Record<string, string | number>;
  components: ComponentSpecificationItem[];
}

export type OrderProduct = ProductItem;

export type RepairComponentAction = 'none' | 'client_trim' | 'replace_stock';

export interface RepairComponentDecision {
  id: string;
  itemId?: string;
  material: string;
  variant?: string;
  category: 'fabric' | 'profile' | 'hardware';
  action: RepairComponentAction;
  widthMm?: number;
  heightMm?: number;
  lengthMm?: number;
  quantity: number;
  unit: string;
  replacementItemId?: string;
  replacementName?: string;
}

export interface RepairRevisionPayload {
  fabricAction: 'none' | 'client_trim' | 'replace_roll';
  profileAction: 'none' | 'client_trim' | 'replace_stock';
  cutWidthMm: number;
  cutHeightMm: number;
  tubeLengthMm?: number;
  barLengthMm?: number;
  selectedFabricName?: string;
  selectedFabricItemId?: string;
  masterComment?: string;
  componentDecisions?: RepairComponentDecision[];
}

export interface OrderChatMessage {
  id: string;
  orderId?: string;
  orderNumber?: string;
  clientName?: string;
  sender: string;
  role: UserRole | 'manager';
  message: string;
  timestamp: string;
}

export type PauseReasonCategory =
  | 'no_fabric'
  | 'no_components'
  | 'defect'
  | 'size_clarification'
  | 'other';

export interface PauseDetails {
  reasonCategory: PauseReasonCategory;
  comment: string;
  pausedAt: string;
  pausedBy: string;
}

export interface StockCheckResult {
  materialName: string;
  materialCategory: 'fabric' | 'profile' | 'hardware' | 'other';
  requiredTotal: number;
  productionStock: number;
  mainStock: number;
  storageStocks: Record<string, number>;
  unit: string;
  isDeficitInProduction: boolean;
  isAbsoluteDeficit: boolean;
  requiresRollSplit: boolean;
}

export interface FabricCutTaskItem {
  id: string;
  orderId: string;
  orderNumber: string;
  customerOrderNumber?: string;
  customerName?: string;
  customerRefNumber?: string;
  productName: string;
  fabricName: string;
  folderId?: string;
  cutWidthMm: number;
  cutHeightMm: number;
  orderWidthMm: number;
  orderHeightMm: number;
  isRotated90: boolean;
  isCut: boolean;
  isUrgent: boolean;
  queueRank?: number;
  allowRotation?: boolean;
  plisseFoldsCount?: number;
  plisseExactFolds?: number;
  plisseStepMm?: number;
  curtainKey?: string;
  curtainNumber?: number;
  productId?: string;
  productItemId?: string;
  productGroupId?: string;
}

export interface GroupCuttingRule {
  groupId: string;
  tableId?: string;
  isZebra: boolean;
  heightMarginMm: number;
  widthMarginMm: number;
  defaultRollWidthMm?: number;
  selectedItemIds?: string[];
  allowRotation?: boolean;
}

export type RouteStepType =
  | 'material_consuming'
  | 'repair_disassembly'
  | 'labor_only'
  | 'profile_1d'
  | 'roll_1d'
  | 'assembly'
  | 'packaging';

export type Cutting1DAlgorithm = 'optimal' | 'linear';

export interface RouteStepConfig {
  id: string;
  stepNumber: number;
  name: string;
  statusName?: string;
  operationType: RouteStepType;
  workstationId: string;
  workstationIds?: string[];
  operatorRole?: string;
  isParallel: boolean;
  dependsOnStepIds: string[];
  isDraftInitiator?: boolean;
  consumedFolderIds?: string[];
  consumedItemIds?: string[];
  isFinalStep?: boolean;
  acceptsRepairDisassembly?: boolean;
  isIntermediateClientTrim?: boolean;
  heightMarginMm?: number;
  widthMarginMm?: number;
  isZebra?: boolean;
  allowRotation?: boolean;
  cutting1dAlgorithm?: Cutting1DAlgorithm;
  hasPackaging?: boolean;
  packagingMode?: PackagingMode;
  packagingFolderId?: string;
  standardPackagingMarginMm?: number;
  fixedPackagingItems?: FixedPackagingItem[];
}

export interface ProductionRoute {
  id: string;
  name: string;
  departmentId: string;
  folderIds: string[];
  itemIds: string[];
  steps: RouteStepConfig[];
  isActive: boolean;
  isRepairRoute?: boolean;
}

export interface OrderStepExecution {
  stepId: string;
  stepNumber: number;
  name: string;
  workstationId: string;
  operationType: RouteStepType;
  status: 'blocked' | 'pending' | 'in_progress' | 'ready';
  completedAt?: string;
  completedBy?: string;
}

export interface RollStockItem {
  seriesId: string;
  seriesName: string;
  widthMm: number;
  warehouse: string;
  quantity: number;
  unit: string;
}

export interface WarehouseDocumentItem {
  material: string;
  variant?: string;
  series?: string;
  quantity: number;
  unit: string;
  width_mm?: number;
}

export interface WarehouseReceiptDoc {
  id: string;
  number: string;
  date: string;
  supplier: string;
  warehouse: string;
  items: WarehouseDocumentItem[];
}

export interface WarehousePurchaseOrderDoc {
  id: string;
  number: string;
  date: string;
  supplier: string;
  status: string;
  items: WarehouseDocumentItem[];
}

export interface WarehouseDocumentsResponse {
  receipts: WarehouseReceiptDoc[];
  purchase_orders: WarehousePurchaseOrderDoc[];
}

export interface GroupedMaterialStock {
  itemId: string;
  materialName: string;
  variantId?: string;
  variantName?: string;
  category: 'fabric' | 'profile' | 'hardware';
  totalProductionStock: number;
  totalMainStock: number;
  unit: string;
  rolls: RollStockItem[];
}

export type DeficitControlMode = 'all' | 'selected_only' | 'exclude_selected';

export interface DeficitControlConfig {
  mode: DeficitControlMode;
  folderIds: string[];
  itemIds: string[];
}

export interface TechnologySettings {
  productionWarehouse: string;
  finishedGoodsWarehouse?: string;
  cuttingTables: CuttingTableConfig[];
  deviationReasons?: CuttingDeviationReason[];
  fabricGroupIds: string[];
  repairGroupIds?: string[];
  groupRules: Record<string, GroupCuttingRule>;
  defaultHeightMarginMm: number;
  defaultWidthMarginMm: number;
  edgeTrimMm: number;
  maxHeightDifferenceMm: number;
  minRemnantWidthMm: number;
  maxRemnantWidthMm: number;
  minRemnantLengthMm: number;
  sawBladeThicknessMm: number;
  maxDefectExtensionMm?: number;
  routes?: ProductionRoute[];
  deficitControl?: DeficitControlConfig;
}

export interface CatalogGroup {
  id: string;
  name: string;
  parent_id?: string | null;
  path?: string;
}

export interface CatalogItemVariant {
  id: string;
  name: string;
}

export interface CatalogItemAttribute {
  name: string;
  value: string;
}

export interface CatalogItem {
  id: string;
  name: string;
  code?: string;
  group_id: string;
  unit?: string;
  category?: string;
  roll_width_mm?: number;
  length_mm?: number;
  width_mm?: number;
  height_mm?: number;
  additional_attributes?: CatalogItemAttribute[];
  variants?: CatalogItemVariant[];
}

export interface CatalogResponse {
  groups: CatalogGroup[];
  items: CatalogItem[];
}

export interface StockItem {
  id: string;
  name: string;
  productionStock: number;
  mainStock: number;
  storageStocks: Record<string, number>;
  minBufferQty: number;
  unit: string;
  category?: 'fabric' | 'profile' | 'hardware' | 'other';
  rollWidth?: number;
  rolls?: RollStockItem[];
}

export interface CutterLiveDefect {
  id: string;
  stripIndex: number;
  absoluteYMm?: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  reason: string;
  isFullWidth?: boolean;
  strategy?: 'bypass' | 'extend' | 'defect_strip';
}

export interface CutterLiveBatchItem {
  taskId: string;
  orderId: string;
  orderNumber: string;
  productName: string;
  qty: number;
}

export interface RollOverflowOrderInfo {
  orderId: string;
  orderNumber: string;
  customerName?: string;
  totalPiecesCount: number;
  fittingPiecesCount: number;
  overflowPiecesCount: number;
  overflowTaskIds: string[];
  missingMeters: number;
}

export interface CutterLivePlanRequest {
  tableId: string;
  tableName: string;
  fabricName: string;
  rollStorageKey?: string;
  currentRollId?: string;
  nextRollId?: string;
  orderNumber?: string;
  customerName?: string;
  currentBaseline: number;
  requestedMeters: number;
  fittingMeters?: number;
  overrunMeters: number;
  reason: string;
  comment?: string;
  overflowOrders?: RollOverflowOrderInfo[];
  requestedAt: string;
}

export type CutterTableMode = 'design' | 'locked' | 'paused' | 'revision';

export interface RemnantAuditItem {
  id: string;
  stripIndex: number;
  widthMm: number;
  heightMm: number;
  areaM2: number;
  fabricName: string;
  suggestedCode: string;
  calculatedCategory: 'usable_remnant' | 'scrap';
  masterDecision: 'usable_remnant' | 'scrap';
  masterReason?: string;
  operatorName: string;
  createdAt: string;
}

export interface CutterPartialSplitRequest {
  orderId: string;
  orderNumber: string;
  customerName?: string;
  fabricName: string;
  cutPiecesCount: number;
  totalPiecesCount: number;
  missingMeters: number;
  currentRollId: string;
  nextRollId?: string;
  rollStorageKey?: string;
  fittingMeters?: number;
  overflowTaskIds?: string[];
  requestedAt: string;
}

export interface EscalatedSplitOrderInfo {
  orderId: string;
  orderNumber: string;
  customerName?: string;
  fabricName: string;
  fittingPiecesCount: number;
  totalPiecesCount: number;
  overflowPiecesCount: number;
  overflowTaskIds: string[];
  missingMeters: number;
  currentRollId: string;
  nextRollId?: string;
  rollStorageKey?: string;
  fittingMeters?: number;
  escalatedAt: string;
}

export interface CutterNoticeItem {
  id: string;
  orderId: string;
  orderNumber: string;
  type: 'replace_fabric' | 'recut_full' | 'split_approved';
  title: string;
  message: string;
  targetRollId?: string;
  createdAt: string;
}

export interface CutterLiveState {
  tableId: string;
  activeRollName: string;
  tableMode?: CutterTableMode;
  taskStates: Record<string, { isCut: boolean; isRotated: boolean }>;
  bufferedTaskIds: string[];
  defects: CutterLiveDefect[];
  bufferedPiecesByFabric?: Record<string, BufferedCutPiece[]>;
  defectsByRoll?: Record<string, CutterLiveDefect[]>;
  bufferedPieces?: BufferedCutPiece[];
  bufferedPiecesByRoll?: Record<string, BufferedCutPiece[]>;
  edgeTrimLeftMm: number;
  edgeTrimRightMm: number;
  lastUpdated: string;
  orderRollOverrides?: Record<string, string>;
  taskRollOverrides?: Record<string, string>;
  escalatedSplitOrders?: Record<string, EscalatedSplitOrderInfo>;
  cutterNotices?: CutterNoticeItem[];
  operatorName?: string;
  savedLayouts?: Record<string, SavedStripLayout[]>;
  baselineMeters?: Record<string, number>;
  customTaskOrder?: string[];
  lockedOrderQueueIds?: string[];
  unlockedForRevision?: Record<string, boolean>;
  batchItems?: CutterLiveBatchItem[];
  pendingPlanRequest?: CutterLivePlanRequest | null;
  pendingPartialSplitRequest?: CutterPartialSplitRequest | null;
  pendingRemnantAudits?: RemnantAuditItem[];
}

export interface SavedStripLayout {
  id?: string;
  index: number;
  heightMm: number;
  baseHeightMm?: number;
  zebraAdjustMm?: number;
  yMm: number;
  schematicY: number;
  schematicHeight: number;
  pieces: {
    taskId: string;
    xMm: number;
    widthMm: number;
    heightMm: number;
    baseHeightMm?: number;
    marginReducedMm?: number;
    pocket: 'left' | 'right' | 'full';
  }[];
  remnants: { xMm: number; widthMm: number; label: string }[];
  remnantStartX: number;
  remnantWidthMm: number;
  isFullyCut?: boolean;
  isTechnical?: boolean;
  isTechnicalDefectStrip?: boolean;
}

export interface CuttingActItem {
  taskId: string;
  orderId: string;
  orderNumber: string;
  customerOrderNumber?: string;
  productName: string;
  cutWidthMm: number;
  cutHeightMm: number;
  areaM2: number;
}

export interface CuttingActRemnant {
  id?: string;
  code: string;
  widthMm: number;
  heightMm: number;
  areaM2: number;
}

export interface CuttingActDefect {
  id: string;
  reason: string;
  widthMm: number;
  heightMm: number;
  areaM2: number;
}

export interface CuttingAct {
  id: string;
  tableId: string;
  operatorId?: string;
  operatorName: string;
  fabricName: string;
  rollWidthMm: number;
  seriesId?: string;
  finishedGoodsWarehouse?: string;
  productionWarehouse?: string;
  seriesName?: string;
  totalUnrolledMeters: number;
  totalUnrolledAreaM2: number;
  productsAreaM2: number;
  remnantsAreaM2: number;
  defectsAreaM2: number;
  scrapAreaM2: number;
  wastePercentage: number;
  items: CuttingActItem[];
  remnants: CuttingActRemnant[];
  defects: CuttingActDefect[];
  status: 'pending_review' | 'verified' | 'posted_in_bas';
  createdAt: string;
}

export interface ParsedFabricResult {
  fabricName: string;
  folderId?: string;
  cutWidthM: number;
  cutHeightM: number;
  orderWidthM: number;
  orderHeightM: number;
  displayText: string;
  rollWidthMm?: number;
  matchedItemId?: string;
  allowRotation?: boolean;
}

export type AssemblyTableMode = 'parallel' | 'sequential';

export interface RecutRequestItem {
  id: string;
  orderId: string;
  orderNumber: string;
  customerOrderNumber?: string;
  customerName?: string;
  productId: string;
  productName: string;
  productVariant?: string;
  pieceIndex: number;
  queueRank: number;
  targetStepId: string;
  targetStepName: string;
  targetTableId: string;
  targetType: 'fabric_2d' | 'profile_1d' | 'roll_1d' | 'sub_assembly';
  materialName: string;
  variantName?: string;
  itemId?: string;
  groupId?: string;
  widthMm?: number;
  heightMm?: number;
  lengthMm?: number;
  quantity: number;
  unit: string;
  reason: string;
  blame: 'previous_stage' | 'current_stage';
  requestedBy: string;
  requestedFromTable: string;
  requestedAt: string;
  status: 'pending_recut' | 'completed_recut';
  completedAt?: string;
  completedBy?: string;
}

export type Plisse2DRoundingMode = 'ceil' | 'round' | 'half_up';

export interface Plisse2DFoldRule {
  id: string;
  name: string;
  enabled: boolean;
  pleatSideMm: number; // Глибина 1 грані S в мм (повна складка = S + S)
  roundingMode: Plisse2DRoundingMode;
  materialFolderIds: string[];
  materialItemIds: string[];
  productFolderIds: string[];
  productItemIds: string[];
}

export interface CuttingTableConfig {
  id: string;
  name: string;
  folderIds: string[];
  defaultRollWidthMm: number;
  isActive: boolean;
  is2dCutting?: boolean;
  isZebraTable?: boolean;
  isPlisse2dTable?: boolean;
  plissePleatStepMm?: number;
  plisseRoundingMode?: Plisse2DRoundingMode;
  plisse2dRules?: Plisse2DFoldRule[];
  allowRotation?: boolean;
  heightMarginMm?: number;
  widthMarginMm?: number;
  is1dProfileCutting?: boolean;
  cutting1dAlgorithm?: Cutting1DAlgorithm;
  defaultBarLengthMm?: number;
  sawBladeThicknessMm?: number;
  minRemnantLengthMm?: number;
  is1dRollCutting?: boolean;
  maxStripIncreaseMm?: number;
  maxStripDecreaseMm?: number;
  acceptsRepairDisassembly?: boolean;
  isIntermediateTable?: boolean;
  isAssemblyTable?: boolean;
  assemblyMode?: AssemblyTableMode;
  hasPackaging?: boolean;
  packagingMode?: 'fixed' | 'standard' | 'custom';
  packagingFolderId?: string;
  standardPackagingMarginMm?: number;
  allowUsedPackaging?: boolean;
  packagingRules?: TablePackagingRuleItem[];
  createsInitialDraft?: boolean;
  edgeTrimMm?: number;
  maxHeightDifferenceMm?: number;
  minRemnantWidthMm?: number;
  maxRemnantWidthMm?: number;
  maxDefectExtensionMm?: number;
  maxAutoDeviationMeters?: number;
  queueExecutionMode?: 'optimize' | 'strict_queue';
}

export type ProductionStage =
  | 'cutting_fabric'
  | 'cutting_profile'
  | 'alignment'
  | 'assembly'
  | 'qa'
  | 'packing';

export type StageEventStatus =
  | 'accepted'
  | 'in_progress'
  | 'transferred'
  | 'completed'
  | 'defect'
  | 'paused'
  | 'shortage_fabric';

export interface ProductionStageEventPayload {
  eventId?: string;
  orderId: string;
  orderNumber: string;
  itemId?: string;
  stepId?: string;
  stage: ProductionStage | string;
  status: StageEventStatus;
  operator: string;
  workplace: string;
  quantity?: number;
  reason?: string;
  statusName?: string;
  skipFabric?: boolean;
  repairRevision?: RepairRevisionPayload;
  consumedPackaging?: ConsumedPackagingItem[];
  recutRequest?: RecutRequestItem;
  resolvedRecutId?: string;
}

export interface OrderStageHistoryEvent {
  eventId: string;
  itemId: string;
  stepId?: string;
  stage: string;
  status: string;
  operator: string;
  workplace: string;
  timestamp: string;
  quantity: number;
  reason: string;
}

export interface OrderHistoryResponse {
  orderNumber: string;
  orderDate: string;
  eventsCount: number;
  events: OrderStageHistoryEvent[];
}

export interface OrderUrgencyRequest {
  status: 'none' | 'requested' | 'approved' | 'rejected' | 'cancel_requested';
  requestedBy?: string;
  requestedAt?: string;
  reason?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  resolutionComment?: string;
}

export interface MaterialCoverageInfo {
  totalItems: number;
  inWorkshopItems: number;
  missingItems: number;
  hasPartialStock: boolean;
}

export interface ProductionOrder {
  id: string;
  number: string;
  customerOrderNumber?: string;
  customerName?: string;
  customerRefNumber?: string;
  orderComment?: string;
  date: string;
  isRepair?: boolean;
  hasProductionDoc?: boolean;
  productionDocNumber?: string;
  launchedAt?: string;
  isProductionPosted?: boolean;
  materialChangeRequest?: OrderMaterialChangeRequest;
  isDuplicate?: boolean;
  duplicateOfNumber?: string;
  specMismatchWarning?: boolean;
  pauseDetails?: PauseDetails;
  chatMessages?: OrderChatMessage[];
  sortIndex?: number;
  isUrgent?: boolean;
  urgentReason?: string;
  autoEscalatedAt?: string;
  urgentRequest?: OrderUrgencyRequest;
  progressPercent?: number;
  materialCoverage?: MaterialCoverageInfo;
  status:
    | 'Нове'
    | 'Очікує запуску'
    | 'В роботі'
    | 'В розкрої'
    | 'В збірці'
    | 'Готово'
    | 'На паузі'
    | 'Очікує матеріали'
    | 'На погодженні зміни'
    | string;
  fabricStatus?: WorkstationStatus;
  profileStatus?: WorkstationStatus;
  assemblyStatus?: AssemblyFlowStatus;
  completedStepIds?: string[];
  activeRecuts?: RecutRequestItem[];
  products: ProductItem[];
}