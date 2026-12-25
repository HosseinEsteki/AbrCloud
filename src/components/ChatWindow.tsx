import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  Bookmark,
  Check,
  CheckCheck,
  CheckSquare,
  Clock,
  Copy,
  CornerUpLeft,
  Download,
  Edit3,
  Eye,
  FileText,
  Forward,
  Info,
  Loader2,
  Megaphone,
  MessageCircle,
  MoreHorizontal,
  Paperclip,
  Pin,
  PinOff,
  Reply,
  RotateCcw,
  Search,
  Send,
  Smile,
  TextSelect,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { AttachmentView } from './AttachmentView.tsx';
import {
  ContextMenu,
  useLongPress,
  type ContextMenuEntry,
} from './ContextMenu.tsx';
import {
  COMPOSER_EMOJIS,
  formatDaySeparator,
  formatFileSize,
  formatLastSeen,
  formatShortTime,
  QUICK_EMOJIS,
} from '../lib/chatFormat.ts';
import {
  CHUNKED_THRESHOLD_BYTES,
  MAX_CHAT_FILE_BYTES,
} from '../lib/chunkedUploadClient.ts';
import { downloadAttachment } from '../lib/chatApi.ts';
import type { ChatMessage, ConversationSummary } from '../types/chat.ts';

interface ChatWindowProps {
  conversation: ConversationSummary | null;
  conversations?: ConversationSummary[];
  messages: ChatMessage[];
  loadingMessages: boolean;
  hasMore: boolean;
  loadingOlder: boolean;
  currentUserId: number;
  onlineUserIds: Set<number>;
  typingNames: string[];
  onBackMobile: () => void;
  onToggleInfo: () => void;
  onLoadOlder: () => void;
  onSendMessage: (payload: {
    body: string;
    replyToId: number | null;
    replyTo?: ChatMessage['replyTo'];
    file: File | null;
  }) => void | Promise<void>;
  onRetryMessage?: (msg: ChatMessage) => void;
  onDismissFailedMessage?: (msg: ChatMessage) => void;
  onEditMessage: (messageId: number, body: string) => Promise<void>;
  onTogglePin: (messageId: number, isPinned: boolean) => Promise<void>;
  onDeleteMessage: (messageId: number) => Promise<void>;
  onToggleReaction: (messageId: number, emoji: string) => Promise<void>;
  onTypingChange: (isTyping: boolean) => void;
  onJoinConversation: () => Promise<void>;
  onPreviewImage: (url: string, name: string, messageId: number) => void;
  onForwardMessage?: (msg: ChatMessage, targetConvId: number) => Promise<void>;
  onSaveToSaved?: (msg: ChatMessage) => Promise<void>;
  onStartDirectChat?: (userId: number) => Promise<void>;
  onNotify?: (text: string, tone?: 'info' | 'success' | 'error') => void;
  onFileError?: (message: string) => void;
}

type WindowContextMenuState =
  | {
      type: 'message';
      messageId: number;
      x: number;
      y: number;
    }
  | {
      type: 'canvas';
      x: number;
      y: number;
    }
  | {
      type: 'sender';
      sender: ChatMessage['sender'];
      x: number;
      y: number;
    };

