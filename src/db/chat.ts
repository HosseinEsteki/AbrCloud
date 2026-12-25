import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import { db } from './index.ts';
import {
  conversationMembers,
  conversations,
  messageReactions,
  messages,
  users,
} from './schema.ts';
import {
  AVATAR_COLORS,
  escapeLikePattern,
  pickAvatarColor,
  toPublicUser,
  type PublicUserDTO,
} from './users.ts';

export type ConversationType = 'direct' | 'group' | 'channel';
export type MemberRole = 'owner' | 'admin' | 'member';

const HANDLE_REGEX = /^[a-z0-9_]{4,32}$/;

export function normalizeHandle(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new Error('آیدی (شناسه عمومی) نامعتبر است.');
  const trimmed = raw.trim().replace(/^@+/, '').toLowerCase();
  if (!trimmed) return null;
  if (!HANDLE_REGEX.test(trimmed)) {
    throw new Error(
      'آیدی باید بین ۴ تا ۳۲ کاراکتر و فقط شامل حروف انگلیسی، اعداد و زیرخط (_) باشد.'
    );
  }
  return trimmed;
}

export interface ConversationSummaryDTO {
  id: number;
  type: ConversationType;
  isSavedMessages: boolean;
  title: string;
  handle: string | null;
  description: string | null;
  isPublic: boolean;
  avatarColor: string;
  peerUser: PublicUserDTO | null;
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

export interface ConversationMemberDTO {
  userId: number;
  role: MemberRole;
  lastReadMessageId: number;
  joinedAt: string;
  user: PublicUserDTO;
}

export interface ConversationDetailsDTO extends ConversationSummaryDTO {
  members: ConversationMemberDTO[];
  pinnedMessages: MessageDTO[];
  mediaCount: number;
}

export interface MessageReactionDTO {
  emoji: string;
  count: number;
  reactedByMe: boolean;
}

export interface MessageReplyPreviewDTO {
  id: number;
  senderName: string;
  body: string | null;
  attachmentName: string | null;
  isDeleted: boolean;
}

export interface MessageDTO {
  id: number;
  conversationId: number;
  senderId: number;
  sender: PublicUserDTO;
  replyToId: number | null;
  replyTo: MessageReplyPreviewDTO | null;
  body: string | null;
  attachmentName: string | null;
  attachmentMime: string | null;
  attachmentSize: number | null;
  hasAttachment: boolean;
  isEdited: boolean;
  isPinned: boolean;
  isDeleted: boolean;
  reactions: MessageReactionDTO[];
  createdAt: string;
  updatedAt: string;
}

function formatMessageSnippet(body: string | null, attachmentName: string | null): string {
  const cleanBody = (body || '').replace(/\s+/g, ' ').trim();
  if (cleanBody) return cleanBody.slice(0, 120);
  if (attachmentName) return `📎 ${attachmentName.slice(0, 80)}`;
  return '';
}

function sanitizeAvatarColor(color: unknown, seed: string): string {
  if (typeof color === 'string' && AVATAR_COLORS.includes(color)) {
    return color;
  }
  return pickAvatarColor(seed);
}

async function getMemberCountMap(conversationIds: number[]): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  if (conversationIds.length === 0) return map;
  const rows = await db
    .select({
      conversationId: conversationMembers.conversationId,
      count: sql<number>`count(*)::int`,
    })
    .from(conversationMembers)
    .where(inArray(conversationMembers.conversationId, conversationIds))
    .groupBy(conversationMembers.conversationId);
  for (const row of rows) {
    map.set(row.conversationId, Number(row.count));
  }
  return map;
}

async function getUnreadCountMap(
  userId: number,
  memberships: Array<{ conversationId: number; lastReadMessageId: number }>
): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  if (memberships.length === 0) return map;

  // Efficient single aggregated query per user's active conversations
  const convIds = memberships.map((m) => m.conversationId);
  const lastReadMap = new Map<number, number>();
  for (const m of memberships) {
    lastReadMap.set(m.conversationId, m.lastReadMessageId || 0);
  }

  const rows = await db
    .select({
      conversationId: messages.conversationId,
      id: messages.id,
      senderId: messages.senderId,
    })
    .from(messages)
    .where(
      and(
        inArray(messages.conversationId, convIds),
        eq(messages.isDeleted, false),
        ne(messages.senderId, userId)
      )
    )
    .orderBy(desc(messages.id))
    .limit(2000);

  for (const row of rows) {
    const threshold = lastReadMap.get(row.conversationId) ?? 0;
    if (row.id > threshold) {
      map.set(row.conversationId, (map.get(row.conversationId) || 0) + 1);
    }
  }
  return map;
}

export async function ensureSavedMessages(userId: number): Promise<number> {
  const directKey = `saved:${userId}`;
  const existing = await db
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.directKey, directKey))
    .limit(1);

  if (existing.length > 0) {
    // Ensure membership row exists
    await db
      .insert(conversationMembers)
      .values({
        conversationId: existing[0].id,
        userId,
        role: 'owner',
        lastReadMessageId: 0,
      })
      .onConflictDoNothing();
    return existing[0].id;
  }

  return await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(conversations)
      .values({
        type: 'direct',
        title: 'پیام‌های ذخیره‌شده',
        description: 'فضای شخصی شما برای یادداشت‌ها و فایل‌های مهم',
        isPublic: false,
        avatarColor: '#0284c7',
        directKey,
        createdById: userId,
      })
      .onConflictDoNothing()
      .returning({ id: conversations.id });

    let convId = inserted?.id;
    if (!convId) {
      const retry = await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.directKey, directKey))
        .limit(1);
      convId = retry[0].id;
    }

    await tx
      .insert(conversationMembers)
      .values({
        conversationId: convId,
        userId,
        role: 'owner',
        lastReadMessageId: 0,
      })
      .onConflictDoNothing();

    return convId;
  });
}

