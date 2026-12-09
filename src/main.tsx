import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './index.css';
import { ensureSettings } from './db/repo';
import { requestPersistentStorage } from './db/db';
import { rescheduleAlarms, startAlarmScheduler } from './notifications/service';
import { setupAutoSync } from './sync/supabase';

async function bootstrap() {
  // Garante configurações iniciais (jornada 8h48, R$ 3.200, divisor 220, 50%, adiantamento 40%).
  await ensureSettings();
  void requestPersistentStorage();

  if ('serviceWorker' in navigator && !import.meta.env.DEV) {
    registerSW({ immediate: true });
  }

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

  startAlarmScheduler();
  void rescheduleAlarms().catch(() => undefined);
  setupAutoSync();
}

void bootstrap();
