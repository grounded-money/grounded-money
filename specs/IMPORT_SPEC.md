# CSV import spec (Rocket Money export)

Upload through the app. Never commit a real export to the repo; use made-up fixtures in tests.

## Columns

`Date, Original Date, Account Type, Account Name, Account Number, Institution Name, Name, Custom Name, Amount, Description, Category, Note, Ignored From, Tax Deductible, Transaction Tags`

| Column | Handling |
|---|---|
| Date | Transaction date, `YYYY-MM-DD` |
| Original Date | Keep; use for matching against Plaid |
| Account Type | `Cash` or `Credit Card` seen. Keep others as-is and flag |
| Account Name | Display only. May contain broken characters or a `...1234` suffix; clean both |
| Account Number | Last 4 digits, read as **text** (leading zeros) |
| Institution Name | With last 4, identifies the account |
| Name / Custom Name | Show Custom Name, else Name. Keep both |
| Amount | **Positive = money out, negative = money in** (same sign as Plaid) |
| Description | Raw statement text, used by rules |
| Category | Match by exact name (UTF-8, note curly apostrophes); create missing ones |
| Note | Free text. Copy |
| Ignored From | Blank = not ignored; `everything` = ignored from everything; `budget` = ignored from budgets only. List any other value in the preview and ask |
| Tax Deductible | A flag, not a category. `Yes` = true, blank = no |
| Transaction Tags | Separated by `\|`, e.g. `"new\|another"`. Split, trim, create missing tags |

## Rules

- Parse with a real CSV library. Rows have no ID.
- **Do not drop look-alike rows.** Rows sharing account, date and description may be splits or two real purchases. Import every row.
- `Credit Card Payment` rows are never spending or income.
- A negative amount in a spending category is a refund or reimbursement and reduces that category.
- Accounts not linked through Plaid are created as inactive so history is kept.

## Matching against Plaid history

1. Match account by institution and last 4.
2. Match one row to one Plaid transaction: same amount, date within 3 days.
3. Otherwise, if several rows with the same account, date and description add up to one Plaid amount, import them as a split of it.
4. On a match, keep the Plaid ID and take category, custom name, note, tags and ignore state from the CSV.
5. List uncertain matches for review. Never merge them silently.

Re-uploading the same file must add nothing: compare the count of identical rows already imported.

## Preview before saving

Row count, date range, accounts found, new categories, matches, splits, uncertain rows, unparsed rows. Nothing is written until confirmed. Each import can be undone as a batch.

## Not in the export columns

Rules, budget limits, goals, recurring settings and manual asset values. Enter these by hand. Months before launch show spending without budget limits.
