import { ValidationPipe } from '@nestjs/common';

/**
 * The shared pieces of every learning request body.
 *
 * `expectedType` in the validation pipe makes validation independent of the emitted decorator
 * metadata (a test runner such as Vitest does not emit it), so the same DTO rules apply in the
 * real build and in the route-level tests. This is the pattern identity and sprint use.
 *
 * There is no global `ValidationPipe` in this API (apps/api/src/main.ts registers none), so each
 * body needs its own pipe instance.
 */
export const learningValidation = (expectedType: new () => object) =>
    new ValidationPipe({
        whitelist: true,
        transform: true,
        expectedType,
    });
