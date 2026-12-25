import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Copy,
  Globe,
  Info,
  KeyRound,
  LogIn,
  LogOut,
  Megaphone,
  Menu,
  MessageCirclePlus,
  MessageSquare,
  Moon,
  PenSquare,
  Pin,
  PinOff,
  Search,
  Send,
  Shield,
  Sun,
  UserCircle2,
  Users,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import {
  ContextMenu,
  useLongPress,
  type ContextMenuEntry,
} from './ContextMenu.tsx';
import { formatConversationTime } from '../lib/chatFormat.ts';
import type { ConversationFilter, ConversationSummary } from '../types/chat.ts';
import type { UserProfile } from '../types/drive.ts';

interface ChatSidebarProps {
  profile: UserProfile;
  conversations: ConversationSummary[];
  discoverResults: ConversationSummary[];
  discoverLoading: boolean;
  activeConversationId: number | null;
  filter: ConversationFilter;
  searchQuery: string;
  onlineUserIds: Set<number>;
  typingByConv: Record<number, string[]>;
  darkMode: boolean;
  pinnedConvIds?: Set<number>;
  mutedConvIds?: Set<number>;
  onToggleDark: () => void;
  onFilterChange: (next: ConversationFilter) => void;
  onSearchChange: (q: string) => void;
  onSelectConversation: (conv: ConversationSummary) => void;
  onOpenNewDirect: () => void;
  onOpenCreateGroup: () => void;
  onOpenCreateChannel: () => void;
  onOpenProfileModal: () => void;
  onOpenSecurityModal: () => void;
  onOpenSavedMessages: () => void;
  onOpenAdminPanel?: () => void;
  onTogglePinConv?: (convId: number) => void;
  onToggleMuteConv?: (convId: number) => void;
  onMarkConvRead?: (conv: ConversationSummary) => void;
  onOpenConvInfo?: (conv: ConversationSummary) => void;
  onJoinConv?: (conv: ConversationSummary) => void;
  onLeaveConv?: (conv: ConversationSummary) => void;
  onNotify?: (text: string, tone?: 'info' | 'success' | 'error') => void;
  onSignOut: () => void;
}

type SidebarContextMenuState =
  | {
      type: 'conversation';
      conv: ConversationSummary;
      x: number;
      y: number;
    }
  | {
      type: 'empty';
      x: number;
      y: number;
    };

function ConversationButton({
  className,
  onClick,
  onContextMenu,
  onLongPress,
  children,
}: {
  className: string;
  onClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onLongPress: (pt: { x: number; y: number }) => void;
  children: React.ReactNode;
}) {
  const longPress = useLongPress(onLongPress);
  return (
    <button
      type="button"
      onClick={onClick}
      onContextMenu={onContextMenu}
      {...longPress}
      className={className}
    >
      {children}
    </button>
  );
}

const FILTER_TABS: Array<{ key: ConversationFilter; label: string }> = [
  { key: 'all', label: 'همه' },
  { key: 'direct', label: 'شخصی' },
  { key: 'group', label: 'گروه‌ها' },
  { key: 'channel', label: 'کانال‌ها' },
  { key: 'discover', label: 'عمومی' },
];

