import { hostHeaderValidation, localhostHostValidation } from '@modelcontextprotocol/express';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import type { AppServices } from '../../app.js';
import type { AppEnv } from '../../config/env.js';
import { AppError } from '../../utils/errors.js';
import { createTwiggyMcpServer } from './mcp.server.js';

function toWebRequest(req: Request): globalThis.Request {
  const protocol = req.protocol || 'http';
  const host = req.get('host');
  if (typeof host !== 'string' || host.length === 0 || host.trim() !== host) {
    throw new AppError(400, 'INVALID_HOST_HEADER', 'A valid Host header is required');
  }
  const url = `${protocol}://${host}${req.originalUrl}`;

  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (key.toLowerCase() === 'content-length' || value === undefined) continue;
    if (Array.isArray(value)) {
      for (const headerValue of value) {
        if (typeof headerValue !== 'string') {
          throw new AppError(400, 'INVALID_HEADER_VALUE', 'Request header values must be strings');
        }
        headers.append(key, headerValue);
      }
    } else if (typeof value === 'string') {
      headers.set(key, value);
    } else {
      throw new AppError(400, 'INVALID_HEADER_VALUE', 'Request header values must be strings');
    }
  }

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body =
    hasBody && req.body !== undefined ? JSON.stringify(req.body) : undefined;

  return new globalThis.Request(url, {
    method: req.method,
    headers,
    body,
  });
}

async function sendWebResponse(res: Response, webRes: globalThis.Response): Promise<void> {
  res.status(webRes.status);
  webRes.headers.forEach((value, key) => {
    // Avoid duplicating content-length if Express re-sends body
    if (key.toLowerCase() === 'content-length') return;
    res.setHeader(key, value);
  });

  if (!webRes.body) {
    res.end();
    return;
  }

  const text = await webRes.text();
  res.send(text);
}

export interface CreateMcpRouterOptions {
  env: AppEnv;
  requireAuth: RequestHandler;
  services: Pick<
    AppServices,
    'restaurantsService' | 'menusService' | 'cartService' | 'checkoutService' | 'ordersService'
  >;
}

export function createMcpRouter({ env, requireAuth, services }: CreateMcpRouterOptions): Router {
  const router = Router();

  const allowedHosts = env.MCP_ALLOWED_HOSTS
    ? env.MCP_ALLOWED_HOSTS.split(',')
        .map((h) => h.trim())
        .filter(Boolean)
    : undefined;

  if (allowedHosts && allowedHosts.length > 0) {
    router.use(hostHeaderValidation(allowedHosts));
  } else if (env.NODE_ENV !== 'production') {
    router.use(localhostHostValidation());
  }

  // Authenticate every /mcp request using the exact Phase 1 JWT verification middleware
  router.use(requireAuth);

  // Stateless Streamable HTTP endpoint: POST /mcp
  router.post('/', async (req: Request, res: Response, next) => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }

    const server = createTwiggyMcpServer({
      user: {
        id: req.user.id,
        email: req.user.email,
        kind: req.user.kind,
      },
      services,
    });

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    try {
      await server.connect(transport);
      const webReq = toWebRequest(req);
      const webRes = await transport.handleRequest(webReq);
      await sendWebResponse(res, webRes);
    } catch (err) {
      next(err);
    } finally {
      await transport.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    }
  });

  // In stateless Streamable HTTP mode, GET/DELETE session routes return 405
  router.all('/', (_req: Request, res: Response) => {
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed. Use POST /mcp for stateless Streamable HTTP requests.',
      },
      id: null,
    });
  });

  return router;
}
