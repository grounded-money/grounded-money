# Grounded Money

A self-hosted household budgeting app that replaces Rocket Money for a two-person household. It is an installable PWA: link bank and card accounts via Plaid, see balances and transactions, budget by calendar month, track bills and subscriptions, net worth, goals and irregular expense funds — with Slack updates for budget warnings, price changes, and a weekly summary. **Target cost: $0/month.**

## Overview

- **One shared login** for both household members (Cognito with TOTP MFA).
- **Installable PWA** hosted on GitHub Pages, dark ledger-like theme, works on phones and desktop.
- **Bank linking** via Plaid (Trial plan): transactions, balances, liabilities, recurring detection. Plaid Sandbox for dev.
- **Monthly budgets** by calendar month (America/New_York), with pace tracking and per-category limits. Edits apply from the current month forward; past months keep their limits.
- **Transactions** with categories, rules, splits, tags, notes, manual entries, ignore states, tax-deductible flags, search and filters.
- **Bills & subscriptions**: upcoming charges calendar, payday view ("what's safe to spend"), price-increase detection.
- **Net worth**: bank accounts plus manual assets and debts, with daily snapshots and history charts.
- **Goals and funds**: savings goals with actual-vs-plan tracking, and irregular expense funds.
- **Alerts**: Slack messages (budget warnings at 90%/100%, subscription price changes, weekly summary) mirrored as in-app notifications.
- **CSV import/export** compatible with the Rocket Money export format.

### Explicitly out of scope

Rollover budgeting, separate partner logins, credit score, cancellation help, bill negotiation, automatic transfers, debt payoff planner, card due-date tracker, AI advice, widgets, offline use, and home-screen customization.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  PWA (installable, GitHub Pages)                                │
│  React/TypeScript frontend · dark theme · bottom tabs / rail    │
└──────────────┬──────────────────────────────────────────────────┘
               │ HTTPS + JWT (Cognito access token)
               ▼
┌──────────────────────────┐      ┌───────────────────────────────┐
│  Api Lambda              │─────▶│  DynamoDB (single table)      │
│  (Function URL)          │      │  PK/SK · provisioned 5/5 RCU  │
└──────────────▲───────────┘      └───────────────────────────────┘
               │
               │ HTTPS (Plaid-Verification JWT checked)
┌──────────────┴───────────┐
│  Plaid ──webhook──▶ Webhook Lambda ──▶ Sync Lambda               │
└──────────────────────────┘         (Plaid API · DynamoDB · Slack)│
                                      ▲                            │
EventBridge Scheduler ────────────────┘  daily 6:00 ET sync,       │
(wakes Sync + weekly Digest Lambda)      weekly digest             │