export function ChatSidebar({
  profile,
  conversations,
  discoverResults,
  discoverLoading,
  activeConversationId,
  filter,
  searchQuery,
  onlineUserIds,
  typingByConv,
  darkMode,
  pinnedConvIds = new Set(),
  mutedConvIds = new Set(),
  onToggleDark,
  onFilterChange,
  onSearchChange,
  onSelectConversation,
  onOpenNewDirect,
  onOpenCreateGroup,
  onOpenCreateChannel,
  onOpenProfileModal,
  onOpenSecurityModal,
  onOpenSavedMessages,
  onOpenAdminPanel,
  onTogglePinConv,
  onToggleMuteConv,
  onMarkConvRead,
  onOpenConvInfo,
  onJoinConv,
  onLeaveConv,
  onNotify,
  onSignOut,
}: ChatSidebarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<SidebarContextMenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const composeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
      if (composeRef.current && !composeRef.current.contains(e.target as Node)) {
        setComposeOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

  const filteredConversations = conversations.filter((conv) => {
    if (filter === 'direct' && conv.type !== 'direct') return false;
    if (filter === 'group' && conv.type !== 'group') return false;
    if (filter === 'channel' && conv.type !== 'channel') return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase().replace(/^@+/, '');
      const matchesTitle = conv.title.toLowerCase().includes(q);
      const matchesHandle = (conv.handle || '').toLowerCase().includes(q);
      const matchesPeer = (conv.peerUser?.username || '').toLowerCase().includes(q);
      const matchesLast = (conv.lastMessageText || '').toLowerCase().includes(q);
      return matchesTitle || matchesHandle || matchesPeer || matchesLast;
    }
    return true;
  });

  const sortedConversations =
    filter === 'discover'
      ? discoverResults
      : [...filteredConversations].sort((a, b) => {
          const pinA = pinnedConvIds.has(a.id) ? 1 : 0;
          const pinB = pinnedConvIds.has(b.id) ? 1 : 0;
          if (pinA !== pinB) return pinB - pinA;
          return 0;
        });

  const displayList = sortedConversations;

  return (
    <aside className="relative flex flex-col h-full w-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 select-none">
      {/* Top Bar */}
      <div className="px-3 pt-3 pb-2.5 flex items-center gap-2 shrink-0">
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label="منوی حساب کاربری"
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-12 w-64 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl py-2 z-50">
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center gap-3">
                <Avatar
                  name={profile.displayName || profile.username || 'ک'}
                  color={profile.avatarColor}
                  size="md"
                  isOnline
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {profile.displayName || profile.username}
                  </div>
                  <div
                    dir="ltr"
                    className="text-xs text-slate-500 dark:text-slate-400 font-mono-code truncate text-right"
                  >
                    @{profile.username}
                  </div>
                </div>
              </div>

              <div className="py-1">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenCreateGroup();
                  }}
                  className="w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 cursor-pointer"
                >
                  <Users className="w-4 h-4 text-slate-500" />
                  <span>گروه جدید</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenCreateChannel();
                  }}
                  className="w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 cursor-pointer"
                >
                  <Megaphone className="w-4 h-4 text-slate-500" />
                  <span>کانال جدید</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenNewDirect();
                  }}
                  className="w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 cursor-pointer"
                >
                  <MessageCirclePlus className="w-4 h-4 text-slate-500" />
                  <span>گفتگوی شخصی جدید</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSavedMessages();
                  }}
                  className="w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 cursor-pointer"
                >
                  <Send className="w-4 h-4 text-slate-500" />
                  <span>پیام‌های ذخیره‌شده</span>
                </button>
              </div>

              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

              <div className="py-1">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenProfileModal();
                  }}
                  className="w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 cursor-pointer"
                >
                  <UserCircle2 className="w-4 h-4 text-slate-500" />
                  <span>ویرایش پروفایل</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSecurityModal();
                  }}
                  className="w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 cursor-pointer"
                >
                  <KeyRound className="w-4 h-4 text-slate-500" />
                  <span>نام کاربری و رمز عبور</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onToggleDark();
                  }}
                  className="w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 cursor-pointer"
                >
                  {darkMode ? (
                    <Sun className="w-4 h-4 text-slate-500" />
                  ) : (
                    <Moon className="w-4 h-4 text-slate-500" />
                  )}
                  <span>{darkMode ? 'حالت روشن' : 'حالت تاریک'}</span>
                </button>
                {profile.role === 'admin' && onOpenAdminPanel && (
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onOpenAdminPanel();
                    }}
                    className="w-full px-4 py-2.5 text-sm font-medium text-sky-700 dark:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/40 flex items-center gap-3 cursor-pointer"
                  >
                    <Shield className="w-4 h-4" />
                    <span>پنل مدیریت</span>
                  </button>
                )}
              </div>

              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onSignOut();
                }}
                className="w-full px-4 py-2.5 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-3 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>خروج از حساب</span>
              </button>
            </div>
          )}
        </div>

        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={
              filter === 'discover'
                ? 'جستجوی کانال یا گروه عمومی...'
                : 'جستجو در گفتگوها...'
            }
            className="w-full h-10 pr-10 pl-8 rounded-full bg-slate-100 dark:bg-slate-800/80 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="پاک کردن جستجو"
              className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="px-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-0.5 overflow-x-auto shrink-0 no-scrollbar">
        {FILTER_TABS.map((tab) => {
          const isActive = filter === tab.key;
          const unreadForTab =
            tab.key === 'discover'
              ? 0
              : conversations
                  .filter((c) => tab.key === 'all' || c.type === tab.key)
                  .reduce((sum, c) => sum + c.unreadCount, 0);

          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onFilterChange(tab.key)}
              className={`relative px-2.5 py-2.5 text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1 cursor-pointer shrink-0 ${
                isActive
                  ? 'text-sky-600 dark:text-sky-400'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {tab.key === 'discover' && <Globe className="w-3.5 h-3.5" />}
              <span>{tab.label}</span>
              {unreadForTab > 0 && (
                <span className="tabular-nums text-[10px] font-semibold text-sky-600 dark:text-sky-400">
                  {unreadForTab > 99 ? '99+' : unreadForTab}
                </span>
              )}
              {isActive && (
                <span className="absolute bottom-0 right-2 left-2 h-0.5 rounded-full bg-sky-600 dark:bg-sky-400" />
              )}
            </button>
          );
        })}
      </div>

      {/* Conversation List */}
      <div
        className="flex-1 overflow-y-auto px-2 py-2 space-y-0.5"
        onContextMenu={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('[data-conv-row="true"]')) return;
          e.preventDefault();
          setContextMenu({ type: 'empty', x: e.clientX, y: e.clientY });
        }}
      >
        {filter === 'discover' && discoverLoading ? (
          <div className="py-12 text-center text-xs text-slate-400">
            در حال جستجوی کانال‌ها و گروه‌های عمومی...
          </div>
        ) : displayList.length === 0 ? (
          <div className="py-14 px-6 text-center space-y-3">
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
              {filter === 'discover'
                ? 'کانال یا گروه عمومی یافت نشد'
                : searchQuery
                  ? 'نتیجه‌ای پیدا نشد'
                  : 'هنوز گفتگویی ندارید'}
            </p>
            <p className="text-xs text-slate-400 leading-6">
              {filter === 'discover'
                ? 'می‌توانید یک کانال یا گروه عمومی جدید بسازید یا عبارت دیگری جستجو کنید.'
                : 'از دکمه پایین صفحه برای شروع چت شخصی یا ساخت گروه و کانال استفاده کنید.'}
            </p>
          </div>
        ) : (
          displayList.map((conv) => {
            const isActive = activeConversationId === conv.id;
            const peerIsOnline =
              conv.type === 'direct' && conv.peerUser
                ? onlineUserIds.has(conv.peerUser.id)
                : false;
            const typingNames = typingByConv[conv.id] || [];
            const isMyLastMsg =
              conv.lastMessageSenderId === profile.id && conv.lastMessageId !== null;
            const isLastMsgRead =
              isMyLastMsg &&
              conv.lastMessageId !== null &&
              conv.peerLastReadMessageId >= conv.lastMessageId;

            const isPinned = pinnedConvIds.has(conv.id);
            const isMuted = mutedConvIds.has(conv.id);
            const isContextFocused =
              contextMenu?.type === 'conversation' &&
              contextMenu.conv.id === conv.id;

            return (
              <div key={conv.id} data-conv-row="true">
                <ConversationButton
                  onClick={() => onSelectConversation(conv)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setContextMenu({
                      type: 'conversation',
                      conv,
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                  onLongPress={(pt) => {
                    setContextMenu({
                      type: 'conversation',
                      conv,
                      x: pt.x,
                      y: pt.y,
                    });
                  }}
                  className={`w-full p-2.5 rounded-xl flex items-center gap-3 text-right transition-colors cursor-pointer no-touch-callout ${
                    isActive
                      ? 'bg-sky-600 text-white'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-900 dark:text-slate-100'
                  } ${
                    isContextFocused
                      ? 'ring-2 ring-sky-500/60 ring-inset'
                      : ''
                  }`}
                >
                  <Avatar
                    name={conv.title}
                    color={isActive ? '#0369a1' : conv.avatarColor}
                    size="md"
                    isOnline={peerIsOnline}
                    isSavedMessages={conv.isSavedMessages}
                    type={conv.type}
                  />

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {conv.type === 'group' && (
                          <Users
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isActive ? 'text-sky-100' : 'text-slate-400'
                            }`}
                          />
                        )}
                        {conv.type === 'channel' && (
                          <Megaphone
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isActive ? 'text-sky-100' : 'text-slate-400'
                            }`}
                          />
                        )}
                        <span className="text-sm font-semibold truncate">{conv.title}</span>
                        {isMuted && (
                          <BellOff
                            aria-label="بی‌صدا"
                            className={`w-3 h-3 shrink-0 ${
                              isActive ? 'text-sky-100/80' : 'text-slate-400'
                            }`}
                          />
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {isMyLastMsg && !conv.isSavedMessages && (
                          isLastMsgRead ? (
                            <CheckCheck
                              className={`w-3.5 h-3.5 ${
                                isActive ? 'text-white' : 'text-sky-500'
                              }`}
                            />
                          ) : (
                            <Check
                              className={`w-3.5 h-3.5 ${
                                isActive ? 'text-sky-100' : 'text-slate-400'
                              }`}
                            />
                          )
                        )}
                        <span
                          className={`text-[11px] tabular-nums ${
                            isActive ? 'text-sky-100' : 'text-slate-400'
                          }`}
                        >
                          {formatConversationTime(conv.lastMessageAt)}
                        </span>
                      </div>
                    </div>

                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <p
                        className={`text-xs truncate ${
                          typingNames.length > 0
                            ? isActive
                              ? 'text-white font-medium'
                              : 'text-sky-600 dark:text-sky-400 font-medium'
                            : isActive
                              ? 'text-sky-100'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {typingNames.length > 0
                          ? `${typingNames[0]} در حال نوشتن...`
                          : filter === 'discover'
                            ? conv.handle
                              ? `@${conv.handle} · ${conv.memberCount.toLocaleString('fa-IR')} عضو`
                              : `${conv.memberCount.toLocaleString('fa-IR')} عضو`
                            : conv.lastMessageText ||
                              (conv.isSavedMessages
                                ? 'یادداشت‌ها و فایل‌های شخصی شما'
                                : conv.type === 'channel'
                                  ? 'کانال ایجاد شد'
                                  : conv.type === 'group'
                                    ? 'گروه ایجاد شد'
                                    : 'شروع گفتگو')}
                      </p>

                      <div className="flex items-center gap-1 shrink-0">
                        {isPinned && filter !== 'discover' && (
                          <Pin
                            aria-label="سنجاق‌شده"
                            className={`w-3 h-3 ${
                              isActive ? 'text-sky-100' : 'text-slate-400'
                            }`}
                          />
                        )}
                        {conv.unreadCount > 0 && filter !== 'discover' && (
                          <span
                            className={`min-w-5 h-5 px-1.5 rounded-full text-[11px] font-semibold tabular-nums flex items-center justify-center shrink-0 ${
                              isActive
                                ? 'bg-white text-sky-700'
                                : isMuted
                                  ? 'bg-slate-400 dark:bg-slate-600 text-white'
                                  : 'bg-sky-600 text-white'
                            }`}
                          >
                            {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                          </span>
                        )}
                      </div>

                      {filter === 'discover' && conv.isMember && (
                        <span
                          className={`text-[11px] shrink-0 ${
                            isActive ? 'text-sky-100' : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          عضو هستید
                        </span>
                      )}
                    </div>
                  </div>
                </ConversationButton>
              </div>
            );
          })
        )}
      </div>

      {/* Floating Compose Action */}
      <div className="absolute bottom-5 left-5 z-30" ref={composeRef}>
        {composeOpen && (
          <div className="absolute bottom-full left-0 mb-2.5 w-52 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl py-1.5 origin-bottom-left">
            <button
              type="button"
              onClick={() => {
                setComposeOpen(false);
                onOpenNewDirect();
              }}
              className="w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 cursor-pointer"
            >
              <MessageCirclePlus className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <span>چت شخصی جدید</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setComposeOpen(false);
                onOpenCreateGroup();
              }}
              className="w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 cursor-pointer"
            >
              <Users className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <span>گروه جدید</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setComposeOpen(false);
                onOpenCreateChannel();
              }}
              className="w-full px-4 py-2.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 cursor-pointer"
            >
              <Megaphone className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <span>کانال جدید</span>
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setComposeOpen((o) => !o)}
          aria-label="ایجاد گفتگوی جدید"
          className="w-13 h-13 rounded-full bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white shadow-lg flex items-center justify-center transition-transform hover:scale-105 cursor-pointer"
        >
          {composeOpen ? <X className="w-5.5 h-5.5" /> : <PenSquare className="w-5.5 h-5.5" />}
        </button>
      </div>

      {/* Smart Sidebar Context Menu */}
      {(() => {
        if (!contextMenu) return null;

        if (contextMenu.type === 'conversation') {
          const { conv } = contextMenu;
          const isPinned = pinnedConvIds.has(conv.id);
          const isMuted = mutedConvIds.has(conv.id);
          const handleToCopy = conv.handle
            ? `@${conv.handle}`
            : conv.peerUser?.username
              ? `@${conv.peerUser.username}`
              : null;

          const items: ContextMenuEntry[] = [
            {
              kind: 'item',
              id: 'open-conv',
              label: 'باز کردن گفتگو',
              icon: <MessageSquare className="w-4 h-4" />,
              shortcut: 'Enter',
              shortcutKey: 'enter',
              onSelect: () => onSelectConversation(conv),
            },
          ];

          if (onOpenConvInfo) {
            items.push({
              kind: 'item',
              id: 'conv-info',
              label: 'مشاهده اطلاعات',
              icon: <Info className="w-4 h-4" />,
              onSelect: () => onOpenConvInfo(conv),
            });
          }

          if (conv.isMember && onTogglePinConv) {
            items.push({
              kind: 'item',
              id: 'pin-conv',
              label: isPinned ? 'برداشتن سنجاق از فهرست' : 'سنجاق در بالای فهرست',
              icon: isPinned ? (
                <PinOff className="w-4 h-4" />
              ) : (
                <Pin className="w-4 h-4" />
              ),
              shortcut: 'P',
              shortcutKey: 'p',
              onSelect: () => onTogglePinConv(conv.id),
            });
          }

          if (conv.isMember && onToggleMuteConv && !conv.isSavedMessages) {
            items.push({
              kind: 'item',
              id: 'mute-conv',
              label: isMuted ? 'فعال کردن اعلان‌ها' : 'بی‌صدا کردن گفتگو',
              icon: isMuted ? (
                <Bell className="w-4 h-4" />
              ) : (
                <BellOff className="w-4 h-4" />
              ),
              shortcut: 'M',
              shortcutKey: 'm',
              onSelect: () => onToggleMuteConv(conv.id),
            });
          }

          if (conv.isMember && conv.unreadCount > 0 && onMarkConvRead) {
            items.push({
              kind: 'item',
              id: 'mark-read',
              label: 'علامت‌گذاری خوانده‌شده',
              icon: <CheckCheck className="w-4 h-4" />,
              tone: 'accent',
              onSelect: () => onMarkConvRead(conv),
            });
          }

          if (handleToCopy) {
            items.push({ kind: 'separator', id: 'conv-sep-1' });
            items.push({
              kind: 'item',
              id: 'copy-handle',
              label: 'کپی آیدی',
              description: handleToCopy,
              icon: <Copy className="w-4 h-4" />,
              onSelect: () => {
                void navigator.clipboard
                  ?.writeText(handleToCopy)
                  .then(() => onNotify?.(`کپی شد: ${handleToCopy}`, 'success'))
                  .catch(() => onNotify?.('کپی انجام نشد.', 'error'));
              },
            });
          }

          if (!conv.isMember && onJoinConv) {
            items.push({ kind: 'separator', id: 'conv-sep-join' });
            items.push({
              kind: 'item',
              id: 'join-conv',
              label: conv.type === 'channel' ? 'عضویت در کانال' : 'عضویت در گروه',
              icon: <LogIn className="w-4 h-4" />,
              tone: 'accent',
              onSelect: () => onJoinConv(conv),
            });
          }

          if (
            conv.isMember &&
            (conv.type === 'group' || conv.type === 'channel') &&
            onLeaveConv
          ) {
            items.push({ kind: 'separator', id: 'conv-sep-danger' });
            items.push({
              kind: 'item',
              id: 'leave-conv',
              label: conv.type === 'channel' ? 'ترک کانال' : 'خروج از گروه',
              confirmLabel:
                conv.type === 'channel'
                  ? 'کلیک دوباره برای ترک کانال'
                  : 'کلیک دوباره برای خروج',
              icon: <LogOut className="w-4 h-4" />,
              tone: 'danger',
              onSelect: () => onLeaveConv(conv),
            });
          }

          return (
            <ContextMenu
              open
              x={contextMenu.x}
              y={contextMenu.y}
              width={256}
              header={{
                title: conv.title,
                subtitle: conv.isSavedMessages
                  ? 'فضای شخصی'
                  : conv.type === 'channel'
                    ? 'کانال'
                    : conv.type === 'group'
                      ? 'گروه'
                      : 'چت شخصی',
                meta:
                  conv.unreadCount > 0
                    ? `${conv.unreadCount.toLocaleString('fa-IR')} خوانده‌نشده`
                    : `${conv.memberCount.toLocaleString('fa-IR')} عضو`,
                swatchColor: conv.avatarColor,
              }}
              items={items}
              onClose={() => setContextMenu(null)}
            />
          );
        }

        const emptyItems: ContextMenuEntry[] = [
          {
            kind: 'item',
            id: 'new-dm',
            label: 'چت شخصی جدید',
            icon: <MessageCirclePlus className="w-4 h-4" />,
            onSelect: onOpenNewDirect,
          },
          {
            kind: 'item',
            id: 'new-group',
            label: 'گروه جدید',
            icon: <Users className="w-4 h-4" />,
            onSelect: onOpenCreateGroup,
          },
          {
            kind: 'item',
            id: 'new-channel',
            label: 'کانال جدید',
            icon: <Megaphone className="w-4 h-4" />,
            onSelect: onOpenCreateChannel,
          },
          { kind: 'separator', id: 'empty-sep' },
          {
            kind: 'item',
            id: 'open-saved',
            label: 'پیام‌های ذخیره‌شده',
            icon: <Send className="w-4 h-4" />,
            onSelect: onOpenSavedMessages,
          },
          {
            kind: 'item',
            id: 'toggle-theme',
            label: darkMode ? 'تغییر به حالت روشن' : 'تغییر به حالت تاریک',
            icon: darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />,
            onSelect: onToggleDark,
          },
        ];

        return (
          <ContextMenu
            open
            x={contextMenu.x}
            y={contextMenu.y}
            width={236}
            header={{
              title: 'پیام‌رسان ابر',
              subtitle: 'اقدامات سریع فهرست گفتگوها',
            }}
            items={emptyItems}
            onClose={() => setContextMenu(null)}
          />
        );
      })()}
    </aside>
  );
}
