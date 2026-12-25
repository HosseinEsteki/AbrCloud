import React from 'react';
import { Bookmark, Megaphone, Users } from 'lucide-react';
import { getInitials } from '../lib/chatFormat.ts';
import type { ConversationType } from '../types/chat.ts';

interface AvatarProps {
  name: string;
  color?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isOnline?: boolean;
  isSavedMessages?: boolean;
  type?: ConversationType;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-12 h-12 text-base',
  xl: 'w-20 h-20 text-2xl',
};

const DOT_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'w-2 h-2 border',
  sm: 'w-2.5 h-2.5 border-2',
  md: 'w-3 h-3 border-2',
  lg: 'w-3.5 h-3.5 border-2',
  xl: 'w-4 h-4 border-2',
};

export function Avatar({
  name,
  color = '#0284c7',
  size = 'md',
  isOnline = false,
  isSavedMessages = false,
  type = 'direct',
  className = '',
}: AvatarProps) {
  const iconSize = size === 'xl' ? 'w-9 h-9' : size === 'lg' ? 'w-5 h-5' : size === 'sm' ? 'w-4 h-4' : 'w-4.5 h-4.5';

  return (
    <div className={`relative shrink-0 inline-flex items-center justify-center ${className}`}>
      <div
        className={`${SIZE_CLASSES[size]} rounded-full text-white font-semibold flex items-center justify-center select-none overflow-hidden`}
        style={{ backgroundColor: color }}
      >
        {isSavedMessages ? (
          <Bookmark className={iconSize} />
        ) : type === 'channel' && !name ? (
          <Megaphone className={iconSize} />
        ) : type === 'group' && !name ? (
          <Users className={iconSize} />
        ) : (
          <span>{getInitials(name)}</span>
        )}
      </div>

      {isOnline && !isSavedMessages && type === 'direct' && (
        <span
          aria-label="آنلاین"
          className={`absolute bottom-0 left-0 ${DOT_CLASSES[size]} rounded-full bg-emerald-500 border-white dark:border-slate-900`}
        />
      )}
    </div>
  );
}
