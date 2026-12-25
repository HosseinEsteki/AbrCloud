import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { WebSocket, WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import { requireAdmin, requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  claimInitialAdmin,
  createLocalUser,
  getUserById,
  getUserByUsername,
  hasClaimedAdmin,
  pickAvatarColor,
  searchUsers,
  touchUserLastSeen,
  updateUserCredentials,
  updateUserPassword,
  updateUserProfile,
  upsertEnvAdminUser,
} from './src/db/users.ts';
import {
  addMembersToConversation,
  assertCanPostToConversation,
  createGroupOrChannel,
  createMessage,
  deleteMessage,
  discoverPublicConversations,
  getConversationDetails,
  getConversationMemberIds,
  getConversationSummaryForUser,
  getMessageAttachmentWithAccess,
  getOrCreateDirectConversation,
  getUserAttachmentUsedBytes,
  joinPublicConversation,
  leaveConversation,
  listMessages,
  listUserConversations,
  markConversationRead,
  removeMemberFromConversation,
  toggleReaction,
  updateConversationMeta,
  updateMemberRole,
  updateMessage,
} from './src/db/chat.ts';
import {
  clearSessionCookie,
  computeCredentialFingerprint,
  createDownloadTicket,
  createSessionToken,
  getEnvAdminConfig,
  hashPassword,
  isCsrfSafeForCookie,
  normalizeUsername,
  parseCookies,
  safeEqualStrings,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  validatePassword,
  verifyDownloadTicket,
  verifyPassword,
  verifySessionToken,
} from './src/lib/passwordAuth.ts';
import {
  ChunkedUploadError,
  ChunkedUploadManager,
  DEFAULT_CHAT_CHUNKED_MAX_BYTES,
  DEFAULT_DRIVE_CHUNKED_MAX_BYTES,
} from './src/lib/chunkedUpload.ts';
import {
  createFileRecord,
  createFolder,
  deleteItemsPermanently,
  emptyTrash,
  findOrCreateFolderPath,
  getAllFolders,
  getFolderBreadcrumbs,
  getItemById,
  getSharedItemByToken,
  getStorageStats,
  listItems,
  moveItems,
  renameItem,
  restoreItems,
  toggleShareItem,
  toggleStarItem,
  trashItems,
  updateTextFileSize,
  type DriveView,
} from './src/db/items.ts';
import {
  adminDeleteDriveItem,
  adminDeleteMessage,
  adminRevokeDriveShare,
  adminTogglePinMessage,
  countAdmins,
  createAdminManagedUser,
  deleteAdminConversation,
  deleteAdminManagedUser,
  getAdminConversationsForExport,
  getAdminOverview,
  getAdminUsersForExport,
  getAllTrackedStorageKeys,
  listAdminConversations,
  listAdminMessages,
  listAdminStorageFiles,
  listAdminUsers,
  updateAdminConversation,
  updateAdminManagedUser,
  type AdminUserRole,
} from './src/db/admin.ts';

const PORT = Number(process.env.PORT) || 3000;
const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB per file
const MAX_TEXT_EDIT_BYTES = 2 * 1024 * 1024; // 2 MB for inline text editor
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
const chunkedUploads = new ChunkedUploadManager(UPLOADS_DIR);
chunkedUploads.startGarbageCollector();

function serializeUserProfile(user: NonNullable<AuthRequest['dbUser']>) {
  return {
    id: user.id,
    uid: user.uid,
    username: user.username,
    role: user.role,
    email: user.email,
    displayName: user.displayName || user.username || 'کاربر',
    bio: user.bio ?? null,
    avatarColor: user.avatarColor || pickAvatarColor(user.username || String(user.id)),
    lastSeenAt:
      user.lastSeenAt instanceof Date
        ? user.lastSeenAt.toISOString()
        : new Date().toISOString(),
    photoUrl: user.photoUrl,
    storageQuotaBytes: Number(user.storageQuotaBytes),
    authProvider:
      user.passwordHash || user.uid.startsWith('local:') ? 'password' : 'google',
  };
}

function resolveSafeStoragePath(storageKey: string): string {
  if (!UUID_REGEX.test(storageKey)) {
    throw new Error('کلید ذخیره‌سازی نامعتبر است.');
  }
  const resolved = path.resolve(UPLOADS_DIR, storageKey);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('دسترسی به مسیر فایل مجاز نیست.');
  }
  return resolved;
}

function pipeFileStream(
  filePath: string,
  req: express.Request,
  res: express.Response,
  options?: { start: number; end: number }
) {
  const stream = options
    ? fs.createReadStream(filePath, options)
    : fs.createReadStream(filePath);
  const cleanup = () => {
    if (!stream.destroyed) {
      stream.destroy();
    }
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
  stream.on('error', (err) => {
    console.error('File stream error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'خطا در خواندن فایل از سرور.' });
    } else {
      res.end();
    }
  });
  stream.pipe(res);
}

function serveFileWithRange(
  req: express.Request,
  res: express.Response,
  filePath: string,
  filename: string,
  mimeType: string | null,
  forceDownload: boolean,
  cacheControl: string
) {
  const stat = fs.statSync(filePath);
  const safeResp = resolveSafeFileResponse(mimeType, forceDownload);
  const etag = `"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}"`;
  const lastModified = stat.mtime.toUTCString();

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', safeResp.csp);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('Content-Type', safeResp.contentType);
  res.setHeader(
    'Content-Disposition',
    buildContentDisposition(filename, safeResp.inlineAllowed)
  );
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', lastModified);

  const rangeHeader = req.headers.range;
  const ifRange = req.headers['if-range'];
  const canHonorRange =
    typeof rangeHeader === 'string' &&
    rangeHeader.startsWith('bytes=') &&
    (!ifRange || ifRange === etag || ifRange === lastModified);

  if (canHonorRange && stat.size > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (match && (match[1] !== '' || match[2] !== '')) {
      let start = 0;
      let end = stat.size - 1;
      if (match[1] === '') {
        // Suffix byte range: bytes=-N
        const suffixLength = parseInt(match[2], 10);
        if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
          res.setHeader('Content-Range', `bytes */${stat.size}`);
          return res.status(416).end();
        }
        start = Math.max(0, stat.size - suffixLength);
      } else {
        start = parseInt(match[1], 10);
        end = match[2] !== '' ? Math.min(stat.size - 1, parseInt(match[2], 10)) : stat.size - 1;
      }

      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < 0 ||
        start >= stat.size ||
        start > end
      ) {
        res.setHeader('Content-Range', `bytes */${stat.size}`);
        return res.status(416).end();
      }

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      res.setHeader('Content-Length', end - start + 1);
      if (req.method === 'HEAD') {
        return res.end();
      }
      pipeFileStream(filePath, req, res, { start, end });
      return;
    }
  }

  res.setHeader('Content-Length', stat.size);
  if (req.method === 'HEAD') {
    return res.end();
  }
  pipeFileStream(filePath, req, res);
}

async function resolveOptionalTicketOrAuthUser(
  req: AuthRequest,
  res: express.Response,
  resourceType: 'attachment' | 'file',
  resourceId: number
): Promise<number | null> {
  const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : null;
  if (ticket) {
    const payload = verifyDownloadTicket(ticket, resourceType, resourceId);
    if (!payload) {
      res.status(401).json({ error: 'لینک دانلود نامعتبر یا منقضی شده است.' });
      return null;
    }
    const dbUser = await getUserById(payload.userId);
    if (!dbUser) {
      res.status(401).json({ error: 'حساب کاربری یافت نشد.' });
      return null;
    }
    return dbUser.id;
  }

  let authorized = false;
  await requireAuth(req, res, () => {
    authorized = true;
  });
  if (!authorized || !req.dbUser) {
    return null;
  }
  return req.dbUser.id;
}

function safeUnlinkMany(storageKeys: string[]) {
  for (const key of storageKeys) {
    try {
      const target = resolveSafeStoragePath(key);
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    } catch (err) {
      console.error('Failed to remove file from host storage:', key, err);
    }
  }
}

function decodeUploadFilename(rawName: string): string {
  // Multer/Busboy decodes non-ASCII filenames as latin1 by default; convert back to UTF-8 safely
  try {
    const converted = Buffer.from(rawName, 'latin1').toString('utf8');
    if (converted && !converted.includes('\uFFFD')) {
      return converted;
    }
  } catch {
    // Fallback to rawName
  }
  return rawName;
}

const SAFE_INLINE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/bmp',
  'image/x-icon',
]);

const SAFE_INLINE_MEDIA_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/ogg',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/webm',
  'audio/mp4',
  'audio/aac',
  'audio/flac',
]);

const SAFE_TEXT_PREVIEW_MIMES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/css',
  'text/javascript',
  'text/typescript',
  'text/html',
  'text/xml',
  'application/json',
  'application/xml',
  'application/javascript',
  'image/svg+xml',
]);

function resolveSafeFileResponse(
  mimeType: string | null,
  forceDownload: boolean
): { contentType: string; inlineAllowed: boolean; csp: string } {
  const sandboxCsp = "default-src 'none'; sandbox";
  if (forceDownload) {
    return {
      contentType: 'application/octet-stream',
      inlineAllowed: false,
      csp: sandboxCsp,
    };
  }

  const normalized = (mimeType || 'application/octet-stream')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (SAFE_INLINE_IMAGE_MIMES.has(normalized)) {
    return { contentType: normalized, inlineAllowed: true, csp: sandboxCsp };
  }
  if (SAFE_INLINE_MEDIA_MIMES.has(normalized)) {
    return { contentType: normalized, inlineAllowed: true, csp: sandboxCsp };
  }
  if (normalized === 'application/pdf') {
    return {
      contentType: 'application/pdf',
      inlineAllowed: true,
      csp: "default-src 'none'; object-src 'self'",
    };
  }
  if (SAFE_TEXT_PREVIEW_MIMES.has(normalized) || normalized.startsWith('text/')) {
    return {
      contentType: 'text/plain; charset=utf-8',
      inlineAllowed: true,
      csp: sandboxCsp,
    };
  }

  // Unlisted MIME types are never rendered inline to prevent active-content XSS
  return {
    contentType: 'application/octet-stream',
    inlineAllowed: false,
    csp: sandboxCsp,
  };
}

