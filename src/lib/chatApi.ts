import { getSessionToken } from './session.ts';
import type { UserProfile } from '../types/drive.ts';
import type {
  ChatMessage,
  ConversationDetails,
  ConversationSummary,
  PublicUser,
} from '../types/chat.ts';

async function chatFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = getSessionToken();
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers, credentials: 'include' });
  } catch (err) {
    throw new Error(
      err instanceof Error && err.message && err.message !== 'Failed to fetch'
        ? err.message
        : 'ارتباط با سرور برقرار نشد.'
    );
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ارتباط با سرور.');
  }
  return data as T;
}

export async function updateProfileApi(payload: {
  displayName?: string;
  bio?: string | null;
  avatarColor?: string | null;
}): Promise<{ user: UserProfile }> {
  return chatFetch('/api/profile', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function searchUsersApi(q: string): Promise<{ users: PublicUser[] }> {
  const qs = new URLSearchParams();
  if (q.trim()) qs.set('q', q.trim());
  return chatFetch(`/api/users/search?${qs.toString()}`);
}

export async function fetchConversationsApi(): Promise<{
  conversations: ConversationSummary[];
  onlineUserIds: number[];
}> {
  return chatFetch('/api/conversations');
}

export async function discoverConversationsApi(
  q: string
): Promise<{ conversations: ConversationSummary[] }> {
  const qs = new URLSearchParams();
  if (q.trim()) qs.set('q', q.trim());
  return chatFetch(`/api/conversations/discover?${qs.toString()}`);
}

export async function openDirectChatApi(
  targetUserId: number
): Promise<{ conversation: ConversationSummary }> {
  return chatFetch('/api/conversations/direct', {
    method: 'POST',
    body: JSON.stringify({ targetUserId }),
  });
}

export async function createConversationApi(payload: {
  type: 'group' | 'channel';
  title: string;
  handle?: string | null;
  description?: string | null;
  isPublic?: boolean;
  avatarColor?: string | null;
  memberIds?: number[];
}): Promise<{ conversation: ConversationSummary }> {
  return chatFetch('/api/conversations', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchConversationDetailsApi(
  id: number
): Promise<{ conversation: ConversationDetails }> {
  return chatFetch(`/api/conversations/${id}`);
}

export async function updateConversationApi(
  id: number,
  patch: {
    title?: string;
    description?: string | null;
    handle?: string | null;
    isPublic?: boolean;
    avatarColor?: string | null;
  }
): Promise<{ conversation: ConversationSummary }> {
  return chatFetch(`/api/conversations/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function joinConversationApi(
  id: number
): Promise<{ conversation: ConversationSummary }> {
  return chatFetch(`/api/conversations/${id}/join`, {
    method: 'POST',
  });
}

export async function leaveConversationApi(
  id: number
): Promise<{ ok: boolean; deletedConversation: boolean }> {
  return chatFetch(`/api/conversations/${id}/leave`, {
    method: 'POST',
  });
}

export async function addMembersApi(
  conversationId: number,
  userIds: number[]
): Promise<{ ok: boolean; addedCount: number }> {
  return chatFetch(`/api/conversations/${conversationId}/members`, {
    method: 'POST',
    body: JSON.stringify({ userIds }),
  });
}

export async function updateMemberRoleApi(
  conversationId: number,
  userId: number,
  role: 'admin' | 'member'
): Promise<{ ok: boolean }> {
  return chatFetch(`/api/conversations/${conversationId}/members/${userId}`, {
    method: 'PATCH',
    body: JSON.stringify({ role }),
  });
}

export async function removeMemberApi(
  conversationId: number,
  userId: number
): Promise<{ ok: boolean }> {
  return chatFetch(`/api/conversations/${conversationId}/members/${userId}`, {
    method: 'DELETE',
  });
}

export async function fetchMessagesApi(
  conversationId: number,
  options: { beforeId?: number; limit?: number; search?: string; mediaOnly?: boolean } = {}
): Promise<{ messages: ChatMessage[]; hasMore: boolean }> {
  const qs = new URLSearchParams();
  if (options.beforeId) qs.set('beforeId', String(options.beforeId));
  if (options.limit) qs.set('limit', String(options.limit));
  if (options.search?.trim()) qs.set('search', options.search.trim());
  if (options.mediaOnly) qs.set('mediaOnly', '1');
  return chatFetch(`/api/conversations/${conversationId}/messages?${qs.toString()}`);
}

export async function sendMessageApi(
  conversationId: number,
  payload: {
    body?: string;
    replyToId?: number | null;
    file?: File | null;
    clientTempId?: string;
  }
): Promise<{ message: ChatMessage; clientTempId?: string }> {
  if (payload.file) {
    const formData = new FormData();
    if (payload.body) formData.append('body', payload.body);
    if (payload.replyToId) formData.append('replyToId', String(payload.replyToId));
    if (payload.clientTempId) formData.append('clientTempId', payload.clientTempId);
    formData.append('file', payload.file);
    return chatFetch(`/api/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: formData,
    });
  }
  return chatFetch(`/api/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: JSON.stringify({
      body: payload.body || '',
      replyToId: payload.replyToId || null,
      ...(payload.clientTempId ? { clientTempId: payload.clientTempId } : {}),
    }),
  });
}

export async function markReadApi(
  conversationId: number,
  messageId: number
): Promise<{ ok: boolean }> {
  return chatFetch(`/api/conversations/${conversationId}/read`, {
    method: 'POST',
    body: JSON.stringify({ messageId }),
  });
}

export async function updateMessageApi(
  messageId: number,
  patch: { body?: string; isPinned?: boolean }
): Promise<{ message: ChatMessage }> {
  return chatFetch(`/api/messages/${messageId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function deleteMessageApi(messageId: number): Promise<{ ok: boolean }> {
  return chatFetch(`/api/messages/${messageId}`, {
    method: 'DELETE',
  });
}

export async function toggleReactionApi(
  messageId: number,
  emoji: string
): Promise<{ ok: boolean; count: number }> {
  return chatFetch(`/api/messages/${messageId}/reactions`, {
    method: 'POST',
    body: JSON.stringify({ emoji }),
  });
}

export async function createAttachmentStreamUrl(
  messageId: number,
  download = false
): Promise<{ url: string; expiresAt: string; filename: string }> {
  return chatFetch(`/api/attachments/${messageId}/download-ticket`, {
    method: 'POST',
    body: JSON.stringify({ download }),
  });
}

export async function fetchAttachmentBlob(
  messageId: number,
  download = false
): Promise<Blob> {
  const token = getSessionToken();
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const url = `/api/attachments/${messageId}${download ? '?download=1' : ''}`;
  const res = await fetch(url, { headers, credentials: 'include' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'خطا در دریافت فایل پیوست.');
  }
  return await res.blob();
}

export async function downloadAttachment(
  messageId: number,
  filename: string
): Promise<void> {
  // Stream directly to disk via short-lived signed URL (supports Range resume & avoids loading multi-GB files into RAM)
  const { url } = await createAttachmentStreamUrl(messageId, true);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

