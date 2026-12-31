import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../identity/decorators/access.decorators.js';
import { JwtAuthGuard } from '../identity/guards/jwt-auth.guard.js';
import { RolesGuard } from '../identity/guards/roles.guard.js';
import type { AuthenticatedRequest } from '../identity/types.js';
import { McpTokensService } from './mcp-tokens.service.js';

/** A PM manages their own MCP tokens. The token itself is shown once, in the answer to POST. */
@Controller('mcp-tokens')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('PM')
export class McpTokensController {
  constructor(private readonly tokens: McpTokensService) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  create(@Req() request: Partial<AuthenticatedRequest>, @Body() body: unknown) {
    if (!request.user) throw new UnauthorizedException();
    return this.tokens.create(request.user, body);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  list(@Req() request: Partial<AuthenticatedRequest>) {
    if (!request.user) throw new UnauthorizedException();
    return this.tokens.list(request.user);
  }

  @Delete(':id')
  @Header('Cache-Control', 'no-store')
  revoke(@Req() request: Partial<AuthenticatedRequest>, @Param('id') id: string) {
    if (!request.user) throw new UnauthorizedException();
    return this.tokens.revoke(request.user, id);
  }
}
