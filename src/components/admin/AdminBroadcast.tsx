import React, { useState } from 'react';
import { Loader2, Megaphone, Send } from 'lucide-react';
import { sendAdminBroadcastApi } from '../../lib/adminApi.ts';
import { formatShortTime } from '../../lib/chatFormat.ts';
import type { AdminBroadcastEvent } from '../../types/admin.ts';

interface AdminBroadcastProps {
  onlineCount: number;
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

interface SentEntry {
  announcement: AdminBroadcastEvent;
  deliveredCount: number;
}

const TONE_OPTIONS: Array<{
  key: 'info' | 'warning' | 'success';
  label: string;
  previewBorder: string;
  previewTitle: string;
}> = [
  {
    key: 'info',
    label: 'اطلاع‌رسانی عمومی',
    previewBorder: 'border-sky-200 dark:border-sky-800/80 bg-sky-50/70 dark:bg-sky-950/30',
    previewTitle: 'text-sky-800 dark:text-sky-300',
  },
  {
    key: 'success',
    label: 'اعلان مثبت / بروزرسانی',
    previewBorder: 'border-emerald-200 dark:border-emerald-800/80 bg-emerald-50/70 dark:bg-emerald-950/30',
    previewTitle: 'text-emerald-800 dark:text-emerald-300',
  },
  {
    key: 'warning',
    label: 'هشدار / نگهداری سرور',
    previewBorder: 'border-amber-200 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/30',
    previewTitle: 'text-amber-800 dark:text-amber-300',
  },
];

export function AdminBroadcast({ onlineCount, onToast }: AdminBroadcastProps) {
  const [title, setTitle] = useState('اطلاعیه مدیریت');
  const [message, setMessage] = useState('');
  const [tone, setTone] = useState<'info' | 'warning' | 'success'>('info');
  const [sending, setSending] = useState(false);
  const [history, setHistory] = useState<SentEntry[]>([]);

  const activeTone = TONE_OPTIONS.find((t) => t.key === tone) || TONE_OPTIONS[0];

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim()) return;
    setSending(true);
    try {
      const res = await sendAdminBroadcastApi({
        title: title.trim() || 'اطلاعیه مدیریت',
        message: message.trim(),
        tone,
      });
      setHistory((prev) => [
        { announcement: res.announcement, deliveredCount: res.deliveredCount },
        ...prev,
      ]);
      setMessage('');
      onToast(
        `اطلاعیه برای ${res.deliveredCount.toLocaleString('fa-IR')} کاربر آنلاین ارسال شد.`,
        'success'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'خطا در ارسال اطلاعیه.', 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          ارسال اطلاعیه لحظه‌ای
        </h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
          این پیام فوراً به‌صورت اعلان زنده برای تمام کاربران آنلاین ({onlineCount.toLocaleString('fa-IR')} نفر) نمایش داده می‌شود
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
        <form
          onSubmit={(e) => void handleSend(e)}
          className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              عنوان اطلاعیه
            </label>
            <input
              type="text"
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: بروزرسانی سامانه"
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              نوع نمایش
            </label>
            <div className="flex flex-wrap gap-2">
              {TONE_OPTIONS.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setTone(opt.key)}
                  className={`px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                    tone === opt.key
                      ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              متن پیام
            </label>
            <textarea
              rows={4}
              maxLength={400}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="پیام خود را برای کاربران آنلاین بنویسید..."
              className="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30 resize-none"
            />
            <div className="mt-1 text-left text-[11px] text-slate-400 tabular-nums">
              {message.length.toLocaleString('fa-IR')} / ۴۰۰
            </div>
          </div>

          <div className="flex items-center justify-end">
            <button
              type="submit"
              disabled={sending || !message.trim()}
              className="px-5 py-2.5 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {sending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>ارسال همگانی لحظه‌ای</span>
            </button>
          </div>
        </form>

        {/* Preview & session history */}
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-3">
              پیش‌نمایش اعلان
            </div>
            <div className={`rounded-xl border p-4 ${activeTone.previewBorder}`}>
              <div className={`text-xs font-semibold flex items-center gap-1.5 ${activeTone.previewTitle}`}>
                <Megaphone className="w-3.5 h-3.5 shrink-0" />
                <span>{title.trim() || 'اطلاعیه مدیریت'}</span>
              </div>
              <p className="mt-1.5 text-xs text-slate-700 dark:text-slate-200 leading-6 break-words">
                {message.trim() || 'متن اطلاعیه شما در اینجا به کاربران آنلاین نمایش داده می‌شود.'}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 text-xs font-semibold text-slate-900 dark:text-slate-100">
              ارسال‌شده در این نشست
            </div>
            {history.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                هنوز اطلاعیه‌ای ارسال نشده است.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {history.map((h) => (
                  <div key={h.announcement.id} className="px-5 py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {h.announcement.title}
                      </span>
                      <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                        {formatShortTime(h.announcement.createdAt)}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                      {h.announcement.message}
                    </p>
                    <div className="text-[10px] text-slate-400 tabular-nums">
                      ارسال‌شده به {h.deliveredCount.toLocaleString('fa-IR')} کاربر آنلاین
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
