# CLAUDE.md — Barakah Store (বারাকাহ স্টোর)

Offline-first desktop app (Tauri 2 + React/TS + SQLite, sync via Firebase Firestore, backup to a Google-Drive-synced folder) for **Barakah Store (বারাকাহ স্টোর)**, a small rural medicine + variety shop in Bangladesh. The app is also named "Barakah Store" (constant `APP_NAME` in `src/config/app.ts`).

**The full specification is in `PLAN.md`. Read it before starting any work. Progress is tracked in `PROGRESS.md`.**

## How to work
- Build one phase from PLAN.md §14 at a time. Finish its acceptance criteria before moving on.
- Before saying a phase is done, run: `npm run typecheck && npm run test && npm run build` and `cargo check` (in `src-tauri`). Fix everything that fails.
- Update `PROGRESS.md` checkboxes as items are finished.
- End each phase with a short summary for the shop owner **in simple Bangla**: what works now, how to try it, what's next.
- If something is unclear, use the defaults in PLAN.md §15. Ask only before irreversible or paid choices.
- Never add paid services, servers, telemetry or analytics.

## Non-negotiable rules
1. **Money = integer paisa.** Never use floats for money. Format only through `domain/money.ts`.
2. **Quantity = integer base units** (e.g. tablets). Show with `formatQty` ("৫ পাতা ৩ পিস").
3. **All UI text through i18n** (`t('…')`), Bangla default, labels from the PLAN.md Appendix A glossary. Add new terms to the glossary and to both `bn.json` and `en.json`.
4. **Every number input accepts Bangla and English digits** (normalise with `domain/digits.ts`).
5. **"Today" means Asia/Dhaka**, whatever the PC timezone is. Use `domain/dates.ts`.
6. **SQL only inside `src/db/repos/*`.** One business action = one atomic `db.batch([...])`.
7. **Every write to a synced table** stamps `updated_at`, `hlc`, `device_id`, and upserts `sync_outbox` **in the same batch**. Use the base repository helper; never write synced tables by hand.
8. **No hard deletes** on synced tables: `deleted = 1` (or `is_active = 0` for referenced masters). Ledgers (`stock_movements`, `customer_ledger`, `supplier_ledger`) are **append-only**; corrections are new rows.
9. **Sales/purchases are never edited after save**; only voided (with reversal rows).
10. **Stock and balances are computed from views** (`v_batch_stock`, `v_product_stock`, `v_customer_balance`, `v_supplier_balance`). Do not add cached stock/balance columns.
11. **IDs are UUID v7 strings.** Never AUTOINCREMENT for synced tables.
12. **Migrations are append-only**: never edit a migration after it has shipped; add a new `000N_*.sql`.
13. SQLite `foreign_keys` stay OFF (synced rows can arrive out of order); check references in repositories.
14. Fonts are bundled locally (no CDN). The app must work with zero internet.
15. Target low-end PCs: 1366×768, 4 GB RAM. Virtualise long lists, keep list queries < 100 ms on the demo seed.

## Commands (set up in Phase 0)
- `npm run tauri dev` — run the app
- `npm run test` — Vitest (domain + repository tests with the better-sqlite3 adapter)
- `npm run typecheck`, `npm run lint`, `npm run build`
- `npm run seed:demo` — demo data for manual testing
- `cd src-tauri && cargo check && cargo test`
- Android helper app (PLAN §20), in `android/`: `export JAVA_HOME=/opt/homebrew/opt/openjdk@17 ANDROID_HOME=/opt/homebrew/share/android-commandlinetools` then `cd android && ./gradlew testDebugUnitTest assembleDebug` — the APK is in `android/app/build/outputs/apk/debug/` (`assembleRelease` → `…/apk/release/`, signed when `android/keystore.properties` exists). To try it on this Mac: `$ANDROID_HOME/emulator/emulator -avd helper`, then `adb install -r <apk>`; fake SMS with `adb emu sms send bKash "…"`; the Mac's phone bridge is `http://10.0.2.2:17872/b/<code>/` from inside the emulator

## Key files
- `src-tauri/src/db.rs` — `db_query`, `db_batch`, migrations
- `src-tauri/src/backup.rs` — `db_backup` (VACUUM INTO), `db_validate_backup`, `db_restore`
- `src-tauri/migrations/*.sql` — schema
- `src/db/client.ts` — `Db` interface
- `src/db/repos/` — all reads/writes
- `src/domain/` — pure logic (money, digits, phone, dates, hlc, fefo, alerts, invoiceNo)
- `src/sync/` — Firestore push/pull, quota guard, `tables.ts` (`SYNCED_TABLES`)
- `src/i18n/bn.json`, `src/i18n/en.json`
