/**
 * Single-clock Optical Scan Reveal Pass.
 * Adapted from MengTo/Skills `project-scan-ui` (`assets/scan.mjs`):
 * - Uses one unified elapsed-second clock for beam intensity, leading reveal edge,
 *   and directional light trail
 * - Guarantees beam intensity and trailing blur settle strictly to zero on the
 *   exact frame reveal reaches 1.0 (no lingering floating bright line)
 * - Respects prefers-reduced-motion: skips sweeping beam and settles immediately
 */

export interface ScanPose {
  beam: number;
  reveal: number;
  alpha: number;
  detail: number;
  finished: boolean;
}

const smoothstep = (v: number, a: number, b: number): number => {
  const x = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return x * x * (3 - 2 * x);
};

/**
 * Single-clock pose curve (0..1.18s):
 * - 0.00 -> 0.16s: beam brightens cleanly at the top edge
 * - 0.12 -> 0.96s: reveal edge travels smoothly top-to-bottom
 * - 0.82 -> 0.96s: beam reaches strictly 0 on the exact frame reveal reaches 1
 */
export function computeScanPose(elapsedSec: number, reducedMotion = false): ScanPose {
  if (reducedMotion || elapsedSec >= 1.05) {
    return { beam: 0, reveal: 1, alpha: 0, detail: 1, finished: true };
  }
  const t = Math.max(0, elapsedSec);
  const reveal = smoothstep(t, 0.10, 0.96);
  const beam = smoothstep(t, 0.0, 0.16) * (1 - smoothstep(t, 0.80, 0.96));
  const detail = smoothstep(t, 0.22, 0.98);
  const alpha = smoothstep(t, 0.0, 0.12) * (1 - smoothstep(t, 0.86, 1.02));
  return { beam, reveal, alpha, detail, finished: false };
}

export class OpticalScanController {
  private readonly doc: Document;
  private overlay: HTMLDivElement | null = null;
  private beamEl: HTMLDivElement | null = null;
  private trailEl: HTMLDivElement | null = null;
  private rafId = 0;
  private startTs = 0;
  private activeRect: { left: number; top: number; width: number; height: number; radius: number } | null = null;
  private enabled: boolean;
  private reducedMotion: boolean;

  constructor(doc: Document, enabled: boolean, reducedMotion: boolean) {
    this.doc = doc;
    this.enabled = enabled;
    this.reducedMotion = reducedMotion;
  }

  update(enabled: boolean, reducedMotion: boolean): void {
    this.enabled = enabled;
    this.reducedMotion = reducedMotion;
    if (!enabled || reducedMotion) this.clear();
  }

  triggerOnElement(el: HTMLElement | null): void {
    if (!this.enabled || this.reducedMotion || !el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 48 || rect.height < 36) return;
    const radius = Number.parseFloat(window.getComputedStyle(el).borderRadius || "24") || 24;
    this.activeRect = {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      radius,
    };
    this.ensureOverlay();
    this.startTs = performance.now();
    this.runLoop();
  }

  private ensureOverlay(): void {
    if (this.overlay?.isConnected) return;
    const overlay = this.doc.createElement("div");
    overlay.id = "edgeever-liquid-glass-scan";
    overlay.setAttribute("aria-hidden", "true");
    overlay.style.cssText =
      "position:fixed;pointer-events:none;z-index:46;overflow:hidden;display:none;";

    const trail = this.doc.createElement("div");
    trail.style.cssText = "position:absolute;left:0;right:0;height:84px;pointer-events:none;";

    const beam = this.doc.createElement("div");
    beam.style.cssText = "position:absolute;left:0;right:0;height:2px;pointer-events:none;";

    overlay.append(trail, beam);
    (this.doc.body ?? this.doc.documentElement).appendChild(overlay);
    this.overlay = overlay;
    this.trailEl = trail;
    this.beamEl = beam;
  }

  private runLoop(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    const step = (now: number) => {
      if (!this.overlay || !this.beamEl || !this.trailEl || !this.activeRect) {
        this.rafId = 0;
        return;
      }
      const elapsed = (now - this.startTs) / 1000;
      const pose = computeScanPose(elapsed, this.reducedMotion);
      if (pose.finished) {
        this.clear();
        return;
      }

      const r = this.activeRect;
      const y = r.height * pose.reveal;
    const isDark = this.doc.documentElement.classList.contains("dark");
    const coreColor = isDark ? "rgba(242, 246, 250, 0.88)" : "rgba(255, 255, 255, 0.94)";
    const glowColor = isDark ? "rgba(215, 224, 232, 0.24)" : "rgba(255, 255, 255, 0.34)";
    const trailMid = isDark ? "rgba(220, 228, 236, 0.08)" : "rgba(255, 255, 255, 0.14)";

      this.overlay.style.display = "block";
      this.overlay.style.left = `${r.left}px`;
      this.overlay.style.top = `${r.top}px`;
      this.overlay.style.width = `${r.width}px`;
      this.overlay.style.height = `${r.height}px`;
      this.overlay.style.borderRadius = `${r.radius}px`;
      this.overlay.style.opacity = pose.alpha.toFixed(3);

      this.beamEl.style.top = `${Math.max(0, y - 1)}px`;
      this.beamEl.style.opacity = pose.beam.toFixed(3);
      this.beamEl.style.background = `linear-gradient(90deg, transparent 0%, ${coreColor} 22%, #FFFFFF 50%, ${coreColor} 78%, transparent 100%)`;
      this.beamEl.style.boxShadow = `0 0 18px ${glowColor}, 0 0 6px ${coreColor}`;

      this.trailEl.style.top = `${y - 84}px`;
      this.trailEl.style.opacity = (pose.beam * 0.9).toFixed(3);
      this.trailEl.style.background = `linear-gradient(180deg, transparent 0%, ${trailMid} 76%, ${glowColor} 100%)`;

      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  clear(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.overlay) this.overlay.style.display = "none";
    this.activeRect = null;
  }

  dispose(): void {
    this.clear();
    this.overlay?.remove();
    this.overlay = null;
    this.beamEl = null;
    this.trailEl = null;
  }
}
