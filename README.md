# TIME CONTROL

**Personal Work & Financial Management** — sistema pessoal de controle de jornada, banco de horas, horas extras e previsão de pagamentos.

Aplicativo funcional (não é protótipo): cálculos reais em minutos inteiros, banco de dados persistente no dispositivo, calendário 5x2, banco de horas, fechamento mensal com PDF/Excel, módulo financeiro, notificações reais e instalação no celular (PWA + Android nativo).

---

## 1. Arquitetura

```
┌──────────────────────────── UI (React 19 + TypeScript + Tailwind 4) ────────────────────────────┐
│ Painel · Ponto · Calendário · Banco de horas · Fechamento · Calculadora · Financeiro · Config. │
│ Gráficos: Recharts           Ícones: lucide-react          Rotas: react-router (HashRouter)    │
└───────────────┬─────────────────────────────────────────────────────────────────┬──────────────┘
                │ useLiveQuery (reativo: indicadores recalculam a cada registro)  │
┌───────────────▼──────────────┐   ┌───────────────────────────────┐   ┌─────────▼──────────────┐
│ DOMÍNIO (funções puras)      │   │ REPOSITÓRIO (src/db/repo.ts)  │   │ NOTIFICAÇÕES           │
│ time.ts     minutos inteiros │◄──┤ validação, integridade,       │   │ Android: Capacitor     │
│ journey.ts  motor de jornada │   │ auditoria de correções,       │   │  LocalNotifications    │
│ calendar.ts escala/exceções  │   │ bloqueio de mês fechado       │   │ Web: Notification API, │
│ bank.ts     banco de horas   │   └──────────────┬────────────────┘   │  Service Worker,       │
│ finance.ts  HE/adiant./final │                  │                    │  Triggers, Periodic    │
└──────────────────────────────┘   ┌──────────────▼────────────────┐   │  Background Sync       │
                                   │ IndexedDB (Dexie) — OFFLINE   │   └────────────────────────┘
                                   │ fonte primária dos dados      │
                                   └──────────────┬────────────────┘
                                                  │ sync opcional (last-write-wins)
                                   ┌──────────────▼────────────────┐
                                   │ Supabase (Postgres + Auth+RLS)│
                                   └───────────────────────────────┘
```

**Por que essa arquitetura**

- **Offline-first**: todo registro é gravado primeiro no IndexedDB do aparelho (persistente, sobrevive ao fechamento do app; o app solicita `navigator.storage.persist()`). Funciona sem internet.
- **Domínio puro e testado**: os cálculos não dependem de UI nem de banco, por isso são cobertos por testes automatizados.
- **PWA instalável** (manifest + Service Worker com cache offline) **e** projeto **Android nativo** (Capacitor) para alarmes confiáveis com o app fechado.
- **Supabase opcional** para backup em nuvem e sincronização entre aparelhos. Sem configurar nada, o app funciona 100% local.

### Estrutura

```
src/
  domain/          regras de negócio (puras)
    types.ts       entidades
    time.ts        utilitários de tempo (minutos inteiros)
    journey.ts     motor de jornada, tolerâncias, virada de dia, validação
    calendar.ts    escala 5x2, feriados, férias, afastamentos, folgas, Páscoa
    bank.ts        razão do banco de horas, fechamento, transporte de saldo
    finance.ts     hora normal/extra, adiantamento, pagamento final
    defaults.ts    parâmetros iniciais
  db/              Dexie (IndexedDB) + repositório com validações
  notifications/   alarmes (cálculo) + serviço por plataforma
  export/          PDF (jsPDF/AutoTable) e Excel (SheetJS)
  sync/            sincronização Supabase
  lib/             hooks, backup, segurança (PIN), compartilhamento
  pages/           telas
  sw.ts            Service Worker (offline, clique em notificação, periodic sync)
supabase/schema.sql  esquema do banco em nuvem (13 entidades, RLS, constraints)
android/             projeto nativo Android (Capacitor)
tests/               51 testes automatizados (Vitest)
```

---

## 2. Executar

Requisitos: Node.js 20+.