export async function listUserConversations(
  userId: number
): Promise<ConversationSummaryDTO[]> {
  try {
    await ensureSavedMessages(userId);

    const myRows = await db
      .select({
        conv: conversations,
        role: conversationMembers.role,
        lastReadMessageId: conversationMembers.lastReadMessageId,
      })
      .from(conversationMembers)
      .innerJoin(conversations, eq(conversationMembers.conversationId, conversations.id))
      .where(eq(conversationMembers.userId, userId))
      .orderBy(
        sql`COALESCE(${conversations.lastMessageAt}, ${conversations.updatedAt}, ${conversations.createdAt}) DESC`
      );

    if (myRows.length === 0) return [];

    const convIds = myRows.map((r) => r.conv.id);
    const directConvIds = myRows
      .filter((r) => r.conv.type === 'direct' && !r.conv.directKey?.startsWith('saved:'))
      .map((r) => r.conv.id);

    const [memberCountMap, unreadMap] = await Promise.all([
      getMemberCountMap(convIds),
      getUnreadCountMap(
        userId,
        myRows.map((r) => ({
          conversationId: r.conv.id,
          lastReadMessageId: r.lastReadMessageId,
        }))
      ),
    ]);

    const peerMap = new Map<number, { user: PublicUserDTO; lastReadMessageId: number }>();
    if (directConvIds.length > 0) {
      const peerRows = await db
        .select({
          conversationId: conversationMembers.conversationId,
          lastReadMessageId: conversationMembers.lastReadMessageId,
          userId: users.id,
          username: users.username,
          displayName: users.displayName,
          bio: users.bio,
          avatarColor: users.avatarColor,
          lastSeenAt: users.lastSeenAt,
        })
        .from(conversationMembers)
        .innerJoin(users, eq(conversationMembers.userId, users.id))
        .where(
          and(
            inArray(conversationMembers.conversationId, directConvIds),
            ne(conversationMembers.userId, userId)
          )
        );
      for (const p of peerRows) {
        peerMap.set(p.conversationId, {
          user: toPublicUser({
            id: p.userId,
            username: p.username,
            displayName: p.displayName,
            bio: p.bio,
            avatarColor: p.avatarColor,
            lastSeenAt: p.lastSeenAt,
          }),
          lastReadMessageId: p.lastReadMessageId,
        });
      }
    }

    // For groups/channels, max read receipt from any other member
    const groupConvIds = myRows
      .filter((r) => r.conv.type === 'group' || r.conv.type === 'channel')
      .map((r) => r.conv.id);
    const maxOtherReadMap = new Map<number, number>();
    if (groupConvIds.length > 0) {
      const readRows = await db
        .select({
          conversationId: conversationMembers.conversationId,
          maxRead: sql<number>`COALESCE(MAX(${conversationMembers.lastReadMessageId}), 0)::int`,
        })
        .from(conversationMembers)
        .where(
          and(
            inArray(conversationMembers.conversationId, groupConvIds),
            ne(conversationMembers.userId, userId)
          )
        )
        .groupBy(conversationMembers.conversationId);
      for (const r of readRows) {
        maxOtherReadMap.set(r.conversationId, Number(r.maxRead));
      }
    }

    return myRows.map(({ conv, role }) => {
      const isSaved = Boolean(conv.directKey?.startsWith('saved:'));
      const peer = peerMap.get(conv.id) || null;
      const displayTitle = isSaved
        ? 'پیام‌های ذخیره‌شده'
        : conv.type === 'direct'
          ? peer?.user.displayName || peer?.user.username || 'گفتگوی شخصی'
          : conv.title || (conv.type === 'channel' ? 'کانال' : 'گروه');

      const peerLastRead = isSaved
        ? conv.lastMessageId || 0
        : conv.type === 'direct'
          ? peer?.lastReadMessageId || 0
          : maxOtherReadMap.get(conv.id) || 0;

      return {
        id: conv.id,
        type: conv.type as ConversationType,
        isSavedMessages: isSaved,
        title: displayTitle,
        handle: conv.handle,
        description: conv.description,
        isPublic: conv.isPublic,
        avatarColor: isSaved
          ? '#0284c7'
          : conv.type === 'direct' && peer
            ? peer.user.avatarColor
            : conv.avatarColor || pickAvatarColor(conv.title || String(conv.id)),
        peerUser: peer?.user || null,
        myRole: role as MemberRole,
        isMember: true,
        memberCount: memberCountMap.get(conv.id) || 1,
        unreadCount: isSaved ? 0 : unreadMap.get(conv.id) || 0,
        lastMessageId: conv.lastMessageId,
        lastMessageText: conv.lastMessageText,
        lastMessageSenderId: conv.lastMessageSenderId,
        lastMessageAt: conv.lastMessageAt ? conv.lastMessageAt.toISOString() : null,
        peerLastReadMessageId: peerLastRead,
        createdAt: conv.createdAt.toISOString(),
      };
    });
  } catch (error) {
    console.error('Failed to list user conversations:', error);
    throw new Error('خطا در بارگذاری فهرست گفتگوها.', { cause: error });
  }
}

