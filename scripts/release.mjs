/**
 * release.mjs - Stamps a release: the list of files with their fingerprints in sw.js and the mark in index.html.
 *   node scripts/release.mjs 2026122501     stamp
 *   node scripts/release.mjs --check        is everything stamped as it is? (used by the tests)
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const root = process.env.SOLACE_PUBLIC ? new URL(`file://${process.env.SOLACE_PUBLIC}/`) : new URL('../public/', import.meta.url);
const read = (f) => readFileSync(new URL(f, root));
const list = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? list(`${dir}${d.name}/`) : [`/${dir}${d.name}`]));
const files = ['/css/app.css', '/manifest.json', '/icons/icon.svg', '/audio/solace-bedtime-calm.m4a', ...list('js/').filter((f) => f.endsWith('.js')).sort()];
const sum = (f) => createHash('sha256').update(read(f.slice(1))).digest('hex');

const sw = String(read('sw.js'));
const html = String(read('index.html'));
const was = /const RELEASE = '(\d*)'/.exec(sw)[1];
const check = process.argv[2] === '--check';
const release = check ? was : process.argv[2];
if (!/^\d{10}$/.test(release || '')) throw new Error('Give a release number like 2026122501.');
const block = `const FILES = {\n  '/': '',\n${files.map((f) => `  '${f}': '${sum(f)}',`).join('\n')}\n};`;
const newSw = sw.replace(/const RELEASE = '\d*'/, `const RELEASE = '${release}'`).replace(/const FILES = \{[^}]*\};/, block);
const newHtml = html.replace(/<meta name="release" content="\d*" \/>/, `<meta name="release" content="${release}" />`);
if (check) {
  if (newSw !== sw || newHtml !== html) {
    console.error('The files changed after the release was stamped. Run: node scripts/release.mjs <number>');
    process.exit(1);
  }
} else {
  if (Number(release) <= Number(was || 0)) throw new Error(`The number has to be higher than ${was}.`);
  writeFileSync(new URL('sw.js', root), newSw);
  writeFileSync(new URL('index.html', root), newHtml);
  if (!process.env.SOLACE_PUBLIC) writeFileSync(new URL('../src/release.js', import.meta.url), `/** Written by scripts/release.mjs. */\nexport const RELEASE = '${release}';\n`);
}
console.log(`${check ? 'checked' : 'stamped'} ${release}, ${files.length + 1} files`);
