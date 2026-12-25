import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  Link2Off,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  cleanupOrphanFilesApi,
  deleteAdminStorageFileApi,
  fetchAdminStorageFilesApi,
  revokeAdminDriveShareApi,
} from '../../lib/adminApi.ts';
import { formatBytes, formatShortDate } from '../../utils/format.ts';
import { ConfirmActionModal } from './AdminModals.tsx';
import type { AdminDiskStats, AdminStorageFileItem } from '../../types/admin.ts';

interface AdminStorageProps {
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
  onDataChanged: () => void;
}

const PAGE_SIZE = 20;

export function AdminStorage({ onToast, onDataChanged }: AdminStorageProps) {
  const [files, setFiles] = useState<AdminStorageFileItem[]>([]);
  const [disk, setDisk] = useState<AdminDiskStats | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [source, setSource] = useState<'all' | 'drive' | 'chat'>('all');
  const [category, setCategory] = useState('all');
  const [sharedOnly, setSharedOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [deletingFile, setDeletingFile] = useState<AdminStorageFileItem | null>(null);
  const [confirmCleanup, setConfirmCleanup] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 240);
    return () => clearTimeout(timer);
  }, [search]);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminStorageFilesApi({
        source,
        category,
        sharedOnly,
        search: debouncedSearch,
        page,
        limit: PAGE_SIZE,
      });
      setFiles(res.files);
      setTotal(res.total);
      setDisk(res.disk);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در بارگذاری فایل‌ها.');
    } finally {
      setLoading(false);
    }
  }, [category, debouncedSearch, page, sharedOnly, source]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleRevokeShare = async (file: AdminStorageFileItem) => {
    try {
      await revokeAdminDriveShareApi(file.id);
      onToast(`لینک اشتراک‌گذاری «${file.name}» لغو شد.`, 'success');
      await loadFiles();
      onDataChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'خطا در لغو اشتراک.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            مدیریت فایل‌ها و فضای سرور
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            بررسی یکپارچه فایل‌های درایو، پیوست‌های پیام‌رسان و پاک‌سازی فایل‌های بدون ارجاع
          </p>
        </div>

        <button
          type="button"
          disabled={!disk || disk.orphanFilesCount === 0}
          onClick={() => setConfirmCleanup(true)}
          className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-45"
        >
          <Eraser className="w-3.5 h-3.5" />
          <span>
            پاک‌سازی فایل‌های اضافی
            {disk && disk.orphanFilesCount > 0
              ? ` (${disk.orphanFilesCount.toLocaleString('fa-IR')})`
              : ''}
          </span>
        </button>
      </div>

      {/* Disk health strip */}
      {disk && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="text-xs text-slate-500 dark:text-slate-400">کل حجم روی دیسک</div>
            <div className="mt-1.5 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {formatBytes(disk.totalBytes)}
            </div>
            <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
              {disk.totalFiles.toLocaleString('fa-IR')} فایل در پوشه uploads
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="text-xs text-slate-500 dark:text-slate-400">فایل‌های ثبت‌شده در پایگاه‌داده</div>
            <div className="mt-1.5 text-xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {disk.trackedFiles.toLocaleString('fa-IR')} فایل
            </div>
            <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
              {total.toLocaleString('fa-IR')} مورد مطابق فیلتر فعلی
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="text-xs text-slate-500 dark:text-slate-400">فایل‌های اضافی (بدون ارجاع)</div>
            <div
              className={`mt-1.5 text-xl font-bold tabular-nums ${
                disk.orphanFilesCount > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {disk.orphanFilesCount > 0
                ? `${disk.orphanFilesCount.toLocaleString('fa-IR')} فایل (${formatBytes(disk.orphanBytes)})`
                : 'بدون فایل اضافی'}
            </div>
            <div className="mt-1 text-[11px] text-slate-400">
              فایل‌های جدیدتر از ۵ دقیقه برای ایمنی حذف نمی‌شوند
            </div>
          </div>
        </div>
      )}

      {/* Explorer */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="جستجوی نام فایل، مالک یا گفتگو..."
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
              { key: 'all', label: 'همه منابع' },
              { key: 'drive', label: 'درایو' },
              { key: 'chat', label: 'پیوست‌های چت' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setSource(item.key as 'all' | 'drive' | 'chat');
                  if (item.key === 'chat') setSharedOnly(false);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  source === item.key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <select
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
            aria-label="فیلتر نوع فایل"
            className="h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          >
            <option value="all">همه فرمت‌ها</option>
            <option value="images">تصاویر</option>
            <option value="media">ویدیو و صدا</option>
            <option value="documents">اسناد و متن</option>
            <option value="other">سایر</option>
          </select>

          {source !== 'chat' && (
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={sharedOnly}
                onChange={(e) => {
                  setSharedOnly(e.target.checked);
                  setPage(1);
                }}
                className="w-3.5 h-3.5 accent-sky-600 rounded"
              />
              <span>فقط اشتراک‌گذاری‌شده</span>
            </label>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">نام فایل</th>
                <th className="py-3 px-4">منبع</th>
                <th className="py-3 px-4">مالک / ارسال‌کننده</th>
                <th className="py-3 px-4">حجم</th>
                <th className="py-3 px-4">وضعیت</th>
                <th className="py-3 px-4">تاریخ ثبت</th>
                <th className="py-3 px-4 text-left">عملیات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {loading && files.length === 0 ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="h-12">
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
              ) : files.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-14 px-4 text-center text-slate-400">
                    فایلی با این فیلترها وجود ندارد.
                  </td>
                </tr>
              ) : (
                files.map((f) => (
                  <tr
                    key={`${f.source}:${f.id}`}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4 max-w-[260px]">
                      <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {f.name}
                      </div>
                      <div
                        dir="ltr"
                        className="text-[11px] text-slate-400 font-mono-code truncate text-right"
                      >
                        {f.mimeType || 'application/octet-stream'}
                      </div>
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300">
                      {f.source === 'drive'
                        ? 'درایو ابری'
                        : f.conversationTitle || 'پیوست گفتگو'}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="text-slate-800 dark:text-slate-200">{f.ownerName}</div>
                      {f.ownerUsername && (
                        <div
                          dir="ltr"
                          className="text-[11px] text-slate-400 font-mono-code text-right"
                        >
                          @{f.ownerUsername}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap tabular-nums text-slate-700 dark:text-slate-200">
                      {formatBytes(f.sizeBytes)}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap text-slate-500 dark:text-slate-400">
                      {f.source === 'drive' ? (
                        f.isTrashed ? (
                          'سطل زباله'
                        ) : f.isShared ? (
                          <span className="text-sky-600 dark:text-sky-400 font-medium">
                            لینک عمومی فعال
                          </span>
                        ) : (
                          'خصوصی'
                        )
                      ) : (
                        'فعال'
                      )}
                    </td>

                    <td className="py-3 px-4 whitespace-nowrap tabular-nums text-slate-500 dark:text-slate-400">
                      {formatShortDate(f.createdAt)}
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex items-center justify-end gap-1">
                        {f.source === 'drive' && f.isShared && (
                          <button
                            type="button"
                            onClick={() => void handleRevokeShare(f)}
                            title="لغو لینک اشتراک‌گذاری"
                            aria-label="لغو لینک اشتراک‌گذاری"
                            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:text-amber-600 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors cursor-pointer"
                          >
                            <Link2Off className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDeletingFile(f)}
                          title="حذف فایل از سرور"
                          aria-label="حذف فایل"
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

      {deletingFile && (
        <ConfirmActionModal
          title="حذف فایل از سرور"
          description={`آیا از حذف دائمی فایل «${deletingFile.name}» به حجم ${formatBytes(deletingFile.sizeBytes)} اطمینان دارید؟`}
          confirmLabel="حذف فایل"
          onClose={() => setDeletingFile(null)}
          onConfirm={async () => {
            await deleteAdminStorageFileApi(deletingFile.source, deletingFile.id);
            onToast('فایل با موفقیت از سرور حذف شد.', 'success');
            await loadFiles();
            onDataChanged();
          }}
        />
      )}

      {confirmCleanup && disk && (
        <ConfirmActionModal
          title="پاک‌سازی فایل‌های اضافی"
          description={`آیا می‌خواهید ${disk.orphanFilesCount.toLocaleString('fa-IR')} فایل بدون ارجاع (${formatBytes(disk.orphanBytes)}) از دیسک سرور حذف شوند؟ این عمل فقط فایل‌هایی را پاک می‌کند که در پایگاه‌داده هیچ رکوردی ندارند.`}
          confirmLabel="شروع پاک‌سازی"
          danger={false}
          onClose={() => setConfirmCleanup(false)}
          onConfirm={async () => {
            const res = await cleanupOrphanFilesApi();
            onToast(
              `${res.removedCount.toLocaleString('fa-IR')} فایل اضافی پاک‌سازی شد (${formatBytes(res.freedBytes)} آزاد شد).`,
              'success'
            );
            await loadFiles();
            onDataChanged();
          }}
        />
      )}
    </div>
  );
}
