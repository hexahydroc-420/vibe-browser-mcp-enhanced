// Vibe tab lifecycle manager v2: automatic zero-data-loss discard + safe AI/legacy tab cleanup.
export const KEYS = {
  settings: 'vibeTabLifecycleSettingsV1',
  session: 'vibeTabLifecycleSessionV1',
  archive: 'vibeTabLifecycleArchiveV1',
  handoff: 'vibeTabLifecycleReloadHandoffV1',
  totals: 'vibeTabLifecycleTotalsV2',
};

export const defaults = Object.freeze({
  enabled: true,
  limit: 12,
  graceSeconds: 180,
  mute: true,
  retentionDays: 14,
  domainLimit: 6,
  duplicate: true,
  discard: false, // Legacy mode: discard managed tabs instead of closing when over limit/expired.
  dryRun: false,
  // v2 automatic memory & legacy management
  autoDiscard: true,
  discardIdleMinutes: 10,
  discardLegacy: true,
  legacyDiscardIdleMinutes: 30,
  autoCloseLegacyDuplicates: true,
  autoCloseLegacySearch: true,
  legacyIdleHours: 24,
  legacySearchIdleHours: 24,
  autoCloseLegacyStale: false,
  legacyStaleDays: 7,
  unverifiedTtlHours: 24,
  maxClosePerSweep: 24,
  maxDiscardPerSweep: 32,
});

const IDLE_MS = 900_000;
const OP_STALE_MS = 180_000;
const DISCARD_BACKOFF_MS = 600_000;
const ARCHIVE_MAX = 2000;
const HANDOFF_MAX = 500;
const HANDOFF_TTL_MS = 120_000;
const SWEEP_COOLDOWN_MS = 15_000;

export function normalize(x = {}) {
  const n = (k, min, max) =>
    Number.isInteger(x?.[k]) && x[k] >= min && x[k] <= max ? x[k] : defaults[k];
  const b = (k) => (typeof x?.[k] === 'boolean' ? x[k] : defaults[k]);
  return {
    enabled: x?.enabled !== false,
    limit: n('limit', 5, 200),
    graceSeconds: n('graceSeconds', 60, 3600),
    mute: x?.mute !== false,
    retentionDays: n('retentionDays', 1, 90),
    domainLimit: n('domainLimit', 3, 100),
    duplicate: x?.duplicate !== false,
    discard: x?.discard === true,
    dryRun: x?.dryRun === true,
    autoDiscard: b('autoDiscard'),
    discardIdleMinutes: n('discardIdleMinutes', 2, 1440),
    discardLegacy: b('discardLegacy'),
    legacyDiscardIdleMinutes: n('legacyDiscardIdleMinutes', 5, 1440),
    autoCloseLegacyDuplicates: b('autoCloseLegacyDuplicates'),
    autoCloseLegacySearch: b('autoCloseLegacySearch'),
    legacyIdleHours: n('legacyIdleHours', 1, 720),
    legacySearchIdleHours: n('legacySearchIdleHours', 1, 720),
    autoCloseLegacyStale: b('autoCloseLegacyStale'),
    legacyStaleDays: n('legacyStaleDays', 1, 90),
    unverifiedTtlHours: n('unverifiedTtlHours', 0, 168),
    maxClosePerSweep: n('maxClosePerSweep', 4, 60),
    maxDiscardPerSweep: n('maxDiscardPerSweep', 4, 80),
  };
}

const readTools = new Set([
  'take_snapshot', 'take_html_snapshot', 'take_screenshot',
  'research_extract', 'research_capture', 'research_article', 'research_links',
  'research_images', 'research_tables', 'research_headings', 'research_search',
  'research_metadata', 'research_media', 'research_frames', 'research_text',
  'research_extract_batch', 'get_page_content', 'get_yt_captions',
  'get_network_request', 'list_network_requests',
]);

const nonMutating = new Set([
  ...readTools,
  'list_pages', 'list_tabs', 'wait_for', 'wait_for_url', 'wait_for_network_idle',
  'wait_for_condition', 'web_fetch', 'research_batch_fetch', 'research_status',
  'scroll_page', 'hover', 'new_page', 'navigate_page', 'close_page',
]);

const INTERACTIVE_HOSTS = new Set([
  'chatgpt.com', 'chat.openai.com', 'claude.ai', 'gemini.google.com',
  'aistudio.google.com', 'perplexity.ai', 'notebooklm.google.com',
  'mail.google.com', 'accounts.google.com', 'myaccount.google.com',
  'docs.google.com', 'sheets.google.com', 'slides.google.com',
  'drive.google.com', 'calendar.google.com', 'script.google.com',
  'notion.so', 'linear.app', 'figma.com', 'github.com', 'gitlab.com',
  'slack.com', 'discord.com', 'dash.cloudflare.com',
  'platform.parallel.ai', 'auth.services.adobe.com',
  'myaccount.getmoneytree.com', 'sd.enavi-ts.net', 'openkodo.ai', 'nano-gpt.com',
]);

const INTERACTIVE_SUFFIXES = ['.webshare.io', '.decodo.com', '.cloudflare.com'];

function publicHost(h) {
  h = h.toLowerCase().replace(/\.$/, '');
  if (!h.includes('.') || h.startsWith('[') || /\.(local|localhost|internal|lan|home|test|invalid|onion)$/.test(h)) {
    return false;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b, c] = h.split('.').map(Number);
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && [0, 168].includes(b)) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113) ||
      (a === 192 && b === 0 && c === 2)
    );
  }
  return true;
}

