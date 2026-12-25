import { and, asc, eq, ilike, isNotNull, ne, or } from 'drizzle-orm';
import { db } from './index.ts';
import { users, type UserRecord } from './schema.ts';

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string | null,
  photoUrl?: string | null
): Promise<UserRecord> {
  try {
    const result = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName ?? null,
        photoUrl: photoUrl ?? null,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName ?? null,
          photoUrl: photoUrl ?? null,
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Failed to upsert user record:', error);
    throw new Error('خطا در همگام‌سازی اطلاعات کاربری.', { cause: error });
  }
}

export async function getUserByUid(uid: string): Promise<UserRecord | undefined> {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0];
  } catch (error) {
    console.error('Failed to query user by uid:', error);
    throw new Error('خطا در دریافت اطلاعات کاربری.', { cause: error });
  }
}

export async function getUserById(id: number): Promise<UserRecord | undefined> {
  try {
    const rows = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return rows[0];
  } catch (error) {
    console.error('Failed to query user by id:', error);
    throw new Error('خطا در دریافت اطلاعات کاربری.', { cause: error });
  }
}

export async function getUserByUsername(
  username: string
): Promise<UserRecord | undefined> {
  try {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.username, username))
      .limit(1);
    return rows[0];
  } catch (error) {
    console.error('Failed to query user by username:', error);
    throw new Error('خطا در بررسی نام کاربری.', { cause: error });
  }
}

export async function hasClaimedAdmin(): Promise<boolean> {
  try {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'admin'), isNotNull(users.passwordHash)))
      .limit(1);
    return rows.length > 0;
  } catch (error) {
    console.error('Failed to check admin setup state:', error);
    throw new Error('خطا در بررسی وضعیت حساب مدیر.', { cause: error });
  }
}

export async function claimInitialAdmin(
  username: string,
  passwordHash: string,
  displayName?: string
): Promise<UserRecord> {
  try {
    return await db.transaction(async (tx) => {
      const existingAdmins = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.role, 'admin'), isNotNull(users.passwordHash)))
        .limit(1);

      if (existingAdmins.length > 0) {
        throw new Error('حساب مدیر قبلاً تنظیم شده است. لطفاً وارد شوید.');
      }

      const existingSameUsername = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.username, username))
        .limit(1);

      if (existingSameUsername.length > 0) {
        const [updated] = await tx
          .update(users)
          .set({
            passwordHash,
            role: 'admin',
            displayName: displayName?.trim() || 'مدیر سیستم',
          })
          .where(eq(users.id, existingSameUsername[0].id))
          .returning();
        return updated;
      }

      const [created] = await tx
        .insert(users)
        .values({
          uid: `local:${username}`,
          username,
          passwordHash,
          role: 'admin',
          email: `${username}@abrdrive.local`,
          displayName: displayName?.trim() || 'مدیر سیستم',
        })
        .returning();

      return created;
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes('قبلاً تنظیم')) {
      throw error;
    }
    console.error('Failed to claim initial admin:', error);
    throw new Error('خطا در ثبت حساب مدیر اولیه.', { cause: error });
  }
}

export async function upsertEnvAdminUser(username: string): Promise<UserRecord> {
  try {
    const existing = await getUserByUsername(username);
    if (existing) {
      if (existing.role !== 'admin') {
        const [updated] = await db
          .update(users)
          .set({ role: 'admin' })
          .where(eq(users.id, existing.id))
          .returning();
        return updated;
      }
      return existing;
    }

    const [created] = await db
      .insert(users)
      .values({
        uid: `local:${username}`,
        username,
        role: 'admin',
        email: `${username}@abrdrive.local`,
        displayName: 'مدیر سیستم',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          username,
          role: 'admin',
        },
      })
      .returning();

    return created;
  } catch (error) {
    console.error('Failed to upsert env admin user:', error);
    throw new Error('خطا در ورود به حساب مدیر.', { cause: error });
  }
}

export async function createLocalUser(
  username: string,
  passwordHash: string,
  displayName?: string
): Promise<UserRecord> {
  try {
    const existing = await getUserByUsername(username);
    if (existing) {
      throw new Error('این نام کاربری قبلاً ثبت شده است.');
    }

    const [created] = await db
      .insert(users)
      .values({
        uid: `local:${username}`,
        username,
        passwordHash,
        role: 'user',
        email: `${username}@abrdrive.local`,
        displayName: displayName?.trim() || username,
      })
      .returning();

    return created;
  } catch (error) {
    if (error instanceof Error && error.message.includes('قبلاً ثبت شده')) {
      throw error;
    }
    console.error('Failed to create local user:', error);
    throw new Error('خطا در ایجاد حساب کاربری جدید.', { cause: error });
  }
}

export async function updateUserPassword(
  userId: number,
  passwordHash: string
): Promise<void> {
  try {
    await db
      .update(users)
      .set({ passwordHash })
      .where(eq(users.id, userId));
  } catch (error) {
    console.error('Failed to update user password:', error);
    throw new Error('خطا در تغییر رمز عبور.', { cause: error });
  }
}

