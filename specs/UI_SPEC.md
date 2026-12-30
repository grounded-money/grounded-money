# Household budget PWA: UI spec

For the implementing agent. This covers screens, layout, behaviour and visual style. Backend: AWS SAM, Lambda, DynamoDB, Plaid Trial, Slack. Frontend: installable PWA on GitHub Pages.

## 1. Rules

- One shared login for a two-person household. Online only, no offline data.
- The home screen is fixed. No customization.
- Budgets are by calendar month (America/New_York). Set once, apply to the current and all future months. An edit affects the current month onward; past months keep their limits. No rollover, except irregular expense funds.
- Out of scope: partner accounts, credit score and report, cancellation help, bill negotiation, automatic transfers, debt payoff planner, due date tracker, AI advice, chat, referrals, widgets, education.
- All sample numbers below are made up. Never commit real financial data or screenshots to the repo.
- Use our own name, icon, colors and wording. Do not use third-party app branding.

## 2. Visual system

Dark theme, calm and ledger-like. Numbers are the focal point.

| Token | Value | Use |
|---|---|---|
| `--bg` | `#14201D` | page |
| `--surface` | `#1E2D29` | cards, bars |
| `--line` | `#33463F` | dividers |
| `--text` | `#EEF3EF` | primary |
| `--muted` | `#A3B5AD` | secondary |
| `--accent` | `#5CC8B2` | actions, current data |
| `--accent-contrast` | `#10231F` | text and marks on accent backgrounds |
| `--prior` | `#4A6B86` | comparison data |
| `--good` | `#93D177` | under budget, income |
| `--warn` | `#F0B54D` | near or over limit |
| `--warn-contrast` | `#1A1206` | text on warning backgrounds |

- Type: Source Sans 3 (fallback `system-ui`), tabular figures. Hero amount 40/700, section title 18/600, row title 17/500, secondary 14/400.
- Spacing: 4px grid. Screen padding 16, card padding 20, row height at least 64. Card radius 14, sheets 20 (top), buttons 10.
- Icons: Lucide. Category icon sits in a 40px rounded square tinted 20% with the category color.
- Money: whole dollars in summaries (`$1,240`), cents in transactions (`$23.66`). Inflows show `+` in `--good`.
- Status is never color alone: add an icon or the words "over" / "left".
- Respect safe-area insets and reduced motion. Touch targets at least 44px.

## 3. Navigation

Bottom tab bar: **Home, Bills, Spending, Activity, More**. Active tab uses `--accent` plus a label.

More: Budgets, Net worth, Goals and funds, Watch lists, Categories/tags/rules, Linked accounts, Alerts, Import and export, Sign out.

Desktop (900px and up): tabs become a left rail; content in two columns, max width 1100px. Home: summary and accounts left, budget and recent activity right.

## 4. Home

Sticky header: settings gear (left, opens More), today's date `Wed, Dec 23` (center), bell with unread badge (right, opens Notifications).

Scrolling content, in order:

```
[ Review transactions · 3 to check          > ]
[ Summary carousel: card + next-card peek     ]
                  • o o
Accounts                          Add account
[ Checking          $3,200  v ]
[ Credit cards      $1,100  v ]
[ Cash after cards  $2,100  i ]
  gap
[ Savings          $12,000  v ]
[ Investments      $40,000  v ]
       Updated 5 hours ago · Refresh
[ Budget status card ]
Recent activity
[ 5 rows ]
[ See all ]
```

### 4.1 Review banner
Icon, title, count, chevron. Counts unreviewed transactions that are uncategorized or new. Hidden at zero. Opens the review queue (7.3).

### 4.2 Summary carousel
Swipeable, scroll-snap, loops, 3 dots. Each card has a label, hero amount, comparison at top right, chart, and footer row.

1. **Spent this month.** Comparison: "$400 less than last month" (same day of month), with check or up-arrow icon. Chart: cumulative daily spend as an `--accent` line ending in a dot at today, last month as a filled `--prior` area, budget as a dashed line labelled "Budget". Footer: "Payday in 1 day" with info button.
2. **Net worth.** Comparison: change over 30 days. Filled line chart with 4 gridlines. Footer: "View net worth".
3. **Goals.** Hero: total saved of total target (`$6,000 of $10,000`). Comparison: "On track" or "$300 behind plan". Chart for one goal at a time (chips pick the goal; default is the nearest target date): solid `--accent` line of actual saved to today, dashed `--prior` line of the planned path from start to target, a marker at the target amount and date, and a dotted projection at the recent pace. Text under the chart: "$4,000 to go, $500 a month needed". No goals: "Add a goal" button. Footer: "View goals".

