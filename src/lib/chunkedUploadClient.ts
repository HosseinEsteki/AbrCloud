export const CHUNKED_THRESHOLD_BYTES = 4 * 1024 * 1024; // 4 MB
export const MAX_CHAT_FILE_BYTES = 1 * 1024 * 1024 * 1024; // 1 GB
export const MAX_DRIVE_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
const DEFAULT_CONCURRENCY = 3;
const MAX_CHUNK_RETRIES = 4;
const PENDING_STORAGE_KEY = 'abr_pending_uploads_v1';
const PENDING_TTL_MS = 23 * 60 * 60 * 1000;

export type ChunkedUploadPhase =
  | 'initializing'
  | 'uploading'
  | 'paused'
  | 'assembling'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface ChunkedUploadProgress {
  uploadId: string | null;
  phase: ChunkedUploadPhase;
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBps: number;
  etaSeconds: number | null;
  completedChunks: number;
  totalChunks: number;
  resumedFromBytes: number;
  error?: string;
}

interface PendingSessionRecord {
  uploadId: string;
  scope: 'chat' | 'drive';
  targetKey: string;
  fingerprint: string;
  createdAt: number;
}

export function chooseAdaptiveChunkSize(totalBytes: number): number {
  if (totalBytes >= 256 * 1024 * 1024) return 8 * 1024 * 1024; // 8 MB
  if (totalBytes >= 64 * 1024 * 1024) return 4 * 1024 * 1024; // 4 MB
  return 2 * 1024 * 1024; // 2 MB
}

function buildFileFingerprint(file: File): string {
  return `${file.name}::${file.size}::${file.lastModified}::${file.type || ''}`;
}

function readPendingSessions(): PendingSessionRecord[] {
  try {
    const raw = localStorage.getItem(PENDING_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter(
      (r): r is PendingSessionRecord =>
        r &&
        typeof r.uploadId === 'string' &&
        typeof r.fingerprint === 'string' &&
        typeof r.targetKey === 'string' &&
        typeof r.createdAt === 'number' &&
        now - r.createdAt < PENDING_TTL_MS
    );
  } catch {
    return [];
  }
}

function writePendingSessions(records: PendingSessionRecord[]): void {
  try {
    localStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(records.slice(-30)));
  } catch {
    // Ignore storage quota errors
  }
}

function findPendingSessionId(
  scope: 'chat' | 'drive',
  targetKey: string,
  fingerprint: string
): string | null {
  const match = readPendingSessions().find(
    (r) => r.scope === scope && r.targetKey === targetKey && r.fingerprint === fingerprint
  );
  return match?.uploadId || null;
}

function savePendingSession(record: PendingSessionRecord): void {
  const filtered = readPendingSessions().filter(
    (r) =>
      !(
        r.scope === record.scope &&
        r.targetKey === record.targetKey &&
        r.fingerprint === record.fingerprint
      )
  );
  filtered.push(record);
  writePendingSessions(filtered);
}

