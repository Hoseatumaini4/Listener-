// Local server: serves /public and routes /api/* to the same code Vercel runs.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { handle } from '../server/app.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(root, '.env')); } catch { console.warn('No .env file found. Copy .env.example to .env.'); }

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.json': 'application/json', '.txt': 'text/plain' };
const vercel = JSON.parse(readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const publicDir = path.join(root, 'public');

export const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname.startsWith('/api/')) return handle(req, res);
  const file = path.normalize(path.join(publicDir, pathname === '/' ? 'index.html' : pathname));
  if (!file.startsWith(publicDir + path.sep)) { res.statusCode = 403; return res.end(); }
  try {
    const body = await readFile(file);
    for (const { key, value } of vercel.headers[0].headers) {
      // Locally also allow the Supabase URL from .env (needed for test or self-hosted setups).
      res.setHeader(key, key === 'Content-Security-Policy' ? value.replace("connect-src 'self'", `connect-src 'self' ${process.env.SUPABASE_URL || ''}`) : value);
    }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.end(body);
  } catch { res.statusCode = 404; res.end('Not found'); }
});

const port = Number(process.env.PORT) || 3000;
server.listen(port, () => console.log(`ListenNote AI running at http://localhost:${port}`));
