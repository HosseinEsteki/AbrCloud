import React, { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import type { AdminConversationItem, AdminUserItem } from '../../types/admin.ts';

function useEscapeClose(onClose: () => void) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);
}

function ModalShell({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEscapeClose(onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {title}
            </h3>
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmActionModal({
  title,
  description,
  confirmLabel,
  danger = true,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'عملیات انجام نشد.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell title={title} onClose={onClose}>
      <p className="text-sm text-slate-600 dark:text-slate-300 leading-7">{description}</p>
      {error && (
        <p className="mt-4 text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
          {error}
        </p>
      )}
      <div className="mt-6 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
        >
          انصراف
        </button>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={submitting}
          className={`px-4 py-2 text-xs font-medium rounded-lg text-white transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-60 ${
            danger
              ? 'bg-red-600 hover:bg-red-700'
              : 'bg-sky-600 hover:bg-sky-700'
          }`}
        >
          {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          <span>{confirmLabel}</span>
        </button>
      </div>
    </ModalShell>
  );
}

const QUOTA_PRESETS = [
  { label: '۵۱۲ مگابایت', mb: 512 },
  { label: '۱ گیگابایت', mb: 1024 },
  { label: '۵ گیگابایت', mb: 5120 },
  { label: '۲۰ گیگابایت', mb: 20480 },
  { label: '۵۰ گیگابایت', mb: 51200 },
];

export function CreateUserModal({
  onSubmit,
  onClose,
}: {
  onSubmit: (payload: {
    username: string;
    password: string;
    displayName: string;
    role: 'admin' | 'user';
    quotaMb: number;
    bio: string;
  }) => Promise<void>;
  onClose: () => void;
}) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'admin' | 'user'>('user');
  const [quotaMb, setQuotaMb] = useState(5120);
  const [bio, setBio] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({ username, password, displayName, role, quotaMb, bio });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ایجاد کاربر.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      title="افزودن کاربر جدید"
      subtitle="ایجاد حساب کاربری با نام کاربری، رمز عبور و سهمیه فضا"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            نام کاربری (انگلیسی)
          </label>
          <input
            type="text"
            dir="ltr"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="ali.rezaei"
            className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            نام نمایشی
          </label>
          <input
            type="text"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="علی رضایی"
            className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            رمز عبور اولیه
          </label>
          <input
            type="password"
            dir="ltr"
            required
            minLength={3}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="حداقل ۳ کاراکتر"
            className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              نقش کاربری
            </label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value === 'admin' ? 'admin' : 'user')}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
            >
              <option value="user">کاربر عادی</option>
              <option value="admin">مدیر سیستم</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              سهمیه فضا (MB)
            </label>
            <input
              type="number"
              dir="ltr"
              min={10}
              max={512000}
              value={quotaMb}
              onChange={(e) => setQuotaMb(Number(e.target.value) || 5120)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm tabular-nums font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {QUOTA_PRESETS.map((p) => (
            <button
              key={p.mb}
              type="button"
              onClick={() => setQuotaMb(p.mb)}
              className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                quotaMb === p.mb
                  ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 font-medium'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            بیوگرافی (اختیاری)
          </label>
          <input
            type="text"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={240}
            className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          />
        </div>

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        <div className="pt-2 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            انصراف
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>ایجاد کاربر</span>
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function EditUserModal({
  user,
  isSelf,
  onSubmit,
  onClose,
}: {
  user: AdminUserItem;
  isSelf: boolean;
  onSubmit: (payload: {
    displayName: string;
    bio: string | null;
    role: 'admin' | 'user';
    quotaMb: number;
  }) => Promise<void>;
  onClose: () => void;
}) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio || '');
  const [role, setRole] = useState<'admin' | 'user'>(
    user.role === 'admin' ? 'admin' : 'user'
  );
  const [quotaMb, setQuotaMb] = useState(
    Math.max(10, Math.round(user.storageQuotaBytes / (1024 * 1024)))
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        displayName,
        bio: bio.trim() || null,
        role,
        quotaMb,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ذخیره تغییرات.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      title="ویرایش کاربر"
      subtitle={user.username ? `@${user.username}` : user.email}
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            نام نمایشی
          </label>
          <input
            type="text"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              نقش کاربری
            </label>
            <select
              value={role}
              disabled={isSelf}
              onChange={(e) => setRole(e.target.value === 'admin' ? 'admin' : 'user')}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30 disabled:opacity-60"
            >
              <option value="user">کاربر عادی</option>
              <option value="admin">مدیر سیستم</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              سهمیه فضا (MB)
            </label>
            <input
              type="number"
              dir="ltr"
              min={10}
              max={512000}
              value={quotaMb}
              onChange={(e) => setQuotaMb(Number(e.target.value) || 5120)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm tabular-nums font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {QUOTA_PRESETS.map((p) => (
            <button
              key={p.mb}
              type="button"
              onClick={() => setQuotaMb(p.mb)}
              className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                quotaMb === p.mb
                  ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 font-medium'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            بیوگرافی
          </label>
          <textarea
            rows={2}
            maxLength={240}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30 resize-none"
          />
        </div>

        {isSelf && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            برای حفظ دسترسی، امکان تغییر نقش حساب فعال خودتان غیرفعال است.
          </p>
        )}

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        <div className="pt-2 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            انصراف
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>ذخیره تغییرات</span>
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function ResetUserPasswordModal({
  user,
  onSubmit,
  onClose,
}: {
  user: AdminUserItem;
  onSubmit: (newPassword: string) => Promise<void>;
  onClose: () => void;
}) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('رمز عبور جدید و تکرار آن یکسان نیستند.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(newPassword);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در بازنشانی رمز عبور.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      title="بازنشانی رمز عبور"
      subtitle={`${user.displayName} · @${user.username || user.id}`}
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-6">
          پس از تغییر رمز عبور، تمامی نشست‌های فعال قبلی این کاربر به‌صورت خودکار منقضی می‌شوند.
        </p>
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            رمز عبور جدید
          </label>
          <input
            type="password"
            dir="ltr"
            required
            minLength={3}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            تکرار رمز عبور جدید
          </label>
          <input
            type="password"
            dir="ltr"
            required
            minLength={3}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          />
        </div>
        {error && (
          <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
            {error}
          </p>
        )}
        <div className="pt-2 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            انصراف
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>ثبت رمز جدید</span>
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

export function EditConversationAdminModal({
  conversation,
  onSubmit,
  onClose,
}: {
  conversation: AdminConversationItem;
  onSubmit: (patch: {
    title?: string;
    handle?: string | null;
    description?: string | null;
    isPublic?: boolean;
  }) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(conversation.title);
  const [handle, setHandle] = useState(conversation.handle || '');
  const [description, setDescription] = useState(conversation.description || '');
  const [isPublic, setIsPublic] = useState(conversation.isPublic);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        title,
        handle: handle.trim() || null,
        description: description.trim() || null,
        isPublic,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در ویرایش گفتگو.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      title="ویرایش مشخصات گفتگو"
      subtitle={`شناسه #${conversation.id}`}
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            عنوان
          </label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            آیدی عمومی (اختیاری)
          </label>
          <input
            type="text"
            dir="ltr"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            placeholder="news_channel"
            className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm font-mono-code text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
            توضیحات
          </label>
          <textarea
            rows={3}
            maxLength={400}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600/30 resize-none"
          />
        </div>

        <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={isPublic}
            onChange={(e) => setIsPublic(e.target.checked)}
            className="w-4 h-4 accent-sky-600 rounded"
          />
          <span>قابل مشاهده و جستجو به‌صورت عمومی</span>
        </label>

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        <div className="pt-2 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            انصراف
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>ذخیره</span>
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
