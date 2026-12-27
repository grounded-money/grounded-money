# Project notes

## Deploys

- Backend stacks: `dev` (default `sam deploy`, Plaid Sandbox) and `prod` (`sam deploy --config-env prod`, Plaid Trial). Both live in `us-east-2`.
- **Deploy backend changes to BOTH dev and prod** — the live GitHub Pages app always talks to prod, so a dev-only deploy leaves the site broken.
- Web app: GitHub Pages builds `web/` on push to `master` (`.github/workflows/deploy-web.yml`). `web/.env` = dev API/Cognito (used by `npm run dev`); `web/.env.production` = prod (used by `vite build` / CI).
- Verify before deploy: `cd backend/src/api && npx tsc --noEmit && npx vitest run`; `cd web && npx tsc --noEmit && npm run build`; `cd backend && sam build`.

## Conventions

- Money is integer cents, positive = money out. Dates `YYYY-MM-DD`; months in America/New_York.
- Single-table DynamoDB: `TXN#YYYY-MM` partitions per month, `TID#id` pointers, `TXNIDX/months` index for cross-month reads.
- Specs in `specs/` — MASTER_SPEC wins on scope/order, UI_SPEC/BACKEND_SPEC/IMPORT_SPEC on detail.
