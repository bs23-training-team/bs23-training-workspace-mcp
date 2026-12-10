import { timingSafeEqual } from 'node:crypto';
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';

/**
 * SPIKE ONLY. Accepts "Authorization: Bearer <MCP_DEV_TOKEN>" and refuses everything when
 * NODE_ENV is "production" or MCP_DEV_TOKEN is not set. Real per-PM tokens replace this later.
 */
@Injectable()
export class McpDevGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.MCP_DEV_TOKEN;
    if (process.env.NODE_ENV === 'production' || !expected) {
      throw new UnauthorizedException('MCP is not enabled.');
    }
    const request = context.switchToHttp().getRequest();
    const header: unknown = request.headers.authorization;
    const given = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : '';
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException('Invalid MCP token.');
    }
    // Fixed fake identity; the handler passes req.auth to the factory as ctx.authInfo.
    request.auth = { token: 'dev', clientId: 'dev-pm', scopes: [], extra: { workspaceId: 'dev' } };
    return true;
  }
}
