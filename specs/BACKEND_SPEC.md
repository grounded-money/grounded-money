# Household budget app: backend spec

Companion to `UI_SPEC.md` and `IMPORT_SPEC.md`. Target cost: $0.

## 1. Architecture

```
PWA (GitHub Pages) --HTTPS + JWT--> Api Lambda (Function URL) --> DynamoDB
Plaid --webhook--> Webhook Lambda (Function URL) --> Sync Lambda --> Plaid, DynamoDB, Slack
EventBridge Scheduler --> Sync Lambda (daily), Digest Lambda (weekly)
Cognito (sign-in) · SSM SecureString (secrets) · CloudWatch Logs
```

- AWS SAM, Node.js with TypeScript, arm64.
- Region is a deploy parameter. Check DynamoDB capacity already used in the account; the free 25 RCU/WCU are per region, so use a region with headroom.
- Table: provisioned, 5 RCU / 5 WCU to start, no autoscaling, no GSIs, `DeletionPolicy: Retain`.
- Log retention 14 days. Create an AWS Budgets alert at $1.
- Separate `dev` (Plaid Sandbox) and `prod` (Plaid Trial) stacks.

## 2. Security

- **Own web origin.** All project sites under one `username.github.io` share browser storage. Host this app under its own free GitHub organization (or a custom domain) so other apps cannot read its tokens.
- Cognito user pool: self sign-up off, one admin-created user, TOTP MFA required (enroll the same secret on both phones). Refresh token 30 days.
- Api Lambda verifies the access token on every request (`aws-jwt-verify`: issuer, client, expiry). CORS allows only the app origin.
- Webhook Lambda verifies the `Plaid-Verification` JWT and body hash, then only queues a sync.
- SSM: `/budget/plaid/client-id`, `/budget/plaid/secret`, `/budget/items/{itemId}/token`, and the existing Slack webhook value (parameter name is a deploy parameter; copy it if the region differs).
- IAM limited to this table and `/budget/*` plus the webhook parameter.
- Never log tokens, account data or request bodies. Public repo: no secrets, no real data.

## 3. Data model (single table, `PK` / `SK`)

Money is integer cents, **positive = money out**. Dates are `YYYY-MM-DD`; months use America/New_York.

| Entity | PK | SK | Main fields |
|---|---|---|---|
| Transaction | `TXN#YYYY-MM` | `date#id` | accountId, amount, name, customName, description, categoryId, plaidCategory, note, tags, ignore (`none`/`budget`/`everything`), taxDeductible, reviewed, pending, splits[], recurringId, source, userEdited[] |
| Transaction pointer | `TID#id` | `-` | month, date |
| Bank connection | `ITEM` | itemId | institution, logo, cursor, status, lastSync, lockUntil |
| Connection counter | `ITEM` | `#count` | total ever created |
| Account | `ACCT` | accountId | itemId, mask, type, nickname, hidden, current, available, limit, apr, loanOriginal, manual, inNetWorth |
| Category | `CAT` | id | name, icon, color, group (`bills`/`spending`/`income`/`excluded`), fund fields |
| Budget | `BUDGET` | `categoryId#YYYY-MM` | limit. `INCOME#YYYY-MM` holds expected income |
| Rule | `RULE` | priority#id | match (`contains`/`exact`), text, actions |
| Recurring | `RECUR` | id | name, amount, frequency, nextDate, type, source, dismissed |
| Goal / watch list / tag | `GOAL`, `WATCH`, `TAG` | id | |
| Daily snapshot | `SNAP#YYYY` | date | account balances, assets, debts, goal amounts |
| Notification | `NOTE` | time#id | type, text, read, ttl |
| Sent alert | `SENT` | key | ttl |
| Import batch | `IMPORT` | id | counts, transaction ids |

- A budget for month M is the latest record at or before M. Editing writes the current month's record, so past months keep theirs.
- Moving a transaction's date: delete and put in one `TransactWriteItems`.
- Batch writes retry unprocessed items with backoff. Imports are chunked and resumable.

## 4. Plaid

### Linking
- `products: ["transactions"]`, `transactions.days_requested: 180`, `additional_consented_products: ["liabilities"]`, plus `webhook` and `redirect_uri`.
- Investment-only institutions use a second Link mode with `products: ["investments"]`.
- Before Link opens, show "n of 10 used" and ask for confirmation. Increment the counter on success. Reconnect and "Add account" use update mode. Never call `/item/remove` without an explicit unlink.
- `days_requested` cannot be raised later without a new connection.

