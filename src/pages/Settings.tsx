import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell, CloudUpload, Database, Download, KeyRound, LogIn, LogOut, RefreshCw, Save, Smartphone, Upload } from 'lucide-react';
import { Badge, Card, Field, PageHeader, Toggle, cx, useAction } from '../components/ui';
import { useSettings, useToday } from '../lib/hooks';
import { db } from '../db/db';
import { saveSettings } from '../db/repo';
import { formatBRL, formatRate, hourlyRate, overtimeRate } from '../domain/finance';
import { computeWorked } from '../domain/journey';
import { formatDuration, parseDurationInput, WEEKDAY_LONG, WEEKDAY_SHORT } from '../domain/time';
import type { Settings, Weekday } from '../domain/types';
import { exportBackup, importBackup, lastBackupAt, markBackupDone } from '../lib/backup';
import { downloadBlob } from '../lib/share';
import { hashPin, isValidPin, randomSalt, verifyPin } from '../lib/security';
import { isNative, permissionState, requestPermission, rescheduleAlarms, sendTestNotification, type PermissionState } from '../notifications/service';
import { alarmsForDate } from '../notifications/alarms';
import { currentUserEmail, isSyncConfigured, signIn, signOut, signUp, syncNow } from '../sync/supabase';

const DAYS: Weekday[] = [1, 2, 3, 4, 5, 6, 0];

function Section({ id, title, icon, children }: { id: string; title: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <Card title={<span id={id} className="flex items-center gap-2">{icon}{title}</span>}>
      <div className="space-y-3">{children}</div>
    </Card>
  );
}

type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let deferredInstall: BeforeInstallPromptEvent | null = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e as BeforeInstallPromptEvent;
});

