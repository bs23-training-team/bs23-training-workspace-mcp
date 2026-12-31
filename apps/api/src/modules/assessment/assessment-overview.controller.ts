import { Controller, Get, Header, Query, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Roles } from '../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import type { AuthenticatedRequest } from '../identity/types.js';
import { AssessmentOverviewService, type OverviewQuery } from './assessment-overview.service.js';

@Controller('assessment')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PM')
export class AssessmentOverviewController {
  constructor(private readonly overview: AssessmentOverviewService) {}

  @Get('overview')
  @Header('Cache-Control', 'no-store')
  read(@Req() request: Partial<AuthenticatedRequest>, @Query() query: OverviewQuery) {
    if (!request.user) throw new UnauthorizedException();
    return this.overview.overview(request.user, query);
  }
}
