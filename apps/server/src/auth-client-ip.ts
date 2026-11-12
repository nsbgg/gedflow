import type { RequestHandler } from 'express';

// req.ip uses the socket address unless Express trusts an explicitly configured
// proxy. Always replace this private header, including on direct connections.
export const setAuthClientIp: RequestHandler = (req, _res, next) => {
  req.headers['x-gedflow-client-ip'] = req.ip || req.socket.remoteAddress || '127.0.0.1';
  next();
};
