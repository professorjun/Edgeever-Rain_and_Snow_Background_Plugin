/**
 * Tactile spring physics & pointer-responsive directional 1px glint.
 * StyleKit Liquid Glass contract:
 * - Press: ~110ms compression to 0.96
 * - Drag: subtle horizontal stretch & vertical compression
 * - Release / Cancel: ~420ms spring settle back to neutral origin
 * - Respects prefers-reduced-motion: reduce (disables elasticity)
 */

import { clamp } from "./optics";

export interface TactileBinding {
  dispose(): void;
}

const INTERACTIVE_ATTR = "data-ee-lg-tactile";

export function attachTactilePhysics(
  root: HTMLElement,
  isReducedMotion: () => boolean,
  isFinePointer: () => boolean,
): TactileBinding {
  let activeEl: HTMLElement | null = null;
  let startX = 0;
  let startY = 0;

  const findGlassTarget = (node: EventTarget | null): HTMLElement | null => {
    if (!(node instanceof Element)) return null;
    return node.closest<HTMLElement>(`[${INTERACTIVE_ATTR}="true"]`);
  };

  const resetActive = () => {
    if (!activeEl) return;
    const target = activeEl;
    activeEl = null;
    target.removeAttribute("data-ee-lg-pressed");
    target.style.removeProperty("--ee-lg-drag-sx");
    target.style.removeProperty("--ee-lg-drag-sy");
    target.style.removeProperty("--ee-lg-drag-tx");
  };

  const onPointerMove = (e: PointerEvent) => {
    if (activeEl && !isReducedMotion()) {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      // Subtle horizontal stretch on horizontal drag; bounded to stay calm.
      const stretchX = 1 + clamp(Math.abs(dx) / 240, 0, 0.045);
      const squashY = 1 - clamp(Math.abs(dx) / 480, 0, 0.025);
      const shiftX = clamp(dx * 0.08, -4, 4);
      activeEl.style.setProperty("--ee-lg-drag-sx", (0.96 * stretchX).toFixed(4));
      activeEl.style.setProperty("--ee-lg-drag-sy", (0.96 * squashY).toFixed(4));
      activeEl.style.setProperty("--ee-lg-drag-tx", `${shiftX.toFixed(2)}px`);
      // Prevent accidental drag jitter on vertical scroll
      if (Math.abs(dy) > 36) resetActive();
      return;
    }

    if (!isFinePointer() || isReducedMotion()) return;
    const hovered = findGlassTarget(e.target);
    if (!hovered) return;
    const rect = hovered.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const relX = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const relY = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    const angle = Math.atan2(relY - 0.5, relX - 0.5) * (180 / Math.PI) + 90;
    hovered.style.setProperty("--ee-lg-glint-x", `${(relX * 100).toFixed(1)}%`);
    hovered.style.setProperty("--ee-lg-glint-y", `${(relY * 100).toFixed(1)}%`);
    hovered.style.setProperty("--ee-lg-glint-angle", `${angle.toFixed(1)}deg`);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || isReducedMotion()) return;
    const target = findGlassTarget(e.target);
    if (!target || target.matches(":disabled, [aria-disabled='true']")) return;
    activeEl = target;
    startX = e.clientX;
    startY = e.clientY;
    target.setAttribute("data-ee-lg-pressed", "true");
  };

  const onPointerEnd = () => resetActive();

  root.addEventListener("pointermove", onPointerMove, { passive: true });
  root.addEventListener("pointerdown", onPointerDown, { passive: true });
  window.addEventListener("pointerup", onPointerEnd, { passive: true });
  window.addEventListener("pointercancel", onPointerEnd, { passive: true });
  window.addEventListener("blur", onPointerEnd, { passive: true });

  return {
    dispose() {
      resetActive();
      root.removeEventListener("pointermove", onPointerMove);
      root.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
      window.removeEventListener("blur", onPointerEnd);
    },
  };
}
