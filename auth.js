export const SESSION_KEY = 'gdg-aastmt-hub:auth-session-v1';
export const BROADCAST_CHANNEL = 'gdg-aastmt-hub-auth';

const LEGACY_SESSION_KEYS = [
  'gdg-stamp-tracker:auth',
  'gdg-attendance-tracker:auth',
];

const ALLOWED_GITHUB_PAGES_ORIGIN = 'https://mazenhero.github.io';
const ALLOWED_GITHUB_PAGES_PREFIXES = [
  '/gdg-aastmt-hub',
  '/gdg-stamp-tracker',
  '/gdg-attendance-tracker',
];

export class HubAuthError extends Error {
  constructor(message, { status = 0, code = null, data = null, network = false, auth = false } = {}) {
    super(message);
    this.name = 'HubAuthError';
    Object.assign(this, { status, code, data, network, auth });
  }
}

function isAllowedGithubPagesPath(pathname) {
  return ALLOWED_GITHUB_PAGES_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function isLocalhostOrigin(originUrl) {
  return (
    originUrl.protocol === 'http:' &&
    (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1')
  );
}

/**
 * Validates and sanitizes a post-login returnTo URL against the allowlist of
 * GDG Hub, Stamp Tracker, Attendance Tracker, or same-origin localhost dev servers.
 * Strips hashes and access_token / refresh_token query parameters.
 */
export function sanitizeReturnTo(
  rawUrl,
  currentOrigin = 'https://mazenhero.github.io',
  fallbackUrl = 'https://mazenhero.github.io/gdg-aastmt-hub/',
) {
  if (typeof rawUrl !== 'string') return fallbackUrl;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallbackUrl;

  // Reject control characters, protocol-relative URLs, backslashes, and non-http(s) schemes.
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return fallbackUrl;
  if (trimmed.startsWith('//') || trimmed.startsWith('\\\\') || trimmed.includes('\\')) {
    return fallbackUrl;
  }

  const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') return fallbackUrl;
  }

  let baseUrl;
  try {
    baseUrl = new URL(currentOrigin);
  } catch {
    baseUrl = new URL(ALLOWED_GITHUB_PAGES_ORIGIN);
  }

  let parsed;
  try {
    parsed = new URL(trimmed, baseUrl.origin);
  } catch {
    return fallbackUrl;
  }

  if (parsed.username || parsed.password) return fallbackUrl;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallbackUrl;

  const allowedGithub =
    parsed.origin === ALLOWED_GITHUB_PAGES_ORIGIN &&
    isAllowedGithubPagesPath(parsed.pathname);
  const allowedLocal =
    isLocalhostOrigin(baseUrl) &&
    parsed.origin === baseUrl.origin;

  if (!allowedGithub && !allowedLocal) {
    return fallbackUrl;
  }

  parsed.hash = '';
  parsed.searchParams.delete('access_token');
  parsed.searchParams.delete('refresh_token');
  return parsed.toString();
}

function normalizeSessionPayload(data, fallbackUser = null) {
  if (!data || typeof data !== 'object') return null;
  const accessToken = data.access_token || data.token;
  if (typeof accessToken !== 'string' || !accessToken.trim()) return null;

  const expiresIn = Number(data.expires_in);
  const rawExpiresAt = Number(data.expires_at);
  const expiresAt = Number.isFinite(rawExpiresAt) && rawExpiresAt > 0
    ? rawExpiresAt
    : Math.floor(Date.now() / 1000) + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 3600);

  const user = data.user && typeof data.user === 'object'
    ? {
        id: data.user.id ?? fallbackUser?.id ?? null,
        email: data.user.email ?? fallbackUser?.email ?? null,
      }
    : (fallbackUser ?? null);

  return {
    access_token: accessToken,
    refresh_token: typeof data.refresh_token === 'string' && data.refresh_token ? data.refresh_token : null,
    expires_at: expiresAt,
    user,
  };
}

function extractErrorMessage(data, fallback) {
  if (!data || typeof data !== 'object') return fallback;
  if (typeof data.error === 'string' && data.error) return data.error;
  if (data.error && typeof data.error === 'object' && data.error.message) return data.error.message;
  return data.error_description || data.msg || data.message || fallback;
}

