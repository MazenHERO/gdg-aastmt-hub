import { createHubAuthClient, sanitizeReturnTo } from './auth.js';

const THEME_KEY = 'gdg-app-theme';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return String(iso);
  return new Date(ts).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function showToast(message, { error = false } = {}) {
  const region = document.getElementById('hub-toast-region');
  if (!region) return;
  const el = document.createElement('div');
  el.className = `toast${error ? ' error' : ''}`;
  el.textContent = message;
  region.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

async function copyText(value, label = 'Link') {
  try {
    await navigator.clipboard.writeText(value);
    showToast(`${label} copied to clipboard.`);
  } catch {
    showToast(`Copy failed — select and copy the ${label.toLowerCase()} manually.`, { error: true });
  }
}

function initThemeToggle() {
  const btn = document.getElementById('theme-toggle');
  if (!btn) return;

  function applyTheme(theme) {
    const mode = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = mode;
    btn.dataset.mode = mode;
    const nextLabel = mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    btn.setAttribute('aria-label', nextLabel);
    btn.title = nextLabel;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = mode === 'dark' ? '#101827' : '#f6f8fc';
  }

  applyTheme(document.documentElement.dataset.theme || 'light');

  btn.addEventListener('click', () => {
    const current = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Ignore private mode storage errors
    }
    applyTheme(next);
  });
}

