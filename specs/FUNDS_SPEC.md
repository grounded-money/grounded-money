# Irregular expense funds & bill funding

Detail spec for slice 10's "irregular expense funds", extended to cover
recurring bills longer than a month. MASTER_SPEC wins on scope; this doc wins
on detail for funds.

## Goal

Two workflows:

1. **Irregular spending** (gifts, car maintenance): a fund is a category.
   Monthly contributions accrue; spending categorized there draws the fund
   down and is excluded from the monthly budget.
2. **Bills longer than a month** (bimonthly, quarterly, semiannual, yearly —
   Plaid or manual): link the bill to a fund so its charges auto-categorize
   into the envelope and a contribution is *derived* from the bill instead of
   typed in.

The Budgets screen also surfaces **"set aside this month"**: the total of all
active fund contributions for the viewed month. The user transfers this amount
to savings each month.

## Concepts

- A **fund** is a category with `fund: true` (existing). New field
  `fundMode: 'manual' | 'auto'` (default `'manual'`; existing funds migrate as
  manual).
- A **bill link** is `fundCategoryId` on a `RECUR` record pointing at a fund
  category. Many bills may share one fund; an **auto** fund may have at most
  one linked bill.
- Fund spend attribution is unchanged: any transaction (or split part) whose
  `categoryId` is the fund category draws down `saved` and is excluded from
  `budgetSpent`.

## Data model

### Category (existing record, `lib/categories.ts`)

| field | type | notes |
|---|---|---|
| `fund` | bool | existing |
| `fundMode` | `'manual' \| 'auto'` | new; default `'manual'` |
| `fundMonthly` | cents \| null | manual mode only; ignored in auto |
| `fundTarget` | cents \| null | manual mode only; auto uses bill amount as target |
| `fundStart` | `YYYY-MM` \| null | existing |

`FUND_KEYS` gains `fundMode`; `checkFundFields` validates the enum.
`updateCategory` with `fundMode: 'auto'` must verify at most one `RECUR`
record has `fundCategoryId === id` (query `RECUR` partition); otherwise 400.

### Recurring bill (`RECUR` records, `lib/recurring.ts`)

| field | type | notes |
|---|---|---|
| `fundCategoryId` | string \| null | new; must reference a category with `fund: true` |

`RecurringBill` API object gains `fundCategoryId` and `fundName` so the UI
can badge funded bills without a second fetch.

`updateRecurring` accepts `fundCategoryId` (string or null). Setting it:

- validates the category exists and has `fund: true`;
- if the category's `fundMode` is `'auto'`, rejects when another `RECUR`
  record already points at it;
- runs retro-categorization (below) and returns `{ categorized: n }`.

Clearing it leaves transactions as they are (they were legitimately
categorized; no un-tagging).

## Contribution math

`fundView`/`computeFunds` in `lib/budgets.ts` become sequential per fund:

```
saved = 0
for m in fundStart .. viewMonth:
    contrib = contribution(m, saved)          # mode-dependent
    saved += contrib - spendByMonth[m]
```

`fundMonthly`/`saved`/`spent`/`contributions` semantics unchanged for manual.

### Manual mode

`contrib(m) = fundMonthly ?? 0` for `m >= fundStart` (existing
`fundActiveIn` rule). Unchanged.

### Auto mode

Requires exactly one linked bill. Contribution for month `m` is the needed
projection against the bill's *next occurrence on or after `m`*:

1. **Occurrence schedule.** Generate occurrence dates by stepping from the
   bill's `nextDate` with `stepDate`/`avgDays`/`anchorDay` (existing helpers).
   Step backward for dates before `nextDate` (add a `prevStep` helper — the
   interval math in `addMonths`/`addDays` already supports negative deltas)
   and forward ~14 months. Schedule covers `fundStart - 1` through
   `viewMonth + 2`. This respects user-edited `nextDate` (including month
   shifts that `anchorDay` alone can't express) and works identically for
   Plaid and manual bills — it does not depend on `nextDate` being rolled
   forward, since obligations are derived per-month.
2. **Obligation for month `m`.** The earliest occurrence `o` with
   `o >= "${m}-01"`. `monthsLeft(m) = monthDiff(m, monthOf(o)) + 1`.
3. **Amount.** The bill's effective `amount` (already resolves user edits
   over Plaid values). Historical months use the *current* amount — price
   changes mid-history are approximated; acceptable, documented.
