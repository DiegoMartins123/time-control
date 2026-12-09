/**
 * Hooks reativos: qualquer gravação no IndexedDB atualiza automaticamente as telas
 * (dexie-react-hooks / liveQuery) — indicadores recalculados após cada registro.
 */
import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { indexOverrides } from '../domain/calendar';
import { createDefaultSettings } from '../domain/defaults';
import { computeMonth, type LedgerContext, type MonthResult } from '../domain/bank';
import type { MonthKey, Settings } from '../domain/types';
import { monthOf, todayISO } from '../domain/time';

/** Data de hoje, atualizada automaticamente na virada do dia. */
export function useToday(): string {
  const [today, setToday] = useState(todayISO());
  useEffect(() => {
    const t = setInterval(() => setToday(todayISO()), 30_000);
    return () => clearInterval(t);
  }, []);
  return today;
}

/** Relógio (atualiza a cada segundo) para a tela de ponto. */
export function useClock(): Date {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function useSettings(): Settings | undefined {
  return useLiveQuery(async () => (await db.settings.get('default')) ?? createDefaultSettings(), []);
}

/** Contexto completo do banco de horas (somente leitura, reativo). */
export function useLedger(): LedgerContext | undefined {
  const today = useToday();
  return useLiveQuery(async () => {
    const [settings, entries, overrides, movements, closings] = await Promise.all([
      db.settings.get('default'),
      db.entries.toArray(),
      db.overrides.toArray(),
      db.movements.toArray(),
      db.closings.toArray(),
    ]);
    return {
      settings: settings ?? createDefaultSettings(today),
      today,
      entries: new Map(entries.filter((e) => !e.deleted).map((e) => [e.date, e])),
      overrides: indexOverrides(overrides),
      movements: movements.filter((m) => !m.deleted),
      closings: new Map(closings.filter((c) => !c.deleted).map((c) => [c.month, c])),
    } satisfies LedgerContext;
  }, [today]);
}

export function useMonth(ctx: LedgerContext | undefined, month: MonthKey): MonthResult | undefined {
  return useMemo(() => (ctx ? computeMonth(month, ctx) : undefined), [ctx, month]);
}

export function useCurrentMonthState(): [MonthKey, (m: MonthKey) => void] {
  const today = useToday();
  return useState<MonthKey>(monthOf(today));
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}
