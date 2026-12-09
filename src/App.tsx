import { useEffect, useState, type ReactNode } from 'react';
import { HashRouter, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3, CalendarDays, Calculator, Clock, FileText, Landmark, LayoutDashboard, Lock, Menu, Settings as Cog, Wallet, WifiOff,
} from 'lucide-react';
import { cx, ToastProvider } from './components/ui';
import { useOnline, useSettings } from './lib/hooks';
import { verifyPin } from './lib/security';
import Dashboard from './pages/Dashboard';
import PontoPage from './pages/Ponto';
import CalendarPage from './pages/Calendar';
import BankPage from './pages/Bank';
import ClosingPage from './pages/Closing';
import CalculatorPage from './pages/Calculator';
import FinancePage from './pages/Finance';
import SettingsPage from './pages/Settings';

const NAV = [
  { to: '/', label: 'Início', icon: LayoutDashboard },
  { to: '/ponto', label: 'Ponto', icon: Clock },
  { to: '/calendario', label: 'Calendário', icon: CalendarDays },
  { to: '/banco', label: 'Banco de horas', icon: BarChart3 },
  { to: '/fechamento', label: 'Fechamento', icon: FileText },
  { to: '/calculadora', label: 'Calculadora', icon: Calculator },
  { to: '/financeiro', label: 'Financeiro', icon: Wallet },
  { to: '/configuracoes', label: 'Configurações', icon: Cog },
];
const MOBILE = ['/', '/ponto', '/calendario', '/financeiro'];

function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <img src="./icons/icon.svg" alt="" className="h-8 w-8" />
      <div className="leading-tight">
        <div className="text-sm font-bold tracking-[0.18em]">TIME CONTROL</div>
        <div className="text-[10px] text-muted">Personal Work & Financial Management</div>
      </div>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const online = useOnline();
  const loc = useLocation();
  const navigate = useNavigate();
  useEffect(() => setMenu(false), [loc.pathname]);
  useEffect(() => {
    // Clique em notificação (Service Worker) → navegar para o ponto
    const h = (e: MessageEvent) => e.data?.type === 'navigate' && navigate('/ponto');
    navigator.serviceWorker?.addEventListener('message', h);
    return () => navigator.serviceWorker?.removeEventListener('message', h);
  }, [navigate]);

  return (
    <div className="min-h-full lg:flex">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-line bg-[#0b0f18] p-4 lg:flex">
        <Logo />
        <nav className="mt-8 flex flex-col gap-1">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => cx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition', isActive ? 'bg-brand/15 text-brand-light' : 'text-muted hover:bg-panel hover:text-slate-200')}>
              <n.icon size={18} /> {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto text-[11px] text-muted">Dados salvos neste dispositivo{online ? '' : ' · offline'}</div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="safe-top sticky top-0 z-30 flex items-center justify-between border-b border-line bg-ink/95 px-4 py-3 backdrop-blur lg:hidden">
          <Logo />
          {!online && <span className="flex items-center gap-1 text-xs text-warn"><WifiOff size={14} /> offline</span>}
        </header>
        <main className="mx-auto max-w-6xl px-4 pb-28 pt-4 lg:px-8 lg:pb-10 lg:pt-8">{children}</main>
      </div>

      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-[#0b0f18]/95 backdrop-blur lg:hidden">
        {NAV.filter((n) => MOBILE.includes(n.to)).map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => cx('flex flex-col items-center gap-1 py-2.5 text-[11px]', isActive ? 'text-brand-light' : 'text-muted')}>
            <n.icon size={20} /> {n.label}
          </NavLink>
        ))}
        <button onClick={() => setMenu(true)} className="flex flex-col items-center gap-1 py-2.5 text-[11px] text-muted">
          <Menu size={20} /> Mais
        </button>
      </nav>

      {menu && (
        <div className="fixed inset-0 z-50 bg-black/70 lg:hidden" onClick={() => setMenu(false)}>
          <div className="safe-bottom absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-line bg-panel p-4" onClick={(e) => e.stopPropagation()}>
            <div className="grid grid-cols-3 gap-2">
              {NAV.map((n) => (
                <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => cx('flex flex-col items-center gap-2 rounded-xl border p-3 text-xs', isActive ? 'border-brand text-brand-light' : 'border-line text-slate-300')}>
                  <n.icon size={22} /> {n.label}
                </NavLink>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const settings = useSettings();
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const submit = async () => {
    if (settings && (await verifyPin(pin, settings.security))) onUnlock();
    else {
      setErr('PIN incorreto');
      setPin('');
    }
  };
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="card w-full max-w-xs text-center">
        <Lock className="mx-auto mb-3 text-brand-light" />
        <Logo />
        <input
          autoFocus inputMode="numeric" type="password" maxLength={8} value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          className="input mt-6 text-center text-2xl tracking-[0.5em]" placeholder="PIN" aria-label="PIN"
        />
        {err && <p className="mt-2 text-sm text-neg">{err}</p>}
        <button className="btn-primary mt-4 w-full" onClick={submit}>Desbloquear</button>
      </div>
    </div>
  );
}

export default function App() {
  const settings = useSettings();
  const [unlocked, setUnlocked] = useState(false);
  if (!settings) return <div className="flex h-full items-center justify-center text-muted"><Landmark className="animate-pulse" /></div>;
  const needsLock = settings.security.lockOnOpen && settings.security.pinHash && !unlocked;
  return (
    <ToastProvider>
      {needsLock ? (
        <LockScreen onUnlock={() => setUnlocked(true)} />
      ) : (
        <HashRouter>
          <Shell>
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/ponto" element={<PontoPage />} />
              <Route path="/calendario" element={<CalendarPage />} />
              <Route path="/banco" element={<BankPage />} />
              <Route path="/fechamento" element={<ClosingPage />} />
              <Route path="/calculadora" element={<CalculatorPage />} />
              <Route path="/financeiro" element={<FinancePage />} />
              <Route path="/configuracoes" element={<SettingsPage />} />
              <Route path="*" element={<Dashboard />} />
            </Routes>
          </Shell>
        </HashRouter>
      )}
    </ToastProvider>
  );
}