Supporting services: Cognito (auth + MFA) · SSM Parameter Store
(Secrets Manager-tier secrets) · CloudWatch Logs (14-day retention)
```

- **Frontend**: static PWA served from GitHub Pages under its own GitHub organization origin (so `*.github.io` apps can't share browser storage).
- **Backend**: AWS SAM, Node.js + TypeScript, arm64 Lambdas. All money stored as integer cents, positive = money out; dates `YYYY-MM-DD`; months in America/New_York.
- **Single-table design**: one DynamoDB table keyed by `PK`/`SK` holds transactions (sharded by month), accounts, categories, budgets, rules, recurring items, goals, daily snapshots, notifications, and import batches.
- **Sync pipeline**: Plaid webhooks and a daily schedule trigger the Sync Lambda, which pages `/transactions/sync` with cursor persistence, preserves user edits through pending→posted transitions, updates balances/liabilities/recurring streams, writes a daily snapshot, and runs alerts.
- **Environments**: separate `dev` (Plaid Sandbox) and `prod` (Plaid Trial) stacks; region is a deploy parameter chosen for DynamoDB free-tier headroom.

### Security highlights

- Cognito: self sign-up disabled, one admin-created user, TOTP MFA required, 30-day refresh tokens.
- Every API request verifies the JWT (issuer, client, expiry); CORS restricted to the app origin.
- Webhook Lambda verifies the `Plaid-Verification` JWT and body hash before queueing a sync.
- All secrets in SSM SecureString (`/budget/*`); IAM scoped to this table and those parameters only.
- No tokens, account data, or request bodies are ever logged; the repo stays free of secrets and real financial data.

## Repository layout

```
specs/
  MASTER_SPEC.md   # Scope, build order (12 slices), acceptance criteria
  UI_SPEC.md       # Screens, visual system, components, UI testing
  BACKEND_SPEC.md  # AWS architecture, data model, Plaid, API, backend testing
  README.md        # This file
```

The app is built slice-by-slice per `MASTER_SPEC.md`: each slice ships backend + UI together, deploys to `dev`, and passes its manual tests before review.

## Testing

> Implementation has not started yet — the specs define the test plan below. Once code exists, update this section with real commands.

### Automated

- **Unit tests** (planned): money-in-cents math, America/New_York month boundaries incl. DST, budget effective dates, spending rules (ignore states, splits, refunds, transfers), funds math, pace, rule precedence, CSV parsing/matching.
- **Integration tests** (planned, DynamoDB Local + mocked Plaid): paginated sync with mid-pagination restart, cursor saved only on success, pending→posted edit preservation, lock contention, throttled batch writes.
- **Security tests** (planned): missing/expired/wrong-audience tokens refused, foreign origins denied CORS, unsigned/altered webhooks rejected.
- **E2E** (Playwright, mocked API): sign in, edit a transaction, set a budget, import a file.
- **Component/UI**: money/date formatting, over/left states, negative spend, split validation, empty/loading/error states, charts with no data / one point / all zeros / negatives.

### Manual (per slice, on the `dev` stack)

Use Plaid Sandbox credentials `user_good` / `pass_good` (or `user_transactions_dynamic` with any password for recurring data). Each slice in `MASTER_SPEC.md` has a checklist — e.g.:

- Link a Sandbox bank → accounts appear with group totals; "cash after cards" equals checking minus cards.
- Edit a transaction, tap Refresh → your edits persist; refresh twice → no duplicates.
- Set a $100 budget, add $30 spend → $70 left; add $80 more → $10 over; ignore it from budgets → back to $70 left.
- Import a fixture CSV twice → second import adds nothing; undo removes the batch.

### Dev tooling scripts (planned)

Scripts to reset a Sandbox login, fire a webhook, run the weekly digest on demand, and load fixtures — all must refuse to run against `prod`.

### Fixture rules

All test data must be made up. Never commit real exports, screenshots, or financial data.


## Development

Requires Node 22+, AWS CLI v2, SAM CLI (`pip install aws-sam-cli`), and the env vars in `.env.example` at the repo root.

```bash
# Backend (AWS SAM, region us-east-2)
cd backend
npm run build      # installs Lambda deps, sam build
npm run deploy     # sam deploy (stack: grounded-money-dev)
cd src/api && npm test && npm run typecheck

# Frontend (Vite + React PWA)
cd web
npm install
npm run dev        # local dev server
npm run build      # typecheck + production build (uses .env.production)
npm test
```

`web/.env` points local dev at the `dev` stack; `web/.env.production` holds the public Cognito/API config for `prod` and is what GitHub Pages ships — update it if prod stack outputs change. The GitHub Actions workflow `.github/workflows/deploy-web.yml` builds `web/` and deploys to GitHub Pages on push to `master` (Pages must be enabled with source "GitHub Actions" in repo settings). Deploy backend changes to both stacks: `sam deploy` (dev) and `sam deploy --config-env prod`.

## Specs

- [MASTER_SPEC.md](specs/MASTER_SPEC.md) — goal, scope, slice-by-slice build order, acceptance criteria
- [UI_SPEC.md](specs/UI_SPEC.md) — screens, visual tokens, components, states, UI testing
- [BACKEND_SPEC.md](specs/BACKEND_SPEC.md) — architecture, security, data model, Plaid integration, calculations, API, backend testing
- [IMPORT_SPEC.md](specs/IMPORT_SPEC.md) — Rocket Money CSV export format and matching rules
