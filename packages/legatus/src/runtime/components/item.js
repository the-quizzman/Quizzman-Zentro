/**
 * Shared notification row + actor mascot stack (Facebook-style).
 * Actors come from notification.data.actors | people | faces.
 */

import {
  handleNotificationClick,
  openNotificationLink,
  resolveNotificationUrl,
} from "../core/deepLink.js";
import { activityKind, activityLabel } from "../core/activity.js";

import { ACCENTS, ALIASES } from "./quiz-mascot-catalog.js";

const PORTRAITS = "https://ui.quizzman.com/qmf/dist/legatus/1.4.2/mascots";
const CAST = Object.keys(ACCENTS);
const SYSTEM_MASCOTS = { library: "ori_creature", learning: "kai_hero", updates: "qubi_robot", system: "qubi_robot" };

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

function avatarFor(raw, name = "") {
  const key = String(raw || "").trim().toLowerCase().split(":")[0];
  const canonical = Object.hasOwn(ALIASES, key) ? ALIASES[key] : key;
  if (Object.hasOwn(ACCENTS, canonical)) return canonical;
  if (key || !name) return "qubi_robot";
  // Older events contain a name only. Give each name a stable decorative mascot.
  return CAST[nameHash(name) % CAST.length];
}

function nameHash(name) {
  let hash = 0;
  for (const ch of name.toLowerCase()) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return hash;
}

function profileHandle(value) {
  if (typeof value !== "string") return "";
  const handle = value.trim().replace(/^@/, "");
  return /^[a-z0-9_][a-z0-9_.-]{0,63}$/i.test(handle) ? handle.toLowerCase() : "";
}

function portraitHtml(id) {
  return `<img class="lg-portrait" src="${PORTRAITS}/${id}.svg" alt="" width="40" height="40" decoding="async" draggable="false">`;
}

/** Normalized actor metadata. Free-form names never supply a profile handle. */
export function actorsFromItem(it) {
  const data = it?.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return [];
  const raw = data.actors ?? data.people ?? data.faces ?? data.actor ?? data.sender;
  let entries = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const eventType = it.event_type || data.event_type || data.eventType;
  if (!entries.length && eventType === "classroom.assignment.assigned") {
    // Legacy classroom notifications only kept the display name in this prefix.
    const teacher = String(it.body || "").match(/^([^\n:·]{1,100}?) (?:vừa Assign|just assigned)(?=[:\s]|$)/iu)?.[1];
    if (teacher) entries = [teacher];
  }
  if (!entries.length && /^wiki[.]/.test(String(eventType)) && typeof data.moderator_name === "string") {
    entries = [data.moderator_name];
  }

  const out = [];
  const seen = new Set();
  for (const entry of entries) {
    if (entry == null) continue;
    const nickname = typeof entry.nickname === "string" ? entry.nickname.trim() : "";
    const guest = nickname || entry.kind === "nickname" || entry.type === "nickname" || entry.guest === true;
    const username = guest ? "" : profileHandle(entry.username ?? entry.user_name ?? entry.preferred_username);
    const name = (typeof entry === "string" ? entry :
      nickname || [entry.name, entry.displayName, entry.display_name].find(value => typeof value === "string" && value.trim()) || username || "").trim();
    if (!name || name.length > 120) continue;
    const key = (username ? "profile:" + username : "name:" + name.toLowerCase());
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      username,
      state: String(entry.state || ""),
      avatarId: avatarFor(entry.avatarId || entry.avatar_id || entry.mascotId || entry.mascot_id || entry.mascot || entry.species, name),
    });
  }
  return out;
}

