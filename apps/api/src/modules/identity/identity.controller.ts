import {
    Body,
    Controller,
    Delete,
    Get,
    Header,
    Headers,
    HttpCode,
    Inject,
    Param,
    ParseUUIDPipe,
    Post,
    Req,
    Res,
    UnauthorizedException,
    ForbiddenException,
    UseGuards,
    ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { REFRESH_COOKIE, clearAuthCookies, isWebRequest, lacksCsrfHeader, readCookie, setAuthCookies } from './auth-cookies.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { NoStoreGuard } from './guards/no-store.guard.js';
import { RateLimitGuard } from './guards/rate-limit.guard.js';
import { RolesGuard } from './guards/roles.guard.js';
import { AccountProvisioningService } from './account-provisioning.service.js';
import { AllowMustChangePassword, Roles } from './decorators/access.decorators.js';
import { RateLimit } from './decorators/rate-limit.decorator.js';
import type { AuthenticatedRequest } from './types.js';
import { IdentityService } from './identity.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RefreshDto } from './dto/refresh.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { CreatePmDto } from './dto/create-pm.dto.js';
import { CreateTraineeDto } from './dto/create-trainee.dto.js';

// `expectedType` makes validation independent of emitted decorator metadata
// (a test runner such as Vitest does not emit it), so the same DTO rules apply
// in the real build and in the route-level tests.
const validation = (expectedType: new () => object) =>
    new ValidationPipe({
        whitelist: true,
        transform: true,
        expectedType,
    });

/**
 * E01 authentication API (routes follow the E01 SRS section 5).
 *
 * There is NO public PM sign-up. Accounts are created only by a signed-in,
 * PM through the PM Dashboard's Add PM / Add Trainee workflows
 * (POST /auth/accounts/*), which are guarded by JwtAuthGuard + RolesGuard and
 * re-checked in AccountProvisioningService. The very first PM is created by an
 * operator command (cli/provision-initial-pm.ts).
 */
@Controller('auth')
export class IdentityController {
    constructor(
        @Inject(IdentityService) private readonly identityService: IdentityService,
        @Inject(AccountProvisioningService)
        private readonly provisioning: AccountProvisioningService,
        @Inject(ConfigService) private readonly config: ConfigService,
    ) { }

    // One login endpoint for both roles. `identifier` is the registered email
    // for a PM (looked up in Pm) or the assigned Trainee ID for a user (looked
    // up in User.userId). The role comes from the table the account is in.
    @Post('login')
    @HttpCode(200)
    @UseGuards(RateLimitGuard)
    @RateLimit('login', 'login-ip', 'login-account')
    async login(
        @Body(validation(LoginDto)) dto: LoginDto,
        @Req() req: Request,
        @Res({ passthrough: true }) res: Response,
        @Headers('user-agent') userAgent?: string,
    ) {
        return this.browserTokens(req, res, await this.identityService.login(dto, userAgent, req.ip));
    }

    @Post('refresh')
    @HttpCode(200)
    @UseGuards(RateLimitGuard)
    @RateLimit('refresh')
    async refresh(
        @Body(validation(RefreshDto)) dto: RefreshDto,
        @Req() req: Request,
        @Res({ passthrough: true }) res: Response,
    ) {
        // The web app's refresh token is in a cookie; scripts still send it in the body.
        const fromCookie = dto.refreshToken ? undefined : readCookie(req, REFRESH_COOKIE);
        const token = dto.refreshToken ?? fromCookie;

        if (!token) {
            throw new UnauthorizedException('Invalid or expired refresh token.');
        }

        if (fromCookie && lacksCsrfHeader(req)) {
            throw new ForbiddenException('This request is missing the X-Requested-With header.');
        }

        try {
            return this.browserTokens(req, res, await this.identityService.refresh(token));
        } catch (error) {
            // A refused refresh token is no use again: the browser drops its cookies and shows the sign-in page.
            if (error instanceof UnauthorizedException && isWebRequest(req)) clearAuthCookies(res, this.config);
            throw error;
        }
    }

    /**
     * A browser sign-in (the web app sends X-Requested-With) gets its tokens as HttpOnly cookies and the body
     * has none. Any other caller (a script, a test) gets them in the body, as before.
     */
    private browserTokens<T extends { accessToken: string; refreshToken: string; session: { expiresAt: Date } }>(
        req: Request,
        res: Response,
        result: T,
    ): Omit<T, 'accessToken' | 'refreshToken'> | T {
        if (!isWebRequest(req)) return result;
        setAuthCookies(res, this.config, result, result.session.expiresAt);
        const { accessToken: _accessToken, refreshToken: _refreshToken, ...rest } = result;
        return rest;
    }

    // ----- Password recovery (public) ---------------------------------

    @Post('password/forgot')
    @HttpCode(200)
    @UseGuards(RateLimitGuard)
    @RateLimit('password-forgot', 'password-forgot-ip', 'password-forgot-account')
    forgotPassword(@Body(validation(ForgotPasswordDto)) dto: ForgotPasswordDto) {
        return this.identityService.forgotPassword(dto);
    }

    @Post('password/reset')
    @HttpCode(200)
    @UseGuards(RateLimitGuard)
    @RateLimit('password-reset')
    resetPassword(@Body(validation(ResetPasswordDto)) dto: ResetPasswordDto) {
        return this.identityService.resetPassword(dto);
    }

    // ----- PM Dashboard: Add PM / Add Trainee (PM only) ---------------------
    // The actor is ALWAYS taken from the verified access token (`req.user`),
    // never from the body.

    @Post('accounts/pms')
    @UseGuards(RateLimitGuard, JwtAuthGuard, RolesGuard)
    @RateLimit('account-provision')
    @Roles('PM')
    createPm(@Body(validation(CreatePmDto)) dto: CreatePmDto, @Req() req: AuthenticatedRequest) {
        return this.provisioning.createPm(req.user, dto);
    }

    @Post('accounts/trainees')
    @UseGuards(RateLimitGuard, JwtAuthGuard, RolesGuard)
    @RateLimit('account-provision')
    @Roles('PM')
    createTrainee(@Body(validation(CreateTraineeDto)) dto: CreateTraineeDto, @Req() req: AuthenticatedRequest) {
        return this.provisioning.createTrainee(req.user, dto);
    }

    // A PM sets a temporary password for a trainee of the same workspace. The password is in the response only, never cached (NoStoreGuard covers the guard refusals too).
    @Post('accounts/trainees/:userId/reset-password')
    @HttpCode(200)
    @Header('Cache-Control', 'no-store')
    @UseGuards(NoStoreGuard, RateLimitGuard, JwtAuthGuard, RolesGuard)
    @RateLimit('account-password-reset')
    @Roles('PM')
    resetTraineePassword(@Param('userId') userId: string, @Req() req: AuthenticatedRequest) {
        return this.provisioning.resetTraineePassword(req.user, userId);
    }

    // ----- Signed-in account -------------------------------------------

    @UseGuards(JwtAuthGuard)
    @AllowMustChangePassword()
    @Post('logout')
    @HttpCode(200)
    async logout(@Req() req: AuthenticatedRequest, @Res({ passthrough: true }) res: Response) {
        clearAuthCookies(res, this.config);
        return this.identityService.logout(req.user.sid);
    }

    @UseGuards(JwtAuthGuard)
    @AllowMustChangePassword()
    @Get('me')
    me(@Req() req: AuthenticatedRequest) {
        return this.identityService.me(req.user.role, req.user.sub);
    }

    // Change Password (also completes the mandatory first-login change)
    @UseGuards(JwtAuthGuard)
    @AllowMustChangePassword()
    @Post('password/change')
    @HttpCode(200)
    changePassword(
        @Body(validation(ChangePasswordDto)) dto: ChangePasswordDto,
        @Req() req: AuthenticatedRequest,
    ) {
        return this.identityService.changePassword(
            req.user.role,
            req.user.sub,
            req.user.workspaceId,
            req.user.sid,
            dto,
        );
    }

    // ----- Sessions ---------------------------------------------------

    @UseGuards(JwtAuthGuard)
    @AllowMustChangePassword()
    @Get('sessions')
    listSessions(@Req() req: AuthenticatedRequest) {
        return this.identityService.listSessions(
            req.user.role,
            req.user.sub,
            req.user.sid,
        );
    }

    @UseGuards(JwtAuthGuard)
    @AllowMustChangePassword()
    @Delete('sessions/:sessionId')
    revokeSession(
        @Param('sessionId', new ParseUUIDPipe()) sessionId: string,
        @Req() req: AuthenticatedRequest,
    ) {
        return this.identityService.revokeSession(
            req.user.role,
            req.user.sub,
            req.user.workspaceId,
            sessionId,
        );
    }
}