function MessageLongPressTrigger({
  disabled,
  className,
  onContextMenu,
  onLongPress,
  onClick,
  children,
}: {
  disabled?: boolean;
  className: string;
  onContextMenu: (e: React.MouseEvent) => void;
  onLongPress: (pt: { x: number; y: number }) => void;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  const longPress = useLongPress((pt) => {
    if (!disabled) onLongPress(pt);
  });

  return (
    <div
      onContextMenu={onContextMenu}
      onClick={onClick}
      {...(disabled ? {} : longPress)}
      className={className}
    >
      {children}
    </div>
  );
}

export function ChatWindow({
  conversation,
  conversations = [],
  messages,
  loadingMessages,
  hasMore,
  loadingOlder,
  currentUserId,
  onlineUserIds,
  typingNames,
  onBackMobile,
  onToggleInfo,
  onLoadOlder,
  onSendMessage,
  onRetryMessage,
  onDismissFailedMessage,
  onEditMessage,
  onTogglePin,
  onDeleteMessage,
  onToggleReaction,
  onTypingChange,
  onJoinConversation,
  onPreviewImage,
  onForwardMessage,
  onSaveToSaved,
  onStartDirectChat,
  onNotify,
  onFileError,
}: ChatWindowProps) {
  const [draft, setDraft] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [joining, setJoining] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [reactionMenuMsgId, setReactionMenuMsgId] = useState<number | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedMsgId, setHighlightedMsgId] = useState<number | null>(null);
  const [contextMenu, setContextMenu] = useState<WindowContextMenuState | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingSentRef = useRef(false);
  const prevConvIdRef = useRef<number | null>(null);
  const prevLastMsgIdRef = useRef<number | null>(null);

  // Reset composer state when switching conversations
  useEffect(() => {
    setDraft('');
    setSelectedFile(null);
    setReplyTo(null);
    setEditingMsg(null);
    setEmojiOpen(false);
    setReactionMenuMsgId(null);
    setSearchOpen(false);
    setSearchQuery('');
    setContextMenu(null);
    setSelectMode(false);
    setSelectedIds(new Set());
    if (isTypingSentRef.current) {
      isTypingSentRef.current = false;
      onTypingChange(false);
    }
  }, [conversation?.id]);

  // Auto-scroll to bottom on conversation switch or new message at bottom
  useEffect(() => {
    const convId = conversation?.id ?? null;
    const lastId = messages.length > 0 ? messages[messages.length - 1].id : null;
    if (convId !== prevConvIdRef.current) {
      prevConvIdRef.current = convId;
      prevLastMsgIdRef.current = lastId;
      setTimeout(() => {
        scrollEndRef.current?.scrollIntoView({ behavior: 'auto' });
      }, 30);
      return;
    }
    if (lastId && lastId !== prevLastMsgIdRef.current) {
      const container = scrollContainerRef.current;
      const isNearBottom = container
        ? container.scrollHeight - container.scrollTop - container.clientHeight < 220
        : true;
      const lastIsMine = messages[messages.length - 1]?.senderId === currentUserId;
      prevLastMsgIdRef.current = lastId;
      if (isNearBottom || lastIsMine) {
        requestAnimationFrame(() => {
          scrollEndRef.current?.scrollIntoView({ behavior: lastIsMine ? 'auto' : 'smooth' });
        });
      }
    }
  }, [conversation?.id, messages, currentUserId]);

  // Clean up typing timeout
  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    };
  }, []);

  const pinnedMessages = useMemo(
    () => messages.filter((m) => m.isPinned && !m.isDeleted),
    [messages]
  );
  const latestPinned = pinnedMessages[pinnedMessages.length - 1] || null;

  const visibleMessages = useMemo(() => {
    if (!searchQuery.trim()) return messages;
    const q = searchQuery.trim().toLowerCase();
    return messages.filter(
      (m) =>
        !m.isDeleted &&
        ((m.body || '').toLowerCase().includes(q) ||
          (m.attachmentName || '').toLowerCase().includes(q))
    );
  }, [messages, searchQuery]);

  const scrollToMessage = (messageId: number) => {
    const el = document.getElementById(`msg-${messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedMsgId(messageId);
      setTimeout(() => setHighlightedMsgId(null), 1600);
    }
  };

  const copyText = (text: string, label: string) => {
    if (!text) return;
    void navigator.clipboard
      ?.writeText(text)
      .then(() => onNotify?.(label, 'success'))
      .catch(() => onNotify?.('دسترسی به کلیپ‌بورد ممکن نشد.', 'error'));
  };

  const toggleSelectMessage = (messageId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(messageId)) next.delete(messageId);
      else next.add(messageId);
      return next;
    });
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
  };

  const selectMessageBodyText = (messageId: number) => {
    const target = document.getElementById(`msg-text-${messageId}`);
    if (!target) return;
    try {
      const range = document.createRange();
      range.selectNodeContents(target);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      onNotify?.('متن پیام انتخاب شد.', 'info');
    } catch {
      // Ignore selection API errors
    }
  };

  const handleBatchCopy = () => {
    const ordered = messages.filter((m) => selectedIds.has(m.id) && !m.isDeleted);
    if (ordered.length === 0) return;
    const transcript = ordered
      .map((m) => {
        const who = m.sender.displayName;
        const when = formatShortTime(m.createdAt);
        const content = m.body || m.attachmentName || 'فایل پیوست';
        return `[${when}] ${who}: ${content}`;
      })
      .join('\n');
    copyText(transcript, `${ordered.length.toLocaleString('fa-IR')} پیام کپی شد.`);
    exitSelectMode();
  };

  const handleBatchDelete = async () => {
    const isAdminNow =
      conversation?.myRole === 'owner' || conversation?.myRole === 'admin';
    const deletable = messages.filter(
      (m) =>
        selectedIds.has(m.id) &&
        !m.isDeleted &&
        (m.senderId === currentUserId || isAdminNow)
    );
    for (const msg of deletable) {
      await onDeleteMessage(msg.id);
    }
    if (deletable.length > 0) {
      onNotify?.(`${deletable.length.toLocaleString('fa-IR')} پیام حذف شد.`, 'info');
    }
    exitSelectMode();
  };

  if (!conversation) {
    return (
      <section className="flex-1 h-full hidden md:flex flex-col items-center justify-center bg-slate-100/80 dark:bg-slate-950 px-8 text-center">
        <div className="max-w-sm space-y-3">
          <div className="w-16 h-16 mx-auto rounded-full bg-sky-600/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
            <Send className="w-7 h-7 -translate-x-0.5 translate-y-0.5" />
          </div>
          <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
            گفتگویی را انتخاب کنید
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            یک چت شخصی، گروه یا کانال را از فهرست سمت راست باز کنید یا گفتگوی جدیدی بسازید.
          </p>
        </div>
      </section>
    );
  }

  const isAdmin = conversation.myRole === 'owner' || conversation.myRole === 'admin';
  const canSend =
    conversation.isMember && (conversation.type !== 'channel' || isAdmin);
  const canPin = conversation.type === 'direct' || isAdmin;
  const peerIsOnline =
    conversation.type === 'direct' && conversation.peerUser
      ? onlineUserIds.has(conversation.peerUser.id)
      : false;

  const subtitleText =
    typingNames.length > 0
      ? `${typingNames.join('، ')} در حال نوشتن...`
      : conversation.isSavedMessages
        ? 'یادداشت‌ها و فایل‌های شخصی شما'
        : conversation.type === 'direct'
          ? formatLastSeen(conversation.peerUser?.lastSeenAt, peerIsOnline)
          : conversation.type === 'channel'
            ? `${conversation.memberCount.toLocaleString('fa-IR')} مشترک${
                conversation.handle ? ` · @${conversation.handle}` : ''
              }`
            : `${conversation.memberCount.toLocaleString('fa-IR')} عضو${
                conversation.handle ? ` · @${conversation.handle}` : ''
              }`;

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!canSend || editingMsg) return;
    if (val.trim()) {
      if (!isTypingSentRef.current) {
        isTypingSentRef.current = true;
        onTypingChange(true);
      }
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        isTypingSentRef.current = false;
        onTypingChange(false);
      }, 2500);
    } else if (isTypingSentRef.current) {
      isTypingSentRef.current = false;
      onTypingChange(false);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (sending) return;

    if (editingMsg) {
      const text = draft.trim();
      if (!text && !editingMsg.hasAttachment) return;
      setSending(true);
      try {
        await onEditMessage(editingMsg.id, text);
        setEditingMsg(null);
        setDraft('');
      } finally {
        setSending(false);
      }
      return;
    }

    if (!draft.trim() && !selectedFile) return;

    const payloadBody = draft.trim();
    const payloadFile = selectedFile;
    const payloadReply = replyTo
      ? {
          id: replyTo.id,
          senderName: replyTo.sender.displayName,
          body: replyTo.body,
          attachmentName: replyTo.attachmentName,
          isDeleted: replyTo.isDeleted,
        }
      : null;
    const payloadReplyToId = replyTo?.id || null;

    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = null;
    }
    if (isTypingSentRef.current) {
      isTypingSentRef.current = false;
      onTypingChange(false);
    }

    // Clear composer instantly so user never feels request latency
    setDraft('');
    setSelectedFile(null);
    setReplyTo(null);
    setEmojiOpen(false);
    textareaRef.current?.focus();

    void onSendMessage({
      body: payloadBody,
      replyToId: payloadReplyToId,
      replyTo: payloadReply,
      file: payloadFile,
    });
  };

  const handleJoin = async () => {
    if (joining) return;
    setJoining(true);
    try {
      await onJoinConversation();
    } finally {
      setJoining(false);
    }
  };

  return (
    <section className="flex-1 h-full flex flex-col bg-slate-100/70 dark:bg-slate-950 min-w-0 relative">
      {/* Header */}
      <header className="h-16 px-3 sm:px-5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 z-10">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="بازگشت به فهرست گفتگوها"
            className="md:hidden p-2 -mr-1 rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ArrowRight className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={onToggleInfo}
            className="flex items-center gap-3 min-w-0 text-right cursor-pointer group"
          >
            <Avatar
              name={conversation.title}
              color={conversation.avatarColor}
              size="sm"
              isOnline={peerIsOnline}
              isSavedMessages={conversation.isSavedMessages}
              type={conversation.type}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                {conversation.type === 'group' && (
                  <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                {conversation.type === 'channel' && (
                  <Megaphone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
                  {conversation.title}
                </h2>
              </div>
              <p
                className={`text-xs truncate tabular-nums ${
                  typingNames.length > 0 || peerIsOnline
                    ? 'text-sky-600 dark:text-sky-400 font-medium'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {subtitleText}
              </p>
            </div>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setSearchOpen((o) => !o);
              setSearchQuery('');
            }}
            aria-label="جستجو در پیام‌ها"
            className={`p-2 rounded-full transition-colors cursor-pointer ${
              searchOpen
                ? 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300'
                : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Search className="w-4.5 h-4.5" />
          </button>
          <button
            type="button"
            onClick={onToggleInfo}
            aria-label="اطلاعات گفتگو"
            className="p-2 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Info className="w-4.5 h-4.5" />
          </button>
        </div>
      </header>

      {/* Inline Search Bar */}
      {searchOpen && (
        <div className="px-4 py-2 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="جستجو در متن پیام‌ها یا نام فایل..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSearchQuery('');
            }}
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Pinned Message Banner */}
      {latestPinned && !searchOpen && (
        <div className="px-4 py-2 bg-white/95 dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => scrollToMessage(latestPinned.id)}
            className="flex items-center gap-2.5 min-w-0 flex-1 text-right cursor-pointer"
          >
            <Pin className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                پیام سنجاق‌شده
              </div>
              <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                {latestPinned.body || latestPinned.attachmentName || 'فایل پیوست'}
              </div>
            </div>
          </button>
          {canPin && (
            <button
              type="button"
              onClick={() => onTogglePin(latestPinned.id, false)}
              aria-label="برداشتن سنجاق"
              className="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Messages Timeline */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto px-3 sm:px-6 py-4"
        onClick={() => setReactionMenuMsgId(null)}
        onContextMenu={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('[data-msg-bubble="true"]')) return;
          if (target?.closest('[data-msg-avatar="true"]')) return;
          e.preventDefault();
          setReactionMenuMsgId(null);
          setContextMenu({ type: 'canvas', x: e.clientX, y: e.clientY });
        }}
      >
        <div className="max-w-3xl mx-auto space-y-2">
          {hasMore && !searchQuery && (
            <div className="flex justify-center pb-2">
              <button
                type="button"
                onClick={onLoadOlder}
                disabled={loadingOlder}
                className="px-4 py-1.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 flex items-center gap-2 cursor-pointer"
              >
                {loadingOlder && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>بارگذاری پیام‌های قدیمی‌تر</span>
              </button>
            </div>
          )}

          {loadingMessages ? (
            <div className="py-20 flex flex-col items-center justify-center gap-2 text-slate-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-sky-600" />
              <span>در حال دریافت پیام‌ها...</span>
            </div>
          ) : visibleMessages.length === 0 ? (
            <div className="py-20 text-center space-y-2">
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                {searchQuery ? 'پیامی مطابق جستجو یافت نشد' : 'هنوز پیامی ارسال نشده است'}
              </p>
              {!searchQuery && canSend && (
                <p className="text-xs text-slate-400">
                  اولین پیام را بنویسید یا یک فایل پیوست کنید.
                </p>
              )}
            </div>
          ) : (
            visibleMessages.map((msg, idx) => {
              const prev = idx > 0 ? visibleMessages[idx - 1] : null;
              const currentDay = new Date(msg.createdAt).toDateString();
              const prevDay = prev ? new Date(prev.createdAt).toDateString() : '';
              const showDaySep = currentDay !== prevDay;
              const isMine = msg.senderId === currentUserId;
              const showSenderName =
                !isMine &&
                conversation.type === 'group' &&
                (!prev || prev.senderId !== msg.senderId || showDaySep);
              const isLocalSending = msg.localStatus === 'sending';
              const isLocalFailed = msg.localStatus === 'failed';
              const isUnconfirmed = isLocalSending || isLocalFailed || msg.id <= 0;
              const isReadByPeer =
                !isUnconfirmed &&
                isMine &&
                !conversation.isSavedMessages &&
                conversation.peerLastReadMessageId >= msg.id;

              const canEdit =
                !msg.isDeleted &&
                !isUnconfirmed &&
                (isMine || (conversation.type === 'channel' && isAdmin));
              const canDelete = !msg.isDeleted && !isUnconfirmed && (isMine || isAdmin);

                  const isSelected = selectedIds.has(msg.id);
                  const isContextFocused =
                    contextMenu?.type === 'message' && contextMenu.messageId === msg.id;

                  return (
                    <React.Fragment key={msg.clientTempId || msg.id}>
                      {showDaySep && (
                        <div className="flex justify-center my-4">
                          <span className="px-3 py-1 rounded-full bg-slate-200/80 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            {formatDaySeparator(msg.createdAt)}
                          </span>
                        </div>
                      )}

                      <div
                        id={`msg-${msg.id}`}
                        className={`group flex items-end gap-2 rounded-2xl transition-colors ${
                          conversation.type === 'channel'
                            ? 'justify-start'
                            : isMine
                              ? 'justify-start'
                              : 'justify-end'
                        } ${highlightedMsgId === msg.id ? 'animate-pulse' : ''} ${
                          selectMode ? 'cursor-pointer px-1.5 py-0.5 -mx-1.5' : ''
                        } ${
                          isSelected ? 'bg-sky-500/12 dark:bg-sky-500/15' : ''
                        }`}
                        onClick={
                          selectMode && !msg.isDeleted
                            ? () => toggleSelectMessage(msg.id)
                            : undefined
                        }
                      >
                        {selectMode && !msg.isDeleted && (
                          <span
                            aria-hidden="true"
                            className={`w-5 h-5 mb-2 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors ${
                              isSelected
                                ? 'bg-sky-600 border-sky-600 text-white'
                                : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900'
                            }`}
                          >
                            {isSelected && <Check className="w-3 h-3" />}
                          </span>
                        )}

                        {!isMine && conversation.type === 'group' && (
                          <div className="w-7 shrink-0" data-msg-avatar="true">
                            {!prev ||
                            prev.senderId !== msg.senderId ||
                            showDaySep ? (
                              <button
                                type="button"
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setContextMenu({
                                    type: 'sender',
                                    sender: msg.sender,
                                    x: e.clientX,
                                    y: e.clientY,
                                  });
                                }}
                                onClick={(e) => {
                                  if (selectMode) return;
                                  e.stopPropagation();
                                  setContextMenu({
                                    type: 'sender',
                                    sender: msg.sender,
                                    x: e.clientX,
                                    y: e.clientY,
                                  });
                                }}
                                title={`گزینه‌های ${msg.sender.displayName}`}
                                className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 cursor-pointer"
                              >
                                <Avatar
                                  name={msg.sender.displayName}
                                  color={msg.sender.avatarColor}
                                  size="xs"
                                />
                              </button>
                            ) : null}
                          </div>
                        )}

                        <div
                          className={`relative max-w-[85%] sm:max-w-[72%] ${
                            conversation.type === 'channel' ? 'w-full sm:w-auto sm:max-w-xl' : ''
                          }`}
                        >
                          {/* Hover Actions */}
                          {!msg.isDeleted && !isUnconfirmed && !selectMode && (
                            <div
                              className={`hidden group-hover:flex items-center gap-0.5 absolute -top-8 z-20 px-1 py-0.5 rounded-full bg-white/95 dark:bg-slate-800/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 shadow-sm ${
                                isMine || conversation.type === 'channel'
                                  ? 'right-0'
                                  : 'left-0'
                              }`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {conversation.isMember && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReactionMenuMsgId((cur) =>
                                      cur === msg.id ? null : msg.id
                                    )
                                  }
                                  title="واکنش"
                                  className="p-1.5 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-amber-500 cursor-pointer"
                                >
                                  <Smile className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canSend && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMsg(null);
                                    setReplyTo(msg);
                                    textareaRef.current?.focus();
                                  }}
                                  title="پاسخ"
                                  className="p-1.5 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-sky-600 cursor-pointer"
                                >
                                  <Reply className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canPin && (
                                <button
                                  type="button"
                                  onClick={() => onTogglePin(msg.id, !msg.isPinned)}
                                  title={msg.isPinned ? 'برداشتن سنجاق' : 'سنجاق کردن'}
                                  className="p-1.5 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-sky-600 cursor-pointer"
                                >
                                  {msg.isPinned ? (
                                    <PinOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Pin className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReplyTo(null);
                                    setEditingMsg(msg);
                                    setDraft(msg.body || '');
                                    textareaRef.current?.focus();
                                  }}
                                  title="ویرایش"
                                  className="p-1.5 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-sky-600 cursor-pointer"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  setReactionMenuMsgId(null);
                                  setContextMenu({
                                    type: 'message',
                                    messageId: msg.id,
                                    x: rect.right,
                                    y: rect.bottom + 6,
                                  });
                                }}
                                title="گزینه‌های بیشتر"
                                aria-label="گزینه‌های بیشتر پیام"
                                className="p-1.5 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                              >
                                <MoreHorizontal className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}

                          {/* Quick Emoji Picker */}
                          {reactionMenuMsgId === msg.id && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className={`absolute -top-12 z-30 flex items-center gap-0.5 px-2 py-1 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-lg ${
                                isMine || conversation.type === 'channel'
                                  ? 'right-0'
                                  : 'left-0'
                              }`}
                            >
                              {QUICK_EMOJIS.map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => {
                                    setReactionMenuMsgId(null);
                                    void onToggleReaction(msg.id, emoji);
                                  }}
                                  className="w-7 h-7 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center text-base transition-transform hover:scale-125 cursor-pointer"
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Message Bubble with Right-Click & Mobile Long-Press */}
                          <MessageLongPressTrigger
                            disabled={msg.isDeleted || isUnconfirmed || selectMode}
                            onContextMenu={(e) => {
                              if (msg.isDeleted || isUnconfirmed) return;
                              e.preventDefault();
                              e.stopPropagation();
                              setReactionMenuMsgId(null);
                              setContextMenu({
                                type: 'message',
                                messageId: msg.id,
                                x: e.clientX,
                                y: e.clientY,
                              });
                            }}
                            onLongPress={(pt) => {
                              setReactionMenuMsgId(null);
                              setContextMenu({
                                type: 'message',
                                messageId: msg.id,
                                x: pt.x,
                                y: pt.y,
                              });
                            }}
                            className={`rounded-2xl px-3.5 py-2 shadow-xs border transition-shadow duration-150 no-touch-callout ${
                              isContextFocused
                                ? 'ring-2 ring-sky-500/70 ring-offset-2 ring-offset-slate-100 dark:ring-offset-slate-950 shadow-md'
                                : ''
                            } ${
                              msg.isDeleted
                                ? 'bg-slate-200/70 dark:bg-slate-800/60 border-transparent text-slate-500 dark:text-slate-400 italic'
                                : conversation.type === 'channel'
                                  ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
                                  : isMine
                                    ? 'bg-sky-600 border-sky-600 text-white rounded-br-md'
                                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded-bl-md'
                            }`}
                          >
                            <div data-msg-bubble="true">
                              {conversation.type === 'channel' && !msg.isDeleted && (
                                <div className="text-xs font-bold text-sky-600 dark:text-sky-400 mb-1">
                                  {conversation.title}
                                </div>
                              )}

                              {showSenderName && !msg.isDeleted && (
                                <div
                                  className="text-xs font-semibold mb-1"
                                  style={{ color: msg.sender.avatarColor }}
                                >
                                  {msg.sender.displayName}
                                </div>
                              )}

                              {msg.replyTo && !msg.isDeleted && (
                                <button
                                  type="button"
                                  onClick={() => scrollToMessage(msg.replyTo!.id)}
                                  className={`w-full mb-1.5 px-2.5 py-1.5 rounded-lg text-right border-r-2 block cursor-pointer ${
                                    isMine && conversation.type !== 'channel'
                                      ? 'bg-sky-700/40 border-white/80 text-sky-50'
                                      : 'bg-slate-100 dark:bg-slate-800 border-sky-600 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  <div className="text-[11px] font-semibold truncate">
                                    {msg.replyTo.senderName}
                                  </div>
                                  <div className="text-[11px] opacity-85 truncate">
                                    {msg.replyTo.isDeleted
                                      ? 'پیام حذف‌شده'
                                      : msg.replyTo.body || msg.replyTo.attachmentName || 'فایل پیوست'}
                                  </div>
                                </button>
                              )}

                              {msg.isDeleted ? (
                                <p className="text-xs">این پیام حذف شده است</p>
                              ) : (
                                <>
                                  {msg.hasAttachment && msg.attachmentName && (
                                    <AttachmentView
                                      messageId={msg.id}
                                      name={msg.attachmentName}
                                      mime={msg.attachmentMime}
                                      size={msg.attachmentSize}
                                      isMine={isMine && conversation.type !== 'channel'}
                                      localPreviewUrl={msg.localPreviewUrl}
                                      localStatus={msg.localStatus}
                                      localUploadProgress={msg.localUploadProgress}
                                      onPreviewImage={onPreviewImage}
                                    />
                                  )}
                                  {msg.body && (
                                    <p
                                      id={`msg-text-${msg.id}`}
                                      className="text-[13.5px] leading-relaxed whitespace-pre-wrap break-words"
                                    >
                                      {msg.body}
                                    </p>
                                  )}
                                </>
                              )}

                              {/* Metadata & Reactions */}
                              <div className="mt-1 flex items-center justify-between gap-3 flex-wrap">
                                <div className="flex items-center gap-1 flex-wrap">
                                  {!msg.isDeleted &&
                                    msg.reactions.map((r) => (
                                      <button
                                        key={r.emoji}
                                        type="button"
                                        onClick={(e) => {
                                          if (selectMode) return;
                                          e.stopPropagation();
                                          if (conversation.isMember) {
                                            void onToggleReaction(msg.id, r.emoji);
                                          }
                                        }}
                                        className={`px-1.5 py-0.5 rounded-full text-[11px] flex items-center gap-1 tabular-nums transition-colors cursor-pointer ${
                                          r.reactedByMe
                                            ? isMine && conversation.type !== 'channel'
                                              ? 'bg-white text-sky-700 font-semibold'
                                              : 'bg-sky-100 dark:bg-sky-900/50 text-sky-700 dark:text-sky-300 font-semibold'
                                            : isMine && conversation.type !== 'channel'
                                              ? 'bg-sky-700/40 text-white hover:bg-sky-700/60'
                                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                        }`}
                                      >
                                        <span>{r.emoji}</span>
                                        <span>{r.count.toLocaleString('fa-IR')}</span>
                                      </button>
                                    ))}
                                </div>

                                <div
                                  className={`flex items-center gap-1 text-[10.5px] tabular-nums mr-auto ${
                                    isMine && conversation.type !== 'channel' && !msg.isDeleted
                                      ? 'text-sky-100'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {msg.isPinned && <Pin className="w-3 h-3" />}
                                  {msg.isEdited && <span>ویرایش‌شده</span>}
                                  <span>{formatShortTime(msg.createdAt)}</span>
                                  {isMine &&
                                    !msg.isDeleted &&
                                    (isLocalFailed ? (
                                      <AlertCircle
                                        className={`w-3.5 h-3.5 ${
                                          conversation.type === 'channel'
                                            ? 'text-red-500'
                                            : 'text-red-200'
                                        }`}
                                      />
                                    ) : isLocalSending ? (
                                      <Clock className="w-3 h-3 opacity-80" />
                                    ) : !conversation.isSavedMessages &&
                                      conversation.type !== 'channel' ? (
                                      isReadByPeer ? (
                                        <CheckCheck className="w-3.5 h-3.5 text-white" />
                                      ) : (
                                        <Check className="w-3.5 h-3.5 opacity-80" />
                                      )
                                    ) : null)}
                                </div>
                              </div>
                            </div>
                          </MessageLongPressTrigger>

                          {isLocalFailed && (
                            <div className="mt-1 flex items-center gap-2 text-[11px] text-red-600 dark:text-red-400">
                              <span>{msg.localError || 'ارسال پیام ناموفق بود'}</span>
                              {onRetryMessage && (
                                <button
                                  type="button"
                                  onClick={() => onRetryMessage(msg)}
                                  className="inline-flex items-center gap-1 font-semibold hover:underline cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>تلاش مجدد</span>
                                </button>
                              )}
                              {onDismissFailedMessage && (
                                <button
                                  type="button"
                                  onClick={() => onDismissFailedMessage(msg)}
                                  className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>حذف</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}
              <div ref={scrollEndRef} />
            </div>
          </div>

          {/* Multi-Select Batch Bar */}
          {selectMode && (
            <div className="bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-4 py-2.5 shrink-0">
              <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                  <CheckSquare className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                  <span>
                    {selectedIds.size > 0
                      ? `${selectedIds.size.toLocaleString('fa-IR')} پیام انتخاب شده`
                      : 'روی پیام‌ها کلیک کنید تا انتخاب شوند'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={selectedIds.size === 0}
                    onClick={handleBatchCopy}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>کپی</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedIds.size === 0}
                    onClick={() => void handleBatchDelete()}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 disabled:opacity-40 flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف</span>
                  </button>
                  <button
                    type="button"
                    onClick={exitSelectMode}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    انصراف
                  </button>
                </div>
              </div>
            </div>
          )}

      {/* Composer / Join / Read-Only Channel Bar */}
      <footer className="bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 px-3 sm:px-5 py-2.5 shrink-0">
        {!conversation.isMember ? (
          <div className="max-w-3xl mx-auto">
            <button
              type="button"
              onClick={handleJoin}
              disabled={joining}
              className="w-full h-11 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
            >
              {joining && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {conversation.type === 'channel' ? 'عضویت در کانال' : 'عضویت در گروه'}
              </span>
            </button>
          </div>
        ) : !canSend ? (
          <div className="max-w-3xl mx-auto h-10 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
            فقط مدیران کانال می‌توانند پیام ارسال کنند
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="max-w-3xl mx-auto space-y-2 relative">
            {/* Reply or Edit Banner */}
            {(replyTo || editingMsg) && (
              <div className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {editingMsg ? (
                    <Edit3 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  ) : (
                    <Reply className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                      {editingMsg
                        ? 'ویرایش پیام'
                        : `پاسخ به ${replyTo?.sender.displayName}`}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                      {editingMsg
                        ? editingMsg.body || editingMsg.attachmentName
                        : replyTo?.body || replyTo?.attachmentName || 'فایل پیوست'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo(null);
                    setEditingMsg(null);
                    setDraft('');
                  }}
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Selected Attachment Preview */}
            {selectedFile && !editingMsg && (
              <div className="px-3 py-2 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-white truncate">
                      {selectedFile.name}
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {formatFileSize(selectedFile.size)}
                      {selectedFile.size > CHUNKED_THRESHOLD_BYTES
                        ? ' · آپلود تکه‌تکه و قابل ادامه'
                        : ''}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Composer Emoji Popover */}
            {emojiOpen && (
              <div className="absolute bottom-14 right-0 w-72 p-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl grid grid-cols-8 gap-1 z-30">
                {COMPOSER_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => {
                      setDraft((prev) => `${prev}${em}`);
                      textareaRef.current?.focus();
                    }}
                    className="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-lg cursor-pointer"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-end gap-2">
              {!editingMsg && (
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      if (f) {
                        if (f.size > MAX_CHAT_FILE_BYTES) {
                          onFileError?.('حداکثر حجم مجاز برای هر فایل پیوست ۱ گیگابایت است.');
                          e.target.value = '';
                          return;
                        }
                        if (f.size === 0) {
                          onFileError?.('فایل انتخاب‌شده خالی است.');
                          e.target.value = '';
                          return;
                        }
                        setSelectedFile(f);
                      }
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="پیوست فایل"
                    className="w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-sky-600 transition-colors shrink-0 cursor-pointer"
                  >
                    <Paperclip className="w-5 h-5" />
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setEmojiOpen((o) => !o)}
                aria-label="ایموجی"
                className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                  emojiOpen
                    ? 'bg-sky-100 text-sky-600 dark:bg-sky-900/40'
                    : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-sky-600'
                }`}
              >
                <Smile className="w-5 h-5" />
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmit();
                  }
                }}
                placeholder={
                  conversation.type === 'channel'
                    ? 'پیام جدید در کانال...'
                    : 'پیام خود را بنویسید...'
                }
                className="flex-1 max-h-36 min-h-10 py-2.5 px-4 rounded-2xl bg-slate-100 dark:bg-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-600/30 resize-none leading-relaxed"
              />

              <button
                type="submit"
                disabled={(Boolean(editingMsg) && sending) || (!draft.trim() && !selectedFile)}
                aria-label="ارسال پیام"
                className="w-10 h-10 rounded-full bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 dark:disabled:bg-slate-700 text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer disabled:cursor-not-allowed"
              >
                {editingMsg && sending ? (
                  <Loader2 className="w-4.5 h-4.5 animate-spin" />
                ) : editingMsg ? (
                  <Check className="w-5 h-5" />
                ) : (
                  <Send className="w-4.5 h-4.5 -translate-x-0.5 translate-y-0.5" />
                )}
              </button>
            </div>
          </form>
        )}
      </footer>

      {/* Smart Portal Context Menu */}
      {(() => {
        if (!contextMenu) return null;

        if (contextMenu.type === 'message') {
          const targetMsg = messages.find((m) => m.id === contextMenu.messageId);
          if (!targetMsg || targetMsg.isDeleted) return null;

          const isMineMsg = targetMsg.senderId === currentUserId;
          const canEditMsg =
            isMineMsg || (conversation.type === 'channel' && isAdmin);
          const canDeleteMsg = isMineMsg || isAdmin;
          const isReadMsg =
            isMineMsg &&
            !conversation.isSavedMessages &&
            conversation.peerLastReadMessageId >= targetMsg.id;

          const forwardTargets = conversations
            .filter((c) => c.id !== conversation.id && c.isMember && (c.type !== 'channel' || c.myRole === 'owner' || c.myRole === 'admin'))
            .slice(0, 8);

          const copySubmenu: ContextMenuEntry[] = [];
          if (targetMsg.body) {
            copySubmenu.push({
              kind: 'item',
              id: 'copy-body',
              label: 'کپی متن پیام',
              icon: <Copy className="w-4 h-4" />,
              shortcut: 'Ctrl+C',
              shortcutKey: 'ctrl+c',
              onSelect: () => copyText(targetMsg.body || '', 'متن پیام کپی شد.'),
            });
          }
          if (targetMsg.attachmentName) {
            copySubmenu.push({
              kind: 'item',
              id: 'copy-file',
              label: 'کپی نام فایل',
              description: targetMsg.attachmentName,
              icon: <FileText className="w-4 h-4" />,
              onSelect: () =>
                copyText(targetMsg.attachmentName || '', 'نام فایل کپی شد.'),
            });
          }
          copySubmenu.push({
            kind: 'item',
            id: 'copy-meta',
            label: 'کپی با نام و زمان',
            icon: <Info className="w-4 h-4" />,
            onSelect: () =>
              copyText(
                `[${formatShortTime(targetMsg.createdAt)}] ${targetMsg.sender.displayName}: ${
                  targetMsg.body || targetMsg.attachmentName || 'فایل پیوست'
                }`,
                'پیام با مشخصات کپی شد.'
              ),
          });
          if (targetMsg.sender.username) {
            copySubmenu.push({
              kind: 'item',
              id: 'copy-sender-handle',
              label: `کپی @${targetMsg.sender.username}`,
              icon: <MessageCircle className="w-4 h-4" />,
              onSelect: () =>
                copyText(
                  `@${targetMsg.sender.username}`,
                  `کپی شد: @${targetMsg.sender.username}`
                ),
            });
          }

          const items: ContextMenuEntry[] = [];

          if (canSend) {
            items.push({
              kind: 'item',
              id: 'reply',
              label: 'پاسخ دادن',
              icon: <Reply className="w-4 h-4" />,
              shortcut: 'R',
              shortcutKey: 'r',
              onSelect: () => {
                setEditingMsg(null);
                setReplyTo(targetMsg);
                textareaRef.current?.focus();
              },
            });
          }

          if (canEditMsg) {
            items.push({
              kind: 'item',
              id: 'edit',
              label: 'ویرایش پیام',
              icon: <Edit3 className="w-4 h-4" />,
              shortcut: 'E',
              shortcutKey: 'e',
              onSelect: () => {
                setReplyTo(null);
                setEditingMsg(targetMsg);
                setDraft(targetMsg.body || '');
                textareaRef.current?.focus();
              },
            });
          }

          if (canPin) {
            items.push({
              kind: 'item',
              id: 'pin',
              label: targetMsg.isPinned ? 'برداشتن سنجاق' : 'سنجاق کردن',
              icon: targetMsg.isPinned ? (
                <PinOff className="w-4 h-4" />
              ) : (
                <Pin className="w-4 h-4" />
              ),
              shortcut: 'P',
              shortcutKey: 'p',
              onSelect: () => void onTogglePin(targetMsg.id, !targetMsg.isPinned),
            });
          }

          items.push({
            kind: 'item',
            id: 'copy-menu',
            label: 'کپی',
            icon: <Copy className="w-4 h-4" />,
            shortcut: 'Ctrl+C',
            shortcutKey: 'c',
            submenu: copySubmenu,
            onSelect: targetMsg.body
              ? () => copyText(targetMsg.body || '', 'متن پیام کپی شد.')
              : undefined,
          });

          if (onForwardMessage && forwardTargets.length > 0 && (targetMsg.body || targetMsg.attachmentName)) {
            items.push({
              kind: 'item',
              id: 'forward',
              label: 'ارسال به گفتگوی دیگر',
              icon: <Forward className="w-4 h-4" />,
              submenu: forwardTargets.map((conv) => ({
                kind: 'item',
                id: `fwd-${conv.id}`,
                label: conv.isSavedMessages ? 'پیام‌های ذخیره‌شده' : conv.title,
                description:
                  conv.type === 'channel'
                    ? 'کانال'
                    : conv.type === 'group'
                      ? 'گروه'
                      : conv.isSavedMessages
                        ? 'فضای شخصی'
                        : 'چت شخصی',
                swatchColor: conv.avatarColor,
                onSelect: () => void onForwardMessage(targetMsg, conv.id),
              })),
            });
          }

          if (onSaveToSaved && !conversation.isSavedMessages && (targetMsg.body || targetMsg.attachmentName)) {
            items.push({
              kind: 'item',
              id: 'save',
              label: 'ذخیره در پیام‌های ذخیره‌شده',
              icon: <Bookmark className="w-4 h-4" />,
              shortcut: 'S',
              shortcutKey: 's',
              onSelect: () => void onSaveToSaved(targetMsg),
            });
          }

          if (targetMsg.hasAttachment && targetMsg.attachmentName) {
            items.push({ kind: 'separator', id: 'sep-att' });
            items.push({
              kind: 'item',
              id: 'download-att',
              label: 'دانلود فایل پیوست',
              description: `${targetMsg.attachmentName} · ${formatFileSize(targetMsg.attachmentSize)}`,
              icon: <Download className="w-4 h-4" />,
              onSelect: () =>
                void downloadAttachment(targetMsg.id, targetMsg.attachmentName!).catch(
                  (err) =>
                    onNotify?.(
                      err instanceof Error ? err.message : 'خطا در دانلود فایل.',
                      'error'
                    )
                ),
            });
          }

          items.push({ kind: 'separator', id: 'sep-more' });

          if (targetMsg.replyTo) {
            items.push({
              kind: 'item',
              id: 'jump-reply',
              label: 'پرش به پیام مرجع',
              icon: <CornerUpLeft className="w-4 h-4" />,
              onSelect: () => scrollToMessage(targetMsg.replyTo!.id),
            });
          }

          if (targetMsg.body) {
            items.push({
              kind: 'item',
              id: 'select-text',
              label: 'انتخاب متن پیام',
              icon: <TextSelect className="w-4 h-4" />,
              onSelect: () => selectMessageBodyText(targetMsg.id),
            });
          }

          items.push({
            kind: 'item',
            id: 'multi-select',
            label: 'انتخاب چندتایی پیام‌ها',
            icon: <CheckSquare className="w-4 h-4" />,
            onSelect: () => {
              setSelectMode(true);
              setSelectedIds(new Set([targetMsg.id]));
            },
          });

          if (canDeleteMsg) {
            items.push({ kind: 'separator', id: 'sep-danger' });
            items.push({
              kind: 'item',
              id: 'delete',
              label: 'حذف پیام',
              confirmLabel: 'کلیک دوباره برای حذف پیام',
              icon: <Trash2 className="w-4 h-4" />,
              tone: 'danger',
              shortcut: 'Del',
              shortcutKey: 'delete',
              onSelect: () => void onDeleteMessage(targetMsg.id),
            });
          }

          const statusMeta = targetMsg.isPinned
            ? 'سنجاق‌شده'
            : targetMsg.isEdited
              ? 'ویرایش‌شده'
              : isMineMsg && !conversation.isSavedMessages && conversation.type !== 'channel'
                ? isReadMsg
                  ? 'خوانده‌شده'
                  : 'ارسال‌شده'
                : undefined;

          return (
            <ContextMenu
              open
              x={contextMenu.x}
              y={contextMenu.y}
              width={268}
              header={{
                title: targetMsg.sender.displayName,
                subtitle: formatShortTime(targetMsg.createdAt),
                meta: statusMeta,
                swatchColor: targetMsg.sender.avatarColor,
              }}
              reactions={
                conversation.isMember
                  ? {
                      emojis: QUICK_EMOJIS,
                      activeEmojis: targetMsg.reactions
                        .filter((r) => r.reactedByMe)
                        .map((r) => r.emoji),
                      onSelect: (emoji) => void onToggleReaction(targetMsg.id, emoji),
                    }
                  : undefined
              }
              items={items}
              onClose={() => setContextMenu(null)}
            />
          );
        }

        if (contextMenu.type === 'sender') {
          const { sender } = contextMenu;
          const isSelf = sender.id === currentUserId;
          const items: ContextMenuEntry[] = [];
          if (!isSelf && onStartDirectChat) {
            items.push({
              kind: 'item',
              id: 'dm-sender',
              label: 'شروع گفتگوی شخصی',
              icon: <MessageCircle className="w-4 h-4" />,
              tone: 'accent',
              onSelect: () => void onStartDirectChat(sender.id),
            });
          }
          if (sender.username) {
            items.push({
              kind: 'item',
              id: 'copy-user',
              label: 'کپی نام کاربری',
              description: `@${sender.username}`,
              icon: <Copy className="w-4 h-4" />,
              onSelect: () =>
                copyText(`@${sender.username}`, `کپی شد: @${sender.username}`),
            });
          }
          items.push({
            kind: 'item',
            id: 'filter-sender',
            label: 'جستجو در نام فرستنده',
            icon: <Search className="w-4 h-4" />,
            onSelect: () => {
              setSearchOpen(true);
              setSearchQuery(sender.displayName);
            },
          });

          return (
            <ContextMenu
              open
              x={contextMenu.x}
              y={contextMenu.y}
              width={240}
              header={{
                title: sender.displayName,
                subtitle: sender.username ? `@${sender.username}` : undefined,
                swatchColor: sender.avatarColor,
              }}
              items={items}
              onClose={() => setContextMenu(null)}
            />
          );
        }

        // Empty chat canvas context menu
        const canvasItems: ContextMenuEntry[] = [
          {
            kind: 'item',
            id: 'canvas-search',
            label: 'جستجو در گفتگو',
            icon: <Search className="w-4 h-4" />,
            onSelect: () => {
              setSearchOpen(true);
              setSearchQuery('');
            },
          },
          {
            kind: 'item',
            id: 'canvas-info',
            label: 'اطلاعات گفتگو',
            icon: <Info className="w-4 h-4" />,
            onSelect: onToggleInfo,
          },
        ];

        if (latestPinned) {
          canvasItems.push({
            kind: 'item',
            id: 'canvas-pinned',
            label: 'رفتن به پیام سنجاق‌شده',
            description:
              latestPinned.body || latestPinned.attachmentName || 'فایل پیوست',
            icon: <Pin className="w-4 h-4" />,
            onSelect: () => scrollToMessage(latestPinned.id),
          });
        }

        if (messages.length > 0) {
          canvasItems.push({
            kind: 'item',
            id: 'canvas-bottom',
            label: 'پرش به آخرین پیام',
            icon: <ArrowDown className="w-4 h-4" />,
            onSelect: () =>
              scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' }),
          });
        }

        if (canSend) {
          canvasItems.push({ kind: 'separator', id: 'canvas-sep' });
          canvasItems.push({
            kind: 'item',
            id: 'canvas-attach',
            label: 'پیوست فایل جدید',
            icon: <Paperclip className="w-4 h-4" />,
            onSelect: () => fileInputRef.current?.click(),
          });
        }

        if (messages.some((m) => !m.isDeleted)) {
          canvasItems.push({
            kind: 'item',
            id: 'canvas-select',
            label: 'حالت انتخاب چندتایی',
            icon: <CheckSquare className="w-4 h-4" />,
            onSelect: () => {
              setSelectMode(true);
              setSelectedIds(new Set());
            },
          });
        }

        if (conversation.handle) {
          canvasItems.push({ kind: 'separator', id: 'canvas-sep2' });
          canvasItems.push({
            kind: 'item',
            id: 'canvas-copy-handle',
            label: `کپی آیدی @${conversation.handle}`,
            icon: <Copy className="w-4 h-4" />,
            onSelect: () =>
              copyText(
                `@${conversation.handle}`,
                `کپی شد: @${conversation.handle}`
              ),
          });
        }

        return (
          <ContextMenu
            open
            x={contextMenu.x}
            y={contextMenu.y}
            width={248}
            header={{
              title: conversation.title,
              subtitle:
                conversation.type === 'channel'
                  ? 'کانال'
                  : conversation.type === 'group'
                    ? 'گروه'
                    : conversation.isSavedMessages
                      ? 'پیام‌های ذخیره‌شده'
                      : 'چت شخصی',
              meta: `${messages.filter((m) => !m.isDeleted).length.toLocaleString('fa-IR')} پیام`,
              icon:
                conversation.type === 'channel' ? (
                  <Megaphone className="w-4 h-4" />
                ) : conversation.type === 'group' ? (
                  <Users className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                ),
            }}
            items={canvasItems}
            onClose={() => setContextMenu(null)}
          />
        );
      })()}
    </section>
  );
}