export async function getConversationSummaryForUser(
  userId: number,
  conversationId: number
): Promise<ConversationSummaryDTO | null> {
  const convRows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  const conv = convRows[0];
  if (!conv) return null;

  const memRows = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  const myMem = memRows.find((m) => m.userId === userId) || null;

  if (!myMem && !conv.isPublic) {
    return null;
  }

  const isSaved = Boolean(conv.directKey?.startsWith('saved:'));
  let peerUser: PublicUserDTO | null = null;
  let peerLastReadMessageId = 0;

  if (conv.type === 'direct' && !isSaved) {
    const peerMem = memRows.find((m) => m.userId !== userId);
    if (peerMem) {
      const pRows = await db
        .select({
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          bio: users.bio,
          avatarColor: users.avatarColor,
          lastSeenAt: users.lastSeenAt,
        })
        .from(users)
        .where(eq(users.id, peerMem.userId))
        .limit(1);
      if (pRows[0]) {
        peerUser = toPublicUser(pRows[0]);
      }
      peerLastReadMessageId = peerMem.lastReadMessageId;
    }
  } else {
    const otherReads = memRows
      .filter((m) => m.userId !== userId)
      .map((m) => m.lastReadMessageId);
    peerLastReadMessageId = otherReads.length > 0 ? Math.max(...otherReads) : 0;
  }

  let unreadCount = 0;
  if (myMem && !isSaved) {
    const uRows = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.isDeleted, false),
          ne(messages.senderId, userId),
          gt(messages.id, myMem.lastReadMessageId)
        )
      );
    unreadCount = Number(uRows[0]?.count || 0);
  }

  const displayTitle = isSaved
    ? 'پیام‌های ذخیره‌شده'
    : conv.type === 'direct'
      ? peerUser?.displayName || peerUser?.username || 'گفتگوی شخصی'
      : conv.title || (conv.type === 'channel' ? 'کانال' : 'گروه');

  return {
    id: conv.id,
    type: conv.type as ConversationType,
    isSavedMessages: isSaved,
    title: displayTitle,
    handle: conv.handle,
    description: conv.description,
    isPublic: conv.isPublic,
    avatarColor: isSaved
      ? '#0284c7'
      : conv.type === 'direct' && peerUser
        ? peerUser.avatarColor
        : conv.avatarColor || pickAvatarColor(conv.title || String(conv.id)),
    peerUser,
    myRole: myMem ? (myMem.role as MemberRole) : null,
    isMember: Boolean(myMem),
    memberCount: memRows.length,
    unreadCount,
    lastMessageId: conv.lastMessageId,
    lastMessageText: conv.lastMessageText,
    lastMessageSenderId: conv.lastMessageSenderId,
    lastMessageAt: conv.lastMessageAt ? conv.lastMessageAt.toISOString() : null,
    peerLastReadMessageId: isSaved ? conv.lastMessageId || 0 : peerLastReadMessageId,
    createdAt: conv.createdAt.toISOString(),
  };
}

export async function discoverPublicConversations(
  userId: number,
  rawSearch: string,
  limit = 25
): Promise<ConversationSummaryDTO[]> {
  const trimmed = rawSearch.trim().replace(/^@+/, '').slice(0, 64);
  const safeLimit = Math.min(Math.max(1, limit), 50);

  const conditions = [
    eq(conversations.isPublic, true),
    or(eq(conversations.type, 'channel'), eq(conversations.type, 'group'))!,
  ];

  if (trimmed) {
    const pattern = `%${escapeLikePattern(trimmed)}%`;
    conditions.push(
      or(
        ilike(conversations.title, pattern),
        ilike(conversations.handle, pattern),
        ilike(conversations.description, pattern)
      )!
    );
  }

  const rows = await db
    .select()
    .from(conversations)
    .where(and(...conditions))
    .orderBy(desc(conversations.lastMessageAt), desc(conversations.createdAt))
    .limit(safeLimit);

  if (rows.length === 0) return [];
  const convIds = rows.map((r) => r.id);

  const [memberCountMap, myMemberships] = await Promise.all([
    getMemberCountMap(convIds),
    db
      .select({
        conversationId: conversationMembers.conversationId,
        role: conversationMembers.role,
      })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.userId, userId),
          inArray(conversationMembers.conversationId, convIds)
        )
      ),
  ]);

  const myRoleMap = new Map<number, MemberRole>();
  for (const m of myMemberships) {
    myRoleMap.set(m.conversationId, m.role as MemberRole);
  }

  return rows.map((conv) => ({
    id: conv.id,
    type: conv.type as ConversationType,
    isSavedMessages: false,
    title: conv.title || (conv.type === 'channel' ? 'کانال عمومی' : 'گروه عمومی'),
    handle: conv.handle,
    description: conv.description,
    isPublic: true,
    avatarColor: conv.avatarColor || pickAvatarColor(conv.title || String(conv.id)),
    peerUser: null,
    myRole: myRoleMap.get(conv.id) || null,
    isMember: myRoleMap.has(conv.id),
    memberCount: memberCountMap.get(conv.id) || 0,
    unreadCount: 0,
    lastMessageId: conv.lastMessageId,
    lastMessageText: conv.lastMessageText,
    lastMessageSenderId: conv.lastMessageSenderId,
    lastMessageAt: conv.lastMessageAt ? conv.lastMessageAt.toISOString() : null,
    peerLastReadMessageId: 0,
    createdAt: conv.createdAt.toISOString(),
  }));
}

export async function getOrCreateDirectConversation(
  userId: number,
  targetUserId: number
): Promise<ConversationSummaryDTO> {
  if (userId === targetUserId) {
    const savedId = await ensureSavedMessages(userId);
    const summary = await getConversationSummaryForUser(userId, savedId);
    if (!summary) throw new Error('خطا در باز کردن پیام‌های ذخیره‌شده.');
    return summary;
  }

  const targetRows = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, targetUserId))
    .limit(1);
  if (targetRows.length === 0) {
    throw new Error('کاربر مورد نظر یافت نشد.');
  }

  const minId = Math.min(userId, targetUserId);
  const maxId = Math.max(userId, targetUserId);
  const directKey = `${minId}:${maxId}`;

  const convId = await db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.directKey, directKey))
      .limit(1);

    if (existing.length > 0) {
      return existing[0].id;
    }

    const [inserted] = await tx
      .insert(conversations)
      .values({
        type: 'direct',
        isPublic: false,
        directKey,
        createdById: userId,
      })
      .onConflictDoNothing()
      .returning({ id: conversations.id });

    let id = inserted?.id;
    if (!id) {
      const retry = await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.directKey, directKey))
        .limit(1);
      id = retry[0].id;
    }

    await tx
      .insert(conversationMembers)
      .values([
        { conversationId: id, userId: minId, role: 'member', lastReadMessageId: 0 },
        { conversationId: id, userId: maxId, role: 'member', lastReadMessageId: 0 },
      ])
      .onConflictDoNothing();

    return id;
  });

  const summary = await getConversationSummaryForUser(userId, convId);
  if (!summary) throw new Error('خطا در ایجاد گفتگوی شخصی.');
  return summary;
}

