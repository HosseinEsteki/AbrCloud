import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  HardDrive,
  LayoutDashboard,
  Megaphone,
  Menu,
  MessageSquareText,
  MessagesSquare,
  Moon,
  Shield,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { Avatar } from '../Avatar.tsx';
import { fetchAdminOverviewApi } from '../../lib/adminApi.ts';
import { AdminOverview } from './AdminOverview.tsx';
import { AdminUsers } from './AdminUsers.tsx';
import { AdminConversations } from './AdminConversations.tsx';
import { AdminMessages } from './AdminMessages.tsx';
import { AdminStorage } from './AdminStorage.tsx';
import { AdminBroadcast } from './AdminBroadcast.tsx';
import type { AdminOverviewResponse, AdminSection } from '../../types/admin.ts';
import type { UserProfile } from '../../types/drive.ts';

interface AdminPanelProps {
  profile: UserProfile;
  darkMode: boolean;
  onToggleDark: () => void;
  onExit: () => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

const NAV_ITEMS: Array<{
  key: AdminSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'overview', label: 'نمای کلی', icon: LayoutDashboard },
  { key: 'users', label: 'کاربران', icon: Users },
  { key: 'conversations', label: 'گفتگوها و کانال‌ها', icon: MessagesSquare },
  { key: 'messages', label: 'نظارت بر پیام‌ها', icon: MessageSquareText },
  { key: 'storage', label: 'فایل‌ها و فضا', icon: HardDrive },
  { key: 'broadcast', label: 'اطلاعیه همگانی', icon: Megaphone },
];

export function AdminPanel({
  profile,
  darkMode,
  onToggleDark,
  onExit,
  onToast,
}: AdminPanelProps) {
  const [section, setSection] = useState<AdminSection>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [messagesConvFilter, setMessagesConvFilter] = useState<number | null>(null);

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const data = await fetchAdminOverviewApi();
      setOverview(data);
    } catch (err) {
      setOverviewError(
        err instanceof Error ? err.message : 'خطا در بارگذاری اطلاعات پنل مدیریت.'
      );
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleNavigate = (
    next: AdminSection,
    opts?: { conversationId?: number }
  ) => {
    if (opts?.conversationId !== undefined) {
      setMessagesConvFilter(opts.conversationId);
    } else if (next !== 'messages') {
      setMessagesConvFilter(null);
    }
    setSection(next);
    setMobileNavOpen(false);
  };

  const activeLabel = NAV_ITEMS.find((i) => i.key === section)?.label || 'نمای کلی';

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800">
      {/* Brand */}
      <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-sky-600 text-white flex items-center justify-center shrink-0">
            <Shield className="w-4 h-4" />
          </div>
          <span className="text-sm font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
            مدیریت ابر
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="بستن منو"
          className="lg:hidden w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = section === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => handleNavigate(item.key)}
              className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-medium flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Footer user & return */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
        <div className="px-2.5 py-2 flex items-center gap-2.5">
          <Avatar
            name={profile.displayName || profile.username || 'م'}
            color={profile.avatarColor}
            size="sm"
            isOnline
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {profile.displayName || profile.username}
            </div>
            <div
              dir="ltr"
              className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-code truncate text-right"
            >
              @{profile.username || 'admin'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onExit}
          className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
        >
          <ArrowRight className="w-3.5 h-3.5" />
          <span>بازگشت به پیام‌رسان</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="h-dvh w-screen overflow-hidden flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 h-full">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/45"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 max-w-[82vw] h-full z-10 shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col h-full">
        {/* Top Header */}
        <header className="h-16 px-4 sm:px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="باز کردن منو"
              className="lg:hidden w-9 h-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 dark:text-slate-400 flex items-center gap-2 whitespace-nowrap truncate">
              <span className="hidden sm:inline">پنل مدیریت</span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-700">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {activeLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleDark}
              aria-label={darkMode ? 'حالت روشن' : 'حالت تاریک'}
              className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Scrollable Workspace Viewport */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="max-w-[1320px] mx-auto">
            {section === 'overview' && (
              <AdminOverview
                data={overview}
                loading={overviewLoading}
                error={overviewError}
                onRefresh={() => void loadOverview()}
                onNavigate={handleNavigate}
              />
            )}

            {section === 'users' && (
              <AdminUsers
                currentUserId={profile.id}
                onToast={onToast}
                onDataChanged={() => void loadOverview()}
              />
            )}

            {section === 'conversations' && (
              <AdminConversations
                onToast={onToast}
                onInspectMessages={(convId) =>
                  handleNavigate('messages', { conversationId: convId })
                }
                onDataChanged={() => void loadOverview()}
              />
            )}

            {section === 'messages' && (
              <AdminMessages
                initialConversationId={messagesConvFilter}
                onClearConversationFilter={() => setMessagesConvFilter(null)}
                onToast={onToast}
                onDataChanged={() => void loadOverview()}
              />
            )}

            {section === 'storage' && (
              <AdminStorage
                onToast={onToast}
                onDataChanged={() => void loadOverview()}
              />
            )}

            {section === 'broadcast' && (
              <AdminBroadcast
                onlineCount={overview?.kpis.onlineNow || 0}
                onToast={onToast}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
