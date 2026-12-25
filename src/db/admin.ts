import { and, asc, desc, eq, gte, ilike, isNotNull, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  conversationMembers,
  conversations,
  items,
  messages,
  users,
  type UserRecord,
} from './schema.ts';
import { escapeLikePattern, pickAvatarColor } from './users.ts';

export type AdminUserRole = 'admin' | 'user';

export interface AdminUserRow {
  id: number;
  uid: string;
  username: string | null;
  role: string;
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

export interface AdminConversationRow {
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

export interface AdminMessageRow {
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

export interface AdminStorageFileRow {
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

export interface AdminOverviewData {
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
}

function classifyMimeCategory(
  mimeType: string | null,
  name: string | null
): 'images' | 'media' | 'documents' | 'other' {
  const mime = (mimeType || '').toLowerCase();
  const ext = (name || '').split('.').pop()?.toLowerCase() || '';
  if (
    mime.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg'].includes(ext)
  ) {
    return 'images';
  }
  if (
    mime.startsWith('video/') ||
    mime.startsWith('audio/') ||
    ['mp4', 'webm', 'ogg', 'mov', 'mp3', 'wav', 'm4a', 'flac', 'aac'].includes(ext)
  ) {
    return 'media';
  }
  if (
    mime === 'application/pdf' ||
    mime.startsWith('text/') ||
    mime.includes('word') ||
    mime.includes('sheet') ||
    mime.includes('presentation') ||
    mime.includes('document') ||
    mime === 'application/json' ||
    ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'md', 'csv', 'json'].includes(ext)
  ) {
    return 'documents';
  }
  return 'other';
}

function buildConversationLabel(row: {
  id: number;
  type: string;
  title: string | null;
  directKey: string | null;
}): string {
  if (row.title && row.title.trim()) return row.title.trim();
  if (row.directKey?.startsWith('saved:')) return 'پیام‌های ذخیره‌شده';
  if (row.type === 'direct') return `گفتگوی شخصی #${row.id}`;
  return row.type === 'channel' ? `کانال #${row.id}` : `گروه #${row.id}`;
}

export async function getAdminOverview(onlineUserIds: Set<number>): Promise<AdminOverviewData> {
  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const last7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const start14d = new Date(startOfToday.getTime() - 13 * 24 * 60 * 60 * 1000);

  const [
    userStatsRows,
    convStatsRows,
    msgStatsRows,
    driveStatsRows,
    attStatsRows,
    dailyMsgsRows,
    dailyUsersRows,
    driveFilesForCats,
    attFilesForCats,
    topConvRows,
    recentUserRows,
  ] = await Promise.all([
    db
      .select({
        totalUsers: sql<number>`count(*)::int`,
        adminCount: sql<number>`count(*) filter (where ${users.role} = 'admin')::int`,
        activeLast24h: sql<number>`count(*) filter (where ${users.lastSeenAt} >= ${last24h})::int`,
        newUsers7d: sql<number>`count(*) filter (where ${users.createdAt} >= ${last7d})::int`,
        totalQuotaBytes: sql<string>`coalesce(sum(${users.storageQuotaBytes}), 0)::text`,
      })
      .from(users),
    db
      .select({
        totalConversations: sql<number>`count(*)::int`,
        directCount: sql<number>`count(*) filter (where ${conversations.type} = 'direct')::int`,
        groupCount: sql<number>`count(*) filter (where ${conversations.type} = 'group')::int`,
        channelCount: sql<number>`count(*) filter (where ${conversations.type} = 'channel')::int`,
        publicCount: sql<number>`count(*) filter (where ${conversations.isPublic} = true)::int`,
      })
      .from(conversations),
    db
      .select({
        totalMessages: sql<number>`count(*) filter (where ${messages.isDeleted} = false)::int`,
        deletedMessages: sql<number>`count(*) filter (where ${messages.isDeleted} = true)::int`,
        messagesToday: sql<number>`count(*) filter (where ${messages.isDeleted} = false and ${messages.createdAt} >= ${startOfToday})::int`,
        messages7d: sql<number>`count(*) filter (where ${messages.isDeleted} = false and ${messages.createdAt} >= ${last7d})::int`,
      })
      .from(messages),
    db
      .select({
        totalDriveFiles: sql<number>`count(*) filter (where ${items.kind} = 'file')::int`,
        totalDriveFolders: sql<number>`count(*) filter (where ${items.kind} = 'folder')::int`,
        sharedItemsCount: sql<number>`count(*) filter (where ${items.isShared} = true and ${items.isTrashed} = false)::int`,
        usedDriveBytes: sql<string>`coalesce(sum(${items.sizeBytes}) filter (where ${items.kind} = 'file'), 0)::text`,
      })
      .from(items),
    db
      .select({
        totalAttachments: sql<number>`count(*) filter (where ${messages.attachmentKey} is not null and ${messages.isDeleted} = false)::int`,
        usedAttachmentBytes: sql<string>`coalesce(sum(${messages.attachmentSize}) filter (where ${messages.attachmentKey} is not null and ${messages.isDeleted} = false), 0)::text`,
      })
      .from(messages),
    db
      .select({
        day: sql<string>`to_char(date_trunc('day', ${messages.createdAt}), 'YYYY-MM-DD')`,
        count: sql<number>`count(*)::int`,
      })
      .from(messages)
      .where(and(eq(messages.isDeleted, false), gte(messages.createdAt, start14d)))
      .groupBy(sql`date_trunc('day', ${messages.createdAt})`),
    db
      .select({
        day: sql<string>`to_char(date_trunc('day', ${users.createdAt}), 'YYYY-MM-DD')`,
        count: sql<number>`count(*)::int`,
      })
      .from(users)
      .where(gte(users.createdAt, start14d))
      .groupBy(sql`date_trunc('day', ${users.createdAt})`),
    db
      .select({
        mimeType: items.mimeType,
        name: items.name,
        sizeBytes: items.sizeBytes,
      })
      .from(items)
      .where(eq(items.kind, 'file')),
    db
      .select({
        mimeType: messages.attachmentMime,
        name: messages.attachmentName,
        sizeBytes: messages.attachmentSize,
      })
      .from(messages)
      .where(and(isNotNull(messages.attachmentKey), eq(messages.isDeleted, false))),
    db
      .select({
        id: conversations.id,
        type: conversations.type,
        title: conversations.title,
        directKey: conversations.directKey,
        handle: conversations.handle,
        isPublic: conversations.isPublic,
        avatarColor: conversations.avatarColor,
        memberCount: sql<number>`(select count(*)::int from conversation_members cm where cm.conversation_id = ${conversations.id})`,
        messageCount: sql<number>`(select count(*)::int from messages m where m.conversation_id = ${conversations.id} and m.is_deleted = false)`,
      })
      .from(conversations)
      .orderBy(
        desc(
          sql`(select count(*) from messages m where m.conversation_id = ${conversations.id} and m.is_deleted = false)`
        ),
        desc(conversations.updatedAt)
      )
      .limit(5),
    db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        role: users.role,
        avatarColor: users.avatarColor,
        createdAt: users.createdAt,
        lastSeenAt: users.lastSeenAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt))
      .limit(6),
  ]);

