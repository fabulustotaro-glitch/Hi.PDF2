import { useCallback, useLayoutEffect, useRef } from 'react';

export interface VisualViewportRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Returns the currently visible viewport rectangle accounting for
 * mobile visualViewport (browser bars, virtual keyboard, pinch zoom)
 * and layout scrollbar metrics.
 */
export function getVisualViewportRect(): VisualViewportRect {
  const docEl = document.documentElement;
  const layoutWidth = Math.min(window.innerWidth, docEl.clientWidth || window.innerWidth);
  const layoutHeight = Math.min(window.innerHeight, docEl.clientHeight || window.innerHeight);

  const vv = window.visualViewport;
  if (vv && vv.width > 0 && vv.height > 0) {
    const left = Math.max(0, vv.offsetLeft);
    const top = Math.max(0, vv.offsetTop);
    const width = Math.min(layoutWidth, vv.width);
    const height = Math.min(layoutHeight, vv.height);
    return {
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
    };
  }

  return {
    left: 0,
    top: 0,
    right: layoutWidth,
    bottom: layoutHeight,
    width: layoutWidth,
    height: layoutHeight,
  };
}

/**
 * Clamps a floating dropdown/popover horizontally and vertically within the
 * visible viewport bounds, preventing menus from extending past any screen edge
 * on mobile, tablet, and desktop layouts.
 */
export function useViewportClamp<T extends HTMLElement>(isOpen: boolean, margin = 8) {
  const ref = useRef<T>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!isOpen || !el) {
      if (el) {
        el.style.translate = '';
        el.style.maxWidth = '';
        el.style.maxHeight = '';
      }
      return;
    }

    const applyClamp = () => {
      const vv = getVisualViewportRect();
      const maxAllowedWidth = Math.max(160, Math.floor(vv.width - margin * 2));
      const maxAllowedHeight = Math.max(120, Math.floor(vv.height - margin * 2));

      el.style.translate = '';
      el.style.maxWidth = `${maxAllowedWidth}px`;

      const rect = el.getBoundingClientRect();
      let dx = 0;
      let dy = 0;

      if (rect.right > vv.right - margin) {
        dx = vv.right - margin - rect.right;
      }
      if (rect.left + dx < vv.left + margin) {
        dx = vv.left + margin - rect.left;
      }

      if (rect.bottom > vv.bottom - margin) {
        const overflowBottom = rect.bottom - (vv.bottom - margin);
        const spaceAbove = rect.top - (vv.top + margin);
        if (spaceAbove > 0) {
          dy = -Math.min(overflowBottom, spaceAbove);
        }
        const clampedTop = rect.top + dy;
        const availableHeight = Math.max(120, Math.floor(vv.bottom - margin - clampedTop));
        el.style.maxHeight = `${Math.min(maxAllowedHeight, availableHeight)}px`;
      } else {
        const clampedTop = Math.max(vv.top + margin, rect.top);
        const availableHeight = Math.max(120, Math.floor(vv.bottom - margin - clampedTop));
        el.style.maxHeight = `${Math.min(maxAllowedHeight, availableHeight)}px`;
      }

      if (rect.top + dy < vv.top + margin) {
        dy = vv.top + margin - rect.top;
      }

      if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) {
        el.style.translate = `${Math.round(dx)}px ${Math.round(dy)}px`;
      }
    };

    applyClamp();
    const rafId = window.requestAnimationFrame(applyClamp);

    window.addEventListener('resize', applyClamp, { passive: true });
    window.addEventListener('scroll', applyClamp, { capture: true, passive: true });
    window.visualViewport?.addEventListener('resize', applyClamp);
    window.visualViewport?.addEventListener('scroll', applyClamp);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(applyClamp);
      ro.observe(el);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', applyClamp);
      window.removeEventListener('scroll', applyClamp, true);
      window.visualViewport?.removeEventListener('resize', applyClamp);
      window.visualViewport?.removeEventListener('scroll', applyClamp);
      ro?.disconnect();
      el.style.translate = '';
      el.style.maxWidth = '';
      el.style.maxHeight = '';
    };
  }, [isOpen, margin]);

  return ref;
}

