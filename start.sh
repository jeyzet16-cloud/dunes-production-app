#!/bin/bash
AUTH_KEY="tskey-auth-k6LhyQRs2p11CNTRL-tFwGjWpLvtLnRa9u9G2LtLsxE7wpzbjVW"
SERVER_IP="100.88.188.121"
SERVICE_URL="http://${SERVER_IP}/SmallCompany/hs/dunes_api/v1/orders"

echo "=================================================="
echo "   🚀 ДЮНЕС: Безпечний запуск зв'язку та системи"
echo "=================================================="

# 1. Зупинка старих процесів інтерфейсу
echo "🧹 Зупинка процесів веб-сервера..."
pkill -f "vite" 2>/dev/null || true
pkill -f "socat" 2>/dev/null || true

# 2. Перевірка або підняття служби Tailscale
if ! tailscale status > /dev/null 2>&1; then
    echo "🌐 Ініціалізація служби Tailscale..."
    sudo mkdir -p /var/run/tailscale /var/lib/tailscale
    sudo tailscaled --state=/var/lib/tailscale/tailscaled.state --socket=/var/run/tailscale/tailscaled.sock > /tmp/tailscaled.log 2>&1 &
    
    for i in {1..5}; do
        if [ -S /var/run/tailscale/tailscaled.sock ]; then
            break
        fi
        sleep 1
    done

    echo "🔑 Авторизація в мережі Tailscale..."
    sudo tailscale up --authkey="$AUTH_KEY" --accept-routes > /dev/null 2>&1
else
    echo "⚡ Мережа Tailscale активна."
fi

# 3. Перевірка доступності сервера 1С
echo "📡 З'єднання з сервером 1С (${SERVER_IP})..."
tailscale ping -c 2 "${SERVER_IP}" > /dev/null 2>&1

# 4. Резервний socat-міст для порту 8080
socat TCP-LISTEN:8080,fork,reuseaddr EXEC:"tailscale nc ${SERVER_IP} 80" > /dev/null 2>&1 &

# 5. Перевірка життєдіяльності бази 1С (з автоочікуванням прогріву бази)
echo "⏳ Підключення до 1С (${SERVICE_URL})..."
HTTP_STATUS=""
for attempt in {1..6}; do
    HTTP_STATUS=$(curl -s -o /dev/null -w "%{http_code}" -X GET --connect-timeout 5 -m 15 -u Office1:1 "${SERVICE_URL}")
    if [ "$HTTP_STATUS" = "200" ]; then
        break
    fi
    echo "   ...база прогрівається або оновлюється (спроба ${attempt}/6, код: ${HTTP_STATUS}), чекаємо 3 сек..."
    sleep 3
done

if [ "$HTTP_STATUS" = "200" ]; then
    echo "✅ Зв'язок з 1C ПІДТВЕРДЖЕНО (HTTP 200 OK)! База активна."
    echo "💻 Запуск сервера розробки Vite..."
    echo "=================================================="
    npm run dev
else
    echo "❌ ПОМИЛКА ЗВ'ЯЗКУ: Сервер 1С не відповів кодом 200 (останній код: ${HTTP_STATUS})"
    exit 1
fi