  const msgDayMap = new Map<string, number>();
  for (const row of dailyMsgsRows) {
    msgDayMap.set(row.day, Number(row.count) || 0);
  }
  const userDayMap = new Map<string, number>();
  for (const row of dailyUsersRows) {
    userDayMap.set(row.day, Number(row.count) || 0);
  }

  const dailyActivity: AdminOverviewData['dailyActivity'] = [];
  const labelFmt = new Intl.DateTimeFormat('fa-IR', { month: 'short', day: 'numeric' });
  for (let i = 0; i < 14; i++) {
    const d = new Date(start14d.getTime() + i * 24 * 60 * 60 * 1000);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const key = `${yyyy}-${mm}-${dd}`;
    dailyActivity.push({
      date: key,
      label: labelFmt.format(d),
      messages: msgDayMap.get(key) || 0,
      users: userDayMap.get(key) || 0,
    });
  }

  const storageByCategory = { images: 0, media: 0, documents: 0, other: 0 };
  for (const f of driveFilesForCats) {
    const cat = classifyMimeCategory(f.mimeType, f.name);
    storageByCategory[cat] += Number(f.sizeBytes) || 0;
  }
  for (const a of attFilesForCats) {
    const cat = classifyMimeCategory(a.mimeType, a.name);
    storageByCategory[cat] += Number(a.sizeBytes) || 0;
  }

  const uStats = userStatsRows[0];
  const cStats = convStatsRows[0];
  const mStats = msgStatsRows[0];
  const dStats = driveStatsRows[0];
  const aStats = attStatsRows[0];

  return {
    kpis: {
      totalUsers: uStats?.totalUsers || 0,
      adminCount: uStats?.adminCount || 0,
      onlineNow: onlineUserIds.size,
      activeLast24h: uStats?.activeLast24h || 0,
      newUsers7d: uStats?.newUsers7d || 0,
      totalConversations: cStats?.totalConversations || 0,
      directCount: cStats?.directCount || 0,
      groupCount: cStats?.groupCount || 0,
      channelCount: cStats?.channelCount || 0,
      publicCount: cStats?.publicCount || 0,
      totalMessages: mStats?.totalMessages || 0,
      deletedMessages: mStats?.deletedMessages || 0,
      messagesToday: mStats?.messagesToday || 0,
      messages7d: mStats?.messages7d || 0,
      totalDriveFiles: dStats?.totalDriveFiles || 0,
      totalDriveFolders: dStats?.totalDriveFolders || 0,
      sharedItemsCount: dStats?.sharedItemsCount || 0,
      totalAttachments: aStats?.totalAttachments || 0,
      usedDriveBytes: Number(dStats?.usedDriveBytes || 0),
      usedAttachmentBytes: Number(aStats?.usedAttachmentBytes || 0),
      totalQuotaBytes: Number(uStats?.totalQuotaBytes || 0),
    },
    dailyActivity,
    storageByCategory,
    topConversations: topConvRows.map((c) => ({
      id: c.id,
      title: buildConversationLabel(c),
      type: c.type,
      handle: c.handle,
      isPublic: c.isPublic,
      memberCount: Number(c.memberCount) || 0,
      messageCount: Number(c.messageCount) || 0,
      avatarColor: c.avatarColor || pickAvatarColor(`conv:${c.id}`),
    })),
    recentUsers: recentUserRows.map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName || u.username || 'کاربر',
      role: u.role,
      avatarColor: u.avatarColor || pickAvatarColor(u.username || String(u.id)),
      createdAt: u.createdAt.toISOString(),
      lastSeenAt: u.lastSeenAt.toISOString(),
      isOnline: onlineUserIds.has(u.id),
    })),
  };
}

