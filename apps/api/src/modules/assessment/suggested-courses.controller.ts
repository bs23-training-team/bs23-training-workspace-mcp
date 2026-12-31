import { Body, Controller, Get, Header, HttpCode, Post, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Roles } from '../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import type { AuthenticatedRequest } from '../identity/types.js';
import { AssignSuggestedCourseDto, DismissSuggestedCourseDto } from './suggested-courses.dto.js';
import { SuggestedCoursesService } from './suggested-courses.service.js';

@Controller('assessment/suggestions')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PM')
export class SuggestedCoursesController {
  constructor(private readonly suggestions: SuggestedCoursesService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() request: Partial<AuthenticatedRequest>) {
    if (!request.user) throw new UnauthorizedException();
    return this.suggestions.list(request.user);
  }

  @Post('assign')
  @HttpCode(200)
  assign(@Req() request: Partial<AuthenticatedRequest>, @Body() body: AssignSuggestedCourseDto) {
    if (!request.user) throw new UnauthorizedException();
    return this.suggestions.assign(request.user, body);
  }

  /** Takes a suggested course off the board. The suggestions are kept as DISMISSED, so a trainee still sees them. */
  @Post('dismiss')
  @HttpCode(200)
  dismiss(@Req() request: Partial<AuthenticatedRequest>, @Body() body: DismissSuggestedCourseDto) {
    if (!request.user) throw new UnauthorizedException();
    return this.suggestions.dismiss(request.user, body.key);
  }
}
