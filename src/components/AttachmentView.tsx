import React, { useEffect, useState } from 'react';
import { Download, FileText, Loader2 } from 'lucide-react';
import {
  createAttachmentStreamUrl,
  downloadAttachment,
  fetchAttachmentBlob,
} from '../lib/chatApi.ts';
import { formatFileSize } from '../lib/chatFormat.ts';

const blobUrlCache = new Map<number, string>();
const streamUrlCache = new Map<number, { url: string; expiresAtMs: number }>();
const MAX_CACHE = 80;

export function clearAttachmentBlobCache() {
  for (const url of blobUrlCache.values()) {
    URL.revokeObjectURL(url);
  }
  blobUrlCache.clear();
  streamUrlCache.clear();
}

export function primeAttachmentBlobCache(messageId: number, blobUrl: string) {
  if (messageId <= 0 || !blobUrl) return;
  if (blobUrlCache.has(messageId)) return;
  if (blobUrlCache.size >= MAX_CACHE) {
    const oldestKey = blobUrlCache.keys().next().value;
    if (oldestKey !== undefined) {
      const oldUrl = blobUrlCache.get(oldestKey);
      if (oldUrl && oldUrl !== blobUrl) URL.revokeObjectURL(oldUrl);
      blobUrlCache.delete(oldestKey);
    }
  }
  blobUrlCache.set(messageId, blobUrl);
}

function getCachedOrFetchImage(messageId: number): Promise<string> {
  const cached = blobUrlCache.get(messageId);
  if (cached) return Promise.resolve(cached);
  return fetchAttachmentBlob(messageId, false).then((blob) => {
    const url = URL.createObjectURL(blob);
    if (blobUrlCache.size >= MAX_CACHE) {
      const oldestKey = blobUrlCache.keys().next().value;
      if (oldestKey !== undefined) {
        const oldUrl = blobUrlCache.get(oldestKey);
        if (oldUrl) URL.revokeObjectURL(oldUrl);
        blobUrlCache.delete(oldestKey);
      }
    }
    blobUrlCache.set(messageId, url);
    return url;
  });
}

function getCachedOrFetchStreamUrl(messageId: number): Promise<string> {
  const cached = streamUrlCache.get(messageId);
  if (cached && cached.expiresAtMs - Date.now() > 60_000) {
    return Promise.resolve(cached.url);
  }
  return createAttachmentStreamUrl(messageId, false).then((res) => {
    const expiresAtMs = Date.parse(res.expiresAt) || Date.now() + 5 * 60_000;
    streamUrlCache.set(messageId, { url: res.url, expiresAtMs });
    return res.url;
  });
}

interface AttachmentViewProps {
  messageId: number;
  name: string;
  mime: string | null;
  size: number | null;
  isMine: boolean;
  localPreviewUrl?: string | null;
  localStatus?: 'sending' | 'sent' | 'failed';
  localUploadProgress?: number | null;
  onPreviewImage?: (url: string, name: string, messageId: number) => void;
}