export async function listAdminUsers(
  options: {
    search?: string;
    role?: string;
    status?: string;
    sort?: string;
    page?: number;
    limit?: number;
  },
  onlineUserIds: Set<number>
): Promise<{ users: AdminUserRow[]; total: number; page: number; limit: number }> {
  const safePage = Math.max(1, options.page || 1);
  const safeLimit = Math.min(Math.max(5, options.limit || 20), 100);
  const search = (options.search || '').trim().replace(/^@+/, '').slice(0, 80);

  const conditions = [];
  if (search) {
    const pattern = `%${escapeLikePattern(search)}%`;
    conditions.push(
      or(
        ilike(users.username, pattern),
        ilike(users.displayName, pattern),
        ilike(users.email, pattern)
      )!
    );
  }
  if (options.role === 'admin' || options.role === 'user') {
    conditions.push(eq(users.role, options.role));
  }

  const rows = await db
    .select({
      id: users.id,
      uid: users.uid,
      username: users.username,
      role: users.role,
      email: users.email,
      displayName: users.displayName,
      bio: users.bio,
      avatarColor: users.avatarColor,
      storageQuotaBytes: users.storageQuotaBytes,
      passwordHashPresent: sql<boolean>`${users.passwordHash} is not null`,
      lastSeenAt: users.lastSeenAt,
      createdAt: users.createdAt,
      usedDriveBytes: sql<string>`coalesce((select sum(i.size_bytes) from items i where i.owner_id = ${users.id} and i.kind = 'file'), 0)::text`,
      driveFileCount: sql<number>`(select count(*)::int from items i where i.owner_id = ${users.id} and i.kind = 'file')`,
      usedAttachmentBytes: sql<string>`coalesce((select sum(m.attachment_size) from messages m where m.sender_id = ${users.id} and m.attachment_key is not null and m.is_deleted = false), 0)::text`,
      messageCount: sql<number>`(select count(*)::int from messages m where m.sender_id = ${users.id} and m.is_deleted = false)`,
      conversationCount: sql<number>`(select count(*)::int from conversation_members cm where cm.user_id = ${users.id})`,
    })
    .from(users)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(users.createdAt), asc(users.id));

  let mapped: AdminUserRow[] = rows.map((u) => ({
    id: u.id,
    uid: u.uid,
    username: u.username,
    role: u.role,
    email: u.email,
    displayName: u.displayName || u.username || 'کاربر',
    bio: u.bio,
    avatarColor: u.avatarColor || pickAvatarColor(u.username || String(u.id)),
    storageQuotaBytes: Number(u.storageQuotaBytes),
    usedDriveBytes: Number(u.usedDriveBytes || 0),
    usedAttachmentBytes: Number(u.usedAttachmentBytes || 0),
    messageCount: Number(u.messageCount) || 0,
    conversationCount: Number(u.conversationCount) || 0,
    driveFileCount: Number(u.driveFileCount) || 0,
    authProvider: u.passwordHashPresent || u.uid.startsWith('local:') ? 'password' : 'google',
    lastSeenAt: u.lastSeenAt.toISOString(),
    createdAt: u.createdAt.toISOString(),
    isOnline: onlineUserIds.has(u.id),
  }));

  if (options.status === 'online') {
    mapped = mapped.filter((u) => u.isOnline);
  } else if (options.status === 'offline') {
    mapped = mapped.filter((u) => !u.isOnline);
  }

  switch (options.sort) {
    case 'name':
      mapped.sort((a, b) => a.displayName.localeCompare(b.displayName, 'fa'));
      break;
    case 'messages':
      mapped.sort((a, b) => b.messageCount - a.messageCount);
      break;
    case 'storage':
      mapped.sort(
        (a, b) =>
          b.usedDriveBytes +
          b.usedAttachmentBytes -
          (a.usedDriveBytes + a.usedAttachmentBytes)
      );
      break;
    case 'quota':
      mapped.sort((a, b) => b.storageQuotaBytes - a.storageQuotaBytes);
      break;
    case 'oldest':
      mapped.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      break;
    default:
      mapped.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      break;
  }

  const total = mapped.length;
  const start = (safePage - 1) * safeLimit;
  const paged = mapped.slice(start, start + safeLimit);

  return { users: paged, total, page: safePage, limit: safeLimit };
}

