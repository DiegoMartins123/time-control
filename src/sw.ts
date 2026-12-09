/// <reference lib="webworker" />
/**
 * Service Worker do TIME CONTROL:
 *  - Cache offline do app (precache Workbox) → funciona sem internet.
 *  - Clique na notificação abre/foca o app na tela de ponto.
 *  - Periodic Background Sync: verifica alarmes vencidos mesmo com o app fechado (quando suportado).
 */
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { registerRoute, NavigationRoute } from 'workbox-routing';
import { db } from './db/db';
import { alarmMessage, dueAlarms } from './notifications/alarms';
import { todayISO, uuid, nowISO } from './domain/time';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
try {
  registerRoute(new NavigationRoute(createHandlerBoundToURL('index.html')));
} catch { /* dev */ }

self.addEventListener('install', () => void self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data?.url as string) ?? './#/ponto';
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of all) {
        if ('focus' in c) {
          await (c as WindowClient).focus();
          (c as WindowClient).postMessage({ type: 'navigate', hash: '#/ponto' });
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});

async function checkAlarms() {
  const settings = await db.settings.get('default');
  if (!settings?.alarms.enabled) return;
  const now = new Date();
  const today = todayISO(now);
  const [overrides, todayEntry, logs] = await Promise.all([
    db.overrides.toArray(),
    db.entries.where('date').equals(today).first(),
    db.notifications.where('date').equals(today).toArray(),
  ]);
  const due = dueAlarms({ now, settings, overrides: overrides.filter((o) => !o.deleted), todayEntry, sentKeys: new Set(logs.map((l) => l.key)) });
  for (const s of due) {
    try {
      await db.notifications.add({
        id: uuid(), updatedAt: nowISO(), key: `${s.date}|${s.kind}`, date: s.date, kind: s.kind,
        scheduledFor: s.time, firedAt: nowISO(), channel: 'sw',
      });
    } catch {
      continue; // já notificado
    }
    const msg = alarmMessage(s);
    await self.registration.showNotification(msg.title, {
      body: msg.body, tag: `tc-alarm-${s.date}-${s.kind}`, icon: './icons/icon-192.png', data: { url: './#/ponto' },
    });
  }
}

self.addEventListener('periodicsync', (event: Event) => {
  const e = event as ExtendableEvent & { tag: string };
  if (e.tag === 'tc-alarms') e.waitUntil(checkAlarms());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'check-alarms') event.waitUntil(checkAlarms());
});