export function createHubAuthClient({
  supabaseUrl,
  supabaseKey,
  hubAuthApiUrl,
  storage = globalThis.localStorage,
  fetchImpl = globalThis.fetch?.bind(globalThis),
  broadcastChannelFactory,
  locks,
  windowObj = globalThis.window,
  timeoutMs = 15000,
} = {}) {
  const sbBase = String(supabaseUrl || '').replace(/\/+$/, '');
  const sbKey = String(supabaseKey || '').trim();
  const apiBase = String(hubAuthApiUrl || '').replace(/\/+$/, '');

  const listeners = new Set();
  let refreshingPromise = null;
  let session = readInitialSession();

  function notify() {
    listeners.forEach((fn) => {
      try {
        fn(session);
      } catch {
        // Ignore listener errors
      }
    });
  }

  function safeGetItem(key) {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  function safeSetItem(key, value) {
    try {
      storage?.setItem(key, value);
    } catch {
      // Ignore private-mode / quota errors
    }
  }

  function safeRemoveItem(key) {
    try {
      storage?.removeItem(key);
    } catch {
      // Ignore storage errors
    }
  }

  function readPrimarySession() {
    const raw = safeGetItem(SESSION_KEY);
    if (!raw) return null;
    try {
      return normalizeSessionPayload(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function readInitialSession() {
    const primary = readPrimarySession();
    if (primary) return primary;

    for (const legacyKey of LEGACY_SESSION_KEYS) {
      const raw = safeGetItem(legacyKey);
      if (!raw) continue;
      try {
        const migrated = normalizeSessionPayload(JSON.parse(raw));
        if (migrated) {
          safeSetItem(SESSION_KEY, JSON.stringify(migrated));
          return migrated;
        }
      } catch {
        // Ignore malformed legacy entry
      }
    }
    return null;
  }

  let channel = null;
  try {
    if (typeof broadcastChannelFactory === 'function') {
      channel = broadcastChannelFactory(BROADCAST_CHANNEL);
    } else if (typeof globalThis.BroadcastChannel === 'function') {
      channel = new globalThis.BroadcastChannel(BROADCAST_CHANNEL);
    }
  } catch {
    channel = null;
  }

  function postBroadcast(message) {
    if (!channel || typeof channel.postMessage !== 'function') return;
    try {
      channel.postMessage(message);
    } catch {
      // Ignore closed channel
    }
  }

  function handleBroadcastMessage(event) {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'signout') {
      session = null;
      notify();
      return;
    }
    if (msg.type === 'session') {
      const next = normalizeSessionPayload(msg.session);
      session = next;
      notify();
    }
  }

  if (channel) {
    if (typeof channel.addEventListener === 'function') {
      channel.addEventListener('message', handleBroadcastMessage);
    } else {
      channel.onmessage = handleBroadcastMessage;
    }
  }

  function handleStorageEvent(event) {
    if (!event) return;
    if (event.key !== null && event.key !== SESSION_KEY) return;
    if (event.key === SESSION_KEY && event.newValue) {
      try {
        session = normalizeSessionPayload(JSON.parse(event.newValue));
      } catch {
        session = null;
      }
    } else {
      session = readPrimarySession();
    }
    notify();
  }

  if (windowObj && typeof windowObj.addEventListener === 'function') {
    windowObj.addEventListener('storage', handleStorageEvent);
  }

  function writeSession(next, { broadcast = true } = {}) {
    session = next ? normalizeSessionPayload(next) : null;
    if (session) {
      safeSetItem(SESSION_KEY, JSON.stringify(session));
      if (broadcast) postBroadcast({ type: 'session', session });
    } else {
      safeRemoveItem(SESSION_KEY);
      if (broadcast) postBroadcast({ type: 'signout' });
    }
    notify();
    return session;
  }

  async function requestJson(fullUrl, { method = 'GET', body, token = null, includeApikey = true } = {}) {
    if (typeof fetchImpl !== 'function') {
      throw new HubAuthError('Fetch implementation unavailable.', { network: true });
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    const headers = {};
    if (includeApikey && sbKey) headers.apikey = sbKey;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;

    let res;
    let text = '';
    try {
      res = await fetchImpl(fullUrl, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller?.signal,
        cache: 'no-store',
      });
      text = await res.text();
    } catch {
      throw new HubAuthError('Unable to reach the server. Check your connection and try again.', { network: true });
    } finally {
      if (timer) clearTimeout(timer);
    }

    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (!res.ok) {
      throw new HubAuthError(
        extractErrorMessage(data, `Request failed (${res.status})`),
        {
          status: res.status,
          code: data?.code ?? data?.error_code ?? null,
          data,
          network: res.status >= 500,
          auth: res.status === 401,
        },
      );
    }

    return data;
  }

  async function runRefresh(staleAccessToken = null) {
    const lockManager = locks !== undefined ? locks : globalThis.navigator?.locks;

    const execute = async () => {
      // Re-check storage inside lock in case another tab already refreshed.
      const latest = readPrimarySession();
      if (
        latest &&
        latest.access_token &&
        latest.access_token !== staleAccessToken &&
        latest.expires_at - 60 > Date.now() / 1000
      ) {
        session = latest;
        notify();
        return session;
      }

      const activeSession = latest || session;
      if (!activeSession?.refresh_token) {
        writeSession(null);
        throw new HubAuthError('Session expired. Please sign in again.', { status: 401, auth: true });
      }

      try {
        const data = await requestJson(`${sbBase}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          body: { refresh_token: activeSession.refresh_token },
        });
        const normalized = normalizeSessionPayload(data, activeSession.user);
        if (!normalized) {
          throw new HubAuthError('Session expired. Please sign in again.', { status: 401, auth: true });
        }
        return writeSession(normalized);
      } catch (err) {
        if (!err?.network) {
          writeSession(null);
          throw new HubAuthError('Session expired. Please sign in again.', { status: 401, auth: true });
        }
        throw err;
      }
    };

    if (lockManager && typeof lockManager.request === 'function') {
      return lockManager.request(`${SESSION_KEY}:refresh`, execute);
    }
    return execute();
  }

  async function refreshSession(staleAccessToken = null) {
    if (!refreshingPromise) {
      refreshingPromise = runRefresh(staleAccessToken).finally(() => {
        refreshingPromise = null;
      });
    }
    return refreshingPromise;
  }

  async function getValidAccessToken() {
    if (!session) {
      session = readPrimarySession();
    }
    if (!session?.access_token) {
      throw new HubAuthError('Please sign in.', { status: 401, auth: true });
    }
    if (session.expires_at - 60 < Date.now() / 1000) {
      await refreshSession(session.access_token);
    }
    return session.access_token;
  }

  async function authedRequest(fullUrl, options = {}) {
    const firstToken = await getValidAccessToken();
    try {
      return await requestJson(fullUrl, { ...options, token: firstToken });
    } catch (err) {
      if (err?.status !== 401 || err?.network) throw err;
      await refreshSession(firstToken);
      return requestJson(fullUrl, { ...options, token: session.access_token });
    }
  }

  return {
    get session() {
      return session;
    },

    getSession() {
      return session;
    },

    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    destroy() {
      if (windowObj && typeof windowObj.removeEventListener === 'function') {
        windowObj.removeEventListener('storage', handleStorageEvent);
      }
      if (channel) {
        if (typeof channel.removeEventListener === 'function') {
          channel.removeEventListener('message', handleBroadcastMessage);
        }
        if (typeof channel.close === 'function') {
          try {
            channel.close();
          } catch {
            // Ignore close errors
          }
        }
      }
    },

    async signIn(email, password) {
      const data = await requestJson(`${sbBase}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        body: { email: String(email || '').trim(), password },
      });
      return writeSession(normalizeSessionPayload(data));
    },

    async signOut() {
      const current = session;
      session = null;
      safeRemoveItem(SESSION_KEY);
      for (const legacyKey of LEGACY_SESSION_KEYS) {
        safeRemoveItem(legacyKey);
      }
      postBroadcast({ type: 'signout' });
      notify();

      if (current?.access_token) {
        await requestJson(`${sbBase}/auth/v1/logout`, {
          method: 'POST',
          token: current.access_token,
        }).catch(() => {});
      }
    },

    consumeUrlSession(hash) {
      const rawHash = String(hash || '').replace(/^#/, '');
      if (!rawHash) return { type: null, error: null };

      const params = new URLSearchParams(rawHash);
      const errorDesc = params.get('error_description') || params.get('error');
      if (errorDesc) {
        return { type: params.get('type') || null, error: errorDesc };
      }

      const accessToken = params.get('access_token');
      if (!accessToken) {
        return { type: null, error: null };
      }

      const normalized = normalizeSessionPayload({
        access_token: accessToken,
        refresh_token: params.get('refresh_token'),
        expires_at: Number(params.get('expires_at')) || undefined,
        expires_in: params.get('expires_in'),
      });
      if (normalized) {
        writeSession(normalized);
      }
      return { type: params.get('type') || 'signin', error: null };
    },

    async requestPasswordReset(email, redirectTo) {
      const payload = { email: String(email || '').trim() };
      if (redirectTo) payload.redirect_to = redirectTo;
      await requestJson(`${sbBase}/auth/v1/recover`, {
        method: 'POST',
        body: payload,
      });
    },

    async setPassword(password) {
      const updated = await authedRequest(`${sbBase}/auth/v1/user`, {
        method: 'PUT',
        body: { password },
      });
      if (updated && session && (updated.id || updated.email)) {
        writeSession({
          ...session,
          user: {
            id: updated.id ?? session.user?.id ?? null,
            email: updated.email ?? session.user?.email ?? null,
          },
        });
      }
      return updated;
    },

    async getMe() {
      return authedRequest(`${apiBase}/api/me`, { method: 'GET' });
    },

    async previewInvitation(token) {
      const query = encodeURIComponent(String(token || '').trim());
      return requestJson(`${apiBase}/api/invitations/preview?token=${query}`, {
        method: 'GET',
      });
    },

    async acceptInvitation({ token, invitationId } = {}) {
      const body = {};
      if (token) body.token = token;
      if (invitationId) body.invitationId = invitationId;
      return authedRequest(`${apiBase}/api/invitations/accept`, {
        method: 'POST',
        body,
      });
    },

    async hubOps(path, { method = 'GET', body } = {}) {
      const normalizedPath = String(path || '').startsWith('/') ? path : `/${path}`;
      return authedRequest(`${apiBase}${normalizedPath}`, {
        method,
        body,
      });
    },
  };
}
