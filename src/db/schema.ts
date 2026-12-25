import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  username: text('username').unique(),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('user'),
  email: text('email').notNull(),
  displayName: text('display_name'),
  photoUrl: text('photo_url'),
  bio: text('bio'),
  avatarColor: text('avatar_color'),
  lastSeenAt: timestamp('last_seen_at').defaultNow().notNull(),
  storageQuotaBytes: bigint('storage_quota_bytes', { mode: 'number' })
    .notNull()
    .default(5368709120), // 5 GB
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const items = pgTable(
  'items',
  {
    id: serial('id').primaryKey(),
    ownerId: integer('owner_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    parentId: integer('parent_id'),
    name: text('name').notNull(),
    kind: text('kind').notNull(), // 'folder' | 'file'
    mimeType: text('mime_type'),
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull().default(0),
    storageKey: text('storage_key'),
    isStarred: boolean('is_starred').notNull().default(false),
    isTrashed: boolean('is_trashed').notNull().default(false),
    trashedAt: timestamp('trashed_at'),
    isShared: boolean('is_shared').notNull().default(false),
    shareToken: text('share_token').unique(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('items_owner_parent_idx').on(table.ownerId, table.parentId),
    index('items_owner_trashed_idx').on(table.ownerId, table.isTrashed),
    index('items_owner_starred_idx').on(table.ownerId, table.isStarred),
  ]
);

export const conversations = pgTable(
  'conversations',
  {
    id: serial('id').primaryKey(),
    type: text('type').notNull(), // 'direct' | 'group' | 'channel'
    title: text('title'),
    handle: text('handle').unique(),
    description: text('description'),
    isPublic: boolean('is_public').notNull().default(false),
    avatarColor: text('avatar_color'),
    directKey: text('direct_key').unique(), // 'saved:<id>' or '<minId>:<maxId>'
    createdById: integer('created_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    lastMessageId: integer('last_message_id'),
    lastMessageText: text('last_message_text'),
    lastMessageSenderId: integer('last_message_sender_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    lastMessageAt: timestamp('last_message_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('conversations_type_public_idx').on(table.type, table.isPublic),
    index('conversations_last_msg_idx').on(table.lastMessageAt),
  ]
);

export const conversationMembers = pgTable(
  'conversation_members',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull().default('member'), // 'owner' | 'admin' | 'member'
    lastReadMessageId: integer('last_read_message_id').notNull().default(0),
    joinedAt: timestamp('joined_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('conv_members_conv_user_uidx').on(table.conversationId, table.userId),
    index('conv_members_user_idx').on(table.userId),
  ]
);

export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    senderId: integer('sender_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    replyToId: integer('reply_to_id'),
    body: text('body'),
    attachmentName: text('attachment_name'),
    attachmentMime: text('attachment_mime'),
    attachmentSize: bigint('attachment_size', { mode: 'number' }),
    attachmentKey: text('attachment_key'),
    isEdited: boolean('is_edited').notNull().default(false),
    isPinned: boolean('is_pinned').notNull().default(false),
    isDeleted: boolean('is_deleted').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('messages_conv_id_idx').on(table.conversationId, table.id),
    index('messages_conv_pinned_idx').on(table.conversationId, table.isPinned),
  ]
);

export const messageReactions = pgTable(
  'message_reactions',
  {
    id: serial('id').primaryKey(),
    messageId: integer('message_id')
      .references(() => messages.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    emoji: text('emoji').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('msg_reactions_unique_idx').on(table.messageId, table.userId, table.emoji),
    index('msg_reactions_msg_idx').on(table.messageId),
  ]
);

export const usersRelations = relations(users, ({ many }) => ({
  items: many(items),
  memberships: many(conversationMembers),
  messages: many(messages),
  reactions: many(messageReactions),
}));

export const itemsRelations = relations(items, ({ one }) => ({
  owner: one(users, {
    fields: [items.ownerId],
    references: [users.id],
  }),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  creator: one(users, {
    fields: [conversations.createdById],
    references: [users.id],
  }),
  members: many(conversationMembers),
  messages: many(messages),
}));

export const conversationMembersRelations = relations(conversationMembers, ({ one }) => ({
  conversation: one(conversations, {
    fields: [conversationMembers.conversationId],
    references: [conversations.id],
  }),
  user: one(users, {
    fields: [conversationMembers.userId],
    references: [users.id],
  }),
}));

export const messagesRelations = relations(messages, ({ one, many }) => ({
  conversation: one(conversations, {
    fields: [messages.conversationId],
    references: [conversations.id],
  }),
  sender: one(users, {
    fields: [messages.senderId],
    references: [users.id],
  }),
  reactions: many(messageReactions),
}));

export const messageReactionsRelations = relations(messageReactions, ({ one }) => ({
  message: one(messages, {
    fields: [messageReactions.messageId],
    references: [messages.id],
  }),
  user: one(users, {
    fields: [messageReactions.userId],
    references: [users.id],
  }),
}));

export type UserRecord = typeof users.$inferSelect;
export type ItemRecord = typeof items.$inferSelect;
export type ConversationRecord = typeof conversations.$inferSelect;
export type ConversationMemberRecord = typeof conversationMembers.$inferSelect;
export type MessageRecord = typeof messages.$inferSelect;
export type MessageReactionRecord = typeof messageReactions.$inferSelect;