export async function createGroupOrChannel(
  ownerId: number,
  input: {
    type: 'group' | 'channel';
    title: string;
    handle?: string | null;
    description?: string | null;
    isPublic?: boolean;
    avatarColor?: string | null;
    memberIds?: number[];
  }
): Promise<{ conversation: ConversationSummaryDTO; memberIds: number[] }> {
  const title = (input.title || '').trim().slice(0, 100);
  if (!title) {
    throw new Error(
      input.type === 'channel' ? 'نام کانال الزامی است.' : 'نام گروه الزامی است.'
    );
  }

  const description = input.description
    ? input.description.trim().slice(0, 500)
    : null;
  const isPublic = Boolean(input.isPublic);
  const handle = normalizeHandle(input.handle);
  if (isPublic && !handle) {
    throw new Error('برای گروه یا کانال عمومی، تعیین یک آیدی انگلیسی الزامی است.');
  }

  const uniqueMemberIds = Array.from(
    new Set((input.memberIds || []).filter((id) => Number.isInteger(id) && id > 0 && id !== ownerId))
  ).slice(0, 200);

  let validMemberIds: number[] = [];
  if (uniqueMemberIds.length > 0) {
    const found = await db
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, uniqueMemberIds));
    validMemberIds = found.map((u) => u.id);
  }

  try {
    const convId = await db.transaction(async (tx) => {
      if (handle) {
        const conflict = await tx
          .select({ id: conversations.id })
          .from(conversations)
          .where(eq(conversations.handle, handle))
          .limit(1);
        if (conflict.length > 0) {
          throw new Error('این آیدی قبلاً برای کانال یا گروه دیگری ثبت شده است.');
        }
      }

      const [created] = await tx
        .insert(conversations)
        .values({
          type: input.type,
          title,
          handle,
          description,
          isPublic,
          avatarColor: sanitizeAvatarColor(input.avatarColor, title),
          createdById: ownerId,
          lastMessageAt: new Date(),
        })
        .returning({ id: conversations.id });

      await tx.insert(conversationMembers).values([
        {
          conversationId: created.id,
          userId: ownerId,
          role: 'owner',
          lastReadMessageId: 0,
        },
        ...validMemberIds.map((uid) => ({
          conversationId: created.id,
          userId: uid,
          role: 'member',
          lastReadMessageId: 0,
        })),
      ]);

      return created.id;
    });

    const summary = await getConversationSummaryForUser(ownerId, convId);
    if (!summary) throw new Error('خطا در دریافت اطلاعات گفتگوی جدید.');
    return { conversation: summary, memberIds: [ownerId, ...validMemberIds] };
  } catch (error) {
    if (error instanceof Error && error.message.includes('آیدی')) {
      throw error;
    }
    const pgCode = (error as { code?: string })?.code;
    if (pgCode === '23505') {
      throw new Error('این آیدی قبلاً ثبت شده است.');
    }
    console.error('Failed to create group or channel:', error);
    throw new Error('خطا در ایجاد گروه یا کانال.', { cause: error });
  }
}

async function hydrateMessages(
  userId: number,
  rawRows: Array<{
    msg: typeof messages.$inferSelect;
    sender: {
      id: number;
      username: string | null;
      displayName: string | null;
      bio: string | null;
      avatarColor: string | null;
      lastSeenAt: Date;
    };
  }>
): Promise<MessageDTO[]> {
  if (rawRows.length === 0) return [];

  const msgIds = rawRows.map((r) => r.msg.id);
  const replyIds = Array.from(
    new Set(
      rawRows
        .map((r) => r.msg.replyToId)
        .filter((id): id is number => typeof id === 'number' && id > 0)
    )
  );

  const [reactionRows, replyRows] = await Promise.all([
    db
      .select()
      .from(messageReactions)
      .where(inArray(messageReactions.messageId, msgIds)),
    replyIds.length > 0
      ? db
          .select({
            id: messages.id,
            body: messages.body,
            attachmentName: messages.attachmentName,
            isDeleted: messages.isDeleted,
            senderDisplayName: users.displayName,
            senderUsername: users.username,
          })
          .from(messages)
          .innerJoin(users, eq(messages.senderId, users.id))
          .where(inArray(messages.id, replyIds))
      : Promise.resolve([]),
  ]);

  const replyMap = new Map<number, MessageReplyPreviewDTO>();
  for (const r of replyRows) {
    replyMap.set(r.id, {
      id: r.id,
      senderName: r.senderDisplayName || r.senderUsername || 'کاربر',
      body: r.isDeleted ? null : r.body ? r.body.slice(0, 120) : null,
      attachmentName: r.isDeleted ? null : r.attachmentName,
      isDeleted: r.isDeleted,
    });
  }

  const reactionGroupMap = new Map<number, Map<string, { count: number; byMe: boolean }>>();
  for (const r of reactionRows) {
    let byEmoji = reactionGroupMap.get(r.messageId);
    if (!byEmoji) {
      byEmoji = new Map();
      reactionGroupMap.set(r.messageId, byEmoji);
    }
    const cur = byEmoji.get(r.emoji) || { count: 0, byMe: false };
    cur.count += 1;
    if (r.userId === userId) cur.byMe = true;
    byEmoji.set(r.emoji, cur);
  }

  return rawRows.map(({ msg, sender }) => {
    const byEmoji = reactionGroupMap.get(msg.id);
    const reactions: MessageReactionDTO[] = byEmoji
      ? Array.from(byEmoji.entries()).map(([emoji, info]) => ({
          emoji,
          count: info.count,
          reactedByMe: info.byMe,
        }))
      : [];

    return {
      id: msg.id,
      conversationId: msg.conversationId,
      senderId: msg.senderId,
      sender: toPublicUser(sender),
      replyToId: msg.replyToId,
      replyTo: msg.replyToId ? replyMap.get(msg.replyToId) || null : null,
      body: msg.isDeleted ? null : msg.body,
      attachmentName: msg.isDeleted ? null : msg.attachmentName,
      attachmentMime: msg.isDeleted ? null : msg.attachmentMime,
      attachmentSize:
        msg.isDeleted || msg.attachmentSize === null
          ? null
          : Number(msg.attachmentSize),
      hasAttachment: Boolean(!msg.isDeleted && msg.attachmentKey),
      isEdited: msg.isEdited,
      isPinned: msg.isPinned,
      isDeleted: msg.isDeleted,
      reactions,
      createdAt: msg.createdAt.toISOString(),
      updatedAt: msg.updatedAt.toISOString(),
    };
  });
}