### Sync (per connection)
1. Take a lock with a conditional write.
2. Page through `/transactions/sync`. On `TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION`, restart from the stored cursor.
3. Apply added, modified, removed. Save the cursor only after all pages are applied.
4. When a pending transaction posts (`pending_transaction_id`), carry over every user edit and split. If the amount changed, flag splits for review.
5. Never overwrite fields listed in `userEdited`.
6. Update balances (`/accounts/get`), liabilities and recurring streams (`/transactions/recurring/get`).
7. Write today's snapshot, run alerts, release the lock.

- Schedule: daily at 6:00 America/New_York, plus on `SYNC_UPDATES_AVAILABLE`.
- Refresh button: `/transactions/refresh` and `/accounts/balance/get`. New transactions arrive by webhook. Allow one refresh per 15 minutes.
- `ITEM_LOGIN_REQUIRED`: mark the connection broken so the UI shows Reconnect.

### Categories
Order of precedence: user edit, rule, the category most used for that merchant in imported history, a mapping from Plaid's `personal_finance_category`, Uncategorized.

## 5. Calculations

- **Spent:** sum of outflows and refunds in `bills` and `spending` categories. Exclude ignored (`everything`), transfers and card payments. Splits count by split category.
- **Budget spent:** as above, also excluding `budget` ignores. Pending transactions count.
- **Total budget:** sum of category limits plus fund contributions.
- **Funds:** saved = contributions since start minus spending in that category. Fund spending is left out of budget spent, and the contribution is counted instead.
- **Pace:** remaining / days left including today, floor 0.
- **Net worth:** assets minus credit and loan balances. History starts at launch.
- **Recurring:** Plaid streams plus manual ones. User changes and dismissals win. Payday comes from income streams and is editable.
- **Price change:** latest charge in a subscription differs from the previous one by at least $0.50.

## 6. Slack

| Message | When |
|---|---|
| Budget warning | After sync, at 90% and 100%, once per category per month |
| Price change | Once per new amount |
| Weekly summary | Sunday 18:00: spent, budget left, categories over, bills in next 7 days |

Also store each as an in-app notification. Skip budget alerts during import. Use a private channel.

## 7. API

All JSON, errors as `{ "errors": [...] }`.

| Route | Purpose |
|---|---|
| `GET /home` | Everything for the home screen in one call |
| `GET/POST /transactions`, `GET/PATCH/DELETE /transactions/{id}` | List by month and filters, edit, manual entries |
| `PUT /transactions/{id}/splits` | Must total the original |
| `/categories`, `/tags`, `/rules`, `/goals`, `/watchlists`, `/recurring`, `/accounts` | CRUD. `/rules/preview` returns match count |
| `GET/PUT /budgets/{month}` | Limits, income, progress |
| `GET /spending`, `GET /networth` | Aggregates by range |
| `POST /plaid/link-token`, `/plaid/exchange`, `/sync` | Linking and refresh |
| `POST /import/preview`, `/import/commit`, `DELETE /import/{id}`, `GET /export` | CSV |
| `GET/PATCH /notifications`, `GET/PUT /settings` | |

## 8. Testing

Build order and manual tests are in `MASTER_SPEC.md`. Use made-up fixtures only.

- **Unit:** money in cents, month boundaries in America/New_York (including DST), budget effective dates, spending rules (ignore, splits, refunds, transfers), funds, pace, rule precedence, import parsing and matching.
- **Integration** (DynamoDB Local, mocked Plaid): paginated sync with a mid-pagination restart, cursor saved only on success, pending-to-posted keeps edits, lock contention, throttled batch writes.
- **Security:** missing, expired and wrong-audience tokens are refused; foreign origins get no CORS access; unsigned or altered webhooks are rejected.
- **Sandbox:** link, sync, reconnect and webhook end to end on `dev`.
- **Tooling:** provide scripts to reset a Sandbox login, fire a webhook, run the digest now and load fixtures. They must refuse to run against `prod`.

## 9. Proposed, to confirm

- Fund math in section 5
- Weekly summary on Sunday at 18:00
- 180 days of Plaid history
