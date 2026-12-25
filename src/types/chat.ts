export type ConversationType = 'direct' | 'group' | 'channel';
export type MemberRole = 'owner' | 'admin' | 'member';
export type ConversationFilter = 'all' | 'direct' | 'group' | 'channel' | 'discover';

export interface PublicUser {
  id: number;
  username: string | null;
  displayName: string;
  bio: string | null;
  avatarColor: string;
  lastSeenAt: string;
  isOnline?: boolean;
}

export interface ConversationSummary {
  id: number;
  type: ConversationType;
  isSavedMessages: boolean;
  title: string;
  handle: string | null;
  description: string | null;
  isPublic: boolean;
  avatarColor: string;
  peerUser: PublicUser | null;
  myRole: MemberRole | null;
  isMember: boolean;
  memberCount: number;
  unreadCount: number;
  lastMessageId: number | null;
  lastMessageText: string | null;
  lastMessageSenderId: number | null;
  lastMessageAt: string | null;
  peerLastReadMessageId: number;
  createdAt: string;
}

export interface ConversationMember {
  userId: number;
  role: MemberRole;
  lastReadMessageId: number;
  joinedAt: string;
  user: PublicUser;
}

export interface MessageReaction {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface MessageReplyPreview {
  id: number;
  senderName: string;
  body: string | null;
  attachmentName: string | null;
  isDeleted: boolean;
}

export interface ChatMessage {
  id: number;
  conversationId: number;
  senderId: number;
  sender: PublicUser;
  replyToId: number | null;
  replyTo: MessageReplyPreview | null;
  body: string | null;
  attachmentName: string | null;
  attachmentMime: string | null;
  attachmentSize: number | null;
  hasAttachment: boolean;
  isEdited: boolean;
  isPinned: boolean;
  isDeleted: boolean;
  reactions: MessageReaction[];
  createdAt: string;
  updatedAt: string;
  /** Client-only temporary ID for optimistic UI reconciliation */
  clientTempId?: string;
  /** Client-only optimistic delivery state */
  localStatus?: 'sending' | 'sent' | 'failed';
  /** Client-only error message if sending failed */
  localError?: string | null;
  /** Client-only object URL preview for pending media attachments */
  localPreviewUrl?: string | null;
  /** Client-only upload percentage (0-100) for pending chunked uploads */
  localUploadProgress?: number | null;
}

export interface ConversationDetails extends ConversationSummary {
  members: ConversationMember[];
  pinnedMessages: ChatMessage[];
  mediaCount: number;
}

export type ServerWsEvent =
  | { type: 'presence:init'; userId: number; onlineUserIds: number[] }
  | { type: 'presence:update'; userId: number; online: boolean; lastSeenAt: string }
  | { type: 'conversation:created'; conversation: ConversationSummary }
  | {
      type: 'conversation:updated';
      conversationId: number;
      patch: Partial<ConversationSummary> & { membersChanged?: boolean };
    }
  | { type: 'conversation:removed'; conversationId: number }
  | {
      type: 'message:created';
      conversationId: number;
      message: ChatMessage;
      clientTempId?: string;
    }
  | {
      type: 'message:updated';
      conversationId: number;
      message: ChatMessage;
      conversationLastUpdated?: boolean;
    }
  | {
      type: 'message:deleted';
      conversationId: number;
      messageId: number;
      lastMessageSnippet: string | null;
    }
  | {
      type: 'message:reaction';
      conversationId: number;
      messageId: number;
      emoji: string;
      count: number;
      actorUserId: number;
    }
  | {
      type: 'message:read';
      conversationId: number;
      userId: number;
      lastReadMessageId: number;
    }
  | {
      type: 'typing';
      conversationId: number;
      userId: number;
      displayName: string;
      isTyping: boolean;
    }
  | {
      type: 'admin:broadcast';
      id: string;
      title: string;
      message: string;
      tone: 'info' | 'warning' | 'success';
      senderName: string;
      createdAt: string;
    }
  | { type: 'pong' };
