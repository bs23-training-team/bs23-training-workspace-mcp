import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { allowedMcpHosts, hostProblem } from './mcp-hosts.js';

/** Runs BEFORE the token guard: a request for a host we do not serve is refused (403) without looking at any token. */
@Injectable()
export class McpHostGuard implements CanActivate {
  private readonly allowed: string[];

  constructor(config: ConfigService) {
    this.allowed = allowedMcpHosts(config.get<string>('MCP_ALLOWED_HOSTS'));
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const host = request.headers.host;
    const problem = hostProblem(typeof host === 'string' ? host : undefined, this.allowed);
    if (problem) throw new ForbiddenException('This host is not allowed.');
    return true;
  }
}
