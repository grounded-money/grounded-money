# Household budget app: master spec

Start here. Details live in:

- [UI_SPEC.md](UI_SPEC.md): screens, visual style, behaviour, UI testing
- [BACKEND_SPEC.md](BACKEND_SPEC.md): AWS, security, data model, Plaid, calculations, API, backend testing
- [IMPORT_SPEC.md](IMPORT_SPEC.md): bringing in the Rocket Money CSV export

If documents disagree, this one wins on scope and order; the others win on detail.

## Goal

Replace Rocket Money for a two-person household with our own installable PWA: see balances and transactions, budget by month, track bills, net worth and goals, and get Slack updates. Cost target: $0.

**Success:** for one full month, balances and monthly totals agree with Rocket Money, and both of us use the app on our phones.

## Scope

**In:** bank and card linking, sync and refresh, net worth, manual assets and debts, transactions (search, categories, rules, splits, tags, notes, manual, ignore, tax deductible, CSV), monthly budgets, irregular expense funds, subscriptions and bills, calendar, payday view, spending insights, watch lists, goals, Slack budget warnings, price changes and weekly summary, desktop layout.

**Out:** rollover, separate partner logins, credit score and report, cancellation help, bill negotiation, automatic transfers, debt payoff planner, card due date tracker, AI advice, low balance, bill due and large charge alerts, widgets, offline use, home screen customization, education content.

## How to work

- One slice at a time, each delivering backend and UI together.
- A slice is done when its automated tests pass, it is deployed to `dev`, and the manual tests pass on a phone.
- Stop for review after each slice. Ask rather than guess when specs are unclear.

## Before coding (done by us, not the agent)

- [ ] Create the free GitHub organization for the app's own web address
- [ ] Apply for the Plaid Trial; get Sandbox keys
- [ ] Choose the AWS region with DynamoDB headroom
- [ ] Create the private Slack channel and webhook

## Slices

Manual tests use the `dev` stack and Plaid Sandbox (`user_good` / `pass_good`, or `user_transactions_dynamic` with any password for recurring data).

### 1. Sign in and install
Stack, Cognito with MFA, app shell, tabs, theme.
- [ ] Add to the home screen; it opens full screen.
- [ ] Sign in with a code on both phones. A wrong password is refused.
- [ ] Sign out; reopening shows sign-in.

### 2. Link banks and see balances
Linking, connection counter, accounts on Home, Linked accounts, daily snapshot.
- [ ] Link a Sandbox bank; accounts appear with group totals.
- [ ] "Cash after cards" equals checking minus cards.
- [ ] Connection count goes up by one, and does not change after closing and reopening.

### 3. Transactions
Sync, webhooks, refresh, Activity, search, filters, detail sheet (category, rename, note, ignore, tax deductible), Reconnect.
- [ ] Rename and recategorize a transaction, tap Refresh: your edit stays.
- [ ] Search by merchant and by amount.
- [ ] Refresh twice; no duplicates.
- [ ] Force a Sandbox login reset (script provided by the agent); Reconnect fixes it.

### 4. Organize
Custom categories, rules, tags, splits, manual entries, review queue (only if cheap).
- [ ] Create a "contains" rule applied to past items; the match count equals what changed.
- [ ] Split $100 into $60 and $40; a split totalling $90 cannot be saved.
- [ ] Add a cash purchase, then delete it.

### 5. Import and export
CSV preview, matching, undo, export.
- [ ] Import the made-up fixture; preview counts match the file.
- [ ] Import it again: nothing is added.
- [ ] A row with `new|another` shows two tags.
- [ ] Undo the batch; its rows disappear and edits elsewhere remain.

### 6. Budgets
Limits, expected income, Manage budget, budget card, spending chart on Home, pace.
- [ ] Set a $100 limit and add a $30 manual purchase: shows $70 left.
- [ ] Add $80 more: shows $10 over.
- [ ] Ignore the $80 from budgets: back to $70 left.
- [ ] Change the limit: next month shows the new one, last month does not.

### Milestone: go live
Deploy `prod`. Link real banks first (check the count: the limit is 10), then import the real export. Run alongside Rocket Money from here.
- [ ] Each account balance matches the bank.
- [ ] Last month's spending total matches Rocket Money; explain any gap.
- [ ] No duplicates where the import and bank history overlap.

### 7. Spending insights
Spending tab, donut, trends, frequent, largest, category detail, watch lists.
- [ ] Donut total equals the sum of the categories when none is negative.
- [ ] Turn "Include bills" off; the total drops by the bills amount.
- [ ] Credit card payments appear in no spending total.

### 8. Bills
Recurring detection, upcoming, all, calendar, payday view.
- [ ] Add a manual monthly bill; it appears on the right calendar day.
- [ ] Mark it not recurring; it goes away and stays away after Refresh.
- [ ] Payday view remainder matches the figures it lists.

### 9. Net worth
Summary, assets, debts, manual items, Home card 2.
- [ ] Add a $1,000 manual asset; net worth rises by $1,000. A debt lowers it.
- [ ] Toggle "Include home" and check the difference.

### 10. Goals and funds
Goals, Home card 3, irregular expense funds.
- [ ] Goal of $1,200 in 12 months with $0 saved shows $100 a month needed.
- [ ] Add saved money; the actual line moves and "to go" drops.
- [ ] Spend from a fund; its balance drops and budget spent is not counted twice.

### 11. Alerts
Slack messages, notifications screen, review banner.
- [ ] Cross 90% then 100% of a test budget: one message each, none on the next sync.
- [ ] Trigger the weekly summary by hand and compare it with the app.
- [ ] A price increase on a test bill sends one alert.

### 12. Finish
Desktop layout, loading, empty and error states, accessibility pass.
- [ ] Wide browser shows the rail and two columns.
- [ ] Airplane mode shows the error message, never $0.
- [ ] Both of us can do a week of normal use without opening Rocket Money.

Before cancelling Rocket Money: take a final CSV export and save copies of budgets and rules.

## Proposed, to confirm

- Fund math (BACKEND_SPEC section 5)
- Weekly summary Sunday 18:00
- "Left for savings" is computed, not editable
