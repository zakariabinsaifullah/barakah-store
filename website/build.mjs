// Builds the static site into ./dist:
//  - copies src/ (home page, css, js, images)
//  - copies the bundled Bangla fonts from the app's node_modules (no CDN)
//  - turns the Bangla guides in ../docs/*.md into pages under /docs/<slug>/
//  - copies the CSV import templates
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const out = join(here, 'dist');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(here, 'src'), out, { recursive: true });

// ---- fonts -----------------------------------------------------------------
const fontDir = join(out, 'fonts');
mkdirSync(fontDir, { recursive: true });
const fonts = [
  ['hind-siliguri', [400, 500, 600, 700]],
  ['noto-serif-bengali', [500, 600, 700, 800]],
];
for (const [family, weights] of fonts) {
  const src = join(root, 'node_modules/@fontsource', family, 'files');
  if (!existsSync(src)) throw new Error(`Missing ${src}. Run "npm ci" in the repository root first.`);
  for (const w of weights) {
    for (const subset of ['bengali', 'latin']) {
      const f = `${family}-${subset}-${w}-normal.woff2`;
      cpSync(join(src, f), join(fontDir, f));
    }
  }
}

// ---- CSV templates -----------------------------------------------------------
cpSync(join(root, 'docs/templates'), join(out, 'templates'), { recursive: true });

// ---- docs ------------------------------------------------------------------
const docs = [
  { slug: 'install', file: 'INSTALL_BN.md', title: 'ইনস্টল গাইড', icon: 'download', blurb: 'উইন্ডোজ, ম্যাক ও লিনাক্সে ইনস্টল, প্রথমবার খোলা, আপডেট।' },
  { slug: 'backup', file: 'BACKUP_GUIDE_BN.md', title: 'ব্যাকআপ গাইড', icon: 'hard-drive', blurb: 'গুগল ড্রাইভ ও পেনড্রাইভে ব্যাকআপ, ডেটা ফিরিয়ে আনা।' },
  { slug: 'sync', file: 'FIREBASE_SETUP_BN.md', title: 'ক্লাউড সিঙ্ক সেটআপ', icon: 'refresh', blurb: 'দুই কম্পিউটারে একই হিসাব — নিজের ফ্রি Firebase দিয়ে।' },
  { slug: 'android-helper', file: 'ANDROID_HELPER_BN.md', title: 'অ্যান্ড্রয়েড হেল্পার অ্যাপ', icon: 'phone', blurb: 'এসএমএস পিসিতে, ডায়াল কোড ফোনে, স্ক্যান ও ভয়েস দিয়ে বিক্রি।' },
];
const byFile = Object.fromEntries(docs.map((d) => [d.file, d]));

const slugify = (s) =>
  s
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/^-+|-+$/g, '');

function render(doc) {
  let md = readFileSync(join(root, 'docs', doc.file), 'utf8');
  // Drop the first H1; the page header shows the title.
  md = md.replace(/^# .*\n/, '');
  const toc = [];
  const marked = new Marked({
    gfm: true,
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const id = slugify(text);
        if (depth === 2) toc.push({ id, text: text.replace(/<[^>]+>/g, '') });
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${text}</h${depth}>\n`;
      },
      codespan({ text }) {
        // `OTHER_GUIDE.md` mentions become links to that guide's page.
        const target = byFile[text.replace(/&#39;|&quot;/g, '')];
        if (target) return `<a href="/docs/${target.slug}/">${target.title}</a>`;
        if (/^https:\/\/github\.com\/zakariabinsaifullah\/barakah-store\/releases\/?$/.test(text))
          return `<a href="/#download">ডাউনলোড</a>`;
        return `<code>${text}</code>`;
      },
      blockquote({ tokens }) {
        return `<div class="callout">${this.parser.parse(tokens)}</div>`;
      },
    },
  });
  const html = marked
    .parse(md)
    .replaceAll('<table>', '<div class="table-wrap"><table>')
    .replaceAll('</table>', '</table></div>');
  return { html, toc };
}

const shell = readFileSync(join(here, 'doc-template.html'), 'utf8');
for (const doc of docs) {
  const { html, toc } = render(doc);
  const nav = docs
    .map((d) => `<a href="/docs/${d.slug}/"${d.slug === doc.slug ? ' aria-current="page"' : ''}>${d.title}</a>`)
    .join('');
  const tocHtml = toc.map((t) => `<a href="#${t.id}">${t.text}</a>`).join('');
  const page = shell
    .replaceAll('{{title}}', doc.title)
    .replaceAll('{{blurb}}', doc.blurb)
    .replace('{{nav}}', nav)
    .replace('{{toc}}', tocHtml)
    .replace('{{content}}', html)
    .replace('{{source}}', `https://github.com/zakariabinsaifullah/barakah-store/blob/main/docs/${doc.file}`);
  mkdirSync(join(out, 'docs', doc.slug), { recursive: true });
  writeFileSync(join(out, 'docs', doc.slug, 'index.html'), page);
}

console.log(`Built ${docs.length} guides into ${out}`);
