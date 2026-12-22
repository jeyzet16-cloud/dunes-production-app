#!/usr/bin/env bash
set -e

SNAPSHOT_DIR="snapshots"
mkdir -p "$SNAPSHOT_DIR"

# Очищення старих зліпків
rm -f "$SNAPSHOT_DIR"/*.xml

TIMESTAMP=$(date +"%Y-%m-%d_%H-%M-%S")
echo "=== Створення модульних зліпків: $TIMESTAMP ==="

# Базові виключення сміття, бінарників та кешів
COMMON_IGNORE="node_modules/**,.git/**,pgdata/**,backend/pgdata/**,__pycache__/**,dist/**,build/**,.vscode/**,snapshots/**,public/**,*.sql,*.mp4,*.png,*.jpg,*.svg,*.lock,package-lock.json"

# 1. Ядро: API, типи, утиліти, калькулятори розкрою та конфігурація
echo "-> 1/5: Зліпок Core, API, Types & Utils..."
npx -y repomix \
  --output "$SNAPSHOT_DIR/1_core_and_api_${TIMESTAMP}.xml" \
  --style xml \
  --no-file-summary \
  --include "src/api/**,src/types/**,src/utils/**,src/modules/**,src/config.ts" \
  --ignore "$COMMON_IGNORE"

# 2. Робоче місце розкрою (без важкого 2D-канвасу)
echo "-> 2/5: Зліпок Робочого місця Розкрою (Cutter Workspace & Cards)..."
npx -y repomix \
  --output "$SNAPSHOT_DIR/2_cutter_workspace_${TIMESTAMP}.xml" \
  --style xml \
  --no-file-summary \
  --include "src/components/cutter/**" \
  --ignore "$COMMON_IGNORE,src/components/cutter/canvas/**"

# 3. Інтерактивний 2D-канвас та модалки смуг/браку
echo "-> 3/5: Зліпок 2D Канвасу Розкрою (Cutter Canvas)..."
npx -y repomix \
  --output "$SNAPSHOT_DIR/3_cutter_canvas_${TIMESTAMP}.xml" \
  --style xml \
  --no-file-summary \
  --include "src/components/cutter/canvas/**" \
  --ignore "$COMMON_IGNORE"

# 4. Пульт Диспетчера
echo "-> 4/5: Зліпок Робочого місця Диспетчера (Dispatcher)..."
npx -y repomix \
  --output "$SNAPSHOT_DIR/4_dispatcher_${TIMESTAMP}.xml" \
  --style xml \
  --no-file-summary \
  --include "src/components/dispatcher/**" \
  --ignore "$COMMON_IGNORE"

# 5. Усі інші компоненти, адмінка, склад, чат, App.tsx + БУДЬ-ЯКІ НОВІ ПАПКИ/ФАЙЛИ в src/
ALREADY_PACKED="src/api/**,src/types/**,src/utils/**,src/modules/**,src/config.ts,src/components/cutter/**,src/components/dispatcher/**"
echo "-> 5/5: Зліпок Адмінки, Складу, Чату, App.tsx та всіх нових файлів..."
npx -y repomix \
  --output "$SNAPSHOT_DIR/5_admin_warehouse_app_${TIMESTAMP}.xml" \
  --style xml \
  --no-file-summary \
  --include "src/**,index.html,vite.config.ts,tsconfig*.json" \
  --ignore "$COMMON_IGNORE,$ALREADY_PACKED"

# 6. (Опціонально) Модулі 1С/BAS, якщо вони лежать у проєкті
if compgen -G "*.txt" > /dev/null || compgen -G "*.bsl" > /dev/null || [ -d "bas" ]; then
  echo "-> Додатково: Зліпок модулів 1С/BAS..."
  npx -y repomix \
    --output "$SNAPSHOT_DIR/6_bas_modules_${TIMESTAMP}.xml" \
    --style xml \
    --no-file-summary \
    --include "*.txt,*.bsl,bas/**" \
    --ignore "$COMMON_IGNORE"
fi

echo ""
echo "=== Звіт по створених зліпках у $SNAPSHOT_DIR/ ==="
for f in "$SNAPSHOT_DIR"/*_"${TIMESTAMP}".xml; do
  [ -e "$f" ] || continue
  LINES=$(wc -l < "$f")
  SIZE_KB=$(du -k "$f" | cut -f1)
   BASENAME=$(basename "$f")
  if [ "$LINES" -gt 3200 ]; then
    echo "⚠️  $BASENAME: ${LINES} рядків (${SIZE_KB} KB) — УВАГА: файл великий, чат може обрізати!"
  else
    echo "✅ $BASENAME: ${LINES} рядків (${SIZE_KB} KB) — ідеально (не обріжеться)"
  fi
done