function buildContentDisposition(filename: string, inline: boolean): string {
  const safeName = filename.replace(/[\u0000-\u001F\u007F]/g, '').trim() || 'file';
  const mode = inline ? 'inline' : 'attachment';
  const asciiFallback = safeName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(safeName);
  return `${mode}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function parseNullableInt(val: unknown): number | null {
  if (val === undefined || val === null || val === '' || val === 'null' || val === 'root') {
    return null;
  }
  const n = Number(val);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error('شناسه پوشه نامعتبر است.');
  }
  return n;
}

function parseIdArray(val: unknown): number[] {
  if (!Array.isArray(val)) return [];
  const unique = new Set<number>();
  for (const v of val) {
    const n = Number(v);
    if (Number.isInteger(n) && n > 0) {
      unique.add(n);
      if (unique.size >= 500) break;
    }
  }
  return Array.from(unique);
}

// Memory-bounded sliding-window rate limiter to protect auth & public share endpoints
class SlidingWindowLimiter {
  private buckets = new Map<string, number[]>();
  private readonly maxHits: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(maxHits: number, windowMs: number, maxKeys = 5000) {
    this.maxHits = maxHits;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  private prune(key: string, now: number): number[] {
    const cutoff = now - this.windowMs;
    const hits = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (hits.length === 0) {
      this.buckets.delete(key);
    } else {
      this.buckets.set(key, hits);
    }
    return hits;
  }

  check(key: string): { allowed: boolean; retryAfterSeconds: number } {
    const now = Date.now();
    const hits = this.prune(key, now);
    if (hits.length >= this.maxHits) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((hits[0] + this.windowMs - now) / 1000)
      );
      return { allowed: false, retryAfterSeconds };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  record(key: string): void {
    const now = Date.now();
    const hits = this.prune(key, now);
    hits.push(now);
    if (!this.buckets.has(key) && this.buckets.size >= this.maxKeys) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey !== undefined) this.buckets.delete(oldestKey);
    }
    this.buckets.set(key, hits);
  }

  consume(key: string): { allowed: boolean; retryAfterSeconds: number } {
    const res = this.check(key);
    if (res.allowed) {
      this.record(key);
    }
    return res;
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}

function getClientIp(req: express.Request): string {
  return (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 128);
}

const loginAccountFailLimiter = new SlidingWindowLimiter(10, 15 * 60 * 1000);
const loginIpLimiter = new SlidingWindowLimiter(30, 15 * 60 * 1000);
const authMutationLimiter = new SlidingWindowLimiter(10, 15 * 60 * 1000);
const sharedLinkLimiter = new SlidingWindowLimiter(60, 5 * 60 * 1000);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, _file, cb) => {
    cb(null, crypto.randomUUID());
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 40,
  },
});

const chatAttachmentUpload = multer({
  storage,
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB per chat attachment
    files: 1,
  },
});

const chatMessageLimiter = new SlidingWindowLimiter(90, 60 * 1000);
const chatCreateLimiter = new SlidingWindowLimiter(20, 10 * 60 * 1000);
const uploadInitLimiter = new SlidingWindowLimiter(30, 10 * 60 * 1000);
const uploadChunkLimiter = new SlidingWindowLimiter(2400, 10 * 60 * 1000);
const downloadTicketLimiter = new SlidingWindowLimiter(120, 60 * 1000);

function sanitizeClientTempId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9_-]{4,80}$/.test(trimmed) ? trimmed : undefined;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  // Check whether initial admin setup is required (never expose configured admin username)
  app.get('/api/auth/status', async (_req, res) => {
    try {
      const envAdmin = getEnvAdminConfig();
      if (envAdmin) {
        return res.json({ needsAdminSetup: false });
      }
      const claimed = await hasClaimedAdmin();
      res.json({ needsAdminSetup: !claimed });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطای بررسی وضعیت ورود';
      res.status(500).json({ error: message });
    }
  });

  // One-time atomic first-run admin setup (locked once claimed or whenever ADMIN_PASSWORD env is set)
  app.post('/api/auth/setup-admin', async (req, res) => {
    try {
      const ipLimit = authMutationLimiter.consume(`setup:${getClientIp(req)}`);
      if (!ipLimit.allowed) {
        res.setHeader('Retry-After', String(ipLimit.retryAfterSeconds));
        return res.status(429).json({
          error: 'تعداد درخواست‌ها بیش از حد مجاز است. لطفاً کمی بعد دوباره تلاش کنید.',
        });
      }

      const envAdmin = getEnvAdminConfig();
      if (envAdmin) {
        return res
          .status(403)
          .json({ error: 'حساب مدیر از طریق تنظیمات سرور پیکربندی شده است.' });
      }

      const username = normalizeUsername(req.body?.username || 'admin');
      const password = validatePassword(req.body?.password);
      const displayName =
        typeof req.body?.displayName === 'string'
          ? req.body.displayName.trim().slice(0, 80)
          : 'مدیر سیستم';

      const passwordHash = hashPassword(password);
      const adminUser = await claimInitialAdmin(username, passwordHash, displayName);
      const token = createSessionToken({
        userId: adminUser.id,
        uid: adminUser.uid,
        username: adminUser.username || username,
        role: adminUser.role,
        credFp: computeCredentialFingerprint(adminUser),
      });
      const stats = await getStorageStats(adminUser.id);

      setSessionCookie(res, token, true);
      res.status(201).json({
        token,
        user: serializeUserProfile(adminUser),
        stats,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در تنظیم حساب مدیر';
      const status = message.includes('قبلاً تنظیم') ? 409 : 400;
      res.status(status).json({ error: message });
    }
  });

  // Username & password login (sets HttpOnly Secure SameSite=None Partitioned cookie)
  app.post('/api/auth/login', async (req, res) => {
    try {
      const ip = getClientIp(req);
      const ipLimit = loginIpLimiter.consume(`login-ip:${ip}`);
      if (!ipLimit.allowed) {
        res.setHeader('Retry-After', String(ipLimit.retryAfterSeconds));
        return res.status(429).json({
          error: 'تلاش‌های ناموفق بیش از حد مجاز بوده است. لطفاً چند دقیقه دیگر دوباره امتحان کنید.',
        });
      }

      const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
      const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
      const rememberMe = req.body?.rememberMe !== false;

      if (!rawUsername || !rawPassword) {
        return res.status(400).json({ error: 'نام کاربری و رمز عبور الزامی است.' });
      }

      const accountKey = `login-acct:${ip}:${rawUsername.slice(0, 64)}`;
      const accountLimit = loginAccountFailLimiter.check(accountKey);
      if (!accountLimit.allowed) {
        res.setHeader('Retry-After', String(accountLimit.retryAfterSeconds));
        return res.status(429).json({
          error: 'به دلیل تلاش‌های ناموفق متوالی، ورود موقتاً محدود شده است. لطفاً کمی بعد تلاش کنید.',
        });
      }

      // Configured process.env admin credentials always take precedence over claimed fallback hash
      const envAdmin = getEnvAdminConfig();
      if (envAdmin && safeEqualStrings(rawUsername, envAdmin.username)) {
        if (!safeEqualStrings(rawPassword, envAdmin.password)) {
          loginAccountFailLimiter.record(accountKey);
          return res.status(401).json({ error: 'نام کاربری یا رمز عبور اشتباه است.' });
        }
        loginAccountFailLimiter.reset(accountKey);
        const adminUser = await upsertEnvAdminUser(envAdmin.username);
        const token = createSessionToken({
          userId: adminUser.id,
          uid: adminUser.uid,
          username: adminUser.username || envAdmin.username,
          role: adminUser.role,
          credFp: computeCredentialFingerprint(adminUser),
          persist: rememberMe,
        });
        const stats = await getStorageStats(adminUser.id);
        setSessionCookie(res, token, rememberMe);
        return res.json({
          token,
          user: serializeUserProfile(adminUser),
          stats,
        });
      }

      const user = await getUserByUsername(rawUsername);
      if (!user || !verifyPassword(rawPassword, user.passwordHash)) {
        loginAccountFailLimiter.record(accountKey);
        return res.status(401).json({ error: 'نام کاربری یا رمز عبور اشتباه است.' });
      }

      loginAccountFailLimiter.reset(accountKey);
      const token = createSessionToken({
        userId: user.id,
        uid: user.uid,
        username: user.username || rawUsername,
        role: user.role,
        credFp: computeCredentialFingerprint(user),
        persist: rememberMe,
      });
      const stats = await getStorageStats(user.id);

      setSessionCookie(res, token, rememberMe);
      res.json({
        token,
        user: serializeUserProfile(user),
        stats,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ورود به حساب کاربری';
      res.status(500).json({ error: message });
    }
  });

  // Register new username & password user
  app.post('/api/auth/register', async (req, res) => {
    try {
      const ipLimit = authMutationLimiter.consume(`register:${getClientIp(req)}`);
      if (!ipLimit.allowed) {
        res.setHeader('Retry-After', String(ipLimit.retryAfterSeconds));
        return res.status(429).json({
          error: 'تعداد درخواست‌های ثبت‌نام بیش از حد مجاز است. لطفاً کمی بعد تلاش کنید.',
        });
      }

      const username = normalizeUsername(req.body?.username);
      const password = validatePassword(req.body?.password);
      const rememberMe = req.body?.rememberMe !== false;
      const displayName =
        typeof req.body?.displayName === 'string'
          ? req.body.displayName.trim().slice(0, 80)
          : username;

      const envAdmin = getEnvAdminConfig();
      if (envAdmin && safeEqualStrings(username, envAdmin.username)) {
        return res.status(400).json({ error: 'این نام کاربری رزرو شده است.' });
      }

      const passwordHash = hashPassword(password);
      const user = await createLocalUser(username, passwordHash, displayName);
      const token = createSessionToken({
        userId: user.id,
        uid: user.uid,
        username: user.username || username,
        role: user.role,
        credFp: computeCredentialFingerprint(user),
        persist: rememberMe,
      });
      const stats = await getStorageStats(user.id);

      setSessionCookie(res, token, rememberMe);
      res.status(201).json({
        token,
        user: serializeUserProfile(user),
        stats,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ثبت‌نام';
      res.status(400).json({ error: message });
    }
  });

  // Logout & clear HttpOnly session cookie
  app.post('/api/auth/logout', (req, res) => {
    if (!isCsrfSafeForCookie(req)) {
      return res.status(403).json({ error: 'درخواست نامعتبر است.' });
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // Change password for logged-in username/password account and rotate session cookie
  app.post('/api/auth/change-password', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ipLimit = authMutationLimiter.consume(`chpass:${getClientIp(req)}`);
      if (!ipLimit.allowed) {
        res.setHeader('Retry-After', String(ipLimit.retryAfterSeconds));
        return res.status(429).json({
          error: 'تعداد درخواست‌ها بیش از حد مجاز است. لطفاً کمی بعد تلاش کنید.',
        });
      }

      const user = req.dbUser!;
      const envAdmin = getEnvAdminConfig();
      if (envAdmin && user.username && safeEqualStrings(user.username, envAdmin.username)) {
        return res.status(400).json({
          error: 'رمز عبور مدیر از طریق متغیر محیطی ADMIN_PASSWORD مدیریت می‌شود.',
        });
      }

      if (!user.passwordHash) {
        return res.status(400).json({
          error: 'این حساب از طریق گوگل ایجاد شده و رمز عبور محلی ندارد.',
        });
      }

      const currentPassword =
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
      const newPassword = validatePassword(req.body?.newPassword);

      if (!verifyPassword(currentPassword, user.passwordHash)) {
        return res.status(401).json({ error: 'رمز عبور فعلی نادرست است.' });
      }

      const newHash = hashPassword(newPassword);
      await updateUserPassword(user.id, newHash);
      const token = createSessionToken({
        userId: user.id,
        uid: user.uid,
        username: user.username || '',
        role: user.role,
        credFp: computeCredentialFingerprint({
          username: user.username,
          passwordHash: newHash,
        }),
      });
      setSessionCookie(res, token, true);
      res.json({ ok: true, token });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در تغییر رمز عبور';
      res.status(400).json({ error: message });
    }
  });

  // Update username and/or password for logged-in password account and rotate session cookie
  app.post('/api/auth/update-credentials', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ipLimit = authMutationLimiter.consume(`upcred:${getClientIp(req)}`);
      if (!ipLimit.allowed) {
        res.setHeader('Retry-After', String(ipLimit.retryAfterSeconds));
        return res.status(429).json({
          error: 'تعداد درخواست‌ها بیش از حد مجاز است. لطفاً کمی بعد تلاش کنید.',
        });
      }

      const user = req.dbUser!;
      const envAdmin = getEnvAdminConfig();
      const isEnvAdminAccount = Boolean(
        envAdmin && user.username && safeEqualStrings(user.username, envAdmin.username)
      );

      if (!user.passwordHash && !isEnvAdminAccount) {
        return res.status(400).json({
          error: 'این حساب از طریق گوگل ایجاد شده و رمز عبور محلی ندارد.',
        });
      }

      const currentPassword =
        typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';

      const matchesDbHash = user.passwordHash
        ? verifyPassword(currentPassword, user.passwordHash)
        : false;
      const matchesEnvPass =
        isEnvAdminAccount && envAdmin
          ? safeEqualStrings(currentPassword, envAdmin.password)
          : false;

      if (!matchesDbHash && !matchesEnvPass) {
        return res.status(401).json({ error: 'رمز عبور فعلی نادرست است.' });
      }

      const rawNewUsername =
        typeof req.body?.newUsername === 'string' ? req.body.newUsername.trim() : '';
      const rawNewPassword =
        typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

      const newUsername = rawNewUsername ? normalizeUsername(rawNewUsername) : undefined;
      const newPasswordHash = rawNewPassword
        ? hashPassword(validatePassword(rawNewPassword))
        : undefined;

      if (!newUsername && !newPasswordHash) {
        return res.status(400).json({
          error: 'لطفاً نام کاربری جدید یا رمز عبور جدید را وارد کنید.',
        });
      }

      if (
        newUsername &&
        !isEnvAdminAccount &&
        envAdmin &&
        safeEqualStrings(newUsername, envAdmin.username)
      ) {
        return res.status(400).json({ error: 'این نام کاربری رزرو شده است.' });
      }

      const updatedUser = await updateUserCredentials(user.id, {
        newUsername,
        newPasswordHash,
      });

      const token = createSessionToken({
        userId: updatedUser.id,
        uid: updatedUser.uid,
        username: updatedUser.username || '',
        role: updatedUser.role,
        credFp: computeCredentialFingerprint(updatedUser),
      });
      setSessionCookie(res, token, true);

      res.json({
        token,
        user: serializeUserProfile(updatedUser),
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'خطا در تغییر اطلاعات ورود';
      res.status(400).json({ error: message });
    }
  });

  // Current user + storage quota summary
  app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const cookies = parseCookies(req.headers.cookie);
      const cookieToken = cookies[SESSION_COOKIE_NAME];
      if (cookieToken && cookieToken.startsWith('local.')) {
        const payload = verifySessionToken(cookieToken);
        if (payload && payload.persist !== false) {
          setSessionCookie(res, cookieToken, true);
        }
      }
      const stats = await getStorageStats(user.id);
      res.json({
        user: serializeUserProfile(user),
        stats,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطای داخلی سرور';
      res.status(500).json({ error: message });
    }
  });

  // List files & folders
  app.get('/api/items', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const rawView = String(req.query.view || 'drive');
      const allowedViews: DriveView[] = ['drive', 'recent', 'starred', 'trash'];
      const view: DriveView = allowedViews.includes(rawView as DriveView)
        ? (rawView as DriveView)
        : 'drive';

      const parentId = parseNullableInt(req.query.parentId);
      const search = typeof req.query.search === 'string' ? req.query.search : '';

      const [records, breadcrumbs, stats] = await Promise.all([
        listItems(user.id, { view, parentId, search }),
        view === 'drive' && !search.trim()
          ? getFolderBreadcrumbs(user.id, parentId)
          : Promise.resolve([]),
        getStorageStats(user.id),
      ]);

      res.json({
        items: records,
        breadcrumbs,
        stats,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در بارگذاری فایل‌ها';
      res.status(400).json({ error: message });
    }
  });

  // List all non-trashed folders for Move dialog & folder navigation
  app.get('/api/folders/tree', requireAuth, async (req: AuthRequest, res) => {
    try {
      const folders = await getAllFolders(req.dbUser!.id);
      res.json({ folders });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در دریافت پوشه‌ها';
      res.status(500).json({ error: message });
    }
  });

  // Create new folder
  app.post('/api/folders', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const name = typeof req.body?.name === 'string' ? req.body.name : '';
      const parentId = parseNullableInt(req.body?.parentId);

      const folder = await createFolder(user.id, name, parentId);
      res.status(201).json({ item: folder });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ایجاد پوشه';
      res.status(400).json({ error: message });
    }
  });

  // Create new text/code/markdown file directly in Drive
  app.post('/api/files/create-text', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const content = typeof req.body?.content === 'string' ? req.body.content : '';
      const parentId = parseNullableInt(req.body?.parentId);

      if (!rawName) {
        return res.status(400).json({ error: 'نام فایل الزامی است.' });
      }

      const buf = Buffer.from(content, 'utf8');
      if (buf.byteLength > MAX_TEXT_EDIT_BYTES) {
        return res.status(400).json({ error: 'حجم فایل متنی بیش از حد مجاز است.' });
      }

      const stats = await getStorageStats(user.id);
      if (stats.usedBytes + buf.byteLength > Number(user.storageQuotaBytes)) {
        return res.status(400).json({ error: 'فضای ذخیره‌سازی شما پر شده است.' });
      }

      const storageKey = crypto.randomUUID();
      const targetPath = resolveSafeStoragePath(storageKey);
      fs.writeFileSync(targetPath, buf);

      const ext = rawName.split('.').pop()?.toLowerCase() || '';
      const mimeMap: Record<string, string> = {
        md: 'text/markdown',
        json: 'application/json',
        csv: 'text/csv',
        js: 'text/javascript',
        ts: 'text/typescript',
        css: 'text/css',
        html: 'text/html',
        sql: 'text/plain',
      };
      const mimeType = mimeMap[ext] || 'text/plain';

      try {
        const created = await createFileRecord(user.id, {
          name: rawName,
          parentId,
          mimeType,
          sizeBytes: buf.byteLength,
          storageKey,
        });
        res.status(201).json({ item: created });
      } catch (dbErr) {
        safeUnlinkMany([storageKey]);
        throw dbErr;
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ایجاد فایل متنی';
      res.status(400).json({ error: message });
    }
  });

  // Upload files (supports multi-file drag-and-drop & nested folder uploads via relativePaths)
  app.post(
    '/api/files/upload',
    requireAuth,
    (req, res, next) => {
      upload.array('files', 40)(req, res, (err) => {
        if (err) {
          if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
            return res
              .status(400)
              .json({ error: 'حداکثر حجم مجاز برای هر فایل ۵۰ مگابایت است.' });
          }
          return res.status(400).json({ error: 'خطا در دریافت فایل‌های ارسالی.' });
        }
        next();
      });
    },
    async (req: AuthRequest, res) => {
      const uploadedFiles = (req.files as Express.Multer.File[]) || [];
      if (uploadedFiles.length === 0) {
        return res.status(400).json({ error: 'هیچ فایلی برای بارگذاری انتخاب نشده است.' });
      }

      try {
        const user = req.dbUser!;
        const baseParentId = parseNullableInt(req.body?.parentId);

        let relativePaths: string[] = [];
        if (typeof req.body?.relativePaths === 'string') {
          try {
            const parsed = JSON.parse(req.body.relativePaths);
            if (Array.isArray(parsed)) {
              relativePaths = parsed.map((p) => String(p || ''));
            }
          } catch {
            relativePaths = [];
          }
        }

        const incomingTotal = uploadedFiles.reduce((acc, f) => acc + f.size, 0);
        const stats = await getStorageStats(user.id);
        if (stats.usedBytes + incomingTotal > Number(user.storageQuotaBytes)) {
          safeUnlinkMany(uploadedFiles.map((f) => f.filename));
          return res
            .status(400)
            .json({ error: 'فضای ذخیره‌سازی کافی برای بارگذاری این فایل‌ها وجود ندارد.' });
        }

        const createdItems = [];
        for (let i = 0; i < uploadedFiles.length; i++) {
          const file = uploadedFiles[i];
          const decodedName = decodeUploadFilename(file.originalname);
          let targetParentId = baseParentId;

          const relPath = relativePaths[i];
          if (relPath && relPath.includes('/')) {
            const parts = relPath.split('/').filter(Boolean);
            if (parts.length > 1) {
              const folderSegments = parts.slice(0, -1);
              targetParentId = await findOrCreateFolderPath(
                user.id,
                baseParentId,
                folderSegments
              );
            }
          }

          const record = await createFileRecord(user.id, {
            name: decodedName,
            parentId: targetParentId,
            mimeType: file.mimetype || 'application/octet-stream',
            sizeBytes: file.size,
            storageKey: file.filename,
          });
          createdItems.push(record);
        }

        res.status(201).json({ items: createdItems });
      } catch (error: unknown) {
        safeUnlinkMany(uploadedFiles.map((f) => f.filename));
        const message = error instanceof Error ? error.message : 'خطا در ذخیره فایل‌ها';
        res.status(400).json({ error: message });
      }
    }
  );

  // Update item (rename, star, share)
  app.patch('/api/items/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه نامعتبر است.' });
      }

      let updated = await getItemById(user.id, id);
      if (!updated) {
        return res.status(404).json({ error: 'فایل یا پوشه یافت نشد.' });
      }

      if (typeof req.body?.name === 'string') {
        updated = await renameItem(user.id, id, req.body.name);
      }
      if (typeof req.body?.isStarred === 'boolean') {
        updated = await toggleStarItem(user.id, id, req.body.isStarred);
      }
      if (typeof req.body?.isShared === 'boolean') {
        updated = await toggleShareItem(user.id, id, req.body.isShared);
      }

      res.json({ item: updated });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ویرایش اطلاعات';
      res.status(400).json({ error: message });
    }
  });

  // Move items (supports drag-and-drop & Move dialog)
  app.post('/api/items/move', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const ids = parseIdArray(req.body?.ids);
      const targetParentId = parseNullableInt(req.body?.targetParentId);

      if (ids.length === 0) {
        return res.status(400).json({ error: 'هیچ موردی برای جابه‌جایی انتخاب نشده است.' });
      }

      const moved = await moveItems(user.id, ids, targetParentId);
      res.json({ items: moved });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در جابه‌جایی';
      res.status(400).json({ error: message });
    }
  });

  // Move items to trash
  app.post('/api/items/trash', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ids = parseIdArray(req.body?.ids);
      if (ids.length === 0) {
        return res.status(400).json({ error: 'هیچ موردی انتخاب نشده است.' });
      }
      const count = await trashItems(req.dbUser!.id, ids);
      res.json({ count });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در حذف موقت';
      res.status(400).json({ error: message });
    }
  });

  // Restore items from trash
  app.post('/api/items/restore', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ids = parseIdArray(req.body?.ids);
      if (ids.length === 0) {
        return res.status(400).json({ error: 'هیچ موردی انتخاب نشده است.' });
      }
      const count = await restoreItems(req.dbUser!.id, ids);
      res.json({ count });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در بازیابی';
      res.status(400).json({ error: message });
    }
  });

  // Permanently delete items and unlink files on host
  app.post('/api/items/delete', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ids = parseIdArray(req.body?.ids);
      if (ids.length === 0) {
        return res.status(400).json({ error: 'هیچ موردی انتخاب نشده است.' });
      }
      const storageKeys = await deleteItemsPermanently(req.dbUser!.id, ids);
      safeUnlinkMany(storageKeys);
      res.json({ deletedCount: ids.length });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در حذف دائمی';
      res.status(400).json({ error: message });
    }
  });

  // Empty trash completely
  app.delete('/api/trash', requireAuth, async (req: AuthRequest, res) => {
    try {
      const storageKeys = await emptyTrash(req.dbUser!.id);
      safeUnlinkMany(storageKeys);
      res.json({ ok: true });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در خالی کردن سطل زباله';
      res.status(500).json({ error: message });
    }
  });

  // Issue short-lived HMAC-signed URL for native streaming download & Range seeking
  app.post('/api/files/:id/download-ticket', requireAuth, async (req: AuthRequest, res) => {
    try {
      const limit = downloadTicketLimiter.consume(`dl-ticket:${req.dbUser!.id}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        return res.status(429).json({ error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      }
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه فایل نامعتبر است.' });
      }
      const item = await getItemById(req.dbUser!.id, id);
      if (!item || item.kind !== 'file' || !item.storageKey) {
        return res.status(404).json({ error: 'فایل یافت نشد.' });
      }
      const isDownload = req.body?.download === true;
      const { ticket, expiresAt } = createDownloadTicket(req.dbUser!.id, 'file', id);
      const url = `/api/files/${id}/content?ticket=${encodeURIComponent(ticket)}${isDownload ? '&download=1' : ''}`;
      res.json({ url, expiresAt, filename: item.name });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ایجاد لینک دانلود';
      res.status(500).json({ error: message });
    }
  });

  // Stream file content for authenticated preview or download (supports Range resume & signed tickets)
  app.get('/api/files/:id/content', async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه فایل نامعتبر است.' });
      }

      const userId = await resolveOptionalTicketOrAuthUser(req, res, 'file', id);
      if (!userId) return;

      const item = await getItemById(userId, id);
      if (!item || item.kind !== 'file' || !item.storageKey) {
        return res.status(404).json({ error: 'فایل یافت نشد.' });
      }

      const filePath = resolveSafeStoragePath(item.storageKey);
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'محتوای فایل روی سرور یافت نشد.' });
      }

      const isDownload = req.query.download === '1';
      serveFileWithRange(
        req,
        res,
        filePath,
        item.name,
        item.mimeType,
        isDownload,
        'private, no-store'
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در خواندن فایل';
      res.status(500).json({ error: message });
    }
  });

  // Save inline text file edits
  app.put('/api/files/:id/text', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const id = Number(req.params.id);
      const content = typeof req.body?.content === 'string' ? req.body.content : null;

      if (!Number.isInteger(id) || id <= 0 || content === null) {
        return res.status(400).json({ error: 'درخواست نامعتبر است.' });
      }

      const item = await getItemById(user.id, id);
      if (!item || item.kind !== 'file' || !item.storageKey || item.isTrashed) {
        return res.status(404).json({ error: 'فایل یافت نشد.' });
      }

      const buf = Buffer.from(content, 'utf8');
      if (buf.byteLength > MAX_TEXT_EDIT_BYTES) {
        return res.status(400).json({ error: 'حجم متن بیش از ۲ مگابایت است.' });
      }

      const sizeDelta = buf.byteLength - Number(item.sizeBytes || 0);
      if (sizeDelta > 0) {
        const stats = await getStorageStats(user.id);
        if (stats.usedBytes + sizeDelta > Number(user.storageQuotaBytes)) {
          return res.status(400).json({ error: 'فضای ذخیره‌سازی شما پر شده است.' });
        }
      }

      const filePath = resolveSafeStoragePath(item.storageKey);
      fs.writeFileSync(filePath, buf);

      const updated = await updateTextFileSize(user.id, id, buf.byteLength);
      res.json({ item: updated });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ذخیره فایل';
      res.status(500).json({ error: message });
    }
  });

  // Public shared file metadata (no owner PII)
  app.get('/api/shared/:token', async (req, res) => {
    try {
      const limit = sharedLinkLimiter.consume(`shared:${getClientIp(req)}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        return res.status(429).json({
          error: 'تعداد درخواست‌ها بیش از حد مجاز است. لطفاً کمی بعد تلاش کنید.',
        });
      }

      const token = String(req.params.token || '').trim();
      if (!token || token.length > 100) {
        return res.status(404).json({ error: 'لینک اشتراک‌گذاری نامعتبر است.' });
      }
      const item = await getSharedItemByToken(token);
      if (!item) {
        return res.status(404).json({ error: 'فایل اشتراکی یافت نشد یا لغو شده است.' });
      }
      res.json({
        file: {
          name: item.name,
          mimeType: item.mimeType,
          sizeBytes: Number(item.sizeBytes),
          updatedAt: item.updatedAt,
        },
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در دریافت فایل';
      res.status(500).json({ error: message });
    }
  });

  // Public shared file download/preview
  app.get('/api/shared/:token/download', async (req, res) => {
    try {
      const limit = sharedLinkLimiter.consume(`shared:${getClientIp(req)}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        return res.status(429).json({
          error: 'تعداد درخواست‌ها بیش از حد مجاز است. لطفاً کمی بعد تلاش کنید.',
        });
      }

      const token = String(req.params.token || '').trim();
      if (!token || token.length > 100) {
        return res.status(404).json({ error: 'لینک اشتراک‌گذاری نامعتبر است.' });
      }
      const item = await getSharedItemByToken(token);
      if (!item || !item.storageKey) {
        return res.status(404).json({ error: 'فایل یافت نشد.' });
      }

      const filePath = resolveSafeStoragePath(item.storageKey);
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'فایل روی هاست یافت نشد.' });
      }

      const wantsInline = req.query.inline === '1';
      serveFileWithRange(
        req,
        res,
        filePath,
        item.name,
        item.mimeType,
        !wantsInline,
        'public, max-age=60'
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در دانلود فایل';
      res.status(500).json({ error: message });
    }
  });

  // --- Real-time WebSocket hub (created before routes so routes can broadcast) ---
  const userSockets = new Map<number, Set<WebSocket>>();

  function sendWsEvent(userIds: number[], event: Record<string, unknown>) {
    if (userIds.length === 0) return;
    const payload = JSON.stringify(event);
    const seen = new Set<number>();
    for (const uid of userIds) {
      if (seen.has(uid)) continue;
      seen.add(uid);
      const sockets = userSockets.get(uid);
      if (!sockets) continue;
      for (const sock of sockets) {
        if (sock.readyState === WebSocket.OPEN) {
          sock.send(payload);
        }
      }
    }
  }

  function broadcastAll(event: Record<string, unknown>, excludeUserId?: number) {
    const payload = JSON.stringify(event);
    for (const [uid, sockets] of userSockets.entries()) {
      if (excludeUserId !== undefined && uid === excludeUserId) continue;
      for (const sock of sockets) {
        if (sock.readyState === WebSocket.OPEN) {
          sock.send(payload);
        }
      }
    }
  }

  function broadcastConversationEvent(
    memberIds: number[],
    conversationId: number,
    isPublic: boolean,
    event: Record<string, unknown>
  ) {
    if (isPublic) {
      broadcastAll(event);
    } else {
      sendWsEvent(memberIds, event);
    }
  }

  function attachOnlineFlag(userId: number) {
    return userSockets.has(userId) && (userSockets.get(userId)?.size || 0) > 0;
  }

  async function resolveWsAuthToken(token: string | null) {
    if (!token || !token.startsWith('local.')) return null;
    const payload = verifySessionToken(token);
    if (!payload) return null;
    const dbUser = await getUserById(payload.userId);
    if (!dbUser || dbUser.uid !== payload.uid) return null;
    const expectedFp = computeCredentialFingerprint(dbUser);
    if (!safeEqualStrings(payload.credFp, expectedFp)) return null;
    return dbUser;
  }

  // --- Social & Messaging REST API ---

  // Update logged-in user's profile (displayName, bio, avatarColor)
  app.patch('/api/profile', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const updated = await updateUserProfile(user.id, {
        displayName:
          typeof req.body?.displayName === 'string' ? req.body.displayName : undefined,
        bio:
          req.body?.bio === null || typeof req.body?.bio === 'string'
            ? req.body.bio
            : undefined,
        avatarColor:
          req.body?.avatarColor === null || typeof req.body?.avatarColor === 'string'
            ? req.body.avatarColor
            : undefined,
      });
      res.json({ user: serializeUserProfile(updated) });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در بروزرسانی پروفایل';
      res.status(400).json({ error: message });
    }
  });

  // Search users (safe public projection only, no email or passwordHash)
  app.get('/api/users/search', requireAuth, async (req: AuthRequest, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const found = await searchUsers(q, req.dbUser!.id, 30);
      res.json({
        users: found.map((u) => ({ ...u, isOnline: attachOnlineFlag(u.id) })),
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در جستجوی کاربران';
      res.status(500).json({ error: message });
    }
  });

  // List user's conversations + Saved Messages
  app.get('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await listUserConversations(req.dbUser!.id);
      res.json({
        conversations: list.map((c) => ({
          ...c,
          peerUser: c.peerUser
            ? { ...c.peerUser, isOnline: attachOnlineFlag(c.peerUser.id) }
            : null,
        })),
        onlineUserIds: Array.from(userSockets.keys()),
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در دریافت گفتگوها';
      res.status(500).json({ error: message });
    }
  });

  // Discover public groups & channels
  app.get('/api/conversations/discover', requireAuth, async (req: AuthRequest, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      const list = await discoverPublicConversations(req.dbUser!.id, q, 30);
      res.json({ conversations: list });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در جستجوی کانال‌ها و گروه‌ها';
      res.status(500).json({ error: message });
    }
  });

  // Create or open a private 1-on-1 chat (or Saved Messages when targetUserId === me)
  app.post('/api/conversations/direct', requireAuth, async (req: AuthRequest, res) => {
    try {
      const targetUserId = Number(req.body?.targetUserId);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        return res.status(400).json({ error: 'شناسه کاربر نامعتبر است.' });
      }
      const conversation = await getOrCreateDirectConversation(
        req.dbUser!.id,
        targetUserId
      );
      if (targetUserId !== req.dbUser!.id) {
        const peerSummary = await getConversationSummaryForUser(
          targetUserId,
          conversation.id
        );
        if (peerSummary) {
          sendWsEvent([targetUserId], {
            type: 'conversation:created',
            conversation: peerSummary,
          });
        }
      }
      res.status(201).json({ conversation });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ایجاد گفتگوی شخصی';
      res.status(400).json({ error: message });
    }
  });

  // Create a new group or channel
  app.post('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
    try {
      const limit = chatCreateLimiter.consume(`create-conv:${req.dbUser!.id}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        return res.status(429).json({
          error: 'تعداد ایجاد گروه یا کانال بیش از حد مجاز است. کمی بعد تلاش کنید.',
        });
      }

      const type = req.body?.type;
      if (type !== 'group' && type !== 'channel') {
        return res.status(400).json({ error: 'نوع گفتگو باید گروه یا کانال باشد.' });
      }
      const title = typeof req.body?.title === 'string' ? req.body.title : '';
      const handle =
        typeof req.body?.handle === 'string' ? req.body.handle : null;
      const description =
        typeof req.body?.description === 'string' ? req.body.description : null;
      const isPublic = Boolean(req.body?.isPublic);
      const avatarColor =
        typeof req.body?.avatarColor === 'string' ? req.body.avatarColor : null;
      const memberIds = parseIdArray(req.body?.memberIds);

      const result = await createGroupOrChannel(req.dbUser!.id, {
        type,
        title,
        handle,
        description,
        isPublic,
        avatarColor,
        memberIds,
      });

      for (const memberId of result.memberIds) {
        if (memberId === req.dbUser!.id) continue;
        const memberSummary = await getConversationSummaryForUser(
          memberId,
          result.conversation.id
        );
        if (memberSummary) {
          sendWsEvent([memberId], {
            type: 'conversation:created',
            conversation: memberSummary,
          });
        }
      }

      res.status(201).json({ conversation: result.conversation });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ایجاد گروه یا کانال';
      res.status(400).json({ error: message });
    }
  });

  // Get full conversation details (members, roles, pinned messages)
  app.get('/api/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه گفتگو نامعتبر است.' });
      }
      const details = await getConversationDetails(req.dbUser!.id, id);
      if (!details) {
        return res.status(404).json({ error: 'گفتگو یافت نشد یا اجازه دسترسی ندارید.' });
      }
      res.json({
        conversation: {
          ...details,
          peerUser: details.peerUser
            ? { ...details.peerUser, isOnline: attachOnlineFlag(details.peerUser.id) }
            : null,
          members: details.members.map((m) => ({
            ...m,
            user: { ...m.user, isOnline: attachOnlineFlag(m.user.id) },
          })),
        },
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در دریافت اطلاعات گفتگو';
      res.status(500).json({ error: message });
    }
  });

  // Update group/channel metadata (owner/admin only)
  app.patch('/api/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه گفتگو نامعتبر است.' });
      }
      const updated = await updateConversationMeta(req.dbUser!.id, id, {
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        description:
          req.body?.description === null || typeof req.body?.description === 'string'
            ? req.body.description
            : undefined,
        handle:
          req.body?.handle === null || typeof req.body?.handle === 'string'
            ? req.body.handle
            : undefined,
        isPublic:
          typeof req.body?.isPublic === 'boolean' ? req.body.isPublic : undefined,
        avatarColor:
          typeof req.body?.avatarColor === 'string' ? req.body.avatarColor : undefined,
      });

      const memberIds = await getConversationMemberIds(id);
      sendWsEvent(memberIds, {
        type: 'conversation:updated',
        conversationId: id,
        patch: {
          title: updated.title,
          description: updated.description,
          handle: updated.handle,
          isPublic: updated.isPublic,
          avatarColor: updated.avatarColor,
        },
      });
      res.json({ conversation: updated });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ویرایش گفتگو';
      res.status(400).json({ error: message });
    }
  });

  // Join public group or channel
  app.post('/api/conversations/:id/join', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه گفتگو نامعتبر است.' });
      }
      const conversation = await joinPublicConversation(req.dbUser!.id, id);
      const memberIds = await getConversationMemberIds(id);
      sendWsEvent(memberIds, {
        type: 'conversation:updated',
        conversationId: id,
        patch: { memberCount: conversation.memberCount },
      });
      res.json({ conversation });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در عضویت';
      res.status(400).json({ error: message });
    }
  });

  // Leave group or channel
  app.post('/api/conversations/:id/leave', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه گفتگو نامعتبر است.' });
      }
      const result = await leaveConversation(req.dbUser!.id, id);
      sendWsEvent([req.dbUser!.id], {
        type: 'conversation:removed',
        conversationId: id,
      });
      if (!result.deletedConversation) {
        const remainingIds = result.affectedMemberIds.filter(
          (uid) => uid !== req.dbUser!.id
        );
        sendWsEvent(remainingIds, {
          type: 'conversation:updated',
          conversationId: id,
          patch: { memberCount: remainingIds.length },
        });
      }
      res.json({ ok: true, deletedConversation: result.deletedConversation });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در خروج از گفتگو';
      res.status(400).json({ error: message });
    }
  });

  // Add members to group or channel
  app.post('/api/conversations/:id/members', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const userIds = parseIdArray(req.body?.userIds);
      if (!Number.isInteger(id) || id <= 0 || userIds.length === 0) {
        return res.status(400).json({ error: 'اطلاعات اعضای جدید نامعتبر است.' });
      }
      const result = await addMembersToConversation(req.dbUser!.id, id, userIds);
      for (const newUid of result.addedUserIds) {
        const summary = await getConversationSummaryForUser(newUid, id);
        if (summary) {
          sendWsEvent([newUid], {
            type: 'conversation:created',
            conversation: summary,
          });
        }
      }
      sendWsEvent(result.allMemberIds, {
        type: 'conversation:updated',
        conversationId: id,
        patch: { memberCount: result.allMemberIds.length },
      });
      res.json({ ok: true, addedCount: result.addedUserIds.length });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در افزودن عضو';
      res.status(400).json({ error: message });
    }
  });

  // Promote / demote member (owner only)
  app.patch(
    '/api/conversations/:id/members/:userId',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const id = Number(req.params.id);
        const targetUserId = Number(req.params.userId);
        const role = req.body?.role;
        if (
          !Number.isInteger(id) ||
          id <= 0 ||
          !Number.isInteger(targetUserId) ||
          targetUserId <= 0 ||
          (role !== 'admin' && role !== 'member')
        ) {
          return res.status(400).json({ error: 'درخواست نامعتبر است.' });
        }
        const memberIds = await updateMemberRole(
          req.dbUser!.id,
          id,
          targetUserId,
          role
        );
        sendWsEvent(memberIds, {
          type: 'conversation:updated',
          conversationId: id,
          patch: { membersChanged: true },
        });
        res.json({ ok: true });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'خطا در تغییر نقش عضو';
        res.status(400).json({ error: message });
      }
    }
  );

  // Remove member from group or channel (owner/admin only)
  app.delete(
    '/api/conversations/:id/members/:userId',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const id = Number(req.params.id);
        const targetUserId = Number(req.params.userId);
        if (
          !Number.isInteger(id) ||
          id <= 0 ||
          !Number.isInteger(targetUserId) ||
          targetUserId <= 0
        ) {
          return res.status(400).json({ error: 'شناسه نامعتبر است.' });
        }
        const previousMemberIds = await removeMemberFromConversation(
          req.dbUser!.id,
          id,
          targetUserId
        );
        sendWsEvent([targetUserId], {
          type: 'conversation:removed',
          conversationId: id,
        });
        const remaining = previousMemberIds.filter((uid) => uid !== targetUserId);
        sendWsEvent(remaining, {
          type: 'conversation:updated',
          conversationId: id,
          patch: { memberCount: remaining.length, membersChanged: true },
        });
        res.json({ ok: true });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'خطا در حذف عضو';
        res.status(400).json({ error: message });
      }
    }
  );

  // List messages in a conversation (supports pagination, search, mediaOnly)
  app.get(
    '/api/conversations/:id/messages',
    requireAuth,
    async (req: AuthRequest, res) => {
      try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
          return res.status(400).json({ error: 'شناسه گفتگو نامعتبر است.' });
        }
        const beforeId = req.query.beforeId ? Number(req.query.beforeId) : undefined;
        const limit = req.query.limit ? Number(req.query.limit) : 50;
        const search = typeof req.query.search === 'string' ? req.query.search : undefined;
        const mediaOnly = req.query.mediaOnly === '1';

        const result = await listMessages(req.dbUser!.id, id, {
          beforeId: Number.isInteger(beforeId) && (beforeId || 0) > 0 ? beforeId : undefined,
          limit: Number.isInteger(limit) ? limit : 50,
          search,
          mediaOnly,
        });
        res.json(result);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'خطا در بارگذاری پیام‌ها';
        res.status(403).json({ error: message });
      }
    }
  );

  // Send message (supports optional multipart file attachment)
  app.post(
    '/api/conversations/:id/messages',
    requireAuth,
    (req, res, next) => {
      if (req.is('multipart/form-data')) {
        chatAttachmentUpload.single('file')(req, res, (err) => {
          if (err) {
            if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
              return res
                .status(400)
                .json({ error: 'حداکثر حجم فایل پیوست ۲۵ مگابایت است.' });
            }
            return res.status(400).json({ error: 'خطا در بارگذاری فایل پیوست.' });
          }
          next();
        });
      } else {
        next();
      }
    },
    async (req: AuthRequest, res) => {
      const uploadedFile = req.file;
      try {
        const limit = chatMessageLimiter.consume(`msg:${req.dbUser!.id}`);
        if (!limit.allowed) {
          if (uploadedFile) safeUnlinkMany([uploadedFile.filename]);
          res.setHeader('Retry-After', String(limit.retryAfterSeconds));
          return res.status(429).json({
            error: 'سرعت ارسال پیام بیش از حد مجاز است. لطفاً چند لحظه صبر کنید.',
          });
        }

        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
          if (uploadedFile) safeUnlinkMany([uploadedFile.filename]);
          return res.status(400).json({ error: 'شناسه گفتگو نامعتبر است.' });
        }

        const body = typeof req.body?.body === 'string' ? req.body.body : '';
        const rawReplyTo = req.body?.replyToId;
        const replyToId =
          rawReplyTo !== undefined && rawReplyTo !== null && rawReplyTo !== ''
            ? Number(rawReplyTo)
            : null;

        const attachment = uploadedFile
          ? {
              name: decodeUploadFilename(uploadedFile.originalname).slice(0, 180),
              mime: uploadedFile.mimetype || 'application/octet-stream',
              size: uploadedFile.size,
              key: uploadedFile.filename,
            }
          : null;

        const clientTempId = sanitizeClientTempId(req.body?.clientTempId);

        const { message, memberIds, isPublic } = await createMessage(req.dbUser!.id, id, {
          body,
          replyToId: replyToId && Number.isInteger(replyToId) ? replyToId : null,
          attachment,
        });

        broadcastConversationEvent(
          memberIds,
          id,
          isPublic,
          {
            type: 'message:created',
            conversationId: id,
            message,
            ...(clientTempId ? { clientTempId } : {}),
          }
        );

        res.status(201).json({
          message,
          ...(clientTempId ? { clientTempId } : {}),
        });
      } catch (error: unknown) {
        if (uploadedFile) safeUnlinkMany([uploadedFile.filename]);
        const message = error instanceof Error ? error.message : 'خطا در ارسال پیام';
        res.status(400).json({ error: message });
      }
    }
  );

  // Mark conversation as read up to a specific messageId
  app.post('/api/conversations/:id/read', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const messageId = Number(req.body?.messageId);
      if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(messageId) || messageId <= 0) {
        return res.status(400).json({ error: 'شناسه نامعتبر است.' });
      }
      const updated = await markConversationRead(req.dbUser!.id, id, messageId);
      if (updated) {
        sendWsEvent(updated.memberIds, {
          type: 'message:read',
          conversationId: id,
          userId: req.dbUser!.id,
          lastReadMessageId: updated.lastReadMessageId,
        });
      }
      res.json({ ok: true });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ثبت وضعیت خواندن';
      res.status(400).json({ error: message });
    }
  });

  // Edit or pin/unpin message
  app.patch('/api/messages/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه پیام نامعتبر است.' });
      }
      const { message, memberIds, conversationLastUpdated } = await updateMessage(
        req.dbUser!.id,
        id,
        {
          body: typeof req.body?.body === 'string' ? req.body.body : undefined,
          isPinned:
            typeof req.body?.isPinned === 'boolean' ? req.body.isPinned : undefined,
        }
      );

      const convSummary = await getConversationSummaryForUser(
        req.dbUser!.id,
        message.conversationId
      );
      broadcastConversationEvent(
        memberIds,
        message.conversationId,
        Boolean(convSummary?.isPublic),
        {
          type: 'message:updated',
          conversationId: message.conversationId,
          message,
          conversationLastUpdated,
        }
      );
      res.json({ message });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ویرایش پیام';
      res.status(400).json({ error: message });
    }
  });

  // Soft-delete message and remove attachment from disk
  app.delete('/api/messages/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه پیام نامعتبر است.' });
      }
      const result = await deleteMessage(req.dbUser!.id, id);
      if (result.attachmentKeyToRemove) {
        safeUnlinkMany([result.attachmentKeyToRemove]);
      }
      const convSummary = await getConversationSummaryForUser(
        req.dbUser!.id,
        result.conversationId
      );
      broadcastConversationEvent(
        result.memberIds,
        result.conversationId,
        Boolean(convSummary?.isPublic),
        {
          type: 'message:deleted',
          conversationId: result.conversationId,
          messageId: id,
          lastMessageSnippet: result.lastMessageSnippet,
        }
      );
      res.json({ ok: true });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در حذف پیام';
      res.status(400).json({ error: message });
    }
  });

  // Toggle emoji reaction on message
  app.post('/api/messages/:id/reactions', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji : '';
      if (!Number.isInteger(id) || id <= 0 || !emoji.trim()) {
        return res.status(400).json({ error: 'اطلاعات واکنش نامعتبر است.' });
      }
      const result = await toggleReaction(req.dbUser!.id, id, emoji);
      const convSummary = await getConversationSummaryForUser(
        req.dbUser!.id,
        result.conversationId
      );
      broadcastConversationEvent(
        result.memberIds,
        result.conversationId,
        Boolean(convSummary?.isPublic),
        {
          type: 'message:reaction',
          conversationId: result.conversationId,
          messageId: result.messageId,
          emoji: result.emoji,
          count: result.count,
          actorUserId: req.dbUser!.id,
        }
      );
      res.json({ ok: true, count: result.count });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ثبت واکنش';
      res.status(400).json({ error: message });
    }
  });

  // --- Chunked & Resumable Upload API (up to 1 GB chat / 2 GB drive) ---

  // Initialize a resumable chunked upload session
  app.post('/api/uploads/init', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const limit = uploadInitLimiter.consume(`up-init:${user.id}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        return res.status(429).json({
          error: 'تعداد شروع آپلودها بیش از حد مجاز است. لطفاً کمی بعد تلاش کنید.',
        });
      }

      const scope = req.body?.scope === 'drive' ? 'drive' : req.body?.scope === 'chat' ? 'chat' : null;
      if (!scope) {
        return res.status(400).json({ error: 'نوع آپلود نامعتبر است.' });
      }

      let conversationId: number | null = null;
      let replyToId: number | null = null;
      let bodyText: string | null = null;
      let parentId: number | null = null;
      let relativePath: string | null = null;

      if (scope === 'chat') {
        conversationId = Number(req.body?.conversationId);
        if (!Number.isInteger(conversationId) || conversationId <= 0) {
          return res.status(400).json({ error: 'شناسه گفتگو نامعتبر است.' });
        }
        await assertCanPostToConversation(user.id, conversationId);
        const rawReply = req.body?.replyToId;
        if (rawReply !== undefined && rawReply !== null && rawReply !== '') {
          const parsedReply = Number(rawReply);
          if (Number.isInteger(parsedReply) && parsedReply > 0) {
            replyToId = parsedReply;
          }
        }
        bodyText = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : null;
      } else {
        parentId = parseNullableInt(req.body?.parentId);
        relativePath =
          typeof req.body?.relativePath === 'string'
            ? req.body.relativePath.slice(0, 500)
            : null;
      }

      const totalSize = Number(req.body?.sizeBytes);
      const [driveStats, chatUsedBytes] = await Promise.all([
        getStorageStats(user.id),
        getUserAttachmentUsedBytes(user.id),
      ]);
      const { reservedBytes } = chunkedUploads.getUserActiveSessions(user.id);
      if (
        Number.isFinite(totalSize) &&
        driveStats.usedBytes + chatUsedBytes + reservedBytes + totalSize >
          Number(user.storageQuotaBytes)
      ) {
        return res
          .status(400)
          .json({ error: 'فضای ذخیره‌سازی حساب شما برای این فایل کافی نیست.' });
      }

      const meta = chunkedUploads.createSession({
        userId: user.id,
        scope,
        filename: req.body?.filename,
        mimeType: req.body?.mimeType,
        totalSize,
        chunkSize: Number(req.body?.chunkSize),
        expectedSha256: req.body?.expectedSha256,
        maxFileSizeBytes:
          scope === 'chat'
            ? DEFAULT_CHAT_CHUNKED_MAX_BYTES
            : DEFAULT_DRIVE_CHUNKED_MAX_BYTES,
        conversationId,
        replyToId,
        body: bodyText,
        parentId,
        relativePath,
      });

      res.status(201).json({
        uploadId: meta.uploadId,
        chunkSize: meta.chunkSize,
        totalChunks: meta.totalChunks,
        totalSize: meta.totalSize,
        expiresAt: new Date(meta.expiresAt).toISOString(),
        uploadedChunks: [],
      });
    } catch (error: unknown) {
      if (error instanceof ChunkedUploadError) {
        return res.status(error.status).json({ error: error.message });
      }
      const message = error instanceof Error ? error.message : 'خطا در شروع آپلود تکه‌تکه';
      res.status(400).json({ error: message });
    }
  });

  // Query status of a resumable upload session (returns completed chunk indices)
  app.get('/api/uploads/:uploadId', requireAuth, (req: AuthRequest, res) => {
    try {
      const status = chunkedUploads.getStatus(String(req.params.uploadId), req.dbUser!.id);
      res.json(status);
    } catch (error: unknown) {
      if (error instanceof ChunkedUploadError) {
        return res.status(error.status).json({ error: error.message });
      }
      const message = error instanceof Error ? error.message : 'خطا در بررسی وضعیت آپلود';
      res.status(400).json({ error: message });
    }
  });

  // Stream a single binary chunk directly to disk with optional SHA-256 verification
  app.put('/api/uploads/:uploadId/chunks/:index', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = req.dbUser!;
      const limit = uploadChunkLimiter.consume(`up-chunk:${user.id}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        return res.status(429).json({
          error: 'سرعت ارسال قطعات بیش از حد مجاز است. لحظه‌ای صبر کنید.',
        });
      }

      const chunkIndex = Number(req.params.index);
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0) {
        return res.status(400).json({ error: 'شماره قطعه نامعتبر است.' });
      }

      const headerHash = req.headers['x-chunk-sha256'];
      const expectedSha256 = typeof headerHash === 'string' ? headerHash : null;

      const result = await chunkedUploads.writeChunkFromRequest(
        String(req.params.uploadId),
        user.id,
        chunkIndex,
        req,
        expectedSha256
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ChunkedUploadError) {
        return res.status(error.status).json({ error: error.message });
      }
      const message = error instanceof Error ? error.message : 'خطا در ذخیره قطعه فایل';
      res.status(500).json({ error: message });
    }
  });

  // Assemble all verified chunks atomically and commit the DB record
  app.post('/api/uploads/:uploadId/complete', requireAuth, async (req: AuthRequest, res) => {
    const uploadId = String(req.params.uploadId);
    const user = req.dbUser!;
    let assembledStorageKey: string | null = null;

    try {
      const existingMeta = chunkedUploads.getOwnedMeta(uploadId, user.id);

      // Re-verify authorization and quota right before assembling
      if (existingMeta.scope === 'chat') {
        if (!existingMeta.conversationId) {
          throw new ChunkedUploadError('شناسه گفتگو نامعتبر است.', 400);
        }
        await assertCanPostToConversation(user.id, existingMeta.conversationId);
      }
      const [driveStats, chatUsedBytes] = await Promise.all([
        getStorageStats(user.id),
        getUserAttachmentUsedBytes(user.id),
      ]);
      if (driveStats.usedBytes + chatUsedBytes + existingMeta.totalSize > Number(user.storageQuotaBytes)) {
        chunkedUploads.cancelSession(uploadId, user.id);
        return res
          .status(400)
          .json({ error: 'فضای ذخیره‌سازی حساب شما کافی نیست.' });
      }

      const assembled = await chunkedUploads.assembleUpload(uploadId, user.id);
      assembledStorageKey = assembled.storageKey;

      if (assembled.meta.scope === 'chat') {
        const msgLimit = chatMessageLimiter.consume(`msg:${user.id}`);
        if (!msgLimit.allowed) {
          safeUnlinkMany([assembled.storageKey]);
          res.setHeader('Retry-After', String(msgLimit.retryAfterSeconds));
          return res.status(429).json({
            error: 'سرعت ارسال پیام بیش از حد مجاز است. لطفاً چند لحظه صبر کنید.',
          });
        }

        const overrideBody =
          typeof req.body?.body === 'string'
            ? req.body.body.trim().slice(0, 4000)
            : assembled.meta.body || '';

        const clientTempId = sanitizeClientTempId(req.body?.clientTempId);

        const { message, memberIds, isPublic } = await createMessage(
          user.id,
          assembled.meta.conversationId!,
          {
            body: overrideBody,
            replyToId: assembled.meta.replyToId,
            attachment: {
              name: assembled.meta.filename,
              mime: assembled.meta.mimeType,
              size: assembled.sizeBytes,
              key: assembled.storageKey,
            },
          }
        );

        chunkedUploads.finalizeSessionCleanup(uploadId);

        broadcastConversationEvent(
          memberIds,
          assembled.meta.conversationId!,
          isPublic,
          {
            type: 'message:created',
            conversationId: assembled.meta.conversationId!,
            message,
            ...(clientTempId ? { clientTempId } : {}),
          }
        );

        return res.status(201).json({
          scope: 'chat',
          message,
          sha256: assembled.sha256,
          ...(clientTempId ? { clientTempId } : {}),
        });
      }

      // Drive scope
      let targetParentId = assembled.meta.parentId;
      const relPath = assembled.meta.relativePath;
      if (relPath && relPath.includes('/')) {
        const parts = relPath.split('/').filter(Boolean);
        if (parts.length > 1) {
          targetParentId = await findOrCreateFolderPath(
            user.id,
            assembled.meta.parentId,
            parts.slice(0, -1)
          );
        }
      }

      const item = await createFileRecord(user.id, {
        name: assembled.meta.filename,
        parentId: targetParentId,
        mimeType: assembled.meta.mimeType,
        sizeBytes: assembled.sizeBytes,
        storageKey: assembled.storageKey,
      });

      chunkedUploads.finalizeSessionCleanup(uploadId);
      res.status(201).json({
        scope: 'drive',
        item,
        items: [item],
        sha256: assembled.sha256,
      });
    } catch (error: unknown) {
      if (assembledStorageKey) {
        safeUnlinkMany([assembledStorageKey]);
      }
      if (error instanceof ChunkedUploadError) {
        return res.status(error.status).json({ error: error.message });
      }
      const message = error instanceof Error ? error.message : 'خطا در نهایی‌سازی آپلود';
      res.status(400).json({ error: message });
    }
  });

  // Cancel and immediately clean up an unfinished chunked upload session
  app.delete('/api/uploads/:uploadId', requireAuth, (req: AuthRequest, res) => {
    try {
      chunkedUploads.cancelSession(String(req.params.uploadId), req.dbUser!.id);
      res.json({ ok: true });
    } catch (error: unknown) {
      if (error instanceof ChunkedUploadError) {
        return res.status(error.status).json({ error: error.message });
      }
      const message = error instanceof Error ? error.message : 'خطا در لغو آپلود';
      res.status(400).json({ error: message });
    }
  });

  // Issue short-lived HMAC-signed URL for native streaming download & Range video/audio seeking
  app.post('/api/attachments/:messageId/download-ticket', requireAuth, async (req: AuthRequest, res) => {
    try {
      const limit = downloadTicketLimiter.consume(`dl-ticket:${req.dbUser!.id}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        return res.status(429).json({ error: 'تعداد درخواست‌ها بیش از حد مجاز است.' });
      }
      const messageId = Number(req.params.messageId);
      if (!Number.isInteger(messageId) || messageId <= 0) {
        return res.status(400).json({ error: 'شناسه فایل نامعتبر است.' });
      }
      const att = await getMessageAttachmentWithAccess(req.dbUser!.id, messageId);
      if (!att) {
        return res.status(404).json({ error: 'فایل پیوست یافت نشد یا اجازه دسترسی ندارید.' });
      }
      const isDownload = req.body?.download === true;
      const { ticket, expiresAt } = createDownloadTicket(req.dbUser!.id, 'attachment', messageId);
      const url = `/api/attachments/${messageId}?ticket=${encodeURIComponent(ticket)}${isDownload ? '&download=1' : ''}`;
      res.json({ url, expiresAt, filename: att.attachmentName });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ایجاد لینک دانلود';
      res.status(500).json({ error: message });
    }
  });

  // Stream chat message attachment with strict membership/public check, signed tickets, and HTTP Range resume
  app.get('/api/attachments/:messageId', async (req: AuthRequest, res) => {
    try {
      const messageId = Number(req.params.messageId);
      if (!Number.isInteger(messageId) || messageId <= 0) {
        return res.status(400).json({ error: 'شناسه فایل نامعتبر است.' });
      }

      const userId = await resolveOptionalTicketOrAuthUser(req, res, 'attachment', messageId);
      if (!userId) return;

      const att = await getMessageAttachmentWithAccess(userId, messageId);
      if (!att) {
        return res.status(404).json({ error: 'فایل پیوست یافت نشد یا اجازه دسترسی ندارید.' });
      }
      const filePath = resolveSafeStoragePath(att.attachmentKey);
      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: 'فایل روی سرور یافت نشد.' });
      }

      const isDownload = req.query.download === '1';
      serveFileWithRange(
        req,
        res,
        filePath,
        att.attachmentName,
        att.attachmentMime,
        isDownload,
        'private, max-age=300'
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در دریافت فایل پیوست';
      res.status(500).json({ error: message });
    }
  });

  // --- Admin Management API (strictly protected by requireAuth + requireAdmin) ---

  const adminBroadcastLimiter = new SlidingWindowLimiter(15, 60 * 1000);
  const MIN_QUOTA_BYTES = 10 * 1024 * 1024; // 10 MB
  const MAX_QUOTA_BYTES = 500 * 1024 * 1024 * 1024; // 500 GB

  function csvCell(val: string | number | boolean | null | undefined): string {
    let str = val === null || val === undefined ? '' : String(val);
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
  }

  function scanUploadsDisk(): {
    totalFiles: number;
    totalBytes: number;
    files: Array<{ name: string; sizeBytes: number; mtimeMs: number }>;
  } {
    const files: Array<{ name: string; sizeBytes: number; mtimeMs: number }> = [];
    let totalBytes = 0;
    try {
      const entries = fs.readdirSync(UPLOADS_DIR, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !UUID_REGEX.test(entry.name)) continue;
        try {
          const full = resolveSafeStoragePath(entry.name);
          const stat = fs.statSync(full);
          files.push({ name: entry.name, sizeBytes: stat.size, mtimeMs: stat.mtimeMs });
          totalBytes += stat.size;
        } catch {
          // Skip unreadable files
        }
      }
    } catch (err) {
      console.error('Failed to scan uploads directory:', err);
    }
    return { totalFiles: files.length, totalBytes, files };
  }

  function disconnectUserSockets(userId: number, reason = 'Session revoked by admin') {
    const sockets = userSockets.get(userId);
    if (!sockets) return 0;
    let count = 0;
    for (const sock of sockets) {
      try {
        if (sock.readyState === WebSocket.OPEN) {
          sock.close(4003, reason);
          count += 1;
        }
      } catch {
        // Ignore socket close error
      }
    }
    userSockets.delete(userId);
    broadcastAll({
      type: 'presence:update',
      userId,
      online: false,
      lastSeenAt: new Date().toISOString(),
    });
    return count;
  }

  function getOnlineUserIdSet(): Set<number> {
    const active = new Set<number>();
    for (const [uid, set] of userSockets.entries()) {
      if (set.size > 0) active.add(uid);
    }
    return active;
  }

  // Overview analytics & real-time disk/presence stats
  app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const onlineIds = getOnlineUserIdSet();
      const [overview, trackedKeys] = await Promise.all([
        getAdminOverview(onlineIds),
        getAllTrackedStorageKeys(),
      ]);
      const disk = scanUploadsDisk();
      let orphanFilesCount = 0;
      let orphanBytes = 0;
      for (const f of disk.files) {
        if (!trackedKeys.has(f.name)) {
          orphanFilesCount += 1;
          orphanBytes += f.sizeBytes;
        }
      }

      res.json({
        ...overview,
        disk: {
          totalFiles: disk.totalFiles,
          totalBytes: disk.totalBytes,
          trackedFiles: trackedKeys.size,
          orphanFilesCount,
          orphanBytes,
        },
      });
    } catch (error: unknown) {
      console.error('Admin overview failed:', error);
      res.status(500).json({ error: 'خطا در دریافت آمار داشبورد مدیریت.' });
    }
  });

  // List & filter users
  app.get('/api/admin/users', requireAuth, requireAdmin, async (req, res) => {
    try {
      const result = await listAdminUsers(
        {
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
          role: typeof req.query.role === 'string' ? req.query.role : undefined,
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
          sort: typeof req.query.sort === 'string' ? req.query.sort : undefined,
          page: req.query.page ? Number(req.query.page) : 1,
          limit: req.query.limit ? Number(req.query.limit) : 20,
        },
        getOnlineUserIdSet()
      );
      res.json(result);
    } catch (error: unknown) {
      console.error('Admin list users failed:', error);
      res.status(500).json({ error: 'خطا در دریافت فهرست کاربران.' });
    }
  });

  // Create a new user from admin panel
  app.post('/api/admin/users', requireAuth, requireAdmin, async (req, res) => {
    try {
      const username = normalizeUsername(req.body?.username);
      const password = validatePassword(req.body?.password);
      const displayName =
        typeof req.body?.displayName === 'string' && req.body.displayName.trim()
          ? req.body.displayName.trim().slice(0, 80)
          : username;
      const role: AdminUserRole = req.body?.role === 'admin' ? 'admin' : 'user';
      const bio = typeof req.body?.bio === 'string' ? req.body.bio : null;
      const quotaMb = Number(req.body?.quotaMb);
      const storageQuotaBytes =
        Number.isFinite(quotaMb) && quotaMb > 0
          ? Math.min(Math.max(Math.round(quotaMb * 1024 * 1024), MIN_QUOTA_BYTES), MAX_QUOTA_BYTES)
          : 5 * 1024 * 1024 * 1024;

      const envAdmin = getEnvAdminConfig();
      if (envAdmin && safeEqualStrings(username, envAdmin.username)) {
        return res.status(400).json({ error: 'این نام کاربری توسط سیستم رزرو شده است.' });
      }

      const created = await createAdminManagedUser({
        username,
        passwordHash: hashPassword(password),
        displayName,
        role,
        storageQuotaBytes,
        bio,
      });

      res.status(201).json({ user: serializeUserProfile(created) });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ایجاد کاربر جدید.';
      res.status(400).json({ error: message });
    }
  });

  // Edit user profile, role, or storage quota
  app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه کاربر نامعتبر است.' });
      }
      const target = await getUserById(id);
      if (!target) {
        return res.status(404).json({ error: 'کاربر یافت نشد.' });
      }

      const envAdmin = getEnvAdminConfig();
      const isTargetEnvAdmin = Boolean(
        envAdmin && target.username && safeEqualStrings(target.username, envAdmin.username)
      );

      let role: AdminUserRole | undefined;
      if (req.body?.role === 'admin' || req.body?.role === 'user') {
        role = req.body.role;
        if (target.role === 'admin' && role === 'user') {
          if (target.id === req.dbUser!.id) {
            return res.status(400).json({ error: 'نمی‌توانید دسترسی مدیریت خود را حذف کنید.' });
          }
          if (isTargetEnvAdmin) {
            return res.status(400).json({ error: 'امکان تغییر نقش مدیر اصلی سرور وجود ندارد.' });
          }
          const adminTotal = await countAdmins();
          if (adminTotal <= 1) {
            return res.status(400).json({ error: 'حداقل یک مدیر باید در سامانه فعال بماند.' });
          }
        }
      }

      let storageQuotaBytes: number | undefined;
      if (req.body?.quotaMb !== undefined) {
        const qMb = Number(req.body.quotaMb);
        if (!Number.isFinite(qMb) || qMb <= 0) {
          return res.status(400).json({ error: 'مقدار سهمیه فضا نامعتبر است.' });
        }
        storageQuotaBytes = Math.min(
          Math.max(Math.round(qMb * 1024 * 1024), MIN_QUOTA_BYTES),
          MAX_QUOTA_BYTES
        );
      }

      const updated = await updateAdminManagedUser(id, {
        displayName:
          typeof req.body?.displayName === 'string' ? req.body.displayName : undefined,
        bio:
          req.body?.bio === null || typeof req.body?.bio === 'string'
            ? req.body.bio
            : undefined,
        role,
        storageQuotaBytes,
      });

      res.json({ user: serializeUserProfile(updated) });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ویرایش کاربر.';
      res.status(400).json({ error: message });
    }
  });

  // Admin reset user password (also revokes existing signed sessions via credFp)
  app.post(
    '/api/admin/users/:id/reset-password',
    requireAuth,
    requireAdmin,
    async (req: AuthRequest, res) => {
      try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
          return res.status(400).json({ error: 'شناسه کاربر نامعتبر است.' });
        }
        const target = await getUserById(id);
        if (!target) {
          return res.status(404).json({ error: 'کاربر یافت نشد.' });
        }
        const envAdmin = getEnvAdminConfig();
        if (envAdmin && target.username && safeEqualStrings(target.username, envAdmin.username)) {
          return res.status(400).json({
            error: 'رمز عبور مدیر اصلی سرور از طریق تنظیمات محیطی مدیریت می‌شود.',
          });
        }
        if (!target.passwordHash && !target.uid.startsWith('local:')) {
          return res.status(400).json({
            error: 'این کاربر با حساب گوگل وارد شده و رمز عبور محلی ندارد.',
          });
        }

        const newPassword = validatePassword(req.body?.newPassword);
        await updateUserPassword(id, hashPassword(newPassword));
        if (id !== req.dbUser!.id) {
          disconnectUserSockets(id, 'Password reset by admin');
        }
        res.json({ ok: true });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'خطا در بازنشانی رمز عبور.';
        res.status(400).json({ error: message });
      }
    }
  );

  // Force disconnect user's live WebSocket sessions
  app.post(
    '/api/admin/users/:id/disconnect',
    requireAuth,
    requireAdmin,
    (req: AuthRequest, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه کاربر نامعتبر است.' });
      }
      if (id === req.dbUser!.id) {
        return res.status(400).json({ error: 'نمی‌توانید نشست فعال خودتان را قطع کنید.' });
      }
      const disconnected = disconnectUserSockets(id, 'Disconnected by admin');
      res.json({ ok: true, disconnected });
    }
  );

  // Permanently delete user and unlink their files
  app.delete('/api/admin/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه کاربر نامعتبر است.' });
      }
      if (id === req.dbUser!.id) {
        return res.status(400).json({ error: 'امکان حذف حساب کاربری خودتان وجود ندارد.' });
      }
      const target = await getUserById(id);
      if (!target) {
        return res.status(404).json({ error: 'کاربر یافت نشد.' });
      }
      const envAdmin = getEnvAdminConfig();
      if (envAdmin && target.username && safeEqualStrings(target.username, envAdmin.username)) {
        return res.status(400).json({ error: 'امکان حذف حساب مدیر اصلی سرور وجود ندارد.' });
      }
      if (target.role === 'admin') {
        const adminTotal = await countAdmins();
        if (adminTotal <= 1) {
          return res.status(400).json({ error: 'حداقل یک مدیر باید در سامانه باقی بماند.' });
        }
      }

      const result = await deleteAdminManagedUser(id);
      disconnectUserSockets(id, 'Account deleted');
      safeUnlinkMany(result.storageKeysToRemove);
      res.json({ ok: true, removedFilesCount: result.storageKeysToRemove.length });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در حذف کاربر.';
      res.status(400).json({ error: message });
    }
  });

  // List & filter conversations
  app.get('/api/admin/conversations', requireAuth, requireAdmin, async (req, res) => {
    try {
      const result = await listAdminConversations({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        type: typeof req.query.type === 'string' ? req.query.type : undefined,
        visibility: typeof req.query.visibility === 'string' ? req.query.visibility : undefined,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      res.json(result);
    } catch (error: unknown) {
      console.error('Admin list conversations failed:', error);
      res.status(500).json({ error: 'خطا در دریافت فهرست گفتگوها.' });
    }
  });

  // Update conversation metadata
  app.patch('/api/admin/conversations/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه گفتگو نامعتبر است.' });
      }
      const { conversation, memberIds } = await updateAdminConversation(id, {
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        handle:
          req.body?.handle === null || typeof req.body?.handle === 'string'
            ? req.body.handle
            : undefined,
        description:
          req.body?.description === null || typeof req.body?.description === 'string'
            ? req.body.description
            : undefined,
        isPublic: typeof req.body?.isPublic === 'boolean' ? req.body.isPublic : undefined,
      });

      broadcastConversationEvent(memberIds, id, conversation.isPublic, {
        type: 'conversation:updated',
        conversationId: id,
        patch: {
          title: conversation.title || undefined,
          handle: conversation.handle,
          description: conversation.description,
          isPublic: conversation.isPublic,
        },
      });
      res.json({ conversation });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ویرایش گفتگو.';
      res.status(400).json({ error: message });
    }
  });

  // Delete conversation permanently
  app.delete('/api/admin/conversations/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه گفتگو نامعتبر است.' });
      }
      const result = await deleteAdminConversation(id);
      safeUnlinkMany(result.storageKeysToRemove);
      broadcastConversationEvent(result.memberIds, id, result.isPublic, {
        type: 'conversation:removed',
        conversationId: id,
      });
      res.json({ ok: true, removedFilesCount: result.storageKeysToRemove.length });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در حذف گفتگو.';
      res.status(400).json({ error: message });
    }
  });

  // List & moderate messages
  app.get('/api/admin/messages', requireAuth, requireAdmin, async (req, res) => {
    try {
      const conversationId = req.query.conversationId ? Number(req.query.conversationId) : undefined;
      const senderId = req.query.senderId ? Number(req.query.senderId) : undefined;
      const result = await listAdminMessages({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        conversationId:
          conversationId && Number.isInteger(conversationId) && conversationId > 0
            ? conversationId
            : undefined,
        senderId:
          senderId && Number.isInteger(senderId) && senderId > 0 ? senderId : undefined,
        hasAttachment: req.query.hasAttachment === '1',
        isPinned: req.query.isPinned === '1',
        includeDeleted: req.query.includeDeleted === '1',
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 25,
      });
      res.json(result);
    } catch (error: unknown) {
      console.error('Admin list messages failed:', error);
      res.status(500).json({ error: 'خطا در دریافت فهرست پیام‌ها.' });
    }
  });

  // Admin pin / unpin message
  app.patch('/api/admin/messages/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0 || typeof req.body?.isPinned !== 'boolean') {
        return res.status(400).json({ error: 'درخواست نامعتبر است.' });
      }
      const result = await adminTogglePinMessage(id, req.body.isPinned);
      res.json({ ok: true, isPinned: result.updated.isPinned });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در تغییر وضعیت پیام.';
      res.status(400).json({ error: message });
    }
  });

  // Admin delete message (soft delete + remove attachment + real-time WS update)
  app.delete('/api/admin/messages/:id', requireAuth, requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه پیام نامعتبر است.' });
      }
      const result = await adminDeleteMessage(id);
      if (result.attachmentKeyToRemove) {
        safeUnlinkMany([result.attachmentKeyToRemove]);
      }
      broadcastConversationEvent(result.memberIds, result.conversationId, result.isPublic, {
        type: 'message:deleted',
        conversationId: result.conversationId,
        messageId: id,
        lastMessageSnippet: result.lastMessageSnippet,
      });
      res.json({ ok: true });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در حذف پیام.';
      res.status(400).json({ error: message });
    }
  });

  // Unified files & storage management (Drive + Chat attachments + disk health)
  app.get('/api/admin/storage/files', requireAuth, requireAdmin, async (req, res) => {
    try {
      const [listing, trackedKeys] = await Promise.all([
        listAdminStorageFiles({
          source: typeof req.query.source === 'string' ? req.query.source : undefined,
          search: typeof req.query.search === 'string' ? req.query.search : undefined,
          sharedOnly: req.query.sharedOnly === '1',
          category: typeof req.query.category === 'string' ? req.query.category : undefined,
          page: req.query.page ? Number(req.query.page) : 1,
          limit: req.query.limit ? Number(req.query.limit) : 25,
        }),
        getAllTrackedStorageKeys(),
      ]);

      const disk = scanUploadsDisk();
      let orphanFilesCount = 0;
      let orphanBytes = 0;
      for (const f of disk.files) {
        if (!trackedKeys.has(f.name)) {
          orphanFilesCount += 1;
          orphanBytes += f.sizeBytes;
        }
      }

      res.json({
        ...listing,
        disk: {
          totalFiles: disk.totalFiles,
          totalBytes: disk.totalBytes,
          trackedFiles: trackedKeys.size,
          orphanFilesCount,
          orphanBytes,
        },
      });
    } catch (error: unknown) {
      console.error('Admin storage list failed:', error);
      res.status(500).json({ error: 'خطا در دریافت فهرست فایل‌ها.' });
    }
  });

  // Delete a Drive file or Chat attachment permanently
  app.delete(
    '/api/admin/storage/files/:source/:id',
    requireAuth,
    requireAdmin,
    async (req, res) => {
      try {
        const source = req.params.source;
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0 || (source !== 'drive' && source !== 'chat')) {
          return res.status(400).json({ error: 'شناسه فایل نامعتبر است.' });
        }

        if (source === 'drive') {
          const key = await adminDeleteDriveItem(id);
          if (key) safeUnlinkMany([key]);
          return res.json({ ok: true });
        }

        const result = await adminDeleteMessage(id);
        if (result.attachmentKeyToRemove) {
          safeUnlinkMany([result.attachmentKeyToRemove]);
        }
        broadcastConversationEvent(result.memberIds, result.conversationId, result.isPublic, {
          type: 'message:deleted',
          conversationId: result.conversationId,
          messageId: id,
          lastMessageSnippet: result.lastMessageSnippet,
        });
        res.json({ ok: true });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'خطا در حذف فایل.';
        res.status(400).json({ error: message });
      }
    }
  );

  // Revoke public share link on a Drive file
  app.post('/api/admin/drive/:id/revoke-share', requireAuth, requireAdmin, async (req, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'شناسه فایل نامعتبر است.' });
      }
      await adminRevokeDriveShare(id);
      res.json({ ok: true });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در لغو اشتراک‌گذاری.';
      res.status(400).json({ error: message });
    }
  });

  // Safe orphaned files cleanup inside uploads/
  app.post('/api/admin/storage/cleanup-orphans', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const trackedKeys = await getAllTrackedStorageKeys();
      const disk = scanUploadsDisk();
      const graceCutoff = Date.now() - 5 * 60 * 1000; // skip files modified in last 5 min
      const orphans = disk.files.filter(
        (f) => !trackedKeys.has(f.name) && f.mtimeMs < graceCutoff
      );
      const freedBytes = orphans.reduce((sum, f) => sum + f.sizeBytes, 0);
      safeUnlinkMany(orphans.map((f) => f.name));
      res.json({
        ok: true,
        removedCount: orphans.length,
        freedBytes,
      });
    } catch (error: unknown) {
      console.error('Admin orphan cleanup failed:', error);
      res.status(500).json({ error: 'خطا در پاک‌سازی فایل‌های اضافی.' });
    }
  });

  // Real-time WebSocket broadcast announcement
  app.post('/api/admin/broadcast', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    try {
      const limit = adminBroadcastLimiter.consume(`broadcast:${req.dbUser!.id}`);
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSeconds));
        return res.status(429).json({
          error: 'تعداد اعلان‌های ارسالی بیش از حد مجاز است. کمی بعد تلاش کنید.',
        });
      }

      const title =
        typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 80) : '';
      const message =
        typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 400) : '';
      const tone =
        req.body?.tone === 'warning' || req.body?.tone === 'success' ? req.body.tone : 'info';

      if (!message) {
        return res.status(400).json({ error: 'متن اعلان نمی‌تواند خالی باشد.' });
      }

      const onlineIds = Array.from(getOnlineUserIdSet());
      const event = {
        type: 'admin:broadcast',
        id: crypto.randomUUID(),
        title: title || 'اطلاعیه مدیریت',
        message,
        tone,
        senderName: req.dbUser!.displayName || req.dbUser!.username || 'مدیر سیستم',
        createdAt: new Date().toISOString(),
      };

      broadcastAll(event);
      res.json({
        ok: true,
        deliveredCount: onlineIds.length,
        announcement: event,
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'خطا در ارسال اطلاعیه.';
      res.status(400).json({ error: message });
    }
  });

  // CSV Exports (with formula-injection neutralization)
  app.get('/api/admin/export/users.csv', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const rows = await getAdminUsersForExport();
      const header = [
        'ID',
        'Username',
        'Display Name',
        'Email',
        'Role',
        'Quota Bytes',
        'Messages',
        'Drive Files',
        'Created At',
        'Last Seen At',
      ].join(',');
      const lines = rows.map((r) =>
        [
          csvCell(r.id),
          csvCell(r.username),
          csvCell(r.displayName),
          csvCell(r.email),
          csvCell(r.role),
          csvCell(r.quotaBytes),
          csvCell(r.messageCount),
          csvCell(r.driveFileCount),
          csvCell(r.createdAt),
          csvCell(r.lastSeenAt),
        ].join(',')
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="users-export.csv"');
      res.setHeader('Cache-Control', 'no-store');
      res.send('\uFEFF' + [header, ...lines].join('\r\n'));
    } catch (error) {
      console.error('Admin CSV export users failed:', error);
      res.status(500).json({ error: 'خطا در تهیه خروجی CSV.' });
    }
  });

  app.get('/api/admin/export/conversations.csv', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const rows = await getAdminConversationsForExport();
      const header = [
        'ID',
        'Type',
        'Title',
        'Handle',
        'Public',
        'Members',
        'Messages',
        'Created At',
        'Last Message At',
      ].join(',');
      const lines = rows.map((r) =>
        [
          csvCell(r.id),
          csvCell(r.type),
          csvCell(r.title),
          csvCell(r.handle),
          csvCell(r.isPublic ? 'yes' : 'no'),
          csvCell(r.memberCount),
          csvCell(r.messageCount),
          csvCell(r.createdAt),
          csvCell(r.lastMessageAt),
        ].join(',')
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="conversations-export.csv"');
      res.setHeader('Cache-Control', 'no-store');
      res.send('\uFEFF' + [header, ...lines].join('\r\n'));
    } catch (error) {
      console.error('Admin CSV export conversations failed:', error);
      res.status(500).json({ error: 'خطا در تهیه خروجی CSV.' });
    }
  });

  // Return JSON 404 for unknown API routes before falling through to SPA
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'مسیر API یافت نشد.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    // Vite 8's /@vite/client still attempts a WebSocket connection even with hmr/ws disabled.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest('/@vite/client');
        if (!transformed) return next();
        const patched = transformed.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled in middleware mode */'
        );
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Attach real-time WebSocket server strictly on /ws (no conflict with Vite hmr:false/ws:false)
  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      pathname = url.pathname;
    } catch {
      socket.destroy();
      return;
    }

    if (pathname !== '/ws') {
      socket.destroy();
      return;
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
        if (expectedHost && originHost !== expectedHost) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          socket.destroy();
          return;
        }
      } catch {
        socket.destroy();
        return;
      }
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    let authedUserId: number | null = null;
    let authedUserName = '';
    let authTimeout: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      if (!authedUserId && ws.readyState === WebSocket.OPEN) {
        ws.close(4001, 'Auth timeout');
      }
    }, 5000);

    const finalizeAuth = (dbUser: NonNullable<AuthRequest['dbUser']>) => {
      if (authedUserId) return;
      if (authTimeout) {
        clearTimeout(authTimeout);
        authTimeout = null;
      }
      authedUserId = dbUser.id;
      authedUserName = dbUser.displayName || dbUser.username || 'کاربر';

      let set = userSockets.get(authedUserId);
      const wasOffline = !set || set.size === 0;
      if (!set) {
        set = new Set();
        userSockets.set(authedUserId, set);
      }
      set.add(ws);

      ws.send(
        JSON.stringify({
          type: 'presence:init',
          userId: authedUserId,
          onlineUserIds: Array.from(userSockets.keys()),
        })
      );

      if (wasOffline) {
        void touchUserLastSeen(authedUserId);
        broadcastAll(
          {
            type: 'presence:update',
            userId: authedUserId,
            online: true,
            lastSeenAt: new Date().toISOString(),
          },
          authedUserId
        );
      }
    };

    // Try cookie auth first
    const cookies = parseCookies(req.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME] || null;
    if (cookieToken && cookieToken.startsWith('local.')) {
      resolveWsAuthToken(cookieToken)
        .then((user) => {
          if (user && ws.readyState === WebSocket.OPEN) {
            finalizeAuth(user);
          }
        })
        .catch(() => {
          // Will allow client to send explicit { type: 'auth', token }
        });
    }

    ws.on('message', async (raw) => {
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        if (text.length > 4096) return;
        const msg = JSON.parse(text) as Record<string, unknown>;
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'auth') {
          const token = typeof msg.token === 'string' ? msg.token : null;
          const user = await resolveWsAuthToken(token);
          if (!user) {
            ws.close(4001, 'Invalid token');
            return;
          }
          finalizeAuth(user);
          return;
        }

        if (msg.type === 'ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pong' }));
          }
          return;
        }

        if (!authedUserId) return;

        if (msg.type === 'typing') {
          const conversationId = Number(msg.conversationId);
          const isTyping = Boolean(msg.isTyping);
          if (!Number.isInteger(conversationId) || conversationId <= 0) return;

          const memberIds = await getConversationMemberIds(conversationId);
          if (!memberIds.includes(authedUserId)) return;

          const targets = memberIds.filter((uid) => uid !== authedUserId);
          sendWsEvent(targets, {
            type: 'typing',
            conversationId,
            userId: authedUserId,
            displayName: authedUserName,
            isTyping,
          });
        }
      } catch {
        // Ignore malformed WS frames
      }
    });

    ws.on('close', () => {
      if (authTimeout) {
        clearTimeout(authTimeout);
        authTimeout = null;
      }
      if (!authedUserId) return;
      const set = userSockets.get(authedUserId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(authedUserId);
          const nowIso = new Date().toISOString();
          void touchUserLastSeen(authedUserId);
          broadcastAll({
            type: 'presence:update',
            userId: authedUserId,
            online: false,
            lastSeenAt: nowIso,
          });
        }
      }
    });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT} (WebSocket /ws ready)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