export interface AnchoredFloatingMenuOptions {
  align?: 'left' | 'right' | 'center';
  margin?: number;
  gap?: number;
  preferredSide?: 'bottom' | 'top';
  fallbackWidth?: number;
}

/**
 * Anchors a `createPortal(..., document.body)` `position: fixed` menu to a
 * trigger element while clamping strictly inside `visualViewport` bounds on
 * all four sides (left, right, top, bottom) across resize, scroll, and resize-observer events.
 */
export function useAnchoredFloatingMenu<
  TTrigger extends HTMLElement = HTMLElement,
  TMenu extends HTMLElement = HTMLDivElement,
>(isOpen: boolean, options: AnchoredFloatingMenuOptions = {}) {
  const {
    align = 'left',
    margin = 8,
    gap = 6,
    preferredSide = 'bottom',
    fallbackWidth = 264,
  } = options;

  const triggerRef = useRef<TTrigger>(null);
  const menuRef = useRef<TMenu>(null);

  const updatePosition = useCallback(() => {
    const el = menuRef.current;
    const trigger = triggerRef.current;
    if (!el || !trigger) return;

    const vv = getVisualViewportRect();
    const maxAllowedWidth = Math.max(160, Math.floor(vv.width - margin * 2));
    const maxAllowedHeight = Math.max(120, Math.floor(vv.height - margin * 2));

    el.style.maxWidth = `${maxAllowedWidth}px`;
    el.style.maxHeight = '';

    const tRect = trigger.getBoundingClientRect();
    const measuredWidth = el.offsetWidth || fallbackWidth;
    const menuWidth = Math.min(measuredWidth, maxAllowedWidth);
    const naturalHeight = Math.min(maxAllowedHeight, el.scrollHeight || el.offsetHeight || 220);

    let preferredLeft: number;
    if (align === 'right') {
      preferredLeft = tRect.right - menuWidth;
    } else if (align === 'center') {
      preferredLeft = tRect.left + tRect.width / 2 - menuWidth / 2;
    } else {
      preferredLeft = tRect.left;
    }

    const clampedLeft = Math.max(
      vv.left + margin,
      Math.min(vv.right - margin - menuWidth, preferredLeft)
    );

    const spaceBelow = Math.max(0, vv.bottom - margin - (tRect.bottom + gap));
    const spaceAbove = Math.max(0, tRect.top - gap - (vv.top + margin));

    let openUpward = preferredSide === 'top';
    if (preferredSide === 'bottom') {
      openUpward = spaceBelow < naturalHeight && spaceAbove > spaceBelow;
    } else {
      openUpward = !(spaceAbove < naturalHeight && spaceBelow > spaceAbove);
    }

    const availHeight = Math.min(
      maxAllowedHeight,
      Math.max(120, openUpward ? spaceAbove : spaceBelow)
    );
    const renderedHeight = Math.min(naturalHeight, availHeight);

    const top = openUpward
      ? Math.max(vv.top + margin, tRect.top - gap - renderedHeight)
      : Math.max(vv.top + margin, Math.min(vv.bottom - margin - renderedHeight, tRect.bottom + gap));

    el.style.left = `${Math.round(clampedLeft)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.style.maxHeight = `${Math.round(availHeight)}px`;
  }, [align, margin, gap, preferredSide, fallbackWidth]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!isOpen || !el) {
      if (el) {
        el.style.left = '';
        el.style.top = '';
        el.style.maxWidth = '';
        el.style.maxHeight = '';
      }
      return;
    }

    updatePosition();
    const rafId = window.requestAnimationFrame(updatePosition);

    window.addEventListener('resize', updatePosition, { passive: true });
    window.addEventListener('scroll', updatePosition, { capture: true, passive: true });
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updatePosition);
      ro.observe(el);
      if (triggerRef.current) ro.observe(triggerRef.current);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
      ro?.disconnect();
      el.style.left = '';
      el.style.top = '';
      el.style.maxWidth = '';
      el.style.maxHeight = '';
    };
  }, [isOpen, updatePosition]);

  return { triggerRef, menuRef, updatePosition };
}
