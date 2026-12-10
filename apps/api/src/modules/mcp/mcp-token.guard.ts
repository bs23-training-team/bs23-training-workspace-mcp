import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { RateLimitStore } from '../identity/rate-limit.js';
import { McpTokensService } from '../mcp-tokens/mcp-tokens.service.js';

/** Requests per token per window. An agent makes a handful of calls per task; 120 a minute leaves room and stops a runaway loop. */
export const MCP_RATE_LIMIT = { limit: 120, windowMs: 60_000 } as const;

const store = new RateLimitStore();

/** Only "Authorization: Bearer <token>". A token in the query string or the body is never read. */
export function bearerToken(header: unknown): string | null {
  if (typeof header !== 'string') return null;
  const match = /^Bearer ([^\s]+)$/.exec(header);
  return match ? match[1] : null;
}

export type McpRequest = {
  headers: Record<string, string | string[] | undefined>;
  auth?: {
    token: string;
    clientId: string;
    scopes: string[];
    extra: { workspaceId: string; pmId: string; tokenId: string };
  };
};

@Injectable()
export class McpTokenGuard implements CanActivate {
  constructor(private readonly tokens: McpTokensService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<McpRequest>();
    const raw = bearerToken(request.headers.authorization);
    const identity = raw ? await this.tokens.authenticate(raw) : null;
    if (!identity) throw new UnauthorizedException('A valid MCP token is required.');

    const hit = store.hit(identity.tokenId, MCP_RATE_LIMIT.limit, MCP_RATE_LIMIT.windowMs);
    if (!hit.allowed) {
      throw new HttpException(
        { message: 'Too many MCP requests. Slow down.', retryAfterSeconds: hit.retryAfterSeconds },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // The SDK passes req.auth to the server factory (ctx.authInfo) and to tool handlers (ctx.http.authInfo).
    request.auth = {
      token: identity.tokenId,
      clientId: identity.pmId,
      scopes: [],
      extra: { workspaceId: identity.workspaceId, pmId: identity.pmId, tokenId: identity.tokenId },
    };
    return true;
  }
}
