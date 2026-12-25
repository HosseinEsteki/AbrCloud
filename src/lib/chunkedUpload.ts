import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';

export const CHUNK_MIN_BYTES = 256 * 1024; // 256 KB
export const CHUNK_MAX_BYTES = 16 * 1024 * 1024; // 16 MB
export const DEFAULT_DRIVE_CHUNKED_MAX_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export const DEFAULT_CHAT_CHUNKED_MAX_BYTES = 1 * 1024 * 1024 * 1024; // 1 GB
export const MAX_ACTIVE_UPLOADS_PER_USER = 10;
export const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const DISK_SAFETY_RESERVE_BYTES = 256 * 1024 * 1024; // 256 MB reserve
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

export type UploadScope = 'drive' | 'chat';

export interface ChunkedUploadMeta {
  uploadId: string;
  userId: number;
  scope: UploadScope;
  filename: string;
  mimeType: string;
  totalSize: number;
  chunkSize: number;
  totalChunks: number;
  expectedSha256: string | null;
  // Scope-specific fields
  conversationId: number | null;
  replyToId: number | null;
  body: string | null;
  parentId: number | null;
  relativePath: string | null;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

export interface ChunkedUploadStatus {
  uploadId: string;
  scope: UploadScope;
  filename: string;
  totalSize: number;
  chunkSize: number;
  totalChunks: number;
  uploadedChunks: number[];
  uploadedBytes: number;
  expiresAt: string;
}

const activeAssemblyLocks = new Set<string>();
const activeChunkLocks = new Set<string>();

export class ChunkedUploadError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'ChunkedUploadError';
    this.status = status;
  }
}

export class ChunkedUploadManager {
  private readonly uploadsDir: string;
  private readonly chunksRoot: string;
  private gcTimer: ReturnType<typeof setInterval> | null = null;

  constructor(uploadsDir: string) {
    this.uploadsDir = path.resolve(uploadsDir);
    this.chunksRoot = path.resolve(this.uploadsDir, '.chunks');
    fs.mkdirSync(this.uploadsDir, { recursive: true });
    fs.mkdirSync(this.chunksRoot, { recursive: true });
  }

  startGarbageCollector(intervalMs = 30 * 60 * 1000): void {
    this.cleanupExpiredSessions();
    if (this.gcTimer) clearInterval(this.gcTimer);
    this.gcTimer = setInterval(() => {
      this.cleanupExpiredSessions();
    }, intervalMs);
    this.gcTimer.unref?.();
  }

  stopGarbageCollector(): void {
    if (this.gcTimer) {
      clearInterval(this.gcTimer);
      this.gcTimer = null;
    }
  }

  private assertUuid(id: string, label = 'شناسه آپلود'): string {
    if (typeof id !== 'string' || !UUID_REGEX.test(id)) {
      throw new ChunkedUploadError(`${label} نامعتبر است.`, 400);
    }
    return id.toLowerCase();
  }

  private resolveSessionDir(uploadId: string): string {
    const safeId = this.assertUuid(uploadId);
    const resolved = path.resolve(this.chunksRoot, safeId);
    if (!resolved.startsWith(this.chunksRoot + path.sep)) {
      throw new ChunkedUploadError('مسیر نشست آپلود نامعتبر است.', 400);
    }
    return resolved;
  }

  private resolveMetaPath(uploadId: string): string {
    return path.join(this.resolveSessionDir(uploadId), 'meta.json');
  }

  private resolvePartsDir(uploadId: string): string {
    const sessionDir = this.resolveSessionDir(uploadId);
    const partsDir = path.resolve(sessionDir, 'parts');
    if (!partsDir.startsWith(sessionDir + path.sep)) {
      throw new ChunkedUploadError('مسیر بخش‌های فایل نامعتبر است.', 400);
    }
    return partsDir;
  }