export async function getConversationDetails(
  userId: number,
  conversationId: number
): Promise<ConversationDetailsDTO | null> {
  const summary = await getConversationSummaryForUser(userId, conversationId);
  if (!summary) return null;

  const [memberRows, pinnedRaw, mediaCountRows] = await Promise.all([
    db
      .select({
        userId: conversationMembers.userId,
        role: conversationMembers.role,
        lastReadMessageId: conversationMembers.lastReadMessageId,
        joinedAt: conversationMembers.joinedAt,
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        bio: users.bio,
        avatarColor: users.avatarColor,
        lastSeenAt: users.lastSeenAt,
      })
      .from(conversationMembers)
      .innerJoin(users, eq(conversationMembers.userId, users.id))
      .where(eq(conversationMembers.conversationId, conversationId))
      .orderBy(
        sql`CASE ${conversationMembers.role} WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END`,
        asc(conversationMembers.joinedAt)
      ),
    db
      .select({
        msg: messages,
        sender: {
          id: users.id,
          username: users.username,
          displayName: users.displayName,
          bio: users.bio,
          avatarColor: users.avatarColor,
          lastSeenAt: users.lastSeenAt,
        },
      })
      .from(messages)
      .innerJoin(users, eq(messages.senderId, users.id))
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.isPinned, true),
          eq(messages.isDeleted, false)
        )
      )
      .orderBy(desc(messages.id))
      .limit(10),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.isDeleted, false),
          sql`${messages.attachmentKey} IS NOT NULL`
        )
      ),
  ]);

  const pinnedMessages = await hydrateMessages(userId, pinnedRaw);

  return {
    ...summary,
    members: memberRows.map((m) => ({
      userId: m.userId,
      role: m.role as MemberRole,
      lastReadMessageId: m.lastReadMessageId,
      joinedAt: m.joinedAt.toISOString(),
      user: toPublicUser({
        id: m.id,
        username: m.username,
        displayName: m.displayName,
        bio: m.bio,
        avatarColor: m.avatarColor,
        lastSeenAt: m.lastSeenAt,
      }),
    })),
    pinnedMessages,
    mediaCount: Number(mediaCountRows[0]?.count || 0),
  };
}

export async function updateConversationMeta(
  userId: number,
  conversationId: number,
  patch: {
    title?: string;
    description?: string | null;
    handle?: string | null;
    isPublic?: boolean;
    avatarColor?: string | null;
  }
): Promise<ConversationSummaryDTO> {
  const convRows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  const conv = convRows[0];
  if (!conv) throw new Error('گفتگو یافت نشد.');
  if (conv.type === 'direct') {
    throw new Error('اطلاعات گفتگوی شخصی قابل ویرایش نیست.');
  }

  const memRows = await db
    .select()
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId)
      )
    )
    .limit(1);
  const myMem = memRows[0];
  if (!myMem || (myMem.role !== 'owner' && myMem.role !== 'admin')) {
    throw new Error('فقط سازنده یا مدیران می‌توانند اطلاعات را ویرایش کنند.');
  }

  const updates: Partial<typeof conversations.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (patch.title !== undefined) {
    const t = patch.title.trim().slice(0, 100);
    if (!t) throw new Error('نام نمی‌تواند خالی باشد.');
    updates.title = t;
  }
  if (patch.description !== undefined) {
    updates.description = patch.description ? patch.description.trim().slice(0, 500) : null;
  }
  if (patch.avatarColor !== undefined && patch.avatarColor && AVATAR_COLORS.includes(patch.avatarColor)) {
    updates.avatarColor = patch.avatarColor;
  }

  const nextIsPublic = patch.isPublic !== undefined ? Boolean(patch.isPublic) : conv.isPublic;
  const nextHandle =
    patch.handle !== undefined ? normalizeHandle(patch.handle) : conv.handle;

  if (nextIsPublic && !nextHandle) {
    throw new Error('برای عمومی کردن گروه یا کانال، تعیین آیدی انگلیسی الزامی است.');
  }

  updates.isPublic = nextIsPublic;
  updates.handle = nextHandle;

  try {
    await db
      .update(conversations)
      .set(updates)
      .where(eq(conversations.id, conversationId));
  } catch (error) {
    const pgCode = (error as { code?: string })?.code;
    if (pgCode === '23505') {
      throw new Error('این آیدی قبلاً ثبت شده است.');
    }
    throw new Error('خطا در بروزرسانی اطلاعات.', { cause: error });
  }

  const summary = await getConversationSummaryForUser(userId, conversationId);
  if (!summary) throw new Error('خطا در دریافت اطلاعات بروزشده.');
  return summary;
}

export async function joinPublicConversation(
  userId: number,
  conversationId: number
): Promise<ConversationSummaryDTO> {
  const convRows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  const conv = convRows[0];
  if (!conv || !conv.isPublic || conv.type === 'direct') {
    throw new Error('این گفتگو عمومی نیست یا یافت نشد.');
  }

  await db
    .insert(conversationMembers)
    .values({
      conversationId,
      userId,
      role: 'member',
      lastReadMessageId: conv.lastMessageId || 0,
    })
    .onConflictDoNothing();

  const summary = await getConversationSummaryForUser(userId, conversationId);
  if (!summary) throw new Error('خطا در عضویت.');
  return summary;
}