function removePendingSession(uploadId: string): void {
  const filtered = readPendingSessions().filter((r) => r.uploadId !== uploadId);
  writePendingSessions(filtered);
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle?.digest) return null;
    const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(digest);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  } catch {
    return null;
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export interface ChunkedUploadOptions<TResult = unknown> {
  file: File;
  scope: 'chat' | 'drive';
  conversationId?: number;
  replyToId?: number | null;
  body?: string;
  clientTempId?: string;
  parentId?: number | null;
  relativePath?: string;
  concurrency?: number;
  getAuthToken: () => Promise<string | null> | string | null;
  onProgress?: (progress: ChunkedUploadProgress) => void;
  signal?: AbortSignal;
  parseCompleteResponse?: (data: Record<string, unknown>) => TResult;
}

export interface ChunkedUploadController<TResult> {
  promise: Promise<TResult>;
  pause: () => void;
  resume: () => Promise<TResult>;
  cancel: () => Promise<void>;
  getUploadId: () => string | null;
}

function uploadChunkWithXhr(
  url: string,
  buffer: ArrayBuffer,
  token: string | null,
  sha256: string | null,
  signal: AbortSignal,
  onLoadedDelta: (delta: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }
    if (sha256) {
      xhr.setRequestHeader('X-Chunk-SHA256', sha256);
    }

    let lastLoaded = 0;

    const onAbort = () => {
      xhr.abort();
    };
    signal.addEventListener('abort', onAbort, { once: true });

    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
    };

    xhr.upload.onprogress = (event) => {
      if (event.loaded > lastLoaded) {
        onLoadedDelta(event.loaded - lastLoaded);
        lastLoaded = event.loaded;
      }
    };

    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) {
        if (buffer.byteLength > lastLoaded) {
          onLoadedDelta(buffer.byteLength - lastLoaded);
        }
        resolve();
        return;
      }
      let msg = 'خطا در ارسال قطعه فایل.';
      try {
        const parsed = JSON.parse(xhr.responseText || '{}');
        if (parsed.error) msg = String(parsed.error);
      } catch {
        // Ignore parse error
      }
      const err = new Error(msg) as Error & { status?: number; retryAfterMs?: number };
      err.status = xhr.status;
      const retryAfter = xhr.getResponseHeader('Retry-After');
      if (retryAfter) {
        const sec = Number(retryAfter);
        if (Number.isFinite(sec) && sec > 0) err.retryAfterMs = sec * 1000;
      }
      reject(err);
    };

    xhr.onerror = () => {
      cleanup();
      if (lastLoaded > 0) onLoadedDelta(-lastLoaded);
      const err = new Error('خطای شبکه هنگام ارسال قطعه فایل.') as Error & { status?: number };
      err.status = 0;
      reject(err);
    };

    xhr.onabort = () => {
      cleanup();
      if (lastLoaded > 0) onLoadedDelta(-lastLoaded);
      reject(new DOMException('Aborted', 'AbortError'));
    };

    xhr.send(buffer);
  });
}

