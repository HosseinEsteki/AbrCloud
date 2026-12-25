import React, { useState } from 'react';
import {
  Copy,
  CornerUpLeft,
  Download,
  Edit3,
  FileText,
  LogOut,
  MessageCircle,
  Shield,
  ShieldOff,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu.tsx';
import { downloadAttachment } from '../lib/chatApi.ts';
import { formatFileSize, formatLastSeen } from '../lib/chatFormat.ts';
import type { ChatMessage, ConversationDetails } from '../types/chat.ts';

interface ChatInfoDrawerProps {
  open: boolean;
  details: ConversationDetails | null;
  mediaMessages: ChatMessage[];
  currentUserId: number;
  onlineUserIds: Set<number>;
  onClose: () => void;
  onOpenEditGroup: () => void;
  onOpenAddMembers: () => void;
  onToggleMemberAdmin: (targetUserId: number, makeAdmin: boolean) => Promise<void>;
  onRemoveMember: (targetUserId: number) => Promise<void>;
  onLeaveConversation: () => Promise<void>;
  onCopyHandle: (handle: string) => void;
  onStartDirectChat?: (userId: number) => Promise<void>;
  onJumpToMessage?: (messageId: number) => void;
}

type InfoContextMenuState =
  | {
      type: 'member';
      member: ConversationDetails['members'][number];
      x: number;
      y: number;
    }
  | {
      type: 'file';
      message: ChatMessage;
      x: number;
      y: number;
    };

export function ChatInfoDrawer({
  open,
  details,
  mediaMessages,
  currentUserId,
  onlineUserIds,
  onClose,
  onOpenEditGroup,
  onOpenAddMembers,
  onToggleMemberAdmin,
  onRemoveMember,
  onLeaveConversation,
  onCopyHandle,
  onStartDirectChat,
  onJumpToMessage,
}: ChatInfoDrawerProps) {
  const [tab, setTab] = useState<'members' | 'files'>('members');
  const [contextMenu, setContextMenu] = useState<InfoContextMenuState | null>(null);

  if (!open || !details) return null;

  const isOwner = details.myRole === 'owner';
  const isAdmin = isOwner || details.myRole === 'admin';
  const isGroupOrChannel = details.type === 'group' || details.type === 'channel';
  const peerIsOnline =
    details.type === 'direct' && details.peerUser
      ? onlineUserIds.has(details.peerUser.id)
      : false;

  const canAddMembers =
    details.isMember &&
    isGroupOrChannel &&
    (details.type === 'group' || isAdmin);

  return (
    <aside className="fixed inset-y-0 left-0 z-40 xl:static xl:z-auto w-80 max-w-[90vw] h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col shadow-xl xl:shadow-none">
      {/* Header */}
      <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          {details.type === 'direct'
            ? 'اطلاعات کاربر'
            : details.type === 'channel'
              ? 'اطلاعات کانال'
              : 'اطلاعات گروه'}
        </h3>
        <div className="flex items-center gap-1">
          {isGroupOrChannel && isAdmin && (
            <button
              type="button"
              onClick={onOpenEditGroup}
              aria-label="ویرایش اطلاعات"
              className="p-2 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-sky-600 cursor-pointer"
            >
              <Edit3 className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن"
            className="p-2 rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto">
        <div className="p-6 flex flex-col items-center text-center border-b border-slate-100 dark:border-slate-800 space-y-2.5">
          <Avatar
            name={details.title}
            color={details.avatarColor}
            size="xl"
            isOnline={peerIsOnline}
            isSavedMessages={details.isSavedMessages}
            type={details.type}
          />
          <div>
            <h4 className="text-base font-bold text-slate-900 dark:text-white">
              {details.title}
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {details.isSavedMessages
                ? 'فضای شخصی ذخیره‌سازی پیام و فایل'
                : details.type === 'direct'
                  ? formatLastSeen(details.peerUser?.lastSeenAt, peerIsOnline)
                  : `${details.memberCount.toLocaleString('fa-IR')} ${
                      details.type === 'channel' ? 'مشترک' : 'عضو'
                    } · ${details.isPublic ? 'عمومی' : 'خصوصی'}`}
            </p>
          </div>
        </div>

        {/* Meta Info */}
        <div className="px-5 py-4 space-y-3 border-b border-slate-100 dark:border-slate-800 text-xs">
          {details.handle && (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-slate-400 mb-0.5">آیدی عمومی</div>
                <div dir="ltr" className="font-mono-code text-sky-600 dark:text-sky-400 text-right truncate">
                  @{details.handle}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onCopyHandle(`@${details.handle}`)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                title="کپی آیدی"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {details.type === 'direct' && details.peerUser?.username && (
            <div>
              <div className="text-slate-400 mb-0.5">نام کاربری</div>
              <div dir="ltr" className="font-mono-code text-slate-800 dark:text-slate-200 text-right">
                @{details.peerUser.username}
              </div>
            </div>
          )}

          {(details.description || details.peerUser?.bio) && (
            <div>
              <div className="text-slate-400 mb-0.5">
                {details.type === 'direct' ? 'بیوگرافی' : 'توضیحات'}
              </div>
              <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                {details.type === 'direct' ? details.peerUser?.bio : details.description}
              </p>
            </div>
          )}
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-200 dark:border-slate-800">
          {isGroupOrChannel && (
            <button
              type="button"
              onClick={() => setTab('members')}
              className={`flex-1 py-2.5 text-xs font-medium transition-colors cursor-pointer ${
                tab === 'members'
                  ? 'text-sky-600 dark:text-sky-400 border-b-2 border-sky-600'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              اعضا ({details.memberCount.toLocaleString('fa-IR')})
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('files')}
            className={`flex-1 py-2.5 text-xs font-medium transition-colors cursor-pointer ${
              !isGroupOrChannel || tab === 'files'
                ? 'text-sky-600 dark:text-sky-400 border-b-2 border-sky-600'
                : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            فایل‌های مشترک ({details.mediaCount.toLocaleString('fa-IR')})
          </button>
        </div>

        {/* Tab Body */}
        {isGroupOrChannel && tab === 'members' ? (
          <div className="p-3 space-y-1">
            {canAddMembers && (
              <button
                type="button"
                onClick={onOpenAddMembers}
                className="w-full mb-2 px-3 py-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/40 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>افزودن عضو جدید</span>
              </button>
            )}

            {details.members.map((m) => {
              const online = onlineUserIds.has(m.userId);
              const isSelf = m.userId === currentUserId;
              const canManage =
                !isSelf &&
                m.role !== 'owner' &&
                (isOwner || (isAdmin && m.role === 'member'));

              return (
                <div
                  key={m.userId}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({
                      type: 'member',
                      member: m,
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                  className={`p-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 flex items-center gap-2.5 group ${
                    contextMenu?.type === 'member' &&
                    contextMenu.member.userId === m.userId
                      ? 'ring-2 ring-sky-500/50 bg-sky-50/40 dark:bg-sky-950/20'
                      : ''
                  }`}
                >
                  <Avatar
                    name={m.user.displayName}
                    color={m.user.avatarColor}
                    size="sm"
                    isOnline={online}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {m.user.displayName}
                      </span>
                      {m.role !== 'member' && (
                        <span className="text-[10px] font-medium text-sky-600 dark:text-sky-400 shrink-0">
                          {m.role === 'owner' ? 'سازنده' : 'مدیر'}
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-[11px] truncate ${
                        online ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                      }`}
                    >
                      {online ? 'آنلاین' : `@${m.user.username || 'user'}`}
                    </div>
                  </div>

                  {canManage && (
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() =>
                            onToggleMemberAdmin(m.userId, m.role !== 'admin')
                          }
                          title={m.role === 'admin' ? 'برکناری از مدیریت' : 'ارتقا به مدیر'}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          {m.role === 'admin' ? (
                            <ShieldOff className="w-3.5 h-3.5" />
                          ) : (
                            <Shield className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveMember(m.userId)}
                        title="حذف عضو"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-3 space-y-1.5">
            {mediaMessages.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                فایلی در این گفتگو ارسال نشده است
              </div>
            ) : (
              mediaMessages.map((msg) => (
                <button
                  key={msg.id}
                  type="button"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({
                      type: 'file',
                      message: msg,
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                  onClick={() =>
                    msg.attachmentName
                      ? void downloadAttachment(msg.id, msg.attachmentName).catch(() => {})
                      : undefined
                  }
                  className={`w-full p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-3 text-right cursor-pointer ${
                    contextMenu?.type === 'file' &&
                    contextMenu.message.id === msg.id
                      ? 'ring-2 ring-sky-500/50 bg-sky-50/40 dark:bg-sky-950/20'
                      : ''
                  }`}
                >
                  <div className="w-9 h-9 rounded-lg bg-sky-600/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-medium text-slate-900 dark:text-white truncate">
                      {msg.attachmentName}
                    </div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      {formatFileSize(msg.attachmentSize)}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* Leave Action */}
      {isGroupOrChannel && details.isMember && (
        <div className="p-3 border-t border-slate-200 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={onLeaveConversation}
            className="w-full h-10 rounded-xl text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>
              {details.type === 'channel' ? 'ترک کانال' : 'خروج از گروه'}
            </span>
          </button>
        </div>
      )}

      {/* Smart Info Drawer Context Menu */}
      {(() => {
        if (!contextMenu) return null;

        if (contextMenu.type === 'member') {
          const m = contextMenu.member;
          const online = onlineUserIds.has(m.userId);
          const isSelf = m.userId === currentUserId;
          const canManage =
            !isSelf &&
            m.role !== 'owner' &&
            (isOwner || (isAdmin && m.role === 'member'));

          const items: ContextMenuEntry[] = [];
          if (!isSelf && onStartDirectChat) {
            items.push({
              kind: 'item',
              id: 'member-dm',
              label: 'شروع گفتگوی شخصی',
              icon: <MessageCircle className="w-4 h-4" />,
              tone: 'accent',
              onSelect: () => void onStartDirectChat(m.userId),
            });
          }
          if (m.user.username) {
            items.push({
              kind: 'item',
              id: 'member-copy',
              label: 'کپی نام کاربری',
              description: `@${m.user.username}`,
              icon: <Copy className="w-4 h-4" />,
              onSelect: () => onCopyHandle(`@${m.user.username}`),
            });
          }
          if (canManage && isOwner) {
            items.push({ kind: 'separator', id: 'member-sep-admin' });
            items.push({
              kind: 'item',
              id: 'member-role',
              label: m.role === 'admin' ? 'برکناری از مدیریت' : 'ارتقا به مدیر',
              icon:
                m.role === 'admin' ? (
                  <ShieldOff className="w-4 h-4" />
                ) : (
                  <Shield className="w-4 h-4" />
                ),
              onSelect: () =>
                void onToggleMemberAdmin(m.userId, m.role !== 'admin'),
            });
          }
          if (canManage) {
            items.push({ kind: 'separator', id: 'member-sep-del' });
            items.push({
              kind: 'item',
              id: 'member-remove',
              label: 'حذف از گفتگو',
              confirmLabel: 'کلیک دوباره برای حذف عضو',
              icon: <Trash2 className="w-4 h-4" />,
              tone: 'danger',
              onSelect: () => void onRemoveMember(m.userId),
            });
          }

          return (
            <ContextMenu
              open
              x={contextMenu.x}
              y={contextMenu.y}
              width={244}
              header={{
                title: m.user.displayName,
                subtitle:
                  m.role === 'owner'
                    ? 'سازنده'
                    : m.role === 'admin'
                      ? 'مدیر'
                      : 'عضو',
                meta: online ? 'آنلاین' : undefined,
                swatchColor: m.user.avatarColor,
              }}
              items={items}
              onClose={() => setContextMenu(null)}
            />
          );
        }

        const fileMsg = contextMenu.message;
        const fileItems: ContextMenuEntry[] = [
          {
            kind: 'item',
            id: 'file-dl',
            label: 'دانلود فایل',
            icon: <Download className="w-4 h-4" />,
            tone: 'accent',
            onSelect: () =>
              fileMsg.attachmentName
                ? void downloadAttachment(fileMsg.id, fileMsg.attachmentName).catch(() => {})
                : undefined,
          },
        ];
        if (fileMsg.attachmentName) {
          fileItems.push({
            kind: 'item',
            id: 'file-copy',
            label: 'کپی نام فایل',
            icon: <Copy className="w-4 h-4" />,
            onSelect: () => onCopyHandle(fileMsg.attachmentName!),
          });
        }
        if (onJumpToMessage) {
          fileItems.push({
            kind: 'item',
            id: 'file-jump',
            label: 'نمایش در گفتگو',
            icon: <CornerUpLeft className="w-4 h-4" />,
            onSelect: () => onJumpToMessage(fileMsg.id),
          });
        }

        return (
          <ContextMenu
            open
            x={contextMenu.x}
            y={contextMenu.y}
            width={240}
            header={{
              title: fileMsg.attachmentName || 'فایل پیوست',
              subtitle: formatFileSize(fileMsg.attachmentSize),
              icon: <FileText className="w-4 h-4" />,
            }}
            items={fileItems}
            onClose={() => setContextMenu(null)}
          />
        );
      })()}
    </aside>
  );
}