export async function leaveConversation(
  userId: number,
  conversationId: number
): Promise<{ deletedConversation: boolean; affectedMemberIds: number[] }> {
  return await db.transaction(async (tx) => {
    const convRows = await tx
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    const conv = convRows[0];
    if (!conv) throw new Error('گفتگو یافت نشد.');
    if (conv.directKey?.startsWith('saved:')) {
      throw new Error('پیام‌های ذخیره‌شده قابل ترک کردن نیست.');
    }

    const memRows = await tx
      .select()
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, conversationId))
      .orderBy(asc(conversationMembers.joinedAt));
    const myMem = memRows.find((m) => m.userId === userId);
    if (!myMem) throw new Error('شما عضو این گفتگو نیستید.');

    if (conv.type === 'direct') {
      throw new Error('گفتگوی شخصی قابل ترک کردن نیست.');
    }

    const remaining = memRows.filter((m) => m.userId !== userId);
    const affectedMemberIds = memRows.map((m) => m.userId);

    if (remaining.length === 0) {
      await tx.delete(conversations).where(eq(conversations.id, conversationId));
      return { deletedConversation: true, affectedMemberIds };
    }

    await tx
      .delete(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, userId)
        )
      );

    if (myMem.role === 'owner') {
      const nextOwner =
        remaining.find((m) => m.role === 'admin') || remaining[0];
      await tx
        .update(conversationMembers)
        .set({ role: 'owner' })
        .where(eq(conversationMembers.id, nextOwner.id));
    }

    return { deletedConversation: false, affectedMemberIds };
  });
}

export async function addMembersToConversation(
  actorId: number,
  conversationId: number,
  userIds: number[]
): Promise<{ addedUserIds: number[]; allMemberIds: number[] }> {
  const convRows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  const conv = convRows[0];
  if (!conv || conv.type === 'direct') {
    throw new Error('افزودن عضو فقط در گروه و کانال مجاز است.');
  }

  const memRows = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  const actor = memRows.find((m) => m.userId === actorId);
  if (!actor) throw new Error('شما عضو این گفتگو نیستید.');
  if (conv.type === 'channel' && actor.role !== 'owner' && actor.role !== 'admin') {
    throw new Error('فقط مدیران کانال می‌توانند عضو جدید اضافه کنند.');
  }

  const existingIds = new Set(memRows.map((m) => m.userId));
  const candidates = Array.from(
    new Set(userIds.filter((id) => Number.isInteger(id) && id > 0 && !existingIds.has(id)))
  ).slice(0, 100);

  if (candidates.length === 0) {
    return { addedUserIds: [], allMemberIds: Array.from(existingIds) };
  }

  const foundUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.id, candidates));
  const addedUserIds = foundUsers.map((u) => u.id);

  if (addedUserIds.length > 0) {
    await db
      .insert(conversationMembers)
      .values(
        addedUserIds.map((uid) => ({
          conversationId,
          userId: uid,
          role: 'member',
          lastReadMessageId: conv.lastMessageId || 0,
        }))
      )
      .onConflictDoNothing();
  }

  return {
    addedUserIds,
    allMemberIds: [...Array.from(existingIds), ...addedUserIds],
  };
}

export async function updateMemberRole(
  actorId: number,
  conversationId: number,
  targetUserId: number,
  newRole: 'admin' | 'member'
): Promise<number[]> {
  const convRows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  const conv = convRows[0];
  if (!conv || conv.type === 'direct') {
    throw new Error('تغییر نقش فقط در گروه و کانال مجاز است.');
  }

  const memRows = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  const actor = memRows.find((m) => m.userId === actorId);
  const target = memRows.find((m) => m.userId === targetUserId);
  if (!actor || actor.role !== 'owner') {
    throw new Error('فقط سازنده می‌تواند نقش اعضا را تغییر دهد.');
  }
  if (!target) throw new Error('عضو مورد نظر یافت نشد.');
  if (target.role === 'owner') throw new Error('نقش سازنده قابل تغییر نیست.');

  await db
    .update(conversationMembers)
    .set({ role: newRole })
    .where(eq(conversationMembers.id, target.id));

  return memRows.map((m) => m.userId);
}

export async function removeMemberFromConversation(
  actorId: number,
  conversationId: number,
  targetUserId: number
): Promise<number[]> {
  const convRows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  const conv = convRows[0];
  if (!conv || conv.type === 'direct') {
    throw new Error('حذف عضو فقط در گروه و کانال مجاز است.');
  }

  const memRows = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  const actor = memRows.find((m) => m.userId === actorId);
  const target = memRows.find((m) => m.userId === targetUserId);

  if (!actor || (actor.role !== 'owner' && actor.role !== 'admin')) {
    throw new Error('فقط سازنده یا مدیران می‌توانند اعضا را حذف کنند.');
  }
  if (!target) throw new Error('عضو مورد نظر یافت نشد.');
  if (target.role === 'owner') throw new Error('سازنده قابل حذف نیست.');
  if (actor.role === 'admin' && target.role === 'admin') {
    throw new Error('مدیر نمی‌تواند مدیر دیگری را حذف کند.');
  }

  await db
    .delete(conversationMembers)
    .where(eq(conversationMembers.id, target.id));

  return memRows.map((m) => m.userId);
}

export async function listMessages(
  userId: number,
  conversationId: number,
  options: { beforeId?: number; limit?: number; search?: string; mediaOnly?: boolean } = {}
): Promise<{ messages: MessageDTO[]; hasMore: boolean }> {
  const convRows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  const conv = convRows[0];
  if (!conv) throw new Error('گفتگو یافت نشد.');

  const myMem = await db
    .select({ id: conversationMembers.id })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId)
      )
    )
    .limit(1);

  if (myMem.length === 0 && !conv.isPublic) {
    throw new Error('شما اجازه مشاهده پیام‌های این گفتگو را ندارید.');
  }

  const safeLimit = Math.min(Math.max(1, options.limit || 50), 100);
  const conditions = [eq(messages.conversationId, conversationId)];

  if (options.beforeId && options.beforeId > 0) {
    conditions.push(lt(messages.id, options.beforeId));
  }
  if (options.search && options.search.trim()) {
    const pattern = `%${escapeLikePattern(options.search.trim().slice(0, 80))}%`;
    conditions.push(eq(messages.isDeleted, false));
    conditions.push(
      or(ilike(messages.body, pattern), ilike(messages.attachmentName, pattern))!
    );
  }
  if (options.mediaOnly) {
    conditions.push(eq(messages.isDeleted, false));
    conditions.push(sql`${messages.attachmentKey} IS NOT NULL`);
  }

  const rawRows = await db
    .select({
      msg: messages,
      sender: {
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        bio: users.bio,
        avatarColor: users.avatarColor,
        lastSeenAt: users.lastSeenAt,
      },
    })
    .from(messages)
    .innerJoin(users, eq(messages.senderId, users.id))
    .where(and(...conditions))
    .orderBy(desc(messages.id))
    .limit(safeLimit + 1);

  const hasMore = rawRows.length > safeLimit;
  const page = rawRows.slice(0, safeLimit).reverse();
  const hydrated = await hydrateMessages(userId, page);
  return { messages: hydrated, hasMore };
}

