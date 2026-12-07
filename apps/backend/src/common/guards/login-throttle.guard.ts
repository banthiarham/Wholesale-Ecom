import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, BadRequestException } from '@nestjs/common';

/**
 * Brute-force protection for POST /auth/login.
 *
 * Failed attempts are counted per (client IP + email). After MAX_FAILURES within WINDOW_MS the pair is
 * locked out for the rest of the window and gets 429. A successful login clears the counter. In-memory
 * (per process), which is enough to stop online password guessing on a single API instance; put a shared
 * store (e.g. Redis) behind it if the API is ever scaled to several instances.
 */
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 8;

interface Entry { count: number; first: number }
const attempts = new Map<string, Entry>();

function keyOf(req: any): string {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.ip || req.socket?.remoteAddress || 'unknown';
  return `${ip}|${email}`;
}

export function recordLoginFailure(req: any) {
  const k = keyOf(req);
  const now = Date.now();
  const e = attempts.get(k);
  if (!e || now - e.first > WINDOW_MS) attempts.set(k, { count: 1, first: now });
  else e.count += 1;
  // Keep the map from growing without bound.
  if (attempts.size > 5000) for (const [key, v] of attempts) if (now - v.first > WINDOW_MS) attempts.delete(key);
}

export function clearLoginFailures(req: any) {
  attempts.delete(keyOf(req));
}

@Injectable()
export class LoginThrottleGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    // Missing credentials are a client mistake, not an auth failure.
    if (!req.body?.email || !req.body?.password) {
      throw new BadRequestException('Email and password are required');
    }
    const e = attempts.get(keyOf(req));
    if (e && Date.now() - e.first <= WINDOW_MS && e.count >= MAX_FAILURES) {
      const retryMin = Math.ceil((WINDOW_MS - (Date.now() - e.first)) / 60000);
      throw new HttpException(`Too many failed login attempts. Try again in ${retryMin} minute(s).`, HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }
}
