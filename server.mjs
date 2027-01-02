import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLiveOpsDb } from './liveops/db.mjs';
import { createLiveOpsRouter } from './liveops/router.mjs';
import { ensureDailyAndWeeklyContent, runTelemetryAnalyst } from './liveops/aiGenerator.mjs';
import { createCrossPromoDb } from './crosspromo/db.mjs';
import { createCrossPromoRouter } from './crosspromo/router.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const liveOpsDb = createLiveOpsDb();
const handleLiveOpsRequest = createLiveOpsRouter(liveOpsDb);
const crossPromoDb = createCrossPromoDb();
const handleCrossPromoRequest = createCrossPromoRouter(crossPromoDb);

async function initLiveOps() {
  try {
    await crossPromoDb.init();
    console.log(`[crosspromo] initialized (mode=${crossPromoDb.mode})`);
  } catch (err) {
    console.error('[crosspromo] init warning (server stays up):', err?.message || err);
  }
  try {
    await liveOpsDb.init();
    await ensureDailyAndWeeklyContent(liveOpsDb);
    console.log(`[fgtm-liveops] initialized (mode=${liveOpsDb.mode})`);
  } catch (err) {
    console.error('[fgtm-liveops] init warning (server stays up):', err?.message || err);
  }
  const timer = setInterval(async () => {
    try {
      await ensureDailyAndWeeklyContent(liveOpsDb);
      const now = new Date();
      if (now.getUTCDay() === 1 && now.getUTCHours() === 3) {
        await runTelemetryAnalyst(liveOpsDb);
      }
    } catch (err) {
      console.error('[fgtm-liveops] scheduled refresh warning:', err?.message || err);
    }
  }, 60 * 60 * 1000);
  timer.unref?.();
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const ROUTE_FILES = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/jungle-rescue-blast': 'jungle-rescue-blast.html',
  '/jungle-rescue-blast.html': 'jungle-rescue-blast.html',
  '/bloxorz-hd': 'bloxorz-hd.html',
  '/bloxorz-hd.html': 'bloxorz-hd.html',
  '/formula-gt-manager': 'formula-gt-manager.html',
  '/formula-gt-manager.html': 'formula-gt-manager.html',
  '/admin': 'admin.html',
  '/admin.html': 'admin.html',
  '/promo-admin': 'promo-admin.html',
  '/promo-admin.html': 'promo-admin.html',
  '/cross-promo': 'promo-admin.html',
  '/cross-promo-admin': 'promo-admin.html',
  '/privacy': 'privacy.html',
  '/privacy.html': 'privacy.html',
  '/terms': 'terms.html',
  '/terms.html': 'terms.html',
  '/contact': 'contact.html',
  '/contact.html': 'contact.html',
  '/support': 'contact.html',
  '/app-ads.txt': 'app-ads.txt',
  '/robots.txt': 'robots.txt',
  '/sitemap.xml': 'sitemap.xml',
};

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
}

function sendFile(res, absPath, cacheControl, statusCode = 200) {
  const ext = path.extname(absPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  fs.readFile(absPath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    setSecurityHeaders(res);
    res.writeHead(statusCode, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'Content-Length': data.byteLength,
    });
    res.end(data);
  });
}

function sendNotFound(res, pathname) {
  setSecurityHeaders(res);
  if (pathname.startsWith('/assets/') || pathname === '/app-ads.txt') {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end('Not found');
    return;
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>404 — GlitchTech Studio</title><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/styles.css"></head><body><main class="container" style="padding:120px 24px;text-align:center"><h1 style="font-size:64px;margin:0;color:#f59e0b">404</h1><p style="color:#94a3b8;margin:16px 0 32px">The page you are looking for does not exist.</p><a class="btn btn-primary" href="/">Back to GlitchTech Studio</a></main></body></html>`;
  const buf = Buffer.from(html, 'utf8');
  res.writeHead(404, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Content-Length': buf.byteLength,
  });
  res.end(buf);
}

const server = http.createServer((req, res) => {
  if (!req.url) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  const parsed = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (parsed.pathname.startsWith('/api/promo')) {
    handleCrossPromoRequest(req, res, parsed).catch((err) => {
      console.error('[crosspromo] unhandled:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Internal server error' }));
      }
    });
    return;
  }
  if (parsed.pathname.startsWith('/api/fgtm')) {
    handleLiveOpsRequest(req, res, parsed).catch((err) => {
      console.error('[fgtm-liveops] unhandled:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Internal server error' }));
      }
    });
    return;
  }
  let pathname = decodeURIComponent(parsed.pathname);
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }

  if (pathname === '/health') {
    const body = Buffer.from(JSON.stringify({ ok: true, service: 'glitchtech-studio-web' }));
    setSecurityHeaders(res);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': body.byteLength,
    });
    res.end(body);
    return;
  }

  if (ROUTE_FILES[pathname]) {
    const rel = ROUTE_FILES[pathname];
    const target = path.resolve(PUBLIC_DIR, rel);
    if (rel === 'admin.html' || rel === 'promo-admin.html') {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    const cache = rel === 'app-ads.txt' ? 'public, max-age=3600' : rel.endsWith('.html') ? 'no-cache' : 'public, max-age=3600';
    sendFile(res, target, cache);
    return;
  }

  const candidate = path.resolve(PUBLIC_DIR, `.${pathname}`);
  if (!candidate.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(candidate, (err, stats) => {
    if (err || !stats.isFile()) {
      sendNotFound(res, pathname);
      return;
    }
    const cache = pathname.startsWith('/assets/') ? 'public, max-age=86400' : 'public, max-age=3600';
    sendFile(res, candidate, cache);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`GlitchTech Studio web listening on http://${HOST}:${PORT}`);
  void initLiveOps();
});