function boot() {
  initThemeToggle();

  const config = window.GDG_HUB_CONFIG || {};
  const auth = createHubAuthClient({
    supabaseUrl: config.supabaseUrl,
    supabaseKey: config.supabaseKey,
    hubAuthApiUrl: config.hubAuthApiUrl,
  });

  const searchParams = new URLSearchParams(window.location.search);
  let inviteToken = String(searchParams.get('invite') || '').trim();
  const signinParam = searchParams.get('signin') === '1';
  const acceptInviteParam = searchParams.get('acceptInvite') === '1';
  const rawReturnTo = searchParams.get('returnTo') || '';
  const sanitizedReturnTo = rawReturnTo
    ? sanitizeReturnTo(rawReturnTo, window.location.origin, config.hubUrl || window.location.origin)
    : '';

  const rawHash = window.location.hash || '';
  const hasAuthHashParams = /(access_token|refresh_token|error_description|error)=/.test(rawHash);
  const urlSessionResult = hasAuthHashParams
    ? auth.consumeUrlSession(rawHash)
    : { type: null, error: null };

  if (hasAuthHashParams) {
    history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }

  const state = {
    me: null,
    loadingMe: false,
    meError: null,
    overview: null,
    loadingOverview: false,
    overviewError: null,
    manageOpen: window.location.hash === '#manage-instructors',
    lastInviteResult: null,
    modalMode: 'signin', // 'signin' | 'forgot' | 'set-password'
    modalError: urlSessionResult.error || null,
    modalSuccess: null,
    modalBusy: false,
    hashFlowType: urlSessionResult.type, // 'invite' | 'recovery' | 'signin' | null
    invitePreview: null,
    invitePreviewLoading: false,
    invitePreviewError: null,
  };

  if (state.hashFlowType === 'invite' || state.hashFlowType === 'recovery') {
    state.modalMode = 'set-password';
  }

  const signinBtn = document.getElementById('hub-signin-btn');
  const userControls = document.getElementById('hub-user-controls');
  const userNameEl = document.getElementById('hub-user-name');
  const roleBadgeEl = document.getElementById('hub-role-badge');
  const manageBtn = document.getElementById('open-manage-instructors-btn');
  const signoutBtn = document.getElementById('hub-signout-btn');
  const bannersEl = document.getElementById('hub-status-banners');
  const accessPanelEl = document.getElementById('hub-access-panel');
  const managePanelEl = document.getElementById('manage-instructors-panel');
  const authDialog = document.getElementById('hub-auth-dialog');

  function clearInviteQueryParam() {
    inviteToken = '';
    const nextParams = new URLSearchParams(window.location.search);
    nextParams.delete('invite');
    nextParams.delete('acceptInvite');
    nextParams.delete('signin');
    const qs = nextParams.toString();
    history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
  }

  function maybeRedirectToReturnTo() {
    if (!rawReturnTo || !sanitizedReturnTo) return false;
    window.location.assign(sanitizedReturnTo);
    return true;
  }

  async function loadInvitePreview() {
    if (!inviteToken) return;
    state.invitePreviewLoading = true;
    state.invitePreviewError = null;
    renderModal();
    try {
      const preview = await auth.previewInvitation(inviteToken);
      state.invitePreview = preview;
      if (!preview.valid) {
        state.invitePreviewError = preview.error || `This invitation is ${preview.status || 'no longer valid'}.`;
      }
    } catch (err) {
      state.invitePreview = err?.data || null;
      state.invitePreviewError = err?.message || 'Unable to load invitation details.';
    } finally {
      state.invitePreviewLoading = false;
      renderModal();
    }
  }

  async function loadOverview({ force = false } = {}) {
    if (!state.me?.is_operations) {
      state.overview = null;
      return;
    }
    if (state.loadingOverview && !force) return;
    state.loadingOverview = true;
    state.overviewError = null;
    renderAccessPanel();
    renderManagePanel();
    try {
      state.overview = await auth.hubOps('/api/ops/overview');
    } catch (err) {
      state.overviewError = err?.message || 'Failed to load Operations overview.';
    } finally {
      state.loadingOverview = false;
      renderAccessPanel();
      renderManagePanel();
    }
  }

  let loadMePromise = null;

  async function loadMe() {
    if (!auth.session) {
      state.me = null;
      state.overview = null;
      state.meError = null;
      state.manageOpen = false;
      renderAll();
      return;
    }
    if (loadMePromise) return loadMePromise;

    state.loadingMe = true;
    state.meError = null;
    renderAll();

    loadMePromise = (async () => {
      try {
        state.me = await auth.getMe();
        if (state.me?.is_operations) {
          await loadOverview();
        } else {
          state.overview = null;
          state.manageOpen = false;
        }
      } catch (err) {
        if (err?.auth || err?.status === 401) {
          await auth.signOut();
          state.me = null;
          state.overview = null;
          state.modalError = 'Your session expired. Please sign in again.';
          openAuthModal('signin');
        } else {
          state.meError = err?.message || 'Unable to verify your GDG account permissions.';
        }
      } finally {
        state.loadingMe = false;
        loadMePromise = null;
        renderAll();
      }
    })();

    return loadMePromise;
  }

  function openAuthModal(mode) {
    if (mode) state.modalMode = mode;
    renderModal();
    if (authDialog && !authDialog.open) {
      authDialog.showModal();
    }
  }

  function closeAuthModal() {
    if (authDialog?.open) {
      authDialog.close();
    }
  }

  function renderHeaderAndBanners() {
    const signedIn = Boolean(auth.session);
    if (signinBtn) signinBtn.hidden = signedIn;
    if (userControls) userControls.hidden = !signedIn;

    if (signedIn) {
      const displayName = state.me?.display_name || auth.session.user?.email || 'GDG Member';
      const roleLabel = state.me?.role || 'signed in';
      if (userNameEl) userNameEl.textContent = displayName;
      if (roleBadgeEl) roleBadgeEl.textContent = roleLabel;
      if (manageBtn) {
        manageBtn.hidden = !state.me?.is_operations;
        manageBtn.setAttribute('aria-expanded', String(Boolean(state.manageOpen)));
      }
    }

    if (!bannersEl) return;
    const banners = [];
    if (state.meError) {
      banners.push(`
        <div class="banner danger" role="alert">
          <span>${escapeHtml(state.meError)}</span>
          <div class="banner-actions">
            <button type="button" class="secondary small-btn" data-action="retry-me">Retry</button>
          </div>
        </div>
      `);
    }
    if (urlSessionResult.error && !authDialog?.open) {
      banners.push(`
        <div class="banner warn" role="alert">
          <span>${escapeHtml(urlSessionResult.error)}</span>
          <div class="banner-actions">
            <button type="button" class="secondary small-btn" data-action="open-signin">Open sign in</button>
          </div>
        </div>
      `);
    }
    bannersEl.innerHTML = banners.join('');
  }

  function renderAccessPanel() {
    if (!accessPanelEl) return;
    if (!auth.session || !state.me) {
      accessPanelEl.hidden = true;
      accessPanelEl.innerHTML = '';
      return;
    }

    const me = state.me;
    const stampBase = config.stampTrackerUrl || 'https://mazenhero.github.io/gdg-stamp-tracker/';
    const attendanceBase = config.attendanceTrackerUrl || 'https://mazenhero.github.io/gdg-attendance-tracker/';

    const pendingInvites = Array.isArray(me.pending_invitations) ? me.pending_invitations : [];
    const pendingHtml = pendingInvites
      .map((inv) => `
        <div class="banner warn">
          <div>
            <strong>Pending ${escapeHtml(inv.role)} invitation</strong>
            <div class="small">
              Tracks: ${(inv.track_slugs || []).length ? escapeHtml(inv.track_slugs.join(', ')) : 'None'}
              · Sessions: ${(inv.session_ids || []).length}
              · Expires ${escapeHtml(formatDateTime(inv.expires_at))}
            </div>
          </div>
          <div class="banner-actions">
            <button type="button" class="primary small-btn" data-accept-pending-id="${escapeHtml(inv.id)}">
              Accept invitation
            </button>
          </div>
        </div>
      `)
      .join('');

    const attendanceTracks = me.is_operations && state.overview?.tracks
      ? state.overview.tracks.filter((t) => t.active !== false)
      : (me.assigned_tracks || []);

    const stampSessions = me.is_operations && state.overview?.sessions
      ? state.overview.sessions.filter((s) => s.status === 'open')
      : (me.assigned_sessions || []);

    const attendanceHtml = me.has_attendance_access
      ? `
        <div class="tool-links">
          <a class="button primary small-btn" href="${escapeHtml(attendanceBase)}">Open Attendance Tracker</a>
          ${attendanceTracks.map((track) => `
            <a class="quick-link" href="${escapeHtml(`${attendanceBase}?track=${encodeURIComponent(track.slug)}`)}">
              ${escapeHtml(track.name || track.slug)}
            </a>
          `).join('')}
        </div>
      `
      : '<p class="tool-disabled-note">No staff access assigned</p>';

    const stampHtml = me.has_stamp_access
      ? `
        <div class="tool-links">
          <a class="button primary small-btn" href="${escapeHtml(stampBase)}">Open Stamp Tracker</a>
          ${stampSessions.map((s) => `
            <a class="quick-link" href="${escapeHtml(`${stampBase}?session=${encodeURIComponent(s.id)}`)}">
              ${escapeHtml(s.title)}${s.session_date ? ` (${escapeHtml(s.session_date)})` : ''}
            </a>
          `).join('')}
        </div>
      `
      : '<p class="tool-disabled-note">No staff access assigned</p>';

    accessPanelEl.hidden = false;
    accessPanelEl.innerHTML = `
      <div class="panel-head">
        <div>
          <h2 id="access-heading">Your Tools &amp; Access</h2>
          <p class="muted small" style="margin:4px 0 0;">
            Signed in as <strong>${escapeHtml(me.display_name)}</strong> (${escapeHtml(me.email)})
            · Role: <span class="role-pill">${escapeHtml(me.role || 'signed in')}</span>
          </p>
        </div>
        ${me.is_operations ? `
          <button type="button" class="secondary small-btn" data-action="toggle-manage">
            ${state.manageOpen ? 'Hide Manage instructors' : 'Manage instructors'}
          </button>
        ` : ''}
      </div>

      ${pendingHtml ? `<div class="stack" style="margin-bottom:14px;">${pendingHtml}</div>` : ''}

      <div class="tools-grid">
        <div class="tool-card">
          <div class="tool-card-head">
            <h3>GDG Playground</h3>
            <span class="badge success">Available</span>
          </div>
          <p class="muted small" style="margin:0;">Run live XP sessions and leaderboards in this browser.</p>
          <div class="tool-links">
            <a class="button secondary small-btn" href="./playground/">Open Playground</a>
          </div>
        </div>

        <div class="tool-card">
          <div class="tool-card-head">
            <h3>GDG Recap Studio</h3>
            <span class="badge success">Available</span>
          </div>
          <p class="muted small" style="margin:0;">Build branded photo collages and social captions.</p>
          <div class="tool-links">
            <a class="button secondary small-btn" href="./recap/">Open Recap Studio</a>
          </div>
        </div>

        <div class="tool-card">
          <div class="tool-card-head">
            <h3>GDG Attendance Tracker</h3>
            <span class="badge ${me.has_attendance_access ? 'success' : ''}">
              ${me.has_attendance_access ? (me.is_operations ? 'All tracks' : `${attendanceTracks.length} track(s)`) : 'Not assigned'}
            </span>
          </div>
          <p class="muted small" style="margin:0;">Track attendance sheets, warnings, and missing marks.</p>
          ${attendanceHtml}
        </div>

        <div class="tool-card">
          <div class="tool-card-head">
            <h3>GDG Stamp Tracker</h3>
            <span class="badge ${me.has_stamp_access ? 'success' : ''}">
              ${me.has_stamp_access ? (me.is_operations ? 'All open sessions' : `${stampSessions.length} session(s)`) : 'Not assigned'}
            </span>
          </div>
          <p class="muted small" style="margin:0;">Award loyalty stamps for assigned open sessions.</p>
          ${stampHtml}
        </div>
      </div>
    `;
  }

  function renderManagePanel() {
    if (!managePanelEl) return;
    if (!auth.session || !state.me?.is_operations || !state.manageOpen) {
      managePanelEl.hidden = true;
      managePanelEl.innerHTML = '';
      return;
    }

    managePanelEl.hidden = false;

    if (state.loadingOverview && !state.overview) {
      managePanelEl.innerHTML = `
        <div class="panel-head">
          <h2 id="manage-instructors-heading">Manage Instructors</h2>
          <button type="button" class="quiet small-btn" data-action="close-manage">Close</button>
        </div>
        <p class="muted">Loading instructors, tracks, sessions, and invitation history...</p>
      `;
      return;
    }

    if (state.overviewError && !state.overview) {
      managePanelEl.innerHTML = `
        <div class="panel-head">
          <h2 id="manage-instructors-heading">Manage Instructors</h2>
          <button type="button" class="quiet small-btn" data-action="close-manage">Close</button>
        </div>
        <div class="banner danger">
          <span>${escapeHtml(state.overviewError)}</span>
          <button type="button" class="secondary small-btn" data-action="refresh-ops">Retry</button>
        </div>
      `;
      return;
    }

    const overview = state.overview || { tracks: [], sessions: [], instructors: [], invitations: [] };
    const activeTracks = (overview.tracks || []).filter((t) => t.active !== false);
    const openSessions = (overview.sessions || []).filter((s) => s.status === 'open');
    const trackNameMap = new Map((overview.tracks || []).map((t) => [t.slug, t.name || t.slug]));
    const sessionTitleMap = new Map((overview.sessions || []).map((s) => [s.id, s.title]));

    const pendingInvites = (overview.invitations || []).filter((i) => i.status === 'pending');
    const pastInvites = (overview.invitations || []).filter((i) => i.status !== 'pending');
    const activeStaff = (overview.instructors || []).filter((i) => i.active);
    const revokedStaff = (overview.instructors || []).filter((i) => !i.active);

    const inviteResultHtml = state.lastInviteResult
      ? `
        <div class="copy-box" role="status">
          <strong>Invitation created for ${escapeHtml(state.lastInviteResult.invitation?.email || '')}</strong>
          <div class="small">
            Delivery: ${escapeHtml(state.lastInviteResult.deliveryMethod || 'link')}
            ${state.lastInviteResult.emailDispatched ? ' · Verification email sent.' : ''}
          </div>
          <label class="field">
            <span class="small">Invite link</span>
            <div class="copy-row">
              <input type="text" readonly value="${escapeHtml(state.lastInviteResult.inviteUrl || '')}">
              <button type="button" class="secondary small-btn" data-copy-value="${escapeHtml(state.lastInviteResult.inviteUrl || '')}" data-copy-label="Invite link">Copy link</button>
            </div>
          </label>
          ${state.lastInviteResult.actionLink ? `
            <label class="field">
              <span class="small">Direct Supabase verification link (email fallback)</span>
              <div class="copy-row">
                <input type="text" readonly value="${escapeHtml(state.lastInviteResult.actionLink)}">
                <button type="button" class="secondary small-btn" data-copy-value="${escapeHtml(state.lastInviteResult.actionLink)}" data-copy-label="Verification link">Copy verification link</button>
              </div>
            </label>
          ` : ''}
        </div>
      `
      : '';

    const pendingInvitesHtml = pendingInvites.length
      ? pendingInvites.map((inv) => {
          const trackNames = (inv.track_slugs || []).map((s) => trackNameMap.get(s) || s);
          const sessionNames = (inv.session_ids || []).map((id) => sessionTitleMap.get(id) || id);
          return `
            <div class="ops-item">
              <div class="ops-item-head">
                <div>
                  <strong>${escapeHtml(inv.display_name)}</strong>
                  <span class="muted small">(${escapeHtml(inv.email)})</span>
                  <span class="badge">${escapeHtml(inv.role)}</span>
                  <div class="small muted" style="margin-top:4px;">
                    Invited by ${escapeHtml(inv.invited_by_name || 'Operations')} · Expires ${escapeHtml(formatDateTime(inv.expires_at))}
                  </div>
                  <div class="small" style="margin-top:4px;">
                    <strong>Tracks:</strong> ${trackNames.length ? escapeHtml(trackNames.join(', ')) : 'None'}
                    · <strong>Sessions:</strong> ${sessionNames.length ? escapeHtml(sessionNames.join(', ')) : 'None'}
                  </div>
                </div>
                <div class="row-wrap">
                  <button type="button" class="secondary small-btn" data-reinvite-id="${escapeHtml(inv.id)}">Re-invite</button>
                  <button type="button" class="danger-btn small-btn" data-revoke-invite-id="${escapeHtml(inv.id)}">Revoke</button>
                </div>
              </div>
            </div>
          `;
        }).join('')
      : '<p class="muted small" style="margin:0;">No pending invitations.</p>';

    const activeStaffHtml = activeStaff.length
      ? activeStaff.map((inst) => {
          const isSelf = inst.user_id === state.me.user_id;
          const assignedTrackSet = new Set((inst.active_tracks || []).map((t) => t.slug));
          const assignedSessionSet = new Set((inst.active_sessions || []).map((s) => s.session_id));

          return `
            <div class="ops-item">
              <div class="ops-item-head">
                <div>
                  <strong>${escapeHtml(inst.display_name)}</strong>
                  <span class="muted small">(${escapeHtml(inst.email)})</span>
                  <span class="badge success">${escapeHtml(inst.role)}</span>
                  ${isSelf ? '<span class="badge">You</span>' : ''}
                  <div class="small muted" style="margin-top:4px;">
                    Granted by ${escapeHtml(inst.granted_by_name || 'System')} on ${escapeHtml(formatDateTime(inst.granted_at))}
                  </div>
                </div>
                <button
                  type="button"
                  class="danger-btn small-btn"
                  data-revoke-staff-id="${escapeHtml(inst.user_id)}"
                  data-revoke-staff-name="${escapeHtml(inst.display_name)}"
                  ${isSelf ? 'disabled title="You cannot revoke your own Operations access."' : ''}
                >
                  Revoke access
                </button>
              </div>

              <div>
                <span class="ops-group-label">Tracks (Attendance Tracker)</span>
                <div class="row-wrap">
                  ${activeTracks.length ? activeTracks.map((t) => `
                    <label class="check-pill">
                      <input
                        type="checkbox"
                        data-toggle-track="${escapeHtml(inst.user_id)}"
                        value="${escapeHtml(t.slug)}"
                        ${assignedTrackSet.has(t.slug) ? 'checked' : ''}
                      >
                      <span>${escapeHtml(t.name)}</span>
                    </label>
                  `).join('') : '<span class="muted small">No active tracks</span>'}
                </div>
              </div>

              <div>
                <span class="ops-group-label">Open Sessions (Stamp Tracker)</span>
                <div class="row-wrap">
                  ${openSessions.length ? openSessions.map((s) => `
                    <label class="check-pill">
                      <input
                        type="checkbox"
                        data-toggle-session="${escapeHtml(inst.user_id)}"
                        value="${escapeHtml(s.id)}"
                        ${assignedSessionSet.has(s.id) ? 'checked' : ''}
                      >
                      <span>${escapeHtml(s.title)}${s.session_date ? ` (${escapeHtml(s.session_date)})` : ''}</span>
                    </label>
                  `).join('') : '<span class="muted small">No open sessions</span>'}
                </div>
              </div>
            </div>
          `;
        }).join('')
      : '<p class="muted small" style="margin:0;">No active staff accounts.</p>';

    const assignmentHistoryItems = (overview.instructors || [])
      .filter((inst) => (inst.revoked_tracks || []).length > 0 || (inst.revoked_sessions || []).length > 0)
      .map((inst) => `
        <div class="ops-item">
          <strong>${escapeHtml(inst.display_name)}</strong>
          <span class="muted small">(${escapeHtml(inst.email)})</span>
          ${(inst.revoked_tracks || []).map((t) => `
            <div class="small muted">
              Track <strong>${escapeHtml(t.name)}</strong> revoked by ${escapeHtml(t.revoked_by_name || 'Operations')} on ${escapeHtml(formatDateTime(t.revoked_at))}
            </div>
          `).join('')}
          ${(inst.revoked_sessions || []).map((s) => `
            <div class="small muted">
              Session <strong>${escapeHtml(s.title)}</strong> revoked by ${escapeHtml(s.revoked_by_name || 'Operations')} on ${escapeHtml(formatDateTime(s.revoked_at))}
            </div>
          `).join('')}
        </div>
      `)
      .join('');

    const revokedStaffHtml = revokedStaff.length
      ? revokedStaff.map((inst) => `
          <div class="ops-item">
            <div class="ops-item-head">
              <div>
                <strong>${escapeHtml(inst.display_name)}</strong>
                <span class="muted small">(${escapeHtml(inst.email)})</span>
                <span class="badge danger">Revoked ${escapeHtml(inst.role)}</span>
                <div class="small muted" style="margin-top:4px;">
                  Revoked by ${escapeHtml(inst.revoked_by_name || 'Operations')} on ${escapeHtml(formatDateTime(inst.revoked_at))}
                </div>
              </div>
              <button
                type="button"
                class="secondary small-btn"
                data-restore-staff-id="${escapeHtml(inst.user_id)}"
              >
                Restore access
              </button>
            </div>
          </div>
        `).join('')
      : '<p class="muted small" style="margin:0;">No revoked staff members.</p>';

    const pastInvitesHtml = pastInvites.length
      ? pastInvites.slice(0, 20).map((inv) => {
          const badgeClass = inv.status === 'accepted' ? 'success' : (inv.status === 'revoked' ? 'danger' : 'warn');
          const auditLine = inv.status === 'accepted'
            ? `Accepted by ${escapeHtml(inv.accepted_by_name || inv.email)} on ${escapeHtml(formatDateTime(inv.accepted_at))}`
            : inv.status === 'revoked'
              ? `Revoked by ${escapeHtml(inv.revoked_by_name || 'Operations')} on ${escapeHtml(formatDateTime(inv.revoked_at))}`
              : `Expired on ${escapeHtml(formatDateTime(inv.expires_at))}`;
          return `
            <div class="ops-item">
              <div class="ops-item-head">
                <div>
                  <strong>${escapeHtml(inv.display_name)}</strong>
                  <span class="muted small">(${escapeHtml(inv.email)})</span>
                  <span class="badge ${badgeClass}">${escapeHtml(inv.status)}</span>
                  <div class="small muted" style="margin-top:4px;">
                    Invited by ${escapeHtml(inv.invited_by_name || 'Operations')} · ${auditLine}
                  </div>
                </div>
                ${inv.status !== 'accepted' ? `
                  <button type="button" class="secondary small-btn" data-reinvite-id="${escapeHtml(inv.id)}">Re-invite</button>
                ` : ''}
              </div>
            </div>
          `;
        }).join('')
      : '<p class="muted small" style="margin:0;">No invitation history yet.</p>';

    managePanelEl.innerHTML = `
      <div class="panel-head">
        <div>
          <h2 id="manage-instructors-heading">Manage Instructors</h2>
          <p class="muted small" style="margin:4px 0 0;">Operations-only staff invitations, track/session assignments, and revocation history.</p>
        </div>
        <div class="row-wrap">
          <button type="button" class="secondary small-btn" data-action="refresh-ops" ${state.loadingOverview ? 'disabled' : ''}>
            ${state.loadingOverview ? 'Refreshing...' : 'Refresh'}
          </button>
          <button type="button" class="quiet small-btn" data-action="close-manage">Close</button>
        </div>
      </div>

      <div class="stack">
        <section class="ops-section" aria-labelledby="ops-invite-heading">
          <h3 id="ops-invite-heading">Invite instructor</h3>
          <form id="ops-invite-form" class="stack">
            <div class="grid-2">
              <label class="field">
                <span>Email</span>
                <input name="email" type="email" required placeholder="instructor@example.com" autocomplete="off">
              </label>
              <label class="field">
                <span>Display name</span>
                <input name="displayName" type="text" required maxlength="80" placeholder="Alex Rivera">
              </label>
              <label class="field">
                <span>Role</span>
                <select name="role">
                  <option value="instructor">Instructor</option>
                  <option value="operations">Operations</option>
                </select>
              </label>
              <label class="field">
                <span>Expires in (hours)</span>
                <input name="expiresInHours" type="number" min="1" max="720" value="72" required>
              </label>
            </div>

            <div>
              <span class="ops-group-label">Tracks (Attendance Tracker)</span>
              <div class="row-wrap">
                ${activeTracks.length ? activeTracks.map((t) => `
                  <label class="check-pill">
                    <input type="checkbox" name="trackSlugs" value="${escapeHtml(t.slug)}">
                    <span>${escapeHtml(t.name)}</span>
                  </label>
                `).join('') : '<span class="muted small">No active tracks available</span>'}
              </div>
            </div>

            <div>
              <span class="ops-group-label">Open Sessions (Stamp Tracker)</span>
              <div class="row-wrap">
                ${openSessions.length ? openSessions.map((s) => `
                  <label class="check-pill">
                    <input type="checkbox" name="sessionIds" value="${escapeHtml(s.id)}">
                    <span>${escapeHtml(s.title)}${s.session_date ? ` (${escapeHtml(s.session_date)})` : ''}</span>
                  </label>
                `).join('') : '<span class="muted small">No open sessions available</span>'}
              </div>
            </div>

            <div class="row-wrap">
              <button type="submit" class="primary">Send invitation</button>
            </div>
          </form>
          ${inviteResultHtml}
        </section>

        <section class="ops-section" aria-labelledby="ops-pending-heading">
          <h3 id="ops-pending-heading">Pending invitations (${pendingInvites.length})</h3>
          <div class="ops-list">${pendingInvitesHtml}</div>
        </section>

        <section class="ops-section" aria-labelledby="ops-active-heading">
          <h3 id="ops-active-heading">Active staff &amp; assignments (${activeStaff.length})</h3>
          <div class="ops-list">${activeStaffHtml}</div>
        </section>

        <section class="ops-section" aria-labelledby="ops-revoked-heading">
          <h3 id="ops-revoked-heading">Revoked access &amp; history</h3>
          <span class="ops-group-label">Revoked staff (${revokedStaff.length})</span>
          <div class="ops-list">${revokedStaffHtml}</div>
          ${assignmentHistoryItems ? `
            <span class="ops-group-label" style="margin-top:8px;">Revoked track &amp; session history</span>
            <div class="ops-list">${assignmentHistoryItems}</div>
          ` : ''}
          <span class="ops-group-label" style="margin-top:8px;">Past invitations (${pastInvites.length})</span>
          <div class="ops-list">${pastInvitesHtml}</div>
        </section>
      </div>
    `;
  }

  function renderInvitePreviewCard() {
    if (!inviteToken) return '';
    if (state.invitePreviewLoading) {
      return `
        <div class="invite-preview-box">
          <strong>Checking invitation...</strong>
          <span class="muted small">Verifying your GDG invitation token.</span>
        </div>
      `;
    }

    const preview = state.invitePreview;
    if (state.invitePreviewError || !preview?.valid) {
      return `
        <div class="banner danger" role="alert">
          <div>
            <strong>Invitation unavailable</strong>
            <div class="small">${escapeHtml(state.invitePreviewError || preview?.error || 'This invitation link is invalid, expired, or revoked.')}</div>
          </div>
        </div>
      `;
    }

    const trackNames = (preview.tracks || []).map((t) => t.name || t.slug);
    const sessionNames = (preview.sessions || []).map((s) => s.title || s.id);

    return `
      <div class="invite-preview-box">
        <div class="row-wrap" style="justify-content:space-between;">
          <strong>Staff Invitation</strong>
          <span class="badge success">${escapeHtml(preview.role)}</span>
        </div>
        <div class="small">
          <div><strong>Invited:</strong> ${escapeHtml(preview.display_name || '')} (${escapeHtml(preview.masked_email || '')})</div>
          <div><strong>Tracks:</strong> ${trackNames.length ? escapeHtml(trackNames.join(', ')) : 'None'}</div>
          <div><strong>Sessions:</strong> ${sessionNames.length ? escapeHtml(sessionNames.join(', ')) : 'None'}</div>
          <div><strong>Expires:</strong> ${escapeHtml(formatDateTime(preview.expires_at))}</div>
        </div>
      </div>
    `;
  }

  function renderModal() {
    if (!authDialog) return;

    const preview = state.invitePreview;
    const validInvite = Boolean(inviteToken && preview?.valid);
    const signedIn = Boolean(auth.session);
    const matchingPending = Boolean(
      validInvite &&
      state.me?.pending_invitations?.some((p) => p.id === preview.invitation_id),
    );
    const emailMismatch = Boolean(signedIn && validInvite && state.me && !matchingPending);

    let title = 'Sign in to GDG Hub';
    if (state.modalMode === 'forgot') title = 'Reset password';
    else if (state.modalMode === 'set-password') {
      title = inviteToken ? 'Set your password & accept invitation' : 'Set a new password';
    } else if (validInvite) {
      title = 'Accept GDG Staff Invitation';
    }

    let bodyHtml = '';

    if (state.modalMode === 'set-password' && signedIn) {
      bodyHtml = `
        <form id="hub-set-password-form" class="stack">
          <p class="muted small" style="margin:0;">Choose a password for your GDG account to finish signing in.</p>
          <label class="field">
            <span>New password</span>
            <input name="password" type="password" required minlength="8" autocomplete="new-password" placeholder="At least 8 characters">
          </label>
          <label class="field">
            <span>Confirm password</span>
            <input name="confirmPassword" type="password" required minlength="8" autocomplete="new-password">
          </label>
          <button type="submit" class="primary" ${state.modalBusy ? 'disabled' : ''}>
            ${inviteToken ? 'Set your password & accept invitation' : 'Save new password'}
          </button>
        </form>
      `;
    } else if (signedIn && validInvite) {
      if (state.loadingMe && !state.me) {
        bodyHtml = '<p class="muted">Checking your signed-in account...</p>';
      } else if (emailMismatch) {
        bodyHtml = `
          <div class="banner warn" role="alert">
            <div>
              <strong>Account email mismatch</strong>
              <div class="small">
                You are signed in as <strong>${escapeHtml(state.me?.email || auth.session.user?.email || 'another account')}</strong>,
                which does not match this invitation (${escapeHtml(preview.masked_email)}).
              </div>
            </div>
          </div>
          <button type="button" class="secondary" data-action="switch-account" ${state.modalBusy ? 'disabled' : ''}>
            Sign out &amp; switch account
          </button>
        `;
      } else if (state.me && !state.me.email_verified) {
        bodyHtml = `
          <div class="banner warn" role="alert">
            <span>Verify your email address before accepting this invitation.</span>
          </div>
        `;
      } else {
        bodyHtml = `
          <p class="muted small" style="margin:0;">
            Signed in as <strong>${escapeHtml(state.me?.email || '')}</strong>. Confirm below to activate your staff access.
          </p>
          <button type="button" class="primary" data-action="accept-url-invite" ${state.modalBusy ? 'disabled' : ''}>
            Accept invitation
          </button>
        `;
      }
    } else if (signedIn && acceptInviteParam && state.me?.pending_invitations?.length) {
      bodyHtml = state.me.pending_invitations.map((inv) => `
        <div class="invite-preview-box">
          <strong>Pending ${escapeHtml(inv.role)} invitation</strong>
          <span class="small">Expires ${escapeHtml(formatDateTime(inv.expires_at))}</span>
          <button type="button" class="primary" data-accept-pending-id="${escapeHtml(inv.id)}" ${state.modalBusy ? 'disabled' : ''}>
            Accept invitation
          </button>
        </div>
      `).join('');
    } else if (state.modalMode === 'forgot') {
      bodyHtml = `
        <form id="hub-forgot-form" class="stack">
          <p class="muted small" style="margin:0;">Enter your email address and we will send a password reset link.</p>
          <label class="field">
            <span>Email</span>
            <input name="email" type="email" required autocomplete="email" placeholder="you@example.com">
          </label>
          <div class="row-wrap">
            <button type="submit" class="primary" ${state.modalBusy ? 'disabled' : ''}>Send reset link</button>
            <button type="button" class="quiet" data-action="mode-signin">Back to sign in</button>
          </div>
        </form>
      `;
    } else {
      const existingPrompt = validInvite && preview.existing_account
        ? `<div class="banner"><span>You already have a GDG account (${escapeHtml(preview.masked_email)}). Sign in below to automatically accept this invitation.</span></div>`
        : (validInvite && preview.existing_account === false
          ? `<p class="muted small" style="margin:0;">New staff account (${escapeHtml(preview.masked_email)}): open the verification link from your email to set your password, or sign in below if you already set one.</p>`
          : '');

      bodyHtml = `
        ${existingPrompt}
        <form id="hub-signin-form" class="stack">
          <label class="field">
            <span>Email</span>
            <input name="email" type="email" required autocomplete="email" placeholder="you@example.com">
          </label>
          <label class="field">
            <span>Password</span>
            <input name="password" type="password" required autocomplete="current-password" placeholder="Enter your password">
          </label>
          <div class="row-wrap" style="justify-content:space-between;">
            <button type="submit" class="primary" ${state.modalBusy ? 'disabled' : ''}>
              ${validInvite ? 'Sign in & accept invitation' : 'Sign in'}
            </button>
            <button type="button" class="quiet small-btn" data-action="mode-forgot">Forgot / Reset password</button>
          </div>
        </form>
      `;
    }

    authDialog.innerHTML = `
      <div class="panel-head" style="margin-bottom:12px;">
        <h2 id="auth-dialog-title" style="margin:0; font-size:1.35rem;">${escapeHtml(title)}</h2>
        <button type="button" class="quiet small-btn" data-action="close-modal">Close</button>
      </div>
      <div class="stack">
        ${renderInvitePreviewCard()}
        ${state.modalError ? `<div class="banner danger" role="alert"><span>${escapeHtml(state.modalError)}</span></div>` : ''}
        ${state.modalSuccess ? `<div class="banner success" role="status"><span>${escapeHtml(state.modalSuccess)}</span></div>` : ''}
        ${bodyHtml}
      </div>
    `;
  }

  function renderAll() {
    renderHeaderAndBanners();
    renderAccessPanel();
    renderManagePanel();
    if (authDialog?.open) {
      renderModal();
    }
  }

  async function acceptInviteAndRefresh({ token = '', invitationId = '' } = {}) {
    await auth.acceptInvitation({ token, invitationId });
    clearInviteQueryParam();
    state.invitePreview = null;
    state.invitePreviewError = null;
    await loadMe();
    showToast('Invitation accepted. Your GDG access is now active.');
    if (!maybeRedirectToReturnTo()) {
      closeAuthModal();
    }
  }

  // Event listeners
  signinBtn?.addEventListener('click', () => {
    state.modalError = null;
    state.modalSuccess = null;
    openAuthModal('signin');
  });

  signoutBtn?.addEventListener('click', async () => {
    await auth.signOut();
    state.me = null;
    state.overview = null;
    state.manageOpen = false;
    state.lastInviteResult = null;
    if (window.location.hash === '#manage-instructors') {
      history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    renderAll();
    showToast('Signed out.');
  });

  manageBtn?.addEventListener('click', async () => {
    state.manageOpen = !state.manageOpen;
    if (state.manageOpen && !state.overview) {
      await loadOverview();
    }
    renderAll();
    if (state.manageOpen) {
      managePanelEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  bannersEl?.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'retry-me') loadMe();
    if (btn.dataset.action === 'open-signin') openAuthModal('signin');
  });

  accessPanelEl?.addEventListener('click', async (event) => {
    const acceptBtn = event.target.closest('button[data-accept-pending-id]');
    if (acceptBtn) {
      acceptBtn.disabled = true;
      try {
        await acceptInviteAndRefresh({ invitationId: acceptBtn.dataset.acceptPendingId });
      } catch (err) {
        acceptBtn.disabled = false;
        showToast(err?.message || 'Unable to accept invitation.', { error: true });
      }
      return;
    }

    const actionBtn = event.target.closest('button[data-action="toggle-manage"]');
    if (actionBtn) {
      state.manageOpen = !state.manageOpen;
      if (state.manageOpen && !state.overview) {
        await loadOverview();
      }
      renderAll();
    }
  });

  managePanelEl?.addEventListener('submit', async (event) => {
    if (event.target.id !== 'ops-invite-form') return;
    event.preventDefault();
    const form = event.target;
    const submitBtn = form.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;

    const formData = new FormData(form);
    const payload = {
      email: String(formData.get('email') || '').trim(),
      displayName: String(formData.get('displayName') || '').trim(),
      role: String(formData.get('role') || 'instructor'),
      trackSlugs: formData.getAll('trackSlugs').map(String),
      sessionIds: formData.getAll('sessionIds').map(String),
      expiresInHours: Number(formData.get('expiresInHours') || 72),
      sendEmail: true,
    };

    try {
      state.lastInviteResult = await auth.hubOps('/api/ops/invitations', {
        method: 'POST',
        body: payload,
      });
      showToast(`Invitation sent to ${payload.email}.`);
      await loadOverview({ force: true });
    } catch (err) {
      showToast(err?.message || 'Failed to send invitation.', { error: true });
    } finally {
      if (submitBtn) submitBtn.disabled = false;
      renderManagePanel();
    }
  });

  managePanelEl?.addEventListener('change', async (event) => {
    const trackCb = event.target.closest('input[data-toggle-track]');
    if (trackCb) {
      const userId = trackCb.dataset.toggleTrack;
      const trackSlug = trackCb.value;
      const assigned = trackCb.checked;
      trackCb.disabled = true;
      try {
        await auth.hubOps(`/api/ops/staff/${encodeURIComponent(userId)}/tracks`, {
          method: 'POST',
          body: { trackSlug, assigned },
        });
        showToast(`${assigned ? 'Assigned' : 'Removed'} track ${trackSlug}.`);
        await loadOverview({ force: true });
        await loadMe();
      } catch (err) {
        trackCb.checked = !assigned;
        showToast(err?.message || 'Failed to update track assignment.', { error: true });
      } finally {
        trackCb.disabled = false;
      }
      return;
    }

    const sessionCb = event.target.closest('input[data-toggle-session]');
    if (sessionCb) {
      const userId = sessionCb.dataset.toggleSession;
      const sessionId = sessionCb.value;
      const assigned = sessionCb.checked;
      sessionCb.disabled = true;
      try {
        await auth.hubOps(`/api/ops/staff/${encodeURIComponent(userId)}/sessions`, {
          method: 'POST',
          body: { sessionId, assigned },
        });
        showToast(`${assigned ? 'Assigned' : 'Removed'} session access.`);
        await loadOverview({ force: true });
        await loadMe();
      } catch (err) {
        sessionCb.checked = !assigned;
        showToast(err?.message || 'Failed to update session assignment.', { error: true });
      } finally {
        sessionCb.disabled = false;
      }
    }
  });

  managePanelEl?.addEventListener('click', async (event) => {
    const copyBtn = event.target.closest('button[data-copy-value]');
    if (copyBtn) {
      await copyText(copyBtn.dataset.copyValue, copyBtn.dataset.copyLabel || 'Link');
      return;
    }

    const actionBtn = event.target.closest('button[data-action]');
    if (actionBtn) {
      if (actionBtn.dataset.action === 'close-manage') {
        state.manageOpen = false;
        if (window.location.hash === '#manage-instructors') {
          history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
        }
        renderAll();
      } else if (actionBtn.dataset.action === 'refresh-ops') {
        await loadOverview({ force: true });
      }
      return;
    }

    const revokeInvBtn = event.target.closest('button[data-revoke-invite-id]');
    if (revokeInvBtn) {
      const id = revokeInvBtn.dataset.revokeInviteId;
      revokeInvBtn.disabled = true;
      try {
        await auth.hubOps(`/api/ops/invitations/${encodeURIComponent(id)}/revoke`, { method: 'POST' });
        showToast('Invitation revoked.');
        await loadOverview({ force: true });
      } catch (err) {
        revokeInvBtn.disabled = false;
        showToast(err?.message || 'Failed to revoke invitation.', { error: true });
      }
      return;
    }

    const reinviteBtn = event.target.closest('button[data-reinvite-id]');
    if (reinviteBtn) {
      const id = reinviteBtn.dataset.reinviteId;
      const inv = (state.overview?.invitations || []).find((i) => i.id === id);
      if (!inv) return;
      reinviteBtn.disabled = true;
      try {
        state.lastInviteResult = await auth.hubOps('/api/ops/invitations', {
          method: 'POST',
          body: {
            email: inv.email,
            displayName: inv.display_name,
            role: inv.role,
            trackSlugs: inv.track_slugs || [],
            sessionIds: inv.session_ids || [],
            expiresInHours: 72,
            sendEmail: true,
          },
        });
        showToast(`Fresh invitation created for ${inv.email}.`);
        await loadOverview({ force: true });
      } catch (err) {
        reinviteBtn.disabled = false;
        showToast(err?.message || 'Failed to re-invite instructor.', { error: true });
      }
      return;
    }

    const revokeStaffBtn = event.target.closest('button[data-revoke-staff-id]');
    if (revokeStaffBtn) {
      const uid = revokeStaffBtn.dataset.revokeStaffId;
      const name = revokeStaffBtn.dataset.revokeStaffName || 'this staff member';
      if (!window.confirm(`Revoke GDG staff access for ${name}? Their track and session assignments will be removed immediately.`)) {
        return;
      }
      revokeStaffBtn.disabled = true;
      try {
        await auth.hubOps(`/api/ops/staff/${encodeURIComponent(uid)}/revoke`, { method: 'POST' });
        showToast(`Revoked access for ${name}.`);
        await loadOverview({ force: true });
      } catch (err) {
        revokeStaffBtn.disabled = false;
        showToast(err?.message || 'Failed to revoke access.', { error: true });
      }
      return;
    }

    const restoreStaffBtn = event.target.closest('button[data-restore-staff-id]');
    if (restoreStaffBtn) {
      const uid = restoreStaffBtn.dataset.restoreStaffId;
      restoreStaffBtn.disabled = true;
      try {
        await auth.hubOps(`/api/ops/staff/${encodeURIComponent(uid)}/restore`, { method: 'POST', body: {} });
        showToast('Staff access restored. Re-assign tracks or sessions if needed.');
        await loadOverview({ force: true });
      } catch (err) {
        restoreStaffBtn.disabled = false;
        showToast(err?.message || 'Failed to restore access.', { error: true });
      }
    }
  });

  authDialog?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    state.modalError = null;
    state.modalSuccess = null;
    state.modalBusy = true;
    renderModal();

    try {
      const fd = new FormData(form);

      if (form.id === 'hub-signin-form') {
        const email = String(fd.get('email') || '').trim();
        const password = String(fd.get('password') || '');
        await auth.signIn(email, password);
        await loadMe();

        if (inviteToken && state.invitePreview?.valid) {
          await acceptInviteAndRefresh({ token: inviteToken });
          return;
        }

        if (!maybeRedirectToReturnTo()) {
          closeAuthModal();
          showToast('Signed in to GDG Hub.');
        }
        return;
      }

      if (form.id === 'hub-forgot-form') {
        const email = String(fd.get('email') || '').trim();
        const redirectTo = config.hubUrl || `${window.location.origin}${window.location.pathname}`;
        await auth.requestPasswordReset(email, redirectTo);
        state.modalSuccess = `If an account exists for ${email}, a password reset email has been sent.`;
        state.modalBusy = false;
        renderModal();
        return;
      }

      if (form.id === 'hub-set-password-form') {
        const password = String(fd.get('password') || '');
        const confirmPassword = String(fd.get('confirmPassword') || '');
        if (password.length < 8) {
          throw new Error('Password must be at least 8 characters.');
        }
        if (password !== confirmPassword) {
          throw new Error('Passwords do not match.');
        }
        await auth.setPassword(password);
        state.hashFlowType = null;

        if (inviteToken) {
          await acceptInviteAndRefresh({ token: inviteToken });
          return;
        }

        await loadMe();
        if (!maybeRedirectToReturnTo()) {
          closeAuthModal();
          showToast('Password saved.');
        }
      }
    } catch (err) {
      state.modalError = err?.message || 'Request failed. Please try again.';
    } finally {
      state.modalBusy = false;
      renderModal();
    }
  });

  authDialog?.addEventListener('click', async (event) => {
    const acceptPendingBtn = event.target.closest('button[data-accept-pending-id]');
    if (acceptPendingBtn) {
      state.modalBusy = true;
      state.modalError = null;
      renderModal();
      try {
        await acceptInviteAndRefresh({ invitationId: acceptPendingBtn.dataset.acceptPendingId });
      } catch (err) {
        state.modalError = err?.message || 'Unable to accept invitation.';
      } finally {
        state.modalBusy = false;
        renderModal();
      }
      return;
    }

    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'close-modal') {
      closeAuthModal();
    } else if (action === 'mode-forgot') {
      state.modalMode = 'forgot';
      state.modalError = null;
      state.modalSuccess = null;
      renderModal();
    } else if (action === 'mode-signin') {
      state.modalMode = 'signin';
      state.modalError = null;
      state.modalSuccess = null;
      renderModal();
    } else if (action === 'switch-account') {
      await auth.signOut();
      state.me = null;
      state.overview = null;
      state.modalMode = 'signin';
      state.modalError = null;
      renderAll();
    } else if (action === 'accept-url-invite') {
      state.modalBusy = true;
      state.modalError = null;
      renderModal();
      try {
        await acceptInviteAndRefresh({ token: inviteToken });
      } catch (err) {
        state.modalError = err?.message || 'Unable to accept invitation.';
      } finally {
        state.modalBusy = false;
        renderModal();
      }
    }
  });

  window.addEventListener('hashchange', async () => {
    if (window.location.hash === '#manage-instructors' && state.me?.is_operations) {
      state.manageOpen = true;
      if (!state.overview) await loadOverview();
      renderAll();
    }
  });

  // React to cross-tab sign-in / sign-out / refresh broadcasts
  let lastKnownAccessToken = auth.session?.access_token || null;
  auth.onChange((nextSession) => {
    const nextToken = nextSession?.access_token || null;
    if (nextToken === lastKnownAccessToken) return;
    lastKnownAccessToken = nextToken;
    if (!nextSession) {
      state.me = null;
      state.overview = null;
      state.manageOpen = false;
      renderAll();
    } else if (!state.loadingMe) {
      loadMe();
    }
  });

  // Initial load sequence
  (async () => {
    if (inviteToken) {
      loadInvitePreview();
    }
    await loadMe();

    const shouldAutoOpenModal = Boolean(
      signinParam ||
      inviteToken ||
      acceptInviteParam ||
      state.hashFlowType === 'invite' ||
      state.hashFlowType === 'recovery' ||
      urlSessionResult.error,
    );

    if (shouldAutoOpenModal) {
      // If user already signed in and only ?signin=1 + ?returnTo=... was requested, redirect immediately.
      if (signinParam && !inviteToken && !acceptInviteParam && auth.session && state.me && rawReturnTo) {
        if (maybeRedirectToReturnTo()) return;
      }
      openAuthModal();
    }
  })();
}

boot();
