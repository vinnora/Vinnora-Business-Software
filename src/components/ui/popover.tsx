'use client';

/**
 * A pop-up panel tied to a trigger button. It is drawn on document.body with position: fixed, so
 * cards and tables with overflow hidden/auto never clip it. It opens below the trigger (above when
 * there is no room), stays inside the screen, follows scrolling, and closes on Escape or a click
 * outside. Focus moves into the panel on open and back to the trigger on close. It takes the app's
 * colours along, and is drawn above a dialog when its trigger is in one.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

const COLOURS = ['--el-primary', '--el-dark', '--el-tint', '--el-gradient'];

export function Popover({
  open,
  onClose,
  anchor,
  align = 'left',
  label,
  role = 'dialog',
  className = '',
  manageFocus = true,
  dismiss = true,
  matchWidth = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** The trigger; the panel is placed against it and focus returns to it. */
  anchor: React.RefObject<HTMLElement | null>;
  /** Line the panel up with the trigger's left or right edge. */
  align?: 'left' | 'right';
  label?: string;
  role?: 'dialog' | 'menu' | 'listbox' | 'none';
  className?: string;
  /** Off for dropdowns whose input keeps focus (search-as-you-type lists). */
  manageFocus?: boolean;
  /** Off when the owner closes it itself (Escape and outside clicks are left alone). */
  dismiss?: boolean;
  /** As wide as the trigger, for the list under a field. */
  matchWidth?: boolean;
  children: React.ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  // Place the panel against the trigger: below, or above when there is no room, kept inside the screen.
  useLayoutEffect(() => {
    if (!open) return;
    if (anchor.current && panel.current) {
      const from = getComputedStyle(anchor.current);
      for (const k of COLOURS) panel.current.style.setProperty(k, from.getPropertyValue(k));
      if (anchor.current.closest('[aria-modal]')) panel.current.style.zIndex = '70';
    }
    const place = () => {
      const a = anchor.current;
      const p = panel.current;
      if (!a || !p) return;
      const r = a.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const m = 8;
      const gap = 4;
      if (matchWidth) p.style.width = `${Math.round(r.width)}px`;
      const w = p.offsetWidth;
      const h = p.offsetHeight;
      const left = Math.max(m, Math.min(align === 'right' ? r.right - w : r.left, vw - w - m));
      let top = r.bottom + gap;
      if (top + h > vh - m) top = r.top - gap - h >= m ? r.top - gap - h : Math.max(m, vh - h - m);
      p.style.left = `${Math.round(left)}px`;
      p.style.top = `${Math.round(top)}px`;
      p.style.maxHeight = `${vh - 2 * m}px`;
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (ro && panel.current) ro.observe(panel.current);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      ro?.disconnect();
    };
  }, [open, anchor, align, matchWidth]);

  // Focus in on open, back to the trigger on close; Escape and outside clicks close.
  useEffect(() => {
    if (!open || (!manageFocus && !dismiss)) return;
    const p = panel.current;
    const a = anchor.current;
    if (manageFocus && p && !p.contains(document.activeElement)) (p.querySelector<HTMLElement>('[autofocus]') ?? p.querySelector<HTMLElement>(FOCUSABLE) ?? p).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        close.current();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (p?.contains(t) || a?.contains(t)) return;
      close.current();
    };
    if (dismiss) {
      document.addEventListener('keydown', onKey);
      document.addEventListener('pointerdown', onDown);
    }
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
      // Only take focus back if it was inside the panel (now gone), not if the user clicked elsewhere.
      const f = document.activeElement;
      if (manageFocus && a && (!f || f === document.body || p?.contains(f))) a.focus();
    };
  }, [open, anchor, manageFocus, dismiss]);

  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div
      ref={panel}
      role={role === 'none' ? undefined : role}
      aria-label={label}
      tabIndex={manageFocus ? -1 : undefined}
      style={{ position: 'fixed', top: 0, left: 0 }}
      className={`z-50 overflow-y-auto rounded-lg border border-line bg-white shadow-lg outline-none ${className}`}
    >
      {children}
    </div>,
    document.body,
  );
}

/**
 * For a modal dialog that is mounted while open: moves focus into it, closes on Escape and gives
 * focus back to whatever had it (usually the button that opened it) when it goes away.
 */
export function useDialogFocus(box: React.RefObject<HTMLElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const el = box.current;
    (el?.querySelector<HTMLElement>('[autofocus]') ?? el?.querySelector<HTMLElement>(FOCUSABLE) ?? el)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        close.current();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (back && document.contains(back)) back.focus();
    };
  }, [box]);
}
