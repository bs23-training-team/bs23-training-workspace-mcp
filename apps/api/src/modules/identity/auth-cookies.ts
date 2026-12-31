/**
 * The browser's tokens live in HttpOnly cookies, so no script of the page can read them (audit B1).
 *
 * - `bs23_at`: the access token, Path=/, for the access token's lifetime.
 * - `bs23_rt`: the refresh token, only sent to the refresh route, for the life of the session.
 * Both are HttpOnly and SameSite=Lax, and Secure unless the API runs on plain http locally.
 *
 * A cookie is sent by the browser without being asked, so a request that is signed in by a cookie must also carry
 * `X-Requested-With: bs23-web` (a cross-site form or image cannot add a header). A Bearer header is not sent by the
 * browser by itself, so Bearer requests (MCP tokens, tests, scripts) need no such header.
 */
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { trimEndChar } from './text.js';

export const ACCESS_COOKIE = 'bs23_at';
export const REFRESH_COOKIE = 'bs23_rt';
const CSRF_HEADER = 'x-requested-with';
const CSRF_VALUE = 'bs23-web';
/** The access token's lifetime in seconds. Must match the `expiresIn` the tokens are signed with (15 minutes). */
const ACCESS_COOKIE_MAX_AGE_S = 15 * 60;

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function readCookie(request: Pick<Request, 'headers'>, name: string): string | undefined {
    const header = request.headers.cookie;
    if (!header) return undefined;
    for (const part of header.split(';')) {
        const index = part.indexOf('=');
        if (index > 0 && part.slice(0, index).trim() === name) {
            const raw = part.slice(index + 1).trim();
            try {
                return decodeURIComponent(raw);
            } catch {
                return undefined;
            }
        }
    }
    return undefined;
}

/** True when the caller says it is the web app. Browser sign-ins get cookies and no tokens in the body. */
export function isWebRequest(request: Pick<Request, 'headers'>): boolean {
    return request.headers[CSRF_HEADER] === CSRF_VALUE;
}

/** A request that changes data and was signed in by a cookie must carry the CSRF header. */
export function lacksCsrfHeader(request: Pick<Request, 'headers' | 'method'>): boolean {
    return !SAFE_METHODS.has(request.method.toUpperCase()) && !isWebRequest(request);
}

type CookieSettings = { secure: boolean; refreshPath: string };

function cookieSettings(config: Pick<ConfigService, 'get'>): CookieSettings {
    const flag = config.get<string>('AUTH_COOKIE_SECURE')?.trim().toLowerCase();
    const production = (config.get<string>('NODE_ENV') ?? process.env['NODE_ENV']) === 'production';
    const secure = flag === 'true' ? true : flag === 'false' ? false : production;
    // The browser sees the API under the web app's /api (a rewrite), so the refresh cookie's path starts there.
    const prefix = trimEndChar((config.get<string>('AUTH_COOKIE_PATH_PREFIX') ?? '/api').trim(), '/');
    return { secure, refreshPath: `${prefix}/auth/refresh` };
}

export function setAuthCookies(
    res: Response,
    config: Pick<ConfigService, 'get'>,
    tokens: { accessToken: string; refreshToken: string },
    sessionExpiresAt: Date,
): void {
    const { secure, refreshPath } = cookieSettings(config);
    const refreshMaxAgeS = Math.max(1, Math.floor((new Date(sessionExpiresAt).getTime() - Date.now()) / 1000));
    res.cookie(ACCESS_COOKIE, tokens.accessToken, {
        httpOnly: true,
        secure,
        sameSite: 'lax',
        path: '/',
        maxAge: ACCESS_COOKIE_MAX_AGE_S * 1000,
    });
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
        httpOnly: true,
        secure,
        sameSite: 'lax',
        path: refreshPath,
        maxAge: refreshMaxAgeS * 1000,
    });
}

export function clearAuthCookies(res: Response, config: Pick<ConfigService, 'get'>): void {
    const { secure, refreshPath } = cookieSettings(config);
    res.clearCookie(ACCESS_COOKIE, { httpOnly: true, secure, sameSite: 'lax', path: '/' });
    res.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure, sameSite: 'lax', path: refreshPath });
}