  private resolvePartPath(uploadId: string, index: number, isTemp = false): string {
    const partsDir = this.resolvePartsDir(uploadId);
    if (!Number.isInteger(index) || index < 0) {
      throw new ChunkedUploadError('شماره بخش فایل نامعتبر است.', 400);
    }
    const filename = isTemp
      ? `${index}.part.${crypto.randomUUID()}.tmp`
      : `${index}.part`;
    const resolved = path.resolve(partsDir, filename);
    if (!resolved.startsWith(partsDir + path.sep)) {
      throw new ChunkedUploadError('مسیر بخش فایل نامعتبر است.', 400);
    }
    return resolved;
  }

  private resolveFinalPath(storageKey: string): string {
    const safeKey = this.assertUuid(storageKey, 'کلید ذخیره‌سازی');
    const resolved = path.resolve(this.uploadsDir, safeKey);
    if (!resolved.startsWith(this.uploadsDir + path.sep)) {
      throw new ChunkedUploadError('مسیر ذخیره‌سازی نامعتبر است.', 400);
    }
    return resolved;
  }

  private writeMetaAtomic(meta: ChunkedUploadMeta): void {
    const metaPath = this.resolveMetaPath(meta.uploadId);
    const tmpPath = `${metaPath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(meta), 'utf8');
    fs.renameSync(tmpPath, metaPath);
  }

  readMeta(uploadId: string): ChunkedUploadMeta | null {
    let metaPath: string;
    try {
      metaPath = this.resolveMetaPath(uploadId);
    } catch {
      return null;
    }
    if (!fs.existsSync(metaPath)) return null;
    try {
      const raw = fs.readFileSync(metaPath, 'utf8');
      const parsed = JSON.parse(raw) as ChunkedUploadMeta;
      if (!parsed || typeof parsed.userId !== 'number' || !UUID_REGEX.test(parsed.uploadId)) {
        return null;
      }
      if (Date.now() > parsed.expiresAt) {
        this.removeSessionDir(parsed.uploadId);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private removeSessionDir(uploadId: string): void {
    try {
      const sessionDir = this.resolveSessionDir(uploadId);
      if (fs.existsSync(sessionDir)) {
        fs.rmSync(sessionDir, { recursive: true, force: true });
      }
    } catch (err) {
      console.error('Failed to remove chunk session dir:', uploadId, err);
    }
  }

  getExpectedChunkSize(meta: ChunkedUploadMeta, chunkIndex: number): number {
    if (chunkIndex < 0 || chunkIndex >= meta.totalChunks) {
      throw new ChunkedUploadError('شماره بخش خارج از محدوده است.', 400);
    }
    if (chunkIndex === meta.totalChunks - 1) {
      const remainder = meta.totalSize - chunkIndex * meta.chunkSize;
      return remainder > 0 ? remainder : meta.chunkSize;
    }
    return meta.chunkSize;
  }

  checkDiskFreeSpace(bytesNeeded: number): void {
    try {
      if (typeof fs.statfsSync === 'function') {
        const stat = fs.statfsSync(this.uploadsDir);
        const freeBytes = Number(stat.bavail) * Number(stat.bsize);
        if (Number.isFinite(freeBytes) && freeBytes < bytesNeeded + DISK_SAFETY_RESERVE_BYTES) {
          throw new ChunkedUploadError(
            'فضای خالی دیسک سرور برای دریافت این فایل کافی نیست.',
            507
          );
        }
      }
    } catch (err) {
      if (err instanceof ChunkedUploadError) throw err;
      // Ignore platforms where statfsSync is unsupported
    }
  }

  getUserActiveSessions(userId: number): { count: number; reservedBytes: number } {
    let count = 0;
    let reservedBytes = 0;
    try {
      const entries = fs.readdirSync(this.chunksRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || !UUID_REGEX.test(entry.name)) continue;
        const meta = this.readMeta(entry.name);
        if (!meta) continue;
        if (meta.userId === userId) {
          count += 1;
          reservedBytes += meta.totalSize;
        }
      }
    } catch {
      // Directory might be empty or temporarily inaccessible
    }
    return { count, reservedBytes };
  }

  sanitizeFilename(rawName: unknown): string {
    const str = typeof rawName === 'string' ? rawName : '';
    const cleaned = str
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .replace(/[\\/]+/g, '_')
      .trim()
      .slice(0, 180);
    if (!cleaned || cleaned === '.' || cleaned === '..') {
      throw new ChunkedUploadError('نام فایل نامعتبر است.', 400);
    }
    return cleaned;
  }

  sanitizeMimeType(rawMime: unknown): string {
    if (typeof rawMime !== 'string') return 'application/octet-stream';
    const cleaned = rawMime.split(';')[0].trim().toLowerCase().slice(0, 120);
    if (!cleaned || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(cleaned)) {
      return 'application/octet-stream';
    }
    return cleaned;
  }

  createSession(input: {
    userId: number;
    scope: UploadScope;
    filename: string;
    mimeType: string;
    totalSize: number;
    chunkSize: number;
    expectedSha256?: string | null;
    maxFileSizeBytes: number;
    conversationId?: number | null;
    replyToId?: number | null;
    body?: string | null;
    parentId?: number | null;
    relativePath?: string | null;
  }): ChunkedUploadMeta {
    const filename = this.sanitizeFilename(input.filename);
    const mimeType = this.sanitizeMimeType(input.mimeType);
    const totalSize = Number(input.totalSize);
    const chunkSize = Number(input.chunkSize);

    if (!Number.isSafeInteger(totalSize) || totalSize <= 0) {
      throw new ChunkedUploadError('حجم فایل نامعتبر است.', 400);
    }
    if (totalSize > input.maxFileSizeBytes) {
      const limitMb = Math.round(input.maxFileSizeBytes / (1024 * 1024));
      const label =
        limitMb >= 1024
          ? `${(limitMb / 1024).toFixed(0)} گیگابایت`
          : `${limitMb} مگابایت`;
      throw new ChunkedUploadError(`حداکثر حجم مجاز برای هر فایل ${label} است.`, 400);
    }
    if (
      !Number.isSafeInteger(chunkSize) ||
      chunkSize < CHUNK_MIN_BYTES ||
      chunkSize > CHUNK_MAX_BYTES
    ) {
      throw new ChunkedUploadError('اندازه هر قطعه (chunk) خارج از محدوده مجاز است.', 400);
    }

    const expectedSha256 =
      typeof input.expectedSha256 === 'string' && SHA256_HEX_REGEX.test(input.expectedSha256.trim())
        ? input.expectedSha256.trim().toLowerCase()
        : null;

    const totalChunks = Math.ceil(totalSize / chunkSize);
    if (totalChunks > 10000) {
      throw new ChunkedUploadError('تعداد قطعات فایل بیش از حد مجاز است. اندازه قطعه را بزرگ‌تر کنید.', 400);
    }

    const { count } = this.getUserActiveSessions(input.userId);
    if (count >= MAX_ACTIVE_UPLOADS_PER_USER) {
      throw new ChunkedUploadError(
        'تعداد آپلودهای هم‌زمان ناتمام شما به سقف مجاز رسیده است. ابتدا یکی را تکمیل یا لغو کنید.',
        429
      );
    }

    this.checkDiskFreeSpace(totalSize);

    const now = Date.now();
    const uploadId = crypto.randomUUID();
    const meta: ChunkedUploadMeta = {
      uploadId,
      userId: input.userId,
      scope: input.scope,
      filename,
      mimeType,
      totalSize,
      chunkSize,
      totalChunks,
      expectedSha256,
      conversationId: input.conversationId ?? null,
      replyToId: input.replyToId ?? null,
      body: typeof input.body === 'string' ? input.body.slice(0, 4000) : null,
      parentId: input.parentId ?? null,
      relativePath:
        typeof input.relativePath === 'string' ? input.relativePath.slice(0, 500) : null,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + UPLOAD_SESSION_TTL_MS,
    };

    const partsDir = this.resolvePartsDir(uploadId);
    fs.mkdirSync(partsDir, { recursive: true });
    this.writeMetaAtomic(meta);
    return meta;
  }

  getOwnedMeta(uploadId: string, userId: number): ChunkedUploadMeta {
    const meta = this.readMeta(uploadId);
    if (!meta) {
      throw new ChunkedUploadError('نشست آپلود یافت نشد یا منقضی شده است.', 404);
    }
    if (meta.userId !== userId) {
      throw new ChunkedUploadError('دسترسی به این نشست آپلود مجاز نیست.', 403);
    }
    return meta;
  }

  getStatus(uploadId: string, userId: number): ChunkedUploadStatus {
    const meta = this.getOwnedMeta(uploadId, userId);
    const partsDir = this.resolvePartsDir(meta.uploadId);
    const uploadedChunks: number[] = [];
    let uploadedBytes = 0;

    if (fs.existsSync(partsDir)) {
      const entries = fs.readdirSync(partsDir);
      for (const name of entries) {
        const match = /^(\d+)\.part$/.exec(name);
        if (!match) continue;
        const idx = Number(match[1]);
        if (!Number.isInteger(idx) || idx < 0 || idx >= meta.totalChunks) continue;
        try {
          const stat = fs.statSync(this.resolvePartPath(meta.uploadId, idx));
          const expected = this.getExpectedChunkSize(meta, idx);
          if (stat.size === expected) {
            uploadedChunks.push(idx);
            uploadedBytes += stat.size;
          }
        } catch {
          // Skip invalid part
        }
      }
    }

    uploadedChunks.sort((a, b) => a - b);

    return {
      uploadId: meta.uploadId,
      scope: meta.scope,
      filename: meta.filename,
      totalSize: meta.totalSize,
      chunkSize: meta.chunkSize,
      totalChunks: meta.totalChunks,
      uploadedChunks,
      uploadedBytes,
      expiresAt: new Date(meta.expiresAt).toISOString(),
    };
  }

  async writeChunkFromRequest(
    uploadId: string,
    userId: number,
    chunkIndex: number,
    req: Request,
    expectedChunkSha256?: string | null
  ): Promise<{ index: number; sizeBytes: number; sha256: string; alreadyExists: boolean }> {
    const meta = this.getOwnedMeta(uploadId, userId);
    const expectedBytes = this.getExpectedChunkSize(meta, chunkIndex);

    if (activeAssemblyLocks.has(meta.uploadId)) {
      throw new ChunkedUploadError('این آپلود در حال نهایی‌سازی است.', 409);
    }

    const normalizedExpectedHash =
      typeof expectedChunkSha256 === 'string' && expectedChunkSha256.trim()
        ? expectedChunkSha256.trim().toLowerCase()
        : null;
    if (normalizedExpectedHash && !SHA256_HEX_REGEX.test(normalizedExpectedHash)) {
      throw new ChunkedUploadError('مقدار هش قطعه (X-Chunk-SHA256) نامعتبر است.', 400);
    }

    const chunkLockKey = `${meta.uploadId}:${chunkIndex}`;
    if (activeChunkLocks.has(chunkLockKey)) {
      throw new ChunkedUploadError('این قطعه هم‌اکنون در حال دریافت است.', 409);
    }

    const finalPartPath = this.resolvePartPath(meta.uploadId, chunkIndex, false);
    // Idempotency: if chunk already exists with exact size (and matching hash if given), skip rewrite
    if (fs.existsSync(finalPartPath)) {
      try {
        const existingStat = fs.statSync(finalPartPath);
        if (existingStat.size === expectedBytes) {
          if (!normalizedExpectedHash) {
            return {
              index: chunkIndex,
              sizeBytes: existingStat.size,
              sha256: '',
              alreadyExists: true,
            };
          }
          const existingHash = await computeFileSha256(finalPartPath);
          if (existingHash === normalizedExpectedHash) {
            return {
              index: chunkIndex,
              sizeBytes: existingStat.size,
              sha256: existingHash,
              alreadyExists: true,
            };
          }
        }
      } catch {
        // Proceed to overwrite corrupted part
      }
    }

    const contentLengthHeader = req.headers['content-length'];
    if (contentLengthHeader !== undefined) {
      const cl = Number(contentLengthHeader);
      if (Number.isFinite(cl) && cl !== expectedBytes) {
        throw new ChunkedUploadError(
          `حجم قطعه ارسالی نامعتبر است (انتظار: ${expectedBytes} بایت).`,
          400
        );
      }
    }

    activeChunkLocks.add(chunkLockKey);
    const tmpPartPath = this.resolvePartPath(meta.uploadId, chunkIndex, true);
    const writeStream = fs.createWriteStream(tmpPartPath, { flags: 'wx' });
    const hasher = crypto.createHash('sha256');
    let receivedBytes = 0;

    try {
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const fail = (err: Error) => {
          if (settled) return;
          settled = true;
          writeStream.destroy();
          req.unpipe();
          reject(err);
        };

        req.on('data', (chunk: Buffer) => {
          receivedBytes += chunk.length;
          if (receivedBytes > expectedBytes) {
            fail(new ChunkedUploadError('حجم قطعه از حد مجاز بیشتر است.', 400));
            return;
          }
          hasher.update(chunk);
        });

        req.on('aborted', () => {
          fail(new ChunkedUploadError('ارتباط در حین دریافت قطعه قطع شد.', 408));
        });

        req.on('error', (err) => {
          fail(err);
        });

        writeStream.on('error', (err) => {
          fail(err);
        });

        writeStream.on('finish', () => {
          if (settled) return;
          settled = true;
          resolve();
        });

        req.pipe(writeStream);
      });

      if (receivedBytes !== expectedBytes) {
        throw new ChunkedUploadError(
          `قطعه ناقص دریافت شد (${receivedBytes} از ${expectedBytes} بایت).`,
          400
        );
      }

      const computedHash = hasher.digest('hex');
      if (normalizedExpectedHash && computedHash !== normalizedExpectedHash) {
        throw new ChunkedUploadError(
          'کنترل صحت داده (SHA-256) قطعه ناموفق بود. لطفاً مجدداً ارسال شود.',
          400
        );
      }

      fs.renameSync(tmpPartPath, finalPartPath);

      // Refresh expiration sliding window
      meta.updatedAt = Date.now();
      meta.expiresAt = meta.updatedAt + UPLOAD_SESSION_TTL_MS;
      this.writeMetaAtomic(meta);

      return {
        index: chunkIndex,
        sizeBytes: receivedBytes,
        sha256: computedHash,
        alreadyExists: false,
      };
    } catch (err) {
      safeUnlinkSingle(tmpPartPath);
      throw err;
    } finally {
      activeChunkLocks.delete(chunkLockKey);
    }
  }

  async assembleUpload(
    uploadId: string,
    userId: number
  ): Promise<{
    meta: ChunkedUploadMeta;
    storageKey: string;
    finalPath: string;
    sizeBytes: number;
    sha256: string;
  }> {
    const meta = this.getOwnedMeta(uploadId, userId);

    if (activeAssemblyLocks.has(meta.uploadId)) {
      throw new ChunkedUploadError('این آپلود در حال نهایی‌سازی است.', 409);
    }
    activeAssemblyLocks.add(meta.uploadId);

    // Pre-verify all chunks exist with exact expected sizes
    const partPaths: string[] = [];
    for (let i = 0; i < meta.totalChunks; i++) {
      const partPath = this.resolvePartPath(meta.uploadId, i, false);
      if (!fs.existsSync(partPath)) {
        activeAssemblyLocks.delete(meta.uploadId);
        throw new ChunkedUploadError(
          `بخشی از فایل (قطعه ${i + 1}) هنوز آپلود نشده است.`,
          400
        );
      }
      const stat = fs.statSync(partPath);
      const expected = this.getExpectedChunkSize(meta, i);
      if (stat.size !== expected) {
        activeAssemblyLocks.delete(meta.uploadId);
        throw new ChunkedUploadError(
          `اندازه قطعه ${i + 1} با مقدار مورد انتظار مطابقت ندارد.`,
          400
        );
      }
      partPaths.push(partPath);
    }

    const storageKey = crypto.randomUUID();
    const finalPath = this.resolveFinalPath(storageKey);
    const assemblingPath = `${finalPath}.assembling`;
    const hasher = crypto.createHash('sha256');
    let totalWritten = 0;

    try {
      const out = fs.createWriteStream(assemblingPath, { flags: 'wx' });

      for (const partPath of partPaths) {
        await new Promise<void>((resolve, reject) => {
          const readStream = fs.createReadStream(partPath);
          readStream.on('data', (chunk: Buffer | string) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalWritten += buf.length;
            hasher.update(buf);
          });
          readStream.on('error', reject);
          readStream.on('end', () => resolve());
          readStream.pipe(out, { end: false });
        });
      }

      await new Promise<void>((resolve, reject) => {
        out.on('error', reject);
        out.on('finish', resolve);
        out.end();
      });

      if (totalWritten !== meta.totalSize) {
        throw new ChunkedUploadError('حجم نهایی فایل با مقدار اولیه مطابقت ندارد.', 400);
      }

      const sha256 = hasher.digest('hex');
      if (meta.expectedSha256 && sha256 !== meta.expectedSha256) {
        throw new ChunkedUploadError(
          'بررسی یکپارچگی کل فایل (SHA-256) ناموفق بود.',
          400
        );
      }

      fs.renameSync(assemblingPath, finalPath);
      return { meta, storageKey, finalPath, sizeBytes: totalWritten, sha256 };
    } catch (err) {
      safeUnlinkSingle(assemblingPath);
      throw err;
    } finally {
      activeAssemblyLocks.delete(meta.uploadId);
    }
  }

  finalizeSessionCleanup(uploadId: string): void {
    this.removeSessionDir(uploadId);
  }

  cancelSession(uploadId: string, userId: number): void {
    const meta = this.getOwnedMeta(uploadId, userId);
    if (activeAssemblyLocks.has(meta.uploadId)) {
      throw new ChunkedUploadError('امکان لغو آپلود در حین نهایی‌سازی وجود ندارد.', 409);
    }
    this.removeSessionDir(meta.uploadId);
  }

  cleanupExpiredSessions(): number {
    let removed = 0;
    try {
      if (!fs.existsSync(this.chunksRoot)) return 0;
      const entries = fs.readdirSync(this.chunksRoot, { withFileTypes: true });
      const now = Date.now();
      for (const entry of entries) {
        if (!entry.isDirectory() || !UUID_REGEX.test(entry.name)) continue;
        if (activeAssemblyLocks.has(entry.name)) continue;
        const metaPath = path.join(this.chunksRoot, entry.name, 'meta.json');
        let shouldDelete = false;
        if (!fs.existsSync(metaPath)) {
          try {
            const stat = fs.statSync(path.join(this.chunksRoot, entry.name));
            shouldDelete = now - stat.mtimeMs > 60 * 60 * 1000;
          } catch {
            shouldDelete = false;
          }
        } else {
          try {
            const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as ChunkedUploadMeta;
            shouldDelete = !meta.expiresAt || now > meta.expiresAt;
          } catch {
            shouldDelete = true;
          }
        }
        if (shouldDelete) {
          this.removeSessionDir(entry.name);
          removed += 1;
        }
      }
    } catch (err) {
      console.error('Failed to clean expired chunk sessions:', err);
    }
    return removed;
  }
}

function safeUnlinkSingle(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignore cleanup errors
  }
}

function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}