export async function updateUserCredentials(
  userId: number,
  updates: {
    newUsername?: string;
    newPasswordHash?: string;
    displayName?: string;
  }
): Promise<UserRecord> {
  try {
    return await db.transaction(async (tx) => {
      const currentRows = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      const current = currentRows[0];
      if (!current) {
        throw new Error('حساب کاربری یافت نشد.');
      }

      const patch: Partial<typeof users.$inferInsert> = {};

      if (updates.newUsername && updates.newUsername !== current.username) {
        const conflict = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.username, updates.newUsername))
          .limit(1);
        if (conflict.length > 0 && conflict[0].id !== userId) {
          throw new Error('این نام کاربری قبلاً توسط حساب دیگری استفاده شده است.');
        }
        patch.username = updates.newUsername;
        if (current.uid.startsWith('local:')) {
          patch.uid = `local:${updates.newUsername}`;
          patch.email = `${updates.newUsername}@abrdrive.local`;
        }
      }

      if (updates.newPasswordHash) {
        patch.passwordHash = updates.newPasswordHash;
      }

      if (updates.displayName !== undefined && updates.displayName.trim()) {
        patch.displayName = updates.displayName.trim().slice(0, 80);
      }

      if (Object.keys(patch).length === 0) {
        return current;
      }

      const [updated] = await tx
        .update(users)
        .set(patch)
        .where(eq(users.id, userId))
        .returning();

      return updated;
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('استفاده شده') || error.message.includes('یافت نشد'))
    ) {
      throw error;
    }
    console.error('Failed to update user credentials:', error);
    throw new Error('خطا در بروزرسانی نام کاربری و رمز عبور.', { cause: error });
  }
}

export const AVATAR_COLORS = [
  '#0284c7',
  '#2563eb',
  '#0d9488',
  '#059669',
  '#7c3aed',
  '#db2777',
  '#ea580c',
  '#4f46e5',
  '#0891b2',
  '#be123c',
];

export function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export interface PublicUserDTO {
  id: number;
  username: string | null;
  displayName: string | null;
  bio: string | null;
  avatarColor: string;
  lastSeenAt: string;
}

export function toPublicUser(user: {
  id: number;
  username: string | null;
  displayName: string | null;
  bio: string | null;
  avatarColor: string | null;
  lastSeenAt: Date | string;
}): PublicUserDTO {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username || 'کاربر',
    bio: user.bio,
    avatarColor: user.avatarColor || pickAvatarColor(user.username || String(user.id)),
    lastSeenAt:
      user.lastSeenAt instanceof Date
        ? user.lastSeenAt.toISOString()
        : String(user.lastSeenAt),
  };
}

export async function searchUsers(
  rawQuery: string,
  excludeUserId?: number,
  limit = 25
): Promise<PublicUserDTO[]> {
  try {
    const trimmed = rawQuery.trim().replace(/^@+/, '').slice(0, 64);
    const safeLimit = Math.min(Math.max(1, limit), 50);
    const conditions = [];

    if (excludeUserId) {
      conditions.push(ne(users.id, excludeUserId));
    }
    if (trimmed) {
      const pattern = `%${escapeLikePattern(trimmed)}%`;
      conditions.push(
        or(ilike(users.username, pattern), ilike(users.displayName, pattern))!
      );
    }

    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        bio: users.bio,
        avatarColor: users.avatarColor,
        lastSeenAt: users.lastSeenAt,
      })
      .from(users)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(users.displayName), asc(users.id))
      .limit(safeLimit);

    return rows.map(toPublicUser);
  } catch (error) {
    console.error('Failed to search users:', error);
    throw new Error('خطا در جستجوی کاربران.', { cause: error });
  }
}

export async function updateUserProfile(
  userId: number,
  updates: {
    displayName?: string;
    bio?: string | null;
    avatarColor?: string | null;
  }
): Promise<UserRecord> {
  try {
    const patch: Partial<typeof users.$inferInsert> = {};
    if (updates.displayName !== undefined) {
      const trimmed = updates.displayName.trim().slice(0, 80);
      if (!trimmed) {
        throw new Error('نام نمایشی نمی‌تواند خالی باشد.');
      }
      patch.displayName = trimmed;
    }
    if (updates.bio !== undefined) {
      patch.bio = updates.bio ? updates.bio.trim().slice(0, 240) : null;
    }
    if (updates.avatarColor !== undefined) {
      if (updates.avatarColor && AVATAR_COLORS.includes(updates.avatarColor)) {
        patch.avatarColor = updates.avatarColor;
      } else if (updates.avatarColor === null) {
        patch.avatarColor = null;
      }
    }

    if (Object.keys(patch).length === 0) {
      const existing = await getUserById(userId);
      if (!existing) throw new Error('حساب کاربری یافت نشد.');
      return existing;
    }

    const [updated] = await db
      .update(users)
      .set(patch)
      .where(eq(users.id, userId))
      .returning();

    if (!updated) throw new Error('حساب کاربری یافت نشد.');
    return updated;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('خالی') || error.message.includes('یافت نشد'))
    ) {
      throw error;
    }
    console.error('Failed to update user profile:', error);
    throw new Error('خطا در بروزرسانی پروفایل کاربری.', { cause: error });
  }
}

export async function touchUserLastSeen(userId: number): Promise<void> {
  try {
    await db
      .update(users)
      .set({ lastSeenAt: new Date() })
      .where(eq(users.id, userId));
  } catch {
    // Non-critical presence update
  }
}