```bash
npm install
npm run dev        # desenvolvimento → http://localhost:5173
npm test           # testes automatizados
npm run build      # build de produção (dist/) com PWA
npm run preview    # servir o build → http://localhost:4173
```

> Notificações e Service Worker funcionam no build (`npm run build && npm run preview`), em `localhost` ou HTTPS.

---

## 3. Instalar no celular

### Opção A — PWA (mais simples)

1. Publique o `dist/` em qualquer hospedagem HTTPS. Já existe o workflow `.github/workflows/deploy.yml` para o **GitHub Pages**: no repositório, vá em *Settings → Pages → Source: GitHub Actions*; cada push na `main` testa, compila e publica.
2. No celular, abra o endereço:
   - **Android (Chrome)**: menu ⋮ → *Instalar app*.
   - **iPhone (Safari, iOS 16.4+)**: Compartilhar → *Adicionar à Tela de Início* (notificações só funcionam com o app instalado).
3. Abra o app → *Configurações → Alarmes → Permitir notificações*.

### Opção B — App Android nativo (alarmes garantidos com o app fechado)

```bash
npm run cap:sync          # build + copia para android/
npx cap open android      # abre no Android Studio → Run ▶ (ou Build → Build APK)
```

O projeto já declara `POST_NOTIFICATIONS`, `SCHEDULE_EXACT_ALARM`, `RECEIVE_BOOT_COMPLETED`. No primeiro uso, o app solicita a permissão de notificação e, no Android 12+, a de **alarmes exatos**. Os alertas dos próximos 14 dias ficam agendados no sistema (AlarmManager) e são reagendados ao abrir o app, ao alterar configurações e ao registrar ponto. O alarme do dia é cancelado quando a saída final é registrada.

> O Capacitor 7 exige Node 20+, Android Studio e JDK 21.

### Limites honestos das notificações na web

| Plataforma | Comportamento |
|---|---|
| Android nativo (Capacitor) | Dispara com o app **fechado**, inclusive após reiniciar o aparelho. |
| Chrome/Edge com *Notification Triggers* | Agenda no sistema; dispara com o app fechado. |
| PWA instalado (Chrome Android) | Dispara com o app aberto ou em segundo plano; *Periodic Background Sync* faz verificações extras com o app fechado, mas o navegador define a frequência. |
| Safari/iOS | Dispara com o app aberto/em segundo plano recente. A Apple não oferece agendamento local para PWAs. |

Em todos os casos há **prevenção de duplicidade** (chave única `data|tipo` no histórico de notificações).

---

## 4. Sincronização em nuvem (opcional) — Supabase