export function createResumableUpload<TResult = Record<string, unknown>>(
  options: ChunkedUploadOptions<TResult>
): ChunkedUploadController<TResult> {
  const { file, scope, onProgress } = options;
  const targetKey =
    scope === 'chat'
      ? `conv:${options.conversationId ?? 0}`
      : `folder:${options.parentId ?? 'root'}:${options.relativePath ?? ''}`;
  const fingerprint = buildFileFingerprint(file);
  const concurrency = Math.max(1, Math.min(4, options.concurrency ?? DEFAULT_CONCURRENCY));

  let uploadId: string | null = null;
  let chunkSize = chooseAdaptiveChunkSize(file.size);
  let totalChunks = Math.max(1, Math.ceil(file.size / chunkSize));
  let isPaused = false;
  let isCancelled = false;
  let activeAbort = new AbortController();
  let completedChunksSet = new Set<number>();
  let resumedFromBytes = 0;

  if (options.signal) {
    if (options.signal.aborted) {
      isCancelled = true;
      activeAbort.abort();
    } else {
      options.signal.addEventListener(
        'abort',
        () => {
          isCancelled = true;
          activeAbort.abort();
        },
        { once: true }
      );
    }
  }

  const buildHeaders = async (json = false): Promise<Headers> => {
    const headers = new Headers();
    headers.set('X-Requested-With', 'XMLHttpRequest');
    const token = await options.getAuthToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (json) headers.set('Content-Type', 'application/json');
    return headers;
  };

  const emit = (
    phase: ChunkedUploadPhase,
    loadedBytes: number,
    speedBps: number,
    error?: string
  ) => {
    const clamped = Math.max(0, Math.min(file.size, loadedBytes));
    const percent =
      file.size > 0
        ? Math.min(
            phase === 'completed' ? 100 : 99,
            Math.round((clamped / file.size) * 100)
          )
        : 100;
    const remaining = Math.max(0, file.size - clamped);
    const etaSeconds =
      phase === 'uploading' && speedBps > 1024 ? Math.ceil(remaining / speedBps) : null;
    onProgress?.({
      uploadId,
      phase,
      loadedBytes: clamped,
      totalBytes: file.size,
      percent,
      speedBps,
      etaSeconds,
      completedChunks: completedChunksSet.size,
      totalChunks,
      resumedFromBytes,
      error,
    });
  };

  const ensureSession = async (): Promise<void> => {
    const existingId = uploadId || findPendingSessionId(scope, targetKey, fingerprint);
    if (existingId) {
      try {
        const res = await fetch(`/api/uploads/${encodeURIComponent(existingId)}`, {
          method: 'GET',
          headers: await buildHeaders(false),
          credentials: 'include',
          signal: activeAbort.signal,
        });
        if (res.ok) {
          const data = (await res.json()) as {
            uploadId: string;
            chunkSize: number;
            totalChunks: number;
            totalSize: number;
            uploadedChunks: number[];
            uploadedBytes: number;
          };
          if (data.totalSize === file.size) {
            uploadId = data.uploadId;
            chunkSize = data.chunkSize;
            totalChunks = data.totalChunks;
            completedChunksSet = new Set(data.uploadedChunks || []);
            resumedFromBytes = data.uploadedBytes || 0;
            return;
          }
        } else if (res.status === 404) {
          removePendingSession(existingId);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw err;
        // Proceed to initialize fresh session only if unreachable isn't fatal
      }
    }

    const res = await fetch('/api/uploads/init', {
      method: 'POST',
      headers: await buildHeaders(true),
      credentials: 'include',
      signal: activeAbort.signal,
      body: JSON.stringify({
        scope,
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        chunkSize,
        conversationId: options.conversationId,
        replyToId: options.replyToId ?? null,
        body: options.body ?? '',
        parentId: options.parentId ?? null,
        relativePath: options.relativePath ?? null,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'خطا در شروع آپلود فایل.');
    }
    uploadId = String(data.uploadId);
    chunkSize = Number(data.chunkSize);
    totalChunks = Number(data.totalChunks);
    completedChunksSet = new Set();
    resumedFromBytes = 0;

    savePendingSession({
      uploadId,
      scope,
      targetKey,
      fingerprint,
      createdAt: Date.now(),
    });
  };

  const run = async (): Promise<TResult> => {
    isPaused = false;
    activeAbort = new AbortController();

    try {
      emit('initializing', resumedFromBytes, 0);
      await ensureSession();

      if (!uploadId) throw new Error('شناسه نشست آپلود دریافت نشد.');

      const pendingIndices: number[] = [];
      let baseLoadedBytes = 0;
      for (let i = 0; i < totalChunks; i++) {
        const start = i * chunkSize;
        const end = Math.min(file.size, start + chunkSize);
        if (completedChunksSet.has(i)) {
          baseLoadedBytes += end - start;
        } else {
          pendingIndices.push(i);
        }
      }

      let inFlightBytes = 0;
      let lastSampleTime = performance.now();
      let lastSampleBytes = baseLoadedBytes;
      let smoothedSpeed = 0;

      const reportTransfer = (delta: number) => {
        inFlightBytes = Math.max(0, inFlightBytes + delta);
        const currentTotal = baseLoadedBytes + inFlightBytes;
        const now = performance.now();
        const elapsedSec = (now - lastSampleTime) / 1000;
        if (elapsedSec >= 0.25) {
          const instant = Math.max(0, (currentTotal - lastSampleBytes) / elapsedSec);
          smoothedSpeed =
            smoothedSpeed === 0 ? instant : smoothedSpeed * 0.65 + instant * 0.35;
          lastSampleTime = now;
          lastSampleBytes = currentTotal;
          emit('uploading', currentTotal, smoothedSpeed);
        } else {
          emit('uploading', currentTotal, smoothedSpeed);
        }
      };

      emit('uploading', baseLoadedBytes, 0);

      let cursor = 0;
      const uploadWorker = async (): Promise<void> => {
        while (cursor < pendingIndices.length) {
          if (isPaused || isCancelled || activeAbort.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          const idx = pendingIndices[cursor++];
          const start = idx * chunkSize;
          const end = Math.min(file.size, start + chunkSize);
          const chunkBuffer = await file.slice(start, end).arrayBuffer();
          const chunkSha256 = await computeSha256Hex(chunkBuffer);
          const chunkUrl = `/api/uploads/${encodeURIComponent(uploadId!)}/chunks/${idx}`;

          let attempt = 0;
          let success = false;
          while (!success) {
            if (isPaused || isCancelled || activeAbort.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            let chunkReported = 0;
            try {
              const token = await options.getAuthToken();
              await uploadChunkWithXhr(
                chunkUrl,
                chunkBuffer,
                token,
                chunkSha256,
                activeAbort.signal,
                (delta) => {
                  chunkReported += delta;
                  reportTransfer(delta);
                }
              );
              // Move chunk bytes from in-flight to confirmed base
              inFlightBytes = Math.max(0, inFlightBytes - chunkReported);
              baseLoadedBytes += end - start;
              completedChunksSet.add(idx);
              emit('uploading', baseLoadedBytes + inFlightBytes, smoothedSpeed);
              success = true;
            } catch (err) {
              inFlightBytes = Math.max(0, inFlightBytes - chunkReported);
              const abortErr = (err as Error)?.name === 'AbortError';
              if (abortErr || isPaused || isCancelled) {
                throw new DOMException('Aborted', 'AbortError');
              }
              const status = (err as { status?: number })?.status ?? 0;
              const retryable = status === 0 || isRetryableStatus(status);
              if (!retryable || attempt >= MAX_CHUNK_RETRIES) {
                throw err;
              }
              const customDelay = (err as { retryAfterMs?: number })?.retryAfterMs;
              const backoff =
                customDelay ??
                Math.min(12000, 600 * Math.pow(2, attempt) + Math.floor(Math.random() * 250));
              attempt += 1;
              await sleep(backoff, activeAbort.signal);
            }
          }
        }
      };

      const workers = Array.from(
        { length: Math.min(concurrency, Math.max(1, pendingIndices.length)) },
        () => uploadWorker()
      );
      await Promise.all(workers);

      emit('assembling', file.size, 0);

      const completeRes = await fetch(
        `/api/uploads/${encodeURIComponent(uploadId)}/complete`,
        {
          method: 'POST',
          headers: await buildHeaders(true),
          credentials: 'include',
          signal: activeAbort.signal,
          body: JSON.stringify(
            scope === 'chat'
              ? {
                  body: options.body ?? '',
                  ...(options.clientTempId ? { clientTempId: options.clientTempId } : {}),
                }
              : {}
          ),
        }
      );
      const completeData = (await completeRes.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (!completeRes.ok) {
        throw new Error(String(completeData.error || 'خطا در نهایی‌سازی فایل روی سرور.'));
      }

      removePendingSession(uploadId);
      emit('completed', file.size, 0);
      return options.parseCompleteResponse
        ? options.parseCompleteResponse(completeData)
        : (completeData as TResult);
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        if (isCancelled) {
          emit('cancelled', 0, 0);
        } else if (isPaused) {
          const confirmedBytes = Math.min(
            file.size,
            Array.from(completedChunksSet).reduce((sum, idx) => {
              const start = idx * chunkSize;
              const end = Math.min(file.size, start + chunkSize);
              return sum + Math.max(0, end - start);
            }, 0)
          );
          emit('paused', confirmedBytes, 0);
        }
        throw err;
      }
      const message = err instanceof Error ? err.message : 'آپلود فایل ناموفق بود.';
      emit('error', resumedFromBytes, 0, message);
      throw err;
    }
  };

  const pause = () => {
    if (isCancelled) return;
    isPaused = true;
    activeAbort.abort();
  };

  const cancel = async () => {
    isCancelled = true;
    isPaused = false;
    activeAbort.abort();
    if (uploadId) {
      const idToCancel = uploadId;
      removePendingSession(idToCancel);
      uploadId = null;
      try {
        await fetch(`/api/uploads/${encodeURIComponent(idToCancel)}`, {
          method: 'DELETE',
          headers: await buildHeaders(false),
          credentials: 'include',
        });
      } catch {
        // Ignore network errors during cancel
      }
    }
    emit('cancelled', 0, 0);
  };

  const initialPromise = run();

  return {
    promise: initialPromise,
    pause,
    resume: () => run(),
    cancel,
    getUploadId: () => uploadId,
  };
}
