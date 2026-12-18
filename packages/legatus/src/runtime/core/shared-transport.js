const ORIGIN = 'https://legatus.quizzman.com';
const KEY = Symbol.for('quizzman.legatus.shared.v1');
const TRANSPORT_VERSION = 3;

/** A private MessagePort connects this document to the first-party broker iframe. */
export class SharedTransport {
  constructor() {
    this._version = TRANSPORT_VERSION;
    this.clients = new Set();
    this.pending = new Map();
    this.nextId = 0;
    this.identity = undefined;
    this.ready = null;
    this.port = null;
    this.frame = null;
    this.disabled = false;
    this._cancelEnsure = null;
    this._reconnectPromise = null;
    this._refreshingAuth = false;
    this.lastConnection = null;
    this._connWaiters = new Set();
    this._lastTick = Date.now();
    this._lastPong = Date.now();
  }

  async ensure() {
    if (typeof MessageChannel === 'undefined') {
      this.disabled = true;
      this.notifyConnection({ status: 'error', connected: false, transport: 'shared-sse', error: 'Shared connection unsupported' });
    }
    if (this.disabled) throw Object.assign(new Error('Shared connection unavailable'), { status: 503 });
    if (this.ready) return this.ready;
    const ready = new Promise((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.hidden = true;
      frame.setAttribute('aria-hidden', 'true');
      frame.setAttribute('title', 'Legatus connection');
      frame.src = `${ORIGIN}/bridge/`;
      frame.referrerPolicy = 'origin';
      this.frame = frame;
      const channel = new MessageChannel();
      const port = channel.port1;
      this.port = port;
      const fail = reason => {
        if (this.frame !== frame || this.disabled) return;
        clearTimeout(timeout);
        this._cancelEnsure = null;
        this.disabled = true;
        port.close();
        frame.remove();
        const error = Object.assign(new Error(reason), { status: 503 });
        for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
        this.pending.clear();
        this._notifyWaiters({ kind: 'reset', error });
        reject(error);
        this.notifyConnection({ status: 'error', connected: false, transport: 'shared-sse', error: reason });
      };
      const timeout = setTimeout(() => fail('Shared connection timed out'), 12000);
      this._cancelEnsure = error => { clearTimeout(timeout); reject(error); };
      port.onmessageerror = () => fail('Shared connection lost');
      port.onmessage = event => {
        if (this.frame !== frame || this.disabled) return;
        const message = event.data;
        if (message?.type === 'ready' && message.protocol === 1) {
          clearTimeout(timeout); this._cancelEnsure = null; resolve();
        } else if (message?.type === 'unavailable') fail(message.reason || 'Shared connection unavailable');
        else this.receive(message);
      };
      port.start();
      frame.addEventListener('load', () => {
        if (this.frame !== frame || this.disabled) return;
        frame.contentWindow?.postMessage({ type: 'legatus:attach', protocol: 1 }, ORIGIN, [channel.port2]);
      }, { once: true });
      frame.addEventListener('error', () => fail('Shared connection blocked'), { once: true });
      document.documentElement.appendChild(frame);
    });
    this.ready = ready;
    ready.catch(() => {});
    return ready;
  }

  _notifyWaiters(event) {
    for (const waiter of [...this._connWaiters]) {
      try { waiter(event); } catch { /* ignore */ }
    }
  }

  _resetBridge(error = new Error('Legatus connection restarted')) {
    const port = this.port;
    const frame = this.frame;
    const cancel = this._cancelEnsure;
    // Invalidate callbacks before detaching: a late error from the old frame
    // must never disable the newly established bridge.
    this.port = null;
    this.frame = null;
    this.ready = null;
    this.disabled = false;
    this.lastConnection = null;
    this._cancelEnsure = null;
    cancel?.(error);
    try { port?.postMessage({ type: 'detach' }); } catch { /* Dead channel. */ }
    port?.close();
    frame?.remove();
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
    this._notifyWaiters({ kind: 'reset', error });
  }