1. Crie um projeto em <https://supabase.com>.
2. Em *SQL Editor*, execute `supabase/schema.sql`.
3. Em *Project Settings → API*, copie a URL e a chave **anon public**.
4. Crie o arquivo `.env` a partir de `.env.example`:
   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   ```
   No GitHub Pages, cadastre os mesmos nomes em *Settings → Secrets and variables → Actions*.
5. Recompile. Em *Configurações → Sincronização*, crie a conta e entre. A sincronização acontece ao entrar, ao clicar em *Sincronizar agora* e automaticamente quando a internet volta.

A chave *anon* é pública por design. A proteção vem do **RLS**: cada usuário só acessa as próprias linhas.

### Entidades (supabase/schema.sql)

| # | Entidade | Tabela/View |
|---|---|---|
| 1 | Usuários | `profiles` (vinculada a `auth.users`) |
| 2 | Configurações de jornada | `work_settings` |
| 3 | Registros de ponto | `time_entries` (único por usuário+data) |
| 4 | Calendário | view `calendar_days` |
| 5 | Feriados e folgas | `day_overrides` |
| 6 | Movimentações do banco | `hour_movements` |
| 7 | Compensações | view `compensations` |
| 8 | Pagamentos de horas extras | view `overtime_payments` (+ trigger que torna horas pagas imutáveis) |
| 9 | Configurações financeiras | `finance_settings` |
| 10 | Adiantamentos | view `advances` |
| 11 | Pagamentos mensais | `monthly_payments` (único por competência) |
| 12 | Fechamentos | `month_closings` (snapshot imutável + histórico) |
| 13 | Histórico de notificações | `notification_logs` (único por dia/tipo) |

Localmente, as mesmas entidades ficam no IndexedDB (`src/db/db.ts`).

---

## 5. Regras de cálculo

**Jornada** (minutos inteiros, sem ponto flutuante):

```
Horas trabalhadas = (Saída almoço − Entrada) + (Saída final − Retorno almoço)
Saldo diário      = Horas trabalhadas − Jornada prevista (528 min = 8h48 = "8,8 h")
```

| Exemplo | Trabalhado | Saldo |
|---|---|---|
| 07:00–11:00 / 12:00–16:48 | 8h48 | 0 |
| 07:00–11:00 / 12:00–17:00 | 9h00 | **+0h12** |
| 07:00–11:00 / 12:00–16:30 | 8h30 | **−0h18** |

- **Incompleto**: não entra no saldo até ser corrigido (fica em *Pendências*).
- **Virada de dia**: saída após 00:00 é reconhecida automaticamente (+24h, uma única vez).
- **Tolerâncias** (por marcação, diária) e **arredondamento** são configuráveis e aplicados somente no cálculo. Os horários originais nunca são alterados. Padrão: desligados.
- **Folgas, feriados, férias, afastamentos** têm jornada prevista 0 e nunca geram débito. Trabalhar nesses dias gera crédito.
- **Folga compensada** (calendário) e **débito marcado como compensação** contam como *compensação*, não como hora negativa.
- **Dia útil sem registro**: aparece como pendência. Opcionalmente, pode contar como falta (Configurações → Escala).

**Banco de horas**

```
Saldo final = Saldo anterior + Créditos − Débitos − Compensações − Horas pagas
```

- Compensações e aprovações de pagamento **não podem exceder o saldo positivo disponível**.
- Horas aprovadas para pagamento saem do banco **uma única vez**. Ao serem pagas, apenas mudam de status (`approved → paid`). Horas pagas não podem ser editadas nem excluídas.
- **Fechamento mensal**: grava um *snapshot* imutável e transporta o saldo final para o mês seguinte. Meses fechados bloqueiam edições. Fechar exige o mês anterior fechado. Reabrir exige PIN (ou digitar `REABRIR`) e motivo, fica registrado no histórico e só é possível se o mês seguinte estiver aberto.

**Financeiro** (padrão: R$ 3.200 · divisor 220 · 50% · adiantamento 40%)

```
Hora normal = 3200 / 220      = R$ 14,545454
Hora extra  = hora normal × 1,5 = R$ 21,818181
Adiantamento-base = 40% × 3200 = R$ 1.280,00
Saldo-base final  = 3200 − 1280 = R$ 1.920,00 (antes de descontos e adicionais)
Pagamento final = saldo salarial + HE (somente destino "final") + benefícios + ajustes
                  ± acerto do adiantamento − INSS − IRRF − outros descontos
```

**Regra fundamental**: cada aprovação de horas extras tem um destino (*adiantamento* ou *pagamento final*). Extras incluídas no adiantamento **não** são somadas de novo no pagamento final. O percentual de adiantamento é sempre uma **estimativa configurável**.

---

## 6. Segurança, backup e validação

- **PIN** opcional (SHA-256 + salt, nunca em texto puro). Pode bloquear o app ao abrir e é exigido para reabrir fechamentos.
- **Backup JSON** completo (*Configurações → Backup*), com validação de esquema (zod) na restauração.
- Validações: formato `HH:mm`, ordem das marcações, um registro por dia, justificativa obrigatória em correções (com histórico de/para), limites de saldo, valores financeiros não negativos.

## 7. Testes

`npm test` executa 51 testes cobrindo: jornada normal de 8h48, horas extras, incompleta, atrasos, saída antecipada, folgas, feriados (inclusive recorrentes), mudança de mês e de ano, virada de dia, saldo negativo, compensação, pagamento de horas extras, cálculo financeiro, adiantamento, pagamento final, prevenção de duplicidade (marcações e notificações), fechamento/reabertura, alarmes e backup.
