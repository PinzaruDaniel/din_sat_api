import { createPickupRoutes } from '../presentation/features/pickup/pickupRoutes.js';
import express from 'express';
import session from 'express-session';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { createAuthRoutes } from '../presentation/features/auth/authRoutes.js';
import { createCatalogRoutes } from '../presentation/features/catalog/catalogRoutes.js';
import { createProducersRoutes } from '../presentation/features/producers/producersRoutes.js';
import { createOrdersRoutes } from '../presentation/features/orders/ordersRoutes.js';
import { createAiRoutes } from '../presentation/features/ai/aiRoutes.js';
import { createDashboardRoutes } from '../presentation/features/dashboard/dashboardRoutes.js';
import { createDocsRoutes } from '../presentation/http/docsRoutes.js';
import {
  csrfProtection,
  requireUser,
} from '../presentation/http/middlewares/security.js';

export function createApp({ services, sessionStore, config, checkReadiness }) {
  if (!config.sessionSecret || config.sessionSecret.length < 32)
    throw new Error('SESSION_SECRET must contain at least 32 characters.');
  if (config.production && (!sessionStore || config.demo))
    throw new Error(
      'Production requires external persistence and a durable session store.',
    );
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.set('X-Request-Id', req.requestId);
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(
    cors({
      origin: config.origin,
      credentials: true,
      allowedHeaders: ['Content-Type', 'X-CSRF-Token', 'Idempotency-Key'],
    }),
  );
  app.get('/api/v1/health', (_req, res) =>
    res.json({ status: 'ok', mode: config.demo ? 'demo' : 'connected' }),
  );
  app.get('/api/v1/ready', async (_req, res) => {
    try {
      if (checkReadiness) await checkReadiness();
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  app.use(
    rateLimit({
      windowMs: 60000,
      limit: 300,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (req, res) =>
        res.status(429).json({
          code: 'RATE_LIMITED',
          message: 'Prea multe cereri. Încearcă din nou într-un minut.',
          requestId: req.requestId,
        }),
    }),
  );
  app.use(express.json({ limit: '20kb' }));
  const cookieOptions = {
    httpOnly: true,
    secure: config.production,
    sameSite: config.cookieSameSite ?? 'lax',
    path: '/',
  };
  app.use(
    session({
      name: 'dinsat.sid',
      secret: config.sessionSecret,
      store: sessionStore,
      resave: false,
      saveUninitialized: false,
      cookie: { ...cookieOptions, maxAge: 8 * 60 * 60 * 1000 },
    }),
  );
  app.get(['/docs', '/api-docs'], (_req, res) =>
    res.redirect(302, '/api/v1/docs'),
  );
  app.use('/api/v1', createDocsRoutes());
  app.use('/api/v1', csrfProtection({ allowedOrigin: config.origin }));
  const authRateHandler = (req, res) =>
    res.status(429).json({
      code: 'RATE_LIMITED',
      message: 'Prea multe încercări. Revino în 15 minute.',
      requestId: req.requestId,
    });
  const authLimiter = rateLimit({
    windowMs: 15 * 60000,
    limit: config.authLimit ?? 15,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: authRateHandler,
  });
  const registerLimiter = rateLimit({
    windowMs: 15 * 60000,
    limit: config.registerLimit ?? config.authLimit ?? 15,
    skipSuccessfulRequests: false,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: authRateHandler,
  });
  app.use(
    '/api/v1/auth',
    createAuthRoutes({
      auth: services.auth,
      authLimiter,
      registerLimiter,
      cookieOptions,
    }),
  );
  const authenticated = requireUser(services.auth);
  app.use(
    '/api/v1/ai',
    createAiRoutes({ assistant: services.assistant, authenticated }),
  );
  app.use(
    '/api/v1',
    createCatalogRoutes({ catalog: services.catalog, authenticated }),
  );
  app.use(
    '/api/v1',
    createProducersRoutes({ producers: services.producers, authenticated }),
  );
  app.use(
    '/api/v1',
    createPickupRoutes({ pickup: services.pickup, authenticated }),
  );
  app.use(
    '/api/v1/orders',
    createOrdersRoutes({ orders: services.orders, authenticated }),
  );
  app.use(
    '/api/v1',
    createDashboardRoutes({ dashboard: services.dashboard, authenticated }),
  );
  app.use((req, res) =>
    res.status(404).json({
      code: 'NOT_FOUND',
      message: 'Resursa nu a fost găsită.',
      requestId: req.requestId,
    }),
  );
  app.use((error, req, res, _next) => {
    const status = error.status ?? 500;
    if (status >= 500)
      console.error({ requestId: req.requestId, message: error.message });
    let code = error.code;
    let message = error.message;
    if (!code) {
      if (status === 400) {
        code = 'INVALID_JSON';
        message = 'Formatul datelor trimise nu este valid.';
      } else if (status === 413) {
        code = 'PAYLOAD_TOO_LARGE';
        message = 'Datele trimise depășesc limita permisă.';
      } else if (status === 415) {
        code = 'UNSUPPORTED_MEDIA_TYPE';
        message = 'Tipul sau codarea conținutului nu este acceptată.';
      } else {
        code = 'INTERNAL_ERROR';
      }
    }
    res.status(status).json({
      code,
      message: status >= 500 ? 'A apărut o eroare. Încearcă din nou.' : message,
      fieldErrors: error.fieldErrors,
      requestId: req.requestId,
    });
  });
  return app;
}
