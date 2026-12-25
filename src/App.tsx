import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Megaphone, X } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { ChatSidebar } from './components/ChatSidebar.tsx';
import { ChatWindow } from './components/ChatWindow.tsx';
import { ChatInfoDrawer } from './components/ChatInfoDrawer.tsx';
import {
  AddMembersModal,
  CreateConversationModal,
  EditConversationModal,
  EditProfileModal,
  ImageLightboxModal,
  NewDirectChatModal,
  UpdateCredentialsModal,
} from './components/ChatModals.tsx';
import {
  clearAttachmentBlobCache,
  primeAttachmentBlobCache,
} from './components/AttachmentView.tsx';
import {
  addMembersApi,
  createConversationApi,
  deleteMessageApi,
  discoverConversationsApi,
  fetchConversationDetailsApi,
  fetchConversationsApi,
  fetchMessagesApi,
  joinConversationApi,
  leaveConversationApi,
  markReadApi,
  openDirectChatApi,
  removeMemberApi,
  sendMessageApi,
  toggleReactionApi,
  updateConversationApi,
  updateMemberRoleApi,
  updateMessageApi,
} from './lib/chatApi.ts';
import { ChatWebSocketClient } from './lib/wsClient.ts';
import { getSessionToken } from './lib/session.ts';
import {
  CHUNKED_THRESHOLD_BYTES,
  createResumableUpload,
  type ChunkedUploadController,
  type ChunkedUploadProgress,
} from './lib/chunkedUploadClient.ts';
import {
  ActiveUploadTray,
  type ActiveChatUploadItem,
} from './components/ActiveUploadTray.tsx';
import type {
  ChatMessage,
  ConversationDetails,
  ConversationFilter,
  ConversationSummary,
  ServerWsEvent,
} from './types/chat.ts';
import type { ToastMessage } from './types/drive.ts';
import type { AdminBroadcastEvent } from './types/admin.ts';
import { AdminPanel } from './components/admin/AdminPanel.tsx';

