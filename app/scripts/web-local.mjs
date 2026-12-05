// Roda o app no navegador do computador, falando com o servidor do HUB deste mesmo computador.
//   node scripts/web-local.mjs            (gera a versão web e serve em http://localhost:8085)
//   node scripts/web-local.mjs --sem-build (só serve, reaproveitando a última geração)
// O endereço do servidor do HUB é http://localhost:3001 (mude com HUB_API). Os pedidos /api/ passam por aqui
// (assim o navegador enxerga tudo como um só site e não precisa de CORS). Só para uso local de desenvolvimento.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const PORTA = Number(process.env.PORTA_APP_WEB || 8085);
const ALVO = new URL(process.env.HUB_API || 'http://localhost:3001');
const SAIDA = path.resolve(process.cwd(), '.expo', 'web-local');

if (!process.argv.includes('--sem-build')) {
  console.log('Gerando a versão web do app…');
  const r = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['expo', 'export', '--platform', 'web', '--output-dir', SAIDA], {
    stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, CI: '1', EXPO_PUBLIC_API_URL: `http://localhost:${PORTA}` },
  });
  if (r.status !== 0) { console.error('Não foi possível gerar a versão web.'); process.exit(1); }
}

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.map': 'application/json' };
http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    const cab = { ...req.headers, host: ALVO.host };
    delete cab.origin; delete cab['sec-fetch-site']; delete cab.referer;
    const p = http.request({ hostname: ALVO.hostname, port: ALVO.port, path: req.url, method: req.method, headers: cab }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', () => { if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'O servidor do HUB não respondeu em ' + ALVO.origin })); });
    req.pipe(p);
    return;
  }
  const limpo = decodeURIComponent(req.url.split('?')[0]);
  let f = path.join(SAIDA, limpo);
  if (!f.startsWith(SAIDA) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(SAIDA, 'index.html');
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(PORTA, () => console.log(`\nApp no navegador: http://localhost:${PORTA}  (servidor do HUB em ${ALVO.origin})`));
