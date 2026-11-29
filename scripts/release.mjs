#!/usr/bin/env node
/**
 * Cuts a release:  npm run release -- 0.2.0   (or: patch | minor | major)
 *
 * Sets the version in package.json, package-lock.json, Cargo.toml and Cargo.lock, commits,
 * tags `v<version>` and pushes. The tag starts the "Release" workflow on GitHub, which builds
 * the Windows, macOS and Linux installers and attaches them to a draft release.
 * Add --no-push to stop after the local commit and tag.
 */
/* global console, process */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const push = !args.includes('--no-push');
const want = args.find((a) => !a.startsWith('--'));
const run = (cmd, ...a) => execFileSync(cmd, a, { stdio: 'inherit' });
const out = (cmd, ...a) => execFileSync(cmd, a, { encoding: 'utf8' }).trim();
const fail = (msg) => {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
};

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const [major, minor, patch] = pkg.version.split('.').map(Number);
const next =
  want === 'patch'
    ? `${major}.${minor}.${patch + 1}`
    : want === 'minor'
      ? `${major}.${minor + 1}.0`
      : want === 'major'
        ? `${major + 1}.0.0`
        : want;
if (!next || !/^\d+\.\d+\.\d+$/.test(next))
  fail('Give a version: npm run release -- 0.2.0   (or patch | minor | major)');
const tag = `v${next}`;

if (out('git', 'status', '--porcelain')) fail('There are uncommitted changes. Commit them first.');
if (out('git', 'tag', '--list', tag)) fail(`Tag ${tag} already exists.`);

console.log(`\nRelease ${pkg.version} → ${next}\n`);
run('npm', 'run', 'check');

if (next !== pkg.version) {
  run('npm', 'version', next, '--no-git-tag-version');
  const cargo = 'src-tauri/Cargo.toml';
  // Only the [package] version: the first `version = "…"` line in the file.
  writeFileSync(
    cargo,
    readFileSync(cargo, 'utf8').replace(/^version = ".*"$/m, `version = "${next}"`),
  );
  run('cargo', 'update', '--manifest-path', cargo, '--package', 'barakah-store', '--offline');
  run('git', 'add', 'package.json', 'package-lock.json', cargo, 'src-tauri/Cargo.lock');
  run('git', 'commit', '-m', `Release ${tag}`);
}
run('git', 'tag', '-a', tag, '-m', `Barakah Store ${next}`);
if (push) {
  // --atomic: the tag is pushed only if the branch is too, so a release is never built from a
  // commit that did not reach the main branch.
  run('git', 'push', '--atomic', 'origin', 'HEAD', tag);
  console.log(`\n✔ ${tag} pushed. Watch the build with:  gh run watch`);
} else {
  console.log(`\n✔ ${tag} created locally. Push with:  git push origin HEAD ${tag}`);
}
