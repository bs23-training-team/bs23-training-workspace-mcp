import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';

/**
 * Marks the answer of a route as never cacheable. Nest applies `@Header()` only
 * after every guard has passed, so a 401, 403 or 429 from a guard would go out
 * without it. List this guard FIRST in `@UseGuards(...)`: it sets the header
 * before the other guards can refuse the request, and the header stays on the
 * answer whatever the status.
 */
@Injectable()
export class NoStoreGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
        context.switchToHttp().getResponse().setHeader('Cache-Control', 'no-store');

        return true;
    }
}