export async function assertCanPostToConversation(
  userId: number,
  conversationId: number
): Promise<void> {
  const convRows = await db
    .select({ id: conversations.id, type: conversations.type })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  const conv = convRows[0];
  if (!conv) throw new Error('گفتگو یافت نشد.');

  const memRows = await db
    .select({ role: conversationMembers.role })
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.userId, userId)
      )
    )
    .limit(1);
  const myMem = memRows[0];
  if (!myMem) {
    throw new Error('ابتدا باید در این گفتگو عضو شوید.');
  }
  if (conv.type === 'channel' && myMem.role !== 'owner' && myMem.role !== 'admin') {
    throw new Error('در کانال فقط مدیران اجازه ارسال پیام دارند.');
  }
}

export async function getUserAttachmentUsedBytes(userId: number): Promise<number> {
  const [row] = await db
    .select({
      total: sql<string>`coalesce(sum(${messages.attachmentSize}), 0)::text`,
    })
    .from(messages)
    .where(
      and(
        eq(messages.senderId, userId),
        eq(messages.isDeleted, false),
        sql`${messages.attachmentKey} is not null`
      )
    );
  return Number(row?.total || 0);
}

export async function createMessage(
  userId: number,
  conversationId: number,
  input: {
    body?: string | null;
    replyToId?: number | null;
    attachment?: {
      name: string;
      mime: string;
      size: number;
      key: string;
    } | null;
  }
): Promise<{ message: MessageDTO; memberIds: number[]; isPublic: boolean }> {
  const cleanBody =
    typeof input.body === 'string' ? input.body.trim().slice(0, 4000) : '';
  const hasAttachment = Boolean(input.attachment?.key);

  if (!cleanBody && !hasAttachment) {
    throw new Error('متن پیام یا فایل پیوست الزامی است.');
  }

  const convRows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  const conv = convRows[0];
  if (!conv) throw new Error('گفتگو یافت نشد.');

  const memRows = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  const myMem = memRows.find((m) => m.userId === userId);
  if (!myMem) {
    throw new Error('ابتدا باید در این گفتگو عضو شوید.');
  }
  if (conv.type === 'channel' && myMem.role !== 'owner' && myMem.role !== 'admin') {
    throw new Error('در کانال فقط مدیران اجازه ارسال پیام دارند.');
  }

  let validatedReplyToId: number | null = null;
  if (input.replyToId && Number.isInteger(input.replyToId) && input.replyToId > 0) {
    const replyCheck = await db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.id, input.replyToId),
          eq(messages.conversationId, conversationId)
        )
      )
      .limit(1);
    if (replyCheck.length > 0) {
      validatedReplyToId = input.replyToId;
    }
  }

  const inserted = await db.transaction(async (tx) => {
    const now = new Date();
    const [msg] = await tx
      .insert(messages)
      .values({
        conversationId,
        senderId: userId,
        replyToId: validatedReplyToId,
        body: cleanBody || null,
        attachmentName: input.attachment?.name || null,
        attachmentMime: input.attachment?.mime || null,
        attachmentSize: input.attachment ? input.attachment.size : null,
        attachmentKey: input.attachment?.key || null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    const snippet = formatMessageSnippet(cleanBody || null, input.attachment?.name || null);
    await tx
      .update(conversations)
      .set({
        lastMessageId: msg.id,
        lastMessageText: snippet,
        lastMessageSenderId: userId,
        lastMessageAt: now,
        updatedAt: now,
      })
      .where(eq(conversations.id, conversationId));

    await tx
      .update(conversationMembers)
      .set({ lastReadMessageId: msg.id })
      .where(eq(conversationMembers.id, myMem.id));

    return msg;
  });

  const senderRows = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      bio: users.bio,
      avatarColor: users.avatarColor,
      lastSeenAt: users.lastSeenAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  const [hydrated] = await hydrateMessages(userId, [
    { msg: inserted, sender: senderRows[0] },
  ]);

  return {
    message: hydrated,
    memberIds: memRows.map((m) => m.userId),
    isPublic: conv.isPublic,
  };
}

export async function updateMessage(
  userId: number,
  messageId: number,
  patch: { body?: string; isPinned?: boolean }
): Promise<{ message: MessageDTO; memberIds: number[]; conversationLastUpdated: boolean }> {
  const rows = await db
    .select({
      msg: messages,
      conv: conversations,
    })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(eq(messages.id, messageId))
    .limit(1);

  if (rows.length === 0) throw new Error('پیام یافت نشد.');
  const { msg, conv } = rows[0];
  if (msg.isDeleted) throw new Error('پیام حذف‌شده قابل ویرایش نیست.');

  const memRows = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conv.id));
  const myMem = memRows.find((m) => m.userId === userId);
  if (!myMem) throw new Error('دسترسی مجاز نیست.');

  const isAdmin = myMem.role === 'owner' || myMem.role === 'admin';
  const updates: Partial<typeof messages.$inferInsert> = {
    updatedAt: new Date(),
  };
  let conversationLastUpdated = false;

  if (patch.body !== undefined) {
    if (msg.senderId !== userId && !(conv.type === 'channel' && isAdmin)) {
      throw new Error('فقط فرستنده پیام می‌تواند آن را ویرایش کند.');
    }
    const clean = patch.body.trim().slice(0, 4000);
    if (!clean && !msg.attachmentKey) {
      throw new Error('متن پیام نمی‌تواند خالی باشد.');
    }
    updates.body = clean || null;
    updates.isEdited = true;
  }

  if (patch.isPinned !== undefined) {
    if (conv.type !== 'direct' && !isAdmin) {
      throw new Error('فقط مدیران می‌توانند پیام را سنجاق کنند.');
    }
    updates.isPinned = Boolean(patch.isPinned);
  }

  const [updatedMsg] = await db
    .update(messages)
    .set(updates)
    .where(eq(messages.id, messageId))
    .returning();

  if (patch.body !== undefined && conv.lastMessageId === msg.id) {
    await db
      .update(conversations)
      .set({
        lastMessageText: formatMessageSnippet(updatedMsg.body, updatedMsg.attachmentName),
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conv.id));
    conversationLastUpdated = true;
  }

  const senderRows = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      bio: users.bio,
      avatarColor: users.avatarColor,
      lastSeenAt: users.lastSeenAt,
    })
    .from(users)
    .where(eq(users.id, updatedMsg.senderId))
    .limit(1);

  const [hydrated] = await hydrateMessages(userId, [
    { msg: updatedMsg, sender: senderRows[0] },
  ]);

  return {
    message: hydrated,
    memberIds: memRows.map((m) => m.userId),
    conversationLastUpdated,
  };
}