export function safeUrl(s) {
  try {
    const u = new URL(s);
    if (
      !['http:', 'https:'].includes(u.protocol) ||
      u.username || u.password || u.port ||
      !publicHost(u.hostname) ||
      /^(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(u.hostname) ||
      /(^|\/)(login|signin|sign-in|oauth|authorize|callback|checkout|cart|account|settings|compose|edit|admin|payment|dashboard)(\/|$)/i.test(u.pathname) ||
      [...u.searchParams.keys()].some((k) =>
        /token|secret|password|authorization|session|^code$|^state$|^key$|^sig(nature)?$/i.test(k)
      )
    ) {
      return null;
    }
    return u;
  } catch {
    return null;
  }
}

export function isInteractiveAppUrl(s) {
  try {
    const u = new URL(s);
    const h = u.hostname.toLowerCase();
    if (INTERACTIVE_HOSTS.has(h)) return true;
    if (INTERACTIVE_SUFFIXES.some((suf) => h.endsWith(suf))) return true;
    if (h.startsWith('dashboard.') || h.startsWith('auth.') || h.startsWith('accounts.')) return true;
    return false;
  } catch {
    return true;
  }
}

export function isAiGroupTitle(title) {
  if (!title || !String(title).trim()) return true;
  return /^(vibe|ai|mcp|research|codex|claude|agent)/i.test(String(title).trim());
}

export function searchUrl(s) {
  const u = safeUrl(s);
  if (!u) return null;
  const h = u.hostname.toLowerCase();
  if ((h === 'www.google.com' || h === 'www.google.co.jp' || h === 'google.com' || h === 'google.co.jp') && u.pathname === '/search' && u.searchParams.get('q')) {
    return u;
  }
  if ((h === 'www.amazon.co.jp' || h === 'amazon.co.jp') && u.pathname === '/s' && u.searchParams.get('k')) {
    return u;
  }
  if ((h === 'www.bing.com' || h === 'bing.com') && u.pathname === '/search' && u.searchParams.get('q')) {
    return u;
  }
  if (h === 'search.brave.com' && u.pathname === '/search' && u.searchParams.get('q')) {
    return u;
  }
  return null;
}

function searchQueryOf(url) {
  const u = searchUrl(url);
  if (!u) return null;
  return u.searchParams.get('q') ?? u.searchParams.get('k') ?? null;
}

function isSleeping(t) {
  return !!(t.frozen || t.discarded || t.status === 'unloaded');
}

function hasValidLastAccessed(t) {
  return Number.isFinite(t.lastAccessed) && t.lastAccessed > 0;
}

export function eligible(t, r, c, now, attached = false) {
  if (!r?.owned || r.inFlight || r.protected) return false;
  if (t.active || t.highlighted || t.pinned || t.audible || t.incognito || t.pendingUrl) return false;
  if (t.autoDiscardable === false || attached) return false;
  if (!safeUrl(t.url)) return false;

  const lastActivity = Math.max(r.last || 0, r.created || 0, t.lastAccessed || 0);
  if (now - lastActivity < c.graceSeconds * 1000) return false;

  const sleeping = isSleeping(t);
  const stateOk = (!sleeping && t.status === 'complete') || sleeping;
  if (!stateOk) return false;

  const isRead = !!(r.read && r.readUrl === t.url);
  const isExpiredSearch = !!(searchUrl(t.url) && now - Math.max(r.last || 0, r.created || 0) >= IDLE_MS);
  const unverifiedTtlMs = (c.unverifiedTtlHours || 0) * 3_600_000;
  const isExpiredUnverified = !!(unverifiedTtlMs > 0 && now - lastActivity >= unverifiedTtlMs);

  // Preserve strict behavior when discard mode is on for live unread tabs unless expired search/unverified TTL.
  if (sleeping && !isRead && !isExpiredSearch && !isExpiredUnverified) return false;
  if (c.discard && t.discarded) return false;
  return isRead || isExpiredSearch || isExpiredUnverified;
}

export function plan(tabs, records, c, now, attached = new Set()) {
  const normal = tabs.filter((t) => !t.incognito);
  const owned = normal.filter((t) => records[t.id]?.owned);
  const candidates = owned.filter((t) => eligible(t, records[t.id], c, now, attached.has(t.id)));
  const counts = new Map();
  const urls = new Map();
  for (const t of owned) {
    const h = safeUrl(t.url)?.hostname;
    if (h) counts.set(h, (counts.get(h) || 0) + 1);
  }
  for (const t of normal) urls.set(t.url, (urls.get(t.url) || 0) + 1);
  const w = new Map();
  for (const t of normal) w.set(t.windowId, (w.get(t.windowId) || 0) + 1);

  candidates.sort((a, b) =>
    (c.duplicate ? Number((urls.get(b.url) || 0) > 1) - Number((urls.get(a.url) || 0) > 1) : 0) ||
    ((counts.get(safeUrl(b.url).hostname) || 0) > c.domainLimit ? 1 : 0) -
      ((counts.get(safeUrl(a.url).hostname) || 0) > c.domainLimit ? 1 : 0) ||
    ((records[a.id].last || 0) - (records[b.id].last || 0))
  );

  let excess = Math.max(0, owned.filter((t) => !c.discard || !t.discarded).length - c.limit);
  const cap = c.maxClosePerSweep || 24;
  const unverifiedTtlMs = (c.unverifiedTtlHours || 0) * 3_600_000;
  const result = [];

  for (const t of candidates) {
    if (w.get(t.windowId) <= 1) continue;
    const r = records[t.id];
    const h = safeUrl(t.url).hostname;
    const dup = c.duplicate && (urls.get(t.url) || 0) > 1;
    const dom = (counts.get(h) || 0) > c.domainLimit;
    const lastActivity = Math.max(r.last || 0, r.created || 0, t.lastAccessed || 0);
    const idle = now - lastActivity >= IDLE_MS;
    const unverified = unverifiedTtlMs > 0 && !(r.read && r.readUrl === t.url) && now - lastActivity >= unverifiedTtlMs;
    if (!excess && !dup && !dom && !idle && !unverified) continue;
    result.push({
      tab: t,
      reason: dup ? 'duplicate' : dom ? 'domain-limit' : excess ? 'global-limit' : unverified ? 'unverified-ttl' : 'idle-expiry',
      scope: 'managed',
    });
    excess = Math.max(0, excess - 1);
    w.set(t.windowId, w.get(t.windowId) - 1);
    counts.set(h, counts.get(h) - 1);
    urls.set(t.url, urls.get(t.url) - 1);
    if (result.length >= cap) break;
  }
  return result;
}

export function eligibleLegacyClose(t, records, c, now, attached = false, groupTitles = new Map()) {
  if (records[t.id]?.owned || records[t.id]?.protected) return false;
  if (t.active || t.highlighted || t.pinned || t.audible || t.incognito || t.pendingUrl) return false;
  if (t.autoDiscardable === false || attached) return false;
  if (!['complete', 'unloaded'].includes(t.status) && !t.discarded && !t.frozen) return false;
  if (!hasValidLastAccessed(t)) return false;
  if (!safeUrl(t.url) || isInteractiveAppUrl(t.url)) return false;
  if (t.groupId !== undefined && t.groupId !== -1) {
    const title = groupTitles.get(t.groupId);
    if (!isAiGroupTitle(title)) return false;
  }
  return true;
}

export function planLegacy(tabs, records, c, now, attached = new Set(), groupTitles = new Map(), excludeIds = new Set()) {
  if (!c.autoCloseLegacyDuplicates && !c.autoCloseLegacySearch && !c.autoCloseLegacyStale) return [];
  const normal = tabs.filter((t) => !t.incognito);
  const w = new Map();
  for (const t of normal) w.set(t.windowId, (w.get(t.windowId) || 0) + 1);

  // Group non-closing tabs by exact URL so we always keep at least one surviving copy (never counting tabs in excludeIds).
  const byUrl = new Map();
  for (const t of normal) {
    if (excludeIds.has(t.id) || !safeUrl(t.url)) continue;
    let arr = byUrl.get(t.url);
    if (!arr) { arr = []; byUrl.set(t.url, arr); }
    arr.push(t);
  }

  const keeperByUrl = new Map();
  for (const [url, list] of byUrl) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => {
      const rank = (x) =>
        (x.active ? 100 : 0) +
        (x.pinned ? 50 : 0) +
        (x.audible ? 30 : 0) +
        (records[x.id]?.protected ? 20 : 0) +
        (records[x.id]?.owned ? 5 : 0);
      return (rank(b) - rank(a)) || ((b.lastAccessed || 0) - (a.lastAccessed || 0)) || (b.id - a.id);
    });
    keeperByUrl.set(url, sorted[0].id);
  }

  const dupIdleMs = c.legacyIdleHours * 3_600_000;
  const searchIdleMs = c.legacySearchIdleHours * 3_600_000;
  const staleIdleMs = c.legacyStaleDays * 86_400_000;
  const candidates = [];

  for (const t of normal) {
    if (excludeIds.has(t.id)) continue;
    if (!eligibleLegacyClose(t, records, c, now, attached.has(t.id), groupTitles)) continue;
    const idleMs = now - t.lastAccessed;
    const keeper = keeperByUrl.get(t.url);
    const isDup = c.autoCloseLegacyDuplicates && keeper !== undefined && keeper !== t.id && idleMs >= dupIdleMs;
    const isSearch = c.autoCloseLegacySearch && !!searchUrl(t.url) && idleMs >= searchIdleMs;
    const isStale = c.autoCloseLegacyStale && idleMs >= staleIdleMs;
    if (!isDup && !isSearch && !isStale) continue;
    candidates.push({
      tab: t,
      reason: isDup ? 'legacy-duplicate' : isSearch ? 'legacy-search' : 'legacy-stale',
      priority: isDup ? 0 : isSearch ? 1 : 2,
      scope: 'legacy',
    });
  }

  candidates.sort((a, b) => a.priority - b.priority || (a.tab.lastAccessed - b.tab.lastAccessed));

  const cap = c.maxClosePerSweep || 24;
  const result = [];
  const remainingCopies = new Map([...byUrl.entries()].map(([u, list]) => [u, list.length]));

  for (const item of candidates) {
    const t = item.tab;
    if (w.get(t.windowId) <= 1) continue;
    if (item.reason === 'legacy-duplicate' && (remainingCopies.get(t.url) || 0) <= 1) continue;
    result.push({ tab: t, reason: item.reason, scope: 'legacy' });
    w.set(t.windowId, w.get(t.windowId) - 1);
    remainingCopies.set(t.url, (remainingCopies.get(t.url) || 1) - 1);
    if (result.length >= cap) break;
  }
  return result;
}

