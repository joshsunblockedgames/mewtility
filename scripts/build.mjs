// Builds everything into dist/:
//   node scripts/build.mjs          the pages, the Rust programs and the setup program
//   node scripts/build.mjs --pages  only the pages
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const at = (...p) => path.join(root, ...p);
const { version } = JSON.parse(fs.readFileSync(at('package.json'), 'utf8'));

/** One HTML file with everything inside: no server, no requests, and no way to run anything else. */
async function page(entry, template, out) {
  const r = await build({
    entryPoints: [at(entry)], bundle: true, minify: true, write: false, outdir: 'x', format: 'iife', target: 'chrome111', charset: 'utf8', legalComments: 'none',
    loader: { '.svg': 'dataurl', '.woff2': 'dataurl' }, define: { VERSION: JSON.stringify(version) },
  });
  const text = ext => r.outputFiles.find(f => f.path.endsWith(ext))?.text.trim() ?? '';
  const js = text('.js').replaceAll('</script', '<\\/script');
  const hash = createHash('sha256').update(js).digest('base64');
  const icon = 'data:image/svg+xml,' + encodeURIComponent(fs.readFileSync(at('brand/svg/mewtility-icon-transparent.svg'), 'utf8').trim());
  const csp = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'`;
  const html = fs.readFileSync(at(template), 'utf8').replace('<!--head-->', () => `<meta http-equiv="Content-Security-Policy" content="${csp}">\n<link rel="icon" href="${icon}">\n<style>${text('.css')}</style>`).replace('<!--script-->', () => `<script>${js}</script>`);
  fs.mkdirSync(path.dirname(at(out)), { recursive: true });
  fs.writeFileSync(at(out), html);
  console.log(`${out}  ${(html.length / 1024).toFixed(0)} KB`);
}
export async function pages() {
  await page('web/app.js', 'web/index.html', 'native/ui/app.html');
  if (fs.existsSync(at('web/setup/setup.js'))) await page('web/setup/setup.js', 'web/setup/setup.html', 'native/ui/setup.html');
}

const home = process.env.CARGO_HOME ?? path.join(os.homedir(), '.cargo');
// Rust writes source paths into programs. These keep the name of whoever builds it out of them.
const flags = [[home, 'cargo'], [at('.'), 'mewtility']].map(([from, to]) => `--remap-path-prefix=${path.resolve(from)}=${to}`).join('\x1f');
// Compiled files stay out of the project folder, which may be synced to the cloud.
export const target = process.env.CARGO_TARGET_DIR ?? path.join(os.tmpdir(), 'mewtility-build');
function cargo(args) {
  const r = spawnSync('cargo', args, { cwd: at('native'), stdio: 'inherit', env: { ...process.env, PATH: `${path.join(home, 'bin')}${path.delimiter}${process.env.PATH}`, CARGO_TARGET_DIR: target, CARGO_ENCODED_RUSTFLAGS: flags } });
  if (r.status) process.exit(r.status ?? 1);
}
export function programs() {
  fs.mkdirSync(at('dist'), { recursive: true });
  cargo(['build', '--release', '--bin', 'mewtility', '--bin', 'mewtility-setup']);
  const [app, web, setup] = ['mewtility.exe', 'mewtility-web.html', 'mewtility-setup.exe'].map(f => at('dist', f));
  const stamp = (from, to, ...rest) => { fs.copyFileSync(path.join(target, 'release', from), to); cargo(['run', '-q', '--example', 'stamp', '--', to, ...rest]); };
  fs.copyFileSync(at('native/ui/app.html'), web);
  stamp('mewtility.exe', app, 'mewtility', version);
  stamp('mewtility-setup.exe', setup, 'mewtility setup', version, app, web);
  for (const f of fs.readdirSync(at('dist'))) console.log(`dist/${f}  ${(fs.statSync(at('dist', f)).size / 1024).toFixed(0)} KB`);
}
if (path.resolve(process.argv[1] ?? '') === import.meta.filename) {
  await pages();
  if (!process.argv.includes('--pages')) programs();
}