export async function deleteMessage(
  userId: number,
  messageId: number
): Promise<{
  conversationId: number;
  memberIds: number[];
  attachmentKeyToRemove: string | null;
  lastMessageSnippet: string | null;
}> {
  const rows = await db
    .select({
      msg: messages,
      conv: conversations,
    })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(eq(messages.id, messageId))
    .limit(1);

  if (rows.length === 0) throw new Error('پیام یافت نشد.');
  const { msg, conv } = rows[0];

  const memRows = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conv.id));
  const myMem = memRows.find((m) => m.userId === userId);
  if (!myMem) throw new Error('دسترسی مجاز نیست.');

  const isAdmin = myMem.role === 'owner' || myMem.role === 'admin';
  if (msg.senderId !== userId && !isAdmin) {
    throw new Error('شما اجازه حذف این پیام را ندارید.');
  }

  const attachmentKeyToRemove = msg.attachmentKey || null;

  await db
    .update(messages)
    .set({
      body: null,
      attachmentName: null,
      attachmentMime: null,
      attachmentSize: null,
      attachmentKey: null,
      isPinned: false,
      isDeleted: true,
      updatedAt: new Date(),
    })
    .where(eq(messages.id, messageId));

  let lastMessageSnippet: string | null = null;
  if (conv.lastMessageId === msg.id) {
    lastMessageSnippet = 'پیام حذف شد';
    await db
      .update(conversations)
      .set({
        lastMessageText: lastMessageSnippet,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conv.id));
  }

  return {
    conversationId: conv.id,
    memberIds: memRows.map((m) => m.userId),
    attachmentKeyToRemove,
    lastMessageSnippet,
  };
}

export async function toggleReaction(
  userId: number,
  messageId: number,
  rawEmoji: string
): Promise<{
  conversationId: number;
  messageId: number;
  emoji: string;
  count: number;
  memberIds: number[];
}> {
  const emoji = (rawEmoji || '').trim().slice(0, 12);
  if (!emoji) throw new Error('ایموجی نامعتبر است.');

  const rows = await db
    .select({
      msgId: messages.id,
      conversationId: messages.conversationId,
      isDeleted: messages.isDeleted,
    })
    .from(messages)
    .where(eq(messages.id, messageId))
    .limit(1);
  if (rows.length === 0 || rows[0].isDeleted) {
    throw new Error('پیام یافت نشد.');
  }

  const convId = rows[0].conversationId;
  const memRows = await db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, convId));
  if (!memRows.some((m) => m.userId === userId)) {
    throw new Error('برای ثبت واکنش باید عضو گفتگو باشید.');
  }

  const existing = await db
    .select({ id: messageReactions.id })
    .from(messageReactions)
    .where(
      and(
        eq(messageReactions.messageId, messageId),
        eq(messageReactions.userId, userId),
        eq(messageReactions.emoji, emoji)
      )
    )
    .limit(1);

  if (existing.length > 0) {
    await db
      .delete(messageReactions)
      .where(eq(messageReactions.id, existing[0].id));
  } else {
    await db.insert(messageReactions).values({
      messageId,
      userId,
      emoji,
    });
  }

  const countRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(messageReactions)
    .where(
      and(
        eq(messageReactions.messageId, messageId),
        eq(messageReactions.emoji, emoji)
      )
    );

  return {
    conversationId: convId,
    messageId,
    emoji,
    count: Number(countRows[0]?.count || 0),
    memberIds: memRows.map((m) => m.userId),
  };
}

export async function markConversationRead(
  userId: number,
  conversationId: number,
  messageId: number
): Promise<{ memberIds: number[]; lastReadMessageId: number } | null> {
  const memRows = await db
    .select()
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  const myMem = memRows.find((m) => m.userId === userId);
  if (!myMem) return null;

  const targetId = Math.max(myMem.lastReadMessageId || 0, Math.floor(messageId || 0));
  if (targetId <= myMem.lastReadMessageId) {
    return null;
  }

  await db
    .update(conversationMembers)
    .set({ lastReadMessageId: targetId })
    .where(eq(conversationMembers.id, myMem.id));

  return {
    memberIds: memRows.map((m) => m.userId),
    lastReadMessageId: targetId,
  };
}

export async function getConversationMemberIds(
  conversationId: number
): Promise<number[]> {
  const rows = await db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));
  return rows.map((r) => r.userId);
}

export async function getMessageAttachmentWithAccess(
  userId: number,
  messageId: number
): Promise<{
  attachmentKey: string;
  attachmentName: string;
  attachmentMime: string | null;
} | null> {
  const rows = await db
    .select({
      msg: messages,
      isPublic: conversations.isPublic,
    })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(eq(messages.id, messageId))
    .limit(1);

  if (rows.length === 0) return null;
  const { msg, isPublic } = rows[0];
  if (msg.isDeleted || !msg.attachmentKey) return null;

  if (!isPublic) {
    const mem = await db
      .select({ id: conversationMembers.id })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, msg.conversationId),
          eq(conversationMembers.userId, userId)
        )
      )
      .limit(1);
    if (mem.length === 0) return null;
  }

  return {
    attachmentKey: msg.attachmentKey,
    attachmentName: msg.attachmentName || 'file',
    attachmentMime: msg.attachmentMime,
  };
}
