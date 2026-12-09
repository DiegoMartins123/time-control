/**
 * Serviço de notificações — implementação REAL por plataforma:
 *
 *  • Android/iOS nativo (Capacitor): @capacitor/local-notifications agenda os alarmes no sistema
 *    operacional (AlarmManager). Disparam com o app fechado. Os próximos 14 dias são agendados e
 *    o alarme do dia é cancelado quando a saída final é registrada.
 *
 *  • Web/PWA: Notification API + Service Worker (registration.showNotification).
 *    - Agendador em primeiro plano/segundo plano enquanto o processo do navegador estiver vivo.
 *    - Notification Triggers (showTrigger) quando o navegador suporta → dispara com o app fechado.
 *    - Periodic Background Sync (Chrome/Android, PWA instalado) como verificação adicional.
 *    Limitação da plataforma web: sem Triggers, o navegador pode suspender o app fechado; para
 *    alarmes garantidos com o app fechado use o build Android (ver README).
 */
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { db } from '../db/db';
import { logNotification } from '../db/repo';
import { alarmMessage, dueAlarms, upcomingAlarms, type AlarmSlot } from './alarms';
import { todayISO } from '../domain/time';

export const isNative = () => Capacitor.isNativePlatform();

export type PermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

export async function permissionState(): Promise<PermissionState> {
  if (isNative()) {
    const p = await LocalNotifications.checkPermissions();
    return p.display === 'granted' ? 'granted' : p.display === 'denied' ? 'denied' : 'default';
  }
  if (!('Notification' in window)) return 'unsupported';
  return Notification.permission as PermissionState;
}

export async function requestPermission(): Promise<PermissionState> {
  if (isNative()) {
    const p = await LocalNotifications.requestPermissions();
    try {
      // Android 12+: alarmes exatos
      const ex = await LocalNotifications.checkExactNotificationSetting?.();
      if (ex && ex.exact_alarm !== 'granted') await LocalNotifications.changeExactNotificationSetting?.();
    } catch { /* plataforma sem suporte */ }
    return p.display === 'granted' ? 'granted' : 'denied';
  }
  if (!('Notification' in window)) return 'unsupported';
  return (await Notification.requestPermission()) as PermissionState;
}

const supportsTriggers = () => typeof window !== 'undefined' && 'TimestampTrigger' in window;

function nativeId(slot: AlarmSlot): number {
  return Number(slot.date.replace(/-/g, '').slice(2)) * 10 + (slot.kind === 'before' ? 1 : 2);
}

/** (Re)agenda alarmes futuros. Chamado ao abrir o app, ao mudar configurações e ao registrar ponto. */
export async function rescheduleAlarms(): Promise<{ scheduled: number; mode: string }> {
  const settings = await db.settings.get('default');
  if (!settings) return { scheduled: 0, mode: 'none' };
  const overrides = (await db.overrides.toArray()).filter((o) => !o.deleted);
  const today = todayISO();
  const todayEntry = await db.entries.where('date').equals(today).first();
  const hasExitToday = Boolean(todayEntry && !todayEntry.deleted && todayEntry.exit);
  const sent = new Set((await db.notifications.where('date').aboveOrEqual(today).toArray()).map((n) => n.key));

  let slots = upcomingAlarms(new Date(), 14, settings, overrides).filter((s) => !sent.has(`${s.date}|${s.kind}`));
  if (settings.alarms.onlyIfNoExit && hasExitToday) slots = slots.filter((s) => s.date !== today);

  if (isNative()) {
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length) {
      await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
    }
    if (!settings.alarms.enabled || !slots.length) return { scheduled: 0, mode: 'native' };
    await LocalNotifications.schedule({
      notifications: slots.map((s) => ({
        id: nativeId(s),
        ...alarmMessage(s),
        schedule: { at: s.at, allowWhileIdle: true },
        extra: { date: s.date, kind: s.kind },
      })),
    });
    return { scheduled: slots.length, mode: 'native' };
  }

  // Web: Notification Triggers (quando disponível)
  const reg = await navigator.serviceWorker?.getRegistration();
  if (reg && supportsTriggers()) {
    const existing = await reg.getNotifications({ includeTriggered: false } as GetNotificationOptions);
    existing.filter((n) => n.tag.startsWith('tc-alarm-')).forEach((n) => n.close());
    if (settings.alarms.enabled) {
      for (const s of slots) {
        const msg = alarmMessage(s);
        await reg.showNotification(msg.title, {
          body: msg.body, tag: `tc-alarm-${s.date}-${s.kind}`, icon: './icons/icon-192.png', badge: './icons/icon-192.png',
          data: { url: './#/ponto', date: s.date, kind: s.kind },
          // @ts-expect-error API experimental (Notification Triggers)
          showTrigger: new window.TimestampTrigger(s.at.getTime()),
        });
      }
    }
    return { scheduled: slots.length, mode: 'web-triggers' };
  }
  return { scheduled: slots.length, mode: 'web-runtime' };
}

