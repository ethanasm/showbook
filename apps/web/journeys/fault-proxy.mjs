/**
 * Sits between the clients and the journey server and breaks a chosen request
 * in a chosen way. It is a separate process on purpose: the app has no fault
 * switch to leave on by mistake, and the web page and the iPhone app go through
 * the same one.
 *
 *   POST /__journey/fault  {"mode": "...", "procedure": "shows.create", "times": 1}
 *   POST /__journey/fault  {"mode": "none"}   clears them
 *   GET  /__journey/log    what happened to each matching request
 *   POST /__journey/session {"persona": "pro_user"}   who the iPhone app signs in as next
 *   GET  /__journey/session   that person's session, for the app's test sign-in
 *
 * Modes:
 *   discard   never forwards it and answers as if it was saved (a false success)
 *   reject    never forwards it and answers 503
 *   drop-ack  forwards it, waits for the server to finish, then cuts the line
 */
import { createServer, request } from 'node:http';
import { mintSession, PERSONAS } from './personas.mjs';

export const FAULT_MODES = ['discard', 'reject', 'drop-ack'];

/** The reply a real save would get, made up from the request alone. */
export function falseSuccess(procedures, rawBody, batched) {
  const body = JSON.parse(rawBody || '{}');
  const results = procedures.map((_, i) => {
    const input = (batched ? body[i] : body)?.json ?? {};
    const show = { ...input, id: input.id ?? input.showId, state: 'watching', showPerformers: [] };
    return { result: { data: { json: show } } };
  });
  return batched ? results : results[0];
}

export function startFaultProxy({ port, target, host = '127.0.0.1' }) {
  let faults = [];
  let persona = PERSONAS.free_user;
  const log = [];

  const readBody = async (req) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks);
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${host}:${port}`);
    const reply = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === '/__journey/log') return reply(200, log);
    if (url.pathname === '/__journey/fault' && req.method === 'POST') {
      const fault = JSON.parse((await readBody(req)).toString() || '{}');
      if (fault.mode === 'none') faults = [];
      else if (!FAULT_MODES.includes(fault.mode) || !fault.procedure) return reply(400, { error: 'unknown fault' });
      else faults.push({ mode: fault.mode, procedure: fault.procedure, left: fault.times ?? 1 });
      return reply(200, { faults });
    }

    if (url.pathname === '/__journey/session') {
      if (req.method === 'POST') persona = PERSONAS[JSON.parse((await readBody(req)).toString()).persona] ?? persona;
      const { id, email, name } = persona;
      return reply(200, { token: await mintSession(persona), user: { id, email, name, image: null } });
    }

    const procedures = url.pathname.startsWith('/api/trpc/')
      ? decodeURIComponent(url.pathname.slice('/api/trpc/'.length)).split(',')
      : [];
    const fault = faults.find((f) => f.left > 0 && procedures.includes(f.procedure));
    if (fault) {
      fault.left -= 1;
      log.push({ procedure: fault.procedure, mode: fault.mode });
    }
    if (fault?.mode === 'discard') {
      const body = (await readBody(req)).toString();
      return reply(200, falseSuccess(procedures, body, url.searchParams.get('batch') === '1'));
    }
    if (fault?.mode === 'reject') {
      await readBody(req);
      return reply(503, { error: 'refused before the write' });
    }

    const upstream = request(
      { host: '127.0.0.1', port: target, path: req.url, method: req.method, headers: req.headers },
      (answer) => {
        if (fault?.mode === 'drop-ack') {
          answer.resume();
          answer.on('end', () => {
            log.at(-1).upstreamStatus = answer.statusCode;
            // Cut part-way through the reply. Cut before its first byte,
            // Chromium quietly sends the request again itself.
            res.writeHead(200, { 'content-type': 'application/json', 'content-length': '4096' });
            res.write('[', () => req.socket.destroy());
          });
          return;
        }
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on('error', () => (res.headersSent ? res.destroy() : reply(502, { error: 'server not reachable' })));
    req.pipe(upstream);
  });

  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}