### 4.3 Accounts
Grouped rows with totals that expand in place. Child row: institution logo (Plaid, initials fallback), account nickname, `···1234 | Bank name`, balance. Expanded groups end with "Add an account".
"Cash after cards" = checking total minus card balances; info button explains this.
A broken bank login shows a "Reconnect" chip on its rows (Plaid update mode).

### 4.4 Refresh line
Shows last sync time. Tapping Refresh shows a spinner, disables the control, and reports failures by bank.

### 4.5 Budget status card
- "You are **over budget**" or "You are **on track**", then hero `$59 over` / `$240 left`.
- Progress bar, spent (left) and budget (right).
- Two rows with progress rings: **Spending** and **Bills and utilities**, each showing amount spent and left/over.
- Pace line: "$30 a day for 8 days" (never below $0).
- Tap opens Budgets.

Overall budget = sum of bills and spending category limits.

### 4.6 Recent activity
Five newest transactions (row spec 7.1).

## 5. Bills tab

Segments: **Upcoming | All**. Header `+` adds a recurring item manually.

Upcoming:
- "Coming up" card: "4 charges, $210 in the next 7 days" and a two-week calendar. Today filled, dots per charge, `$` badge on paydays. Expand button opens a full month; tap a day to list its items.
- **Payday view** switch: "See what's safe to spend before your next paycheck." On: show next payday, checking balance, bills due before then, card balances, and the remainder.
- "Coming soon" rows: logo, name, relative date, amount (`~` if estimated), overflow menu (Edit, Mark not recurring, Change date or amount).

All: every subscription and bill with frequency, monthly equivalent and yearly total. Price increases get a "Went up $2" chip.

## 6. Spending tab

- Range pills: **Week, Month, Quarter, Year**.
- Scrolling period picker, each with paired mini bars for income and spending. Selected period is outlined; initially scroll to the current period at the right edge.
- Card: Income, Total spent (expands to bills vs. spending), Net. Rows drill in.
- Budget status card (4.5).
Below the budget card, in order:

1. **Breakdown.** Tabs **Categories | Tags**. Switch "Include bills" (on by default). Donut with thin, uniform gaps between segments and "Total spent in December" plus amount in the center. List rows: icon, name, percent of spend, amount. A category with net refunds shows `+$40` in `--good`; a money-in icon marks rows containing refunds. Net-negative categories get no segment. First 4 rows, then "See more". Toggling bills updates affected sections in place with progress indicators; keep unaffected sections visible.
2. **Trends.** Category vs. 3 and 6 month average. Tapping a category opens its transaction detail.
3. **Frequent merchants.** Count badge (`6x`), name, average, total. Top 3, "See more".
4. **Largest purchases.** Hint: "Tap a transaction to ignore it." Top 3, "See more".
5. **Needs categorizing.** Uncategorized rows; tapping the icon opens the category picker. Hidden when empty.
6. **Not counted as spending.** Reimbursements, Transfers, Card payments, with totals and transaction counts beside each name. Tapping a group opens its transactions. Tax deductible is a flag on a transaction and still counts as spending.

**Category or group detail:** back, title, star (adds to watch list), overflow. Default to the last month, with 3-, 6-, and 12-month options; both the monthly bars and transaction list use the selected range. Compact value labels above bars; current month highlighted. Ring with "Left to spend" and "Edit budget". Transaction list with sort menu (Newest, Oldest, Largest), CSV export, and a sticky total.

## 7. Transactions

### 7.1 Row
Category icon, name, `Dec 22 · Pending`, amount. Small icons before the amount mark recurring and ignored. Ignored rows are dimmed.

### 7.2 Activity tab
Sticky search (merchant, note, amount). Filter sheet: date range, account, category, tag, amount range, pending, ignored. Grouped by day. `+` adds a manual transaction (amount, date, name, category, account or Cash, note).

### 7.3 Review queue
One card per transaction: date, name, amount. Buttons **Skip** and **Categorize**; "Looks right" confirms. Progress "1 of 3". Build only if cheap; otherwise the banner opens a filtered list.

### 7.4 Detail (full-height sheet)
Header tinted with the category color: date (editable), close, "Pending" chip, name, large amount, raw statement text, category picker.

Group 1: Rename · Recurring (switch) · Ignore (No / From budgets / From everything)
Group 2: Tax deductible (switch) · Tags · Note · Create rule · Split · Reviewed (switch)

- **Split:** rows of category and amount; Save stays disabled until they total the original.
- **Create rule:** prefilled "name contains"; actions: set category, rename, tag, ignore. Option "Also apply to past transactions" with a match count.
- Tap saves immediately; show "Saved" or a retry message.

## 8. Budgets

