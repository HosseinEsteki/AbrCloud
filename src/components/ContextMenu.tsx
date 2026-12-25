import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronLeft, Plus, X } from 'lucide-react';
import { COMPOSER_EMOJIS } from '../lib/chatFormat.ts';

export type ContextMenuActionItem = {
  kind: 'item';
  id: string;
  label: string;
  description?: string;
  icon?: React.ReactNode;
  shortcut?: string;
  /** Optional single-key code (e.g. 'r', 'e', 'p', 'c', 'delete') triggered while menu is open */
  shortcutKey?: string;
  tone?: 'default' | 'accent' | 'danger';
  disabled?: boolean;
  checked?: boolean;
  /** Optional two-step inline confirmation label (no modal/alert needed) */
  confirmLabel?: string;
  /** Keep menu open after clicking */
  keepOpen?: boolean;
  /** Optional small avatar dot for forward/recipient lists */
  swatchColor?: string;
  submenu?: ContextMenuEntry[];
  onSelect?: () => void | Promise<void>;
};

export type ContextMenuSeparator = {
  kind: 'separator';
  id: string;
};

export type ContextMenuSectionLabel = {
  kind: 'label';
  id: string;
  text: string;
};

export type ContextMenuEntry =
  | ContextMenuActionItem
  | ContextMenuSeparator
  | ContextMenuSectionLabel;

export interface ContextMenuReactionsConfig {
  emojis: string[];
  activeEmojis?: string[];
  allowExpand?: boolean;
  onSelect: (emoji: string) => void | Promise<void>;
}

export interface ContextMenuHeaderConfig {
  title: string;
  subtitle?: string;
  meta?: string;
  icon?: React.ReactNode;
  swatchColor?: string;
}

export interface ContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  items: ContextMenuEntry[];
  header?: ContextMenuHeaderConfig;
  reactions?: ContextMenuReactionsConfig;
  width?: number;
  onClose: () => void;
}

const VIEWPORT_MARGIN = 12;
const SUBMENU_GAP = 6;
const CONFIRM_TIMEOUT_MS = 3500;

function isActionable(entry: ContextMenuEntry): entry is ContextMenuActionItem {
  return entry.kind === 'item' && !entry.disabled;
}

function getNextActionIndex(
  entries: ContextMenuEntry[],
  currentIdx: number,
  step: 1 | -1
): number {
  const count = entries.length;
  if (count === 0) return -1;
  let idx = currentIdx;
  for (let i = 0; i < count; i += 1) {
    idx = (idx + step + count) % count;
    if (isActionable(entries[idx])) return idx;
  }
  return -1;
}

function findShortcutMatch(
  entries: ContextMenuEntry[],
  key: string
): ContextMenuActionItem | null {
  const normalized = key.toLowerCase();
  for (const entry of entries) {
    if (entry.kind === 'item' && !entry.disabled && entry.shortcutKey) {
      if (entry.shortcutKey.toLowerCase() === normalized) return entry;
    }
    if (entry.kind === 'item' && entry.submenu) {
      const nested = findShortcutMatch(entry.submenu, normalized);
      if (nested) return nested;
    }
  }
  return null;
}

interface SubmenuPanelProps {
  entries: ContextMenuEntry[];
  anchorRect: DOMRect;
  parentOnCloseAll: () => void;
  onCloseSubmenu: () => void;
  reducedMotion: boolean;
  autoFocusFirst: boolean;
}

