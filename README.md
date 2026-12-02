# Barakah Store · বারাকাহ স্টোর

**Website: [barakah-store.devzakaria.com](https://barakah-store.devzakaria.com)** — features, downloads and the Bangla guides.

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

Download the installer for your computer from the **[website](https://barakah-store.devzakaria.com/#download)**
or from **[Releases](../../releases)**.
Step-by-step guide in Bangla: [`docs/INSTALL_BN.md`](docs/INSTALL_BN.md)
([on the website](https://barakah-store.devzakaria.com/docs/install/)).

| OS | File | Minimum |
|---|---|---|
| Windows | `…_x64-offline-setup.exe` (WebView2 inside, installs with no internet) or the small `…_x64-setup.exe` | Windows 10 64-bit |
| macOS | `…_universal.dmg` (Intel + Apple Silicon) | macOS 10.15 |
| Linux | `.AppImage` or `.deb` | Ubuntu 22.04 |

The installers are not code-signed, so Windows SmartScreen and macOS Gatekeeper show a warning
the first time; the guide explains how to continue.

Other guides: [backup](docs/BACKUP_GUIDE_BN.md) · [sync setup](docs/FIREBASE_SETUP_BN.md) ·
[Android helper](docs/ANDROID_HELPER_BN.md).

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

### In-app updates

Installed copies (0.2.0 and later) look at the **latest published** release when they have
internet and offer the update in the top bar; nothing installs until the owner presses the
button, and a backup is taken first. A draft release is invisible to them: **publishing** the
draft is what ships an update.

Update files are signed. The private key is the repository secret
`TAURI_SIGNING_PRIVATE_KEY` (the owner keeps a copy outside the repo); the public key is in
`src-tauri/tauri.conf.json`. If the key is lost, installed copies can no longer update
themselves and need one manual reinstall. To build installers locally, set
`TAURI_SIGNING_PRIVATE_KEY` to the key (or its path) first.

To get test installers without making a release, run the **Release** workflow by hand from the
Actions tab; the files are kept as workflow artifacts for 14 days.

| Workflow | When | What |
|---|---|---|
| `ci.yml` | every push to `main` and every pull request | typecheck, lint, tests, web build, `cargo check`, `cargo test` |
| `release.yml` | a `v*` tag, or by hand | installers for Windows, macOS (universal) and Linux |

## Website

The public site **https://barakah-store.devzakaria.com** lives in [`website/`](website/): plain
HTML/CSS/JS with the app's own bundled Bangla fonts. `build.mjs` turns the Bangla guides in
`docs/*_BN.md` into pages under `/docs/…`, so editing a guide and redeploying updates the site.
Download buttons read the latest GitHub release when the page opens, so a new release needs no site change.

```sh
cd website && npm ci
npm run build                  # → website/dist
npx wrangler deploy            # Cloudflare (static assets, custom domain in wrangler.jsonc)
```
