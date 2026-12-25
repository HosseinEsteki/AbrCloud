import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  KeyRound,
  Pencil,
  Search,
  Trash2,
  UserPlus,
  WifiOff,
  X,
} from 'lucide-react';
import { Avatar } from '../Avatar.tsx';
import {
  createAdminUserApi,
  deleteAdminUserApi,
  disconnectAdminUserApi,
  downloadAdminCsv,
  fetchAdminUsersApi,
  resetAdminUserPasswordApi,
  updateAdminUserApi,
} from '../../lib/adminApi.ts';
import { formatBytes, formatShortDate } from '../../utils/format.ts';
import { formatLastSeen } from '../../lib/chatFormat.ts';
import {
  ConfirmActionModal,
  CreateUserModal,
  EditUserModal,
  ResetUserPasswordModal,
} from './AdminModals.tsx';
import type { AdminUserItem } from '../../types/admin.ts';

interface AdminUsersProps {
  currentUserId: number;
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
  onDataChanged: () => void;
}

const PAGE_SIZE = 15;

export function AdminUsers({
  currentUserId,
  onToast,
  onDataChanged,
}: AdminUsersProps) {
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'admin' | 'user'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'online' | 'offline'>('all');
  const [sort, setSort] = useState('newest');
  const [exporting, setExporting] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserItem | null>(null);
  const [resettingUser, setResettingUser] = useState<AdminUserItem | null>(null);
  const [deletingUser, setDeletingUser] = useState<AdminUserItem | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 240);
    return () => clearTimeout(timer);
  }, [search]);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminUsersApi({
        search: debouncedSearch,
        role: roleFilter,
        status: statusFilter,
        sort,
        page,
        limit: PAGE_SIZE,
      });
      setUsers(res.users);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در دریافت کاربران.');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, page, roleFilter, sort, statusFilter]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleExport = async () => {
    setExporting(true);
    try {
      await downloadAdminCsv('users');
      onToast('فایل CSV کاربران آماده شد.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'خطا در دریافت خروجی.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleDisconnect = async (u: AdminUserItem) => {
    try {
      const res = await disconnectAdminUserApi(u.id);
      onToast(
        res.disconnected > 0
          ? `اتصال زنده ${u.displayName} قطع شد.`
          : 'این کاربر در حال حاضر نشست فعال نداشت.',
        'info'
      );
      await loadUsers();
      onDataChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'خطا در قطع نشست.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            مدیریت کاربران
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            مجموع {total.toLocaleString('fa-IR')} حساب کاربری · مدیریت نقش، سهمیه فضا و امنیت
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            <span>خروجی CSV</span>
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="px-3.5 py-2 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>افزودن کاربر</span>
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جستجو بر اساس نام، نام کاربری یا ایمیل..."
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
              { key: 'all', label: 'همه نقش‌ها' },
              { key: 'admin', label: 'مدیران' },
              { key: 'user', label: 'کاربران' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setRoleFilter(item.key as 'all' | 'admin' | 'user');
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  roleFilter === item.key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'all' | 'online' | 'offline');
              setPage(1);
            }}
            aria-label="فیلتر وضعیت"
            className="h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          >
            <option value="all">همه وضعیت‌ها</option>
            <option value="online">فقط آنلاین</option>
            <option value="offline">آفلاین</option>
          </select>

          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            aria-label="مرتب‌سازی"
            className="h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          >
            <option value="newest">جدیدترین</option>
            <option value="oldest">قدیمی‌ترین</option>
            <option value="messages">بیشترین پیام</option>
            <option value="storage">بیشترین مصرف فضا</option>
            <option value="quota">بالاترین سهمیه</option>
            <option value="name">حروف الفبا</option>
          </select>
        </div>

        {/* Data Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">کاربر</th>
                <th className="py-3 px-4">نقش و ورود</th>
                <th className="py-3 px-4">وضعیت</th>
                <th className="py-3 px-4">فعالیت</th>
                <th className="py-3 px-4">مصرف فضا / سهمیه</th>
                <th className="py-3 px-4">تاریخ عضویت</th>
                <th className="py-3 px-4 text-left">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {loading && users.length === 0 ? (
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
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-14 px-4 text-center text-slate-400">
                    کاربری با این مشخصات یافت نشد.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const usedTotal = u.usedDriveBytes + u.usedAttachmentBytes;
                  const usedPct =
                    u.storageQuotaBytes > 0
                      ? Math.min(100, Math.round((usedTotal / u.storageQuotaBytes) * 100))
                      : 0;
                  const isSelf = u.id === currentUserId;

                  return (
                    <tr
                      key={u.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5 min-w-[180px]">
                          <Avatar
                            name={u.displayName}
                            color={u.avatarColor}
                            size="sm"
                            isOnline={u.isOnline}
                          />
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                              {u.displayName}
                              {isSelf && (
                                <span className="mr-1.5 text-[10px] font-normal text-sky-600 dark:text-sky-400">
                                  (شما)
                                </span>
                              )}
                            </div>
                            <div
                              dir="ltr"
                              className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-code truncate text-right"
                            >
                              {u.username ? `@${u.username}` : u.email}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={
                            u.role === 'admin'
                              ? 'font-semibold text-sky-700 dark:text-sky-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }
                        >
                          {u.role === 'admin' ? 'مدیر' : 'کاربر'}
                        </span>
                        <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {u.authProvider === 'google' ? 'گوگل' : 'رمز عبور'}
                        </span>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap">
                        <div
                          className={
                            u.isOnline
                              ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                              : 'text-slate-500 dark:text-slate-400'
                          }
                        >
                          {formatLastSeen(u.lastSeenAt, u.isOnline)}
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap tabular-nums text-slate-600 dark:text-slate-300">
                        {u.messageCount.toLocaleString('fa-IR')} پیام
                        <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                        {u.conversationCount.toLocaleString('fa-IR')} گفتگو
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap min-w-[160px]">
                        <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                          <span className="text-slate-700 dark:text-slate-200">
                            {formatBytes(usedTotal)}
                          </span>
                          <span className="text-slate-400">
                            از {formatBytes(u.storageQuotaBytes)}
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              usedPct >= 90
                                ? 'bg-red-500'
                                : usedPct >= 70
                                  ? 'bg-amber-500'
                                  : 'bg-sky-600'
                            }`}
                            style={{ width: `${usedPct}%` }}
                          />
                        </div>
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap tabular-nums text-slate-500 dark:text-slate-400">
                        {formatShortDate(u.createdAt)}
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setEditingUser(u)}
                            title="ویرایش کاربر و سهمیه"
                            aria-label="ویرایش کاربر"
                            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          {u.authProvider === 'password' && (
                            <button
                              type="button"
                              onClick={() => setResettingUser(u)}
                              title="بازنشانی رمز عبور"
                              aria-label="بازنشانی رمز عبور"
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/30 transition-colors cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {u.isOnline && !isSelf && (
                            <button
                              type="button"
                              onClick={() => void handleDisconnect(u)}
                              title="قطع نشست آنلاین"
                              aria-label="قطع نشست آنلاین"
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors cursor-pointer"
                            >
                              <WifiOff className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => setDeletingUser(u)}
                              title="حذف کاربر"
                              aria-label="حذف کاربر"
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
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

      {createOpen && (
        <CreateUserModal
          onClose={() => setCreateOpen(false)}
          onSubmit={async (payload) => {
            await createAdminUserApi(payload);
            onToast('کاربر جدید با موفقیت ایجاد شد.', 'success');
            await loadUsers();
            onDataChanged();
          }}
        />
      )}

      {editingUser && (
        <EditUserModal
          user={editingUser}
          isSelf={editingUser.id === currentUserId}
          onClose={() => setEditingUser(null)}
          onSubmit={async (payload) => {
            await updateAdminUserApi(editingUser.id, payload);
            onToast('اطلاعات کاربر بروزرسانی شد.', 'success');
            await loadUsers();
            onDataChanged();
          }}
        />
      )}

      {resettingUser && (
        <ResetUserPasswordModal
          user={resettingUser}
          onClose={() => setResettingUser(null)}
          onSubmit={async (newPassword) => {
            await resetAdminUserPasswordApi(resettingUser.id, newPassword);
            onToast('رمز عبور جدید ثبت و نشست‌های قبلی منقضی شدند.', 'success');
          }}
        />
      )}

      {deletingUser && (
        <ConfirmActionModal
          title="حذف کامل حساب کاربری"
          description={`آیا از حذف حساب «${deletingUser.displayName}» اطمینان دارید؟ تمامی فایل‌های درایو، پیام‌ها و عضویت‌های این کاربر به‌صورت دائمی حذف خواهند شد.`}
          confirmLabel="حذف دائمی کاربر"
          onClose={() => setDeletingUser(null)}
          onConfirm={async () => {
            const res = await deleteAdminUserApi(deletingUser.id);
            onToast(
              `کاربر حذف شد (${res.removedFilesCount.toLocaleString('fa-IR')} فایل پاک‌سازی شد).`,
              'info'
            );
            await loadUsers();
            onDataChanged();
          }}
        />
      )}
    </div>
  );
}
