export type AdminSection =
  | 'overview'
  | 'users'
  | 'conversations'
  | 'messages'
  | 'storage'
  | 'broadcast';

export interface AdminDiskStats {
  totalFiles: number;
  totalBytes: number;
  trackedFiles: number;
  orphanFilesCount: number;
  orphanBytes: number;
}

export interface AdminOverviewResponse {
  kpis: {
    totalUsers: number;
    adminCount: number;
    onlineNow: number;
    activeLast24h: number;
    newUsers7d: number;
    totalConversations: number;
    directCount: number;
    groupCount: number;
    channelCount: number;
    publicCount: number;
    totalMessages: number;
    deletedMessages: number;
    messagesToday: number;
    messages7d: number;
    totalDriveFiles: number;
    totalDriveFolders: number;
    sharedItemsCount: number;
    totalAttachments: number;
    usedDriveBytes: number;
    usedAttachmentBytes: number;
    totalQuotaBytes: number;
  };
  dailyActivity: Array<{
    date: string;
    label: string;
    messages: number;
    users: number;
  }>;
  storageByCategory: {
    images: number;
    media: number;
    documents: number;
    other: number;
  };
  topConversations: Array<{
    id: number;
    title: string;
    type: string;
    handle: string | null;
    isPublic: boolean;
    memberCount: number;
    messageCount: number;
    avatarColor: string;
  }>;
  recentUsers: Array<{
    id: number;
    username: string | null;
    displayName: string;
    role: string;
    avatarColor: string;
    createdAt: string;
    lastSeenAt: string;
    isOnline: boolean;
  }>;
  disk: AdminDiskStats;
}

export interface AdminUserItem {
  id: number;
  uid: string;
  username: string | null;
  role: 'admin' | 'user' | string;
  email: string;
  displayName: string;
  bio: string | null;
  avatarColor: string;
  storageQuotaBytes: number;
  usedDriveBytes: number;
  usedAttachmentBytes: number;
  messageCount: number;
  conversationCount: number;
  driveFileCount: number;
  authProvider: 'password' | 'google';
  lastSeenAt: string;
  createdAt: string;
  isOnline: boolean;
}

export interface AdminConversationItem {
  id: number;
  type: 'direct' | 'group' | 'channel';
  title: string;
  handle: string | null;
  description: string | null;
  isPublic: boolean;
  avatarColor: string;
  creatorId: number | null;
  creatorName: string | null;
  creatorUsername: string | null;
  memberCount: number;
  messageCount: number;
  attachmentCount: number;
  attachmentBytes: number;
  lastMessageText: string | null;
  lastMessageAt: string | null;
  createdAt: string;
}

export interface AdminMessageItem {
  id: number;
  conversationId: number;
  conversationTitle: string;
  conversationType: string;
  senderId: number;
  senderName: string;
  senderUsername: string | null;
  senderAvatarColor: string;
  body: string | null;
  attachmentName: string | null;
  attachmentMime: string | null;
  attachmentSize: number | null;
  hasAttachment: boolean;
  isEdited: boolean;
  isPinned: boolean;
  isDeleted: boolean;
  createdAt: string;
}

export interface AdminStorageFileItem {
  source: 'drive' | 'chat';
  id: number;
  name: string;
  mimeType: string | null;
  sizeBytes: number;
  storageKey: string;
  ownerId: number;
  ownerName: string;
  ownerUsername: string | null;
  isShared: boolean;
  isTrashed: boolean;
  conversationId: number | null;
  conversationTitle: string | null;
  createdAt: string;
}

export interface AdminBroadcastEvent {
  type: 'admin:broadcast';
  id: string;
  title: string;
  message: string;
  tone: 'info' | 'warning' | 'success';
  senderName: string;
  createdAt: string;
}
