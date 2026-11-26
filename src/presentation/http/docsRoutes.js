import { readFile } from 'node:fs/promises';
import { Router } from 'express';

const specUrl = new URL('../../../docs/api/openapi.yaml', import.meta.url);
const jsdelivrBase = 'https://cdn.jsdelivr.net/npm/swagger-ui-dist@5';
const unpkgBase = 'https://unpkg.com/swagger-ui-dist@5';
const docsCsp = [
  "default-src 'self'",
  "script-src 'self' https://cdn.jsdelivr.net https://unpkg.com",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://unpkg.com",
  "img-src 'self' data: https:",
  "font-src 'self' data: https://cdn.jsdelivr.net https://unpkg.com",
  "connect-src 'self' https://cdn.jsdelivr.net https://unpkg.com",
  "worker-src 'self' blob:",
].join('; ');

const docsHtml = `<!doctype html>
<html lang="ro">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>DinSat API — Swagger UI</title>
    <link rel="stylesheet" href="${jsdelivrBase}/swagger-ui.css" />
    <style>
      body { margin: 0; background: #fcfbf7; }
      .dinsat-docs-bar {
        background: #234d36;
        color: #f5f1d9;
        padding: 10px 24px;
        font-family: system-ui, -apple-system, sans-serif;
        font-size: 14px;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .dinsat-docs-bar a { color: #dce5b2; text-decoration: underline; }
      .dinsat-docs-mode {
        padding: 3px 8px;
        border-radius: 4px;
        background: rgba(255, 255, 255, 0.14);
        font-size: 12px;
      }
      .dinsat-docs-fallback {
        padding: 24px;
        font-family: system-ui, -apple-system, sans-serif;
        color: #273b2d;
      }
    </style>
  </head>
  <body>
    <div class="dinsat-docs-bar">
      <strong>DinSat Marketplace API — OpenAPI / Swagger</strong>
      <span>
        <span id="dinsat-mode" class="dinsat-docs-mode">Verificăm starea API…</span>
        &nbsp;·&nbsp;
        <a href="/api/v1/openapi.yaml" target="_blank" rel="noreferrer">openapi.yaml</a>
      </span>
    </div>
    <div id="swagger-ui"></div>
    <script src="${jsdelivrBase}/swagger-ui-bundle.js"></script>
    <script src="/api/v1/docs/swagger-init.js"></script>
  </body>
</html>
`;

const swaggerInitJs = `(() => {
  let csrfToken = null;

  async function ensureCsrf() {
    if (csrfToken) return csrfToken;
    try {
      const res = await fetch('/api/v1/auth/session', { credentials: 'include' });
      const data = await res.json();
      if (data && data.csrfToken) csrfToken = data.csrfToken;
    } catch {
      // Ignore session bootstrap errors in docs viewer.
    }
    return csrfToken;
  }

  fetch('/api/v1/health', { credentials: 'include' })
    .then((res) => res.json())
    .then((data) => {
      const badge = document.getElementById('dinsat-mode');
      if (!badge) return;
      badge.textContent =
        data.mode === 'connected'
          ? 'Mod: PostgreSQL (persistent)'
          : 'Mod: Demo în memorie (volatil)';
    })
    .catch(() => {
      const badge = document.getElementById('dinsat-mode');
      if (badge) badge.textContent = 'Stare API indisponibilă';
    });

  ensureCsrf();

  function mountSwagger() {
    if (typeof window.SwaggerUIBundle !== 'function') return false;
    window.ui = window.SwaggerUIBundle({
      url: '/api/v1/openapi.yaml',
      dom_id: '#swagger-ui',
      deepLinking: true,
      persistAuthorization: true,
      presets: [window.SwaggerUIBundle.presets.apis],
      layout: 'BaseLayout',
      requestInterceptor: async (req) => {
        req.credentials = 'include';
        const method = (req.method || 'GET').toUpperCase();
        if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
          req.headers = req.headers || {};
          if (!req.headers['X-CSRF-Token'] && !req.headers['x-csrf-token']) {
            const token = await ensureCsrf();
            if (token) req.headers['X-CSRF-Token'] = token;
          }
        }
        return req;
      },
      responseInterceptor: (res) => {
        if (res && res.url && res.url.endsWith('/auth/logout') && res.status === 204) {
          csrfToken = null;
        } else if (res && res.obj && typeof res.obj.csrfToken === 'string') {
          csrfToken = res.obj.csrfToken;
        }
        return res;
      },
    });
    return true;
  }

  if (!mountSwagger()) {
    const fallbackCss = document.createElement('link');
    fallbackCss.rel = 'stylesheet';
    fallbackCss.href = '${unpkgBase}/swagger-ui.css';
    document.head.appendChild(fallbackCss);

    const fallbackScript = document.createElement('script');
    fallbackScript.src = '${unpkgBase}/swagger-ui-bundle.js';
    fallbackScript.onload = () => {
      if (!mountSwagger()) showError();
    };
    fallbackScript.onerror = showError;
    document.body.appendChild(fallbackScript);
  }

  function showError() {
    const root = document.getElementById('swagger-ui');
    if (root) {
      root.innerHTML =
        '<p class="dinsat-docs-fallback">Interfața Swagger UI nu a putut fi încărcată de pe CDN. Poți deschide direct specificația <a href="/api/v1/openapi.yaml">openapi.yaml</a>.</p>';
    }
  }
})();
`;

export function createDocsRoutes() {
  const router = Router();
  let cachedSpec;

  router.get('/openapi.yaml', async (_req, res, next) => {
    try {
      cachedSpec ??= await readFile(specUrl, 'utf8');
      res.type('application/yaml; charset=utf-8').send(cachedSpec);
    } catch (error) {
      next(error);
    }
  });

  router.get('/docs/swagger-init.js', (_req, res) => {
    res.type('application/javascript; charset=utf-8').send(swaggerInitJs);
  });

  router.get('/docs', (_req, res) => {
    res
      .set('Content-Security-Policy', docsCsp)
      .type('text/html; charset=utf-8')
      .send(docsHtml);
  });

  return router;
}