function SubmenuPanel({
  entries,
  anchorRect,
  parentOnCloseAll,
  onCloseSubmenu,
  reducedMotion,
  autoFocusFirst,
}: SubmenuPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    originX: 'left' | 'right';
    ready: boolean;
  }>({ top: anchorRect.top, left: anchorRect.left, originX: 'right', ready: false });
  const [activeIndex, setActiveIndex] = useState<number>(() =>
    autoFocusFirst ? getNextActionIndex(entries, -1, 1) : -1
  );
  const [armedId, setArmedId] = useState<string | null>(null);
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (armTimerRef.current) clearTimeout(armTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // RTL default: fly out to the left of the anchor item
    const spaceLeft = anchorRect.left - VIEWPORT_MARGIN;
    const spaceRight = vw - anchorRect.right - VIEWPORT_MARGIN;
    const openRight = spaceLeft < rect.width + SUBMENU_GAP && spaceRight > spaceLeft;

    let left = openRight
      ? anchorRect.right + SUBMENU_GAP
      : anchorRect.left - rect.width - SUBMENU_GAP;

    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - rect.width - VIEWPORT_MARGIN));

    let top = anchorRect.top - 6;
    if (top + rect.height > vh - VIEWPORT_MARGIN) {
      top = Math.max(VIEWPORT_MARGIN, vh - rect.height - VIEWPORT_MARGIN);
    }

    setCoords({
      top,
      left,
      originX: openRight ? 'left' : 'right',
      ready: true,
    });
  }, [anchorRect, entries.length]);

  const handleActivate = useCallback(
    (item: ContextMenuActionItem) => {
      if (item.disabled) return;
      if (item.confirmLabel && armedId !== item.id) {
        setArmedId(item.id);
        if (armTimerRef.current) clearTimeout(armTimerRef.current);
        armTimerRef.current = setTimeout(() => setArmedId(null), CONFIRM_TIMEOUT_MS);
        return;
      }
      if (armTimerRef.current) clearTimeout(armTimerRef.current);
      setArmedId(null);
      if (!item.keepOpen) {
        parentOnCloseAll();
      }
      void item.onSelect?.();
    },
    [armedId, parentOnCloseAll]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        onCloseSubmenu();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((cur) => getNextActionIndex(entries, cur, 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((cur) => getNextActionIndex(entries, cur, -1));
      } else if (e.key === 'Enter' || e.key === ' ') {
        const entry = entries[activeIndex];
        if (entry && isActionable(entry)) {
          e.preventDefault();
          e.stopPropagation();
          handleActivate(entry);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeIndex, entries, handleActivate, onCloseSubmenu]);

  return (
    <motion.div
      ref={panelRef}
      role="menu"
      dir="rtl"
      initial={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, scale: 0.94, x: coords.originX === 'right' ? 6 : -6 }
      }
      animate={{ opacity: 1, scale: 1, x: 0 }}
      exit={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, scale: 0.95, transition: { duration: 0.1 } }
      }
      transition={{ duration: 0.15, ease: [0.16, 1, 0.3, 1] }}
      style={{
        top: coords.top,
        left: coords.left,
        transformOrigin: `${coords.originX} top`,
        visibility: coords.ready ? 'visible' : 'hidden',
      }}
      className="fixed z-[110] min-w-[216px] max-w-[280px] max-h-[320px] overflow-y-auto rounded-2xl bg-white/92 dark:bg-slate-900/92 backdrop-blur-2xl border border-slate-200/85 dark:border-slate-700/80 shadow-[0_18px_48px_-12px_rgba(15,23,42,0.22),0_4px_14px_-4px_rgba(15,23,42,0.1)] dark:shadow-[0_22px_56px_-12px_rgba(0,0,0,0.68),0_4px_16px_-4px_rgba(0,0,0,0.45)] p-1.5 select-none"
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {entries.map((entry, idx) => {
        if (entry.kind === 'separator') {
          return (
            <div
              key={entry.id}
              role="separator"
              className="my-1.5 mx-2 h-px bg-slate-200/80 dark:bg-slate-700/70"
            />
          );
        }
        if (entry.kind === 'label') {
          return (
            <div
              key={entry.id}
              className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500"
            >
              {entry.text}
            </div>
          );
        }
        const isActive = idx === activeIndex;
        const isArmed = armedId === entry.id;
        return (
          <MenuItemRow
            key={entry.id}
            item={entry}
            isActive={isActive}
            isArmed={isArmed}
            hasOpenSubmenu={false}
            onHover={() => setActiveIndex(idx)}
            onClick={() => handleActivate(entry)}
          />
        );
      })}
    </motion.div>
  );
}

interface MenuItemRowProps {
  item: ContextMenuActionItem;
  isActive: boolean;
  isArmed: boolean;
  hasOpenSubmenu: boolean;
  onHover: (el: HTMLButtonElement) => void;
  onClick: () => void;
}

