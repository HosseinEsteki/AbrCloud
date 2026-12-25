import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';

function resolveSessionSecret(): string {
  const fromEnv = (process.env.SESSION_SECRET || '').trim();
  if (fromEnv) return fromEnv;

  const secretPath = path.resolve(process.cwd(), '.session_secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing.length >= 32) {
        return existing;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretPath, generated, { mode: 0o600, encoding: 'utf8' });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = resolveSessionSecret();

export const SESSION_COOKIE_NAME = 'abrdrive_session';
// Browser RFC 6265bis maximum cookie Max-Age (400 days), renewed on /api/me visits
export const SESSION_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;
const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;

export interface LocalSessionPayload {
  userId: number;
  uid: string;
  username: string;
  role: string;
  credFp: string;
  persist?: boolean;
  exp?: number;
}

export function computeCredentialFingerprint(user: {
  username?: string | null;
  passwordHash?: string | null;
}): string {
  const envAdmin = getEnvAdminConfig();
  const isEnvAdmin = Boolean(
    envAdmin && user.username && safeEqualStrings(user.username, envAdmin.username)
  );
  const material =
    isEnvAdmin && envAdmin
      ? `env:${envAdmin.username}:${envAdmin.password}:${user.passwordHash || ''}`
      : `db:${user.username || ''}:${user.passwordHash || ''}`;
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(material)
    .digest('hex')
    .slice(0, 24);
}

export function normalizeUsername(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('نام کاربری معتبر نیست.');
  }
  const normalized = raw.trim().toLowerCase();
  if (!USERNAME_REGEX.test(normalized)) {
    throw new Error(
      'نام کاربری باید بین ۳ تا ۳۲ کاراکتر و شامل حروف انگلیسی، اعداد، نقطه، خط تیره یا زیرخط باشد.'
    );
  }
  return normalized;
}

export function validatePassword(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length < 3 || raw.length > 128) {
    throw new Error('رمز عبور باید حداقل ۳ و حداکثر ۱۲۸ کاراکتر باشد.');
  }
  return raw;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function createSessionToken(data: {
  userId: number;
  uid: string;
  username: string;
  role: string;
  credFp: string;
  persist?: boolean;
}): string {
  const payload: LocalSessionPayload = {
    userId: data.userId,
    uid: data.uid,
    username: data.username,
    role: data.role,
    credFp: data.credFp,
    persist: data.persist !== false,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encodedPayload)
    .digest('base64url');
  return `local.${encodedPayload}.${sig}`;
}

export function verifySessionToken(token: string): LocalSessionPayload | null {
  if (!token.startsWith('local.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [, encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encodedPayload)
    .digest('base64url');

  const bufProvided = Buffer.from(providedSig, 'utf8');
  const bufExpected = Buffer.from(expectedSig, 'utf8');
  if (
    bufProvided.length !== bufExpected.length ||
    !crypto.timingSafeEqual(bufProvided, bufExpected)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as LocalSessionPayload;
    if (
      !parsed ||
      typeof parsed.userId !== 'number' ||
      typeof parsed.credFp !== 'string' ||
      parsed.credFp.length !== 24
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function setSessionCookie(
  res: Response,
  token: string,
  persistent = true
): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
  ];
  if (persistent) {
    parts.push(`Max-Age=${SESSION_COOKIE_MAX_AGE_SECONDS}`);
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: Response): void {
  res.append(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

export function isCsrfSafeForCookie(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') {
    return true;
  }
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const rawHost =
        (typeof req.headers['x-forwarded-host'] === 'string'
          ? req.headers['x-forwarded-host']
          : req.headers.host) || '';
      const expectedHost = rawHost.split(',')[0].trim().toLowerCase();
      if (expectedHost && originHost === expectedHost) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export function getEnvAdminConfig(): { username: string; password: string } | null {
  const envPassword = (process.env.ADMIN_PASSWORD || '').trim();
  if (!envPassword) return null;
  const envUsername = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase() || 'admin';
  return { username: envUsername, password: envPassword };
}

export interface DownloadTicketPayload {
  userId: number;
  resourceType: 'attachment' | 'file';
  resourceId: number;
  exp: number;
}

const DEFAULT_TICKET_TTL_MS = 10 * 60 * 1000; // 10 minutes (supports Range seeks & pause/resume)

export function createDownloadTicket(
  userId: number,
  resourceType: 'attachment' | 'file',
  resourceId: number,
  ttlMs = DEFAULT_TICKET_TTL_MS
): { ticket: string; expiresAt: string } {
  const exp = Date.now() + ttlMs;
  const payload: DownloadTicketPayload = { userId, resourceType, resourceId, exp };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`dl:${encoded}`)
    .digest('base64url');
  return {
    ticket: `${encoded}.${sig}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifyDownloadTicket(
  ticket: string | null | undefined,
  expectedType: 'attachment' | 'file',
  expectedId: number
): DownloadTicketPayload | null {
  if (!ticket || typeof ticket !== 'string') return null;
  const dot = ticket.indexOf('.');
  if (dot <= 0) return null;
  const encoded = ticket.slice(0, dot);
  const sig = ticket.slice(dot + 1);
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`dl:${encoded}`)
    .digest('base64url');
  if (!safeEqualStrings(sig, expectedSig)) return null;
  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as DownloadTicketPayload;
    if (
      !payload ||
      typeof payload.userId !== 'number' ||
      payload.resourceType !== expectedType ||
      payload.resourceId !== expectedId ||
      typeof payload.exp !== 'number' ||
      Date.now() > payload.exp
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

