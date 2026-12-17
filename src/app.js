
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const photoStorage = require('./services/photoStorage');
const env = require('./config/env');
const routes = require('./routes');

const {
  notFound,
  errorHandler,
} = require('./middleware/errorHandler');

const app = express();

// ======================================================
// APPLICATION CONFIGURATION
// ======================================================

app.disable('x-powered-by');

// ======================================================
// HTTP REQUEST LOGGER
// ======================================================

morgan.token('request-id', (req) => {
  return req.headers['x-request-id'] || '-';
});

app.use(
  morgan(
    ':date[iso] :request-id :remote-addr :method :url :status :response-time ms - :res[content-length] bytes',
    {
      skip: (req) => req.path === '/api/health',
    }
  )
);

// ======================================================
// SECURITY - HELMET
// ======================================================

app.use(
  helmet({
    crossOriginResourcePolicy: {
      policy: 'cross-origin',
    },
  })
);

// ======================================================
// CORS
// ======================================================

const corsOrigins =
  env.corsOrigin === '*'
    ? true
    : env.corsOrigin
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean);

app.use(
  cors({
    origin: corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Request-ID',
    ],
    credentials: env.corsOrigin !== '*',
  })
);

// ======================================================
// BODY PARSER
// ======================================================

const jsonDefault = express.json({
  limit: '1mb',
});

const jsonPhoto = express.json({
  limit: '6mb',
});

app.use((req, res, next) => {
  const isPhotoUpload =
    req.method === 'POST' &&
    /^\/api\/places\/[^/]+\/photos\/?$/.test(req.path);

  const parser = isPhotoUpload
    ? jsonPhoto
    : jsonDefault;

  parser(req, res, next);
});

// ======================================================
// STATIC FILES - USER UPLOADS
// ======================================================

// Dedicated photo serving endpoint
app.get(
  '/uploads/places/:placeId/:file',
  photoStorage.serve
);

// Static upload directory
app.use(
  '/uploads',
  express.static(env.uploadsDir, {
    maxAge: '7d',
    index: false,
    dotfiles: 'deny',
  })
);

// ======================================================
// RATE LIMITING
// ======================================================

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,

  handler: (req, res) => {
    console.warn(
      `[RATE LIMIT] ${req.method} ${req.originalUrl} - ${req.ip}`
    );

    return res.status(429).json({
      success: false,
      message: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.',
    });
  },
});

app.use('/api', apiLimiter);

// ======================================================
// API ROUTES
// ======================================================

app.use('/api', routes);

// ======================================================
// 404 HANDLER
// ======================================================

app.use(notFound);

// ======================================================
// GLOBAL ERROR HANDLER
// ======================================================

app.use(errorHandler);

// ======================================================
// EXPORT APPLICATION
// ======================================================

module.exports = app;
