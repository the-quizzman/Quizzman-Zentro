/** Shared connection-status chrome for bell + hub (minimal Facebook-style reload control). */

const STATUS_KEY = {
  live: "connLive",
  connecting: "connConnecting",
  reconnecting: "connReconnecting",
  paused: "connPaused",
  offline: "connOffline",
  error: "connError",
  idle: "connPaused",
};

const RELOAD_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';

const CONNECTING_RETRY_DELAY_MS = 4000;
const connectingTimers = new WeakMap();

export function connectionStatusOf(state) {
  if (state?.connectionStatus) return state.connectionStatus;
  return state?.connected ? "live" : "idle";
}

function clearConnectingTimer(host) {
  const existing = connectingTimers.get(host);
  if (existing) {
    clearTimeout(existing);
    connectingTimers.delete(host);
  }
}

export function paintConnection(root, state, t) {
  if (!root) return;
  const status = connectionStatusOf(state);
  const labelEl = root.querySelector("[data-conn-label]");
  const btn = root.querySelector('[data-action="reconnect"]');
  const host = root.querySelector("[data-conn]") || root;
  const prevStatus = host.dataset.status;
  host.dataset.status = status;
  const statusText = t(STATUS_KEY[status] || "connError");
  host.setAttribute("title", statusText);
  if (labelEl) labelEl.textContent = statusText;
  if (!btn) return;
  const retryText = t("reconnect");
  btn.setAttribute("aria-label", retryText);
  btn.setAttribute("title", retryText);

  if (status === "live") {
    clearConnectingTimer(host);
    btn.hidden = true;
    btn.disabled = false;
    btn.classList.remove("is-spinning");
    return;
  }

  if (status === "connecting" || status === "reconnecting") {
    btn.classList.add("is-spinning");
    if (prevStatus !== status) {
      btn.hidden = true;
      btn.disabled = true;
      clearConnectingTimer(host);
      const timer = setTimeout(() => {
        connectingTimers.delete(host);
        if (host.dataset.status === "connecting" || host.dataset.status === "reconnecting") {
          btn.hidden = false;
          btn.disabled = false;
          btn.classList.remove("is-spinning");
        }
      }, CONNECTING_RETRY_DELAY_MS);
      connectingTimers.set(host, timer);
    }
    return;
  }

  clearConnectingTimer(host);
  btn.classList.remove("is-spinning");
  btn.hidden = false;
  btn.disabled = false;
}

export function connectionBarHtml(t) {
  const retryText = escapeHtml(t("reconnect"));
  return `
    <div class="lg-conn" data-conn data-status="idle" title="${escapeHtml(t("connConnecting"))}">
      <span class="lg-conn-dot" aria-hidden="true"></span>
      <span class="lg-conn-label" data-conn-label>${escapeHtml(t("connConnecting"))}</span>
      <button type="button" class="lg-conn-retry" data-action="reconnect" aria-label="${retryText}" title="${retryText}" hidden>${RELOAD_SVG}</button>
    </div>`;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
