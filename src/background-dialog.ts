/**
 * Dedicated "Import Background" window ("导入背景图片").
 * Lets the user pick or drag-and-drop a local image, paste an image URL,
 * adjust fit (cover/contain) and darkening scrim, preview live, or clear back
 * to a completely clean solid background.
 */

import {
  DEFAULT_CUSTOM_BG,
  compressImageFileToDataUrl,
} from "./background-manager";
import { clamp } from "./optics";
import type { CustomBackgroundConfig, PluginContext } from "./types";

export interface BackgroundDialogDeps {
  context: PluginContext;
  getBackground: () => CustomBackgroundConfig;
  onUpdateBackground: (next: CustomBackgroundConfig) => Promise<void>;
  onPreviewBackground: (next: CustomBackgroundConfig) => void;
}

export function mountBackgroundImportDialog(
  container: HTMLElement,
  deps: BackgroundDialogDeps,
): () => void {
  let state = { ...deps.getBackground() };
  let busy = false;
  let errorMsg = "";

  container.classList.add("ee-lg-bg-dialog-root");
  container.innerHTML = `
    <div class="ee-lg-bg-dialog">
      <header class="ee-lg-inspector__header">
        <div>
          <h2 class="ee-lg-inspector__title">导入背景图片</h2>
          <p class="ee-lg-inspector__subtitle">
            支持本地上传/拖拽图片或粘贴图片链接。未导入时保持干净素底，导入后自动与透明液态玻璃、玻璃雨滴和柔和飘雪联动。
          </p>
        </div>
      </header>

      <div class="ee-lg-dropzone" data-role="dropzone" tabindex="0" role="button" aria-label="点击选择或拖拽本地图片到此区域">
        <input type="file" accept="image/*" class="ee-lg-file-input" data-role="file-input" />
        <div class="ee-lg-dropzone__preview" data-role="preview">
          <img class="ee-lg-dropzone__img" data-role="preview-img" alt="" />
        </div>
        <div class="ee-lg-dropzone__prompt" data-role="prompt">
          <div class="ee-lg-dropzone__title">点击选择本地图片，或将图片拖到这里</div>
          <div class="ee-lg-dropzone__hint">支持 JPG / PNG / WebP / AVIF，自动优化尺寸并本机持久保存</div>
        </div>
      </div>

      <form class="ee-lg-url-form" data-role="url-form">
        <input
          type="url"
          class="ee-lg-url-input"
          data-role="url-input"
          placeholder="或粘贴图片链接（https://...）"
          aria-label="自定义背景图片链接"
        />
        <button type="submit" class="ee-lg-btn-solid" data-role="url-apply">应用链接</button>
      </form>

      <p class="ee-lg-bg-error" data-role="error" hidden></p>

      <div class="ee-lg-inspector__toolbar">
        <div class="ee-lg-control-row">
          <span class="ee-lg-control-label">填充方式</span>
          <div class="ee-lg-seg" role="group" aria-label="背景填充方式">
            <button type="button" class="ee-lg-seg__btn" data-fit="cover">铺满裁切（推荐）</button>
            <button type="button" class="ee-lg-seg__btn" data-fit="contain">完整显示</button>
          </div>
          <button type="button" class="ee-lg-btn-ghost" data-action="clear-bg">清除背景（恢复素底）</button>
        </div>

        <div class="ee-lg-control-row ee-lg-slider-row">
          <label class="ee-lg-control-label" for="ee-lg-dim-range">背景压暗</label>
          <div class="ee-lg-slider-wrap">
            <span class="ee-lg-slider-hint">原图 0%</span>
            <input
              id="ee-lg-dim-range"
              type="range"
              class="ee-lg-slider"
              min="0"
              max="65"
              step="1"
              value="${state.dim}"
              aria-label="背景压暗程度以提升文字可读性"
            />
            <span class="ee-lg-slider-hint">深暗</span>
            <output class="ee-lg-slider-value" data-role="dim-value">${state.dim}%</output>
          </div>
        </div>
      </div>
    </div>
  `;

  const dropzone = container.querySelector<HTMLElement>('[data-role="dropzone"]')!;
  const fileInput = container.querySelector<HTMLInputElement>('[data-role="file-input"]')!;
  const previewEl = container.querySelector<HTMLElement>('[data-role="preview"]')!;
  const previewImg = container.querySelector<HTMLImageElement>('[data-role="preview-img"]')!;
  const promptEl = container.querySelector<HTMLElement>('[data-role="prompt"]')!;
  const urlForm = container.querySelector<HTMLFormElement>('[data-role="url-form"]')!;
  const urlInput = container.querySelector<HTMLInputElement>('[data-role="url-input"]')!;
  const errorEl = container.querySelector<HTMLElement>('[data-role="error"]')!;
  const dimInput = container.querySelector<HTMLInputElement>("#ee-lg-dim-range")!;
  const dimValueEl = container.querySelector<HTMLElement>('[data-role="dim-value"]')!;
  const clearBtn = container.querySelector<HTMLButtonElement>('[data-action="clear-bg"]')!;

  const render = () => {
    errorEl.hidden = !errorMsg;
    errorEl.textContent = errorMsg;

    if (state.src) {
      if (previewImg.getAttribute("src") !== state.src) {
        previewImg.src = state.src;
      }
      previewImg.style.objectFit = state.fit;
      previewEl.classList.add("is-visible");
      promptEl.querySelector(".ee-lg-dropzone__title")!.textContent = state.fileName
        ? `当前背景：${state.fileName}（点击或拖拽可替换）`
        : "已启用自定义背景（点击或拖拽可替换）";
    } else {
      previewImg.removeAttribute("src");
      previewEl.classList.remove("is-visible");
      promptEl.querySelector(".ee-lg-dropzone__title")!.textContent =
        "点击选择本地图片，或将图片拖到这里";
    }

    if (state.src && !state.src.startsWith("data:")) {
      urlInput.value = state.src;
    } else if (!state.src) {
      urlInput.value = "";
    }

    dimInput.value = String(state.dim);
    dimValueEl.textContent = `${state.dim}%`;
    clearBtn.disabled = !state.src || busy;

    container.querySelectorAll<HTMLButtonElement>("[data-fit]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.fit === state.fit));
    });
  };

  const handleFile = async (file: File | null | undefined) => {
    if (!file || busy) return;
    if (!file.type.startsWith("image/")) {
      errorMsg = "请选择图片文件（PNG / JPG / WebP / AVIF 等）。";
      render();
      return;
    }
    busy = true;
    errorMsg = "";
    render();
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      state = { ...state, src: dataUrl, fileName: file.name };
      await deps.onUpdateBackground(state);
      deps.context.ui.showNotice(`已导入背景图片：${file.name}`);
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : "图片导入失败，请换一张图片重试。";
    } finally {
      busy = false;
      render();
    }
  };

  const onDropzoneClick = () => {
    if (!busy) fileInput.click();
  };

  const onDropzoneKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!busy) fileInput.click();
    }
  };

  const onFileChange = () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    void handleFile(file);
  };

  const onDragOver = (e: DragEvent) => {
    e.preventDefault();
    dropzone.classList.add("is-dragover");
  };

  const onDragLeave = () => {
    dropzone.classList.remove("is-dragover");
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dropzone.classList.remove("is-dragover");
    const file = e.dataTransfer?.files?.[0];
    void handleFile(file);
  };

  const probeImageUrl = (url: string, timeoutMs = 8000): Promise<boolean> =>
    new Promise((resolve) => {
      if (typeof Image === "undefined") {
        resolve(true);
        return;
      }
      const probe = new Image();
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        probe.onload = null;
        probe.onerror = null;
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      probe.onload = () => done(true);
      probe.onerror = () => done(false);
      probe.src = url;
    });

  const onUrlSubmit = (e: Event) => {
    e.preventDefault();
    if (busy) return;
    const raw = urlInput.value.trim();
    if (!raw) {
      errorMsg = "请输入有效的 http:// 或 https:// 图片地址。";
      render();
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(raw);
      if (!["http:", "https:"].includes(parsed.protocol)) {
        throw new Error("仅支持 HTTP / HTTPS 图片链接。");
      }
    } catch {
      errorMsg = "链接格式无效，请输入完整的 https:// 图片 URL。";
      render();
      return;
    }
    busy = true;
    errorMsg = "";
    render();
    void (async () => {
      const prev = state;
      try {
        const reachable = await probeImageUrl(parsed.href);
        if (!reachable) {
          errorMsg = "图片无法加载或被防盗链拦截，请更换图片链接或改用本地上传。";
          return;
        }
        const next = { ...state, src: parsed.href, fileName: parsed.hostname };
        await deps.onUpdateBackground(next);
        state = next;
        deps.context.ui.showNotice("已应用自定义背景链接。");
      } catch (err) {
        state = prev;
        errorMsg = err instanceof Error ? err.message : "背景链接保存失败，请重试。";
      } finally {
        busy = false;
        render();
      }
    })();
  };

  const onDimInput = () => {
    const val = clamp(Number(dimInput.value) || 0, 0, 65);
    state = { ...state, dim: val };
    dimValueEl.textContent = `${val}%`;
    deps.onPreviewBackground(state);
  };

  const onDimChange = () => {
    const val = clamp(Number(dimInput.value) || 0, 0, 65);
    state = { ...state, dim: val };
    void deps.onUpdateBackground(state).then(() => render());
  };

  const onContainerClick = (e: Event) => {
    const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>("button");
    if (!btn) return;
    if (btn.dataset.fit === "cover" || btn.dataset.fit === "contain") {
      state = { ...state, fit: btn.dataset.fit };
      void deps.onUpdateBackground(state).then(() => render());
    } else if (btn.dataset.action === "clear-bg") {
      errorMsg = "";
      state = { ...DEFAULT_CUSTOM_BG };
      void deps.onUpdateBackground(state).then(() => {
        deps.context.ui.showNotice("已清除自定义背景，恢复纯净素底。");
        render();
      });
    }
  };

  dropzone.addEventListener("click", onDropzoneClick);
  dropzone.addEventListener("keydown", onDropzoneKeyDown);
  dropzone.addEventListener("dragover", onDragOver);
  dropzone.addEventListener("dragleave", onDragLeave);
  dropzone.addEventListener("drop", onDrop);
  fileInput.addEventListener("change", onFileChange);
  urlForm.addEventListener("submit", onUrlSubmit);
  dimInput.addEventListener("input", onDimInput);
  dimInput.addEventListener("change", onDimChange);
  container.addEventListener("click", onContainerClick);

  render();

  return () => {
    dropzone.removeEventListener("click", onDropzoneClick);
    dropzone.removeEventListener("keydown", onDropzoneKeyDown);
    dropzone.removeEventListener("dragover", onDragOver);
    dropzone.removeEventListener("dragleave", onDragLeave);
    dropzone.removeEventListener("drop", onDrop);
    fileInput.removeEventListener("change", onFileChange);
    urlForm.removeEventListener("submit", onUrlSubmit);
    dimInput.removeEventListener("input", onDimInput);
    dimInput.removeEventListener("change", onDimChange);
    container.removeEventListener("click", onContainerClick);
    container.classList.remove("ee-lg-bg-dialog-root");
  };
}
