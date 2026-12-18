/** Con dấu chữ Q — official Legatus / Quizzman seal icon */
import { applyTheme, ensureQuizFont, watchTheme } from "../core/theme.js";
import { openNotificationLink, resolveNotificationUrl } from "../core/deepLink.js";
import { connectionBarHtml, connectionStatusOf, paintConnection } from "../core/connection-ui.js";
import { InboxView } from "./inbox.js";
import {
  actorsFromItem,
  bodyNeedsExpand,
  formatBodyHtml,
  mascotHtml,
  legatusLogoHtml,
  inboxLinkHtml,
  OPEN_LINK_SVG,
} from "./item.js";

const BELL_SVG = `<img class="lg-bell-logo" src="https://ui.quizzman.com/qmf/assets/logo/nav/legatus-80.webp?v=20261201-legatus" width="24" height="24" alt="" aria-hidden="true" decoding="async" />`;

function isMobile() {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 720px)").matches;
}

/**
 * @param {string} cssText
 * @param {import('../index.js').LegatusRuntime} runtime
 */
export function defineBell(cssText, runtime) {
  if (customElements.get("legatus-bell")) return;

  class LegatusBell extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._open = false;
      this._unsub = null;
      this._unsubLocale = null;
      this._inbox = new InboxView(runtime, () => this._paintLists(runtime.store.get()), () => this.close());
      this._onDoc = (e) => {
        if (!this._open) return;
        const path = e.composedPath();
        if (!path.includes(this)) this.close();
      };
      this._onKey = (e) => {
        if (e.key !== "Escape" || !this._open) return;
        const focused = this.shadowRoot.activeElement;
        this.close();
        if (focused) this.shadowRoot.querySelector(".lg-bell")?.focus();
      };
    }

    connectedCallback() {
      ensureQuizFont();
      this.render();
      this._unsub = runtime.store.subscribe((s) => this.sync(s));
      this._unsubLocale = runtime.bus.on("locale:change", () => {
        this.render();
        this.sync(runtime.store.get());
        if (this._open) this.open();
      });
      this._unsubTheme = watchTheme(() => this._syncTheme());
      runtime.ensureStarted();
      document.addEventListener("pointerdown", this._onDoc);
      document.addEventListener("keydown", this._onKey);
    }

    disconnectedCallback() {
      this._unsub?.();
      this._unsubLocale?.();
      this._unsubTheme?.();
      document.removeEventListener("pointerdown", this._onDoc);
      document.removeEventListener("keydown", this._onKey);
    }

    _syncTheme() {
      const root = this.shadowRoot?.querySelector(".lg-root");
      applyTheme(this, root);
    }

    render() {
      ensureQuizFont();
      const t = runtime.i18n.t.bind(runtime.i18n);
      const label = t("notifications");
      this.shadowRoot.innerHTML = `
        <style>${cssText}</style>
        <div class="lg-root lg-wrap">
          <button class="lg-bell" type="button" part="bell" aria-label="${escapeAttr(label)}" aria-expanded="false" data-conn="idle">
            ${BELL_SVG}
            <span class="lg-badge" hidden part="badge">0</span>
            <span class="lg-conn-pip" aria-hidden="true"></span>
          </button>
          <div class="lg-panel" part="panel" data-open="false" aria-hidden="true" role="dialog" aria-label="${escapeAttr(label)}">
            <div class="lg-panel-head">
              <div class="lg-panel-head-main">
                <h3 class="lg-panel-title lg-title-with-mascot">${legatusLogoHtml()}${escapeHtml(label)}</h3>
                ${connectionBarHtml(t)}
              </div>
              <button class="lg-link" type="button" data-action="read-all">${escapeHtml(t("markAllRead"))}</button>
            </div>
            <div class="lg-list" data-list></div>
            <div class="lg-panel-foot">
              ${inboxLinkHtml(t("viewAll"))}
            </div>
          </div>
          <div class="lg-sheet-backdrop" data-open="false" hidden aria-hidden="true"></div>
          <div class="lg-sheet" data-open="false" hidden aria-hidden="true" role="dialog" aria-label="${escapeAttr(label)}">
            <div class="lg-sheet-handle"></div>
            <div class="lg-panel-head">
              <div class="lg-panel-head-main">
                <h3 class="lg-panel-title lg-title-with-mascot">${legatusLogoHtml()}${escapeHtml(label)}</h3>
                ${connectionBarHtml(t)}
              </div>
              <button class="lg-link" type="button" data-action="read-all">${escapeHtml(t("markAllRead"))}</button>
            </div>
            <div class="lg-list" data-list-mobile></div>
            <div class="lg-panel-foot">
              ${inboxLinkHtml(t("viewAll"))}
            </div>
          </div>
        </div>
      `;
      this._syncTheme();

      const root = this.shadowRoot;
      root.querySelector(".lg-bell").addEventListener("click", () => this.toggle());
      root.querySelector(".lg-sheet-backdrop").addEventListener("click", () => this.close());
      root.querySelectorAll('[data-action="read-all"]').forEach((el) =>
        el.addEventListener("click", () => runtime.client.markAllRead().catch(() => {}))
      );
      const onReconnect = async () => {
        if (this._reconnecting) return;
        this._reconnecting = true;
        try {
          await runtime.client.reconnect();
        } catch {
          /* connection status / store error already updated */
        } finally {
          this._reconnecting = false;
        }
        await Promise.allSettled([
          runtime.client.fetchUnread(),
          runtime.client.fetchNotifications({ limit: 20 }),
        ]);
      };
      root.querySelectorAll('[data-action="reconnect"]').forEach((el) =>
        el.addEventListener("click", () => { void onReconnect(); })
      );
    }

    sync(state) {
      const badge = this.shadowRoot.querySelector(".lg-badge");
      if (!badge) return;
      const n = Number(state.unread || 0);
      if (n > 0) {
        badge.hidden = false;
        badge.textContent = n > 99 ? "99+" : String(n);
      } else {
        badge.hidden = true;
      }
      const status = connectionStatusOf(state);
      const bell = this.shadowRoot.querySelector(".lg-bell");
      if (bell) bell.dataset.conn = status;
      const t = runtime.i18n.t.bind(runtime.i18n);
      this.shadowRoot.querySelectorAll(".lg-panel, .lg-sheet").forEach((el) => {
        paintConnection(el, state, t);
      });
      this._paintLists(state);
    }

    _paintLists(state) {
      const desk = this.shadowRoot.querySelector("[data-list]");
      const mob = this.shadowRoot.querySelector("[data-list-mobile]");
      this._inbox.paint(desk, state);
      this._inbox.paint(mob, state);
    }

    toggle() {
      if (this._open) this.close();
      else this.open();
    }

    async open() {
      this._inbox.reset();
      this._open = true;
      this._syncTheme();
      const mobile = isMobile();
      const bell = this.shadowRoot.querySelector(".lg-bell");
      if (!bell) return;
      bell.setAttribute("aria-expanded", "true");
      if (mobile) {
        const sheet = this.shadowRoot.querySelector(".lg-sheet");
        const backdrop = this.shadowRoot.querySelector(".lg-sheet-backdrop");
        sheet.hidden = false;
        backdrop.hidden = false;
        sheet.dataset.open = "true";
        backdrop.dataset.open = "true";
        sheet.setAttribute("aria-hidden", "false");
        backdrop.setAttribute("aria-hidden", "false");
        this.shadowRoot.querySelector(".lg-panel").dataset.open = "false";
        this.shadowRoot.querySelector(".lg-panel").setAttribute("aria-hidden", "true");
      } else {
        this.shadowRoot.querySelector(".lg-panel").dataset.open = "true";
        this.shadowRoot.querySelector(".lg-panel").setAttribute("aria-hidden", "false");
        this.shadowRoot.querySelector(".lg-sheet").dataset.open = "false";
        this.shadowRoot.querySelector(".lg-sheet-backdrop").dataset.open = "false";
        this.shadowRoot.querySelector(".lg-sheet").hidden = true;
        this.shadowRoot.querySelector(".lg-sheet-backdrop").hidden = true;
        this.shadowRoot.querySelector(".lg-sheet").setAttribute("aria-hidden", "true");
        this.shadowRoot.querySelector(".lg-sheet-backdrop").setAttribute("aria-hidden", "true");
      }
      runtime.store.set({ open: true });
      const connStatus = connectionStatusOf(runtime.store.get());
      const online = typeof navigator === "undefined" || navigator.onLine !== false;
      if (online && connStatus === "error") {
        await runtime.client.reconnect().catch(() => {});
      } else if (online && (connStatus === "idle" || connStatus === "paused" || connStatus === "offline")) {
        void runtime.client.connect().catch(() => {});
      }
      try {
        await runtime.client.fetchNotifications();
        await runtime.client.fetchUnread();
      } catch {
        /* store has error */
      }
    }

    close() {
      this._open = false;
      this.shadowRoot.querySelector(".lg-bell")?.setAttribute("aria-expanded", "false");
      this.shadowRoot.querySelector(".lg-panel").dataset.open = "false";
      this.shadowRoot.querySelector(".lg-panel").setAttribute("aria-hidden", "true");
      const sheet = this.shadowRoot.querySelector(".lg-sheet");
      const backdrop = this.shadowRoot.querySelector(".lg-sheet-backdrop");
      if (!sheet || !backdrop) return;
      sheet.dataset.open = "false";
      backdrop.dataset.open = "false";
      sheet.setAttribute("aria-hidden", "true");
      backdrop.setAttribute("aria-hidden", "true");
      const hide = () => {
        if (sheet.dataset.open === "false") {
          sheet.hidden = true;
          backdrop.hidden = true;
        }
      };
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        hide();
      } else {
        window.setTimeout(hide, 260);
      }
      runtime.store.set({ open: false });
    }
  }

  customElements.define("legatus-bell", LegatusBell);
}

