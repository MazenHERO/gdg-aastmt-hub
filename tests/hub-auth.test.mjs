import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BROADCAST_CHANNEL,
  SESSION_KEY,
  createHubAuthClient,
  sanitizeReturnTo,
} from '../auth.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    _map: map,
  };
}

function createFakeBroadcastChannelFactory() {
  const channels = [];
  return {
    channels,
    factory(name) {
      assert.equal(name, BROADCAST_CHANNEL);
      const ch = {
        name,
        posted: [],
        listeners: new Set(),
        postMessage(msg) {
          this.posted.push(msg);
          for (const other of channels) {
            if (other !== this) {
              other.listeners.forEach((fn) => fn({ data: msg }));
            }
          }
        },
        addEventListener(type, fn) {
          if (type === 'message') this.listeners.add(fn);
        },
        removeEventListener(type, fn) {
          if (type === 'message') this.listeners.delete(fn);
        },
        close() {
          this.listeners.clear();
        },
      };
      channels.push(ch);
      return ch;
    },
  };
}

const TEST_CONFIG = {
  supabaseUrl: 'https://example.supabase.co',
  supabaseKey: 'sb-anon-key',
  hubAuthApiUrl: 'https://example.supabase.co/functions/v1/hub-auth-api',
};

test('sanitizeReturnTo allows Hub, Stamp Tracker, Attendance Tracker, and same-origin localhost', () => {
  const fallback = 'https://mazenhero.github.io/gdg-aastmt-hub/';

  assert.equal(
    sanitizeReturnTo('https://mazenhero.github.io/gdg-aastmt-hub/playground/', 'https://mazenhero.github.io', fallback),
    'https://mazenhero.github.io/gdg-aastmt-hub/playground/',
  );
  assert.equal(
    sanitizeReturnTo('https://mazenhero.github.io/gdg-stamp-tracker/?session=abc', 'https://mazenhero.github.io', fallback),
    'https://mazenhero.github.io/gdg-stamp-tracker/?session=abc',
  );
  assert.equal(
    sanitizeReturnTo('https://mazenhero.github.io/gdg-attendance-tracker/?track=full-stack', 'https://mazenhero.github.io', fallback),
    'https://mazenhero.github.io/gdg-attendance-tracker/?track=full-stack',
  );
  assert.equal(
    sanitizeReturnTo('/gdg-stamp-tracker/?session=s1', 'https://mazenhero.github.io', fallback),
    'https://mazenhero.github.io/gdg-stamp-tracker/?session=s1',
  );
  assert.equal(
    sanitizeReturnTo('http://localhost:4175/recap/', 'http://localhost:4175', fallback),
    'http://localhost:4175/recap/',
  );
  assert.equal(
    sanitizeReturnTo('http://127.0.0.1:8080/?track=robotics', 'http://127.0.0.1:8080', fallback),
    'http://127.0.0.1:8080/?track=robotics',
  );
});

test('sanitizeReturnTo rejects evil origins, protocols, userinfo, and strips tokens/hashes', () => {
  const fallback = 'https://mazenhero.github.io/gdg-aastmt-hub/';

  const rejected = [
    'https://evil.com/gdg-stamp-tracker/',
    'https://mazenhero.github.io/other-repo/',
    'https://mazenhero.github.io/gdg-aastmt-hub-evil/',
    '//evil.com/gdg-stamp-tracker/',
    '\\\\evil.com\\gdg-stamp-tracker\\',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'https://user:pass@mazenhero.github.io/gdg-stamp-tracker/',
    'http://localhost:4175/gdg-aastmt-hub/',
    'http://localhost:9999/',
  ];

  for (const url of rejected) {
    assert.equal(
      sanitizeReturnTo(url, 'https://mazenhero.github.io', fallback),
      fallback,
      `Expected rejection for ${url}`,
    );
  }

  assert.equal(
    sanitizeReturnTo('http://localhost:9999/', 'http://localhost:4175', fallback),
    fallback,
  );

  assert.equal(
    sanitizeReturnTo(
      'https://mazenhero.github.io/gdg-attendance-tracker/?track=robotics&access_token=secret&refresh_token=rsecret#access_token=frag',
      'https://mazenhero.github.io',
      fallback,
    ),
    'https://mazenhero.github.io/gdg-attendance-tracker/?track=robotics',
  );
});