export async function createAdminManagedUser(input: {
  username: string;
  passwordHash: string;
  displayName: string;
  role: AdminUserRole;
  storageQuotaBytes: number;
  bio?: string | null;
}): Promise<UserRecord> {
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, input.username))
    .limit(1);
  if (existing.length > 0) {
    throw new Error('این نام کاربری قبلاً ثبت شده است.');
  }

  const [created] = await db
    .insert(users)
    .values({
      uid: `local:${input.username}`,
      username: input.username,
      passwordHash: input.passwordHash,
      role: input.role,
      email: `${input.username}@abrdrive.local`,
      displayName: input.displayName.trim().slice(0, 80) || input.username,
      bio: input.bio ? input.bio.trim().slice(0, 240) : null,
      storageQuotaBytes: input.storageQuotaBytes,
    })
    .returning();

  return created;
}

export async function updateAdminManagedUser(
  targetUserId: number,
  updates: {
    displayName?: string;
    bio?: string | null;
    role?: AdminUserRole;
    storageQuotaBytes?: number;
  }
): Promise<UserRecord> {
  const patch: Partial<typeof users.$inferInsert> = {};
  if (updates.displayName !== undefined) {
    const trimmed = updates.displayName.trim().slice(0, 80);
    if (!trimmed) throw new Error('نام نمایشی نمی‌تواند خالی باشد.');
    patch.displayName = trimmed;
  }
  if (updates.bio !== undefined) {
    patch.bio = updates.bio ? updates.bio.trim().slice(0, 240) : null;
  }
  if (updates.role !== undefined) {
    patch.role = updates.role;
  }
  if (updates.storageQuotaBytes !== undefined) {
    patch.storageQuotaBytes = updates.storageQuotaBytes;
  }

  if (Object.keys(patch).length === 0) {
    const rows = await db.select().from(users).where(eq(users.id, targetUserId)).limit(1);
    if (!rows[0]) throw new Error('کاربر یافت نشد.');
    return rows[0];
  }

  const [updated] = await db
    .update(users)
    .set(patch)
    .where(eq(users.id, targetUserId))
    .returning();

  if (!updated) throw new Error('کاربر یافت نشد.');
  return updated;
}

export async function countAdmins(): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(eq(users.role, 'admin'));
  return rows[0]?.count || 0;
}

