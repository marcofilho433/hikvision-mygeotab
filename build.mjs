// Gera o pacote estático do add-in em dist/ (servido pelo GitHub Pages).
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const version = pkg.version;
const baseUrl = process.env.ADDIN_BASE_URL || 'https://marcofilho433.github.io/hikvision-mygeotab/';
const out = 'dist';

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

await build({
  entryPoints: ['src/main.jsx'], bundle: true, minify: true, format: 'iife', target: ['es2020'],
  outdir: out, entryNames: 'main', jsx: 'automatic', legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"', __ADDIN_VERSION__: JSON.stringify(version) },
  loader: { '.css': 'css', '.woff': 'dataurl', '.woff2': 'dataurl', '.otf': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' }
});
if (!fs.existsSync(path.join(out, 'main.js')) || !fs.existsSync(path.join(out, 'main.css'))) throw new Error('Bundle incompleto');

const fill = (text) => text.replaceAll('__VERSION__', version).replaceAll('__BASE_URL__', baseUrl);
fs.writeFileSync(path.join(out, 'index.html'), fill(fs.readFileSync('index.html', 'utf8')));
fs.writeFileSync(path.join(out, 'configuration.json'), fill(fs.readFileSync('configuration.json', 'utf8')));
fs.cpSync('public', out, { recursive: true });
fs.writeFileSync(path.join(out, '.nojekyll'), '');

// Garantia: nenhum segredo da HAT-Cloud pode ir para o bundle público.
const bundle = fs.readFileSync(path.join(out, 'main.js'), 'utf8');
for (const forbidden of ['AccessSecret', 'HAT_ACCESS_SECRET', 'appSecret']) {
  if (bundle.includes(forbidden)) throw new Error(`Bundle contém termo proibido: ${forbidden}`);
}
const kb = (name) => `${(fs.statSync(path.join(out, name)).size / 1024).toFixed(0)} KB`;
console.log(`dist/ gerado (v${version}): main.js ${kb('main.js')}, main.css ${kb('main.css')} → ${baseUrl}index.html`);
