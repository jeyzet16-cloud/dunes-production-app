import React, { useState, useEffect } from 'react';
import type { AuthSession } from '../../types/auth';
import { loginWithPin, syncStaffAndDepartmentsFromBas } from '../../utils/authManager';

interface PinLoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLoginSuccess: (session: AuthSession) => void;
}

export const PinLoginModal: React.FC<PinLoginModalProps> = ({
  isOpen,
  onClose,
  onLoginSuccess,
}) => {
  // Внутрішній стан набраних цифр та помилки
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSyncingStaff, setIsSyncingStaff] = useState(false);

  // 1. Очищення поля вводу та синхронізація актуальних PIN-кодів із BAS при відкритті
  useEffect(() => {
    if (isOpen) {
      setPin('');
      setError(null);
      setIsSyncingStaff(true);
      syncStaffAndDepartmentsFromBas().finally(() => {
        setIsSyncingStaff(false);
      });
    }
  }, [isOpen]);

  // 2. Безпечне закриття з повним скиданням стану
  const handleClose = () => {
    setPin('');
    setError(null);
    onClose();
  };

  const verifyPin = (pinToTest: string) => {
    const session = loginWithPin(pinToTest);
    if (session) {
      onLoginSuccess(session);
      handleClose();
    } else {
      setError('Невірний PIN-код працівника!');
      setPin('');
    }
  };

  const handleDigit = (digit: string) => {
    if (pin.length < 4) {
      const nextPin = pin + digit;
      setPin(nextPin);
      setError(null);
      if (nextPin.length === 4) {
        verifyPin(nextPin);
      }
    }
  };

  const handleBackspace = () => {
    setPin((prev) => prev.slice(0, -1));
    setError(null);
  };

  // 3. Підтримка фізичної клавіатури комп'ютера (0-9, Backspace, Esc)
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        handleDigit(e.key);
      } else if (e.key === 'Backspace') {
        handleBackspace();
      } else if (e.key === 'Escape') {
        handleClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, pin]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4 select-none animate-fadeIn">
      <div className="bg-slate-900 border-2 border-sky-500/80 rounded-3xl max-w-sm w-full p-6 shadow-2xl flex flex-col items-center space-y-6">
        <div className="text-center">
          <div className="w-14 h-14 bg-sky-500/20 border border-sky-500/40 rounded-2xl flex items-center justify-center mx-auto text-2xl mb-2">
            🔐
          </div>
          <h3 className="text-xl font-black text-white">Вхід за PIN-кодом</h3>
          <p className="text-xs text-slate-400 mt-0.5">
            {isSyncingStaff ? '⏳ Оновлення списку персоналу з BAS...' : 'Введіть ваш 4-значний робочий код'}
          </p>
        </div>

        {/* Відображення 4 крапок PIN */}
        <div className="flex gap-3 justify-center">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className={`w-4 h-4 rounded-full border-2 transition-all ${
                pin.length > idx
                  ? 'bg-sky-400 border-sky-300 scale-110 shadow-lg shadow-sky-500/50'
                  : 'bg-slate-950 border-slate-700'
              }`}
            />
          ))}
        </div>

        {error && (
          <p className="text-xs font-bold text-red-400 bg-red-950/60 border border-red-800 px-3 py-1 rounded-xl animate-shake">
            {error}
          </p>
        )}

        {/* Сенсорна цифрова клавіатура */}
        <div className="grid grid-cols-3 gap-2.5 w-full max-w-[240px]">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => handleDigit(digit)}
              className="h-14 bg-slate-800 hover:bg-slate-750 active:bg-sky-600 text-white font-black text-xl rounded-2xl border border-slate-700 active:scale-95 transition-all shadow-md cursor-pointer"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            onClick={handleBackspace}
            className="h-14 bg-slate-950 hover:bg-slate-800 text-amber-400 font-black text-sm rounded-2xl border border-slate-800 active:scale-95 transition-all cursor-pointer"
          >
            ⌫
          </button>
          <button
            type="button"
            onClick={() => handleDigit('0')}
            className="h-14 bg-slate-800 hover:bg-slate-750 active:bg-sky-600 text-white font-black text-xl rounded-2xl border border-slate-700 active:scale-95 transition-all shadow-md cursor-pointer"
          >
            0
          </button>
          <button
            type="button"
            onClick={handleClose}
            className="h-14 bg-slate-950 hover:bg-slate-800 text-slate-400 font-bold text-xs rounded-2xl border border-slate-800 cursor-pointer"
          >
            Скасувати
          </button>
        </div>

        {/* Підказка тестових PIN-кодів */}
        <div className="w-full border-t border-slate-800 pt-3 text-[11px] text-slate-500 space-y-1">
          <span className="block font-bold text-slate-400">Швидкі тестові PIN-коди:</span>
          <div className="flex flex-wrap gap-1.5 font-mono">
            <span className="bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800 text-amber-300">Адміністратор: 9999</span>
            <span className="bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">Диспетчер: 0000</span>
            <span className="bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">Розкрійник: 1111</span>
            <span className="bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">Пила: 2222</span>
            <span className="bg-slate-950 px-1.5 py-0.5 rounded border border-slate-800">Збірка: 3333</span>
          </div>
        </div>
      </div>
    </div>
  );
};