function MessengerApp({
  darkMode,
  onToggleDark,
}: {
  darkMode: boolean;
  onToggleDark: () => void;
}) {
  const { profile, loading, signOut, updateProfile, updateCredentials } = useAuth();

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [discoverResults, setDiscoverResults] = useState<ConversationSummary[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [filter, setFilter] = useState<ConversationFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [previewConv, setPreviewConv] = useState<ConversationSummary | null>(null);
  const [activeDetails, setActiveDetails] = useState<ConversationDetails | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [mediaMessages, setMediaMessages] = useState<ChatMessage[]>([]);

  const [onlineUserIds, setOnlineUserIds] = useState<Set<number>>(new Set());
  const [typingByConv, setTypingByConv] = useState<Record<number, Map<number, string>>>({});

  const [newDirectOpen, setNewDirectOpen] = useState(false);
  const [createType, setCreateType] = useState<'group' | 'channel' | null>(null);
  const [editConvOpen, setEditConvOpen] = useState(false);
  const [addMembersOpen, setAddMembersOpen] = useState(false);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{
    url: string;
    name: string;
    messageId: number;
  } | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [adminOpen, setAdminOpen] = useState<boolean>(() => {
    try {
      return window.location.hash === '#/admin';
    } catch {
      return false;
    }
  });
  const [announcement, setAnnouncement] = useState<AdminBroadcastEvent | null>(null);
  const [pinnedConvIds, setPinnedConvIds] = useState<Set<number>>(() => {
    try {
      const raw = localStorage.getItem('abr_pinned_convs');
      const arr = raw ? (JSON.parse(raw) as unknown) : [];
      return new Set(Array.isArray(arr) ? arr.filter((n): n is number => typeof n === 'number') : []);
    } catch {
      return new Set();
    }
  });
  const [mutedConvIds, setMutedConvIds] = useState<Set<number>>(() => {
    try {
      const raw = localStorage.getItem('abr_muted_convs');
      const arr = raw ? (JSON.parse(raw) as unknown) : [];
      return new Set(Array.isArray(arr) ? arr.filter((n): n is number => typeof n === 'number') : []);
    } catch {
      return new Set();
    }
  });

  const wsClientRef = useRef<ChatWebSocketClient | null>(null);
  const activeConvIdRef = useRef<number | null>(null);
  const profileIdRef = useRef<number | null>(null);
  const typingClearTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const uploadControllersRef = useRef<Map<string, ChunkedUploadController<ChatMessage>>>(
    new Map()
  );
  const tempSeqRef = useRef(0);
  const pendingMessagesByConvRef = useRef<Map<number, ChatMessage[]>>(new Map());
  const pendingPreviewUrlsRef = useRef<Map<string, { url: string; isImage: boolean }>>(
    new Map()
  );
  const failedPayloadsRef = useRef<
    Map<
      string,
      {
        conversationId: number;
        body: string;
        replyToId: number | null;
        replyTo: ChatMessage['replyTo'];
        file: File | null;
      }
    >
  >(new Map());
  const messagesRef = useRef<ChatMessage[]>([]);
  const [activeUploads, setActiveUploads] = useState<ActiveChatUploadItem[]>([]);

  activeConvIdRef.current = activeConvId;
  profileIdRef.current = profile?.id ?? null;
  messagesRef.current = messages;

  const pushToast = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3200);
    },
    []
  );

  const sortConversations = useCallback((list: ConversationSummary[]) => {
    return [...list].sort((a, b) => {
      const tA = new Date(a.lastMessageAt || a.createdAt).getTime();
      const tB = new Date(b.lastMessageAt || b.createdAt).getTime();
      return tB - tA;
    });
  }, []);

  const loadConversations = useCallback(async () => {
    if (!profileIdRef.current) return;
    try {
      const res = await fetchConversationsApi();
      setConversations(sortConversations(res.conversations));
      setOnlineUserIds(new Set(res.onlineUserIds));
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'خطا در بارگذاری گفتگوها.',
        'error'
      );
    }
  }, [pushToast, sortConversations]);

  const loadDetailsAndMedia = useCallback(async (convId: number) => {
    try {
      const [detRes, medRes] = await Promise.all([
        fetchConversationDetailsApi(convId),
        fetchMessagesApi(convId, { mediaOnly: true, limit: 50 }),
      ]);
      if (activeConvIdRef.current === convId) {
        setActiveDetails(detRes.conversation);
        setMediaMessages(medRes.messages);
      }
    } catch {
      // Ignore transient errors
    }
  }, []);

  const openConversationMessages = useCallback(
    async (conv: ConversationSummary) => {
      setActiveConvId(conv.id);
      setPreviewConv(conv.isMember ? null : conv);
      setLoadingMessages(true);
      setHasMore(false);
      setMessages([]);
      setActiveDetails(null);
      setMediaMessages([]);

      try {
        const res = await fetchMessagesApi(conv.id, { limit: 50 });
        if (activeConvIdRef.current !== conv.id) return;
        const pendingForConv = pendingMessagesByConvRef.current.get(conv.id) || [];
        const serverIds = new Set(res.messages.map((m) => m.id));
        const unconfirmed = pendingForConv.filter((pm) => !serverIds.has(pm.id));
        setMessages([...res.messages, ...unconfirmed]);
        setHasMore(res.hasMore);

        if (conv.isMember && res.messages.length > 0) {
          const lastId = res.messages[res.messages.length - 1].id;
          void markReadApi(conv.id, lastId).catch(() => {});
          setConversations((prev) =>
            prev.map((c) => (c.id === conv.id ? { ...c, unreadCount: 0 } : c))
          );
        }
        void loadDetailsAndMedia(conv.id);
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'خطا در دریافت پیام‌ها.',
          'error'
        );
      } finally {
        if (activeConvIdRef.current === conv.id) {
          setLoadingMessages(false);
        }
      }
    },
    [loadDetailsAndMedia, pushToast]
  );

  // Initial conversations load on login
  useEffect(() => {
    if (!profile) {
      setConversations([]);
      setMessages([]);
      setActiveConvId(null);
      setPreviewConv(null);
      setActiveDetails(null);
      setOnlineUserIds(new Set());
      setTypingByConv({});
      for (const ctrl of uploadControllersRef.current.values()) {
        ctrl.pause();
      }
      uploadControllersRef.current.clear();
      for (const entry of pendingPreviewUrlsRef.current.values()) {
        URL.revokeObjectURL(entry.url);
      }
      pendingPreviewUrlsRef.current.clear();
      pendingMessagesByConvRef.current.clear();
      failedPayloadsRef.current.clear();
      setActiveUploads([]);
      clearAttachmentBlobCache();
      return;
    }
    void loadConversations();
  }, [profile?.id, loadConversations]);

  // Discover public groups & channels
  useEffect(() => {
    if (!profile || filter !== 'discover') return;
    let active = true;
    setDiscoverLoading(true);
    const timer = setTimeout(() => {
      discoverConversationsApi(searchQuery)
        .then((res) => {
          if (active) setDiscoverResults(res.conversations);
        })
        .catch(() => {
          if (active) setDiscoverResults([]);
        })
        .finally(() => {
          if (active) setDiscoverLoading(false);
        });
    }, 220);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [profile?.id, filter, searchQuery]);

  // Handle real-time WebSocket events
  const handleWsEvent = useCallback(
    (event: ServerWsEvent) => {
      const myId = profileIdRef.current;
      switch (event.type) {
        case 'presence:init':
          setOnlineUserIds(new Set(event.onlineUserIds));
          break;

        case 'presence:update':
          setOnlineUserIds((prev) => {
            const next = new Set(prev);
            if (event.online) next.add(event.userId);
            else next.delete(event.userId);
            return next;
          });
          if (!event.online) {
            setConversations((prev) =>
              prev.map((c) =>
                c.peerUser && c.peerUser.id === event.userId
                  ? { ...c, peerUser: { ...c.peerUser, lastSeenAt: event.lastSeenAt } }
                  : c
              )
            );
          }
          break;

        case 'conversation:created':
          setConversations((prev) => {
            if (prev.some((c) => c.id === event.conversation.id)) return prev;
            return sortConversations([event.conversation, ...prev]);
          });
          break;

        case 'conversation:updated':
          setConversations((prev) =>
            prev.map((c) =>
              c.id === event.conversationId
                ? {
                    ...c,
                    ...(event.patch.title !== undefined ? { title: event.patch.title } : {}),
                    ...(event.patch.description !== undefined
                      ? { description: event.patch.description }
                      : {}),
                    ...(event.patch.handle !== undefined ? { handle: event.patch.handle } : {}),
                    ...(event.patch.isPublic !== undefined
                      ? { isPublic: event.patch.isPublic }
                      : {}),
                    ...(event.patch.avatarColor !== undefined
                      ? { avatarColor: event.patch.avatarColor }
                      : {}),
                    ...(event.patch.memberCount !== undefined
                      ? { memberCount: event.patch.memberCount }
                      : {}),
                  }
                : c
            )
          );
          if (activeConvIdRef.current === event.conversationId) {
            void loadDetailsAndMedia(event.conversationId);
          }
          break;

        case 'conversation:removed':
          setConversations((prev) => prev.filter((c) => c.id !== event.conversationId));
          if (activeConvIdRef.current === event.conversationId) {
            setActiveConvId(null);
            setActiveDetails(null);
            setMessages([]);
            setInfoOpen(false);
          }
          break;

        case 'message:created': {
          const { conversationId, message, clientTempId } = event;
          const isActive = activeConvIdRef.current === conversationId;
          const isMine = message.senderId === myId;
          const snippet = message.body
            ? message.body.slice(0, 120)
            : message.attachmentName
              ? `📎 ${message.attachmentName}`
              : '';

          // Reconcile pending preview URL & pending registry
          if (clientTempId) {
            const pendingList = pendingMessagesByConvRef.current.get(conversationId);
            if (pendingList) {
              const filtered = pendingList.filter((m) => m.clientTempId !== clientTempId);
              if (filtered.length > 0) {
                pendingMessagesByConvRef.current.set(conversationId, filtered);
              } else {
                pendingMessagesByConvRef.current.delete(conversationId);
              }
            }
            failedPayloadsRef.current.delete(clientTempId);
            const preview = pendingPreviewUrlsRef.current.get(clientTempId);
            if (preview) {
              pendingPreviewUrlsRef.current.delete(clientTempId);
              if (preview.isImage) {
                primeAttachmentBlobCache(message.id, preview.url);
              } else {
                setTimeout(() => URL.revokeObjectURL(preview.url), 1000);
              }
            }
          }

          // Clear sender typing indicator
          setTypingByConv((prev) => {
            const cur = prev[conversationId];
            if (!cur || !cur.has(message.senderId)) return prev;
            const nextMap = new Map(cur);
            nextMap.delete(message.senderId);
            return { ...prev, [conversationId]: nextMap };
          });

          setConversations((prev) => {
            const exists = prev.some((c) => c.id === conversationId);
            if (!exists) return prev;
            const updated = prev.map((c) =>
              c.id === conversationId
                ? {
                    ...c,
                    lastMessageId: message.id,
                    lastMessageText: snippet,
                    lastMessageSenderId: message.senderId,
                    lastMessageAt: message.createdAt,
                    unreadCount:
                      isActive || isMine || c.isSavedMessages ? 0 : c.unreadCount + 1,
                  }
                : c
            );
            return sortConversations(updated);
          });

          if (isActive) {
            setMessages((prev) => {
              const hasReal = prev.some((m) => m.id === message.id);
              if (hasReal) {
                if (clientTempId) {
                  return prev.filter((m) => m.clientTempId !== clientTempId);
                }
                return prev;
              }
              if (clientTempId) {
                const idx = prev.findIndex((m) => m.clientTempId === clientTempId);
                if (idx !== -1) {
                  const next = [...prev];
                  next[idx] = { ...message, localStatus: 'sent' };
                  return next;
                }
              }
              return [...prev, message];
            });
            if (message.hasAttachment) {
              setMediaMessages((prev) =>
                prev.some((m) => m.id === message.id) ? prev : [...prev, message]
              );
            }
            if (!isMine) {
              void markReadApi(conversationId, message.id).catch(() => {});
            }
          }
          break;
        }

        case 'message:updated':
          if (activeConvIdRef.current === event.conversationId) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === event.message.id
                  ? { ...event.message, reactions: m.reactions }
                  : m
              )
            );
          }
          if (event.conversationLastUpdated) {
            const snippet = event.message.body
              ? event.message.body.slice(0, 120)
              : event.message.attachmentName
                ? `📎 ${event.message.attachmentName}`
                : '';
            setConversations((prev) =>
              prev.map((c) =>
                c.id === event.conversationId && c.lastMessageId === event.message.id
                  ? { ...c, lastMessageText: snippet }
                  : c
              )
            );
          }
          break;

        case 'message:deleted':
          if (activeConvIdRef.current === event.conversationId) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === event.messageId
                  ? {
                      ...m,
                      body: null,
                      attachmentName: null,
                      attachmentMime: null,
                      attachmentSize: null,
                      hasAttachment: false,
                      isPinned: false,
                      isDeleted: true,
                      reactions: [],
                    }
                  : m
              )
            );
            setMediaMessages((prev) => prev.filter((m) => m.id !== event.messageId));
          }
          if (event.lastMessageSnippet) {
            setConversations((prev) =>
              prev.map((c) =>
                c.id === event.conversationId && c.lastMessageId === event.messageId
                  ? { ...c, lastMessageText: event.lastMessageSnippet }
                  : c
              )
            );
          }
          break;

        case 'message:reaction':
          if (activeConvIdRef.current === event.conversationId) {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== event.messageId) return m;
                const existing = m.reactions.find((r) => r.emoji === event.emoji);
                const toggledByMe = event.actorUserId === myId;
                let nextReactions = m.reactions.filter((r) => r.emoji !== event.emoji);
                if (event.count > 0) {
                  nextReactions.push({
                    emoji: event.emoji,
                    count: event.count,
                    reactedByMe: toggledByMe
                      ? !(existing?.reactedByMe || false)
                      : existing?.reactedByMe || false,
                  });
                }
                return { ...m, reactions: nextReactions };
              })
            );
          }
          break;

        case 'message:read':
          if (event.userId !== myId) {
            setConversations((prev) =>
              prev.map((c) =>
                c.id === event.conversationId
                  ? {
                      ...c,
                      peerLastReadMessageId: Math.max(
                        c.peerLastReadMessageId,
                        event.lastReadMessageId
                      ),
                    }
                  : c
              )
            );
          }
          break;

        case 'typing': {
          const key = `${event.conversationId}:${event.userId}`;
          const prevTimer = typingClearTimersRef.current.get(key);
          if (prevTimer) {
            clearTimeout(prevTimer);
            typingClearTimersRef.current.delete(key);
          }
          setTypingByConv((prev) => {
            const nextMap = new Map(prev[event.conversationId] || []);
            if (event.isTyping) {
              nextMap.set(event.userId, event.displayName);
            } else {
              nextMap.delete(event.userId);
            }
            return { ...prev, [event.conversationId]: nextMap };
          });
          if (event.isTyping) {
            const timer = setTimeout(() => {
              typingClearTimersRef.current.delete(key);
              setTypingByConv((prev) => {
                const cur = prev[event.conversationId];
                if (!cur || !cur.has(event.userId)) return prev;
                const nextMap = new Map(cur);
                nextMap.delete(event.userId);
                return { ...prev, [event.conversationId]: nextMap };
              });
            }, 4000);
            typingClearTimersRef.current.set(key, timer);
          }
          break;
        }

        case 'admin:broadcast':
          setAnnouncement(event);
          break;
      }
    },
    [loadDetailsAndMedia, sortConversations]
  );

  // Manage real WebSocket lifecycle
  useEffect(() => {
    if (!profile) {
      wsClientRef.current?.disconnect();
      wsClientRef.current = null;
      return;
    }

    const client = new ChatWebSocketClient(handleWsEvent, () => {
      void loadConversations();
      const convId = activeConvIdRef.current;
      if (convId) {
        void fetchMessagesApi(convId, { limit: 50 })
          .then((res) => {
            if (activeConvIdRef.current === convId) {
              const pendingForConv = pendingMessagesByConvRef.current.get(convId) || [];
              const serverIds = new Set(res.messages.map((m) => m.id));
              const unconfirmed = pendingForConv.filter((pm) => !serverIds.has(pm.id));
              setMessages([...res.messages, ...unconfirmed]);
              setHasMore(res.hasMore);
            }
          })
          .catch(() => {
            // Ignore transient reconnect fetch errors
          });
      }
    });
    wsClientRef.current = client;
    client.connect();

    return () => {
      client.disconnect();
      wsClientRef.current = null;
      for (const t of typingClearTimersRef.current.values()) clearTimeout(t);
      typingClearTimersRef.current.clear();
    };
  }, [profile?.id, handleWsEvent, loadConversations]);

  const activeConversation = useMemo(() => {
    if (!activeConvId) return null;
    return (
      conversations.find((c) => c.id === activeConvId) ||
      (previewConv?.id === activeConvId ? previewConv : null)
    );
  }, [activeConvId, conversations, previewConv]);

  const typingNamesMap = useMemo(() => {
    const out: Record<number, string[]> = {};
    for (const [cid, m] of Object.entries(typingByConv)) {
      const names = Array.from(m.values());
      if (names.length > 0) out[Number(cid)] = names;
    }
    return out;
  }, [typingByConv]);

  const handleLoadOlder = async () => {
    if (!activeConvId || messages.length === 0 || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const oldestId = messages[0].id;
      const res = await fetchMessagesApi(activeConvId, {
        beforeId: oldestId,
        limit: 50,
      });
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const older = res.messages.filter((m) => !existingIds.has(m.id));
        return [...older, ...prev];
      });
      setHasMore(res.hasMore);
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'خطا در دریافت پیام‌های قدیمی‌تر.',
        'error'
      );
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleOpenSavedMessages = async () => {
    const saved = conversations.find((c) => c.isSavedMessages);
    if (saved) {
      await openConversationMessages(saved);
      return;
    }
    if (!profile) return;
    try {
      const res = await openDirectChatApi(profile.id);
      setConversations((prev) => sortConversations([res.conversation, ...prev]));
      await openConversationMessages(res.conversation);
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'خطا در باز کردن پیام‌های ذخیره‌شده.',
        'error'
      );
    }
  };

  const handleSelectDirectUser = async (targetUserId: number) => {
    try {
      const res = await openDirectChatApi(targetUserId);
      setConversations((prev) => {
        if (prev.some((c) => c.id === res.conversation.id)) return prev;
        return sortConversations([res.conversation, ...prev]);
      });
      setFilter('all');
      await openConversationMessages(res.conversation);
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'خطا در شروع گفتگوی شخصی.',
        'error'
      );
    }
  };

  const handleCreateGroupOrChannel = async (payload: {
    type: 'group' | 'channel';
    title: string;
    handle: string | null;
    description: string | null;
    isPublic: boolean;
    avatarColor: string;
    memberIds: number[];
  }) => {
    const res = await createConversationApi(payload);
    setConversations((prev) => {
      if (prev.some((c) => c.id === res.conversation.id)) return prev;
      return sortConversations([res.conversation, ...prev]);
    });
    setFilter('all');
    pushToast(
      payload.type === 'channel' ? 'کانال جدید ساخته شد.' : 'گروه جدید ساخته شد.',
      'success'
    );
    await openConversationMessages(res.conversation);
  };

  const removePendingMessage = useCallback(
    (conversationId: number, clientTempId: string) => {
      const list = pendingMessagesByConvRef.current.get(conversationId);
      if (list) {
        const next = list.filter((m) => m.clientTempId !== clientTempId);
        if (next.length > 0) pendingMessagesByConvRef.current.set(conversationId, next);
        else pendingMessagesByConvRef.current.delete(conversationId);
      }
      failedPayloadsRef.current.delete(clientTempId);
    },
    []
  );

  const reconcileConfirmedMessage = useCallback(
    (conversationId: number, serverMessage: ChatMessage, clientTempId: string) => {
      removePendingMessage(conversationId, clientTempId);

      const preview = pendingPreviewUrlsRef.current.get(clientTempId);
      if (preview) {
        pendingPreviewUrlsRef.current.delete(clientTempId);
        if (preview.isImage) {
          primeAttachmentBlobCache(serverMessage.id, preview.url);
        } else {
          setTimeout(() => URL.revokeObjectURL(preview.url), 1000);
        }
      }

      const snippet = serverMessage.body
        ? serverMessage.body.slice(0, 120)
        : serverMessage.attachmentName
          ? `📎 ${serverMessage.attachmentName}`
          : '';

      setConversations((prev) =>
        sortConversations(
          prev.map((c) => {
            if (c.id !== conversationId) return c;
            // Only overwrite lastMessageId if our message isn't older than a newer message
            if (c.lastMessageId && c.lastMessageId > serverMessage.id) {
              return c;
            }
            return {
              ...c,
              lastMessageId: serverMessage.id,
              lastMessageText: snippet,
              lastMessageSenderId: serverMessage.senderId,
              lastMessageAt: serverMessage.createdAt,
              unreadCount: 0,
            };
          })
        )
      );

      if (activeConvIdRef.current === conversationId) {
        setMessages((prev) => {
          const hasReal = prev.some((m) => m.id === serverMessage.id);
          if (hasReal) {
            return prev.filter((m) => m.clientTempId !== clientTempId);
          }
          const idx = prev.findIndex((m) => m.clientTempId === clientTempId);
          if (idx !== -1) {
            const next = [...prev];
            next[idx] = { ...serverMessage, localStatus: 'sent' };
            return next;
          }
          return [...prev, { ...serverMessage, localStatus: 'sent' }];
        });
        if (serverMessage.hasAttachment) {
          setMediaMessages((prev) =>
            prev.some((m) => m.id === serverMessage.id)
              ? prev
              : [...prev, serverMessage]
          );
        }
      }
    },
    [removePendingMessage, sortConversations]
  );

  const markOptimisticMessageFailed = useCallback(
    (conversationId: number, clientTempId: string, errorText: string) => {
      const list = pendingMessagesByConvRef.current.get(conversationId);
      if (list) {
        pendingMessagesByConvRef.current.set(
          conversationId,
          list.map((m) =>
            m.clientTempId === clientTempId
              ? {
                  ...m,
                  localStatus: 'failed',
                  localError: errorText,
                  localUploadProgress: null,
                }
              : m
          )
        );
      }
      if (activeConvIdRef.current === conversationId) {
        setMessages((prev) =>
          prev.map((m) =>
            m.clientTempId === clientTempId
              ? {
                  ...m,
                  localStatus: 'failed',
                  localError: errorText,
                  localUploadProgress: null,
                }
              : m
          )
        );
      }
    },
    []
  );

  const updateUploadItemProgress = useCallback(
    (localId: string, progress: ChunkedUploadProgress) => {
      setActiveUploads((prev) =>
        prev.map((item) =>
          item.localId === localId ? { ...item, progress } : item
        )
      );
      const rounded = Math.round(progress.percent);
      let convId: number | null = null;
      for (const [cid, list] of pendingMessagesByConvRef.current.entries()) {
        if (list.some((m) => m.clientTempId === localId)) {
          convId = cid;
          break;
        }
      }
      if (convId !== null && activeConvIdRef.current === convId) {
        setMessages((prev) => {
          const idx = prev.findIndex((m) => m.clientTempId === localId);
          if (idx === -1) return prev;
          if (prev[idx].localUploadProgress === rounded) return prev;
          const next = [...prev];
          next[idx] = { ...next[idx], localUploadProgress: rounded };
          return next;
        });
      }
    },
    []
  );

  const attachChunkedCompletion = useCallback(
    (
      localId: string,
      targetConvId: number,
      promise: Promise<ChatMessage>
    ) => {
      promise
        .then((msg) => {
          reconcileConfirmedMessage(targetConvId, msg, localId);
          uploadControllersRef.current.delete(localId);
          setTimeout(() => {
            setActiveUploads((prev) => prev.filter((u) => u.localId !== localId));
          }, 5000);
        })
        .catch((err) => {
          if ((err as Error)?.name === 'AbortError') return;
          const message = err instanceof Error ? err.message : 'آپلود فایل ناموفق بود.';
          markOptimisticMessageFailed(targetConvId, localId, message);
          pushToast(message, 'error');
        });
    },
    [markOptimisticMessageFailed, pushToast, reconcileConfirmedMessage]
  );

  const handlePauseUpload = useCallback((localId: string) => {
    uploadControllersRef.current.get(localId)?.pause();
  }, []);

  const handleResumeUpload = useCallback(
    (localId: string) => {
      const ctrl = uploadControllersRef.current.get(localId);
      if (!ctrl) return;
      const target = activeUploads.find((u) => u.localId === localId);
      if (!target) return;
      const convId = Number((target as ActiveChatUploadItem & { _convId?: number })._convId);
      const nextPromise = ctrl.resume();
      attachChunkedCompletion(localId, convId, nextPromise);
    },
    [activeUploads, attachChunkedCompletion]
  );

  const handleCancelUpload = useCallback(
    (localId: string) => {
      const ctrl = uploadControllersRef.current.get(localId);
      uploadControllersRef.current.delete(localId);
      if (ctrl) {
        void ctrl.cancel();
      }
      for (const [cid] of pendingMessagesByConvRef.current.entries()) {
        removePendingMessage(cid, localId);
      }
      const preview = pendingPreviewUrlsRef.current.get(localId);
      if (preview) {
        URL.revokeObjectURL(preview.url);
        pendingPreviewUrlsRef.current.delete(localId);
      }
      setMessages((prev) => prev.filter((m) => m.clientTempId !== localId));
      setTimeout(() => {
        setActiveUploads((prev) => prev.filter((u) => u.localId !== localId));
      }, 1500);
    },
    [removePendingMessage]
  );

  const handleDismissUpload = useCallback((localId: string) => {
    uploadControllersRef.current.delete(localId);
    setActiveUploads((prev) => prev.filter((u) => u.localId !== localId));
  }, []);

  const buildOptimisticMessage = useCallback(
    (
      targetConvId: number,
      payload: {
        body: string;
        replyToId: number | null;
        replyTo?: ChatMessage['replyTo'];
        file: File | null;
      },
      clientTempId: string
    ): ChatMessage => {
      const nowIso = new Date().toISOString();
      tempSeqRef.current += 1;
      const tempId = -(Date.now() * 100 + (tempSeqRef.current % 100));

      let localPreviewUrl: string | null = null;
      if (payload.file) {
        const mime = (payload.file.type || '').toLowerCase();
        const isImage = mime.startsWith('image/') && mime !== 'image/svg+xml';
        const isInline = isImage || mime.startsWith('video/') || mime.startsWith('audio/');
        if (isInline) {
          try {
            localPreviewUrl = URL.createObjectURL(payload.file);
            pendingPreviewUrlsRef.current.set(clientTempId, {
              url: localPreviewUrl,
              isImage,
            });
          } catch {
            localPreviewUrl = null;
          }
        }
      }

      const replyPreview =
        payload.replyTo !== undefined
          ? payload.replyTo
          : payload.replyToId
            ? (() => {
                const refMsg = messagesRef.current.find((m) => m.id === payload.replyToId);
                return refMsg
                  ? {
                      id: refMsg.id,
                      senderName: refMsg.sender.displayName,
                      body: refMsg.body,
                      attachmentName: refMsg.attachmentName,
                      isDeleted: refMsg.isDeleted,
                    }
                  : null;
              })()
            : null;

      return {
        id: tempId,
        conversationId: targetConvId,
        senderId: profile?.id || 0,
        sender: {
          id: profile?.id || 0,
          username: profile?.username || null,
          displayName: profile?.displayName || profile?.username || 'شما',
          bio: profile?.bio || null,
          avatarColor: profile?.avatarColor || '#0284c7',
          lastSeenAt: nowIso,
          isOnline: true,
        },
        replyToId: payload.replyToId,
        replyTo: replyPreview,
        body: payload.body || null,
        attachmentName: payload.file ? payload.file.name : null,
        attachmentMime: payload.file ? payload.file.type || 'application/octet-stream' : null,
        attachmentSize: payload.file ? payload.file.size : null,
        hasAttachment: Boolean(payload.file),
        isEdited: false,
        isPinned: false,
        isDeleted: false,
        reactions: [],
        createdAt: nowIso,
        updatedAt: nowIso,
        clientTempId,
        localStatus: 'sending',
        localError: null,
        localPreviewUrl,
        localUploadProgress:
          payload.file && payload.file.size > CHUNKED_THRESHOLD_BYTES ? 0 : null,
      };
    },
    [profile]
  );

  const dispatchOptimisticSend = useCallback(
    (
      targetConvId: number,
      payload: {
        body: string;
        replyToId: number | null;
        replyTo?: ChatMessage['replyTo'];
        file: File | null;
      },
      existingClientTempId?: string
    ) => {
      const clientTempId =
        existingClientTempId ||
        `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

      const isRetry = Boolean(existingClientTempId);
      const snippet = payload.body
        ? payload.body.slice(0, 120)
        : payload.file
          ? `📎 ${payload.file.name}`
          : '';
      const nowIso = new Date().toISOString();

      if (isRetry) {
        // Flip failed bubble right back to 'sending' immediately
        const list = pendingMessagesByConvRef.current.get(targetConvId);
        if (list) {
          pendingMessagesByConvRef.current.set(
            targetConvId,
            list.map((m) =>
              m.clientTempId === clientTempId
                ? {
                    ...m,
                    localStatus: 'sending',
                    localError: null,
                    localUploadProgress:
                      payload.file && payload.file.size > CHUNKED_THRESHOLD_BYTES ? 0 : null,
                  }
                : m
            )
          );
        }
        if (activeConvIdRef.current === targetConvId) {
          setMessages((prev) =>
            prev.map((m) =>
              m.clientTempId === clientTempId
                ? {
                    ...m,
                    localStatus: 'sending',
                    localError: null,
                    localUploadProgress:
                      payload.file && payload.file.size > CHUNKED_THRESHOLD_BYTES ? 0 : null,
                  }
                : m
            )
          );
        }
      } else {
        const optimisticMsg = buildOptimisticMessage(targetConvId, payload, clientTempId);
        const existingPending = pendingMessagesByConvRef.current.get(targetConvId) || [];
        pendingMessagesByConvRef.current.set(targetConvId, [
          ...existingPending,
          optimisticMsg,
        ]);
        failedPayloadsRef.current.set(clientTempId, {
          conversationId: targetConvId,
          body: payload.body,
          replyToId: payload.replyToId,
          replyTo: optimisticMsg.replyTo,
          file: payload.file,
        });

        // Show message instantaneously in active timeline
        if (activeConvIdRef.current === targetConvId) {
          setMessages((prev) => [...prev, optimisticMsg]);
        }

        // Update conversation sidebar preview & sort immediately
        setConversations((prev) =>
          sortConversations(
            prev.map((c) =>
              c.id === targetConvId
                ? {
                    ...c,
                    lastMessageText: snippet,
                    lastMessageSenderId: profileIdRef.current,
                    lastMessageAt: nowIso,
                    unreadCount: 0,
                  }
                : c
            )
          )
        );
      }

      // Large files (> 4 MB) upload in background with chunked resumable parallel transfer
      if (payload.file && payload.file.size > CHUNKED_THRESHOLD_BYTES) {
        const convTitle =
          conversations.find((c) => c.id === targetConvId)?.title || 'گفتگو';
        const file = payload.file;

        const initialItem: ActiveChatUploadItem & { _convId?: number } = {
          localId: clientTempId,
          filename: file.name,
          conversationTitle: convTitle,
          _convId: targetConvId,
          progress: {
            uploadId: null,
            phase: 'initializing',
            loadedBytes: 0,
            totalBytes: file.size,
            percent: 0,
            speedBps: 0,
            etaSeconds: null,
            completedChunks: 0,
            totalChunks: Math.max(1, Math.ceil(file.size / (2 * 1024 * 1024))),
            resumedFromBytes: 0,
          },
        };

        setActiveUploads((prev) => [
          ...prev.filter((u) => u.localId !== clientTempId),
          initialItem,
        ]);

        const controller = createResumableUpload<ChatMessage>({
          file,
          scope: 'chat',
          conversationId: targetConvId,
          replyToId: payload.replyToId,
          body: payload.body,
          clientTempId,
          getAuthToken: () => getSessionToken(),
          onProgress: (progress) => updateUploadItemProgress(clientTempId, progress),
          parseCompleteResponse: (data) => data.message as ChatMessage,
        });

        uploadControllersRef.current.set(clientTempId, controller);
        attachChunkedCompletion(clientTempId, targetConvId, controller.promise);
        return;
      }

      // Fire regular message request in background — composer is NEVER blocked!
      sendMessageApi(targetConvId, {
        body: payload.body,
        replyToId: payload.replyToId,
        file: payload.file,
        clientTempId,
      })
        .then((res) => {
          reconcileConfirmedMessage(
            targetConvId,
            res.message,
            res.clientTempId || clientTempId
          );
        })
        .catch((err) => {
          const message = err instanceof Error ? err.message : 'خطا در ارسال پیام.';
          markOptimisticMessageFailed(targetConvId, clientTempId, message);
          pushToast(message, 'error');
        });
    },
    [
      attachChunkedCompletion,
      buildOptimisticMessage,
      conversations,
      markOptimisticMessageFailed,
      pushToast,
      reconcileConfirmedMessage,
      sortConversations,
      updateUploadItemProgress,
    ]
  );

  const handleSendMessage = useCallback(
    (payload: {
      body: string;
      replyToId: number | null;
      replyTo?: ChatMessage['replyTo'];
      file: File | null;
    }) => {
      if (!activeConvIdRef.current) return;
      dispatchOptimisticSend(activeConvIdRef.current, payload);
    },
    [dispatchOptimisticSend]
  );

  const handleRetryMessage = useCallback(
    (msg: ChatMessage) => {
      if (!msg.clientTempId) return;
      const saved = failedPayloadsRef.current.get(msg.clientTempId);
      if (!saved) return;
      dispatchOptimisticSend(saved.conversationId, saved, msg.clientTempId);
    },
    [dispatchOptimisticSend]
  );

  const handleDismissFailedMessage = useCallback(
    (msg: ChatMessage) => {
      if (!msg.clientTempId) return;
      removePendingMessage(msg.conversationId, msg.clientTempId);
      const preview = pendingPreviewUrlsRef.current.get(msg.clientTempId);
      if (preview) {
        URL.revokeObjectURL(preview.url);
        pendingPreviewUrlsRef.current.delete(msg.clientTempId);
      }
      setMessages((prev) => prev.filter((m) => m.clientTempId !== msg.clientTempId));
    },
    [removePendingMessage]
  );

  const handleJoinActive = async () => {
    if (!activeConvId) return;
    try {
      const res = await joinConversationApi(activeConvId);
      setConversations((prev) => {
        const filtered = prev.filter((c) => c.id !== res.conversation.id);
        return sortConversations([res.conversation, ...filtered]);
      });
      setPreviewConv(null);
      setDiscoverResults((prev) =>
        prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
      );
      void loadDetailsAndMedia(activeConvId);
      pushToast('عضویت با موفقیت انجام شد.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'خطا در عضویت.', 'error');
    }
  };

  const handleLeaveActive = async () => {
    if (!activeConvId) return;
    try {
      await leaveConversationApi(activeConvId);
      setConversations((prev) => prev.filter((c) => c.id !== activeConvId));
      setActiveConvId(null);
      setActiveDetails(null);
      setMessages([]);
      setInfoOpen(false);
      pushToast('از گفتگو خارج شدید.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'خطا در خروج.', 'error');
    }
  };

  const handleTogglePinConv = useCallback(
    (convId: number) => {
      setPinnedConvIds((prev) => {
        const next = new Set(prev);
        const nowPinned = !next.has(convId);
        if (nowPinned) next.add(convId);
        else next.delete(convId);
        try {
          localStorage.setItem('abr_pinned_convs', JSON.stringify(Array.from(next)));
        } catch {
          // Ignore storage errors
        }
        pushToast(
          nowPinned ? 'گفتگو در بالای فهرست سنجاق شد.' : 'سنجاق گفتگو برداشته شد.',
          'info'
        );
        return next;
      });
    },
    [pushToast]
  );

  const handleToggleMuteConv = useCallback(
    (convId: number) => {
      setMutedConvIds((prev) => {
        const next = new Set(prev);
        const nowMuted = !next.has(convId);
        if (nowMuted) next.add(convId);
        else next.delete(convId);
        try {
          localStorage.setItem('abr_muted_convs', JSON.stringify(Array.from(next)));
        } catch {
          // Ignore storage errors
        }
        pushToast(
          nowMuted ? 'اعلان‌های گفتگو بی‌صدا شد.' : 'اعلان‌های گفتگو فعال شد.',
          'info'
        );
        return next;
      });
    },
    [pushToast]
  );

  const handleMarkConvRead = useCallback(
    async (conv: ConversationSummary) => {
      if (!conv.lastMessageId) return;
      try {
        await markReadApi(conv.id, conv.lastMessageId);
        setConversations((prev) =>
          prev.map((c) => (c.id === conv.id ? { ...c, unreadCount: 0 } : c))
        );
        pushToast('گفتگو به‌عنوان خوانده‌شده علامت خورد.', 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'خطا در ثبت وضعیت.', 'error');
      }
    },
    [pushToast]
  );

  const handleJoinConv = useCallback(
    async (conv: ConversationSummary) => {
      try {
        const res = await joinConversationApi(conv.id);
        setConversations((prev) => {
          const filtered = prev.filter((c) => c.id !== res.conversation.id);
          return sortConversations([res.conversation, ...filtered]);
        });
        setDiscoverResults((prev) =>
          prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
        );
        pushToast('عضویت با موفقیت انجام شد.', 'success');
        await openConversationMessages(res.conversation);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'خطا در عضویت.', 'error');
      }
    },
    [openConversationMessages, pushToast, sortConversations]
  );

  const handleLeaveConv = useCallback(
    async (conv: ConversationSummary) => {
      try {
        await leaveConversationApi(conv.id);
        setConversations((prev) => prev.filter((c) => c.id !== conv.id));
        if (activeConvIdRef.current === conv.id) {
          setActiveConvId(null);
          setActiveDetails(null);
          setMessages([]);
          setInfoOpen(false);
        }
        pushToast(
          conv.type === 'channel' ? 'از کانال خارج شدید.' : 'از گروه خارج شدید.',
          'info'
        );
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'خطا در خروج.', 'error');
      }
    },
    [pushToast]
  );

  const handleForwardMessage = useCallback(
    async (msg: ChatMessage, targetConvId: number) => {
      const originLabel = msg.sender.displayName;
      const bodyText = msg.body
        ? `↪ ارسال‌شده از ${originLabel}:\n${msg.body}`
        : `↪ ارسال‌شده از ${originLabel} (پیوست: ${msg.attachmentName || 'فایل'})`;
      dispatchOptimisticSend(targetConvId, {
        body: bodyText,
        replyToId: null,
        file: null,
      });
      const targetConv = conversations.find((c) => c.id === targetConvId);
      pushToast(
        `پیام به «${targetConv?.title || 'گفتگو'}» ارسال شد.`,
        'success'
      );
    },
    [conversations, dispatchOptimisticSend, pushToast]
  );

  const handleSaveToSaved = useCallback(
    async (msg: ChatMessage) => {
      if (!profile) return;
      try {
        let savedConv = conversations.find((c) => c.isSavedMessages);
        if (!savedConv) {
          const res = await openDirectChatApi(profile.id);
          savedConv = res.conversation;
          setConversations((prev) => sortConversations([savedConv!, ...prev]));
        }
        const bodyText = msg.body
          ? `🔖 ذخیره از ${msg.sender.displayName}:\n${msg.body}`
          : `🔖 ذخیره از ${msg.sender.displayName} (پیوست: ${msg.attachmentName || 'فایل'})`;
        dispatchOptimisticSend(savedConv.id, {
          body: bodyText,
          replyToId: null,
          file: null,
        });
        pushToast('در پیام‌های ذخیره‌شده قرار گرفت.', 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'خطا در ذخیره پیام.', 'error');
      }
    },
    [conversations, dispatchOptimisticSend, profile, pushToast, sortConversations]
  );

  const handleJumpToMessageFromInfo = useCallback((messageId: number) => {
    const el = document.getElementById(`msg-${messageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('animate-pulse');
      setTimeout(() => el.classList.remove('animate-pulse'), 1600);
    } else {
      pushToast('این پیام در بخش قدیمی‌تر گفتگو قرار دارد.', 'info');
    }
  }, [pushToast]);

  const openAdminPanel = useCallback(() => {
    setAdminOpen(true);
    try {
      if (window.location.hash !== '#/admin') {
        window.history.replaceState(null, '', '#/admin');
      }
    } catch {
      // Ignore history errors
    }
  }, []);

  const closeAdminPanel = useCallback(() => {
    setAdminOpen(false);
    try {
      if (window.location.hash === '#/admin') {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch {
      // Ignore history errors
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setAdminOpen(window.location.hash === '#/admin');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    if (!profile && adminOpen) {
      setAdminOpen(false);
    }
  }, [profile, adminOpen]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950">
        <Loader2 className="w-7 h-7 animate-spin text-sky-600" />
      </div>
    );
  }

  if (!profile) {
    return <LoginScreen darkMode={darkMode} onToggleDark={onToggleDark} />;
  }

  if (adminOpen && profile.role === 'admin') {
    return (
      <>
        <AdminPanel
          profile={profile}
          darkMode={darkMode}
          onToggleDark={onToggleDark}
          onExit={closeAdminPanel}
          onToast={pushToast}
        />
        {toasts.length > 0 && (
          <div className="fixed bottom-4 left-4 z-50 flex flex-col gap-2 pointer-events-none">
            {toasts.map((t) => (
              <div
                key={t.id}
                className={`px-4 py-2.5 rounded-xl text-xs font-medium shadow-lg pointer-events-auto ${
                  t.tone === 'error'
                    ? 'bg-red-600 text-white'
                    : t.tone === 'success'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                }`}
              >
                {t.text}
              </div>
            ))}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="h-dvh w-screen overflow-hidden flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Live Admin Announcement Banner */}
      {announcement && (
        <div
          role="alert"
          className={`fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[min(92vw,520px)] rounded-xl border shadow-xl px-4 py-3 flex items-start gap-3 ${
            announcement.tone === 'warning'
              ? 'bg-amber-50 dark:bg-amber-950 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-100'
              : announcement.tone === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100'
                : 'bg-sky-50 dark:bg-sky-950 border-sky-300 dark:border-sky-800 text-sky-900 dark:text-sky-100'
          }`}
        >
          <Megaphone className="w-4 h-4 mt-0.5 shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="text-xs font-semibold">{announcement.title}</div>
            <p className="mt-0.5 text-xs leading-6 break-words opacity-90">
              {announcement.message}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAnnouncement(null)}
            aria-label="بستن اطلاعیه"
            className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Sidebar Column */}
      <div
        className={`h-full w-full md:w-[340px] lg:w-[360px] shrink-0 ${
          activeConvId ? 'hidden md:block' : 'block'
        }`}
      >
        <ChatSidebar
          profile={profile}
          conversations={conversations}
          discoverResults={discoverResults}
          discoverLoading={discoverLoading}
          activeConversationId={activeConvId}
          filter={filter}
          searchQuery={searchQuery}
          onlineUserIds={onlineUserIds}
          typingByConv={typingNamesMap}
          darkMode={darkMode}
          pinnedConvIds={pinnedConvIds}
          mutedConvIds={mutedConvIds}
          onToggleDark={onToggleDark}
          onFilterChange={setFilter}
          onSearchChange={setSearchQuery}
          onSelectConversation={(conv) => void openConversationMessages(conv)}
          onOpenNewDirect={() => setNewDirectOpen(true)}
          onOpenCreateGroup={() => setCreateType('group')}
          onOpenCreateChannel={() => setCreateType('channel')}
          onOpenProfileModal={() => setEditProfileOpen(true)}
          onOpenSecurityModal={() => setSecurityOpen(true)}
          onOpenSavedMessages={() => void handleOpenSavedMessages()}
          onOpenAdminPanel={profile.role === 'admin' ? openAdminPanel : undefined}
          onTogglePinConv={handleTogglePinConv}
          onToggleMuteConv={handleToggleMuteConv}
          onMarkConvRead={(conv) => void handleMarkConvRead(conv)}
          onOpenConvInfo={(conv) => {
            void openConversationMessages(conv).then(() => setInfoOpen(true));
          }}
          onJoinConv={(conv) => void handleJoinConv(conv)}
          onLeaveConv={(conv) => void handleLeaveConv(conv)}
          onNotify={pushToast}
          onSignOut={() => void signOut()}
        />
      </div>

      {/* Main Chat Pane */}
      <div
        className={`h-full flex-1 min-w-0 ${
          activeConvId ? 'flex' : 'hidden md:flex'
        }`}
      >
        <ChatWindow
          conversation={activeConversation}
          conversations={conversations}
          messages={messages}
          loadingMessages={loadingMessages}
          hasMore={hasMore}
          loadingOlder={loadingOlder}
          currentUserId={profile.id}
          onlineUserIds={onlineUserIds}
          typingNames={activeConvId ? typingNamesMap[activeConvId] || [] : []}
          onBackMobile={() => {
            setActiveConvId(null);
            setInfoOpen(false);
          }}
          onToggleInfo={() => {
            setInfoOpen((o) => {
              const next = !o;
              if (next && activeConvId) {
                void loadDetailsAndMedia(activeConvId);
              }
              return next;
            });
          }}
          onLoadOlder={() => void handleLoadOlder()}
          onSendMessage={handleSendMessage}
          onRetryMessage={handleRetryMessage}
          onDismissFailedMessage={handleDismissFailedMessage}
          onEditMessage={async (messageId, body) => {
            try {
              await updateMessageApi(messageId, { body });
            } catch (err) {
              pushToast(
                err instanceof Error ? err.message : 'خطا در ویرایش پیام.',
                'error'
              );
            }
          }}
          onTogglePin={async (messageId, isPinned) => {
            try {
              await updateMessageApi(messageId, { isPinned });
              pushToast(isPinned ? 'پیام سنجاق شد.' : 'سنجاق پیام برداشته شد.', 'info');
            } catch (err) {
              pushToast(
                err instanceof Error ? err.message : 'خطا در سنجاق پیام.',
                'error'
              );
            }
          }}
          onDeleteMessage={async (messageId) => {
            try {
              await deleteMessageApi(messageId);
            } catch (err) {
              pushToast(
                err instanceof Error ? err.message : 'خطا در حذف پیام.',
                'error'
              );
            }
          }}
          onToggleReaction={async (messageId, emoji) => {
            try {
              await toggleReactionApi(messageId, emoji);
            } catch (err) {
              pushToast(
                err instanceof Error ? err.message : 'خطا در ثبت واکنش.',
                'error'
              );
            }
          }}
          onTypingChange={(isTyping) => {
            if (activeConvId) {
              wsClientRef.current?.sendTyping(activeConvId, isTyping);
            }
          }}
          onJoinConversation={handleJoinActive}
          onPreviewImage={(url, name, messageId) =>
            setLightbox({ url, name, messageId })
          }
          onForwardMessage={handleForwardMessage}
          onSaveToSaved={handleSaveToSaved}
          onStartDirectChat={handleSelectDirectUser}
          onNotify={pushToast}
          onFileError={(msg) => pushToast(msg, 'error')}
        />

        <ChatInfoDrawer
          open={infoOpen && Boolean(activeConversation)}
          details={activeDetails}
          mediaMessages={mediaMessages}
          currentUserId={profile.id}
          onlineUserIds={onlineUserIds}
          onClose={() => setInfoOpen(false)}
          onOpenEditGroup={() => setEditConvOpen(true)}
          onOpenAddMembers={() => setAddMembersOpen(true)}
          onToggleMemberAdmin={async (targetUserId, makeAdmin) => {
            if (!activeConvId) return;
            try {
              await updateMemberRoleApi(
                activeConvId,
                targetUserId,
                makeAdmin ? 'admin' : 'member'
              );
              await loadDetailsAndMedia(activeConvId);
              pushToast(
                makeAdmin ? 'کاربر به مدیر ارتقا یافت.' : 'دسترسی مدیریت برداشته شد.',
                'success'
              );
            } catch (err) {
              pushToast(err instanceof Error ? err.message : 'خطا در تغییر نقش.', 'error');
            }
          }}
          onRemoveMember={async (targetUserId) => {
            if (!activeConvId) return;
            try {
              await removeMemberApi(activeConvId, targetUserId);
              await loadDetailsAndMedia(activeConvId);
              pushToast('عضو حذف شد.', 'info');
            } catch (err) {
              pushToast(err instanceof Error ? err.message : 'خطا در حذف عضو.', 'error');
            }
          }}
          onLeaveConversation={handleLeaveActive}
          onCopyHandle={(text) => {
            void navigator.clipboard?.writeText(text);
            pushToast(`کپی شد: ${text}`, 'success');
          }}
          onStartDirectChat={handleSelectDirectUser}
          onJumpToMessage={handleJumpToMessageFromInfo}
        />
      </div>

      {/* Modals */}
      {newDirectOpen && (
        <NewDirectChatModal
          onlineUserIds={onlineUserIds}
          onClose={() => setNewDirectOpen(false)}
          onSelectUser={handleSelectDirectUser}
        />
      )}

      {createType && (
        <CreateConversationModal
          type={createType}
          onlineUserIds={onlineUserIds}
          onClose={() => setCreateType(null)}
          onSubmit={handleCreateGroupOrChannel}
        />
      )}

      {editConvOpen && activeDetails && (
        <EditConversationModal
          details={activeDetails}
          onClose={() => setEditConvOpen(false)}
          onSubmit={async (patch) => {
            const res = await updateConversationApi(activeDetails.id, patch);
            setConversations((prev) =>
              prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
            );
            await loadDetailsAndMedia(activeDetails.id);
            pushToast('تغییرات ذخیره شد.', 'success');
          }}
        />
      )}

      {addMembersOpen && activeDetails && (
        <AddMembersModal
          existingMemberIds={new Set(activeDetails.members.map((m) => m.userId))}
          onlineUserIds={onlineUserIds}
          onClose={() => setAddMembersOpen(false)}
          onAdd={async (userIds) => {
            await addMembersApi(activeDetails.id, userIds);
            await loadDetailsAndMedia(activeDetails.id);
            pushToast('اعضای جدید اضافه شدند.', 'success');
          }}
        />
      )}

      {editProfileOpen && (
        <EditProfileModal
          profile={profile}
          onClose={() => setEditProfileOpen(false)}
          onSave={async (payload) => {
            await updateProfile(payload);
            pushToast('پروفایل بروزرسانی شد.', 'success');
          }}
        />
      )}

      {securityOpen && (
        <UpdateCredentialsModal
          currentUsername={profile.username || ''}
          onClose={() => setSecurityOpen(false)}
          onSave={async (payload) => {
            await updateCredentials(payload);
            pushToast('اطلاعات ورود با موفقیت تغییر کرد.', 'success');
          }}
        />
      )}

      {lightbox && (
        <ImageLightboxModal
          url={lightbox.url}
          name={lightbox.name}
          messageId={lightbox.messageId}
          onClose={() => setLightbox(null)}
        />
      )}

      {/* Active Chunked Uploads Tray */}
      <ActiveUploadTray
        items={activeUploads}
        onPause={handlePauseUpload}
        onResume={handleResumeUpload}
        onCancel={handleCancelUpload}
        onDismiss={handleDismissUpload}
      />

      {/* Toasts */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 left-4 z-50 flex flex-col gap-2 pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`px-4 py-2.5 rounded-xl text-xs font-medium shadow-lg pointer-events-auto ${
                t.tone === 'error'
                  ? 'bg-red-600 text-white'
                  : t.tone === 'success'
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
              }`}
            >
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('abr_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('abr_theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [darkMode]);

  return (
    <AuthProvider>
      <MessengerApp
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
      />
    </AuthProvider>
  );
}