export function defineToastHost(cssText, runtime) {
  if (customElements.get("legatus-toasts")) return;

  class LegatusToasts extends HTMLElement {
    connectedCallback() {
      ensureQuizFont();
      this.attachShadow({ mode: "open" });
      const placement = this.getAttribute("placement") || "top-right";
      this.shadowRoot.innerHTML = `
        <style>${cssText}</style>
        <div class="lg-root lg-toasts" data-placement="${escapeAttr(placement)}"></div>
      `;
      this._syncTheme();
      this._unsubTheme = watchTheme(() => this._syncTheme());
      this._off = runtime.bus.on("toast", (payload) => this.push(payload));
    }

    disconnectedCallback() {
      this._off?.();
      this._unsubTheme?.();
    }

    _syncTheme() {
      const root = this.shadowRoot?.querySelector(".lg-root");
      applyTheme(this, root);
    }

    push(payload = {}) {
      const host = this.shadowRoot.querySelector(".lg-toasts");
      const el = document.createElement("div");
      el.className = "lg-toast";
      el.dataset.kind = payload.kind || "info";
      el.dataset.expanded = "false";
      const t = runtime.i18n.t.bind(runtime.i18n);
      const item = payload.item || null;
      const rawBody = payload.body || item?.body || "";
      const url = resolveNotificationUrl(item || payload);
      const canExpand = bodyNeedsExpand(rawBody);
      const openLabel = t("openLink");
      const linkHtml = url
        ? `<button class="lg-toast-open" type="button" data-action="open-link">${escapeHtml(openLabel)}${OPEN_LINK_SVG}</button>`
        : "";
      const expandHtml = canExpand
        ? `<button class="lg-toast-more" type="button" data-action="expand">${escapeHtml(t("readMore"))}</button>`
        : "";
      const bodyHtml = formatBodyHtml(rawBody, "lg-toast-body", actorsFromItem(item || payload));
      el.innerHTML = `
        <p class="lg-toast-title">${escapeHtml(payload.title || item?.title || t("notice"))}</p>
        <button type="button" class="lg-toast-dismiss" aria-label="${escapeAttr(t("dismiss"))}">✕</button>
        ${bodyHtml}
        ${linkHtml || expandHtml ? `<div class="lg-toast-actions">${linkHtml}${expandHtml}</div>` : ""}
      `;

      let timer = null;
      const clearTimer = () => {
        if (timer) clearTimeout(timer);
        timer = null;
      };
      const scheduleRemove = (ms) => {
        clearTimer();
        timer = setTimeout(() => el.remove(), ms);
      };

      el.querySelector(".lg-toast-dismiss")?.addEventListener("click", () => {
        clearTimer();
        el.remove();
      });

      el.querySelector('[data-action="expand"]')?.addEventListener("click", () => {
        const expanded = el.dataset.expanded === "true";
        el.dataset.expanded = expanded ? "false" : "true";
        const btn = el.querySelector('[data-action="expand"]');
        if (btn) btn.textContent = t(expanded ? "readMore" : "readLess");
        // Keep open while reading the full message.
        if (!expanded) clearTimer();
        else scheduleRemove(Number(payload.ttl || 8000));
      });

      el.querySelector('[data-action="open-link"]')?.addEventListener("click", () => {
        openNotificationLink(runtime, item || payload, {
          receiverId: item?.receiver_id || payload.receiver_id || null,
        });
        clearTimer();
        el.remove();
      });

      // Pause auto-dismiss while hovering / focusing.
      el.addEventListener("mouseenter", clearTimer);
      el.addEventListener("mouseleave", () => {
        if (el.dataset.expanded !== "true") scheduleRemove(Number(payload.ttl || 8000));
      });

      host.appendChild(el);
      scheduleRemove(Number(payload.ttl || (canExpand ? 10000 : 6500)));
    }
  }

  customElements.define("legatus-toasts", LegatusToasts);
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, "&#39;");
}