  async reconnect(client) {
    this.clients.add(client);
    if (this._reconnectPromise) return this._reconnectPromise;
    this._reconnectPromise = (async () => {
      this.notifyConnection({ status: 'connecting', connected: false, transport: 'shared-sse', error: null });

      // 1. Refresh expired HttpOnly SSO session cookie before re-attaching so
      //    /api/v1/client-session succeeds without requiring a full page reload.
      try {
        await client.getToken({ forceRefresh: true });
      } catch {
        /* Proceed so broker or direct fallback can surface offline/auth state. */
      }

      // 2. Rebuild only this document's bridge, keeping page state and other tabs.
      this._resetBridge();
      await this.attach(client);
      if (!this.port || this.disabled) {
        throw Object.assign(new Error('Shared connection unavailable'), { status: 503 });
      }
      if (this.lastConnection?.connected) return;

      // 3. Send a single reconnect request and wait until the broker reports a
      //    settled state (live / error / idle / paused) or times out.
      //    Do NOT send auth-changed here: that aborts healthy streams and triggers
      //    a 2s auth throttle in protocol-1 brokers.
      const id = ++this.nextId;
      const visible = typeof document === 'undefined' ? true : !document.hidden;

      await new Promise((resolve) => {
        let settled = false;
        let idleTimer = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(hardTimer);
          clearTimeout(idleTimer);
          this._connWaiters.delete(onSignal);
          resolve();
        };
        const onSignal = (ev) => {
          if (ev.kind === 'reset') {
            finish();
            return;
          }
          if (ev.kind === 'reconnect-result' && ev.message.id === id) {
            finish();
            return;
          }
          if (ev.kind === 'connection') {
            const st = ev.message.status;
            if (ev.message.connected || st === 'live' || st === 'error' || st === 'paused' || st === 'offline') {
              finish();
              return;
            }
            if (st === 'idle') {
              // Older v1 workers may emit state->idle before processing reconnect;
              // wait briefly so a subsequent live status still settles cleanly.
              clearTimeout(idleTimer);
              idleTimer = setTimeout(finish, 1200);
            }
          }
        };
        const hardTimer = setTimeout(() => {
          if (!settled && (!this.lastConnection || this.lastConnection.status === 'connecting')) {
            const errMsg = { status: 'error', connected: false, transport: 'shared-sse', error: 'Connection timed out' };
            this.lastConnection = errMsg;
            this.notifyConnection(errMsg);
          }
          finish();
        }, 10000);
        this._connWaiters.add(onSignal);
        this.port?.postMessage({ type: 'reconnect', id, visible, force: true });
      });
      if (!this.lastConnection?.connected) {
        throw Object.assign(new Error(this.lastConnection?.error || 'Shared reconnect failed'), { status: 503 });
      }
    })().finally(() => {
      this._reconnectPromise = null;
    });
    return this._reconnectPromise;
  }

  state() {
    if (!this.port || this.disabled) return;
    const enabled = [...this.clients].some(client => !client._closed);
    this.port.postMessage({ type: 'state', enabled, visible: typeof document === 'undefined' ? true : !document.hidden });
  }

  attach(client) {
    this.clients.add(client);
    if (!this.lifecycle) {
      this.lifecycle = true;
      const recoverIfNeeded = () => {
        const active = [...this.clients].find(c => !c._closed);
        if (!active) return;
        if (this.disabled || !this.port || !this.lastConnection?.connected) {
          void active.reconnect().catch(() => {});
        } else {
          this.state();
        }
      };
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) { this.state(); return; }
        recoverIfNeeded();
      });
      window.addEventListener('resume', recoverIfNeeded);
      window.addEventListener('pageshow', (e) => {
        if (e?.persisted || this.disabled || !this.port || !this.lastConnection?.connected) {
          recoverIfNeeded();
        } else {
          void this.ensure().then(() => this.state()).catch(() => {});
        }
      });
      window.addEventListener('online', recoverIfNeeded);
      window.addEventListener('qmf:auth-logout', () => this.authChanged(true));
      window.addEventListener('qmf:auth-ready', () => this.authChanged());
      window.addEventListener('idsys:ready', () => this.authChanged());
      window.addEventListener('pagehide', () => {
        this._resetBridge(new Error('Page suspended'));
      });
      this._lastTick = Date.now();
      this._lastPong = Date.now();
      this.ping = setInterval(() => {
        const now = Date.now();
        const jumped = now - this._lastTick > 45000;
        this._lastTick = now;
        const active = [...this.clients].find(c => !c._closed);
        if (jumped && active && !document.hidden) {
          void active.reconnect().catch(() => {});
          return;
        }
        if (!this.disabled && this.port) {
          if (!document.hidden && active && now - this._lastPong > 75000) {
            void active.reconnect().catch(() => {});
            return;
          }
          try { this.port.postMessage({ type: 'ping' }); } catch { /* handled on next cycle */ }
        }
      }, 30000);
    }
    return this.ensure().then(() => this.state());
  }

  authChanged(logout = false) {
    this.port?.postMessage({ type: 'auth-changed', logout });
  }

  notifyConnection(message) {
    for (const client of this.clients) if (!client._closed) client._setConn(message);
  }

  receive(message) {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'result') {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id); clearTimeout(pending.timer);
      if (message.error) pending.reject(Object.assign(new Error(message.error), { status: message.status }));
      else pending.resolve(message.data);
      return;
    }
    if (message.type === 'pong') { this._lastPong = Date.now(); return; }
    if (message.type === 'reconnect-result') {
      if (message.status) {
        const normalized = message.status.connected ? { ...message.status, error: null } : message.status;
        this.lastConnection = normalized;
        this.notifyConnection(normalized);
      }
      this._notifyWaiters({ kind: 'reconnect-result', message });
      return;
    }
    if (message.type === 'auth-required') {
      if (this._refreshingAuth) return;
      const client = [...this.clients].find(client => !client._closed);
      if (client) {
        this._refreshingAuth = true;
        void client.getToken({ forceRefresh: true })
          .then(() => this.authChanged())
          .catch(() => {})
          .finally(() => { this._refreshingAuth = false; });
      }
      return;
    }
    if (message.type === 'connection') {
      const normalized = message.connected ? { ...message, error: null } : message;
      this.lastConnection = normalized;
      this.notifyConnection(normalized);
      this._notifyWaiters({ kind: 'connection', message: normalized });
      return;
    }
    if (message.type === 'identity') {
      if (message.userId !== this.identity) {
        this.identity = message.userId;
        for (const client of this.clients) {
          client.store.setItems([]);
          client.store.set({ unread: 0, error: null });
          client.bus.emit('identity', { userId: message.userId });
        }
      }
      return;
    }
    for (const client of this.clients) {
      if (client._closed) continue;
      if (message.type === 'frame') client._onMessage(message.frame);
      else if (message.type === 'unread') {
        client.store.set({ unread: Number(message.count) || 0 });
        client.bus.emit('unread', message.count);
      } else if (message.type === 'read') {
        if (message.all) client.store.markAllReadLocal();
        else {
          const item = client.store.get().items.find(item => item.receiver_id === message.receiverId);
          if (item && !item.read_at) {
            client.store.markReadLocal(message.receiverId);
            client.store.set({ unread: Math.max(0, client.store.get().unread - 1) });
          }
        }
        client.bus.emit('read-sync', message);
      } else if (message.type === 'resync' && client.store.get().items.length) {
        void client.fetchNotifications({ limit: 20 }).catch(() => {});
      }
    }
  }

  async request(client, path, options) {
    this.clients.add(client);
    await this.attach(client);
    if (!this.port || this.disabled) throw Object.assign(new Error('Shared connection unavailable'), { status: 503 });
    if (this.pending.size >= 16) throw Object.assign(new Error('Too many pending requests'), { status: 429 });
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Object.assign(new Error('Legatus request timed out'), { status: 503 }));
      }, 25000);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.port.postMessage({ type: 'request', id, path, options: { method: options.method || 'GET', body: options.body } });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(Object.assign(new Error(err?.message || 'Shared connection unavailable'), { status: 503 }));
      }
    });
  }
}

export function sharedTransport(endpoint) {
  if (typeof window === 'undefined' || new URL(endpoint).origin !== ORIGIN) return null;
  const previous = window[KEY];
  if (previous && (typeof previous.reconnect !== 'function' || previous._version !== TRANSPORT_VERSION)) {
    // Upgrade the document singleton as well as its clients. Old iframe callbacks
    // retain their original object and must not mutate the replacement transport.
    const clients = [...previous.clients];
    SharedTransport.prototype._resetBridge.call(previous);
    previous.disabled = true;
    clearInterval(previous.ping);
    previous.clients.clear();
    const next = window[KEY] = new SharedTransport();
    next.identity = previous.identity;
    for (const client of clients) { client.shared = next; next.clients.add(client); }
    return next;
  }
  return window[KEY] ||= new SharedTransport();
}
