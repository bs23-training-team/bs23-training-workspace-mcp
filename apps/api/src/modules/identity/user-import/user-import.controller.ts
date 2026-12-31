import { USER_IMPORT_MAX_BYTES, type UserImportMonthlyPreviewResponse, type UserImportSaveResponse } from '@bs23/contracts';
import {
    BadRequestException,
    Body,
    CallHandler,
    Controller,
    ExecutionContext,
    HttpCode,
    Injectable,
    NestInterceptor,
    PayloadTooLargeException,
    Post,
    Req,
    UploadedFile,
    UseGuards,
    UseInterceptors,
    ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { catchError, throwError, type Observable } from 'rxjs';

import { Roles } from '../decorators/access.decorators.js';
import { RateLimit } from '../decorators/rate-limit.decorator.js';
import { JwtAuthGuard } from '../guards/jwt-auth.guard.js';
import { NoStoreGuard } from '../guards/no-store.guard.js';
import { RateLimitGuard } from '../guards/rate-limit.guard.js';
import { RolesGuard } from '../guards/roles.guard.js';
import type { AuthenticatedRequest } from '../types.js';
import { TOO_LARGE, WRONG_FILE, type UploadedImportFile } from './file-reader.js';
import { PreviewImportDto, SaveImportDto } from './save-import.dto.js';
import { UserImportService } from './user-import.service.js';

// `expectedType` keeps validation working when decorator metadata is not emitted (Vitest), as in the other identity controllers.
const validation = new ValidationPipe({ whitelist: true, transform: true, expectedType: SaveImportDto });
const previewValidation = new ValidationPipe({ whitelist: true, transform: true, expectedType: PreviewImportDto });

/** What the PM reads when the upload itself is refused: the file is too big, or it is not one file in the field "file". */
@Injectable()
export class UploadMessages implements NestInterceptor {
    intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
        return next.handle().pipe(
            catchError((error: unknown) => {
                if (error instanceof PayloadTooLargeException) return throwError(() => new PayloadTooLargeException(TOO_LARGE));
                // Multer's own wording ("Unexpected field", "Too many files", "Boundary not found") means nothing to a PM.
                if (error instanceof BadRequestException && typeof error.getResponse() === 'object' && /unexpected|too many|multipart|boundary/i.test(error.message)) {
                    return throwError(() => new BadRequestException(WRONG_FILE));
                }
                return throwError(() => error);
            }),
        );
    }
}

/**
 * The user upload (an .xlsx or .csv of users), in two steps: `preview` checks the file and writes nothing, `save` checks the corrected
 * rows again and writes all of them or none. Only a PM, and the PM is read from the verified token (`req.user`); the workspace and the
 * creating PM of every new user are the actor's, never a field of the request.
 */
@Controller('auth/accounts/imports')
export class UserImportController {
    constructor(private readonly imports: UserImportService) { }

    // The answer lists the people of the file, so it is never cached.
    @Post('preview')
    @HttpCode(200)
    @UseGuards(NoStoreGuard, JwtAuthGuard, RolesGuard)
    @Roles('PM')
    @UseInterceptors(UploadMessages, FileInterceptor('file', { limits: { fileSize: USER_IMPORT_MAX_BYTES, files: 1, fields: 10 } }))
    preview(
        @Req() req: AuthenticatedRequest,
        @UploadedFile() file: UploadedImportFile,
        @Body(previewValidation) body: PreviewImportDto,
    ): Promise<UserImportMonthlyPreviewResponse> {
        return this.imports.preview(req.user, file, body?.userType ?? null);
    }

    @Post()
    @UseGuards(NoStoreGuard, RateLimitGuard, JwtAuthGuard, RolesGuard)
    @RateLimit('account-provision')
    @Roles('PM')
    save(@Body(validation) body: SaveImportDto, @Req() req: AuthenticatedRequest): Promise<UserImportSaveResponse> {
        return this.imports.save(req.user, body);
    }
}
