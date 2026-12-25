import { getSessionToken } from './session.ts';
import type {
  AdminBroadcastEvent,
  AdminConversationItem,
  AdminDiskStats,
  AdminMessageItem,
  AdminOverviewResponse,
  AdminStorageFileItem,
  AdminUserItem,
} from '../types/admin.ts';

async function adminFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = getSessionToken();
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers, credentials: 'include' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'خطا در ارتباط با بخش مدیریت سرور.');
  }
  return data as T;
}

export async function fetchAdminOverviewApi(): Promise<AdminOverviewResponse> {
  return adminFetch('/api/admin/overview');
}

export async function fetchAdminUsersApi(params: {
  search?: string;
  role?: string;
  status?: string;
  sort?: string;
  page?: number;
  limit?: number;
}): Promise<{ users: AdminUserItem[]; total: number; page: number; limit: number }> {
  const qs = new URLSearchParams();
  if (params.search?.trim()) qs.set('search', params.search.trim());
  if (params.role && params.role !== 'all') qs.set('role', params.role);
  if (params.status && params.status !== 'all') qs.set('status', params.status);
  if (params.sort) qs.set('sort', params.sort);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminFetch(`/api/admin/users?${qs.toString()}`);
}

export async function createAdminUserApi(payload: {
  username: string;
  password: string;
  displayName: string;
  role: 'admin' | 'user';
  quotaMb: number;
  bio?: string;
}): Promise<{ user: unknown }> {
  return adminFetch('/api/admin/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateAdminUserApi(
  id: number,
  payload: {
    displayName?: string;
    bio?: string | null;
    role?: 'admin' | 'user';
    quotaMb?: number;
  }
): Promise<{ user: unknown }> {
  return adminFetch(`/api/admin/users/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function resetAdminUserPasswordApi(
  id: number,
  newPassword: string
): Promise<{ ok: boolean }> {
  return adminFetch(`/api/admin/users/${id}/reset-password`, {
    method: 'POST',
    body: JSON.stringify({ newPassword }),
  });
}

export async function disconnectAdminUserApi(
  id: number
): Promise<{ ok: boolean; disconnected: number }> {
  return adminFetch(`/api/admin/users/${id}/disconnect`, {
    method: 'POST',
  });
}

export async function deleteAdminUserApi(
  id: number
): Promise<{ ok: boolean; removedFilesCount: number }> {
  return adminFetch(`/api/admin/users/${id}`, {
    method: 'DELETE',
  });
}

export async function fetchAdminConversationsApi(params: {
  search?: string;
  type?: string;
  visibility?: string;
  page?: number;
  limit?: number;
}): Promise<{
  conversations: AdminConversationItem[];
  total: number;
  page: number;
  limit: number;
}> {
  const qs = new URLSearchParams();
  if (params.search?.trim()) qs.set('search', params.search.trim());
  if (params.type && params.type !== 'all') qs.set('type', params.type);
  if (params.visibility && params.visibility !== 'all') {
    qs.set('visibility', params.visibility);
  }
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminFetch(`/api/admin/conversations?${qs.toString()}`);
}

export async function updateAdminConversationApi(
  id: number,
  patch: {
    title?: string;
    handle?: string | null;
    description?: string | null;
    isPublic?: boolean;
  }
): Promise<{ conversation: unknown }> {
  return adminFetch(`/api/admin/conversations/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function deleteAdminConversationApi(
  id: number
): Promise<{ ok: boolean; removedFilesCount: number }> {
  return adminFetch(`/api/admin/conversations/${id}`, {
    method: 'DELETE',
  });
}

export async function fetchAdminMessagesApi(params: {
  search?: string;
  conversationId?: number;
  senderId?: number;
  hasAttachment?: boolean;
  isPinned?: boolean;
  includeDeleted?: boolean;
  page?: number;
  limit?: number;
}): Promise<{ messages: AdminMessageItem[]; total: number; page: number; limit: number }> {
  const qs = new URLSearchParams();
  if (params.search?.trim()) qs.set('search', params.search.trim());
  if (params.conversationId) qs.set('conversationId', String(params.conversationId));
  if (params.senderId) qs.set('senderId', String(params.senderId));
  if (params.hasAttachment) qs.set('hasAttachment', '1');
  if (params.isPinned) qs.set('isPinned', '1');
  if (params.includeDeleted) qs.set('includeDeleted', '1');
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminFetch(`/api/admin/messages?${qs.toString()}`);
}

export async function toggleAdminPinMessageApi(
  id: number,
  isPinned: boolean
): Promise<{ ok: boolean; isPinned: boolean }> {
  return adminFetch(`/api/admin/messages/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ isPinned }),
  });
}

export async function deleteAdminMessageApi(id: number): Promise<{ ok: boolean }> {
  return adminFetch(`/api/admin/messages/${id}`, {
    method: 'DELETE',
  });
}

export async function fetchAdminStorageFilesApi(params: {
  source?: string;
  search?: string;
  sharedOnly?: boolean;
  category?: string;
  page?: number;
  limit?: number;
}): Promise<{
  files: AdminStorageFileItem[];
  total: number;
  page: number;
  limit: number;
  disk: AdminDiskStats;
}> {
  const qs = new URLSearchParams();
  if (params.source && params.source !== 'all') qs.set('source', params.source);
  if (params.search?.trim()) qs.set('search', params.search.trim());
  if (params.sharedOnly) qs.set('sharedOnly', '1');
  if (params.category && params.category !== 'all') qs.set('category', params.category);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  return adminFetch(`/api/admin/storage/files?${qs.toString()}`);
}

export async function deleteAdminStorageFileApi(
  source: 'drive' | 'chat',
  id: number
): Promise<{ ok: boolean }> {
  return adminFetch(`/api/admin/storage/files/${source}/${id}`, {
    method: 'DELETE',
  });
}

export async function revokeAdminDriveShareApi(id: number): Promise<{ ok: boolean }> {
  return adminFetch(`/api/admin/drive/${id}/revoke-share`, {
    method: 'POST',
  });
}

export async function cleanupOrphanFilesApi(): Promise<{
  ok: boolean;
  removedCount: number;
  freedBytes: number;
}> {
  return adminFetch('/api/admin/storage/cleanup-orphans', {
    method: 'POST',
  });
}

export async function sendAdminBroadcastApi(payload: {
  title: string;
  message: string;
  tone: 'info' | 'warning' | 'success';
}): Promise<{ ok: boolean; deliveredCount: number; announcement: AdminBroadcastEvent }> {
  return adminFetch('/api/admin/broadcast', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function downloadAdminCsv(kind: 'users' | 'conversations'): Promise<void> {
  const token = getSessionToken();
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const url =
    kind === 'users'
      ? '/api/admin/export/users.csv'
      : '/api/admin/export/conversations.csv';
  const res = await fetch(url, { headers, credentials: 'include' });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'خطا در دانلود فایل CSV.');
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = kind === 'users' ? 'users-export.csv' : 'conversations-export.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 10000);
}
