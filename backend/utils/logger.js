const isDev = process.env.NODE_ENV !== 'production';

function formatLog(level, message, meta = {}) {
  const timestamp = new Date().toISOString();
  if (isDev) {
    const metaStr = Object.keys(meta).length ? `\n  ${JSON.stringify(meta, null, 2)}` : '';
    return `[${timestamp}] ${level.toUpperCase().padEnd(5)} ${message}${metaStr}`;
  }
  return JSON.stringify({ timestamp, level, message, ...meta });
}

const logger = {
  info: (msg, meta) => console.log(formatLog('info', msg, meta)),
  warn: (msg, meta) => console.warn(formatLog('warn', msg, meta)),
  error: (msg, meta) => console.error(formatLog('error', msg, meta)),
  debug: (msg, meta) => isDev && console.debug(formatLog('debug', msg, meta)),
  socket: (event, data) => isDev && console.log(formatLog('socket', `[${event}]`, data))
};

// Express request logger middleware
function requestLogger(req, res, next) {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    logger[level](`${req.method} ${req.path}`, {
      status: res.statusCode,
      duration: `${duration}ms`,
      ip: req.ip
    });
  });
  next();
}

module.exports = { logger, requestLogger };
