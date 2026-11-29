# PROGRESS — Barakah Store (বারাকাহ স্টোর)

Phase checklists copied from `PLAN.md` §14. Tick an item only when it is finished and checked.

## Phase 0 — Foundation
- [x] Tauri 2 + React + TS strict + Vite + Tailwind + shadcn scaffold; ESLint + Prettier.
- [x] Rust DB bridge (§4.2) with migrations runner and `0001_init.sql`; `Db` interface + Tauri impl + Node test impl.
- [x] Domain utils: money, digits, phone, dates (Asia/Dhaka), hlc, uuid v7, search normaliser — with tests.
- [x] Base repository helper that stamps sync columns and enqueues outbox in the same batch.
- [x] i18n (bn default, en) with glossary keys; fonts bundled; font/size/digits settings applied through CSS variables.
- [x] App shell: sidebar, top bar, routes with placeholder pages, toast, confirm dialog, `MoneyText`/`QtyText`/`DateText` components.
- [x] Device identity (device_id, device_code 'A' by default) created on first run.
- **Accept:** app opens on Win/Mac/Linux dev builds, Bangla renders correctly in all 4 font options, switching language/font/size works instantly, tests pass.

**Status (2026-11-26):** built and checked on macOS. `typecheck`, `lint`, 47 Vitest tests, `build`, `cargo check` and 7 `cargo test` tests all pass.

Checked by running the app on macOS:
- [x] App opens; database, device identity (code A), outbox row and WAL mode are created on first run.
- [x] Bangla renders correctly in all 4 font options.
- [x] Language, font and text size switch instantly and are saved.

Not checked yet:
- [ ] Windows and Linux dev builds (no such PC available yet; CI arrives in Phase 8).
- [ ] 1366×768 layout on a real low-end PC.
- [ ] "Reset to default" confirm dialog and toast (built, not clicked through).

Moved to later phases:
- `npm run seed:demo` → Phase 1 (needs the product/customer repositories).
- Backup chip and alert bell in the top bar → Phases 3 and 4. The sync chip shows "সিঙ্ক চালু নেই" until Phase 7.
- Plugins `notification`, `dialog`, `opener` are added in the phase that first uses them.

Decisions made in Phase 0:
- TypeScript pinned to 5.9 (typescript-eslint does not support 7 yet); React 18 as PLAN §3 says.
- Rust already has all §4.2 commands, including backup / validate / restore (UI comes in Phase 3).
- Tests: only essential ones from now on (money, stock, ledgers, sync, backup), at the owner's request.

## Phase 1 — Masters: companies, SRs, products, batches, customers
- [x] Company CRUD (+ deactivate), SR CRUD inside company, visit days picker (week starts Saturday).
- [x] Product CRUD on two separate menus/screens (মেডিসিন, ভ্যারাইটিজ) sharing one implementation, duplicate check, search with ranking, virtualised list, filters.
- [x] Opening stock (batch + expiry MM/YYYY + qty + cost), product detail with batches & movements, stock adjustment, expired write-off.
- [x] Customer CRUD, duplicate phone warning, search; sub-menu screens সব কাস্টমার / বাকি / ভিআইপি with the VIP toggle (the বাকি screen gets its payment actions in Phase 2).
- [x] Alternatives (same generic) lookup.
- **Accept:** owner can enter 50 real products with batches and see correct stock and nearest expiry; Bangla/English digits both accepted in every number field.

**Status (2026-11-26):** built and checked on macOS with demo data. `typecheck`, `lint`, 52 Vitest tests, `build`, `cargo check` and 7 `cargo test` tests all pass.

Checked by using the running app with the demo shop (`npm run seed:demo`: 12 companies, 12 SRs, 300 products, 100 customers):
- [x] Company list with SR and product counts.
- [x] Medicine list (275 rows, virtualised): stock as "৫১ পাতা ২ পিস", nearest expiry, MRP, rack.
- [x] Product detail: batches, alternatives of the same generic, stock history.
- [x] Opening stock dialog: saved batch T77 (09/2027, 5 strips 3 pieces); stock went from 51 পাতা 2 পিস to 56 পাতা 5 পিস.
- [x] কাস্টমার → বাকি: only customers with a due, total due, VIP star.
- [x] List queries on the demo seed take under 100 ms (tested).