function actorMentions(actors) {
  const names = new Map();
  for (const actor of actors) {
    const key = actor.name.toLowerCase();
    const previous = names.get(key);
    // Two actors can share a name. In prose such a mention is not a unique profile.
    names.set(key, previous && previous.username !== actor.username ? { ...actor, username: "" } : actor);
  }
  if (!names.size) return (text) => escapeHtml(text);
  const alternatives = [...names.keys()].sort((a, b) => b.length - a.length)
    .map(name => name.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&")).join("|");
  const pattern = new RegExp("(^|[^\\p{L}\\p{M}\\p{N}_])(" + alternatives + ")(?![\\p{L}\\p{M}\\p{N}_])", "giu");
  return (text) => {
    let output = "";
    let index = 0;
    for (const match of text.matchAll(pattern)) {
      const [full, prefix, label] = match;
      const actor = names.get(label.toLowerCase());
      output += escapeHtml(text.slice(index, match.index) + prefix);
      if (!actor) output += escapeHtml(label);
      else {
        const color = nameHash(actor.username || actor.name) % 8;
        const attrs = `class="lg-actor-name" data-actor-color="${color}"`;
        output += actor.username
          ? `<a ${attrs} href="https://quizzman.com/@${encodeURIComponent(actor.username)}">${escapeHtml(label)}</a>`
          : `<strong ${attrs}>${escapeHtml(label)}</strong>`;
      }
      index = match.index + full.length;
    }
    return output + escapeHtml(text.slice(index));
  };
}

export function legatusLogoHtml() {
  return `<span class="lg-mascot lg-mascot--brand" aria-hidden="true"><img class="lg-portrait lg-portrait--logo" src="https://ui.quizzman.com/qmf/assets/logo/nav/legatus-80.webp?v=20261201-legatus" alt="" width="40" height="40" decoding="async" draggable="false"></span>`;
}

export function mascotHtml(species = "qubi_robot") {
  const id = avatarFor(species);
  return `<span class="lg-mascot" data-mascot="${id}" aria-hidden="true" style="--lg-mascot-soft:${ACCENTS[id]}">${portraitHtml(id)}</span>`;
}

export function facesHtml(actors, { max = 2 } = {}) {
  const list = Array.isArray(actors) ? actors : [];
  if (!list.length) return "";
  const shown = list.slice(0, max);
  const faces = shown.map((actor, index) => {
    const id = avatarFor(actor.avatarId, actor.name);
    return `<span class="lg-face" data-mascot="${id}" style="--lg-face-z:${shown.length - index};--lg-face-soft:${ACCENTS[id]}" title="${escapeAttr(actor.name)}">${portraitHtml(id)}</span>`;
  }).join("");
  const extra = list.length - shown.length;
  const more = extra > 0 ? `<span class="lg-face lg-face--more">+${extra}</span>` : "";
  return `<span class="lg-faces" aria-hidden="true">${faces}${more}</span>`;
}

/**
 * Strip raw URLs from body text (shown as an open-link control instead).
 * Preserves paragraph newlines — do not collapse `\n` via `\s`.
 * @param {string} text
 */
export function bodyWithoutUrls(text) {
  return String(text || "")
    .replace(/https?:\/\/[^\s<>"'）】)\]]+/gi, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Long enough that a 2-line clamp likely hides content. */
export function bodyNeedsExpand(text) {
  const s = bodyWithoutUrls(text);
  if (!s) return false;
  if (s.includes("\n")) return true;
  return s.length > 110;
}

/**
 * Render body with paragraph breaks (`\n\n` → blocks, `\n` → <br>).
 * @param {string} text
 * @param {string} [className]
 */
export function formatBodyHtml(text, className = "lg-item-body", actors = []) {
  const clean = bodyWithoutUrls(text);
  if (!clean) return "";
  const formatMentions = actorMentions(actors);
  const paras = clean
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => formatMentions(p).replace(/\n/g, "<br>"));
  if (!paras.length) return "";
  if (paras.length === 1) {
    return `<div class="${className}">${paras[0]}</div>`;
  }
  return `<div class="${className} ${className}--rich">${paras
    .map((p) => `<p>${p}</p>`)
    .join("")}</div>`;
}

export const OPEN_LINK_SVG = `<svg class="lg-link-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>`;

export function inboxLinkHtml(label) {
  return `<a class="lg-open-legatus" href="https://legatus.quizzman.com/"><span>${escapeHtml(label)}</span>${OPEN_LINK_SVG}</a>`;
}

/** Survives list re-paints triggered by markRead / unread updates. */
const expandedReceivers = new Set();

/**
 * One inbox row HTML (bell + hub).
 * @param {object} it
 * @param {{ relativeTime: (iso:string)=>string, t?: (key:string)=>string }} i18n
 */
export function notificationItemHtml(it, i18n) {
  const actors = actorsFromItem(it);
  const kind = activityKind(it);
  const faces = facesHtml(actors) || (kind === "updates" || kind === "system" ? legatusLogoHtml() : mascotHtml(SYSTEM_MASCOTS[kind]));
  const unread = !it.read_at;
  const url = resolveNotificationUrl(it);
  const bodyText = bodyWithoutUrls(it.body || "");
  const canExpand = bodyNeedsExpand(bodyText);
  const receiverKey = String(it.receiver_id || "");
  const isExpanded = receiverKey && expandedReceivers.has(receiverKey);
  const t = typeof i18n?.t === "function" ? i18n.t.bind(i18n) : (k) => k;
  const openLabel = t("openLink");
  const moreLabel = t(isExpanded ? "readLess" : "readMore");
  const bodyHtml = formatBodyHtml(it.body || "", "lg-item-body", actors);
  const expandHtml = canExpand
    ? `<button class="lg-item-more" type="button" data-action="expand" aria-expanded="${Boolean(isExpanded)}">${escapeHtml(moreLabel)}</button>`
    : "";
  const linkHtml = url
    ? `<a class="lg-item-open" href="${escapeAttr(url)}" data-action="open-link" aria-label="${escapeAttr(openLabel + ": " + it.title)}">${escapeHtml(openLabel)}${OPEN_LINK_SVG}</a>`
    : "";
  const expandedClass = isExpanded ? " lg-item--expanded" : "";
  return `
    <article class="lg-item${url ? " lg-item--link" : ""}${canExpand ? " lg-item--expandable" : ""}${expandedClass}" data-unread="${unread}" data-receiver="${escapeAttr(
    it.receiver_id
  )}" data-title="${escapeAttr(it.title)}"${url ? ` data-has-link="true"` : ""}>
      <span class="lg-dot"></span>
      <div class="lg-item-portrait">${faces}</div>
      <div class="lg-item-copy">
        <div class="lg-item-meta"><span class="lg-item-category">${escapeHtml(t(activityLabel[kind]))}</span><span>${escapeHtml(i18n.relativeTime(it.created_at))}</span></div>
        <p class="lg-item-title"><button type="button" class="lg-item-read">${escapeHtml(it.title)}</button></p>
        ${bodyHtml}
        ${linkHtml || expandHtml ? `<div class="lg-item-actions">${linkHtml}${expandHtml}</div>` : ""}
      </div>
    </article>`;
}

/**
 * Bind expand / open-link / mark-read on a list root.
 * @param {ParentNode} root
 * @param {import('../index.js').LegatusRuntime} runtime
 * @param {{ onActivate?: (receiverId:string)=>void }} [opts]
 */
export function bindNotificationList(root, runtime, opts = {}) {
  if (!root) return;

  root.querySelectorAll(".lg-item[data-receiver]").forEach((el) => {
    const receiverId = el.getAttribute("data-receiver");
    const receiverKey = String(receiverId || "");

    el.querySelectorAll('[data-action="expand"]').forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const expanded = el.classList.toggle("lg-item--expanded");
        btn.textContent = runtime.i18n.t(expanded ? "readLess" : "readMore");
        btn.setAttribute("aria-expanded", String(expanded));
        if (receiverKey) {
          if (expanded) expandedReceivers.add(receiverKey);
          else expandedReceivers.delete(receiverKey);
        }
        // Mark read only — do not navigate / close. Expand state is sticky across re-paint.
        if (expanded && receiverId && runtime?.client?.markRead) {
          runtime.client.markRead(receiverId).catch(() => {});
        }
      });
    });

    el.querySelectorAll('[data-action="open-link"]').forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (openNotificationLink(runtime, null, { receiverId })) {
          e.preventDefault();
          opts.onActivate?.(receiverId);
        }
      });
    });

    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-action], a")) return;
      // Expandable rows: first click expands full message instead of closing panel.
      if (el.classList.contains("lg-item--expandable") && !el.classList.contains("lg-item--expanded")) {
        el.classList.add("lg-item--expanded");
        if (receiverKey) expandedReceivers.add(receiverKey);
        const btn = el.querySelector('[data-action="expand"]');
        if (btn) {
          btn.textContent = runtime.i18n.t("readLess");
          btn.setAttribute("aria-expanded", "true");
        }
        if (receiverId && runtime?.client?.markRead) {
          runtime.client.markRead(receiverId).catch(() => {});
        }
        return;
      }
      if (receiverId) handleNotificationClick(runtime, receiverId);
      opts.onActivate?.(receiverId);
    });

  });
}