/** Verifica e dispara alarmes vencidos (usado pelo agendador da página). */
export async function checkAndNotify(now = new Date()): Promise<number> {
  const settings = await db.settings.get('default');
  if (!settings?.alarms.enabled || isNative()) return 0;
  if (!('Notification' in window) || Notification.permission !== 'granted') return 0;
  const today = todayISO(now);
  const [overrides, todayEntry, logs] = await Promise.all([
    db.overrides.toArray(),
    db.entries.where('date').equals(today).first(),
    db.notifications.where('date').equals(today).toArray(),
  ]);
  const due = dueAlarms({ now, settings, overrides: overrides.filter((o) => !o.deleted), todayEntry, sentKeys: new Set(logs.map((l) => l.key)) });
  let fired = 0;
  for (const s of due) {
    const fresh = await logNotification({ date: s.date, kind: s.kind, scheduledFor: s.time, firedAt: new Date().toISOString(), channel: 'web' });
    if (!fresh) continue; // já enviada (outra aba / SW)
    const msg = alarmMessage(s);
    const reg = await navigator.serviceWorker?.getRegistration();
    const opts: NotificationOptions = {
      body: msg.body, tag: `tc-alarm-${s.date}-${s.kind}`, icon: './icons/icon-192.png', badge: './icons/icon-192.png',
      data: { url: './#/ponto' }, requireInteraction: true,
    };
    if (reg) await reg.showNotification(msg.title, opts);
    else new Notification(msg.title, opts);
    fired++;
  }
  return fired;
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Inicia o agendador (verificação a cada 20 s + ao voltar ao app). */
export function startAlarmScheduler() {
  if (timer) return;
  const tick = () => void checkAndNotify().catch(() => undefined);
  tick();
  timer = setInterval(tick, 20_000);
  document.addEventListener('visibilitychange', tick);
  void registerPeriodicSync();
  if (isNative()) {
    void LocalNotifications.addListener('localNotificationReceived', (n) => {
      const extra = n.extra as { date?: string; kind?: 'before' | 'after' } | undefined;
      if (extra?.date && extra.kind) {
        void logNotification({ date: extra.date, kind: extra.kind, scheduledFor: '', firedAt: new Date().toISOString(), channel: 'native' });
      }
    });
    void LocalNotifications.addListener('localNotificationActionPerformed', () => {
      window.location.hash = '#/ponto';
    });
  }
}

async function registerPeriodicSync() {
  try {
    const reg = await navigator.serviceWorker?.ready;
    const ps = (reg as ServiceWorkerRegistration & { periodicSync?: { register: (tag: string, o: { minInterval: number }) => Promise<void> } })?.periodicSync;
    if (!ps) return;
    const status = await navigator.permissions.query({ name: 'periodic-background-sync' as PermissionName });
    if (status.state === 'granted') await ps.register('tc-alarms', { minInterval: 15 * 60 * 1000 });
  } catch { /* não suportado */ }
}

export async function sendTestNotification(): Promise<void> {
  const state = await permissionState();
  if (state !== 'granted') throw new Error('Permissão de notificação não concedida.');
  const title = 'TIME CONTROL';
  const body = 'Notificação de teste: alarmes ativos neste dispositivo.';
  if (isNative()) {
    await LocalNotifications.schedule({ notifications: [{ id: 1, title, body, schedule: { at: new Date(Date.now() + 2000) } }] });
    return;
  }
  const reg = await navigator.serviceWorker?.getRegistration();
  if (reg) await reg.showNotification(title, { body, icon: './icons/icon-192.png', tag: 'tc-test' });
  else new Notification(title, { body });
}