Built and covered by repository tests, but not clicked through in the app yet:
- [ ] Add/edit forms for company, SR (visit days), product (medicine and variety) and customer (duplicate-phone warning).
- [ ] Stock adjustment and expired write-off dialogs; deactivate/activate confirms.
- [ ] ভ্যারাইটিজ list, company detail page, ভিআইপি screen, list filters.
- [ ] The acceptance run with 50 real products (demo products used instead, at the owner's request).

Moved to later phases:
- Sales chart on the product page and the customer detail page (statement, payments) → Phase 2.
- "কোম্পানিতে ফেরত" and the company tabs for purchases / ledger / order list → Phase 5.
- "স্টক মিলান" stock-count mode → Phase 6.
- Call / WhatsApp buttons next to phone numbers → Phase 2 (needs the `opener` plugin).

## Phase 2 — Sales (POS) and dues
- [x] POS screen per §8.3 with keyboard flow, FEFO allocation, loose/pack toggle, expired block, alternatives on out-of-stock.
- [x] Sale save (atomic), invoice numbers (with counter repair, §7.5), holds, sales list, sale detail, void, copy-to-new.
- [x] Customer return of some items (§7.4): cash refund or ledger credit.
- [x] Customer ledger: sale due, receive payment, opening due, adjustment; promises; statement with running balance.
- [x] WhatsApp reminder + call buttons; template in settings.
- [x] Memo print (80 mm + A5).
- **Accept:** a sale with 5 items (one split across 2 batches, one loose) updates stock and dues correctly; void restores both; a 3-item sale can be done in < 20 s with keyboard only.

**Status (2026-11-26):** built and checked on macOS with demo data. `typecheck`, `lint`, 61 Vitest tests, `build`, `cargo check` and 7 `cargo test` tests all pass.

Checked by using the running app (demo shop plus 272 demo sales from `npm run seed:demo -- --sales`):
- [x] A 3-item sale by keyboard only (search → Enter → quantity → Enter, Tab to switch to loose pieces, Ctrl/Cmd+S): saved as A-000273, total ৳657, cart cleared, focus back on search.
- [x] Sales list with today / 7 days / 30 days / all, totals and due.
- [x] Sale detail page with void, return, copy and print buttons.
- [x] Customer page: balance, credit limit, statement with running balance and memo links.

Covered by tests, not clicked through in the app:
- [ ] 5-item sale with a line split across two batches and a loose line; void restores stock and due (tested in `tests/db/sales.test.ts`).
- [ ] Customer return (cash / credit), "বাকি জমা নিন", "কবে দিবে", hold and resume, copy to new sale, out-of-stock alternatives, oversell confirm.
- [ ] Memo printing on real paper (80 mm and A5) and the call / WhatsApp buttons.
- [ ] Shop details and sale settings cards in Settings.
- [ ] Timing a 3-item sale under 20 s with a person at the keyboard.

Moved to later phases:
- Printing the customer statement and the "আজকের তালিকা" reminder list → Phase 4 (dashboard / alerts).
- Balance adjustment has repository support but no button yet.

## Changes made after Phase 1 at the owner's request
- Company list split into two sub-menus (মেডিসিন / ভ্যারাইটিজ) with separate SR name and SR mobile columns; search also finds SRs.
- Customer lists got filter buttons সব / বাকি আছে / বাকি নেই; filter tabs sit on the right of the search row.
- Product tables reordered (text columns first, numbers last), stock badges, purchase-price column, category dropdown for variety.
- New default text size "মাঝারি" (15px); default font Noto Serif Bengali; navy theme with light and dark versions.
- Every page uses the full content width.

## Phase 3 — Backup, restore, setup wizard, PIN
- [x] Backup to chosen folder (auto + manual), retention, pen-drive backup, backup chip and warnings.
- [x] Validate + restore flow with pre-restore safety copy.
- [x] CSV full export (ZIP).
- [x] First-run setup wizard (§8.11, except the "join existing shop" path → Phase 7).
- [x] PIN lock + idle lock.
- [x] `docs/BACKUP_GUIDE_BN.md` (Google Drive for Desktop install, choosing the folder, pen drive, how to restore, Linux note).
- **Accept:** delete the DB file manually → restore from backup → all data back; backup while a sale is being saved never produces a corrupt file (integrity_check ok).
- 👉 After Phase 3 the shop can start using the app for real.

**Status (2026-11-26):** built on macOS. `typecheck`, `lint`, 64 Vitest tests, `build`, `cargo check` and 9 `cargo test` tests all pass.

Checked in the running app:
- [x] The first-run setup wizard appears (steps 1 and 2 looked at: language and font, shop details).

Covered by tests, not exercised in the app:
- [ ] Backup → validate → restore round trip, damaged file rejected, pre-restore safety copy (Rust tests).
- [ ] Retention only deletes this device's own backup files (Rust test).
- [ ] CSV ZIP export (Rust test).
- [ ] PIN hashing and checking; backup-folder and "stale backup" rules (Vitest).

Seen after the owner used the app (2026-11-26):
- [x] Setup wizard finished; backup folder chosen; PIN set.
- [x] Two backups written to the chosen folder (`barakahstore_A_2026-11-26_1346.db`, `…_1347.db`); the newest passes `integrity_check` and holds 300 products and 273 sales.
- [x] Top-bar backup chip shows today's date.

Still not tested (need a person: native folder/file pickers and real folders):
- [ ] Choosing a backup folder, "এখনই ব্যাকআপ নিন", pen-drive backup, automatic backup on close / daily / every 100 sales.
- [ ] Restore from the app: pick file → see shop, date, counts → type to confirm → app reloads.
- [ ] The two acceptance checks: delete the DB file then restore; backup while a sale is being saved.
- [ ] Wizard steps 3–5 and finishing it; PIN lock screen, idle lock, changing and removing the PIN.
- [ ] Top-bar backup chip.

Moved to later phases:
- "Join an existing shop" in the wizard → Phase 7 (the wizard offers "restore from backup" instead).
- "পিন ভুলে গেছেন" via Firebase sign-in → Phase 7 (for now it explains how to recover from a backup).
- "ডেটা ফোল্ডার খুলুন" button → not built; the path is shown in Settings.

## Phase 4 — Dashboard, alerts, notifications
- [x] `computeAlerts` with all alert types in §8.2, dismissals, deep links to filtered lists.
- [x] Today's numbers on dashboard.
- [x] Daily summary OS notification at configured time; tray/minimise; optional autostart.
- **Accept:** fixtures with expiring batches, low stock, promises today, SR visit today and an expiring licence all show correctly and the notification fires once.

**Status (2026-11-26):** built and checked on macOS with demo data. `typecheck`, `lint`, 66 Vitest tests, `build`, `cargo check` and 9 `cargo test` tests all pass.

Checked in the running app:
- [x] Dashboard opens by default with today's numbers (sales, profit, cash received, due given, due collected) and quick buttons.
- [x] Alert cards for expired, expiring in 7 days, out of stock and over credit limit show real demo data, with counts, "see more" links, call / WhatsApp and hide buttons.
- [x] Alert bell in the top bar shows the count (75 on the demo shop).

Covered by a test, not all seen in the app:
- [ ] All ten alert kinds from one fixture, including promises today / missed and SR visit today; hide-for-today returns the next day (`tests/db/alerts.test.ts`).
- [ ] Today's numbers add up (same test file).

Not tested:
- [ ] The daily OS notification actually appearing (the app recorded an attempt today; whether macOS showed it was not observed).
- [ ] Clicking a card's "see list" link lands on the filtered product list; the hide button; call / WhatsApp buttons.
- [ ] "Open the app when the computer starts" switch.

Not built in this phase:
- Tray icon / minimise-to-tray: left out; notifications only arrive while the window is open.
- A second notification for new urgent items during the day.
- Alerts that depend on later phases: licence renewal and expenses (Phase 6), SR order list button (Phase 5), sync-not-done and wrong-clock (Phase 7).
- Product alert "see list" links open the মেডিসিন list only; variety products appear as single items on the dashboard.

## Phase 5 — Purchases, SR orders, company payable
- [x] Purchase entry per §8.5 creating batches and movements, free qty, price update checkbox.
- [x] Supplier ledger: purchase due, payments, return to company, opening payable.
- [x] Order list per company (suggested qty, print, copy, WhatsApp to SR).
- [x] Purchase void rules.
- **Accept:** purchase of 10 lines updates stock, batches and payable; order list for an SR-visit-day company is correct.

**Status (2026-11-26):** built on macOS. `typecheck`, `lint`, 70 Vitest tests and `build` pass (no Rust changes in this phase).

Checked in the running app:
- [x] "মাল কেনা → নতুন কেনা" opens and lists the companies (seen while the owner was using it).

Covered by tests (`tests/db/purchases.test.ts`), not clicked through in the app:
- [ ] Purchase adds stock, batches and payable; free units; price update; same batch reused.
- [ ] Void allowed until something is sold, then blocked.
- [ ] Opening payable, payments, return to company and the running balance.
- [ ] Order list contents and suggested quantities.

Seen after the owner used the app:
- [x] One purchase saved from the screen (total ৳2,136, paid ৳2,000, due ৳136); the due appears in the company ledger and the paid amount in the cash book.

Not tested:
- [ ] A 10-line purchase (the plan's acceptance check).
- [ ] Company page tabs (কেনা, লেনদেন, অর্ডার লিস্ট); copy, WhatsApp and print of an order list; "start a purchase from this list".
- [ ] "কোম্পানিতে ফেরত" on the product page.

Decisions made in this phase:
- Voiding a purchase cancels only the unpaid part; money already paid is treated as returned by the company.
- A voided purchase's stock leaves as a `supplier_return` movement (the schema has no separate type).
- Free quantity is typed in the same unit as the quantity (packs).

## Phase 6 — Cash book, reports, licences, import
- [x] Cash entries, day cash view, cash reconciliation.
- [x] All reports in §8.9 with print + CSV export.
- [x] Licences CRUD + alerts.
- [x] **CSV import** for products (with opening stock) and customers (with opening due) using templates in `docs/templates/` (Appendix C); preview + error rows before commit; Bangla/English headers both accepted.
- [x] Stock count ("স্টক মিলান") mode.
- **Accept:** importing 2,000 products from CSV takes < 30 s and reports errors per row; profit report matches hand-calculated fixture.

**Status (2026-11-26):** built on macOS. `typecheck`, `lint`, 77 Vitest tests, `build`, `cargo check` and 9 `cargo test` tests all pass.

Checked in the running app (demo data):
- [x] ক্যাশ হিসাব: opening cash, the day's lines and closing cash add up (৳1,03,844 + ৳3,605 − ৳2,000 = ৳1,05,449).
- [x] রিপোর্ট: the sales report by day with totals, and the profit-and-loss report, render with real figures.

Covered by tests (`tests/db/phase6.test.ts`), not clicked through:
- [ ] Cash day with every kind of entry, voided sale excluded, closing carried to the next morning.
- [ ] Profit and loss against a hand-calculated example with a return and expenses (plan acceptance).
- [ ] CSV import: English and Bangla headers, per-line errors, duplicates skipped, companies created; 2,000 products well inside 30 s (plan acceptance).
- [ ] Customer import with opening due; stock count writes only the differences and is all-or-nothing.
- [ ] Licence renewal alert.

Not tested:
- [ ] Adding and removing cash entries, setting opening cash and the reconcile box from the screen.
- [ ] The other eight reports on screen; printing a report; CSV export of a report.
- [ ] Licences card, import card (file picker, preview, run) and the stock-count screen.

Not built / simplified:
- Stock movement report lists all products in the date range (newest 3,000 lines); per-product history is on the product page.
- Reconcile shows the difference only; it is not saved as an entry.
- Opening cash is stored per computer (not synced).
- Stock count is typed in the smallest unit (pieces), one line per batch.

## Phase 7 — Cloud sync
- [x] Firebase init from stored config, sign-in screen, sign-out, connection test.
- [x] Push/pull engine (§11.4–11.5), HLC receive, outbox backoff, `onSnapshot` optional.
- [x] Sync status chip, "এখনই সিঙ্ক", sync log screen (last 100 events, errors in Bangla).
- [x] Clock-skew guard, quota guard.
- [x] Join-existing-shop flow (§11.6) incl. restore-then-delta path; device code allocation; reset of the copied device identity (§11.6 step 5).
- [x] Firestore rules file + `docs/FIREBASE_SETUP_BN.md`.
- [x] Sync simulation tests (§13).
- **Accept:** two devices offline for a day each make sales and edit the same customer; after both come online, both show identical stock, dues and customer data; quota counters stay under limits.

**Status (2026-11-26):** built on macOS. `typecheck`, `lint`, 84 Vitest tests, `build`, `cargo check` and 9 `cargo test` tests all pass. **Nothing in this phase has run against a real Firebase project yet.**

Checked in the running app:
- [x] The app starts with the sync code loaded; the top bar shows "সিঙ্ক চালু নেই" while no project is connected.

Covered by the sync simulation tests (`tests/db/sync.test.ts`, with an in-memory stand-in for Firestore that applies the same "newer stamp wins" rule as the security rules):
- [ ] Two devices sell offline and edit the same customer; after syncing both hold identical data (plan acceptance, simulated).
- [ ] Rows arriving in the wrong order; restore an old backup then pull; invoice numbers never reused.
- [ ] Joining from a backup gives the computer its own identity and code.
- [ ] Daily free-limit guard; wrong-clock guard holds master data but sends ledger rows.

Not tested (needs the owner's Firebase project and a second computer):
- [ ] The Firebase connection itself: config, sign-in, security rules, upload, download, paging.
- [ ] The sync card in Settings, the sync log, the top-bar chip changing state.
- [ ] "আগের দোকানের সাথে যুক্ত করুন" in the setup wizard, both paths.
- [ ] The plan's acceptance check with two real devices.

Not built / simplified:
- No live `onSnapshot` listener (optional in the plan); other devices' changes arrive on the 1-minute timer.
- "পিন ভুলে গেছেন" via Firebase sign-in is not built; recovery is still by restoring a backup.
- Importing the config from a file is not built; it is pasted (and copied with "কনফিগ কপি").
- The connection test only reads; the first upload is the write test.

## Changes made after Phase 7 at the owner's request (2026-11-26)
Built and covered by tests (92 Vitest tests pass); none of these were clicked through in the app.
- "টাকা পরিশোধ" reachable from the company list, the company page header and the purchase page, with a choice of which SR took the money.
- Medicines have a "কী কাজে লাগে" field (migration 0004), searchable, with its own list column.
- Returns adjust the invoice: on a sale (refund taken off the due first, rest cash) and on a purchase ("মাল ফেরত দিন").
- A purchase return worth more than the payable stays as money the company owes (default), collected later with "টাকা ফেরত পেলাম"; cash-now is the other choice.
- Purchase list: period tabs (আজ / ৭ দিন / এই মাস / এই বছর / সব) with buying-cost summary cards; new "মাল কেনা" report; "এই বছর" quick range on all reports.
- "মাল কেনা → ফেরত লিস্ট": everything returned to companies (medicine and variety) with a reason (মেয়াদ শেষ / নষ্ট / টাকা কম / অন্যান্য), value and company; matching report.
- The app's own calendar date picker replaces the system one everywhere.
- Top strip (salam, Bismillah, English/Bangla/Hijri date, clock) and a rotating notice pill in the top bar; seen in the running app.
- Global search box in the top bar (Ctrl+K) with a popup over products, customers, companies/SRs and sale memos; opened and searched in the running app.
- QR button beside every mobile number (customer list and page, company and SR numbers, dashboard SR visits): popup with a call QR and a WhatsApp QR, drawn locally. Built after 0.2.0 (2026-11-28); not seen in the app and not scanned with a phone.
- Search by sound in either script (migration 0005, local `search_keys` table): tested in Vitest, not tried in the app. Irregular English spellings (Unilever, ACI) do not match their Bangla form.

## Phase 8 — Packaging and release
- [x] App icon (navy tile, gold crescent, white cross; source `src-tauri/app-icon.svg`), name, version, bundle settings (Windows NSIS, macOS universal dmg, Linux AppImage + deb). The version lives in `package.json`; `tauri.conf.json` reads it, `Cargo.toml` is kept equal by `npm run release`.
- [x] Windows installer bundles the offline WebView2 installer; installs per user (no admin).
- [x] GitHub Actions: `ci.yml` (push/PR: typecheck, lint, tests, build, cargo check + test) and `release.yml` (tag `v*` or manual: all three OS, attached to a draft release).
- [x] `npm run release -- patch|minor|major|x.y.z` (checks, version bump, commit, tag, push).
- [x] `plugin-updater` (owner asked for it, 0.2.0): checks the latest published GitHub release, top-bar button + settings card, asks first, backs up, installs, restarts. Signed with a key held in the repo secret `TAURI_SIGNING_PRIVATE_KEY` (copy at `~/.tauri/barakah-store.key` on the owner's Mac). Windows now ships two installers: small `setup.exe` (also the update file) and `offline-setup.exe` with WebView2 inside.
- [x] `docs/INSTALL_BN.md` and `README.md`.
- macOS is ad-hoc signed (`signingIdentity: "-"`) so Apple Silicon does not call it "damaged"; it is not notarised.

Checked on this Mac (2026-11-26):
- Universal build succeeds: app 17 MB, dmg 10 MB, arm64 + x86_64, signature valid, minimum macOS 10.15.
- dmg verifies and mounts with the Applications shortcut; the app copied out of it, started with an empty home folder, created its database (migration 5, integrity ok) and opened the setup wizard with the bundled Bangla fonts.

GitHub (2026-11-26): repo `zakariabinsaifullah/barakah-store` (public). CI passes. The first tag build failed on Windows (`npm ci` could not compile better-sqlite3); the release workflow now installs with `--ignore-scripts` and a manual run built all three. Draft release `v0.1.0` holds the dmg, AppImage, deb and the 289 MB Windows setup.exe (taken from that manual run).

Not checked:
- Windows and Linux installers were built but never installed or run (built only by GitHub Actions; the owner tests Windows by hand, including install with the internet off and that reinstall keeps the data).
- Opening the downloaded dmg on another Mac through Gatekeeper.

## Mobile banking service (PLAN §17)
### Step 1 — Wallets and transactions (2026-11-28)
- [x] Migration 0006: `mfs_accounts`, `mfs_transactions` (append-only, synced), `v_mfs_wallet_balance`.
- [x] `mfsRepo`: wallets, cash in / cash out / send money, charge, provider fee, customer credit into বাকি, commission estimate, match balance, commission received, cancel by reversal, drawer transfer and count, day figures, list and totals.
- [x] Screens: মোবাইল ব্যাংকিং → নতুন লেনদেন · লেনদেন লিস্ট · ওয়ালেট; ক্যাশ হিসাব → দোকানের ক্যাশ · মোবাইল ব্যাংকিং ক্যাশ · মোট ক্যাশ.
- [x] Shop cash book shows money moved to and from the mobile-banking drawer.

Tested (Vitest, 3 tests): wallet and drawer effect of each type, commission estimate, duplicate account, send-money rule, low-wallet block, customer credit and its cancel, summary totals, the two drawers and counting.
Not checked: every screen (none has been opened in the app), sync of the two new tables against real Firebase.

### Step 2 — Agents and float (2026-11-28)
- [x] Migration 0007: `companies.mfs_provider` (a distributor is a company with a provider; its SRs are the agents), `mfs_transactions` rebuilt with two more types (`agent_payment`, `agent_receipt`).
- [x] `recordAgentFloat` (e-money taken or given back, part cash, rest on the distributor's payable account) and `settleAgent` (cash paid or received later, from the mobile-banking drawer, ledger method `mfs_cash` so the shop cash book ignores it). Cancel reverses the wallet, the drawer and the account.
- [x] Screens: মোবাইল ব্যাংকিং → এজেন্ট লেনদেন; কোম্পানি ও এসআর → মোবাইল ব্যাংকিং (list, form with provider). The company page's pay/receive buttons use the mobile-banking drawer for a distributor; its statement names the float lines.
- [x] Distributors are kept out of the medicine/variety lists, the purchase form and product company pickers.

Tested (Vitest, 1 test): float on credit, later payment, return into the shop's favour, receipt, shop drawer untouched, cancel, provider mismatch, list separation.
Not checked: every screen (none opened in the app).

### Step 3 — Control and earnings (2026-11-28)
- [x] Alert kind `mfsLow`: a wallet below its warning level shows in the bell, the top-bar notices, the dashboard list and the daily notification.
- [x] Dashboard card: today's cash in, cash out and estimated earnings, each wallet's balance and the mobile-banking drawer (hidden until a wallet exists).
- [x] Daily limit per customer number (settings, per computer): the new-transaction screen shows what the number has already done today and warns past the limit; it never blocks.
- [x] Reports: "মোবাইল ব্যাংকিং" by day / month / provider (with commission received beside the estimate) and "মোবাইল ব্যাংকিং রেজিস্টার"; print and CSV like the others.
- [x] Customer page: a section with that customer's mobile-banking transactions.

Tested (Vitest, 1 test): low-wallet alert, per-number day total with a cancelled entry, limits setting, provider and day report, register.
Not checked: every screen (none opened in the app); the two new tables have not been synced against real Firebase.

All three steps of PLAN §17 are built. Flexiload is a separate, later plan.

## Delete with two confirmations (2026-11-28, owner's request)
- [x] `DeleteDialog`: step 1 asks; step 2 needs the word DELETE (or ডিলিট) typed before the button works.
- [x] `deleteRepo`: product, customer, company (with its SRs), wallet. Nothing is erased: an unused record gets `deleted = 1`; one with history gets `is_active = 0` so old memos and reports keep it. Refused while there is stock, a due, a payable, active products or a wallet balance.
- [x] Used for: delete product / customer / company / wallet (new buttons), remove SR, licence and cash entry, and cancelling a sale, a purchase and a mobile-banking entry.
- Sales, purchases and ledger rows still cannot be deleted, only cancelled (rules 8 and 9).

Tested (Vitest): unused vs. used vs. refused for product, company, customer and wallet. The dialog itself has not been tried in the app.

## Flexiload (PLAN §18), 2026-11-28
- [x] Migration 0009: `recharge_accounts`, `recharge_transactions` (append-only, synced), `v_recharge_balance`, `companies.recharge_operator`.
- [x] `rechargeRepo`: accounts, recharge (with customer credit), buy load (part cash, rest payable), match balance, cancel by reversal, operator guess from the number, list, totals, reports, register.
- [x] Shop cash book counts recharge cash in and cash paid for load.
- [x] Screens: ফ্লেক্সিলোড → নতুন রিচার্জ · রিচার্জ লিস্ট · ব্যালেন্স ও লোড কেনা; কোম্পানি ও এসআর → ফ্লেক্সিলোড.
- [x] Dashboard card, `rechargeLow` alert, customer-page section, two reports, delete rule for an account.

Tested (Vitest, 3 tests): operator guess, load bought on credit and paid, recharges in cash and on a due, shop cash figures, a number's history, totals, cancel of a recharge and of a purchase, report and register, counted balance, low-balance alert, delete rule.
Not checked: every screen (none opened in the app); sync of the two new tables against real Firebase.

## Phone bridge, optional (PLAN §19), 2026-11-28
- [x] Rust LAN server (`bridge.rs`) with pairing code, phone page (no app needed), commands to start/stop, push a dial item, collect SMS, status.
- [x] Migration 0010: local `bridge_inbox`; `recharge_accounts.dial_template`.
- [x] Settings card: on/off, QR and address, "phone connected" indicator, test button, new pairing code, port.
- [x] SMS inbox screen (paste by hand or from the phone page), suggestion per message, "লেনদেন লিখুন" opens the transaction form pre-filled; saving marks the message done.
- [x] Recharge: after saving, the code is offered on the phone when the account has a dial code.
- [x] Wallet and recharge account numbers are optional (add later), validated when typed; operator-prefix warning.

Tested: Rust test of the server (pairing code, pending list, SMS, done); Vitest for the SMS reader (with made-up messages), dial code, inbox storage, bridge settings, later-added numbers.
Not checked: the server running inside the app, the phone page on a real phone, the `tel:` link on Android, Windows firewall prompt, real provider SMS wording. Automatic SMS reading (Android app) is not built.

## Reset app (2026-11-28, owner's request; after 0.3.0)
- [x] `db_reset` (Rust): closes the database, deletes the file and its sidecars, opens a new empty one. Backup files are not touched.
- [x] Settings → অ্যাপ সম্পর্কে → "বিপজ্জনক এলাকা": three layers. (1) what will be erased, with counts; (2) backup-first choice and the word RESET typed; (3) PIN if one is set, a 10-second wait, then the final button.
- [x] If the backup that was asked for fails, nothing is erased. Cloud sync is signed out and the phone bridge stopped before erasing; the cloud copy and other computers are left as they are.

Tested: Rust test (data gone, schema back, writable). Not run in the app: it would erase the working data on this Mac.

## Wrong-number protection for recharge, cash in and send money (2026-11-28; after 0.3.1)
- [x] The number shown very large in three groups while typing, with a digit count.
- [x] A check screen before saving: number in huge type, amount, what the shop knows about the number (customer name, times used before), read aloud digit by digit (computer's own voice; Bangla when a Bangla voice exists, else English; can be switched off).
- [x] A number never used before: the last four digits must be typed again. The same amount to the same number within ten minutes: warned, and the four digits are asked again.
- [x] Enter on the number moves to the amount; Enter on the check screen saves.
- Cash in and send money now need a valid customer number.

Tested (Vitest): grouping and spoken words, what is known about a number, repeat detection, the voice setting. Not checked: the screens in the app, and whether the voice works on the shop PC.

## Whole-app audit and fixes (2026-11-29; after 0.3.2)
Five-area read of the code (Rust/backup/bridge, sync, sales/purchase/stock, MFS/recharge, screens), then fixes.

Money, stock, cash book
- [x] A purchase or opening stock joins an existing batch only when the MRP and cost are the same too; a different price gets its own batch (new stock no longer sells at an old price).
- [x] Void, return and due payment run one at a time (shared `serial` queue in `base.ts`); reversal rows of a void have ids worked out from the original (`derivedId`), so the same void on two computers counts once. Same for MFS and recharge cancels.
- [x] Voiding a cash sale or a paid purchase writes the money handed back on the day of the void; the original day no longer changes.
- [x] Several partial returns can never refund more than the line; the promise made with a sale is cancelled when the sale is voided.
- [x] A promise paid early is marked kept; "missed" is worked out when read and no longer written at start-up; an old missed promise is hidden once a newer one exists.
- [x] Today's numbers and "top products" take returns (and the memo discount) into account; sales report has an "other" payment column; cash-book report shows mobile-banking/recharge cash.
- [x] Repos refuse fractional discounts and paid amounts; customer import skips customers already there.
- [x] Migration 0011: missing indexes. One product's stock is read directly from its movements instead of through the whole-shop view.

Sync
- [x] Sign-in is kept between starts (the Firebase app name is now fixed).
- [x] Rows held for a wrong clock no longer block the queue; the server time is asked again when the clock looked wrong; MFS and recharge rows are sent even with a wrong clock.
- [x] A download saves its place after every page and stops cleanly at the daily read limit; a send that hangs offline times out; a batch that already reached the cloud is not mistaken for a rules problem.
- [x] Rows written by a newer app version that this version could not store are fetched again after the update.
- [x] Join from a backup can no longer leave a copy of computer A; "download everything" is refused on a computer with its own sales; signing in on a separately set-up computer against a cloud that has another computer's data is refused.
- [x] Setup guide: switch off self sign-up in Firebase.

Backup, restore, phone bridge (Rust)
- [x] A backup is written as `.db.part` and renamed when complete; a missing last backup file is noticed at start.
- [x] Restore copies next to the live file and swaps by rename; restoring the live file onto itself is refused; old `pre-restore` copies are pruned to three; restore/reset never leave the app without a connection.
- [x] A database from a newer app version is refused; if the database cannot be opened a message window says so instead of the app not appearing.
- [x] Bridge: a failed port change keeps the old port working; at most 16 requests at once; a full SMS queue answers "full" instead of "sent".

Screens
- [x] Leaving the POS, the purchase form or the stock count with unsaved work asks first; F2/F9 and Ctrl+S are ignored while a form window is open; a click outside a form window no longer closes it.
- [x] POS: Enter always picks from the text as typed (barcode scanners), held carts keep paid/method/promise/note, "clear" asks first, database errors show a message.
- [x] PIN lock: nothing underneath can be clicked, focused or reached by a shortcut; repeated wrong PINs wait longer.
- [x] Stock count keeps numbers typed under another filter. Sales list totals come from the database (not the 1000 rows shown).
- [x] Memo: discount line includes item discounts, rounding is shown, "previous due" only on the day of the sale; the print dialog cannot open twice; 80 mm width narrowed to 70 mm.
- [x] MFS: picking a customer no longer replaces a typed number; only cash in/out/send money messages can be recorded from the inbox, with the fee; a TrxID already recorded is refused; "Recharge Tk 50" is not read as a fee; recharge must be whole taka.
- [x] Purchase grid scrolls sideways as one block on 1366 px; less-used screens load on first use (start-up script 1.9 MB → 1.2 MB); an error page with a reload button.

Checks: `typecheck`, `lint`, 112 Vitest tests, `build`, `cargo check`, 12 `cargo test` tests all pass.
Not checked: none of this was opened in the running app, and sync was not run against real Firebase.

Left for later (not done):
- [ ] Content-Security-Policy in `tauri.conf.json` (needs testing in the running app with Firebase).
- [ ] Load the Firebase library only when sync is on.
- [ ] `synchronous = FULL` (owner's choice: safer in a power cut, slightly slower); a second read-only connection so a backup does not pause the POS.
- [ ] A customer or product deleted on one computer while another used it offline disappears from balance/stock views.
- [ ] Virtualised stock-count table; raw numbers in report CSV.
- [ ] Release workflow: pin actions by commit, check `latest.json` lists every platform.

## Six feature improvements (2026-11-29, owner's request)
- [x] Alerts: stock whose expiry has passed no longer counts towards "low / out of stock"; new alert "স্টক শূন্যের নিচে (গুনে মিলান)" for a batch below zero.
- [x] Purchase form: asks before saving when an expiry date has already passed or the MRP is below the cost.
- [x] Mobile banking: one more confirmation for an amount of ৳50,000 or more, and when cash going out is more than the mobile-banking drawer holds.
- [x] Stock count: typed as strips/boxes and loose pieces in two boxes (one box for products sold only by the piece).
- [x] Cash reconcile: "পার্থক্য হিসাবে তুলুন" writes today's shortage as an expense "ক্যাশ কম" (or extra as income "ক্যাশ বেশি"), so there is a record and the book matches the drawer.
- [x] POS: when the total changes after "জমা" was typed, a warning shows with a one-click "make paid equal to the total", and saving asks once with total, paid and due.

Checks: `typecheck`, `lint`, 112 Vitest tests and `build` pass (alert test extended for expired-only stock). Not checked: none of the six was opened in the running app.

## Shop costs menu (2026-11-29, owner's request)
- [x] Migration 0012: synced table `shop_costs` (monthly bills and one-time fixed costs).
- [x] Menu "দোকানের খরচ" → "মাসিক খরচ": one screen per month (previous / next), add a bill with name, amount, date and "paid from the shop's cash"; month total; month-by-month totals; a reminder of usual bills not yet entered this month, filled in with last month's amount on one click.
- [x] A bill paid from the shop's cash is also written in the cash book as that day's expense (same save); one paid from outside is not in the cash book but is counted as an expense in the profit report. Either way it is counted once. Its cash-book row can only be removed from the cost screen.
- [x] Menu "দোকানের খরচ" → "স্থায়ী খরচ": জামানত, ডেকোরেশন, ইলেকট্রিক কাজ… with a total. A record only: not in the cash book, not in profit.

Tested (Vitest, 2 tests): cash book and profit count a monthly cost once, removing a cost removes its cash row, fixed costs stay out of both, the "not entered yet" reminder. Not checked: the two screens in the running app; sync of the new table against real Firebase.
Not built: editing a saved cost (remove it and add it again); a "fixed costs" line in any report.
