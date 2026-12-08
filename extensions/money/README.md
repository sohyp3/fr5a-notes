# Money

A simple personal ledger for fr5a. Your books are kept as ordinary notes in your workspace, so they sync with git, can be encrypted and can be hidden from AI like any other note.

## Using Money

### Install

Build the package with `bun run ext money` (it lands in `out/ext/money.fr5ax`), then in fr5a open Settings → Extensions → Install from file… and pick it. The install screen says what it means: an extension can read and change all your notes. Install it on each device you want it on; installs don't sync, the data does.

Money then shows in the title bar's view switcher (the wallet icon). Switch back to your notes from the same switcher.

### Books

A book is a separate set of accounts, for example Personal and Business. The first time, Money asks you to create one: give it a name and a default currency (USD unless you pick another). Each book is a folder `Money/<Book>/` in your workspace. That folder is kept out of the notes list, tags and search, but it's still part of your workspace.

Each book has:

- **accounts** that hold money: cash, a bank account, a credit card. An account is an asset or a liability and has its own currency. A credit card is a liability and shows a negative balance when you owe on it;
- **categories** that collect spending or income: Groceries, Salary. They have no balance;
- **presets**, ready-made transactions such as "Coffee −3.50 Cash → Eating out".

Manage them in the Manage tab, along with the book's settings.

### Adding fast

The add form sits on the home screen next to your balances. Type the amount, pick where the money comes from and where it goes, and press Add. The form stays open for the next one.

- `-` or `+` in an empty amount field sets the sign (spending or income). The amount takes simple sums: `12+3.50-1`.
- Enter in the amount moves on to the next field. Ctrl+Enter (Cmd+Enter on a Mac) adds the transaction from any field.
- From and To are fuzzy pickers: type a few letters, use the arrows and Enter. Things you use often rank higher. If nothing matches, the last row offers to create a new account or category with that name.
- Leaving a picker with Tab (or a click elsewhere) picks the only match when exactly one entry matches, or the exact match among several. Otherwise the field stays as typed and turns red until you fix it.
- A preset fills the whole form in one tap; change anything before you add it.

### Editing

Tap or click any transaction to edit it. The same form opens with Save and Delete. Escape closes it without saving.

### Transactions

The Transactions tab lists every transaction with filters (search, period or dates, expense / income / transfer, accounts and categories). On desktop and tablets it's a grid you can edit in place. On phones it's a list; tap a row to edit.

### Reconcile

When your bank shows a different balance than Money, open the account's menu and choose Reconcile…, then type the real balance. Money adds one adjustment transaction (in the Adjustments category) for the difference and remembers the reconciliation, so the account shows when it was last reconciled. Ticking off single transactions isn't there yet.

### CSV export and import

- **Export CSV** (Transactions tab) saves the book's transactions as a CSV file. On desktop you pick where. On Android and iOS it goes to `Documents/fr5a/`; on older Android phones that don't allow that, it goes to the app's own folder `Android/data/<app>/files/fr5a/`, and Money tells you which. On the web it's a normal download.
- **Import CSV** (Transactions tab, or Book settings) reads a bank's export: you map its columns (date, amount or debit / credit, description) and the date format, choose the account, and check the preview. Rows already in the book, or repeated in the file, are marked and left unticked. A file exported from Money imports back without any mapping.

### Privacy

In Book settings:

- **Encrypt this book** encrypts every note in the book's folder with your fr5a encryption key. While the vault is locked, Money shows an Unlock button instead of that book.
- **Hide from AI** keeps the book away from cloud AI providers. Hiding from AI always encrypts the book too (that's an fr5a rule), so it needs encryption set up first; Money asks you to set it up if it isn't.

A book that's neither is a plain note that the AI assistant can read, like your other notes.

### Home-screen widget (Android)

In Book settings → Home-screen widget, choose Quick add (a button that opens the add form) or Quick add + balances (also the book's total and up to two accounts you tick). Add the fr5a widget to your home screen from Android's widget picker. The widget shows one book at a time; turning it on in another book moves it there. What the widget shows is stored outside your notes and isn't encrypted, so for an encrypted book Money asks before it puts balances there, and shows "Locked" while the vault is locked.

### Sync

Money needs nothing special: the book notes sync with the rest of your workspace. Each device writes only to its own log note (`Money/<Book>/log-<device>.md`), so two devices never edit the same file and syncing never conflicts, even for encrypted books. After a pull, Money reads every device's log and shows the combined result.

The Money folder is `Money/` by default. You can change it per device in Book settings → Money folder; use the same folder on every device that should see the same books.

## For developers

Sources: `src/main.ts` is the small startup bootstrap (`main.js`: registers the view, claims the Money folder, relays widget presses); `src/app.ts` + `App.svelte` + `store.svelte.ts` are the UI and store (`app.js`, loaded when the view opens); `src/grid/` is the Jspreadsheet grid (`grid.js`) and `src/csv/` the CSV reader and mapper (`csv.js`), each loaded on first use. `src/ledger/` is the pure model (no host, no Svelte), tested with vitest next to each file. See `docs/extensions.md` for the package format and the host API.

### Files

```
Money/                       (root, per-device setting)
  Personal/                  (one folder per book)
    log-k3x9.md              (this device's log)
    log-0z7q.md              (another device's log)
```

A device id is four random base-36 characters, made once per device and kept in the extension's state. A device creates its log the first time it writes to a book.

### Op lines

A log note starts with a header, then one operation per line:

```
<!-- fr5a-money: 1 -->
# Money log · Pixel 8

- 2026-12-01T09:12:30.512Z book book {"currency":"USD"}
- 2026-12-01T09:12:30.513Z account a-k3x9-miw2x1k07 {"currency":"USD","kind":"asset","name":"Cash","opening":"40.00"}
- 2026-12-01T09:12:30.514Z category c-k3x9-miw2x1k1z {"kind":"expense","name":"Eating out"}
- 2026-12-02T08:03:11.020Z tx t-k3x9-miwe9k8a3 {"amount":"3.50","date":"2026-12-02","from":"a-k3x9-miw2x1k07","note":"Coffee","to":"c-k3x9-miw2x1k1z"}
- 2026-12-03T18:40:02.004Z del t-k3x9-miwe9k8a3 {}
```

Each line is `- <ISO timestamp> <kind> <id> <JSON>` (`opLine` / `parseLog` in `src/ledger/ops.ts`). The JSON keys are sorted, newlines in text become spaces, and `#` is written as `#` so fr5a's tag indexer never sees a tag in a log. Lines that don't parse are skipped, and unknown kinds are kept as they are, so a log written by a newer version still reads.

Kinds and their data:

| Kind       | Data                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `book`     | `currency` (id is always `book`)                                                                                                                                                      |
| `account`  | `name`, `kind` (`asset` / `liability`), `currency`, `opening` (signed), optional `archived`, `order`                                                                                  |
| `category` | `name`, `kind` (`expense` / `income`), optional `archived`                                                                                                                            |
| `preset`   | `name`, `sign` (`-` / `+`), optional `amount`, `from`, `to`, `note`                                                                                                                   |
| `tx`       | `date` (`YYYY-MM-DD`), `amount` (positive), `from`, `to` (account or category ids), optional `toAmount` (the `to` account's currency, for a cross-currency transfer), `note`, `recon` |
| `recon`    | `account`, `date`, `balance` (signed, the real balance), optional `adjustment` (the adjustment tx id)                                                                                 |
| `del`      | `{}`: deletes the id                                                                                                                                                                  |

Amounts are canonical decimal strings in the account's currency (`"3.50"`, `"-1250"` for JPY) and integer minor units (cents) in all math (`src/ledger/amount.ts`); there are no floats anywhere. Totals are per currency, with no exchange rates.

### Fold rule

`fold` (`src/ledger/state.ts`) reads the ops from every log in the book. Each op carries the whole record, not a change, so for each id the newest op wins: the greatest timestamp, then the greatest log file name as a tie-breaker, so every device gets the same result. A `del` removes an id only when it's the newest op for it, so a later edit brings it back. Editing a transaction appends a full new `tx` op with the same id; nothing is ever rewritten in place except this device's own log.

### Ids

`newId(prefix, device)` makes `<prefix>-<device>-<base-36 ms><2 random base-36>`: `a` account, `c` category, `p` preset, `t` transaction, `r` reconciliation. The device part keeps ids from two devices apart; the store bumps the time on a clash. Two ids are fixed: `book` and the Adjustments category `c-adjust`.
