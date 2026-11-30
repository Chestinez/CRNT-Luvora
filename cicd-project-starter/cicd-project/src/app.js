const express = require('express');
const createError = require('http-errors');
const path = require('path');

// Import route handlers
const somethingRouter = require('./routers/Something.router');
const personRouter = require('./routers/Person.router');
const postRouter = require('./routes/posts/posts.routes');
const discoveryRouter = require('./routes/discovery/discovery.routes');
const chatRouter = require('./routes/chat/chat.routes');
const notificationsRouter = require('./routes/notifications/notifications.routes');
const personalityRouter = require('./routes/personality/personality.routes');
const compatibilityRouter = require('./routes/compatibility/compatibility.routes');
const profileSetupRouter = require('./routes/profile-setup/profile-setup.routes');
const profilePhotoRouter = require('./routes/profile-setup/profile-photo.routes');
const createAuthRouter = require('./auth/auth.routes');
const { authenticate, sameOrigin } = require('./auth/session');
const chatEvents = require('./services/chat/chat.events');

const app = express();

// Refresh open chat pages after a successful connection change.
app.use('/api/discovery', (req, res, next) => {
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) {
    res.once('finish', () => {
      if (res.statusCode < 300) chatEvents.emit('changed');
    });
  }
  next();
});

// Parse incoming JSON request bodies (e.g. from POST/PUT requests)
app.use(express.json());

app.use('/api/auth', createAuthRouter());
app.get('/signup', (_req, res) => res.redirect('/auth/signup.html'));
app.get(['/', '/login'], (_req, res) => res.redirect('/auth/login.html'));
app.get('/auth/profile.html', (_req, res) => res.redirect('/profile-setup/?mode=edit'));

// Serve static files (HTML, CSS, JS, images) from the 'public' folder.
app.use(express.static(path.join(__dirname, 'public')));

// Browsers automatically request /favicon.ico — return 204 (no content) to avoid 404 noise.
app.get('/favicon.ico', (req, res) => res.status(204).end());

app.use('/somethings', somethingRouter);
app.use('/persons', personRouter);
// Supabase-verified identity supplies the existing social routes with req.user.id.
app.use(
  [
    '/api/posts',
    '/api/discovery',
    '/api/chat',
    '/api/notifications',
    '/api/personality',
    '/api/profile-setup',
    '/api/compatibility',
  ],
  (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  },
);
app.use('/api/posts', sameOrigin, authenticate, postRouter);
app.use('/api/discovery', sameOrigin, authenticate, discoveryRouter);
app.use('/api/chat', sameOrigin, authenticate, chatRouter);
app.use('/api/notifications', sameOrigin, authenticate, notificationsRouter);
app.use('/api/profile-setup/me/photos', sameOrigin, authenticate, profilePhotoRouter);
app.use('/api/profile-setup', sameOrigin, authenticate, profileSetupRouter);
app.use('/api/personality', sameOrigin, authenticate, personalityRouter);
app.use('/api/compatibility', sameOrigin, authenticate, compatibilityRouter);

// 404 handler — if no route above matched the request,
// create a 404 error and pass it to the error handler below.
app.use((req, res, next) => {
  next(createError(404, `Unknown resource ${req.method} ${req.originalUrl}`));
});

// Global error handler — catches all errors thrown or passed via next(err).
// Sends a consistent JSON response instead of Express's default HTML error page.
// NOTE: Express requires exactly 4 parameters (error, req, res, next) to recognize
// this as an error handler. 'next' is not used here, so we disable the ESLint rule.
// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  if (/^\/api(?:\/|$)/i.test(req.path)) {
    const status = error.status || 500;
    const message = error.expose ? error.message : 'Could not complete the request.';
    if (!error.expose) console.error('Luvora API request failed', error.code || status);
    return res.set('Cache-Control', 'no-store').status(status).json({ error: message });
  }
  console.error(error);
  const status = error.status || 500;
  res.status(status).json({ error: error.message });
});

module.exports = app;
