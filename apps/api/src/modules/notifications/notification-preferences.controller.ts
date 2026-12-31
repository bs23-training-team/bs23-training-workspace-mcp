import { BadRequestException, Body, Controller, ForbiddenException, Get, Put, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import type { NotificationPreferencesResponse } from '@bs23/contracts';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import { Roles } from '../identity/decorators/access.decorators.js';
import { NotificationPreferenceService, type PreferenceOwner } from './notification-preference.service.js';

/** The part of `req.user` that the JwtAuthGuard sets: `sub` is the PM id. */
interface RequestWithUser {
  user?: { sub?: string; workspaceId?: string; role?: string };
}

/**
 * The check boxes of a PM's Settings > Notifications. PM only: a user has no check boxes. HTTP only: read the request, call the service.
 * Who is asking comes only from `req.user`.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PM')
@Controller('notifications/preferences')
export class NotificationPreferencesController {
  constructor(private readonly preferences: NotificationPreferenceService) {}

  @Get()
  list(@Req() req: RequestWithUser): Promise<NotificationPreferencesResponse> {
    return this.preferences.list(pmOf(req));
  }

  @Put()
  set(@Req() req: RequestWithUser, @Body() body: { group?: unknown; enabled?: unknown } | undefined): Promise<NotificationPreferencesResponse> {
    const owner = pmOf(req);
    if (typeof body?.group !== 'string' || body.group.length === 0 || body.group.length > 80) {
      throw new BadRequestException('group must be the name of a notification group.');
    }
    if (typeof body.enabled !== 'boolean') throw new BadRequestException('enabled must be true or false.');
    return this.preferences.set(owner, body.group, body.enabled);
  }
}

function pmOf(req: RequestWithUser): PreferenceOwner {
  const user = req.user;
  if (!user?.sub || !user.workspaceId) throw new UnauthorizedException('Authentication is required.');
  if (user.role !== 'PM') throw new ForbiddenException('PM role is required.');
  return { workspaceId: user.workspaceId, pmId: user.sub };
}
