import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  MessageSquareText,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Avatar } from '../Avatar.tsx';
import {
  deleteAdminConversationApi,
  downloadAdminCsv,
  fetchAdminConversationsApi,
  updateAdminConversationApi,
} from '../../lib/adminApi.ts';
import { formatBytes, formatShortDate } from '../../utils/format.ts';
import { ConfirmActionModal, EditConversationAdminModal } from './AdminModals.tsx';
import type { AdminConversationItem } from '../../types/admin.ts';

interface AdminConversationsProps {
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
  onInspectMessages: (conversationId: number) => void;
  onDataChanged: () => void;
}

const PAGE_SIZE = 15;

const TYPE_LABEL: Record<string, string> = {
  direct: 'شخصی',
  group: 'گروه',
  channel: 'کانال',
};

export function AdminConversations({
  onToast,
  onInspectMessages,
  onDataChanged,
}: AdminConversationsProps) {
  const [conversations, setConversations] = useState<AdminConversationItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'direct' | 'group' | 'channel'>('all');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | 'public' | 'private'>('all');
  const [exporting, setExporting] = useState(false);

  const [editingConv, setEditingConv] = useState<AdminConversationItem | null>(null);
  const [deletingConv, setDeletingConv] = useState<AdminConversationItem | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 240);
    return () => clearTimeout(timer);
  }, [search]);

  const loadConversations = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminConversationsApi({
        search: debouncedSearch,
        type: typeFilter,
        visibility: visibilityFilter,
        page,
        limit: PAGE_SIZE,
      });
      setConversations(res.conversations);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت گفتگوها.');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, page, typeFilter, visibilityFilter]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleExport = async () => {
    setExporting(true);
    try {
      await downloadAdminCsv('conversations');
      onToast('فایل CSV گفتگوها آماده شد.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'خطا در دریافت خروجی.', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            گفتگوها، گروه‌ها و کانال‌ها
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            مجموع {total.toLocaleString('fa-IR')} گفتگو · ویرایش اطلاعات، بررسی پیام‌ها و مدیریت دسترسی عمومی
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleExport()}
          disabled={exporting}
          className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
        >
          <Download className="w-3.5 h-3.5" />
          <span>خروجی CSV</span>
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جستجو بر اساس عنوان، آیدی یا توضیحات..."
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

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {[
              { key: 'all', label: 'همه' },
              { key: 'group', label: 'گروه‌ها' },
              { key: 'channel', label: 'کانال‌ها' },
              { key: 'direct', label: 'شخصی' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setTypeFilter(item.key as 'all' | 'direct' | 'group' | 'channel');
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  typeFilter === item.key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <select
            value={visibilityFilter}
            onChange={(e) => {
              setVisibilityFilter(e.target.value as 'all' | 'public' | 'private');
              setPage(1);
            }}
            aria-label="فیلتر دسترسی"
            className="h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          >
            <option value="all">عمومی و خصوصی</option>
            <option value="public">فقط عمومی</option>
            <option value="private">فقط خصوصی</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">گفتگو</th>
                <th className="py-3 px-4">نوع و دسترسی</th>
                <th className="py-3 px-4">سازنده</th>
                <th className="py-3 px-4">آمار</th>
                <th className="py-3 px-4">پیوست‌ها</th>
                <th className="py-3 px-4">آخرین فعالیت</th>
                <th className="py-3 px-4 text-left">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {loading && conversations.length === 0 ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="h-14">
                    <td colSpan={7} className="px-4">
                      <div className="h-4 rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : error ? (
                <tr>
                  <td colSpan={7} className="py-12 px-4 text-center text-red-600 dark:text-red-400">
                    {error}
                  </td>
                </tr>
              ) : conversations.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-14 px-4 text-center text-slate-400">
                    گفتگویی با این شرایط پیدا نشد.
                  </td>
                </tr>
              ) : (
                conversations.map((conv) => (
                  <tr
                    key={conv.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5 min-w-[200px]">
                        <Avatar
                          name={conv.title}
                          color={conv.avatarColor}
                          size="sm"
                          type={conv.type}
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {conv.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono-code">
                            #{conv.id}
                            {conv.handle ? ` · @${conv.handle}` : ''}
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap text-slate-700 dark:text-slate-300">
                      <span>{TYPE_LABEL[conv.type] || conv.type}</span>
                      <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                      <span
                        className={
                          conv.isPublic
                            ? 'text-sky-600 dark:text-sky-400 font-medium'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {conv.isPublic ? 'عمومی' : 'خصوصی'}
                      </span>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300">
                      {conv.creatorName || '—'}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300">
                      {conv.memberCount.toLocaleString('fa-IR')} عضو
                      <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                      {conv.messageCount.toLocaleString('fa-IR')} پیام
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap tabular-nums text-slate-500 dark:text-slate-400">
                      {conv.attachmentCount > 0
                        ? `${conv.attachmentCount.toLocaleString('fa-IR')} فایل (${formatBytes(conv.attachmentBytes)})`
                        : '—'}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap tabular-nums text-slate-500 dark:text-slate-400">
                      {formatShortDate(conv.lastMessageAt || conv.createdAt)}
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onInspectMessages(conv.id)}
                          title="بررسی پیام‌های این گفتگو"
                          aria-label="بررسی پیام‌ها"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/30 transition-colors cursor-pointer"
                        >
                          <MessageSquareText className="w-3.5 h-3.5" />
                        </button>
                        {conv.type !== 'direct' && (
                          <button
                            type="button"
                            onClick={() => setEditingConv(conv)}
                            title="ویرایش مشخصات"
                            aria-label="ویرایش مشخصات"
                            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDeletingConv(conv)}
                          title="حذف گفتگو"
                          aria-label="حذف گفتگو"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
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

      {editingConv && (
        <EditConversationAdminModal
          conversation={editingConv}
          onClose={() => setEditingConv(null)}
          onSubmit={async (patch) => {
            await updateAdminConversationApi(editingConv.id, patch);
            onToast('مشخصات گفتگو ذخیره شد.', 'success');
            await loadConversations();
            onDataChanged();
          }}
        />
      )}

      {deletingConv && (
        <ConfirmActionModal
          title="حذف کامل گفتگو"
          description={`آیا از حذف «${deletingConv.title}» اطمینان دارید؟ تمامی ${deletingConv.messageCount.toLocaleString('fa-IR')} پیام و فایل‌های پیوست آن برای همه اعضا حذف خواهد شد.`}
          confirmLabel="حذف دائمی گفتگو"
          onClose={() => setDeletingConv(null)}
          onConfirm={async () => {
            const res = await deleteAdminConversationApi(deletingConv.id);
            onToast(
              `گفتگو حذف شد (${res.removedFilesCount.toLocaleString('fa-IR')} فایل پیوست پاک شد).`,
              'info'
            );
            await loadConversations();
            onDataChanged();
          }}
        />
      )}
    </div>
  );
}
