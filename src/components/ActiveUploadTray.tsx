import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import type { ChunkedUploadProgress } from '../lib/chunkedUploadClient.ts';
import {
  formatEta,
  formatFileSize,
  formatTransferSpeed,
} from '../lib/chatFormat.ts';

export interface ActiveChatUploadItem {
  localId: string;
  filename: string;
  conversationTitle: string;
  progress: ChunkedUploadProgress;
}

interface ActiveUploadTrayProps {
  items: ActiveChatUploadItem[];
  onPause: (localId: string) => void;
  onResume: (localId: string) => void;
  onCancel: (localId: string) => void;
  onDismiss: (localId: string) => void;
}

export function ActiveUploadTray({
  items,
  onPause,
  onResume,
  onCancel,
  onDismiss,
}: ActiveUploadTrayProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (items.length === 0) return null;

  const activeCount = items.filter(
    (i) =>
      i.progress.phase === 'initializing' ||
      i.progress.phase === 'uploading' ||
      i.progress.phase === 'assembling'
  ).length;
  const pausedCount = items.filter((i) => i.progress.phase === 'paused').length;

  const headerTitle =
    activeCount > 0
      ? `در حال آپلود ${activeCount.toLocaleString('fa-IR')} فایل...`
      : pausedCount > 0
        ? `${pausedCount.toLocaleString('fa-IR')} آپلود متوقف شده`
        : 'وضعیت انتقال فایل‌ها';

  return (
    <div className="fixed bottom-4 right-4 z-40 w-[min(92vw,340px)] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden">
      <div className="px-4 py-2.5 bg-slate-900 dark:bg-slate-800 text-white flex items-center justify-between gap-2">
        <div className="text-xs font-semibold truncate">{headerTitle}</div>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="p-1 rounded-lg hover:bg-white/10 cursor-pointer shrink-0"
          aria-label="باز یا بسته کردن پنل آپلود"
        >
          {collapsed ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </button>
      </div>

      {!collapsed && (
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {items.map((item) => {
            const { progress } = item;
            const isWorking =
              progress.phase === 'initializing' || progress.phase === 'uploading';
            const isAssembling = progress.phase === 'assembling';
            const isPaused = progress.phase === 'paused';
            const isDone = progress.phase === 'completed';
            const isError = progress.phase === 'error';
            const isCancelled = progress.phase === 'cancelled';

            const etaText = formatEta(progress.etaSeconds);
            const resumedNote =
              progress.resumedFromBytes > 0 && isWorking
                ? `ادامه از ${formatFileSize(progress.resumedFromBytes)}`
                : null;

            return (
              <div key={item.localId} className="px-4 py-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.filename}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {item.conversationTitle}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {isWorking && (
                      <button
                        type="button"
                        onClick={() => onPause(item.localId)}
                        title="توقف موقت"
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-amber-600 cursor-pointer"
                      >
                        <Pause className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {isPaused && (
                      <button
                        type="button"
                        onClick={() => onResume(item.localId)}
                        title="ادامه آپلود"
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-sky-600 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {isError && (
                      <button
                        type="button"
                        onClick={() => onResume(item.localId)}
                        title="تلاش مجدد"
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-sky-600 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {!isDone && !isCancelled && !isAssembling && (
                      <button
                        type="button"
                        onClick={() => onCancel(item.localId)}
                        title="لغو آپلود"
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(isDone || isCancelled || isError) && (
                      <button
                        type="button"
                        onClick={() => onDismiss(item.localId)}
                        title="بستن"
                        className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                {!isCancelled && (
                  <div className="space-y-1">
                    <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-200 ${
                          isError
                            ? 'bg-red-500'
                            : isDone
                              ? 'bg-emerald-500'
                              : isPaused
                                ? 'bg-amber-500'
                                : 'bg-sky-600'
                        }`}
                        style={{ width: `${progress.percent}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[10.5px] tabular-nums text-slate-500 dark:text-slate-400">
                      <span className="flex items-center gap-1 min-w-0 truncate">
                        {isAssembling ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin text-sky-600 shrink-0" />
                            <span>در حال ادغام و بررسی سلامت فایل...</span>
                          </>
                        ) : isDone ? (
                          <>
                            <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                            <span className="text-emerald-600 dark:text-emerald-400">
                              ارسال شد · {formatFileSize(progress.totalBytes)}
                            </span>
                          </>
                        ) : isError ? (
                          <>
                            <AlertCircle className="w-3 h-3 text-red-600 shrink-0" />
                            <span className="text-red-600 dark:text-red-400 truncate">
                              {progress.error || 'خطا در آپلود'}
                            </span>
                          </>
                        ) : isPaused ? (
                          <span className="text-amber-600 dark:text-amber-400">
                            متوقف شده · {formatFileSize(progress.loadedBytes)} از{' '}
                            {formatFileSize(progress.totalBytes)}
                          </span>
                        ) : (
                          <span>
                            {formatFileSize(progress.loadedBytes)} از{' '}
                            {formatFileSize(progress.totalBytes)}
                          </span>
                        )}
                      </span>
                      <span className="font-medium text-slate-700 dark:text-slate-300 shrink-0">
                        {progress.percent.toLocaleString('fa-IR')}%
                      </span>
                    </div>

                    {isWorking && (
                      <div className="flex items-center justify-between gap-2 text-[10.5px] tabular-nums text-slate-400">
                        <span>
                          {progress.speedBps > 0
                            ? formatTransferSpeed(progress.speedBps)
                            : 'در حال محاسبه...'}
                          {progress.totalChunks > 1
                            ? ` · بخش ${progress.completedChunks.toLocaleString('fa-IR')}/${progress.totalChunks.toLocaleString('fa-IR')}`
                            : ''}
                        </span>
                        <span className="truncate">{resumedNote || etaText}</span>
                      </div>
                    )}
                  </div>
                )}

                {isCancelled && (
                  <p className="text-[11px] text-slate-400">آپلود لغو شد.</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
