import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Paperclip,
  Pin,
  PinOff,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from '../Avatar.tsx';
import {
  deleteAdminMessageApi,
  fetchAdminMessagesApi,
  toggleAdminPinMessageApi,
} from '../../lib/adminApi.ts';
import { formatBytes, formatPersianDate } from '../../utils/format.ts';
import { ConfirmActionModal } from './AdminModals.tsx';
import type { AdminMessageItem } from '../../types/admin.ts';

interface AdminMessagesProps {
  initialConversationId?: number | null;
  onClearConversationFilter: () => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
  onDataChanged: () => void;
}

const PAGE_SIZE = 20;

export function AdminMessages({
  initialConversationId,
  onClearConversationFilter,
  onToast,
  onDataChanged,
}: AdminMessagesProps) {
  const [messages, setMessages] = useState<AdminMessageItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [hasAttachment, setHasAttachment] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [deletingMsg, setDeletingMsg] = useState<AdminMessageItem | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 240);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [initialConversationId]);

  const loadMessages = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminMessagesApi({
        search: debouncedSearch,
        conversationId: initialConversationId || undefined,
        hasAttachment,
        isPinned,
        includeDeleted,
        page,
        limit: PAGE_SIZE,
      });
      setMessages(res.messages);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت پیام‌ها.');
    } finally {
      setLoading(false);
    }
  }, [
    debouncedSearch,
    hasAttachment,
    includeDeleted,
    initialConversationId,
    isPinned,
    page,
  ]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleTogglePin = async (msg: AdminMessageItem) => {
    try {
      await toggleAdminPinMessageApi(msg.id, !msg.isPinned);
      onToast(msg.isPinned ? 'سنجاق پیام برداشته شد.' : 'پیام سنجاق شد.', 'success');
      await loadMessages();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'خطا در تغییر وضعیت سنجاق.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            نظارت بر پیام‌ها
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            مجموع {total.toLocaleString('fa-IR')} پیام · جستجو، سنجاق و حذف آنی پیام‌های نامناسب
          </p>
        </div>

        {initialConversationId && (
          <button
            type="button"
            onClick={onClearConversationFilter}
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/30 text-sky-700 dark:text-sky-300 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <span>فیلتر گفتگو #{initialConversationId}</span>
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جستجو در متن پیام، نام فایل پیوست یا فرستنده..."
              className="w-full h-9 pr-9 pl-8 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="پاک کردن جستجو"
                className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setHasAttachment((v) => !v);
              setPage(1);
            }}
            className={`px-3 py-2 text-[11px] font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
              hasAttachment
                ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Paperclip className="w-3.5 h-3.5" />
            <span>دارای پیوست</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setIsPinned((v) => !v);
              setPage(1);
            }}
            className={`px-3 py-2 text-[11px] font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
              isPinned
                ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
            <span>سنجاق‌شده</span>
          </button>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={includeDeleted}
              onChange={(e) => {
                setIncludeDeleted(e.target.checked);
                setPage(1);
              }}
              className="w-3.5 h-3.5 accent-sky-600 rounded"
            />
            <span>نمایش حذف‌شده‌ها</span>
          </label>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">فرستنده</th>
                <th className="py-3 px-4">گفتگو</th>
                <th className="py-3 px-4">متن / پیوست</th>
                <th className="py-3 px-4">زمان ارسال</th>
                <th className="py-3 px-4 text-left">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {loading && messages.length === 0 ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i} className="h-14">
                    <td colSpan={5} className="px-4">
                      <div className="h-4 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : error ? (
                <tr>
                  <td colSpan={5} className="py-12 px-4 text-center text-red-600 dark:text-red-400">
                    {error}
                  </td>
                </tr>
              ) : messages.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-14 px-4 text-center text-slate-400">
                    پیامی با این فیلترها یافت نشد.
                  </td>
                </tr>
              ) : (
                messages.map((msg) => (
                  <tr
                    key={msg.id}
                    className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors ${
                      msg.isDeleted ? 'opacity-55' : ''
                    }`}
                  >
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-2.5">
                        <Avatar
                          name={msg.senderName}
                          color={msg.senderAvatarColor}
                          size="xs"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {msg.senderName}
                          </div>
                          <div
                            dir="ltr"
                            className="text-[11px] text-slate-400 font-mono-code text-right"
                          >
                            {msg.senderUsername ? `@${msg.senderUsername}` : `#${msg.senderId}`}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="text-slate-800 dark:text-slate-200 max-w-[160px] truncate">
                        {msg.conversationTitle}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono-code">
                        #{msg.conversationId}
                      </div>
                    </td>

                    <td className="py-3 px-4 max-w-[420px]">
                      {msg.isDeleted ? (
                        <span className="italic text-slate-400">پیام حذف شده است</span>
                      ) : (
                        <div className="space-y-1">
                          {msg.body && (
                            <p className="text-slate-800 dark:text-slate-200 line-clamp-2 leading-5 break-words">
                              {msg.body}
                            </p>
                          )}
                          {msg.hasAttachment && (
                            <div className="text-[11px] text-sky-600 dark:text-sky-400 flex items-center gap-1.5">
                              <Paperclip className="w-3 h-3 shrink-0" />
                              <span className="truncate">{msg.attachmentName}</span>
                              {msg.attachmentSize !== null && (
                                <span className="text-slate-400 tabular-nums shrink-0">
                                  ({formatBytes(msg.attachmentSize)})
                                </span>
                              )}
                            </div>
                          )}
                          {(msg.isPinned || msg.isEdited) && (
                            <div className="text-[10px] text-slate-400">
                              {msg.isPinned && 'سنجاق‌شده'}
                              {msg.isPinned && msg.isEdited && ' · '}
                              {msg.isEdited && 'ویرایش‌شده'}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap tabular-nums text-slate-500 dark:text-slate-400">
                      {formatPersianDate(msg.createdAt)}
                    </td>

                    <td className="py-3 px-4">
                      {!msg.isDeleted && (
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => void handleTogglePin(msg)}
                            title={msg.isPinned ? 'برداشتن سنجاق' : 'سنجاق پیام'}
                            aria-label={msg.isPinned ? 'برداشتن سنجاق' : 'سنجاق پیام'}
                            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/30 transition-colors cursor-pointer"
                          >
                            {msg.isPinned ? (
                              <PinOff className="w-3.5 h-3.5" />
                            ) : (
                              <Pin className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingMsg(msg)}
                            title="حذف پیام"
                            aria-label="حذف پیام"
                            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="tabular-nums">
            صفحه {page.toLocaleString('fa-IR')} از {totalPages.toLocaleString('fa-IR')}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <ChevronRight className="w-3.5 h-3.5" />
              <span>قبلی</span>
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer disabled:opacity-40"
            >
              <span>بعدی</span>
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {deletingMsg && (
        <ConfirmActionModal
          title="حذف پیام"
          description={`آیا از حذف این پیام از گفتگوی «${deletingMsg.conversationTitle}» اطمینان دارید؟ متن و فایل پیوست آن بلافاصله برای تمامی اعضا حذف می‌شود.`}
          confirmLabel="حذف پیام"
          onClose={() => setDeletingMsg(null)}
          onConfirm={async () => {
            await deleteAdminMessageApi(deletingMsg.id);
            onToast('پیام با موفقیت حذف شد.', 'success');
            await loadMessages();
            onDataChanged();
          }}
        />
      )}
    </div>
  );
}
