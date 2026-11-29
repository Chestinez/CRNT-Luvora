const app = require('./app');
const { skipFaceVerification } = require('./db/dev-face-verification');

const port = process.env.PORT || 3000;

const logPort = () => console.log(`App listening on port ${port}`);
const server = skipFaceVerification
  ? app.listen(port, '127.0.0.1', logPort)
  : app.listen(port, logPort);

// Graceful shutdown
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
