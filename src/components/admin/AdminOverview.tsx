import React, { useState } from 'react';
import { RefreshCw, ArrowLeft } from 'lucide-react';
import { Avatar } from '../Avatar.tsx';
import { formatBytes, formatShortDate } from '../../utils/format.ts';
import type { AdminOverviewResponse, AdminSection } from '../../types/admin.ts';

interface AdminOverviewProps {
  data: AdminOverviewResponse | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onNavigate: (section: AdminSection, opts?: { conversationId?: number }) => void;
}

const CONV_TYPE_LABEL: Record<string, string> = {
  direct: 'شخصی',
  group: 'گروه',
  channel: 'کانال',
};

export function AdminOverview({
  data,
  loading,
  error,
  onRefresh,
  onNavigate,
}: AdminOverviewProps) {
  const [chartMetric, setChartMetric] = useState<'messages' | 'users'>('messages');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-28 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
          <div className="xl:col-span-2 h-80 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
          <div className="h-80 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse" />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-8 text-center">
        <p className="text-sm font-medium text-red-600 dark:text-red-400">{error}</p>
        <button
          type="button"
          onClick={onRefresh}
          className="mt-4 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity cursor-pointer"
        >
          تلاش مجدد
        </button>
      </div>
    );
  }

  if (!data) return null;

  const { kpis, dailyActivity, storageByCategory, topConversations, recentUsers, disk } = data;
  const totalUsedBytes = kpis.usedDriveBytes + kpis.usedAttachmentBytes;
  const catTotal =
    storageByCategory.images +
    storageByCategory.media +
    storageByCategory.documents +
    storageByCategory.other;

  const maxBar = Math.max(
    1,
    ...dailyActivity.map((d) => (chartMetric === 'messages' ? d.messages : d.users))
  );

  const storageCategories = [
    { key: 'images', label: 'تصاویر', bytes: storageByCategory.images, color: 'bg-sky-600' },
    { key: 'media', label: 'ویدیو و صدا', bytes: storageByCategory.media, color: 'bg-indigo-600' },
    { key: 'documents', label: 'اسناد و متن', bytes: storageByCategory.documents, color: 'bg-emerald-600' },
    { key: 'other', label: 'سایر فایل‌ها', bytes: storageByCategory.other, color: 'bg-slate-400' },
  ];

  const kpiCards = [
    {
      label: 'کل کاربران',
      value: kpis.totalUsers.toLocaleString('fa-IR'),
      meta: `${kpis.onlineNow.toLocaleString('fa-IR')} آنلاین · ${kpis.activeLast24h.toLocaleString('fa-IR')} فعال ۲۴ ساعت گذشته`,
      onClick: () => onNavigate('users'),
    },
    {
      label: 'پیام‌های ثبت‌شده',
      value: kpis.totalMessages.toLocaleString('fa-IR'),
      meta: `${kpis.messagesToday.toLocaleString('fa-IR')} امروز · ${kpis.messages7d.toLocaleString('fa-IR')} هفت روز اخیر`,
      onClick: () => onNavigate('messages'),
    },
    {
      label: 'گفتگوها، گروه‌ها و کانال‌ها',
      value: kpis.totalConversations.toLocaleString('fa-IR'),
      meta: `${kpis.groupCount.toLocaleString('fa-IR')} گروه · ${kpis.channelCount.toLocaleString('fa-IR')} کانال · ${kpis.publicCount.toLocaleString('fa-IR')} عمومی`,
      onClick: () => onNavigate('conversations'),
    },
    {
      label: 'فضای مصرف‌شده',
      value: formatBytes(totalUsedBytes),
      meta: `${disk.totalFiles.toLocaleString('fa-IR')} فایل روی سرور${disk.orphanFilesCount > 0 ? ` · ${disk.orphanFilesCount.toLocaleString('fa-IR')} فایل اضافی` : ''}`,
      onClick: () => onNavigate('storage'),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            نمای کلی سامانه
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            آمار زنده کاربران، گفتگوها، پیام‌ها و وضعیت ذخیره‌سازی سرور
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>بروزرسانی آمار</span>
        </button>
      </div>

      {/* 4-column KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpiCards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={card.onClick}
            className="group text-right p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
          >
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {card.label}
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums">
              {card.value}
            </div>
            <div className="mt-2.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {card.meta}
            </div>
          </button>
        ))}
      </div>

      {/* Main Analytics Split */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-stretch">
        {/* 14-day Activity Chart */}
        <section className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                روند فعالیت ۱۴ روز گذشته
              </h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {chartMetric === 'messages'
                  ? 'تعداد پیام‌های ارسال‌شده در هر روز'
                  : 'تعداد کاربران ثبت‌نام‌شده در هر روز'}
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setChartMetric('messages')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  chartMetric === 'messages'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                پیام‌ها
              </button>
              <button
                type="button"
                onClick={() => setChartMetric('users')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  chartMetric === 'users'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                کاربران جدید
              </button>
            </div>
          </div>

          <div className="mt-6 flex-1 min-h-[210px] flex flex-col justify-end">
            <div className="h-44 flex items-end gap-1.5 sm:gap-2.5 border-b border-slate-200 dark:border-slate-800 pb-0.5">
              {dailyActivity.map((day, idx) => {
                const value = chartMetric === 'messages' ? day.messages : day.users;
                const heightPct = value > 0 ? Math.max(8, Math.round((value / maxBar) * 100)) : 2;
                const isHovered = hoveredIdx === idx;
                return (
                  <div
                    key={day.date}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    className="relative flex-1 h-full flex flex-col items-center justify-end group"
                  >
                    {isHovered && (
                      <div className="absolute -top-9 z-10 px-2 py-1 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-medium tabular-nums whitespace-nowrap shadow-md pointer-events-none">
                        {day.label}: {value.toLocaleString('fa-IR')}
                      </div>
                    )}
                    <div
                      className={`w-full rounded-t-md transition-colors duration-150 ${
                        value === 0
                          ? 'bg-slate-100 dark:bg-slate-800'
                          : isHovered
                            ? 'bg-sky-700 dark:bg-sky-400'
                            : 'bg-sky-600 dark:bg-sky-500'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
              <span>{dailyActivity[0]?.label}</span>
              <span>{dailyActivity[Math.floor(dailyActivity.length / 2)]?.label}</span>
              <span>امروز</span>
            </div>
          </div>
        </section>

        {/* Storage Distribution */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                توزیع فضای ذخیره‌سازی
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('storage')}
                className="text-xs text-sky-600 dark:text-sky-400 hover:underline flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span>مدیریت</span>
                <ArrowLeft className="w-3 h-3" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              درایو: {formatBytes(kpis.usedDriveBytes)} · پیوست‌ها: {formatBytes(kpis.usedAttachmentBytes)}
            </p>

            {/* Stacked bar */}
            <div className="mt-5 h-3 w-full rounded-full overflow-hidden bg-slate-100 dark:bg-slate-800 flex">
              {catTotal > 0 ? (
                storageCategories.map((c) => {
                  const pct = (c.bytes / catTotal) * 100;
                  if (pct <= 0) return null;
                  return (
                    <div
                      key={c.key}
                      className={`${c.color} h-full`}
                      style={{ width: `${Math.max(2, pct)}%` }}
                      title={`${c.label}: ${formatBytes(c.bytes)}`}
                    />
                  );
                })
              ) : (
                <div className="w-full h-full bg-slate-200 dark:bg-slate-800" />
              )}
            </div>

            <div className="mt-5 divide-y divide-slate-100 dark:divide-slate-800">
              {storageCategories.map((c) => {
                const pct = catTotal > 0 ? Math.round((c.bytes / catTotal) * 100) : 0;
                return (
                  <div
                    key={c.key}
                    className="py-2.5 flex items-center justify-between text-xs"
                  >
                    <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                      <span className={`w-2.5 h-2.5 rounded-sm ${c.color}`} />
                      <span>{c.label}</span>
                    </div>
                    <div className="tabular-nums text-slate-500 dark:text-slate-400">
                      {formatBytes(c.bytes)} · {pct.toLocaleString('fa-IR')}٪
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="text-slate-500 dark:text-slate-400">فایل‌های دیسک سرور</span>
            <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
              {formatBytes(disk.totalBytes)} ({disk.totalFiles.toLocaleString('fa-IR')} فایل)
            </span>
          </div>
        </section>
      </div>

      {/* Bottom Split: Top Conversations & Recent Users */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              پرفعالیت‌ترین گفتگوها
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('conversations')}
              className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer whitespace-nowrap"
            >
              مشاهده همه
            </button>
          </div>

          {topConversations.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              هنوز گفتگویی ثبت نشده است.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {topConversations.map((conv) => (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onNavigate('messages', { conversationId: conv.id })}
                  className="w-full px-6 py-3 flex items-center justify-between gap-4 text-right hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar
                      name={conv.title}
                      color={conv.avatarColor}
                      size="sm"
                      type={conv.type as 'direct' | 'group' | 'channel'}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {conv.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {CONV_TYPE_LABEL[conv.type] || conv.type}
                        {' · '}
                        {conv.isPublic ? 'عمومی' : 'خصوصی'}
                        {conv.handle ? ` · @${conv.handle}` : ''}
                      </div>
                    </div>
                  </div>
                  <div className="text-left shrink-0 tabular-nums">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {conv.messageCount.toLocaleString('fa-IR')} پیام
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {conv.memberCount.toLocaleString('fa-IR')} عضو
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              جدیدترین کاربران
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('users')}
              className="text-xs text-sky-600 dark:text-sky-400 hover:underline cursor-pointer whitespace-nowrap"
            >
              مدیریت کاربران
            </button>
          </div>

          {recentUsers.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              هنوز کاربری ثبت نشده است.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {recentUsers.map((u) => (
                <div
                  key={u.id}
                  className="px-6 py-3 flex items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar
                      name={u.displayName}
                      color={u.avatarColor}
                      size="sm"
                      isOnline={u.isOnline}
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {u.displayName}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {u.username ? `@${u.username}` : 'حساب گوگل'}
                        {' · '}
                        {u.role === 'admin' ? 'مدیر سیستم' : 'کاربر'}
                      </div>
                    </div>
                  </div>
                  <div className="text-left shrink-0 tabular-nums">
                    <div
                      className={`text-[11px] font-medium ${
                        u.isOnline
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {u.isOnline ? 'آنلاین' : 'آفلاین'}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {formatShortDate(u.createdAt)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
