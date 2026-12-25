import React, { useEffect, useState } from 'react';
import {
  Check,
  Download,
  Globe,
  Loader2,
  Lock,
  Search,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { downloadAttachment, searchUsersApi } from '../lib/chatApi.ts';
import { AVATAR_COLOR_OPTIONS } from '../lib/chatFormat.ts';
import type { ConversationDetails, PublicUser } from '../types/chat.ts';
import type { UserProfile } from '../types/drive.ts';

function ModalFrame({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 h-14 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function NewDirectChatModal({
  onClose,
  onSelectUser,
  onlineUserIds,
}: {
  onClose: () => void;
  onSelectUser: (userId: number) => Promise<void>;
  onlineUserIds: Set<number>;
}) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      searchUsersApi(query)
        .then((res) => {
          if (active) setUsers(res.users);
        })
        .catch(() => {
          if (active) setUsers([]);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <ModalFrame title="گفتگوی شخصی جدید" onClose={onClose}>
      <div className="space-y-4">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="جستجو با نام یا نام کاربری..."
            className="w-full h-10 pr-10 pl-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          />
        </div>

        <div className="space-y-1 max-h-72 overflow-y-auto">
          {loading ? (
            <div className="py-10 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-sky-600" />
            </div>
          ) : users.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              کاربری پیدا نشد. برای گفتگو می‌توانید حساب کاربری دیگری هم ثبت‌نام کنید.
            </div>
          ) : (
            users.map((u) => (
              <button
                key={u.id}
                type="button"
                disabled={busyId !== null}
                onClick={async () => {
                  setBusyId(u.id);
                  try {
                    await onSelectUser(u.id);
                    onClose();
                  } finally {
                    setBusyId(null);
                  }
                }}
                className="w-full p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 text-right transition-colors cursor-pointer"
              >
                <Avatar
                  name={u.displayName}
                  color={u.avatarColor}
                  size="sm"
                  isOnline={onlineUserIds.has(u.id)}
                />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {u.displayName}
                  </div>
                  <div
                    dir="ltr"
                    className="text-xs text-slate-400 font-mono-code text-right truncate"
                  >
                    @{u.username}
                  </div>
                </div>
                {busyId === u.id && (
                  <Loader2 className="w-4 h-4 animate-spin text-sky-600 shrink-0" />
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </ModalFrame>
  );
}

export function CreateConversationModal({
  type,
  onClose,
  onSubmit,
  onlineUserIds,
}: {
  type: 'group' | 'channel';
  onClose: () => void;
  onSubmit: (payload: {
    type: 'group' | 'channel';
    title: string;
    handle: string | null;
    description: string | null;
    isPublic: boolean;
    avatarColor: string;
    memberIds: number[];
  }) => Promise<void>;
  onlineUserIds: Set<number>;
}) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isPublic, setIsPublic] = useState(type === 'channel');
  const [handle, setHandle] = useState('');
  const [avatarColor, setAvatarColor] = useState(
    AVATAR_COLOR_OPTIONS[type === 'channel' ? 0 : 2]
  );
  const [userSearch, setUserSearch] = useState('');
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    searchUsersApi(userSearch)
      .then((res) => {
        if (active) setUsers(res.users);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [userSearch]);

  const toggleUser = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError(type === 'channel' ? 'نام کانال را وارد کنید.' : 'نام گروه را وارد کنید.');
      return;
    }
    if (isPublic && !handle.trim()) {
      setError('برای حالت عمومی، یک آیدی انگلیسی انتخاب کنید.');
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit({
        type,
        title: title.trim(),
        handle: handle.trim() || null,
        description: description.trim() || null,
        isPublic,
        avatarColor,
        memberIds: Array.from(selectedIds),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ایجاد گفتگو.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalFrame
      title={type === 'channel' ? 'ساخت کانال جدید' : 'ساخت گروه جدید'}
      onClose={onClose}
    >
      <form onSubmit={handleSave} className="space-y-4">
        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="flex items-center gap-4">
          <Avatar name={title || (type === 'channel' ? 'کا' : 'گر')} color={avatarColor} size="lg" />
          <div className="flex flex-wrap gap-1.5">
            {AVATAR_COLOR_OPTIONS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setAvatarColor(c)}
                className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                  avatarColor === c ? 'ring-2 ring-offset-2 ring-sky-600 scale-110' : ''
                }`}
                style={{ backgroundColor: c }}
                aria-label="انتخاب رنگ"
              />
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            {type === 'channel' ? 'نام کانال' : 'نام گروه'}
          </label>
          <input
            type="text"
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={type === 'channel' ? 'مثلاً اخبار فناوری' : 'مثلاً تیم طراحی'}
            className="w-full h-10 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-600/30 focus:border-sky-600"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            توضیحات (اختیاری)
          </label>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="توضیح کوتاهی درباره هدف..."
            className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-600/30 focus:border-sky-600 resize-none"
          />
        </div>

        {/* Public / Private */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setIsPublic(true)}
            className={`p-2.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors ${
              isPublic
                ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
            }`}
          >
            <Globe className="w-4 h-4" />
            <span>عمومی</span>
          </button>
          <button
            type="button"
            onClick={() => setIsPublic(false)}
            className={`p-2.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors ${
              !isPublic
                ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
            }`}
          >
            <Lock className="w-4 h-4" />
            <span>خصوصی</span>
          </button>
        </div>

        {isPublic && (
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              آیدی عمومی (حروف انگلیسی، اعداد و _)
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-mono-code text-sm">
                @
              </span>
              <input
                type="text"
                dir="ltr"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                placeholder="my_channel"
                className="w-full h-10 pl-8 pr-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-left font-mono-code text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-600/30 focus:border-sky-600"
              />
            </div>
          </div>
        )}

        {/* Member Picker */}
        <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-300">
              افزودن اعضا ({selectedIds.size.toLocaleString('fa-IR')})
            </span>
          </div>
          <input
            type="text"
            value={userSearch}
            onChange={(e) => setUserSearch(e.target.value)}
            placeholder="جستجوی کاربر برای افزودن..."
            className="w-full h-9 px-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs text-slate-900 dark:text-white focus:outline-none"
          />
          <div className="max-h-36 overflow-y-auto space-y-1">
            {users.map((u) => {
              const checked = selectedIds.has(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => toggleUser(u.id)}
                  className={`w-full p-2 rounded-lg flex items-center gap-2.5 text-right transition-colors cursor-pointer ${
                    checked
                      ? 'bg-sky-50 dark:bg-sky-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Avatar
                    name={u.displayName}
                    color={u.avatarColor}
                    size="xs"
                    isOnline={onlineUserIds.has(u.id)}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-white truncate">
                      {u.displayName}
                    </div>
                  </div>
                  <div
                    className={`w-4.5 h-4.5 rounded-full border flex items-center justify-center shrink-0 ${
                      checked
                        ? 'bg-sky-600 border-sky-600 text-white'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    {checked && <Check className="w-3 h-3" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full h-11 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>{type === 'channel' ? 'ایجاد کانال' : 'ایجاد گروه'}</span>
        </button>
      </form>
    </ModalFrame>
  );
}

export function EditConversationModal({
  details,
  onClose,
  onSubmit,
}: {
  details: ConversationDetails;
  onClose: () => void;
  onSubmit: (patch: {
    title: string;
    description: string | null;
    handle: string | null;
    isPublic: boolean;
    avatarColor: string;
  }) => Promise<void>;
}) {
  const [title, setTitle] = useState(details.title);
  const [description, setDescription] = useState(details.description || '');
  const [isPublic, setIsPublic] = useState(details.isPublic);
  const [handle, setHandle] = useState(details.handle || '');
  const [avatarColor, setAvatarColor] = useState(details.avatarColor);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError('نام نمی‌تواند خالی باشد.');
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit({
        title: title.trim(),
        description: description.trim() || null,
        handle: handle.trim() || null,
        isPublic,
        avatarColor,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره تغییرات.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalFrame
      title={details.type === 'channel' ? 'ویرایش کانال' : 'ویرایش گروه'}
      onClose={onClose}
    >
      <form onSubmit={handleSave} className="space-y-4">
        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
        <div className="flex items-center gap-4">
          <Avatar name={title || 'گ'} color={avatarColor} size="lg" />
          <div className="flex flex-wrap gap-1.5">
            {AVATAR_COLOR_OPTIONS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setAvatarColor(c)}
                className={`w-6 h-6 rounded-full cursor-pointer ${
                  avatarColor === c ? 'ring-2 ring-offset-2 ring-sky-600' : ''
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>

        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="نام"
          className="w-full h-10 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-sky-600"
        />

        <textarea
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="توضیحات..."
          className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-sky-600 resize-none"
        />

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setIsPublic(true)}
            className={`p-2 rounded-xl border text-xs font-medium cursor-pointer ${
              isPublic
                ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-500'
            }`}
          >
            عمومی
          </button>
          <button
            type="button"
            onClick={() => setIsPublic(false)}
            className={`p-2 rounded-xl border text-xs font-medium cursor-pointer ${
              !isPublic
                ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-500'
            }`}
          >
            خصوصی
          </button>
        </div>

        {isPublic && (
          <input
            type="text"
            dir="ltr"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            placeholder="public_handle"
            className="w-full h-10 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-left font-mono-code text-slate-900 dark:text-white focus:outline-none focus:border-sky-600"
          />
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full h-11 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>ذخیره تغییرات</span>
        </button>
      </form>
    </ModalFrame>
  );
}

export function AddMembersModal({
  existingMemberIds,
  onClose,
  onAdd,
  onlineUserIds,
}: {
  existingMemberIds: Set<number>;
  onClose: () => void;
  onAdd: (userIds: number[]) => Promise<void>;
  onlineUserIds: Set<number>;
}) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    searchUsersApi(query)
      .then((res) => {
        if (active) {
          setUsers(res.users.filter((u) => !existingMemberIds.has(u.id)));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [query, existingMemberIds]);

  const toggle = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <ModalFrame title="افزودن عضو جدید" onClose={onClose}>
      <div className="space-y-4">
        <input
          type="text"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="جستجوی کاربر..."
          className="w-full h-10 px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none"
        />

        <div className="max-h-60 overflow-y-auto space-y-1">
          {users.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              کاربر جدیدی برای افزودن یافت نشد
            </div>
          ) : (
            users.map((u) => {
              const checked = selected.has(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => toggle(u.id)}
                  className={`w-full p-2 rounded-xl flex items-center gap-3 text-right cursor-pointer ${
                    checked
                      ? 'bg-sky-50 dark:bg-sky-950/40'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Avatar
                    name={u.displayName}
                    color={u.avatarColor}
                    size="sm"
                    isOnline={onlineUserIds.has(u.id)}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {u.displayName}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      @{u.username}
                    </div>
                  </div>
                  <div
                    className={`w-5 h-5 rounded-full border flex items-center justify-center ${
                      checked
                        ? 'bg-sky-600 border-sky-600 text-white'
                        : 'border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    {checked && <Check className="w-3 h-3" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <button
          type="button"
          disabled={selected.size === 0 || busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onAdd(Array.from(selected));
              onClose();
            } finally {
              setBusy(false);
            }
          }}
          className="w-full h-11 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>افزودن ({selected.size.toLocaleString('fa-IR')})</span>
        </button>
      </div>
    </ModalFrame>
  );
}

export function EditProfileModal({
  profile,
  onClose,
  onSave,
}: {
  profile: UserProfile;
  onClose: () => void;
  onSave: (payload: {
    displayName: string;
    bio: string | null;
    avatarColor: string;
  }) => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState(
    profile.displayName || profile.username || ''
  );
  const [bio, setBio] = useState(profile.bio || '');
  const [avatarColor, setAvatarColor] = useState(
    profile.avatarColor || AVATAR_COLOR_OPTIONS[0]
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!displayName.trim()) {
      setError('نام نمایشی الزامی است.');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        displayName: displayName.trim(),
        bio: bio.trim() || null,
        avatarColor,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره پروفایل.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalFrame title="ویرایش پروفایل" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        <div className="flex flex-col items-center gap-3">
          <Avatar name={displayName || 'ک'} color={avatarColor} size="xl" isOnline />
          <div className="flex flex-wrap justify-center gap-1.5">
            {AVATAR_COLOR_OPTIONS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setAvatarColor(c)}
                className={`w-6 h-6 rounded-full cursor-pointer ${
                  avatarColor === c ? 'ring-2 ring-offset-2 ring-sky-600' : ''
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            نام نمایشی
          </label>
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="w-full h-10 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-sky-600"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            بیوگرافی (اختیاری)
          </label>
          <textarea
            rows={3}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="درباره خودتان بنویسید..."
            className="w-full p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-sky-600 resize-none"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full h-11 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>ذخیره پروفایل</span>
        </button>
      </form>
    </ModalFrame>
  );
}

export function UpdateCredentialsModal({
  currentUsername,
  onClose,
  onSave,
}: {
  currentUsername: string;
  onClose: () => void;
  onSave: (payload: {
    currentPassword: string;
    newUsername?: string;
    newPassword?: string;
  }) => Promise<void>;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newUsername, setNewUsername] = useState(currentUsername);
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!currentPassword) {
      setError('وارد کردن رمز عبور فعلی الزامی است.');
      return;
    }
    if (newPassword && newPassword.length < 3) {
      setError('رمز عبور جدید باید حداقل ۳ کاراکتر باشد.');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        currentPassword,
        newUsername:
          newUsername.trim() && newUsername.trim() !== currentUsername
            ? newUsername.trim()
            : undefined,
        newPassword: newPassword || undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در تغییر اطلاعات ورود.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalFrame title="نام کاربری و رمز عبور" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            رمز عبور فعلی
          </label>
          <input
            type="password"
            dir="ltr"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="w-full h-10 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-left font-mono-code text-slate-900 dark:text-white focus:outline-none focus:border-sky-600"
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            نام کاربری جدید
          </label>
          <input
            type="text"
            dir="ltr"
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            className="w-full h-10 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-left font-mono-code text-slate-900 dark:text-white focus:outline-none focus:border-sky-600"
          />
        </div>
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            رمز عبور جدید (اختیاری، حداقل ۳ کاراکتر)
          </label>
          <input
            type="password"
            dir="ltr"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full h-10 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-left font-mono-code text-slate-900 dark:text-white focus:outline-none focus:border-sky-600"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="w-full h-11 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
        >
          {saving && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>بروزرسانی اطلاعات ورود</span>
        </button>
      </form>
    </ModalFrame>
  );
}

export function ImageLightboxModal({
  url,
  name,
  messageId,
  onClose,
}: {
  url: string;
  name: string;
  messageId: number;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/90 flex flex-col items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl flex items-center justify-between mb-3 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="text-sm font-medium truncate">{name}</span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void downloadAttachment(messageId, name).catch(() => {})}
            className="p-2 rounded-full hover:bg-white/10 cursor-pointer"
            title="دانلود"
          >
            <Download className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-white/10 cursor-pointer"
            title="بستن"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>
      <img
        src={url}
        alt={name}
        className="max-w-full max-h-[82vh] object-contain rounded-xl"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}