export function AttachmentView({
  messageId,
  name,
  mime,
  size,
  isMine,
  localPreviewUrl,
  localStatus,
  localUploadProgress,
  onPreviewImage,
}: AttachmentViewProps) {
  const normalizedMime = (mime || '').toLowerCase();
  const isImage =
    normalizedMime.startsWith('image/') && normalizedMime !== 'image/svg+xml';
  const isVideo = normalizedMime.startsWith('video/');
  const isAudio = normalizedMime.startsWith('audio/');
  const isInlineMedia = isImage || isVideo || isAudio;
  const isPending = localStatus === 'sending' || localStatus === 'failed' || messageId <= 0;

  const initialCached =
    localPreviewUrl ||
    (isImage
      ? blobUrlCache.get(messageId) || null
      : streamUrlCache.get(messageId)?.url || null);

  const [mediaUrl, setMediaUrl] = useState<string | null>(initialCached);
  const [loading, setLoading] = useState(isInlineMedia && !initialCached && !isPending);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (localPreviewUrl) {
      setMediaUrl(localPreviewUrl);
      setLoading(false);
      return;
    }
    if (!isInlineMedia || messageId <= 0) return;
    let active = true;
    const loader = isImage
      ? getCachedOrFetchImage(messageId)
      : getCachedOrFetchStreamUrl(messageId);
    loader
      .then((url) => {
        if (active) {
          setMediaUrl(url);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isImage, isInlineMedia, localPreviewUrl, messageId]);

  const handleDownload = async () => {
    if (downloading || isPending) return;
    setDownloading(true);
    try {
      await downloadAttachment(messageId, name);
    } catch {
      // Ignore failed download error here; user can retry
    } finally {
      setDownloading(false);
    }
  };

  const progressOverlay =
    localStatus === 'sending' &&
    typeof localUploadProgress === 'number' &&
    localUploadProgress >= 0 &&
    localUploadProgress < 100 ? (
      <div className="mt-1.5 w-full">
        <div className="h-1.5 w-full rounded-full bg-black/20 overflow-hidden">
          <div
            className="h-full rounded-full bg-white transition-all duration-150"
            style={{ width: `${Math.max(4, Math.min(100, localUploadProgress))}%` }}
          />
        </div>
      </div>
    ) : null;

  if (isImage) {
    return (
      <div className="mb-1.5 overflow-hidden rounded-xl max-w-xs sm:max-w-sm relative">
        {loading || !mediaUrl ? (
          <div className="w-56 h-36 bg-slate-200/60 dark:bg-slate-800/60 flex items-center justify-center rounded-xl">
            <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onPreviewImage?.(mediaUrl, name, messageId)}
            className="block w-full cursor-pointer focus:outline-none relative"
          >
            <img
              src={mediaUrl}
              alt={name}
              className="w-full max-h-72 object-cover rounded-xl"
            />
            {localStatus === 'sending' && (
              <div className="absolute inset-0 bg-black/20 flex items-center justify-center rounded-xl px-4">
                {typeof localUploadProgress === 'number' ? (
                  <div className="px-2.5 py-1 rounded-full bg-black/60 text-white text-[11px] font-medium tabular-nums">
                    {Math.round(localUploadProgress).toLocaleString('fa-IR')}٪
                  </div>
                ) : (
                  <div className="w-8 h-8 rounded-full bg-black/50 flex items-center justify-center">
                    <Loader2 className="w-4 h-4 text-white animate-spin" />
                  </div>
                )}
              </div>
            )}
          </button>
        )}
      </div>
    );
  }

  if (isVideo) {
    return (
      <div className="mb-1.5 overflow-hidden rounded-xl max-w-xs sm:max-w-sm relative">
        {loading || !mediaUrl ? (
          <div className="w-64 h-36 bg-slate-200/60 dark:bg-slate-800/60 flex items-center justify-center rounded-xl">
            <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
          </div>
        ) : (
          <>
            <video
              src={mediaUrl}
              controls
              preload="metadata"
              className="w-full max-h-72 rounded-xl bg-black"
            />
            {progressOverlay}
          </>
        )}
      </div>
    );
  }

  if (isAudio) {
    return (
      <div className="mb-1.5 w-64 max-w-full">
        {loading || !mediaUrl ? (
          <div className="h-10 rounded-xl bg-slate-200/60 dark:bg-slate-800/60 flex items-center justify-center">
            <Loader2 className="w-4 h-4 animate-spin text-slate-400" />
          </div>
        ) : (
          <>
            <audio src={mediaUrl} controls className="w-full h-10" />
            {progressOverlay}
          </>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={handleDownload}
      disabled={isPending}
      className={`mb-1.5 w-full min-w-[210px] max-w-xs p-2.5 rounded-xl flex items-center gap-3 text-right transition-colors ${
        isPending ? 'cursor-default' : 'cursor-pointer'
      } ${
        isMine
          ? 'bg-sky-700/40 hover:bg-sky-700/60 text-white'
          : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100'
      }`}
    >
      <div
        className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
          isMine ? 'bg-white/20 text-white' : 'bg-sky-600 text-white'
        }`}
      >
        {downloading || localStatus === 'sending' ? (
          <Loader2 className="w-4.5 h-4.5 animate-spin" />
        ) : (
          <FileText className="w-4.5 h-4.5" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs font-medium truncate">{name}</div>
        <div
          className={`text-[11px] tabular-nums mt-0.5 ${
            isMine ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {localStatus === 'sending' && typeof localUploadProgress === 'number'
            ? `${Math.round(localUploadProgress).toLocaleString('fa-IR')}٪ · ${formatFileSize(size)}`
            : formatFileSize(size)}
        </div>
        {progressOverlay}
      </div>
      {!isPending && <Download className="w-4 h-4 shrink-0 opacity-80" />}
    </button>
  );
}