export function eligibleDiscard(t, r, c, now, attached = false) {
  if (t.active || t.highlighted || t.pinned || t.audible || t.incognito || t.pendingUrl) return false;
  if (t.discarded || t.status === 'unloaded' || t.status === 'loading') return false;
  if (t.autoDiscardable === false || attached) return false;
  if (!safeUrl(t.url)) return false;

  if (r?.owned) {
    if (!c.autoDiscard || r.inFlight || r.protected) return false;
    const lastActivity = Math.max(r.last || 0, r.created || 0, t.lastAccessed || 0);
    return now - lastActivity >= c.discardIdleMinutes * 60_000;
  }

  if (!c.discardLegacy) return false;
  if (!hasValidLastAccessed(t)) return false;
  if (isInteractiveAppUrl(t.url)) return false;
  return now - t.lastAccessed >= c.legacyDiscardIdleMinutes * 60_000;
}

export function planDiscards(tabs, records, c, now, attached = new Set(), excludeIds = new Set(), backoffMap = new Map()) {
  if (!c.autoDiscard && !c.discardLegacy) return [];
  const cap = c.maxDiscardPerSweep || 32;
  const list = [];
  for (const t of tabs) {
    if (t.incognito || excludeIds.has(t.id)) continue;
    if ((backoffMap.get(t.id) || 0) > now) continue;
    if (!eligibleDiscard(t, records[t.id], c, now, attached.has(t.id))) continue;
    list.push({
      tab: t,
      scope: records[t.id]?.owned ? 'managed' : 'legacy',
      reason: t.frozen ? 'frozen-discard' : 'idle-discard',
    });
  }
  // Prefer managed & frozen tabs first (frozen renderers hold 200-390MB committed PM each), then oldest.
  list.sort((a, b) =>
    Number(b.scope === 'managed') - Number(a.scope === 'managed') ||
    Number(b.tab.frozen === true) - Number(a.tab.frozen === true) ||
    ((a.tab.lastAccessed || 0) - (b.tab.lastAccessed || 0))
  );
  return list.slice(0, cap);
}

