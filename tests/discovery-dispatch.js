import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

export function dispatch(app, method, url, { cookie, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = new IncomingMessage(new Socket());
    req.method = method;
    req.url = url;
    req.headers = { ...headers, ...(cookie ? { cookie } : {}) };
    if (body) {
      const payload = JSON.stringify(body);
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(Buffer.byteLength(payload));
      req.push(payload);
    }
    req.push(null);
    const res = new ServerResponse(req);
    res.end = chunk => {
      try { resolve({ status: res.statusCode, headers: res.getHeaders(), value: chunk && JSON.parse(chunk) }); }
      catch (error) { reject(error); }
      return res;
    };
    app(req, res);
  });
}
