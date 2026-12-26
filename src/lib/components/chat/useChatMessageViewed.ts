import { useEffect, type RefObject } from 'react';
import { getVeymuxDesktopBridge } from '../../desktop/nativeBridge';
import { WORKSPACE_VISIBILITY_EVENT } from '../../services/workspaceHost';
import { isKeyboardLayerSource, useKeyboardLayerOpen } from '../../hooks/useKeyboardLayer';
/** Only actual viewport exposure counts. Overscan, preload, and background
 * rendering never acknowledge a message. This is local viewing, not a receipt. */
export function useChatMessageViewed(node: RefObject<HTMLElement>, root: RefObject<HTMLDivElement> | undefined, enabled: boolean, onViewed: () => void) {
  // Portaled previews do not change intersection geometry. Shared layer changes
  // cancel partial exposure and start a fresh interval when the preview closes.
  const keyboardLayerOpen = useKeyboardLayerOpen();
  useEffect(() => {
    const element = node.current, container = root?.current;
    if (!enabled || !element || !container || typeof IntersectionObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined, exposed = false, finished = false;
    const cancel = () => { clearTimeout(timer); timer = undefined; };
    const available = () => !document.hidden && isKeyboardLayerSource(element)
      && (!getVeymuxDesktopBridge() || document.hasFocus());
    const check = () => {
      if (!exposed || !available()) { cancel(); return; }
      if (timer || finished) return;
      timer = setTimeout(() => { timer = undefined; if (exposed && available()) { finished = true; onViewed(); } }, 600);
    };
    const measure = (height: number, intersectionHeight: number, intersecting: boolean) => {
      const required = Math.min(height * .5, container.clientHeight * .5, 160);
      exposed = intersecting && required > 0 && intersectionHeight >= required;
      check();
    };
    const observer = new IntersectionObserver(entries => {
      const entry = entries.find(entry => entry.target === element);
      if (!entry) return;
      measure(entry.boundingClientRect.height, entry.intersectionRect.height, entry.isIntersecting);
    }, { root: container, threshold: [0, 0.02, 0.05, 0.1, 0.15, 0.25, 0.35, 0.5, 0.75, 1] });
    observer.observe(element);
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      const rect = element.getBoundingClientRect(), box = container.getBoundingClientRect();
      const overlap = Math.max(0, Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top));
      const horiz = Math.max(0, Math.min(rect.right, box.right) - Math.max(rect.left, box.left));
      measure(rect.height, overlap, overlap > 0 && horiz > 0);
    });
    resizeObserver?.observe(element);
    resizeObserver?.observe(container);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check); window.addEventListener('blur', cancel);
    window.addEventListener(WORKSPACE_VISIBILITY_EVENT, check);
    return () => {
      cancel(); observer.disconnect(); resizeObserver?.disconnect(); document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check); window.removeEventListener('blur', cancel);
      window.removeEventListener(WORKSPACE_VISIBILITY_EVENT, check);
    };
  }, [node, root, enabled, onViewed, keyboardLayerOpen]);
}