export function inspectDocument(q = null) {
  try {
    if (
      globalThis.__vibeLifecycleGuard !== 1 ||
      globalThis.__vibeLifecycleTouched ||
      document.designMode === 'on' ||
      document.pictureInPictureElement ||
      document.fullscreenElement ||
      document.querySelector('input[type=password],input[type=file],[contenteditable]:not([contenteditable=false]),canvas,object,embed')
    ) {
      return false;
    }
    if ([...document.querySelectorAll('audio,video')].some((e) => !e.paused && !e.ended)) return false;
    for (const e of document.querySelectorAll('input,textarea,select')) {
      if (e.tagName === 'SELECT') {
        const opts = [...e.options];
        const defaults = opts.filter((o) => o.defaultSelected);
        if (defaults.length || e.multiple) {
          if (opts.some((o) => o.selected !== o.defaultSelected)) return false;
        } else if (e.selectedIndex !== opts.findIndex((o) => !o.disabled && !o.parentElement?.disabled)) {
          return false;
        }
      } else if (['radio', 'checkbox'].includes(e.type)) {
        if (e.checked !== e.defaultChecked) return false;
      } else if (
        !['hidden', 'button', 'submit', 'reset', 'image'].includes(e.type) &&
        e.value !== e.defaultValue &&
        !(q !== null && e.value === q && ['q', 'k', 'field-keywords'].includes(e.name))
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function inspectLegacySearch(q) {
  try {
    if (
      globalThis.__vibeLifecycleTouched ||
      document.designMode === 'on' ||
      document.pictureInPictureElement ||
      document.fullscreenElement ||
      document.querySelector('input[type=password],input[type=file],[contenteditable]:not([contenteditable=false]),canvas,object,embed')
    ) {
      return false;
    }
    if ([...document.querySelectorAll('audio,video')].some((e) => !e.paused && !e.ended)) return false;
    for (const e of document.querySelectorAll('input,textarea,select')) {
      if (e.tagName === 'SELECT') {
        const opts = [...e.options];
        const defaults = opts.filter((o) => o.defaultSelected);
        if (defaults.length || e.multiple) {
          if (opts.some((o) => o.selected !== o.defaultSelected)) return false;
        } else if (e.selectedIndex !== opts.findIndex((o) => !o.disabled && !o.parentElement?.disabled)) {
          return false;
        }
      } else if (['radio', 'checkbox'].includes(e.type)) {
        if (e.checked !== e.defaultChecked) return false;
      } else if (
        !['hidden', 'button', 'submit', 'reset', 'image'].includes(e.type) &&
        e.value !== e.defaultValue &&
        !(e.value === q && ['q', 'k', 'field-keywords'].includes(e.name))
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

const emptyTotals = () => ({
  closed: 0,
  discarded: 0,
  managedClosed: 0,
  managedDiscarded: 0,
  legacyClosed: 0,
  legacyDiscarded: 0,
  legacyDuplicatesClosed: 0,
  legacySearchClosed: 0,
  legacyStaleClosed: 0,
  lastSweepAt: 0,
});

export function createLifecycle(api, { now = Date.now, ownedDebugger = () => false, externalBusy = () => false } = {}) {
  let guardReady = false;
  let loaded = false;
  const restoring = new Set();
  const ops = new Map();
  let opSeq = 0;
  let staleOpsCleared = 0;
  let creatingCount = 0;
  const discardBackoff = new Map();
  let legacyCleanup = null;
  let cfg = defaults;
  let records = {};
  let archive = [];
  let totals = emptyTotals();
  let rev = 0;
  let running = false;
  let init;
  let write = Promise.resolve();
  let archiveWrite = Promise.resolve();
  let totalsWrite = Promise.resolve();
  let lastResult = {};
  let timer = null;
  let nextSweep = 0;
  let recoveredOnReload = 0;
  const reloadKey = 'vibe.maintenance.lastReload.v1';

  const persist = () => {
    const copy = structuredClone(records);
    write = write.catch(() => {}).then(() => api.storage.session.set({ [KEYS.session]: copy }));
    return write;
  };

  const saveTotals = () => {
    const snap = structuredClone(totals);
    totalsWrite = totalsWrite.catch(() => {}).then(() => api.storage.local.set({ [KEYS.totals]: snap }));
    return totalsWrite;
  };

  const saveArchive = async () => {
    archive = archive.filter((x) => now() - x.at < cfg.retentionDays * 86_400_000).slice(-ARCHIVE_MAX);
    const snapshot = structuredClone(archive);
    archiveWrite = archiveWrite.catch(() => {}).then(() => api.storage.local.set({ [KEYS.archive]: snapshot }));
    await archiveWrite;
  };

  function pruneStaleOps() {
    const ts = now();
    let changedAny = false;
    for (const [id, op] of ops) {
      if (ts - op.startedAt >= OP_STALE_MS) {
        ops.delete(id);
        staleOpsCleared++;
        changedAny = true;
        for (const tabId of op.ids) {
          const r = records[tabId];
          if (r) {
            r.protected = true;
            r.inFlight = Math.max(0, (r.inFlight || 1) - 1);
          }
        }
      }
    }
    if (changedAny && loaded) persist().catch(() => {});
    return { count: ops.size, pruned: changedAny };
  }

  const activeCount = () => pruneStaleOps().count;

  const load = () =>
    (init ??= (async () => {
      try {
        if (api.scripting?.getRegisteredContentScripts) {
          const g = await api.scripting.getRegisteredContentScripts({ ids: ['vibe-tab-lifecycle-guard-v1'] });
          if (!g.length) {
            await api.scripting.registerContentScripts([{
              id: 'vibe-tab-lifecycle-guard-v1',
              js: ['vibe-tab-guard.js'],
              matches: ['http://*/*', 'https://*/*'],
              allFrames: true,
              runAt: 'document_start',
              persistAcrossSessions: false,
            }]);
          }
          guardReady = true;
        }
      } catch {
        guardReady = false;
      }

      const [l, s] = await Promise.all([
        api.storage.local.get([KEYS.settings, KEYS.archive, KEYS.handoff, KEYS.totals, reloadKey]),
        api.storage.session.get(KEYS.session),
      ]);

      const stored = l[KEYS.settings];
      cfg = normalize(
        stored && stored.limit === 30 && stored.domainLimit === 12
          ? { ...stored, limit: 12, domainLimit: 6 }
          : stored
      );
      if (stored && stored.limit === 30 && stored.domainLimit === 12) {
        await api.storage.local.set({ [KEYS.settings]: cfg });
      }

      archive = Array.isArray(l[KEYS.archive]) ? l[KEYS.archive] : [];
      totals = { ...emptyTotals(), ...(l[KEYS.totals] && typeof l[KEYS.totals] === 'object' ? l[KEYS.totals] : {}) };
      records = s[KEYS.session] && typeof s[KEYS.session] === 'object' ? s[KEYS.session] : {};

      const liveTabs = await api.tabs.query({});
      const live = new Set(liveTabs.map((t) => String(t.id)));

      const hand = l[KEYS.handoff];
      const lastReload = l[reloadKey];
      if (hand) {
        try {
          await api.storage.local.remove(KEYS.handoff);
          if (
            hand.id === lastReload?.id &&
            Number.isFinite(hand.at) &&
            now() - hand.at >= 0 &&
            now() - hand.at < HANDOFF_TTL_MS &&
            Array.isArray(hand.items)
          ) {
            const byId = new Map(liveTabs.map((t) => [t.id, t]));
            for (const item of hand.items.slice(0, HANDOFF_MAX)) {
              const t = byId.get(item.id);
              if (!t || t.incognito || records[t.id] || !safeUrl(t.url) || t.pendingUrl) continue;
              // Match sleeping/discarded tabs by exact URL + tab ID; live tabs also verify documentId if provided.
              if (item.url && t.url !== item.url) continue;
              if (!isSleeping(t) && item.doc) {
                const f = await api.webNavigation.getFrame({ tabId: t.id, frameId: 0 }).catch(() => null);
                if (!f?.documentId || f.documentId !== item.doc) continue;
              }
              records[t.id] = {
                owned: true,
                created: Math.min(now(), Number.isFinite(item.created) ? item.created : now()),
                last: Math.min(now(), Number.isFinite(item.last) ? item.last : now()),
                read: !!(item.read && item.readUrl === t.url),
                readUrl: item.read && item.readUrl === t.url ? t.url : null,
                protected: !!(item.protected || t.pinned || t.audible || (Number.isFinite(t.lastAccessed) && t.lastAccessed > hand.at)),
              };
              recoveredOnReload++;
            }
          }
        } catch {}
      }

      let recovered = false;
      for (const x of archive) {
        if (x.state === 'pending') {
          x.state = 'uncertain';
          recovered = true;
        }
      }
      if (recovered) await saveArchive();

      for (const id of Object.keys(records)) {
        if (!live.has(id)) delete records[id];
        else if (records[id].inFlight) {
          records[id].protected = true;
          records[id].inFlight = 0;
        }
      }
      await persist();
      loaded = true;
    })().catch((e) => {
      init = null;
      loaded = false;
      throw e;
    }));

  function kick(delayMs = 500) {
    if (timer || !cfg.enabled) return;
    timer = setTimeout(() => {
      timer = null;
      if (now() < nextSweep) {
        const wait = Math.max(500, nextSweep - now());
        timer = setTimeout(() => {
          timer = null;
          nextSweep = now() + SWEEP_COOLDOWN_MS;
          run().catch(() => {});
        }, wait);
        return;
      }
      nextSweep = now() + SWEEP_COOLDOWN_MS;
      run().catch(() => {});
    }, delayMs);
  }

  function changed() {
    rev++;
  }

  async function created(t, { fromAi = false } = {}) {
    try {
      await load();
      if (!Number.isInteger(t.id) || t.incognito) return;
      records[t.id] = {
        owned: true,
        created: now(),
        last: now(),
        read: false,
        readUrl: null,
        // Tabs created by AI tools are active momentarily; keep them eligible once deactivated unless user interacts.
        protected: fromAi ? false : !!t.active,
      };
      changed();
      await persist();
      kick();
    } catch {}
  }

  async function create(props) {
    creatingCount++;
    try {
      try {
        await load();
      } catch {
        return api.tabs.create(props);
      }
      if (!cfg.mute) {
        const t = await api.tabs.create(props);
        await created(t, { fromAi: true });
        return t;
      }
      const url = props.url;
      const t = await api.tabs.create({ ...props, url: 'about:blank' });
      try {
        await created(t, { fromAi: true });
        await api.tabs.update(t.id, { muted: true });
        if (url && url !== 'about:blank') return await api.tabs.update(t.id, { url });
        return await api.tabs.get(t.id);
      } catch (e) {
        protect(t.id);
        throw e;
      }
    } finally {
      creatingCount = Math.max(0, creatingCount - 1);
    }
  }

  function idOf(args) {
    const x = args?.tabId ?? args?.pageId ?? args?.tab_id ?? args?.page_id;
    return Number.isSafeInteger(Number(x)) && x !== null && x !== undefined ? Number(x) : null;
  }

  function decodedResult(result) {
    if (result?.isError) return null;
    if (result?.results || result?.frames) return result;
    const v = typeof result === 'string'
      ? result
      : result?.content?.find((x) => x.type === 'text' || typeof x.text === 'string')?.text;
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  }

  async function operation(name, args, work) {
    const opId = ++opSeq;
    const op = { name, startedAt: now(), ids: [] };
    ops.set(opId, op);
    changed();
    const entries = [];
    let result;
    try {
      try {
        await load();
      } catch {
        return await work();
      }
      const ids =
        name === 'research_extract_batch' && Array.isArray(args?.tabIds)
          ? [...new Set(args.tabIds.filter(Number.isSafeInteger))].slice(0, 6)
          : [idOf(args)];
      op.ids = ids.filter((id) => id !== null);

      for (const id of ids) {
        const r = records[id];
        if (!r) continue;
        const x = { id, r };
        entries.push(x);
        r.inFlight = (r.inFlight || 0) + 1;
        r.last = now();
        if (readTools.has(name)) {
          try {
            x.url = (await api.tabs.get(id)).url;
            x.doc = (await api.webNavigation.getFrame({ tabId: id, frameId: 0 }))?.documentId;
          } catch {}
        }
        if (!nonMutating.has(name)) r.protected = true;
        if (name === 'navigate_page') {
          r.read = false;
          r.readUrl = null;
        }
      }
      if (entries.length) {
        await persist().catch(() => {
          for (const { r } of entries) r.protected = true;
        });
      }
      result = await work();
      const parsed = name.startsWith('research_') ? decodedResult(result) : null;
      const failed =
        result?.isError ||
        /^(Error:|Unable to|Failed to)/i.test(typeof result === 'string' ? result : result?.content?.[0]?.text || '');

      for (const { id, r, url, doc } of entries) {
        if (failed) {
          r.protected = true;
          continue;
        }
        if (!readTools.has(name)) continue;
        if (
          name === 'research_extract_batch' ||
          /^research_(article|links|images|tables|headings|search|metadata|media|frames|text)$/.test(name)
        ) {
          const item = name === 'research_extract_batch' ? parsed?.results?.find((z) => z.tabId === id) : parsed;
          if (!item || item.error || item.tabId !== id || !Array.isArray(item.frames) || !item.frames.some((z) => !z.error)) {
            continue;
          }
        }
        const t = await api.tabs.get(id).catch(() => null);
        const f = await api.webNavigation.getFrame({ tabId: id, frameId: 0 }).catch(() => null);
        if (t && doc && f?.documentId === doc && url === t.url && records[id] === r && safeUrl(t.url) && t.status === 'complete') {
          r.read = true;
          r.readUrl = t.url;
        }
      }
      return result;
    } catch (e) {
      for (const { r } of entries) r.protected = true;
      throw e;
    } finally {
      ops.delete(opId);
      for (const { id, r } of entries) {
        if (records[id] === r) {
          r.last = now();
          r.inFlight = Math.max(0, (r.inFlight || 1) - 1);
        }
      }
      changed();
      if (entries.length) persist().catch(() => {});
      kick();
    }
  }

  async function markRead(id, content) {
    if (
      !Number.isSafeInteger(id) ||
      typeof content !== 'string' ||
      !content.includes('Page State Format:') ||
      /Page Error:|Page content unavailable|System page:|Error retrieving page content/i.test(
        content.slice(content.lastIndexOf('Tab ID:'))
      )
    ) {
      return;
    }
    await load();
    const r = records[id];
    if (!r || r.protected) return;
    const t = await api.tabs.get(id).catch(() => null);
    if (
      !t ||
      !safeUrl(t.url) ||
      t.status !== 'complete' ||
      !content.includes(`Tab ID: ${id}\n`) ||
      !content.includes(`URL: ${t.url}\nPage State Format:`)
    ) {
      return;
    }
    const f = await api.webNavigation.getFrame({ tabId: id, frameId: 0 }).catch(() => null);
    if (!f?.documentId) return;
    r.read = true;
    r.readUrl = t.url;
    r.last = now();
    await persist();
  }

  async function frames(t) {
    try {
      if (isSleeping(t)) {
        return JSON.stringify(['sleeping', t.url, t.status, !!t.frozen, !!t.discarded]);
      }
      const a = await api.webNavigation.getAllFrames({ tabId: t.id });
      if (!a?.length || a.length > 32 || a.some((f) => !f.documentId)) return null;
      const q = searchQueryOf(t.url);
      for (const f of a) {
        const x = await api.scripting.executeScript({
          target: { tabId: t.id, documentIds: [f.documentId] },
          world: 'ISOLATED',
          func: inspectDocument,
          args: [q],
        });
        if (x.length !== 1 || x[0].documentId !== f.documentId || x[0].result !== true) return null;
      }
      const b = await api.webNavigation.getAllFrames({ tabId: t.id });
      const sig = (xs) => JSON.stringify(xs.map((f) => [f.frameId, f.documentId, f.url]).sort((u, v) => u[0] - v[0]));
      return b && sig(a) === sig(b) ? sig(a) : null;
    } catch {
      return null;
    }
  }

  async function checkLiveDiscardSafe(t) {
    if (t.frozen) return true; // Do not wake frozen tabs just to inspect; safeUrl/interactive/idle already verified.
    try {
      const a = await api.webNavigation.getAllFrames({ tabId: t.id });
      if (!a?.length || a.length > 32 || a.some((f) => !f.documentId)) return false;
      const q = searchQueryOf(t.url);
      for (const f of a) {
        const x = await api.scripting.executeScript({
          target: { tabId: t.id, documentIds: [f.documentId] },
          world: 'ISOLATED',
          func: inspectDocument,
          args: [q],
        });
        if (x.length !== 1 || x[0].documentId !== f.documentId || x[0].result !== true) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  async function getGroupTitles(tabs) {
    const map = new Map();
    if (!api.tabGroups?.get) return map;
    const ids = new Set(tabs.map((t) => t.groupId).filter((g) => g !== undefined && g !== -1));
    for (const gid of ids) {
      try {
        const g = await api.tabGroups.get(gid);
        map.set(gid, g?.title || '');
      } catch {
        map.set(gid, '');
      }
    }
    return map;
  }

  async function targets() {
    const ts = await api.debugger.getTargets();
    return new Set(ts.filter((x) => x.attached && !ownedDebugger(x.tabId)).map((x) => x.tabId));
  }

  function hasAnyWorkConfigured(c) {
    return !!(
      c.autoDiscard ||
      c.discardLegacy ||
      c.autoCloseLegacyDuplicates ||
      c.autoCloseLegacySearch ||
      c.autoCloseLegacyStale ||
      Object.values(records).some((r) => r.owned && !r.protected && !r.inFlight)
    );
  }

  async function run(preview = false) {
    await load();
    const { count: curActive, pruned } = pruneStaleOps();
    if (pruned) await persist().catch(() => {});
    if (running || curActive || externalBusy() || (!cfg.enabled && !preview)) {
      if (!preview && cfg.enabled && !running) kick(10_000);
      return { skipped: true, reason: 'busy-or-disabled' };
    }
    running = true;
    let closed = 0;
    let discarded = 0;
    let managedClosed = 0;
    let managedDiscarded = 0;
    let legacyClosed = 0;
    let legacyDiscarded = 0;
    let skipped = 0;
    let planned = 0;
    const byReason = {};
    const incReason = (r) => { byReason[r] = (byReason[r] || 0) + 1; };

    try {
      const c = cfg;
      if (!preview && archive.some((x) => now() - x.at >= c.retentionDays * 86_400_000)) {
        await saveArchive();
      }
      if (!hasAnyWorkConfigured(c)) {
        return (lastResult = { planned: 0, closed: 0, discarded: 0, skipped: 0, preview, at: now() });
      }

      const tabs = await api.tabs.query({});
      const attached = await targets();
      const groupTitles = await getGroupTitles(tabs);

      const managedPlan = plan(tabs, records, c, now(), attached);
      const plannedCloseIds = new Set(managedPlan.map((x) => x.tab.id));
      const legacyPlan = planLegacy(tabs, records, c, now(), attached, groupTitles, plannedCloseIds);
      for (const x of legacyPlan) plannedCloseIds.add(x.tab.id);
      const closePlan = [...managedPlan, ...legacyPlan];

      const discardPlan = api.tabs.discard
        ? planDiscards(tabs, records, c, now(), attached, plannedCloseIds, discardBackoff)
        : [];

      planned = closePlan.length + discardPlan.length;
      if (preview || c.dryRun) {
        const previewByReason = {};
        for (const item of closePlan) previewByReason[item.reason] = (previewByReason[item.reason] || 0) + 1;
        for (const item of discardPlan) previewByReason[item.reason] = (previewByReason[item.reason] || 0) + 1;
        return (lastResult = {
          planned,
          managedPlanned: managedPlan.length,
          legacyPlanned: legacyPlan.length,
          discardPlanned: discardPlan.length,
          byReason: previewByReason,
          closed: 0,
          discarded: 0,
          preview: true,
          at: now(),
        });
      }

      // 1) Process closes (or managed-only discard when legacy `c.discard` flag is true)
      for (const { tab, reason, scope } of closePlan) {
        if (activeCount() || externalBusy() || cfg !== c) break;
        const stamp = rev;
        const t = await api.tabs.get(tab.id).catch(() => null);
        if (!t || t.url !== tab.url) { skipped++; continue; }
        const curAttached = await targets();
        const isOk = scope === 'managed'
          ? eligible(t, records[t.id], c, now(), curAttached.has(t.id))
          : eligibleLegacyClose(t, records, c, now(), curAttached.has(t.id), groupTitles);
        if (!isOk) { skipped++; continue; }

        if (scope === 'legacy') {
          // Verify no concurrent tab became sole copy for legacy-duplicate
          if (reason === 'legacy-duplicate') {
            const allNow = await api.tabs.query({});
            if (allNow.filter((x) => !x.incognito && x.url === t.url).length <= 1) {
              skipped++;
              continue;
            }
          }
          // Skip live legacy non-search tabs if DOM is dirty; sleeping tabs never get woken up.
          if (!isSleeping(t)) {
            const okDoc = await checkLiveDiscardSafe(t);
            if (!okDoc || rev !== stamp || activeCount() || externalBusy()) {
              skipped++;
              continue;
            }
          }
          const winTabs = await api.tabs.query({ windowId: t.windowId });
          if (winTabs.length <= 1) { skipped++; continue; }

          const entry = {
            id: crypto.randomUUID(),
            tabId: t.id,
            at: now(),
            url: t.url,
            title: (t.title || '').slice(0, 250),
            reason,
            scope: 'legacy',
            groupId: t.groupId,
            state: 'pending',
          };
          archive.push(entry);
          await saveArchive();

          const final = await api.tabs.get(t.id).catch(() => null);
          const finalWin = await api.tabs.query({ windowId: t.windowId });
          const finalAttached = await targets();
          if (
            !final || final.url !== t.url || final.windowId !== t.windowId || finalWin.length <= 1 ||
            !eligibleLegacyClose(final, records, c, now(), finalAttached.has(t.id), groupTitles) ||
            rev !== stamp || activeCount() || externalBusy() || cfg !== c
          ) {
            entry.state = 'cancelled';
            await saveArchive();
            skipped++;
            continue;
          }
          try {
            await api.tabs.remove(t.id);
          } catch {
            entry.state = 'failed';
            skipped++;
            await saveArchive();
            continue;
          }
          entry.state = 'closed';
          closed++;
          legacyClosed++;
          totals.closed++;
          totals.legacyClosed++;
          if (reason === 'legacy-duplicate') totals.legacyDuplicatesClosed++;
          else if (reason === 'legacy-search') totals.legacySearchClosed++;
          else if (reason === 'legacy-stale') totals.legacyStaleClosed++;
          incReason(reason);
          delete records[t.id];
          await saveArchive();
          await persist().catch(() => {});
          continue;
        }

        // Managed tab path (keeps exact double-scan & storage-first invariants)
        const sig = await frames(t);
        if (!sig || rev !== stamp || activeCount() || externalBusy()) { skipped++; continue; }
        const second = await frames(t);
        const latest = await api.tabs.get(t.id).catch(() => null);
        const win = await api.tabs.query({ windowId: t.windowId });
        const curAttached2 = await targets();
        if (
          !second || sig !== second || !latest || latest.url !== t.url ||
          latest.windowId !== t.windowId || win.length <= 1 ||
          rev !== stamp || activeCount() || externalBusy() || cfg !== c ||
          !eligible(latest, records[t.id], c, now(), curAttached2.has(t.id))
        ) {
          skipped++;
          continue;
        }
        if (c.discard) {
          try {
            await api.tabs.discard(t.id);
            discarded++;
            managedDiscarded++;
            totals.discarded++;
            totals.managedDiscarded++;
            incReason('managed-discard');
          } catch {
            discardBackoff.set(t.id, now() + DISCARD_BACKOFF_MS);
            skipped++;
          }
          continue;
        }

        const entry = {
          id: crypto.randomUUID(),
          tabId: t.id,
          at: now(),
          url: t.url,
          title: (t.title || '').slice(0, 250),
          reason,
          scope: 'managed',
          state: 'pending',
        };
        archive.push(entry);
        await saveArchive();

        const finalSig = await frames(t);
        const final = await api.tabs.get(t.id).catch(() => null);
        const finalWin = await api.tabs.query({ windowId: t.windowId });
        const finalAttached = await targets();
        if (
          !finalSig || finalSig !== sig || !final || final.url !== t.url ||
          final.windowId !== t.windowId || finalWin.length <= 1 ||
          !eligible(final, records[t.id], c, now(), finalAttached.has(t.id)) ||
          rev !== stamp || activeCount() || externalBusy() || cfg !== c
        ) {
          entry.state = 'cancelled';
          await saveArchive();
          skipped++;
          continue;
        }
        try {
          await api.tabs.remove(t.id);
        } catch {
          entry.state = 'failed';
          skipped++;
          await saveArchive();
          continue;
        }
        entry.state = 'closed';
        closed++;
        managedClosed++;
        totals.closed++;
        totals.managedClosed++;
        incReason(reason);
        delete records[t.id];
        await saveArchive();
        await persist().catch(() => {});
      }

      // 2) Process zero-data-loss discards (frees 200-390 MB PM per frozen/idle renderer!)
      for (const { tab, scope, reason } of discardPlan) {
        if (activeCount() || externalBusy() || cfg !== c) break;
        const stamp = rev;
        const t = await api.tabs.get(tab.id).catch(() => null);
        if (!t || t.url !== tab.url) { skipped++; continue; }
        const curAttached = await targets();
        if (!eligibleDiscard(t, records[t.id], c, now(), curAttached.has(t.id))) {
          skipped++;
          continue;
        }
        if (!t.frozen) {
          const safeDom = await checkLiveDiscardSafe(t);
          if (!safeDom || rev !== stamp || activeCount() || externalBusy()) {
            discardBackoff.set(t.id, now() + DISCARD_BACKOFF_MS);
            skipped++;
            continue;
          }
        }
        try {
          await api.tabs.discard(t.id);
          discarded++;
          totals.discarded++;
          if (scope === 'managed') { managedDiscarded++; totals.managedDiscarded++; }
          else { legacyDiscarded++; totals.legacyDiscarded++; }
          incReason(reason);
        } catch {
          discardBackoff.set(t.id, now() + DISCARD_BACKOFF_MS);
          skipped++;
        }
      }

      totals.lastSweepAt = now();
      if (closed > 0 || discarded > 0) await saveTotals().catch(() => {});

      // Prune stale backoff entries
      for (const [id, until] of discardBackoff) if (until <= now()) discardBackoff.delete(id);

      return (lastResult = {
        planned,
        closed,
        discarded,
        managedClosed,
        managedDiscarded,
        legacyClosed,
        legacyDiscarded,
        skipped,
        byReason,
        preview: false,
        at: now(),
      });
    } catch (e) {
      return (lastResult = {
        planned,
        closed,
        discarded,
        managedClosed,
        managedDiscarded,
        legacyClosed,
        legacyDiscarded,
        skipped,
        byReason,
        error: String(e.message).slice(0, 180),
        at: now(),
      });
    } finally {
      running = false;
    }
  }

  async function legacyPreview() {
    await load();
    const all = (await api.tabs.query({})).filter((t) => !t.incognito);
    const counts = new Map();
    for (const t of all) if (safeUrl(t.url)) counts.set(t.url, (counts.get(t.url) || 0) + 1);
    const a = all
      .filter((t) => !records[t.id]?.owned && !t.active && !t.pinned && !t.audible && !t.highlighted && safeUrl(t.url))
      .map((t) => {
        const u = safeUrl(t.url);
        const research =
          ((u.hostname.startsWith('www.google.') || u.hostname.startsWith('google.')) && u.pathname === '/search') ||
          ((u.hostname === 'www.bing.com' || u.hostname === 'bing.com') && u.pathname.includes('search')) ||
          (u.hostname === 'search.brave.com' && u.pathname === '/search') ||
          ((u.hostname.startsWith('www.amazon.') || u.hostname.startsWith('amazon.')) &&
            ['/s', '/dp/', '/gp/product/'].some((p) => (p === '/s' ? u.pathname === p : u.pathname.startsWith(p))));
        return {
          id: t.id,
          title: (t.title || '').slice(0, 150),
          url: t.url,
          duplicate: (counts.get(t.url) || 0) > 1,
          research,
          frozen: !!t.frozen,
          discarded: !!t.discarded,
        };
      })
      .filter((t) => t.duplicate || t.research)
      .sort((a, b) => Number(b.duplicate) - Number(a.duplicate) || a.id - b.id);
    return { total: a.length, items: a.slice(0, 200) };
  }

  async function adopt(items) {
    if (activeCount() || running) throw Error('Browser busy');
    if (!Array.isArray(items) || items.length > 100) throw Error('Invalid selection');
    let adopted = 0;
    for (const x of items) {
      const t = await api.tabs.get(x.id).catch(() => null);
      if (!t || t.url !== x.url || records[t.id]?.owned || t.active || t.pinned || t.audible || t.highlighted || t.incognito || !safeUrl(t.url)) {
        continue;
      }
      records[t.id] = { owned: true, created: now(), last: now(), read: false, readUrl: null, protected: false, adopted: true };
      adopted++;
    }
    await persist();
    return adopted;
  }

  async function runLegacyTicket() {
    await load();
    if (running || activeCount() > 1 || externalBusy()) return { skipped: 'busy' };
    let ticket;
    try {
      const r = await fetch(api.runtime.getURL('tab-cleanup-ticket.json'), { cache: 'no-store' });
      if (!r.ok) return null;
      ticket = await r.json();
    } catch {
      return null;
    }
    if (
      ticket?.action !== 'archive-search-tabs' ||
      typeof ticket.id !== 'string' ||
      !Number.isSafeInteger(ticket.expiresAt) ||
      ticket.expiresAt < now() ||
      ticket.expiresAt > now() + 300_000 ||
      !Array.isArray(ticket.items) ||
      ticket.items.length > 200
    ) {
      return { error: 'invalid-ticket' };
    }
    const used = (await api.storage.local.get('vibeTabCleanupTicketV1')).vibeTabCleanupTicketV1;
    if (used === ticket.id) return legacyCleanup ?? { alreadyConsumed: true };
    if (running || activeCount() > 1 || externalBusy()) return { skipped: 'busy' };
    running = true;
    try {
      await api.storage.local.set({ vibeTabCleanupTicketV1: ticket.id });
      let closed = 0;
      let skipped = 0;
      const reasons = {};
      const skip = (why) => { skipped++; reasons[why] = (reasons[why] || 0) + 1; };
      for (const item of ticket.items) {
        if (activeCount() > 1 || externalBusy()) break;
        const t = await api.tabs.get(item.id).catch(() => null);
        const u = t && searchUrl(t.url);
        const why = (x) =>
          !x ? 'missing'
            : x.url !== item.url || !searchUrl(x.url) ? 'url'
              : x.active || x.highlighted ? 'active'
                : x.pinned ? 'pinned'
                  : x.audible ? 'audible'
                    : x.incognito ? 'incognito'
                      : x.pendingUrl ? 'pending'
                        : x.autoDiscardable === false ? 'no-discard'
                          : !['complete', 'unloaded'].includes(x.status) && !x.discarded ? 'loading'
                            : Number.isFinite(x.lastAccessed) && now() - x.lastAccessed < 300_000 ? 'recent'
                              : records[x.id]?.protected ? 'protected'
                                : null;
        const good = (x) => !why(x);
        const groupOK = async (x) => {
          if (!x) return false;
          if (x.groupId === undefined || x.groupId === -1) return !x.frozen || x.discarded;
          try {
            const g = await api.tabGroups.get(x.groupId);
            return isAiGroupTitle(g.title);
          } catch {
            return false;
          }
        };
        if (!u || !good(t)) { skip(why(t) || 'url'); continue; }
        if (!(await groupOK(t))) { skip('other-group-or-ungrouped-frozen'); continue; }
        if ((await targets()).has(t.id)) { skip('debugger'); continue; }
        if ((await api.tabs.query({ windowId: t.windowId })).length <= 1) { skip('last-window-tab'); continue; }
        const stamp = rev;
        const check = async (x = t) => {
          if (x.discarded || x.status === 'unloaded' || x.frozen) return false;
          try {
            const a = await api.scripting.executeScript({
              target: { tabId: t.id },
              world: 'ISOLATED',
              func: inspectLegacySearch,
              args: [u.searchParams.get('q') ?? u.searchParams.get('k')],
            });
            return a.length === 1 && a[0].result === true;
          } catch {
            return false;
          }
        };
        if (!(await check())) { skip('document-state'); continue; }
        if (rev !== stamp || activeCount() > 1) { skip('concurrent-change'); continue; }
        const entry = {
          id: crypto.randomUUID(),
          tabId: t.id,
          at: now(),
          url: t.url,
          title: (t.title || '').slice(0, 250),
          reason: 'operator-search-cleanup',
          scope: 'legacy',
          groupId: t.groupId,
          state: 'pending',
        };
        archive.push(entry);
        await saveArchive();
        const final = await api.tabs.get(t.id).catch(() => null);
        if (
          !good(final) || final.windowId !== t.windowId || final.groupId !== t.groupId ||
          !(await groupOK(final)) || !(await check(final)) ||
          rev !== stamp || activeCount() > 1 || externalBusy() ||
          (await targets()).has(t.id) || (await api.tabs.query({ windowId: t.windowId })).length <= 1
        ) {
          entry.state = 'cancelled';
          await saveArchive();
          skip('final-recheck');
          continue;
        }
        try {
          await api.tabs.remove(t.id);
          entry.state = 'closed';
          closed++;
          delete records[t.id];
          await persist();
        } catch {
          entry.state = 'failed';
          skip('remove-failed');
        }
        await saveArchive();
      }
      return (legacyCleanup = {
        requested: ticket.items.length,
        closed,
        skipped,
        remaining: ticket.items.length - closed - skipped,
        reasons,
      });
    } finally {
      running = false;
    }
  }

  async function prepareReload(id) {
    await load();
    if (typeof id !== 'string' || activeCount() > 1 || running || externalBusy()) return { prepared: 0 };
    const stamp = rev;
    const at = now();
    const items = [];
    const tabs = await api.tabs.query({});
    for (const t of tabs) {
      const r = records[t.id];
      if (!r?.owned || r.inFlight || t.incognito || !safeUrl(t.url) || t.pendingUrl || items.length >= HANDOFF_MAX) continue;
      let doc = null;
      if (!isSleeping(t)) {
        const f = await api.webNavigation.getFrame({ tabId: t.id, frameId: 0 }).catch(() => null);
        doc = f?.documentId || null;
      }
      items.push({
        id: t.id,
        url: t.url,
        doc,
        created: r.created,
        last: r.last,
        read: !!(r.read && r.readUrl === t.url),
        readUrl: r.read && r.readUrl === t.url ? t.url : null,
        protected: !!(r.protected || t.pinned || t.audible),
      });
    }
    if (rev !== stamp || activeCount() > 1 || running || externalBusy()) return { prepared: 0 };
    await api.storage.local.set({ [KEYS.handoff]: { id, at, items } });
    return { prepared: items.length };
  }

  async function status() {
    await load();
    const all = (await api.tabs.query({})).filter((t) => !t.incognito);
    const legacy = all.filter((t) => !records[t.id]?.owned);
    const urlCounts = new Map();
    for (const t of legacy) if (safeUrl(t.url)) urlCounts.set(t.url, (urlCounts.get(t.url) || 0) + 1);
    const { count: curActive, pruned } = pruneStaleOps();
    if (pruned) await persist().catch(() => {});

    return {
      settings: cfg,
      guardReady,
      version: 'v2',
      legacy: legacy.length,
      legacyDuplicates: [...urlCounts.values()].reduce((a, n) => a + Math.max(0, n - 1), 0),
      total: all.length,
      recoveredOnReload,
      staleOpsCleared,
      resourceState: {
        windows: new Set(all.map((t) => t.windowId)).size,
        active: all.filter((t) => t.active).length,
        frozen: all.filter((t) => t.frozen === true).length,
        discarded: all.filter((t) => t.discarded === true).length,
        unloaded: all.filter((t) => t.status === 'unloaded').length,
        loading: all.filter((t) => t.status === 'loading').length,
        pinned: all.filter((t) => t.pinned).length,
        audible: all.filter((t) => t.audible).length,
        nonDiscardable: all.filter((t) => t.autoDiscardable === false).length,
        idle15m: all.filter((t) => !t.active && Number.isFinite(t.lastAccessed) && now() - t.lastAccessed >= 900_000).length,
        idle1h: all.filter((t) => !t.active && Number.isFinite(t.lastAccessed) && now() - t.lastAccessed >= 3_600_000).length,
        liveRenderersEst: all.filter((t) => !t.discarded && t.status !== 'unloaded').length,
      },
      managed: all.filter((t) => records[t.id]?.owned).length,
      managedSleeping: all.filter((t) => records[t.id]?.owned && isSleeping(t)).length,
      protected: all.filter((t) => records[t.id]?.protected).length,
      completed: all.filter((t) => records[t.id]?.read).length,
      active: curActive,
      running,
      lastResult,
      totals,
      archive: archive.filter((x) => ['closed', 'uncertain'].includes(x.state) && now() - x.at < cfg.retentionDays * 86_400_000).slice(-50).reverse(),
    };
  }

  function protect(id) {
    if (!records[id] && loaded) return;
    changed();
    load()
      .then(() => {
        const r = records[id];
        if (r) {
          r.protected = true;
          r.last = now();
          return persist();
        }
      })
      .catch(() => {});
  }

  function reset(id) {
    if (!records[id] && loaded) return;
    changed();
    load()
      .then(() => {
        const r = records[id];
        if (r) {
          r.read = false;
          r.readUrl = null;
          r.last = now();
          return persist();
        }
      })
      .catch(() => {});
  }

  function install() {
    api.tabs.onActivated.addListener((x) => {
      // Only treat activation as human ownership protection when no AI tool/creation is running.
      if (activeCount() === 0 && creatingCount === 0) protect(x.tabId);
      else changed();
    });
    api.tabs.onUpdated.addListener((id, c) => {
      if (Object.keys(c).some((k) => ['url', 'status', 'pinned', 'audible', 'discarded', 'frozen', 'groupId', 'autoDiscardable'].includes(k))) {
        changed();
      }
      if (c.url) reset(id);
    });
    api.tabs.onRemoved.addListener((id) => {
      changed();
      discardBackoff.delete(id);
      load()
        .then(() => {
          if (records[id]) {
            delete records[id];
            return persist();
          }
        })
        .catch(() => {});
    });
    api.tabs.onAttached.addListener(changed);
    api.tabs.onDetached.addListener(changed);
    api.webNavigation.onCommitted.addListener((x) => reset(x.tabId));
    api.webNavigation.onHistoryStateUpdated.addListener((x) => reset(x.tabId));
    api.alarms.onAlarm.addListener((a) => {
      if (a.name === 'vibe-tab-lifecycle') kick();
    });
    api.alarms.create('vibe-tab-lifecycle', { periodInMinutes: 1 });

    api.runtime.onMessage.addListener((m, s, reply) => {
      if (m?.type === 'vibeLifecycleTouched' && s.id === api.runtime.id && s.tab?.id !== undefined) {
        protect(s.tab.id);
        return false;
      }
      if (m?.type !== 'vibeLifecycle' || s.id !== api.runtime.id || s.url !== api.runtime.getURL('settings.html')) {
        return false;
      }
      (async () => {
        await load();
        if (m.action === 'legacy') {
          return { ...(await status()), legacyPreview: await legacyPreview() };
        } else if (m.action === 'adopt') {
          if (m.confirmed !== true) throw Error('Confirmation required');
          const adopted = await adopt(m.items);
          return { ...(await status()), adopted };
        } else if (m.action === 'save') {
          cfg = normalize(m.settings);
          changed();
          await api.storage.local.set({ [KEYS.settings]: cfg });
          nextSweep = 0;
          kick();
        } else if (m.action === 'run') {
          await run();
        } else if (m.action === 'preview') {
          await run(true);
        } else if (m.action === 'exportArchive') {
          return {
            ...(await status()),
            archiveFull: archive
              .filter((x) => ['closed', 'uncertain', 'restored'].includes(x.state))
              .slice()
              .reverse(),
          };
        } else if (m.action === 'restore') {
          const x = archive.find((z) => z.id === m.id && ['closed', 'uncertain'].includes(z.state));
          if (!x || !safeUrl(x.url) || now() - x.at >= cfg.retentionDays * 86_400_000 || restoring.has(x.id)) {
            throw Error('Invalid or busy archive');
          }
          restoring.add(x.id);
          try {
            await api.tabs.create({ url: x.url, active: true });
            x.state = 'restored';
            await saveArchive();
          } finally {
            restoring.delete(x.id);
          }
        } else if (m.action === 'clear') {
          if (running || restoring.size) throw Error('Archive busy');
          archive = [];
          await saveArchive();
        } else if (m.action === 'resetTotals') {
          totals = emptyTotals();
          await saveTotals();
        } else if (m.action !== 'get') {
          throw Error('Unknown action');
        }
        return status();
      })().then(
        (x) => reply({ ok: true, ...x }),
        (e) => reply({ ok: false, error: String(e.message) })
      );
      return true;
    });

    load().then(() => kick(2000)).catch(() => {});
  }

  return { install, create, operation, status, run, created, markRead, legacyPreview, runLegacyTicket, prepareReload };
}
