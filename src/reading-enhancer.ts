/**
 * Reading experience enhancer for EdgeEver Liquid Glass:
 * 1. Floating Liquid Glass Outline (minimal tick rail on the right edge that
 *    expands on hover into a scrollable glass heading menu with smooth jump).
 * 2. Reading Progress Shimmer Bar (2px top hairline) & bottom-right glass pill
 *    showing live scroll percentage and estimated reading time.
 *
 * Pure vanilla DOM, zero external dependencies, cleans up completely on dispose.
 */

export interface HeadingItem {
  id: string;
  level: number;
  text: string;
  el: HTMLElement;
}

export interface ReadingMetrics {
  chars: number;
  words: number;
  minutes: number;
}

/**
 * Pure reading-time estimator tuned for mixed Chinese / English notes:
 * ~320 CJK chars/min or ~210 Latin words/min.
 */
export function estimateReadingTime(text: string): ReadingMetrics {
  const trimmed = text.trim();
  if (!trimmed) return { chars: 0, words: 0, minutes: 0 };
  const cjkMatches = trimmed.match(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjk = trimmed.replace(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/g, " ");
  const latinWords = nonCjk.split(/\s+/).filter(Boolean).length;
  const minutes = Math.max(1, Math.ceil(cjkCount / 320 + latinWords / 210));
  return {
    chars: cjkCount + latinWords,
    words: latinWords,
    minutes,
  };
}

export class ReadingEnhancer {
  private readonly doc: Document;
  private outlineEnabled: boolean;
  private progressEnabled: boolean;

  private outlineEl: HTMLElement | null = null;
  private ticksEl: HTMLElement | null = null;
  private menuEl: HTMLElement | null = null;
  private progressBarEl: HTMLElement | null = null;
  private progressPillEl: HTMLElement | null = null;

  private headings: HeadingItem[] = [];
  private scroller: HTMLElement | null = null;
  private mutationObserver: MutationObserver | null = null;
  private refreshTimer = 0;
  private scrollRaf = 0;
  private onScrollBound: () => void;

  constructor(doc: Document, outlineEnabled: boolean, progressEnabled: boolean) {
    this.doc = doc;
    this.outlineEnabled = outlineEnabled;
    this.progressEnabled = progressEnabled;
    this.onScrollBound = () => this.scheduleScrollUpdate();
  }

  start(): void {
    if (typeof window === "undefined") return;
    this.ensureDom();
    this.bindScrollerAndObserve();
    this.refresh();
  }

  update(outlineEnabled: boolean, progressEnabled: boolean): void {
    this.outlineEnabled = outlineEnabled;
    this.progressEnabled = progressEnabled;
    if (typeof window === "undefined") return;
    if (!outlineEnabled && !progressEnabled) {
      this.dispose();
      return;
    }
    this.ensureDom();
    this.bindScrollerAndObserve();
    this.refresh();
  }

  private ensureDom(): void {
    const host = this.doc.body ?? this.doc.documentElement;
    if (this.outlineEnabled && !this.outlineEl?.isConnected) {
      const outline = this.doc.createElement("aside");
      outline.id = "ee-lg-reading-outline";
      outline.className = "ee-lg-outline";
      outline.setAttribute("aria-label", "文章大纲目录");
      outline.hidden = true;

      const ticks = this.doc.createElement("div");
      ticks.className = "ee-lg-outline__ticks";

      const menu = this.doc.createElement("nav");
      menu.className = "ee-lg-outline__menu";

      outline.append(ticks, menu);
      host.appendChild(outline);
      this.outlineEl = outline;
      this.ticksEl = ticks;
      this.menuEl = menu;
    } else if (!this.outlineEnabled && this.outlineEl) {
      this.outlineEl.remove();
      this.outlineEl = null;
      this.ticksEl = null;
      this.menuEl = null;
    }

    if (this.progressEnabled && !this.progressBarEl?.isConnected) {
      const bar = this.doc.createElement("div");
      bar.id = "ee-lg-reading-progress-bar";
      bar.className = "ee-lg-progress-bar";
      bar.setAttribute("aria-hidden", "true");
      host.appendChild(bar);
      this.progressBarEl = bar;
    } else if (!this.progressEnabled && this.progressBarEl) {
      this.progressBarEl.remove();
      this.progressBarEl = null;
    }

    if (this.progressEnabled && !this.progressPillEl?.isConnected) {
      const pill = this.doc.createElement("div");
      pill.id = "ee-lg-reading-progress-pill";
      pill.className = "ee-lg-progress-pill";
      pill.setAttribute("aria-live", "off");
      pill.hidden = true;
      host.appendChild(pill);
      this.progressPillEl = pill;
    } else if (!this.progressEnabled && this.progressPillEl) {
      this.progressPillEl.remove();
      this.progressPillEl = null;
    }
  }

  private findEditorAndScroller(): { editor: HTMLElement | null; scroller: HTMLElement | null } {
    const editorRoot = this.doc.querySelector<HTMLElement>(".edgeever-workspace-editor");
    if (!editorRoot) return { editor: null, scroller: null };
    const sourceScroller = editorRoot.querySelector<HTMLElement>(
      ".edgeever-markdown-source-editor .cm-scroller",
    );
    if (sourceScroller) {
      const sourceContent = sourceScroller.querySelector<HTMLElement>(".cm-content") ?? sourceScroller;
      return { editor: sourceContent, scroller: sourceScroller };
    }
    const prose = editorRoot.querySelector<HTMLElement>(".ProseMirror") ?? editorRoot;
    let node: HTMLElement | null = prose;
    while (node && node !== this.doc.body) {
      const ov =
        typeof window !== "undefined" && typeof window.getComputedStyle === "function"
          ? window.getComputedStyle(node).overflowY
          : "";
      if (ov === "auto" || ov === "scroll") {
        return { editor: prose, scroller: node };
      }
      node = node.parentElement;
    }
    return { editor: prose, scroller: editorRoot };
  }

  private bindScrollerAndObserve(): void {
    const { scroller } = this.findEditorAndScroller();
    if (scroller !== this.scroller) {
      this.scroller?.removeEventListener("scroll", this.onScrollBound);
      this.scroller = scroller;
      this.scroller?.addEventListener("scroll", this.onScrollBound, { passive: true });
    }
    if (!this.mutationObserver && typeof MutationObserver !== "undefined") {
      this.mutationObserver = new MutationObserver(() => {
        if (this.refreshTimer) return;
        this.refreshTimer = window.setTimeout(() => {
          this.refreshTimer = 0;
          this.refresh();
        }, 280);
      });
      this.mutationObserver.observe(this.doc.body ?? this.doc.documentElement, {
        childList: true,
        subtree: true,
      });
    }
  }

  private refresh(): void {
    const { editor, scroller } = this.findEditorAndScroller();
    if (scroller !== this.scroller) {
      this.scroller?.removeEventListener("scroll", this.onScrollBound);
      this.scroller = scroller;
      this.scroller?.addEventListener("scroll", this.onScrollBound, { passive: true });
    }

    if (this.outlineEnabled && this.outlineEl && this.ticksEl && this.menuEl) {
      const nodes = editor
        ? Array.from(editor.querySelectorAll<HTMLElement>("h1, h2, h3, h4"))
        : [];
      this.headings = nodes
        .map((el, idx) => ({
          id: `ee-lg-h-${idx}`,
          level: Number(el.tagName.slice(1)) || 2,
          text: (el.textContent ?? "").trim(),
          el,
        }))
        .filter((h) => h.text.length > 0);

      if (this.headings.length < 2) {
        this.outlineEl.hidden = true;
      } else {
        this.outlineEl.hidden = false;
        this.ticksEl.textContent = "";
        this.menuEl.textContent = "";
        const fragTicks = this.doc.createDocumentFragment();
        const fragMenu = this.doc.createDocumentFragment();
        for (const h of this.headings) {
          const tick = this.doc.createElement("span");
          tick.className = "ee-lg-outline__tick";
          tick.dataset.level = String(h.level);
          fragTicks.appendChild(tick);

          const btn = this.doc.createElement("button");
          btn.type = "button";
          btn.className = "ee-lg-outline__item";
          btn.dataset.level = String(h.level);
          btn.textContent = h.text;
          btn.addEventListener("click", () => {
            h.el.scrollIntoView({ behavior: "smooth", block: "start" });
          });
          fragMenu.appendChild(btn);
        }
        this.ticksEl.appendChild(fragTicks);
        this.menuEl.appendChild(fragMenu);
      }
    }

    this.updateScrollUi(editor);
  }

  private scheduleScrollUpdate(): void {
    if (this.scrollRaf) return;
    this.scrollRaf = requestAnimationFrame(() => {
      this.scrollRaf = 0;
      const { editor } = this.findEditorAndScroller();
      this.updateScrollUi(editor);
    });
  }

  private updateScrollUi(editor: HTMLElement | null): void {
    if (!this.progressEnabled || !this.progressBarEl || !this.progressPillEl) return;
    if (!editor || !this.scroller) {
      this.progressBarEl.style.transform = "scaleX(0)";
      this.progressPillEl.hidden = true;
      return;
    }
    const maxScroll = Math.max(0, this.scroller.scrollHeight - this.scroller.clientHeight);
    const pct =
      maxScroll > 8
        ? Math.max(0, Math.min(100, Math.round((this.scroller.scrollTop / maxScroll) * 100)))
        : 100;
    this.progressBarEl.style.transform = `scaleX(${(pct / 100).toFixed(4)})`;

    const metrics = estimateReadingTime(editor.textContent ?? "");
    if (metrics.chars < 30) {
      this.progressPillEl.hidden = true;
      return;
    }
    this.progressPillEl.hidden = false;
    this.progressPillEl.textContent = `${pct}% · 约 ${metrics.minutes} 分钟`;

    // Highlight active heading inside outline
    if (this.outlineEnabled && this.menuEl && this.headings.length >= 2) {
      const topLine = this.scroller.getBoundingClientRect().top + 80;
      let activeIdx = 0;
      for (let i = 0; i < this.headings.length; i++) {
        if (this.headings[i]!.el.getBoundingClientRect().top <= topLine) {
          activeIdx = i;
        }
      }
      const items = this.menuEl.querySelectorAll<HTMLElement>(".ee-lg-outline__item");
      const ticks = this.ticksEl?.querySelectorAll<HTMLElement>(".ee-lg-outline__tick");
      items.forEach((el, idx) => el.setAttribute("data-active", String(idx === activeIdx)));
      ticks?.forEach((el, idx) => el.setAttribute("data-active", String(idx === activeIdx)));
    }
  }

  dispose(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = 0;
    }
    if (this.scrollRaf) {
      cancelAnimationFrame(this.scrollRaf);
      this.scrollRaf = 0;
    }
    this.mutationObserver?.disconnect();
    this.mutationObserver = null;
    this.scroller?.removeEventListener("scroll", this.onScrollBound);
    this.scroller = null;
    this.headings = [];
    this.outlineEl?.remove();
    this.outlineEl = null;
    this.ticksEl = null;
    this.menuEl = null;
    this.progressBarEl?.remove();
    this.progressBarEl = null;
    this.progressPillEl?.remove();
    this.progressPillEl = null;
  }
}