test('createHubAuthClient signIn stores session and broadcasts across tabs', async () => {
  const storage = createMemoryStorage();
  const bc = createFakeBroadcastChannelFactory();
  const calls = [];

  const client = createHubAuthClient({
    ...TEST_CONFIG,
    storage,
    broadcastChannelFactory: bc.factory,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(
        JSON.stringify({
          access_token: 'tok-1',
          refresh_token: 'ref-1',
          expires_in: 3600,
          user: { id: 'u-1', email: 'staff@gdg.test' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  const session = await client.signIn(' staff@gdg.test ', 'secret-pw');
  assert.equal(session.access_token, 'tok-1');
  assert.equal(session.refresh_token, 'ref-1');
  assert.equal(session.user.email, 'staff@gdg.test');

  const stored = JSON.parse(storage.getItem(SESSION_KEY));
  assert.equal(stored.access_token, 'tok-1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://example.supabase.co/auth/v1/token?grant_type=password');
  assert.equal(bc.channels[0].posted.at(-1).type, 'session');
  client.destroy();
});

test('createHubAuthClient refreshes expired token with navigator.locks on getMe', async () => {
  const expiredSession = {
    access_token: 'old-tok',
    refresh_token: 'old-ref',
    expires_at: Math.floor(Date.now() / 1000) - 30,
    user: { id: 'u-1', email: 'ops@gdg.test' },
  };
  const storage = createMemoryStorage({
    [SESSION_KEY]: JSON.stringify(expiredSession),
  });
  let lockUsed = false;
  const locks = {
    async request(name, fn) {
      assert.equal(name, `${SESSION_KEY}:refresh`);
      lockUsed = true;
      return fn();
    },
  };

  const client = createHubAuthClient({
    ...TEST_CONFIG,
    storage,
    locks,
    fetchImpl: async (url, init) => {
      if (url.endsWith('/auth/v1/token?grant_type=refresh_token')) {
        return new Response(
          JSON.stringify({
            access_token: 'new-tok',
            refresh_token: 'new-ref',
            expires_in: 3600,
            user: { id: 'u-1', email: 'ops@gdg.test' },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/me')) {
        assert.equal(init.headers.Authorization, 'Bearer new-tok');
        return new Response(JSON.stringify({ user_id: 'u-1', is_operations: true }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  const me = await client.getMe();
  assert.equal(lockUsed, true);
  assert.equal(me.is_operations, true);
  assert.equal(client.session.access_token, 'new-tok');
  client.destroy();
});

test('createHubAuthClient signOut clears primary + legacy keys, broadcasts signout, and calls logout', async () => {
  const storage = createMemoryStorage({
    [SESSION_KEY]: JSON.stringify({
      access_token: 'tok-active',
      refresh_token: 'ref-active',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'u-1', email: 'ops@gdg.test' },
    }),
    'gdg-stamp-tracker:auth': JSON.stringify({ access_token: 'legacy-1' }),
    'gdg-attendance-tracker:auth': JSON.stringify({ token: 'legacy-2' }),
  });

  const bc = createFakeBroadcastChannelFactory();
  const logoutCalls = [];

  const client = createHubAuthClient({
    ...TEST_CONFIG,
    storage,
    broadcastChannelFactory: bc.factory,
    fetchImpl: async (url, init) => {
      logoutCalls.push({ url, init });
      return new Response(null, { status: 204 });
    },
  });

  await client.signOut();

  assert.equal(client.session, null);
  assert.equal(storage.getItem(SESSION_KEY), null);
  assert.equal(storage.getItem('gdg-stamp-tracker:auth'), null);
  assert.equal(storage.getItem('gdg-attendance-tracker:auth'), null);
  assert.deepEqual(bc.channels[0].posted.at(-1), { type: 'signout' });
  assert.equal(logoutCalls.length, 1);
  assert.equal(logoutCalls[0].url, 'https://example.supabase.co/auth/v1/logout');
  assert.equal(logoutCalls[0].init.headers.Authorization, 'Bearer tok-active');
  client.destroy();
});

test('createHubAuthClient consumeUrlSession parses tokens and errors', () => {
  const storage = createMemoryStorage();
  const client = createHubAuthClient({
    ...TEST_CONFIG,
    storage,
    fetchImpl: async () => new Response('{}', { status: 200 }),
  });

  const errRes = client.consumeUrlSession('#error=access_denied&error_description=Link+expired');
  assert.equal(errRes.error, 'Link expired');
  assert.equal(client.session, null);

  const okRes = client.consumeUrlSession('#access_token=hash-tok&refresh_token=hash-ref&expires_in=1800&type=invite');
  assert.equal(okRes.type, 'invite');
  assert.equal(okRes.error, null);
  assert.equal(client.session.access_token, 'hash-tok');
  assert.equal(client.session.refresh_token, 'hash-ref');
  client.destroy();
});

test('createHubAuthClient previewInvitation and acceptInvitation work as expected', async () => {
  const storage = createMemoryStorage({
    [SESSION_KEY]: JSON.stringify({
      access_token: 'staff-tok',
      refresh_token: 'staff-ref',
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: 'u-2', email: 'inst@gdg.test' },
    }),
  });

  const requests = [];
  const client = createHubAuthClient({
    ...TEST_CONFIG,
    storage,
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      if (url.includes('/api/invitations/preview?token=inv-123')) {
        assert.equal(init.headers.Authorization, undefined);
        return new Response(
          JSON.stringify({ valid: true, status: 'pending', role: 'instructor', masked_email: 'in***@gdg.test' }),
          { status: 200 },
        );
      }
      if (url.endsWith('/api/invitations/accept')) {
        assert.equal(init.headers.Authorization, 'Bearer staff-tok');
        assert.deepEqual(JSON.parse(init.body), { token: 'inv-123' });
        return new Response(JSON.stringify({ accepted: true }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  const preview = await client.previewInvitation('inv-123');
  assert.equal(preview.valid, true);
  assert.equal(preview.role, 'instructor');

  const accepted = await client.acceptInvitation({ token: 'inv-123' });
  assert.equal(accepted.accepted, true);
  assert.equal(requests.length, 2);
  client.destroy();
});
