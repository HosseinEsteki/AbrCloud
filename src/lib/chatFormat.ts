export const AVATAR_COLOR_OPTIONS = [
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

export const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏', '🙏'];

export const COMPOSER_EMOJIS = [
  '😀', '😁', '😂', '😊', '😍', '🥰', '😎', '🤔',
  '😅', '🙌', '👏', '👍', '👎', '❤️', '🔥', '✨',
  '🎉', '💯', '🙏', '🤝', '😮', '😢', '😡', '😴',
  '✅', '❌', '⭐', '📌', '📎', '💬', '🚀', '☕',
];

export function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fa-IR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatConversationTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return formatShortTime(iso);
  }

  const diffDays = Math.floor((now.getTime() - date.getTime()) / (24 * 60 * 60 * 1000));
  if (diffDays < 7) {
    return new Intl.DateTimeFormat('fa-IR', { weekday: 'short' }).format(date);
  }

  return new Intl.DateTimeFormat('fa-IR', {
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function formatDaySeparator(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return 'امروز';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return 'دیروز';
  }

  return new Intl.DateTimeFormat('fa-IR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

export function formatLastSeen(iso: string | null | undefined, isOnline?: boolean): string {
  if (isOnline) return 'آنلاین';
  if (!iso) return 'آفلاین';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'آفلاین';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 60) return 'آخرین بازدید همین الان';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `آخرین بازدید ${diffMin.toLocaleString('fa-IR')} دقیقه پیش`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `آخرین بازدید ${diffHour.toLocaleString('fa-IR')} ساعت پیش`;
  return `آخرین بازدید ${formatConversationTime(iso)}`;
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '۰ بایت';
  if (bytes < 1024) return `${bytes.toLocaleString('fa-IR')} بایت`;
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} کیلوبایت`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} مگابایت`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} گیگابایت`;
}

export function formatTransferSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return '۰ کیلوبایت/ثانیه';
  if (bytesPerSec < 1024 * 1024) {
    return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
  }
  return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return `${seconds.toLocaleString('fa-IR')} ثانیه مانده`;
  const min = Math.floor(seconds / 60);
  const rem = seconds % 60;
  if (min < 60) {
    return rem > 0
      ? `${min.toLocaleString('fa-IR')} دقیقه و ${rem.toLocaleString('fa-IR')} ثانیه مانده`
      : `${min.toLocaleString('fa-IR')} دقیقه مانده`;
  }
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${hr.toLocaleString('fa-IR')} ساعت و ${remMin.toLocaleString('fa-IR')} دقیقه مانده`;
}

export function getInitials(title: string): string {
  const cleaned = title.replace(/^@+/, '').trim();
  if (!cleaned) return '؟';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}