export async function deleteAdminManagedUser(
  targetUserId: number
): Promise<{ deleted: UserRecord; storageKeysToRemove: string[]; affectedConversationIds: number[] }> {
  return await db.transaction(async (tx) => {
    const existingRows = await tx
      .select()
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) {
      throw new Error('کاربر یافت نشد.');
    }

    const [driveKeys, msgKeys, memberConvs] = await Promise.all([
      tx
        .select({ key: items.storageKey })
        .from(items)
        .where(and(eq(items.ownerId, targetUserId), isNotNull(items.storageKey))),
      tx
        .select({ key: messages.attachmentKey })
        .from(messages)
        .where(and(eq(messages.senderId, targetUserId), isNotNull(messages.attachmentKey))),
      tx
        .select({ conversationId: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(eq(conversationMembers.userId, targetUserId)),
    ]);

    const storageKeysToRemove = [
      ...driveKeys.map((r) => r.key).filter((k): k is string => Boolean(k)),
      ...msgKeys.map((r) => r.key).filter((k): k is string => Boolean(k)),
    ];

    await tx.delete(users).where(eq(users.id, targetUserId));

    return {
      deleted: existing,
      storageKeysToRemove,
      affectedConversationIds: memberConvs.map((m) => m.conversationId),
    };
  });
}

export async function listAdminConversations(options: {
  search?: string;
  type?: string;
  visibility?: string;
  page?: number;
  limit?: number;
}): Promise<{
  conversations: AdminConversationRow[];
  total: number;
  page: number;
  limit: number;
}> {
  const safePage = Math.max(1, options.page || 1);
  const safeLimit = Math.min(Math.max(5, options.limit || 20), 100);
  const search = (options.search || '').trim().replace(/^@+/, '').slice(0, 80);

  const conditions = [];
  if (search) {
    const pattern = `%${escapeLikePattern(search)}%`;
    conditions.push(
      or(
        ilike(conversations.title, pattern),
        ilike(conversations.handle, pattern),
        ilike(conversations.description, pattern)
      )!
    );
  }
  if (
    options.type === 'direct' ||
    options.type === 'group' ||
    options.type === 'channel'
  ) {
    conditions.push(eq(conversations.type, options.type));
  }
  if (options.visibility === 'public') {
    conditions.push(eq(conversations.isPublic, true));
  } else if (options.visibility === 'private') {
    conditions.push(eq(conversations.isPublic, false));
  }

  const rows = await db
    .select({
      id: conversations.id,
      type: conversations.type,
      title: conversations.title,
      handle: conversations.handle,
      description: conversations.description,
      isPublic: conversations.isPublic,
      avatarColor: conversations.avatarColor,
      directKey: conversations.directKey,
      createdById: conversations.createdById,
      creatorName: users.displayName,
      creatorUsername: users.username,
      lastMessageText: conversations.lastMessageText,
      lastMessageAt: conversations.lastMessageAt,
      createdAt: conversations.createdAt,
      memberCount: sql<number>`(select count(*)::int from conversation_members cm where cm.conversation_id = ${conversations.id})`,
      messageCount: sql<number>`(select count(*)::int from messages m where m.conversation_id = ${conversations.id} and m.is_deleted = false)`,
      attachmentCount: sql<number>`(select count(*)::int from messages m where m.conversation_id = ${conversations.id} and m.attachment_key is not null and m.is_deleted = false)`,
      attachmentBytes: sql<string>`coalesce((select sum(m.attachment_size) from messages m where m.conversation_id = ${conversations.id} and m.attachment_key is not null and m.is_deleted = false), 0)::text`,
    })
    .from(conversations)
    .leftJoin(users, eq(conversations.createdById, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`));

  const total = rows.length;
  const start = (safePage - 1) * safeLimit;
  const paged = rows.slice(start, start + safeLimit);

  return {
    conversations: paged.map((c) => ({
      id: c.id,
      type: (c.type as 'direct' | 'group' | 'channel') || 'group',
      title: buildConversationLabel(c),
      handle: c.handle,
      description: c.description,
      isPublic: c.isPublic,
      avatarColor: c.avatarColor || pickAvatarColor(`conv:${c.id}`),
      creatorId: c.createdById,
      creatorName: c.creatorName || c.creatorUsername || null,
      creatorUsername: c.creatorUsername,
      memberCount: Number(c.memberCount) || 0,
      messageCount: Number(c.messageCount) || 0,
      attachmentCount: Number(c.attachmentCount) || 0,
      attachmentBytes: Number(c.attachmentBytes || 0),
      lastMessageText: c.lastMessageText,
      lastMessageAt: c.lastMessageAt ? c.lastMessageAt.toISOString() : null,
      createdAt: c.createdAt.toISOString(),
    })),
    total,
    page: safePage,
    limit: safeLimit,
  };
}

export async function updateAdminConversation(
  conversationId: number,
  patch: {
    title?: string;
    handle?: string | null;
    description?: string | null;
    isPublic?: boolean;
  }
): Promise<{
  conversation: {
    id: number;
    title: string | null;
    handle: string | null;
    description: string | null;
    isPublic: boolean;
  };
  memberIds: number[];
}> {
  const existing = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  if (!existing[0]) {
    throw new Error('گفتگو یافت نشد.');
  }

  const updateFields: Partial<typeof conversations.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (patch.title !== undefined) {
    const trimmed = patch.title.trim().slice(0, 80);
    if (!trimmed) throw new Error('عنوان گفتگو نمی‌تواند خالی باشد.');
    updateFields.title = trimmed;
  }
  if (patch.description !== undefined) {
    updateFields.description = patch.description ? patch.description.trim().slice(0, 400) : null;
  }
  if (patch.isPublic !== undefined && existing[0].type !== 'direct') {
    updateFields.isPublic = patch.isPublic;
  }
  if (patch.handle !== undefined && existing[0].type !== 'direct') {
    const raw = (patch.handle || '').trim().replace(/^@+/, '').toLowerCase();
    if (!raw) {
      updateFields.handle = null;
    } else {
      if (!/^[a-z0-9_]{3,32}$/.test(raw)) {
        throw new Error('آیدی باید بین ۳ تا ۳۲ کاراکتر و شامل حروف انگلیسی، اعداد یا _ باشد.');
      }
      const conflict = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.handle, raw))
        .limit(1);
      if (conflict.length > 0 && conflict[0].id !== conversationId) {
        throw new Error('این آیدی قبلاً ثبت شده است.');
      }
      updateFields.handle = raw;
    }
  }

  const [updated] = await db
    .update(conversations)
    .set(updateFields)
    .where(eq(conversations.id, conversationId))
    .returning();

  const members = await db
    .select({ userId: conversationMembers.userId })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId));

  return {
    conversation: {
      id: updated.id,
      title: updated.title,
      handle: updated.handle,
      description: updated.description,
      isPublic: updated.isPublic,
    },
    memberIds: members.map((m) => m.userId),
  };
}

export async function deleteAdminConversation(conversationId: number): Promise<{
  memberIds: number[];
  storageKeysToRemove: string[];
  isPublic: boolean;
}> {
  return await db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: conversations.id, isPublic: conversations.isPublic })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    if (!existing[0]) {
      throw new Error('گفتگو یافت نشد.');
    }

    const [members, attKeys] = await Promise.all([
      tx
        .select({ userId: conversationMembers.userId })
        .from(conversationMembers)
        .where(eq(conversationMembers.conversationId, conversationId)),
      tx
        .select({ key: messages.attachmentKey })
        .from(messages)
        .where(
          and(eq(messages.conversationId, conversationId), isNotNull(messages.attachmentKey))
        ),
    ]);

    await tx.delete(conversations).where(eq(conversations.id, conversationId));

    return {
      memberIds: members.map((m) => m.userId),
      storageKeysToRemove: attKeys.map((k) => k.key).filter((k): k is string => Boolean(k)),
      isPublic: existing[0].isPublic,
    };
  });
}

export async function listAdminMessages(options: {
  search?: string;
  conversationId?: number;
  senderId?: number;
  hasAttachment?: boolean;
  isPinned?: boolean;
  includeDeleted?: boolean;
  page?: number;
  limit?: number;
}): Promise<{ messages: AdminMessageRow[]; total: number; page: number; limit: number }> {
  const safePage = Math.max(1, options.page || 1);
  const safeLimit = Math.min(Math.max(10, options.limit || 25), 100);
  const search = (options.search || '').trim().slice(0, 80);

  const conditions = [];
  if (!options.includeDeleted) {
    conditions.push(eq(messages.isDeleted, false));
  }
  if (options.conversationId) {
    conditions.push(eq(messages.conversationId, options.conversationId));
  }
  if (options.senderId) {
    conditions.push(eq(messages.senderId, options.senderId));
  }
  if (options.hasAttachment) {
    conditions.push(isNotNull(messages.attachmentKey));
  }
  if (options.isPinned) {
    conditions.push(eq(messages.isPinned, true));
  }
  if (search) {
    const pattern = `%${escapeLikePattern(search)}%`;
    conditions.push(
      or(
        ilike(messages.body, pattern),
        ilike(messages.attachmentName, pattern),
        ilike(users.username, pattern),
        ilike(users.displayName, pattern)
      )!
    );
  }

  const whereExpr = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRows, rows] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .innerJoin(users, eq(messages.senderId, users.id))
      .where(whereExpr),
    db
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        convTitle: conversations.title,
        convType: conversations.type,
        convDirectKey: conversations.directKey,
        senderId: messages.senderId,
        senderDisplayName: users.displayName,
        senderUsername: users.username,
        senderAvatarColor: users.avatarColor,
        body: messages.body,
        attachmentName: messages.attachmentName,
        attachmentMime: messages.attachmentMime,
        attachmentSize: messages.attachmentSize,
        attachmentKey: messages.attachmentKey,
        isEdited: messages.isEdited,
        isPinned: messages.isPinned,
        isDeleted: messages.isDeleted,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .innerJoin(users, eq(messages.senderId, users.id))
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(whereExpr)
      .orderBy(desc(messages.id))
      .limit(safeLimit)
      .offset((safePage - 1) * safeLimit),
  ]);

  return {
    messages: rows.map((r) => ({
      id: r.id,
      conversationId: r.conversationId,
      conversationTitle: buildConversationLabel({
        id: r.conversationId,
        type: r.convType,
        title: r.convTitle,
        directKey: r.convDirectKey,
      }),
      conversationType: r.convType,
      senderId: r.senderId,
      senderName: r.senderDisplayName || r.senderUsername || 'کاربر',
      senderUsername: r.senderUsername,
      senderAvatarColor:
        r.senderAvatarColor || pickAvatarColor(r.senderUsername || String(r.senderId)),
      body: r.body,
      attachmentName: r.attachmentName,
      attachmentMime: r.attachmentMime,
      attachmentSize: r.attachmentSize !== null ? Number(r.attachmentSize) : null,
      hasAttachment: Boolean(r.attachmentKey),
      isEdited: r.isEdited,
      isPinned: r.isPinned,
      isDeleted: r.isDeleted,
      createdAt: r.createdAt.toISOString(),
    })),
    total: countRows[0]?.count || 0,
    page: safePage,
    limit: safeLimit,
  };
}

export async function adminTogglePinMessage(
  messageId: number,
  isPinned: boolean
): Promise<{ conversationId: number; memberIds: number[]; isPublic: boolean; updated: { id: number; isPinned: boolean } }> {
  const existing = await db
    .select({
      id: messages.id,
      conversationId: messages.conversationId,
      isDeleted: messages.isDeleted,
    })
    .from(messages)
    .where(eq(messages.id, messageId))
    .limit(1);
  if (!existing[0] || existing[0].isDeleted) {
    throw new Error('پیام یافت نشد یا حذف شده است.');
  }

  await db
    .update(messages)
    .set({ isPinned, updatedAt: new Date() })
    .where(eq(messages.id, messageId));

  const [conv, members] = await Promise.all([
    db
      .select({ isPublic: conversations.isPublic })
      .from(conversations)
      .where(eq(conversations.id, existing[0].conversationId))
      .limit(1),
    db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, existing[0].conversationId)),
  ]);

  return {
    conversationId: existing[0].conversationId,
    memberIds: members.map((m) => m.userId),
    isPublic: Boolean(conv[0]?.isPublic),
    updated: { id: messageId, isPinned },
  };
}

export async function adminDeleteMessage(messageId: number): Promise<{
  conversationId: number;
  memberIds: number[];
  isPublic: boolean;
  attachmentKeyToRemove: string | null;
  lastMessageSnippet: string | null;
}> {
  return await db.transaction(async (tx) => {
    const existing = await tx
      .select()
      .from(messages)
      .where(eq(messages.id, messageId))
      .limit(1);
    if (!existing[0]) {
      throw new Error('پیام یافت نشد.');
    }

    const msg = existing[0];
    const attachmentKeyToRemove = msg.attachmentKey;

    await tx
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

    const [conv, members] = await Promise.all([
      tx
        .select({ isPublic: conversations.isPublic, lastMessageId: conversations.lastMessageId })
        .from(conversations)
        .where(eq(conversations.id, msg.conversationId))
        .limit(1),
      tx
        .select({ userId: conversationMembers.userId })
        .from(conversationMembers)
        .where(eq(conversationMembers.conversationId, msg.conversationId)),
    ]);

    let lastMessageSnippet: string | null = null;
    if (conv[0]?.lastMessageId === messageId) {
      lastMessageSnippet = 'این پیام توسط مدیر حذف شد';
      await tx
        .update(conversations)
        .set({ lastMessageText: lastMessageSnippet, updatedAt: new Date() })
        .where(eq(conversations.id, msg.conversationId));
    }

    return {
      conversationId: msg.conversationId,
      memberIds: members.map((m) => m.userId),
      isPublic: Boolean(conv[0]?.isPublic),
      attachmentKeyToRemove,
      lastMessageSnippet,
    };
  });
}

export async function listAdminStorageFiles(options: {
  source?: string;
  search?: string;
  sharedOnly?: boolean;
  category?: string;
  page?: number;
  limit?: number;
}): Promise<{
  files: AdminStorageFileRow[];
  total: number;
  page: number;
  limit: number;
}> {
  const safePage = Math.max(1, options.page || 1);
  const safeLimit = Math.min(Math.max(10, options.limit || 25), 100);
  const search = (options.search || '').trim().toLowerCase();

  const includeDrive = !options.source || options.source === 'all' || options.source === 'drive';
  const includeChat = !options.source || options.source === 'all' || options.source === 'chat';

  const [driveRows, chatRows] = await Promise.all([
    includeDrive
      ? db
          .select({
            id: items.id,
            name: items.name,
            mimeType: items.mimeType,
            sizeBytes: items.sizeBytes,
            storageKey: items.storageKey,
            ownerId: items.ownerId,
            ownerName: users.displayName,
            ownerUsername: users.username,
            isShared: items.isShared,
            isTrashed: items.isTrashed,
            createdAt: items.createdAt,
          })
          .from(items)
          .innerJoin(users, eq(items.ownerId, users.id))
          .where(and(eq(items.kind, 'file'), isNotNull(items.storageKey)))
          .orderBy(desc(items.createdAt))
      : Promise.resolve([]),
    includeChat && !options.sharedOnly
      ? db
          .select({
            id: messages.id,
            name: messages.attachmentName,
            mimeType: messages.attachmentMime,
            sizeBytes: messages.attachmentSize,
            storageKey: messages.attachmentKey,
            ownerId: messages.senderId,
            ownerName: users.displayName,
            ownerUsername: users.username,
            conversationId: messages.conversationId,
            convTitle: conversations.title,
            convType: conversations.type,
            convDirectKey: conversations.directKey,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .innerJoin(users, eq(messages.senderId, users.id))
          .innerJoin(conversations, eq(messages.conversationId, conversations.id))
          .where(and(isNotNull(messages.attachmentKey), eq(messages.isDeleted, false)))
          .orderBy(desc(messages.createdAt))
      : Promise.resolve([]),
  ]);

  let combined: AdminStorageFileRow[] = [];

  for (const d of driveRows) {
    if (!d.storageKey) continue;
    if (options.sharedOnly && !d.isShared) continue;
    combined.push({
      source: 'drive',
      id: d.id,
      name: d.name,
      mimeType: d.mimeType,
      sizeBytes: Number(d.sizeBytes) || 0,
      storageKey: d.storageKey,
      ownerId: d.ownerId,
      ownerName: d.ownerName || d.ownerUsername || 'کاربر',
      ownerUsername: d.ownerUsername,
      isShared: d.isShared,
      isTrashed: d.isTrashed,
      conversationId: null,
      conversationTitle: null,
      createdAt: d.createdAt.toISOString(),
    });
  }

  for (const c of chatRows) {
    if (!c.storageKey) continue;
    combined.push({
      source: 'chat',
      id: c.id,
      name: c.name || 'پیوست',
      mimeType: c.mimeType,
      sizeBytes: Number(c.sizeBytes) || 0,
      storageKey: c.storageKey,
      ownerId: c.ownerId,
      ownerName: c.ownerName || c.ownerUsername || 'کاربر',
      ownerUsername: c.ownerUsername,
      isShared: false,
      isTrashed: false,
      conversationId: c.conversationId,
      conversationTitle: buildConversationLabel({
        id: c.conversationId,
        type: c.convType,
        title: c.convTitle,
        directKey: c.convDirectKey,
      }),
      createdAt: c.createdAt.toISOString(),
    });
  }

  if (options.category && ['images', 'media', 'documents', 'other'].includes(options.category)) {
    combined = combined.filter(
      (f) => classifyMimeCategory(f.mimeType, f.name) === options.category
    );
  }

  if (search) {
    combined = combined.filter(
      (f) =>
        f.name.toLowerCase().includes(search) ||
        f.ownerName.toLowerCase().includes(search) ||
        (f.ownerUsername || '').toLowerCase().includes(search) ||
        (f.conversationTitle || '').toLowerCase().includes(search)
    );
  }

  combined.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  const total = combined.length;
  const start = (safePage - 1) * safeLimit;
  return {
    files: combined.slice(start, start + safeLimit),
    total,
    page: safePage,
    limit: safeLimit,
  };
}

export async function getAllTrackedStorageKeys(): Promise<Set<string>> {
  const [driveKeys, chatKeys] = await Promise.all([
    db
      .select({ key: items.storageKey })
      .from(items)
      .where(isNotNull(items.storageKey)),
    db
      .select({ key: messages.attachmentKey })
      .from(messages)
      .where(isNotNull(messages.attachmentKey)),
  ]);

  const set = new Set<string>();
  for (const r of driveKeys) if (r.key) set.add(r.key);
  for (const r of chatKeys) if (r.key) set.add(r.key);
  return set;
}

export async function adminDeleteDriveItem(itemId: number): Promise<string | null> {
  const [deleted] = await db
    .delete(items)
    .where(eq(items.id, itemId))
    .returning({ storageKey: items.storageKey });
  if (!deleted) {
    throw new Error('فایل درایو یافت نشد.');
  }
  return deleted.storageKey;
}

export async function adminRevokeDriveShare(itemId: number): Promise<void> {
  const [updated] = await db
    .update(items)
    .set({ isShared: false, shareToken: null, updatedAt: new Date() })
    .where(eq(items.id, itemId))
    .returning({ id: items.id });
  if (!updated) {
    throw new Error('فایل درایو یافت نشد.');
  }
}

export async function getAdminUsersForExport(): Promise<
  Array<{
    id: number;
    username: string;
    displayName: string;
    email: string;
    role: string;
    quotaBytes: number;
    messageCount: number;
    driveFileCount: number;
    createdAt: string;
    lastSeenAt: string;
  }>
> {
  const rows = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      email: users.email,
      role: users.role,
      quotaBytes: users.storageQuotaBytes,
      messageCount: sql<number>`(select count(*)::int from messages m where m.sender_id = ${users.id} and m.is_deleted = false)`,
      driveFileCount: sql<number>`(select count(*)::int from items i where i.owner_id = ${users.id} and i.kind = 'file')`,
      createdAt: users.createdAt,
      lastSeenAt: users.lastSeenAt,
    })
    .from(users)
    .orderBy(asc(users.id));

  return rows.map((r) => ({
    id: r.id,
    username: r.username || '',
    displayName: r.displayName || '',
    email: r.email,
    role: r.role,
    quotaBytes: Number(r.quotaBytes),
    messageCount: Number(r.messageCount) || 0,
    driveFileCount: Number(r.driveFileCount) || 0,
    createdAt: r.createdAt.toISOString(),
    lastSeenAt: r.lastSeenAt.toISOString(),
  }));
}

export async function getAdminConversationsForExport(): Promise<
  Array<{
    id: number;
    type: string;
    title: string;
    handle: string;
    isPublic: boolean;
    memberCount: number;
    messageCount: number;
    createdAt: string;
    lastMessageAt: string;
  }>
> {
  const rows = await db
    .select({
      id: conversations.id,
      type: conversations.type,
      title: conversations.title,
      directKey: conversations.directKey,
      handle: conversations.handle,
      isPublic: conversations.isPublic,
      memberCount: sql<number>`(select count(*)::int from conversation_members cm where cm.conversation_id = ${conversations.id})`,
      messageCount: sql<number>`(select count(*)::int from messages m where m.conversation_id = ${conversations.id} and m.is_deleted = false)`,
      createdAt: conversations.createdAt,
      lastMessageAt: conversations.lastMessageAt,
    })
    .from(conversations)
    .orderBy(asc(conversations.id));

  return rows.map((c) => ({
    id: c.id,
    type: c.type,
    title: buildConversationLabel(c),
    handle: c.handle || '',
    isPublic: c.isPublic,
    memberCount: Number(c.memberCount) || 0,
    messageCount: Number(c.messageCount) || 0,
    createdAt: c.createdAt.toISOString(),
    lastMessageAt: c.lastMessageAt ? c.lastMessageAt.toISOString() : '',
  }));
}