4. **Contribution.**

   ```
   remaining = amount - savedPrev
   if monthsLeft <= 1: contrib = max(0, remaining)          # exact catch-up
   else:               contrib = max(0, round(remaining / monthsLeft))
   ```

   If `savedPrev >= amount` the fund is fully funded → `contrib = 0` until
   the bill posts and the cycle restarts (saved drops, next occurrence is a
   year out → saving resumes at ~amount/12). Self-corrects on overspend
   (negative `saved` raises future contributions) and on mid-cycle draws.

Auto with **zero** linked bills or **amount <= 0** contributes 0 and sets a
`warning` on the fund row (`'no-bill'` / `'no-amount'`); the UI surfaces it.
Auto is *allowed* on any frequency but intended for >monthly; weekly /
semimonthly produces degenerate math and the UI should discourage linking
those (suggestion threshold: `bimonthly` and longer, plus `unknown` with
`avgDays >= 45`).

### Fund row / response changes (`GET /budgets/{month}`)

`FundRow` gains:

- `mode: 'manual' | 'auto'`
- `monthlyContribution`: the *computed* contribution for the viewed month
  (auto funds no longer read `fundMonthly`)
- `suggestedMonthly`: for manual funds with a linked bill, the same needed
  projection — the "hint". Null otherwise.
- `target`: auto funds report the bill `amount` here so the existing
  progress bar shows funded-ness.
- `linkedBills: { id, name, nextDate, amount }[]`
- `warning: string | null`

`totals` gains **`setAside`**: sum of `monthlyContribution` across funds
active in the viewed month — the fund portion of `totals.limit`. It is
a memo of money already inside the budget, not an addition to it.

`totals` also gains **`prevFundSpend`** and **`netTransfer`**:

