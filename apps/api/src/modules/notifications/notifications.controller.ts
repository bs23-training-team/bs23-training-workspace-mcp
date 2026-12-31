import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { NotificationListResponse, UnreadCountResponse } from '@bs23/contracts';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import { Roles } from '../identity/decorators/access.decorators.js';
import { NotificationBellService, type BellOwner } from './notification-bell.service.js';

/** The part of `req.user` that the JwtAuthGuard sets: `sub` is the PM id or the User id. */
interface RequestWithUser {
  user?: { sub?: string; workspaceId?: string; role?: string };
}

const MAX_CURSOR_LENGTH = 64;

/**
 * The bell of the signed-in account (a PM or a user). HTTP only: read the request, call the service. Who is asking comes only from
 * `req.user`, never from the query or the body. An account only ever sees and changes its own notices.
 */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PM', 'USER')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly bell: NotificationBellService) {}

  @Get()
  list(
    @Req() req: RequestWithUser,
    @Query('cursor') cursor?: unknown,
    @Query('limit') limit?: unknown,
  ): Promise<NotificationListResponse> {
    return this.bell.list(ownerOf(req), { cursor: cursorOf(cursor), limit: toInt(limit, 'limit') });
  }

  @Get('unread-count')
  unreadCount(@Req() req: RequestWithUser): Promise<UnreadCountResponse> {
    return this.bell.unreadCount(ownerOf(req));
  }

  // Declared before ':id/read' so "read-all" is never taken for an id.
  @Patch('read-all')
  @HttpCode(204)
  readAll(@Req() req: RequestWithUser): Promise<void> {
    return this.bell.markAllRead(ownerOf(req));
  }

  @Patch(':id/read')
  @HttpCode(204)
  read(@Req() req: RequestWithUser, @Param('id') id: string): Promise<void> {
    return this.bell.markRead(ownerOf(req), id);
  }
}

function ownerOf(req: RequestWithUser): BellOwner {
  const user = req.user;
  if (!user?.sub || !user.workspaceId) throw new UnauthorizedException('Authentication is required.');
  if (user.role === 'PM') return { workspaceId: user.workspaceId, pmId: user.sub };
  if (user.role === 'USER') return { workspaceId: user.workspaceId, userId: user.sub };
  throw new UnauthorizedException('Authentication is required.');
}

/** A query value must be one plain string. `?cursor=a&cursor=b` arrives as an array: answer 400, never a 500. */
function once(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new BadRequestException(`${name} must be given once, as text.`);
  return value;
}

function cursorOf(value: unknown): string | undefined {
  const text = once(value, 'cursor');
  if (!text) return undefined;
  if (text.length > MAX_CURSOR_LENGTH) throw new BadRequestException('cursor is not valid.');
  return text;
}

function toInt(value: unknown, name: string): number | undefined {
  const text = once(value, name);
  if (text === undefined || text === '') return undefined;
  const n = Number(text);
  if (!Number.isInteger(n)) throw new BadRequestException(`${name} must be a whole number.`);
  return n;
}
