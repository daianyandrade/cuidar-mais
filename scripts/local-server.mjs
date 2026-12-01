import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve('.');
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';
const publicFiles = new Set([
  'index.html', 'styles.css', 'app.js', 'voice-assistant.js', 'demo-state.js',
  'sw.js', 'manifest.webmanifest', 'icons/capsule-realistic.png',
  'icons/icon-512.png', 'icons/icon-192.png', 'icons/dona-maria-avatar-v1.png',
  'icons/cuidar-plus.svg'
]);
const mimeTypes = {
  '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml'
};

createServer(async (request, response) => {
  const requestPath = new URL(request.url, `http://${request.headers.host}`).pathname;
  if (requestPath === '/api/cuiaba-units') {
    const { default: handler } = await import(pathToFileURL(resolve(root, 'api', 'cuiaba-units.js')).href);
    await handler(request, response);
    return;
  }
  const relativePath = requestPath === '/' ? 'index.html' : requestPath.slice(1);
  const filePath = join(root, relativePath);
  if (!publicFiles.has(relativePath) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Página não encontrada.');
    return;
  }
  response.writeHead(200, { 'Content-Type': mimeTypes[extname(filePath)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
  createReadStream(filePath).pipe(response);
}).listen(port, host, () => {
  const localAddresses = Object.values(networkInterfaces()).flat().filter((network) => network?.family === 'IPv4' && !network.internal).map((network) => `http://${network.address}:${port}`);
  console.log(`Cuidar+ disponível neste computador: http://localhost:${port}`);
  localAddresses.forEach((address) => console.log(`Cuidar+ disponível na rede Wi-Fi: ${address}`));
});