- Header: settings, "Budgets", overflow (Edit budgets).
- Month chips, horizontal, each with a ring and check (under) or `!` (over).
- Budget status card (4.5), plus one plain note when over: "Over budget this month. $0 a day left to plan."
- **Spending** list: ring in category color, name, spent, `$85 left` or `$39 over` (warn). Refunds can make spent negative.
- **Irregular expense funds:** name, saved so far, monthly contribution, target.
- Pace marker: a tick on each bar showing how far through the month today is.

### 8.1 Manage budget (full screen)
Opened from "Edit budgets". Title, overflow, close. Every amount row shows the last month's actual under its name and a pencil to edit.

1. **Income:** expected monthly income.
2. **Budget breakdown**, with total: **Bills and utilities** (one limit), then **Spending**, a collapsible row showing overlapping category icons and "+7". Expanded, each category has its own limit. The Spending amount is their sum.
3. **Left for savings:** income minus total budget, computed, warn if negative. Last month shows actual income minus actual spend.

Edits save from the current month onward.

## 9. Net worth

Segments: **Summary | Assets | Debt**. Header `+` adds a manual item.

- Top card on each: total, 30-day change, chart, range **1M 3M 6M 1Y All**. Debt going down is good.
- Summary: Assets, Debt, Net worth rows with percent change. Switch "Include home".
- Assets: groups **Cash, Investments, Other** with subtotals. Manual items are editable and show "updated" date. Button "Add asset".
- Debt: **Credit cards** (balance, percent of limit used, APR if provided), **Loans** (balance, percent paid of original, APR). Hide any field the bank doesn't supply. Button "Add debt".

## 10. Seed categories

Bills and utilities (its own budget group). Spending: Auto and transport, Car maintenance, Charitable donations, Dining and drinks, Family care, Gifts, Groceries, Health and wellness, Home and garden, House supplies, Loan payment, Medical, Prepping, Shopping, and two personal "fun money" categories (named in the app, not in code). Also Income, Uncategorized, and the non-spending ones in section 6.

## 11. Other screens

- **Notifications:** "To do" cards (categorize: Dismiss / Categorize), then unread and earlier items: budget warnings, price changes, weekly summary. Same events go to Slack.
- **Goals:** name, target, start and target dates, saved, progress, needed per month, and the same actual vs. plan chart as Home card 3. Saved amount is manual or linked to one account. Store a daily snapshot per goal for the actual line.
- **Watch lists:** merchant or category, this month, monthly average, small chart. No limit.
- **Categories, tags, rules:** header with back and `+`; tabs for the three.
  - Categories: icon, name, chevron. Custom ones first, then defaults (rename or hide). "New category" button: name, icon, color, group. Deleting asks where its transactions go.
  - Rules: card per rule with "12 matching", "Name **exactly matches** X" or "**contains** X" (condition in `--accent`), action chips, chevron. Actions: change category (including Income), assign to bill, rename, tag, ignore.
- **Linked accounts:** "3 of 10 connections used" (counts every connection ever made). One card per bank login: logo, bank, "Last synced 2 days ago", Reconnect if broken. Account rows: type icon, nickname, `···1234 | Checking`, overflow (rename, hide). Card footer: "Unlink" link and "Add account" button. Add account uses Plaid update mode on the same connection. Unlink warns that it does not free a connection slot.
- **Alerts:** budget warning threshold (default 90% and 100%), price changes, weekly summary day and time.
- **Import and export:** upload CSV, preview, confirm, as defined in `IMPORT_SPEC.md`. Export CSV.
- **Sign in:** email, password, MFA code.

## 12. States

- Loading: skeletons shaped like the content.
- Empty: say what to do ("No goals yet. Add one.").
- Offline or error: "Can't reach your data. Try again." Never show zero in place of unknown.
- Short history: charts say "Builds as data comes in."

## 13. Components

`AppHeader, TabBar, Card, SummaryCarousel, SpendChart, GoalChart, DonutChart, RuleCard, LineAreaChart, BarPeriodChart, ProgressBar, ProgressRing, AccountGroup, TransactionRow, BottomSheet, SegmentedControl, MonthCalendar, EmptyState, Skeleton`

## 14. Testing

Build order and manual tests are in `MASTER_SPEC.md`.

- **Component:** money and date formatting, over/left states, negative spent, split validation, empty, loading and error states.
- **Charts:** check with no data, one point, all zeros and negative values.
- **End to end** (Playwright, mocked API): sign in, edit a transaction, set a budget, import a file.
- **Devices:** iPhone and Android installed PWA; 360px and 1200px widths; safe areas.
- **Accessibility:** keyboard use, labelled controls and charts, contrast at least 4.5:1, status not shown by color alone.
