if (process.argv.includes('--local-development')) {
  process.env.LUVORA_DEV_SKIP_FACE_VERIFICATION ??= '1';
}

const app = require('./app');
const { skipFaceVerification } = require('./db/dev-face-verification');

const port = process.env.PORT || 3000;

const server = skipFaceVerification ? app.listen(port, '127.0.0.1') : app.listen(port);

server.once('listening', () => console.log(`App listening on port ${port}`));
server.once('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `Port ${port} is already in use. Stop the other server or set PORT to a free port.`,
    );
  } else {
    console.error(`Could not start Luvora on port ${port}.`, error.message);
  }
  process.exitCode = 1;
});

// Graceful shutdown
process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));
