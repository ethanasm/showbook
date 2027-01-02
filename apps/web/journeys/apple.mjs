import { createServer } from 'node:http2';
import { apnsPort } from './stack.mjs';

/** A stand-in for Apple's push service that takes everything it is sent. */
export function standInForApple() {
  /** @type {{ token: string, body: string }[]} */
  const received = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      received.push({ token: req.url.split('/').pop(), body });
      res.writeHead(200);
      res.end();
    });
  });
  return {
    received,
    /** @returns {Promise<void>} */
    listen: () => new Promise((resolve) => void server.listen(apnsPort, '127.0.0.1', () => resolve())),
    close: () => void server.close(),
  };
}