function MenuItemRow({
  item,
  isActive,
  isArmed,
  hasOpenSubmenu,
  onHover,
  onClick,
}: MenuItemRowProps) {
  const isDanger = item.tone === 'danger' || isArmed;
  const isAccent = item.tone === 'accent' && !isArmed;
  const highlighted = isActive || hasOpenSubmenu;

  const baseTone = item.disabled
    ? 'text-slate-400 dark:text-slate-600 cursor-not-allowed'
    : isArmed
      ? 'bg-red-600 text-white shadow-xs cursor-pointer'
      : isDanger
        ? highlighted
          ? 'bg-red-500/12 text-red-700 dark:bg-red-500/20 dark:text-red-300 cursor-pointer'
          : 'text-red-600 dark:text-red-400 cursor-pointer'
        : isAccent
          ? highlighted
            ? 'bg-sky-600/12 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300 cursor-pointer'
            : 'text-sky-600 dark:text-sky-400 cursor-pointer'
          : highlighted
            ? 'bg-slate-900/[0.06] dark:bg-white/[0.08] text-slate-950 dark:text-white cursor-pointer'
            : 'text-slate-700 dark:text-slate-200 cursor-pointer';

  const iconTone = item.disabled
    ? 'text-slate-300 dark:text-slate-600'
    : isArmed
      ? 'text-white'
      : isDanger
        ? 'text-red-500 dark:text-red-400'
        : isAccent
          ? 'text-sky-600 dark:text-sky-400'
          : highlighted
            ? 'text-slate-900 dark:text-white'
            : 'text-slate-500 dark:text-slate-400';

  return (
    <button
      type="button"
      role="menuitem"
      disabled={item.disabled}
      aria-haspopup={item.submenu ? 'menu' : undefined}
      aria-expanded={item.submenu ? hasOpenSubmenu : undefined}
      onMouseEnter={(e) => {
        if (!item.disabled) onHover(e.currentTarget);
      }}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`relative overflow-hidden w-full min-h-[36px] px-2.5 py-1.5 rounded-xl flex items-center gap-2.5 text-right text-[13px] font-medium transition-[background-color,color,transform] duration-100 active:scale-[0.985] focus:outline-none ${baseTone}`}
    >
      {/* Animated confirm countdown line */}
      {isArmed && (
        <motion.span
          aria-hidden="true"
          initial={{ scaleX: 1 }}
          animate={{ scaleX: 0 }}
          transition={{ duration: CONFIRM_TIMEOUT_MS / 1000, ease: 'linear' }}
          style={{ transformOrigin: 'right' }}
          className="absolute inset-x-0 bottom-0 h-[2px] bg-white/70"
        />
      )}

      {item.swatchColor ? (
        <span
          aria-hidden="true"
          className="w-5 h-5 rounded-full shrink-0 ring-1 ring-black/10 dark:ring-white/15"
          style={{ backgroundColor: item.swatchColor }}
        />
      ) : item.icon ? (
        <span className={`w-4 h-4 shrink-0 flex items-center justify-center ${iconTone}`}>
          {item.icon}
        </span>
      ) : null}

      <span className="flex-1 min-w-0 flex flex-col items-start leading-tight">
        <span className="truncate w-full text-right">
          {isArmed && item.confirmLabel ? item.confirmLabel : item.label}
        </span>
        {item.description && !isArmed && (
          <span
            className={`text-[11px] font-normal truncate w-full text-right mt-0.5 ${
              isDanger
                ? 'text-red-500/80 dark:text-red-300/80'
                : 'text-slate-400 dark:text-slate-500'
            }`}
          >
            {item.description}
          </span>
        )}
      </span>

      {item.checked && !item.submenu && (
        <Check
          className={`w-3.5 h-3.5 shrink-0 ${isArmed ? 'text-white' : 'text-sky-600 dark:text-sky-400'}`}
        />
      )}

      {item.shortcut && !item.submenu && !isArmed && (
        <kbd
          dir="ltr"
          className={`shrink-0 px-1.5 py-0.5 rounded-md text-[10px] font-mono-code tabular-nums border ${
            highlighted
              ? 'bg-white/80 dark:bg-slate-800 border-slate-300/80 dark:border-slate-600 text-slate-600 dark:text-slate-300'
              : 'bg-slate-100/80 dark:bg-slate-800/70 border-slate-200/70 dark:border-slate-700/70 text-slate-400 dark:text-slate-500'
          }`}
        >
          {item.shortcut}
        </kbd>
      )}

      {item.submenu && (
        <ChevronLeft
          className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
            hasOpenSubmenu ? '-translate-x-0.5 text-slate-900 dark:text-white' : 'text-slate-400'
          }`}
        />
      )}
    </button>
  );
}

export function ContextMenu({
  open,
  x,
  y,
  items,
  header,
  reactions,
  width = 256,
  onClose,
}: ContextMenuProps) {
  const reducedMotion = Boolean(useReducedMotion());
  const containerRef = useRef<HTMLDivElement>(null);
  const closeSubmenuTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openTimeRef = useRef<number>(0);

  const [layout, setLayout] = useState<{
    left: number;
    top: number;
    originX: 'left' | 'right';
    originY: 'top' | 'bottom';
    reactionsBelow: boolean;
    ready: boolean;
  }>({
    left: x,
    top: y,
    originX: 'right',
    originY: 'top',
    reactionsBelow: false,
    ready: false,
  });

  const [activeIndex, setActiveIndex] = useState(-1);
  const [armedId, setArmedId] = useState<string | null>(null);
  const [emojisExpanded, setEmojisExpanded] = useState(false);
  const [submenuState, setSubmenuState] = useState<{
    index: number;
    rect: DOMRect;
    autoFocusFirst: boolean;
  } | null>(null);

  // Reset transient state each time the menu opens at a new target
  useEffect(() => {
    if (open) {
      openTimeRef.current = performance.now();
      setActiveIndex(-1);
      setArmedId(null);
      setEmojisExpanded(false);
      setSubmenuState(null);
    }
    return () => {
      if (closeSubmenuTimerRef.current) clearTimeout(closeSubmenuTimerRef.current);
      if (armTimerRef.current) clearTimeout(armTimerRef.current);
    };
  }, [open, x, y]);

  // Measure and clamp inside viewport bounds with smart corner flip
  useLayoutEffect(() => {
    if (!open) return;
    const el = containerRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // RTL default: align right edge of menu to cursor X
    let originX: 'left' | 'right' = 'right';
    let left = x - rect.width;
    if (left < VIEWPORT_MARGIN) {
      left = x;
      originX = 'left';
    }
    left = Math.max(VIEWPORT_MARGIN, Math.min(left, vw - rect.width - VIEWPORT_MARGIN));

    let originY: 'top' | 'bottom' = 'top';
    let top = y;
    let reactionsBelow = false;

    if (y + rect.height > vh - VIEWPORT_MARGIN) {
      top = y - rect.height;
      originY = 'bottom';
    }
    if (top < VIEWPORT_MARGIN) {
      top = VIEWPORT_MARGIN;
      reactionsBelow = true;
    }
    if (top + rect.height > vh - VIEWPORT_MARGIN) {
      top = Math.max(VIEWPORT_MARGIN, vh - rect.height - VIEWPORT_MARGIN);
    }

    setLayout({ left, top, originX, originY, reactionsBelow, ready: true });
  }, [open, x, y, items.length, emojisExpanded, Boolean(reactions), Boolean(header)]);

  const handleCloseAll = useCallback(() => {
    setSubmenuState(null);
    setArmedId(null);
    setEmojisExpanded(false);
    onClose();
  }, [onClose]);

  const handleActivateItem = useCallback(
    (item: ContextMenuActionItem, idx: number, el?: HTMLButtonElement | null) => {
      if (item.disabled) return;
      if (item.submenu && item.submenu.length > 0) {
        if (el) {
          setSubmenuState({
            index: idx,
            rect: el.getBoundingClientRect(),
            autoFocusFirst: true,
          });
        }
        return;
      }
      if (item.confirmLabel && armedId !== item.id) {
        setArmedId(item.id);
        if (armTimerRef.current) clearTimeout(armTimerRef.current);
        armTimerRef.current = setTimeout(() => setArmedId(null), CONFIRM_TIMEOUT_MS);
        return;
      }
      if (armTimerRef.current) clearTimeout(armTimerRef.current);
      setArmedId(null);
      if (!item.keepOpen) {
        handleCloseAll();
      }
      void item.onSelect?.();
    },
    [armedId, handleCloseAll]
  );

  // Dismiss on outside click, scroll, resize, or blur
  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (containerRef.current && target && containerRef.current.contains(target)) {
        return;
      }
      // Also allow clicks inside submenu portal (marked via data attribute)
      if (
        target instanceof Element &&
        target.closest('[data-context-submenu="true"]')
      ) {
        return;
      }
      // Ignore synthetic pointerdown right after opening (mobile long-press release)
      if (performance.now() - openTimeRef.current < 120) return;
      handleCloseAll();
    };

    const onContextMenuGlobal = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (containerRef.current && target && containerRef.current.contains(target)) {
        e.preventDefault();
        return;
      }
      if (performance.now() - openTimeRef.current < 60) return;
      // Allow the new target's React onContextMenu to replace the menu cleanly
      handleCloseAll();
    };

    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (containerRef.current && target && containerRef.current.contains(target)) {
        return;
      }
      if (
        target instanceof Element &&
        target.closest('[data-context-submenu="true"]')
      ) {
        return;
      }
      handleCloseAll();
    };
    const onResize = () => handleCloseAll();

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('contextmenu', onContextMenuGlobal, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('contextmenu', onContextMenuGlobal, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, handleCloseAll]);

  // Keyboard navigation & instant shortcut keys
  useEffect(() => {
    if (!open || submenuState) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (emojisExpanded) {
          setEmojisExpanded(false);
        } else {
          handleCloseAll();
        }
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((cur) => getNextActionIndex(items, cur, 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((cur) => getNextActionIndex(items, cur, -1));
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        setActiveIndex(getNextActionIndex(items, -1, 1));
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        setActiveIndex(getNextActionIndex(items, items.length, -1));
        return;
      }
      if (e.key === 'ArrowLeft') {
        const entry = items[activeIndex];
        if (entry && entry.kind === 'item' && !entry.disabled && entry.submenu) {
          e.preventDefault();
          const btn = containerRef.current?.querySelector<HTMLButtonElement>(
            `[data-menu-idx="${activeIndex}"]`
          );
          if (btn) {
            setSubmenuState({
              index: activeIndex,
              rect: btn.getBoundingClientRect(),
              autoFocusFirst: true,
            });
          }
        }
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        const entry = items[activeIndex];
        if (entry && isActionable(entry)) {
          e.preventDefault();
          const btn = containerRef.current?.querySelector<HTMLButtonElement>(
            `[data-menu-idx="${activeIndex}"]`
          );
          handleActivateItem(entry, activeIndex, btn);
        }
        return;
      }

      // Single-key shortcut execution (without Alt/Meta/Ctrl except Ctrl+C)
      if (!e.altKey && !e.metaKey) {
        const keyName =
          e.ctrlKey && e.key.toLowerCase() === 'c'
            ? 'ctrl+c'
            : !e.ctrlKey
              ? e.key.toLowerCase()
              : '';
        if (keyName) {
          const matched = findShortcutMatch(items, keyName);
          if (matched && !matched.submenu) {
            e.preventDefault();
            handleActivateItem(matched, -1);
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submenuState, items, activeIndex, emojisExpanded, handleCloseAll, handleActivateItem]);

  const activeSubmenuEntry = useMemo(() => {
    if (!submenuState) return null;
    const entry = items[submenuState.index];
    if (entry && entry.kind === 'item' && entry.submenu) return entry;
    return null;
  }, [items, submenuState]);

  const activeEmojiSet = useMemo(
    () => new Set(reactions?.activeEmojis || []),
    [reactions?.activeEmojis]
  );

  const visibleEmojis = emojisExpanded
    ? Array.from(new Set([...(reactions?.emojis || []), ...COMPOSER_EMOJIS]))
    : reactions?.emojis || [];

  const menuCard = (
    <motion.div
      role="menu"
      dir="rtl"
      initial={
        reducedMotion
          ? { opacity: 0 }
          : {
              opacity: 0,
              scale: 0.92,
              y: layout.originY === 'bottom' ? 8 : -6,
            }
      }
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={
        reducedMotion
          ? { opacity: 0 }
          : {
              opacity: 0,
              scale: 0.94,
              y: layout.originY === 'bottom' ? 4 : -4,
              transition: { duration: 0.1, ease: 'easeIn' },
            }
      }
      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
      style={{
        width,
        transformOrigin: `${layout.originX} ${layout.originY}`,
      }}
      className="rounded-2xl bg-white/92 dark:bg-slate-900/92 backdrop-blur-2xl border border-slate-200/85 dark:border-slate-700/80 shadow-[0_22px_60px_-14px_rgba(15,23,42,0.25),0_6px_18px_-6px_rgba(15,23,42,0.12)] dark:shadow-[0_26px_64px_-12px_rgba(0,0,0,0.72),0_6px_20px_-6px_rgba(0,0,0,0.5)] overflow-hidden"
    >
      {header && (
        <div className="px-3.5 py-2.5 border-b border-slate-200/75 dark:border-slate-800/90 flex items-center gap-2.5 bg-slate-50/70 dark:bg-slate-800/40">
          {header.swatchColor ? (
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: header.swatchColor }}
            />
          ) : header.icon ? (
            <span className="text-slate-500 dark:text-slate-400 shrink-0">
              {header.icon}
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {header.title}
            </div>
            {(header.subtitle || header.meta) && (
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {header.subtitle && <span className="truncate">{header.subtitle}</span>}
                {header.subtitle && header.meta && <span aria-hidden="true">·</span>}
                {header.meta && <span className="shrink-0">{header.meta}</span>}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="p-1.5 space-y-0.5">
        {items.map((entry, idx) => {
          if (entry.kind === 'separator') {
            return (
              <div
                key={entry.id}
                role="separator"
                className="my-1.5 mx-2 h-px bg-slate-200/80 dark:bg-slate-700/70"
              />
            );
          }

          if (entry.kind === 'label') {
            return (
              <div
                key={entry.id}
                className="px-2.5 pt-1.5 pb-0.5 text-[11px] font-medium text-slate-400 dark:text-slate-500"
              >
                {entry.text}
              </div>
            );
          }

          const hasOpenSubmenu = submenuState?.index === idx;

          return (
            <div key={entry.id} data-menu-idx={idx}>
              <MenuItemRow
                item={entry}
                isActive={activeIndex === idx}
                isArmed={armedId === entry.id}
                hasOpenSubmenu={hasOpenSubmenu}
                onHover={(btn) => {
                  setActiveIndex(idx);
                  if (closeSubmenuTimerRef.current) {
                    clearTimeout(closeSubmenuTimerRef.current);
                    closeSubmenuTimerRef.current = null;
                  }
                  if (entry.submenu && entry.submenu.length > 0) {
                    setSubmenuState({
                      index: idx,
                      rect: btn.getBoundingClientRect(),
                      autoFocusFirst: false,
                    });
                  } else if (submenuState) {
                    closeSubmenuTimerRef.current = setTimeout(() => {
                      setSubmenuState(null);
                    }, 90);
                  }
                }}
                onClick={() => {
                  const wrapper = containerRef.current?.querySelector<HTMLButtonElement>(
                    `[data-menu-idx="${idx}"] > button`
                  );
                  handleActivateItem(entry, idx, wrapper);
                }}
              />
            </div>
          );
        })}
      </div>
    </motion.div>
  );

  const reactionDock = reactions && reactions.emojis.length > 0 && (
    <motion.div
      dir="rtl"
      initial={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, scale: 0.88, y: layout.reactionsBelow ? -6 : 8 }
      }
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, scale: 0.9, transition: { duration: 0.09 } }
      }
      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
      className={`rounded-2xl bg-white/94 dark:bg-slate-900/94 backdrop-blur-2xl border border-slate-200/85 dark:border-slate-700/80 shadow-[0_14px_38px_-10px_rgba(15,23,42,0.2)] dark:shadow-[0_18px_42px_-10px_rgba(0,0,0,0.68)] p-1.5 ${
        emojisExpanded ? 'w-[280px]' : 'w-fit max-w-[calc(100vw-24px)]'
      }`}
    >
      <div
        className={
          emojisExpanded
            ? 'grid grid-cols-7 gap-1 max-h-44 overflow-y-auto'
            : 'flex items-center gap-0.5'
        }
      >
        {visibleEmojis.map((emoji, i) => {
          const isSelected = activeEmojiSet.has(emoji);
          return (
            <motion.button
              key={emoji}
              type="button"
              initial={reducedMotion ? undefined : { opacity: 0, scale: 0.6 }}
              animate={reducedMotion ? undefined : { opacity: 1, scale: 1 }}
              transition={{
                duration: 0.14,
                delay: reducedMotion ? 0 : Math.min(i * 0.018, 0.12),
                ease: [0.16, 1, 0.3, 1],
              }}
              whileHover={reducedMotion ? undefined : { scale: 1.24, y: -2 }}
              whileTap={reducedMotion ? undefined : { scale: 0.9 }}
              onClick={() => {
                handleCloseAll();
                void reactions.onSelect(emoji);
              }}
              aria-label={`واکنش ${emoji}`}
              className={`w-8 h-8 rounded-xl flex items-center justify-center text-[18px] transition-colors cursor-pointer shrink-0 ${
                isSelected
                  ? 'bg-sky-100 dark:bg-sky-900/60 ring-1 ring-sky-500/40'
                  : 'hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {emoji}
            </motion.button>
          );
        })}

        {reactions.allowExpand !== false && (
          <button
            type="button"
            onClick={() => setEmojisExpanded((prev) => !prev)}
            aria-label={emojisExpanded ? 'بستن ایموجی‌های بیشتر' : 'ایموجی‌های بیشتر'}
            className={`w-8 h-8 rounded-xl flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
              emojisExpanded
                ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-white'
                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {emojisExpanded ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          </button>
        )}
      </div>
    </motion.div>
  );

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div
          key="ctx-root"
          ref={containerRef}
          style={{
            top: layout.top,
            left: layout.left,
            visibility: layout.ready ? 'visible' : 'hidden',
          }}
          className={`fixed z-[100] flex flex-col gap-2 select-none ${
            layout.originX === 'right' ? 'items-end' : 'items-start'
          }`}
          onContextMenu={(e) => e.preventDefault()}
        >
          {!layout.reactionsBelow && reactionDock}
          {menuCard}
          {layout.reactionsBelow && reactionDock}

          <AnimatePresence>
            {activeSubmenuEntry && submenuState && (
              <div data-context-submenu="true">
                <SubmenuPanel
                  entries={activeSubmenuEntry.submenu!}
                  anchorRect={submenuState.rect}
                  parentOnCloseAll={handleCloseAll}
                  onCloseSubmenu={() => setSubmenuState(null)}
                  reducedMotion={reducedMotion}
                  autoFocusFirst={submenuState.autoFocusFirst}
                />
              </div>
            )}
          </AnimatePresence>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

/**
 * Trigger context menu via long-press on touch devices without interfering
 * with normal scroll or tap gestures.
 */
export function useLongPress(
  onLongPress: (point: { x: number; y: number }) => void,
  delayMs = 420
) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const firedRef = useRef(false);

  const cancel = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startRef.current = null;
  }, []);

  const onTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      firedRef.current = false;
      startRef.current = { x: touch.clientX, y: touch.clientY };
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        firedRef.current = true;
        try {
          navigator.vibrate?.(12);
        } catch {
          // Ignore devices without vibration API
        }
        onLongPress({ x: touch.clientX, y: touch.clientY });
      }, delayMs);
    },
    [delayMs, onLongPress]
  );

  const onTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!startRef.current || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = touch.clientX - startRef.current.x;
      const dy = touch.clientY - startRef.current.y;
      if (Math.hypot(dx, dy) > 10) {
        cancel();
      }
    },
    [cancel]
  );

  const onTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      if (firedRef.current) {
        e.preventDefault();
        firedRef.current = false;
      }
      cancel();
    },
    [cancel]
  );

  useEffect(() => cancel, [cancel]);

  return {
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    onTouchCancel: cancel,
  };
}