- `prevFundSpend` — all fund-category spend during the *previous* month,
  computed with the same rules as `fundView` (splits-aware, ignores only
  `ignore === 'everything'`, respects each fund's `fundStart`).
- `netTransfer = setAside − prevFundSpend` — the net cash movement between
  checking and savings this month. Positive = move to savings; negative =
  move back to checking; zero = square. This is a *settlement* figure: last
  month's fund draws are reimbursed against this month's contributions, so
  the savings balance tracks `saved` with a one-month lag on spend.

The real-world transfer itself needs **no transaction**: categorize it as
Transfers (excluded) if it isn't auto-detected, and a contains-rule covers
repeat transfers. Fund math is accrual-based and never reads it.

## Auto-categorization

Goal: charges for a linked bill land in the fund category without user
action, without overriding manual choices.

**Precedence:** user edit (`userEdited` contains `categoryId`) > fund link >
rules > PFC default. Splits are protected because `putSplits` marks
`categoryId` user-edited; skip any txn with `splits` regardless.

### Plaid bills — stamp loop

`syncItemRecurring` already stamps `recurringId` on the newest ~6 transaction
ids per stream (`lib/recurring.ts` ~L469). In that same loop, when the RECUR
record has `fundCategoryId` and the txn's `categoryId` is not in
`userEdited`, also `updateItem` `categoryId = fundCategoryId`. Runs after
transaction ingest, so it overrides rule/PFC defaults but never a manual
recategorization.

### Retro-categorization on link

`updateRecurring` with `fundCategoryId` scans all `TXN#` rows and sets
`categoryId` on candidates that match the bill and aren't user-edited:

- `recurringId === bill.id` (covers Plaid streams), **or**
- `isTxnMatch`-style matching for manual bills (reuse `matchKeys` /
  `keysOverlap` / `similarAmounts` from `recurringTransactionMatches`; the
  bill's `sourceTransactionId`/`name`/`amount` supply the keys).

Returns the count so the UI can confirm "categorized N past charges".

### Manual bills — ongoing matching

Manual `RECUR` records get no `recurringId` stamps and `nextDate` doesn't
auto-advance (existing behavior). Add a daily pass in `syncAll` (after
`syncItemRecurring`): for each `RECUR` with `source === 'manual'` and a
`fundCategoryId`, scan money-out txn rows from the trailing ~400 days and
apply the same match + `userEdited` guard. Household scale makes the scan
acceptable (same pattern as `applyRuleToPast`). Plaid bills are skipped —
the stamp loop owns them.

## Monthly settlement alert

`runFundSettlement` in `lib/alerts.ts` fires once per month (NY days 1–3,
deduped via `SENT` key `funds:YYYY-MM`) from both the hourly digest hook
and the daily sync. It posts to Slack and the Notifications screen:

```
*Fund settlement — January*
Funds spent $1,200.00 in December; $600.00 goes into funds in January.
Move $600.00 from checking to savings.   (or "…from savings to checking" /
"Funds are square — no transfer needed.")
```

Skipped when there are no funds and no prior fund spend.

## API changes

- `PATCH /categories/{id}` — accept `fundMode`; enforce auto's single-bill
  rule.
- `POST /categories` — accept `fundMode` (auto without a bill is allowed but
  warns).
- `PATCH /recurring/{id}` — accept `fundCategoryId`; returns
  `{ ok, categorized }`.
- `GET /recurring` — bills include `fundCategoryId`, `fundName`.
- `GET /budgets/{month}` — `FundRow` fields above; `totals.setAside`.

## UI changes

### Bills screen

- Bill rows with `fundCategoryId` show a small fund badge (piggy icon +
  fund color).
- Bill edit sheet gains a **"Set aside in fund"** picker: none / existing
  fund / "new fund" (prefills name from bill, group defaults to `bills`,
  mode auto). For `bimonthly`+ bills show a subtle "consider funding this"
  hint when unfunded.
- Linking reports the retro-categorized count.

### Budgets screen

- New card at top (below the budget summary): **"Set aside this month"**
  = `totals.setAside`, with per-fund breakdown (the existing fund rows
  already show `monthlyContribution`; the card total is the transfer
  amount). When `setAside` is 0 and funds exist, show "nothing to set aside".
- Below it, if any active recurring bill with frequency `bimonthly` or
  longer has no `fundCategoryId`: "N irregular bills aren't funded yet"
  with amount/next-date/frequency — links through to Bills.
- `FundRowItem` shows mode, linked bill names/dates, warning text, and
  negative `saved` in warn color.

### Fund editor (`Budgets.tsx` `FundEditor`)

- Mode toggle Manual / Auto. Auto hides the monthly + target inputs and
  shows the linked bill (name, amount, next date) and this month's computed
  contribution. Manual shows the monthly input plus, when a bill is linked,
  the `suggestedMonthly` hint.
- Lists linked bills read-only ("manage links from the bill in Bills").
- Auto with no linked bill shows the warning and a pointer to Bills.

### Elsewhere

- Spending tab, category detail, donut, TxnDetail, CategoryPicker: no
  changes — fund categories behave as normal categories.
- Home: optional — if card 3 has room, a one-line "set aside $X this month".
  Not required for v1.

## Edge cases & decisions

- **Overspend:** `saved` may go negative; auto contributions rise to catch
  up. Never touches the monthly budget beyond the normal exclusion. Show
  negative saved prominently.
- **Fully funded:** auto contributes 0; UI shows "$0 needed" not a blank.
- **Contribution in spend month:** still counts (you're saving for the next
  cycle); the bill's spend drops `saved` in the same month. Order within the
  month doesn't matter — math is monthly-granular.
- **Price changes:** auto uses the latest amount for all reconstructed
  months (approximation); going forward it self-corrects.
- **Manual bill nextDate drift:** math derives obligations from the
  stepped schedule, so a stale `nextDate` only affects display, not
  contributions — but users should still keep it current for the Bills view.
- **Deleting a fund category:** existing `deleteCategory` reassigns txns;
  must also clear `fundCategoryId` on any RECUR records pointing at it.
- **Unlinking the only bill from an auto fund:** allowed; fund warns
  `'no-bill'` and contributes 0 until relinked or switched to manual.

## Test plan

`lib/budgets.test.ts`:

- auto yearly $1200, fundStart 6 months out → $200/mo; saved reaches $1200
  in bill month.
- spend mid-cycle → subsequent contributions rise to compensate.
- fully funded → 0 contribution; after spend, cycle resumes ~amount/12.
- manual unchanged; `setAside` sums correctly; past-month views recompute.
- auto + amount 0 → warning, 0 contribution.

`lib/recurring.test.ts` / new:

- link validation (non-fund category rejected; second bill on auto fund
  rejected; manual fund accepts many).
- retro-categorize skips `userEdited` and split txns; returns count.
- stamp-loop categorization respects user edits.

Manual-bill matcher: name/amount matching, userEdited guard.

## Rollout

Per AGENTS.md: `cd backend/src/api && npx tsc --noEmit && npx vitest run`;
`cd web && npx tsc --noEmit && npm run build`; `cd backend && sam build`;
deploy **both** `dev` and `prod`.