export default function SettingsPage() {
  const stored = useSettings();
  const today = useToday();
  const run = useAction();
  const [s, setS] = useState<Settings | null>(null);
  const [daily, setDaily] = useState('');
  const [perm, setPerm] = useState<PermissionState>('default');
  const [pin, setPin] = useState({ current: '', next: '' });
  const [auth, setAuth] = useState({ email: '', password: '' });
  const [user, setUser] = useState<string | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const logs = useLiveQuery(() => db.notifications.orderBy('date').reverse().limit(10).toArray(), []);
  const lastSync = useLiveQuery(async () => (await db.meta.get('lastSyncAt'))?.value as string | undefined, []);

  useEffect(() => {
    if (stored && !s) {
      setS(stored);
      setDaily(formatDuration(stored.schedule.dailyMinutes));
    }
  }, [stored, s]);
  useEffect(() => {
    void permissionState().then(setPerm);
    void currentUserEmail().then(setUser);
    void lastBackupAt().then(setLastBackup);
  }, []);

  if (!s) return null;
  const dirty = JSON.stringify(s) !== JSON.stringify(stored);
  const sch = s.schedule;
  const set = <K extends keyof Settings>(k: K, v: Partial<Settings[K]>) => setS({ ...s, [k]: { ...(s[k] as object), ...v } });

  const save = () =>
    run(async () => {
      const dm = parseDurationInput(daily);
      if (dm == null) throw new Error('Jornada diária inválida (use 8:48 ou 8,8).');
      const next = { ...s, schedule: { ...s.schedule, dailyMinutes: dm } };
      await saveSettings(next);
      setS(next);
      await rescheduleAlarms();
    }, 'Configurações salvas.');

  const fromTimes = computeWorked({ entry: sch.entry, lunchOut: sch.lunchOut, lunchIn: sch.lunchIn, exit: sch.exit });
  const todayAlarms = alarmsForDate(today, s);

  const setPerWeekday = (wd: Weekday, patch: { exit?: string; dailyMinutes?: number }) => {
    const cur = sch.perWeekday[wd] ?? {};
    const merged = { ...cur, ...patch };
    const pw = { ...sch.perWeekday, [wd]: merged };
    set('schedule', { perWeekday: pw });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Configurações"
        subtitle="Todos os parâmetros são editáveis"
        actions={<button className="btn-primary" disabled={!dirty && formatDuration(s.schedule.dailyMinutes) === daily} onClick={save}><Save size={16} /> Salvar</button>}
      />

      <div className="flex flex-wrap gap-2 text-xs">
        {[['jornada', 'Jornada'], ['escala', 'Escala'], ['tolerancia', 'Tolerâncias'], ['financeiro', 'Financeiro'], ['alarmes', 'Alarmes'], ['backup', 'Backup'], ['seguranca', 'Segurança'], ['sync', 'Sincronização'], ['instalar', 'Instalação']].map(([id, l]) => (
          <a key={id} href={`#/configuracoes`} onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }); }} className="rounded-full border border-line px-3 py-1 text-muted hover:text-slate-200">{l}</a>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section id="jornada" title="Jornada">
          <Field label="Nome (aparece nos relatórios)"><input className="input" value={s.userName} onChange={(e) => setS({ ...s, userName: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Entrada"><input type="time" className="input" value={sch.entry} onChange={(e) => set('schedule', { entry: e.target.value })} /></Field>
            <Field label="Saída almoço"><input type="time" className="input" value={sch.lunchOut} onChange={(e) => set('schedule', { lunchOut: e.target.value })} /></Field>
            <Field label="Retorno almoço"><input type="time" className="input" value={sch.lunchIn} onChange={(e) => set('schedule', { lunchIn: e.target.value })} /></Field>
            <Field label="Saída prevista"><input type="time" className="input" value={sch.exit} onChange={(e) => set('schedule', { exit: e.target.value })} /></Field>
          </div>
          <Field label="Jornada diária" hint={<>8,8 horas = 8h48. Pelos horários acima: <strong>{formatDuration(fromTimes.worked)}</strong>{' '}<button className="text-brand-light" onClick={() => setDaily(formatDuration(fromTimes.worked))}>usar</button></>}>
            <input className="input num" value={daily} onChange={(e) => setDaily(e.target.value)} />
          </Field>
          <p className="text-xs text-muted">Intervalo: {formatDuration(Math.max(0, (Number(sch.lunchIn.slice(0, 2)) * 60 + Number(sch.lunchIn.slice(3))) - (Number(sch.lunchOut.slice(0, 2)) * 60 + Number(sch.lunchOut.slice(3)))))}</p>
        </Section>

        <Section id="escala" title="Escala (5x2)">
          <div>
            <span className="label">Dias de trabalho</span>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d) => {
                const on = sch.workDays.includes(d);
                return (
                  <button key={d} onClick={() => set('schedule', { workDays: on ? sch.workDays.filter((x) => x !== d) : [...sch.workDays, d].sort() as Weekday[] })} className={cx('rounded-lg border px-3 py-1.5 text-sm', on ? 'border-brand bg-brand/15 text-brand-light' : 'border-line text-muted')}>{WEEKDAY_SHORT[d]}</button>
                );
              })}
            </div>
          </div>
          <div>
            <span className="label">Horário por dia da semana (opcional)</span>
            <table className="tbl">
              <thead><tr><th>Dia</th><th>Saída prevista</th><th>Jornada</th></tr></thead>
              <tbody>
                {DAYS.filter((d) => sch.workDays.includes(d)).map((d) => (
                  <tr key={d}>
                    <td>{WEEKDAY_LONG[d]}</td>
                    <td><input type="time" className="input py-1" value={sch.perWeekday[d]?.exit ?? sch.exit} onChange={(e) => setPerWeekday(d, { exit: e.target.value })} /></td>
                    <td><input className="input num w-24 py-1" defaultValue={formatDuration(sch.perWeekday[d]?.dailyMinutes ?? sch.dailyMinutes)} onBlur={(e) => { const m = parseDurationInput(e.target.value); if (m) setPerWeekday(d, { dailyMinutes: m }); }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="mt-2 text-xs text-brand-light" onClick={() => set('schedule', { perWeekday: {} })}>Usar a jornada padrão em todos os dias</button>
          </div>
          <Field label="Início do controle" hint="Dias anteriores não geram saldo."><input type="date" className="input" value={sch.startDate} onChange={(e) => set('schedule', { startDate: e.target.value })} /></Field>
          <Toggle checked={sch.countMissingAsAbsence} onChange={(v) => set('schedule', { countMissingAsAbsence: v })} label="Dia útil sem registro conta como falta" hint="Desligado: aparece como pendência sem gerar débito." />
          <p className="text-xs text-muted">Feriados, férias, afastamentos e folgas: <Link to="/calendario" className="text-brand-light">Calendário</Link>.</p>
        </Section>

        <Section id="tolerancia" title="Tolerâncias e arredondamento">
          <p className="text-xs text-muted">Aplicadas somente no cálculo — os horários registrados nunca são alterados.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Por marcação (min)" hint="CLT: 5"><input type="number" min={0} className="input" value={s.tolerance.perMarkMinutes} onChange={(e) => set('tolerance', { perMarkMinutes: Math.max(0, Number(e.target.value)) })} /></Field>
            <Field label="Diária (min)" hint="CLT: 10"><input type="number" min={0} className="input" value={s.tolerance.dailyMinutes} onChange={(e) => set('tolerance', { dailyMinutes: Math.max(0, Number(e.target.value)) })} /></Field>
            <Field label="Arredondamento do saldo">
              <select className="input" value={s.tolerance.rounding} onChange={(e) => set('tolerance', { rounding: e.target.value as Settings['tolerance']['rounding'] })}>
                <option value="none">Sem arredondamento</option>
                <option value="nearest">Mais próximo</option>
                <option value="down">Para baixo</option>
                <option value="up">Para cima</option>
              </select>
            </Field>
            <Field label="Passo (min)"><input type="number" min={1} className="input" value={s.tolerance.roundingStep} onChange={(e) => set('tolerance', { roundingStep: Math.max(1, Number(e.target.value)) })} /></Field>
          </div>
        </Section>

        <Section id="financeiro" title="Financeiro">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Salário bruto (R$)"><input type="number" step="0.01" className="input num" value={s.finance.grossSalary} onChange={(e) => set('finance', { grossSalary: Number(e.target.value) })} /></Field>
            <Field label="Divisor mensal"><input type="number" className="input num" value={s.finance.divisor} onChange={(e) => set('finance', { divisor: Number(e.target.value) })} /></Field>
            <Field label="Adicional hora extra (%)"><input type="number" className="input num" value={s.finance.overtimePercent} onChange={(e) => set('finance', { overtimePercent: Number(e.target.value) })} /></Field>
            <Field label="Adiantamento (%)"><input type="number" className="input num" value={s.finance.advancePercent} onChange={(e) => set('finance', { advancePercent: Number(e.target.value) })} /></Field>
            <Field label="Dia do adiantamento"><input type="number" min={1} max={31} className="input num" value={s.finance.advanceDay} onChange={(e) => set('finance', { advanceDay: Number(e.target.value) })} /></Field>
            <Field label="Dia do pagamento final" hint="0 = último dia do mês"><input type="number" min={0} max={31} className="input num" value={s.finance.paymentDay} onChange={(e) => set('finance', { paymentDay: Number(e.target.value) })} /></Field>
          </div>
          <Toggle checked={s.finance.includeOvertimeInAdvance} onChange={(v) => set('finance', { includeOvertimeInAdvance: v })} label="Incluir horas extras no adiantamento (padrão)" />
          {s.finance.divisor > 0 && (
            <div className="grid grid-cols-2 gap-2 rounded-xl border border-line p-3 text-sm">
              <span className="text-muted">Hora normal</span><span className="num text-right">{formatRate(hourlyRate(s.finance.grossSalary, s.finance.divisor))}</span>
              <span className="text-muted">Hora extra</span><span className="num text-right">{formatRate(overtimeRate(s.finance.grossSalary, s.finance.divisor, s.finance.overtimePercent))}</span>
              <span className="text-muted">Adiantamento-base</span><span className="num text-right">{formatBRL(s.finance.grossSalary * s.finance.advancePercent / 100)}</span>
              <span className="text-muted">Saldo-base final</span><span className="num text-right">{formatBRL(s.finance.grossSalary * (1 - s.finance.advancePercent / 100))}</span>
            </div>
          )}
          <p className="text-xs text-muted">Novas competências usam estes valores; competências já salvas mantêm o histórico.</p>
        </Section>

        <Section id="alarmes" title="Alarmes e notificações" icon={<Bell size={16} />}>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={perm === 'granted' ? 'pos' : perm === 'denied' ? 'neg' : 'warn'}>
              Permissão: {perm === 'granted' ? 'concedida' : perm === 'denied' ? 'negada' : perm === 'unsupported' ? 'não suportado' : 'pendente'}
            </Badge>
            <Badge tone="brand">{isNative() ? 'Android nativo (AlarmManager)' : 'PWA / navegador'}</Badge>
          </div>
          <div className="flex flex-wrap gap-2">
            {perm !== 'granted' && <button className="btn-primary" onClick={() => run(async () => { setPerm(await requestPermission()); await rescheduleAlarms(); })}>Permitir notificações</button>}
            <button className="btn-ghost" onClick={() => run(sendTestNotification, 'Notificação de teste enviada.')}>Testar notificação</button>
          </div>
          {perm === 'denied' && <p className="text-xs text-neg">Notificações bloqueadas. Libere nas configurações do navegador/sistema para este app.</p>}
          <Toggle checked={s.alarms.enabled} onChange={(v) => set('alarms', { enabled: v })} label="Alertas de saída ativos" />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Minutos antes da saída"><input type="number" min={0} className="input" value={s.alarms.beforeMinutes} onChange={(e) => set('alarms', { beforeMinutes: Math.max(0, Number(e.target.value)) })} /></Field>
            <Field label="Minutos depois da saída"><input type="number" min={0} className="input" value={s.alarms.afterMinutes} onChange={(e) => set('alarms', { afterMinutes: Math.max(0, Number(e.target.value)) })} /></Field>
          </div>
          <Toggle checked={s.alarms.onlyIfNoExit} onChange={(v) => set('alarms', { onlyIfNoExit: v })} label="Somente se a saída final não foi registrada" />
          <div>
            <span className="label">Dias com alerta</span>
            <div className="flex flex-wrap gap-1.5">
              {DAYS.map((d) => {
                const on = s.alarms.days.includes(d);
                return <button key={d} onClick={() => set('alarms', { days: on ? s.alarms.days.filter((x) => x !== d) : [...s.alarms.days, d] })} className={cx('rounded-lg border px-3 py-1.5 text-sm', on ? 'border-brand bg-brand/15 text-brand-light' : 'border-line text-muted')}>{WEEKDAY_SHORT[d]}</button>;
              })}
            </div>
          </div>
          <div>
            <span className="label">Horário de saída do alarme por dia (opcional)</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {DAYS.filter((d) => s.alarms.days.includes(d)).map((d) => (
                <label key={d} className="text-xs text-muted">{WEEKDAY_SHORT[d]}
                  <input type="time" className="input mt-1 py-1" value={s.alarms.perWeekdayExit[d] ?? ''} placeholder={sch.exit}
                    onChange={(e) => set('alarms', { perWeekdayExit: { ...s.alarms.perWeekdayExit, [d]: e.target.value || undefined } })} />
                </label>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-muted">Vazio = usa a saída prevista da jornada do dia.</p>
          </div>
          <p className="text-sm">Hoje: {todayAlarms.length ? todayAlarms.map((a) => `${a.kind === 'before' ? '1º' : '2º'} alerta ${a.time}`).join(' · ') : 'sem alertas'}</p>
          {!isNative() && <p className="text-[11px] text-muted">No navegador, os alertas disparam com o app aberto ou em segundo plano. Para alarmes garantidos com o app totalmente fechado, use o app Android (ver README).</p>}
          {logs && logs.length > 0 && (
            <div>
              <span className="label">Histórico de notificações</span>
              <ul className="text-xs text-muted">
                {logs.map((l) => <li key={l.id}>{l.date} · {l.kind === 'before' ? 'antes' : 'depois'} ({l.scheduledFor || '—'}) · {new Date(l.firedAt).toLocaleTimeString('pt-BR')} · {l.channel}</li>)}
              </ul>
            </div>
          )}
        </Section>

        <Section id="backup" title="Backup e exportação" icon={<Database size={16} />}>
          <p className="text-sm text-muted">Último backup: {lastBackup ? new Date(lastBackup).toLocaleString('pt-BR') : 'nunca'}</p>
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" onClick={() => run(async () => {
              const b = await exportBackup();
              downloadBlob(new Blob([JSON.stringify(b, null, 2)], { type: 'application/json' }), `time-control-backup-${today}.json`);
              await markBackupDone();
              setLastBackup(new Date().toISOString());
            }, 'Backup gerado.')}><Download size={16} /> Exportar backup (JSON)</button>
            <label className="btn-ghost cursor-pointer">
              <Upload size={16} /> Restaurar backup
              <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f || !confirm('Restaurar substitui TODOS os dados atuais deste dispositivo. Continuar?')) return;
                void run(async () => {
                  const r = await importBackup(JSON.parse(await f.text()));
                  setS(null);
                  return r;
                }, 'Backup restaurado.');
              }} />
            </label>
          </div>
          <p className="text-xs text-muted">Relatórios mensais em PDF e Excel: <Link to="/fechamento" className="text-brand-light">Fechamento</Link>.</p>
        </Section>

        <Section id="seguranca" title="Segurança" icon={<KeyRound size={16} />}>
          <p className="text-sm text-muted">PIN de 4 a 8 dígitos. Exigido para reabrir fechamentos e, opcionalmente, ao abrir o app.</p>
          {s.security.pinHash && <Field label="PIN atual"><input type="password" inputMode="numeric" className="input" value={pin.current} onChange={(e) => setPin({ ...pin, current: e.target.value })} /></Field>}
          <Field label={s.security.pinHash ? 'Novo PIN (vazio = remover)' : 'Definir PIN'}><input type="password" inputMode="numeric" className="input" value={pin.next} onChange={(e) => setPin({ ...pin, next: e.target.value })} /></Field>
          <button className="btn-ghost" onClick={() => run(async () => {
            if (s.security.pinHash && !(await verifyPin(pin.current, s.security))) throw new Error('PIN atual incorreto.');
            let security = { ...s.security };
            if (!pin.next) security = { pinHash: '', pinSalt: '', lockOnOpen: false };
            else {
              if (!isValidPin(pin.next)) throw new Error('PIN deve ter de 4 a 8 dígitos.');
              const salt = randomSalt();
              security = { ...security, pinSalt: salt, pinHash: await hashPin(pin.next, salt) };
            }
            const next = { ...(stored ?? s), security };
            await saveSettings(next);
            setS({ ...s, security });
            setPin({ current: '', next: '' });
          }, 'PIN atualizado.')}>Salvar PIN</button>
          {s.security.pinHash && (
            <Toggle checked={s.security.lockOnOpen} onChange={(v) => set('security', { lockOnOpen: v })} label="Bloquear ao abrir o app" />
          )}
        </Section>

        <Section id="sync" title="Sincronização em nuvem (opcional)" icon={<CloudUpload size={16} />}>
          {!isSyncConfigured ? (
            <p className="text-sm text-muted">Os dados ficam salvos com segurança neste dispositivo (IndexedDB) e funcionam offline. Para sincronizar entre aparelhos, configure o Supabase (arquivo <code>.env</code> — veja o README).</p>
          ) : user ? (
            <>
              <p className="text-sm">Conectado como <strong>{user}</strong></p>
              <p className="text-xs text-muted">Última sincronização: {lastSync ? new Date(lastSync).toLocaleString('pt-BR') : 'nunca'}</p>
              <div className="flex gap-2">
                <button className="btn-primary" onClick={() => run(async () => { const r = await syncNow(); return r; }, 'Sincronizado.')}><RefreshCw size={16} /> Sincronizar agora</button>
                <button className="btn-ghost" onClick={() => run(async () => { await signOut(); setUser(null); })}><LogOut size={16} /> Sair</button>
              </div>
            </>
          ) : (
            <>
              <Field label="E-mail"><input type="email" className="input" value={auth.email} onChange={(e) => setAuth({ ...auth, email: e.target.value })} /></Field>
              <Field label="Senha"><input type="password" className="input" value={auth.password} onChange={(e) => setAuth({ ...auth, password: e.target.value })} /></Field>
              <div className="flex gap-2">
                <button className="btn-primary" onClick={() => run(async () => { await signIn(auth.email, auth.password); setUser(await currentUserEmail()); await syncNow(); }, 'Conectado e sincronizado.')}><LogIn size={16} /> Entrar</button>
                <button className="btn-ghost" onClick={() => run(() => signUp(auth.email, auth.password), 'Conta criada. Confirme o e-mail e entre.')}>Criar conta</button>
              </div>
            </>
          )}
        </Section>

        <Section id="instalar" title="Instalar no celular" icon={<Smartphone size={16} />}>
          <p className="text-sm text-muted">Android (Chrome): menu ⋮ → <strong>Instalar app</strong>. iPhone (Safari): Compartilhar → <strong>Adicionar à Tela de Início</strong>.</p>
          <button className="btn-ghost" onClick={() => run(async () => {
            if (!deferredInstall) throw new Error('Instalação automática indisponível neste navegador. Use o menu do navegador.');
            await deferredInstall.prompt();
            deferredInstall = null;
          })}><Download size={16} /> Instalar agora</button>
        </Section>
      </div>

      {dirty && (
        <div className="safe-bottom fixed inset-x-0 bottom-16 z-30 flex justify-center px-4 lg:bottom-6">
          <button className="btn-primary shadow-lg" onClick={save}><Save size={16} /> Salvar alterações</button>
        </div>
      )}
    </div>
  );
}
