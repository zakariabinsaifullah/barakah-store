# Barakah Store · বারাকাহ স্টোর

Offline-first desktop app for a small medicine and variety shop in Bangladesh: sales (POS),
stock with batches and expiry, customer dues (বাকি), purchases and company payables, cash book,
reports, automatic backups and optional two-computer sync.

- **Works with zero internet.** Data lives in a local SQLite file; fonts are bundled.
- **Bangla first.** Bangla UI and digits by default, English available; every number field
  accepts both digit sets and search works in either script.
- **Built for low-end PCs:** 1366×768, 4 GB RAM.
- No telemetry, no analytics, no paid services.

Stack: Tauri 2 (Rust + SQLite) · React 18 + TypeScript · Tailwind 4 · optional Firebase Firestore sync.

## Install

Download the installer for your computer from **[Releases](../../releases)**.
Step-by-step guide in Bangla: [`docs/INSTALL_BN.md`](docs/INSTALL_BN.md).

| OS | File | Minimum |
|---|---|---|
| Windows | `…_x64-setup.exe` (includes WebView2, installs offline) | Windows 10 64-bit |
| macOS | `…_universal.dmg` (Intel + Apple Silicon) | macOS 10.15 |
| Linux | `.AppImage` or `.deb` | Ubuntu 22.04 |

The installers are not code-signed, so Windows SmartScreen and macOS Gatekeeper show a warning
the first time; the guide explains how to continue.

Other guides: [backup](docs/BACKUP_GUIDE_BN.md) · [sync setup](docs/FIREBASE_SETUP_BN.md).

## Develop

Needs Node 22, Rust (stable) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```sh
npm ci
npm run tauri dev      # run the app
npm run seed:demo      # demo products, customers and sales
npm run check          # typecheck + lint + tests + web build
cd src-tauri && cargo test
```

The full specification is in [`PLAN.md`](PLAN.md); progress is tracked in [`PROGRESS.md`](PROGRESS.md).

## Release

```sh
npm run release -- patch      # or minor | major | 1.2.3
```

This runs the checks, sets the version in `package.json` and `src-tauri/Cargo.toml`, commits,
tags `v<version>` and pushes. The tag starts the **Release** workflow, which builds the Windows,
macOS and Linux installers and attaches them to a **draft** GitHub release. Review the draft and
press *Publish* to make it visible.

To get test installers without making a release, run the **Release** workflow by hand from the
Actions tab; the files are kept as workflow artifacts for 14 days.

| Workflow | When | What |
|---|---|---|
| `ci.yml` | every push to `main` and every pull request | typecheck, lint, tests, web build, `cargo check`, `cargo test` |
| `release.yml` | a `v*` tag, or by hand | installers for Windows, macOS (universal) and Linux |
