export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function sendJson(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

// Works both on Vercel (which may pre-read req.body) and on the local server.
export async function readBody(req, limit) {
  let pre;
  try { pre = req.body; } catch { throw new HttpError(400, 'The request body is not valid.'); }
  let buf;
  if (Buffer.isBuffer(pre)) buf = pre;
  else if (typeof pre === 'string') buf = Buffer.from(pre);
  else if (pre && typeof pre === 'object') buf = Buffer.from(JSON.stringify(pre));
  else {
    const parts = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new HttpError(413, 'The upload is too large.');
      parts.push(chunk);
    }
    buf = Buffer.concat(parts);
  }
  if (buf.length > limit) throw new HttpError(413, 'The upload is too large.');
  return buf;
}

export async function readJson(req, limit = 600_000) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  try {
    const value = JSON.parse(buf.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new HttpError(400, 'Expected a JSON object.');
  }
}
