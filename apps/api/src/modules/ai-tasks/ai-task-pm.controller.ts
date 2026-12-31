import { Controller, Get, Header, Param, Post, Query, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Roles } from '../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import type { AuthenticatedRequest } from '../identity/types.js';
import { AiTaskPmService } from './ai-task-pm.service.js';

/** PMs see and fix the AI tasks of their own workspace. workspaceId and pmId come from the token only. */
@Controller('pm/ai-tasks')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PM')
export class AiTaskPmController {
  constructor(private readonly service: AiTaskPmService) {}

  @Get('summary')
  @Header('Cache-Control', 'no-store')
  summary(@Req() request: Partial<AuthenticatedRequest>) {
    if (!request.user) throw new UnauthorizedException();
    return this.service.summary(request.user);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() request: Partial<AuthenticatedRequest>, @Query('status') status?: string, @Query('limit') limit?: string, @Query('group') group?: string) {
    if (!request.user) throw new UnauthorizedException();
    return this.service.list(request.user, status, limit, group);
  }

  @Post(':id/requeue')
  @Header('Cache-Control', 'no-store')
  requeue(@Req() request: Partial<AuthenticatedRequest>, @Param('id') id: string) {
    if (!request.user) throw new UnauthorizedException();
    return this.service.requeue(request.user, id);
  }

  @Post(':id/cancel')
  @Header('Cache-Control', 'no-store')
  cancel(@Req() request: Partial<AuthenticatedRequest>, @Param('id') id: string) {
    if (!request.user) throw new UnauthorizedException();
    return this.service.cancel(request.user, id);
  }
}
