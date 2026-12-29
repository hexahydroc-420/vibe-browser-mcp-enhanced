// Vibe Browser MCP Enhanced — Extension Settings Bridge (MV3 CSP-safe, no innerHTML/eval)
export const UI_CONFIG_KEY = 'vibeEnhancedUiConfigV1';
export const DEFAULT_ENDPOINT = 'http://127.0.0.1:8788';

export const FEATURE_TOGGLE_SPECS = [
  ['webArchiveEnabled', 'Web アーカイブ機能（リンク切れ救済・差分比較）'],
  ['youtubeBundleEnabled', 'YouTube 字幕・メタ情報一括取得'],
  ['mediaInspectEnabled', '画像・PDF・音声・動画解析'],
  ['isolatedVirtualIoEnabled', '仮想キーボード・仮想マウス・音声（OS非干渉）'],
  ['autoThrottleEnabled', '自動リソース制限・メイン音声途切れ保護'],
  ['challengeAutoCloseEnabled', '検索 CAPTCHA タブの自動整理（非アクティブ時）'],
  ['cloudOffloadEnabled', '負荷時の外部オフロード判定'],
];

export const PRESET_OPTIONS = [
  {
    id: 'desktop-quiet',
    label: '在席・静音',
    desc: '普段の作業・音声再生を優先',
    patch: {
      features: { autoThrottleEnabled: true },
      tabLedger: { enabled: true, ttlMinutes: 20, maxOpen: 20, minIdleSeconds: 60, sweepIntervalSeconds: 60 },
      search: { localSearchMode: 'fallback', defaultEngines: ['google', 'bing', 'brave'], cacheTtlSeconds: 60, maxPerEngine: 5 },
      archive: { defaultProviders: 'auto', defaultArchiveFallback: false, allowBrowserEscalation: true, timeoutMs: 15000 },
      concurrency: { ramMinAvailableMib: 1800, ramMaxUsedPct: 92, cpuMaxPct: 90, igpuEdgeMaxPct: 50, igpuMaxPct: 65, igpuMinFreeVramMib: 96, maxPublicConcurrency: 4, maxBrowserConcurrency: 3 },
      response: { defaultProfile: 'full' },
    },
  },
  {
    id: 'balanced',
    label: '標準バランス',
    desc: '日常利用と AI 調査を両立',
    patch: {
      features: { autoThrottleEnabled: true },
      tabLedger: { enabled: true, ttlMinutes: 60, maxOpen: 24, minIdleSeconds: 60, sweepIntervalSeconds: 60 },
      search: { localSearchMode: 'fallback', defaultEngines: ['google', 'bing', 'brave'], cacheTtlSeconds: 120, maxPerEngine: 6 },
      archive: { defaultProviders: 'auto', defaultArchiveFallback: false, allowBrowserEscalation: true, timeoutMs: 15000 },
      concurrency: { ramMinAvailableMib: 1536, ramMaxUsedPct: 94, cpuMaxPct: 92, igpuEdgeMaxPct: 70, igpuMaxPct: 80, igpuMinFreeVramMib: 48, maxPublicConcurrency: 6, maxBrowserConcurrency: 3 },
      response: { defaultProfile: 'full' },
    },
  },
  {
    id: 'research-turbo',
    label: '高速調査',
    desc: '集中調査・並列読込を強化',
    patch: {
      features: { autoThrottleEnabled: true },
      tabLedger: { enabled: true, ttlMinutes: 120, maxOpen: 32, minIdleSeconds: 60, sweepIntervalSeconds: 60 },
      search: { localSearchMode: 'fallback', defaultEngines: ['google', 'bing', 'brave'], cacheTtlSeconds: 180, maxPerEngine: 8 },
      archive: { defaultProviders: 'fast', defaultArchiveFallback: false, allowBrowserEscalation: true, timeoutMs: 12000 },
      concurrency: { ramMinAvailableMib: 1024, ramMaxUsedPct: 95, cpuMaxPct: 95, igpuEdgeMaxPct: 85, igpuMaxPct: 90, igpuMinFreeVramMib: 32, maxPublicConcurrency: 8, maxBrowserConcurrency: 4 },
      response: { defaultProfile: 'research' },
    },
  },
  {
    id: 'away-max-resource',
    label: '外出・最高リソース',
    desc: 'タブ保持優先＋最大並列',
    patch: {
      features: { autoThrottleEnabled: true },
      tabLedger: { enabled: false, ttlMinutes: 1440, maxOpen: 32, minIdleSeconds: 60, sweepIntervalSeconds: 60 },
      search: { localSearchMode: 'fallback', defaultEngines: ['google', 'bing', 'brave'], cacheTtlSeconds: 300, maxPerEngine: 8 },
      archive: { defaultProviders: 'auto', defaultArchiveFallback: false, allowBrowserEscalation: true, timeoutMs: 20000 },
      concurrency: { ramMinAvailableMib: 768, ramMaxUsedPct: 97, cpuMaxPct: 98, igpuEdgeMaxPct: 95, igpuMaxPct: 98, igpuMinFreeVramMib: 32, maxPublicConcurrency: 8, maxBrowserConcurrency: 4 },
      response: { defaultProfile: 'full' },
    },
  },
];

export const SEARCH_ENGINES = [
  ['google', 'Google'],
  ['bing', 'Bing'],
  ['brave', 'Brave'],
  ['startpage', 'Startpage'],
  ['yahoo', 'Yahoo! JAPAN'],
];

export const SEARCH_MODE_OPTIONS = [
  ['enabled', 'enabled（ローカル検索を通常利用）'],
  ['fallback', 'fallback（外部検索MCP優先・フォールバックのみ）'],
  ['disabled', 'disabled（ローカル検索を無効化）'],
];

export const PROFILE_OPTIONS = [
  ['full', 'full（全ツール公開）'],
  ['core', 'core（主要操作・調査ツール）'],
  ['research', 'research（調査・取得・アーカイブ特化）'],
];

export const ARCHIVE_PROVIDER_OPTIONS = [
  ['auto', 'auto（Arquivo + Wayback + Common Crawl）'],
  ['fast', 'fast（Arquivo + Wayback のみ・高速）'],
  ['all', 'all（全プロバイダ：Megalodon / Ghostarchive 含む）'],
];

export function normalizeEndpoint(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return DEFAULT_ENDPOINT;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return DEFAULT_ENDPOINT;
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return DEFAULT_ENDPOINT;
    return u.origin;
  } catch {
    return DEFAULT_ENDPOINT;
  }
}

export async function loadUiConfig() {
  try {
    const res = await chrome.storage.local.get(UI_CONFIG_KEY);
    const c = res?.[UI_CONFIG_KEY] || {};
    return {
      endpoint: normalizeEndpoint(c.endpoint || DEFAULT_ENDPOINT),
      bearerToken: typeof c.bearerToken === 'string' ? c.bearerToken : '',
    };
  } catch {
    return { endpoint: DEFAULT_ENDPOINT, bearerToken: '' };
  }
}

export async function saveUiConfig(cfg) {
  const next = {
    endpoint: normalizeEndpoint(cfg?.endpoint || DEFAULT_ENDPOINT),
    bearerToken: typeof cfg?.bearerToken === 'string' ? cfg.bearerToken.trim() : '',
  };
  await chrome.storage.local.set({ [UI_CONFIG_KEY]: next });
  return next;
}

async function apiFetch(cfg, path, { method = 'GET', body } = {}) {
  const headers = {};
  if (cfg?.bearerToken) {
    headers.Authorization = `Bearer ${cfg.bearerToken}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const resp = await fetch(`${normalizeEndpoint(cfg?.endpoint)}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  let data = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }
  if (!resp.ok || !data?.ok) {
    const detail = Array.isArray(data?.errors)
      ? data.errors.join('; ')
      : (data?.error || `HTTP ${resp.status}`);
    const err = new Error(detail);
    err.status = resp.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function fetchEnhancedSettings(cfg) {
  return apiFetch(cfg, '/api/enhanced-settings', { method: 'GET' });
}

export function saveEnhancedSettings(cfg, patch) {
  return apiFetch(cfg, '/api/enhanced-settings', { method: 'POST', body: patch });
}

export function resetEnhancedSettings(cfg) {
  return apiFetch(cfg, '/api/enhanced-settings/reset', { method: 'POST', body: {} });
}

export function runEnhancedAction(cfg, action) {
  return apiFetch(cfg, '/api/enhanced-settings/action', { method: 'POST', body: { action } });
}

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null) continue;
    if (k === 'text') node.textContent = String(v);
    else if (k === 'className') node.className = String(v);
    else if (k === 'style') node.style.cssText = String(v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const c of Array.isArray(children) ? children : [children]) {
    if (c === null || c === undefined || c === false) continue;
    node.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

export function formatStatusSummary(data) {
  const st = data?.status;
  if (!st) return 'MCP サーバー未接続（状態を取得できません）';
  const tl = st.tabLedger || {};
  const ad = st.adaptive || {};
  const sr = st.search || {};
  const ar = st.archive || {};
  const caches = ar.caches || {};
  const ft = data?.settings?.features || {};
  const onCount = FEATURE_TOGGLE_SPECS.filter(([k]) => ft[k] !== false).length;
  return [
    `接続: ${st.connected ? '拡張機能接続済' : '拡張機能未接続'} | ツール数: ${st.totalTools ?? '?'} (拡張キャッシュ: ${st.cachedTools ?? '?'})`,
    `機能スイッチ: ${onCount}/${FEATURE_TOGGLE_SPECS.length} 有効 | 認証: ${st.auth?.enabled ? 'Bearer必須' : 'Loopbackオープン'} | プロファイル: ${data?.settings?.response?.defaultProfile ?? 'full'}`,
    `MCPタブ台帳: ${tl.enabled === false ? '無効' : '有効'} | 追跡 ${tl.tracked ?? 0}件 (research ${tl.researchCount ?? 0} / interactive ${tl.interactiveCount ?? 0} / user移管 ${tl.userPromotedCount ?? 0})`,
    `台帳累計: TTL閉鎖 ${tl.autoClosedTtl ?? 0} / LRU閉鎖 ${tl.autoClosedLru ?? 0} / sweep ${tl.sweepRuns ?? 0}回`,
    `並列制御: public=${ad.public ?? '?'} / browser=${ad.browser ?? '?'} / reason=${ad.reason ?? '?'} (EWMA ${ad.readEwmaMs ?? 0}ms)`,
    `検索: mode=${sr.localSearchMode ?? '?'} / engines=[${(sr.defaultEngines || []).join(',')}] / cache=${sr.cacheEntries ?? 0}件 (hit ${sr.cacheHits ?? 0})`,
    `アーカイブ: default=${ar.config?.defaultProviders ?? 'auto'} / lookup cache=${caches.lookup?.entries ?? 0}件 / read cache=${caches.read?.entries ?? 0}件 / SPN2=${ar.spn2Configured ? '設定済' : '未設定'}`,
  ].join('\n');
}

export function readMcpFormValues(fields) {
  const engines = [];
  for (const [id] of SEARCH_ENGINES) {
    if (fields.engineBoxes[id]?.checked) engines.push(id);
  }
  const features = {};
  if (fields.featureBoxes) {
    for (const [k] of FEATURE_TOGGLE_SPECS) {
      if (fields.featureBoxes[k]) features[k] = !!fields.featureBoxes[k].checked;
    }
  }
  return {
    ...(Object.keys(features).length ? { features } : {}),
    tabLedger: {
      enabled: !!fields.tlEnabled.checked,
      ttlMinutes: Number(fields.tlTtlMinutes.value),
      maxOpen: Number(fields.tlMaxOpen.value),
      minIdleSeconds: Number(fields.tlMinIdleSeconds.value),
      sweepIntervalSeconds: Number(fields.tlSweepIntervalSeconds.value),
    },
    search: {
      localSearchMode: fields.srMode.value,
      defaultEngines: engines,
      cacheTtlSeconds: Number(fields.srCacheTtlSeconds.value),
      maxPerEngine: Number(fields.srMaxPerEngine.value),
    },
    archive: {
      defaultProviders: fields.arDefaultProviders.value,
      defaultArchiveFallback: !!fields.arDefaultFallback.checked,
      allowBrowserEscalation: !!fields.arAllowBrowserEscalation.checked,
      timeoutMs: Number(fields.arTimeoutMs.value),
    },
    concurrency: {
      ramMinAvailableMib: Number(fields.ccRamMinAvailableMib.value),
      ramMaxUsedPct: Number(fields.ccRamMaxUsedPct.value),
      cpuMaxPct: Number(fields.ccCpuMaxPct.value),
      igpuEdgeMaxPct: Number(fields.ccIgpuEdgeMaxPct.value),
      igpuMaxPct: Number(fields.ccIgpuMaxPct.value),
      igpuMinFreeVramMib: Number(fields.ccIgpuMinFreeVramMib.value),
      maxPublicConcurrency: Number(fields.ccMaxPublicConcurrency.value),
      maxBrowserConcurrency: Number(fields.ccMaxBrowserConcurrency.value),
    },
    response: {
      defaultProfile: fields.rsDefaultProfile.value,
    },
  };
}

export function applyMcpSettingsToForm(fields, settings) {
  if (!settings) return;
  if (fields.featureBoxes) {
    const f = settings.features || {};
    for (const [k] of FEATURE_TOGGLE_SPECS) {
      if (fields.featureBoxes[k]) fields.featureBoxes[k].checked = f[k] !== false;
    }
  }
  if (settings.tabLedger) {
    fields.tlEnabled.checked = !!settings.tabLedger.enabled;
    fields.tlTtlMinutes.value = String(settings.tabLedger.ttlMinutes);
    fields.tlMaxOpen.value = String(settings.tabLedger.maxOpen);
    fields.tlMinIdleSeconds.value = String(settings.tabLedger.minIdleSeconds);
    fields.tlSweepIntervalSeconds.value = String(settings.tabLedger.sweepIntervalSeconds);
  }
  if (settings.search) {
    fields.srMode.value = settings.search.localSearchMode || 'enabled';
    const set = new Set(settings.search.defaultEngines || ['google', 'bing', 'brave']);
    for (const [id] of SEARCH_ENGINES) {
      if (fields.engineBoxes[id]) fields.engineBoxes[id].checked = set.has(id);
    }
    fields.srCacheTtlSeconds.value = String(settings.search.cacheTtlSeconds);
    fields.srMaxPerEngine.value = String(settings.search.maxPerEngine);
  }
  if (settings.archive) {
    fields.arDefaultProviders.value = settings.archive.defaultProviders || 'auto';
    fields.arDefaultFallback.checked = !!settings.archive.defaultArchiveFallback;
    fields.arAllowBrowserEscalation.checked = !!settings.archive.allowBrowserEscalation;
    fields.arTimeoutMs.value = String(settings.archive.timeoutMs);
  }
  if (settings.concurrency) {
    fields.ccRamMinAvailableMib.value = String(settings.concurrency.ramMinAvailableMib);
    fields.ccRamMaxUsedPct.value = String(settings.concurrency.ramMaxUsedPct);
    fields.ccCpuMaxPct.value = String(settings.concurrency.cpuMaxPct);
    fields.ccIgpuEdgeMaxPct.value = String(settings.concurrency.igpuEdgeMaxPct);
    fields.ccIgpuMaxPct.value = String(settings.concurrency.igpuMaxPct);
    fields.ccIgpuMinFreeVramMib.value = String(settings.concurrency.igpuMinFreeVramMib);
    fields.ccMaxPublicConcurrency.value = String(settings.concurrency.maxPublicConcurrency);
    fields.ccMaxBrowserConcurrency.value = String(settings.concurrency.maxBrowserConcurrency);
  }
  if (settings.response) {
    fields.rsDefaultProfile.value = settings.response.defaultProfile || 'full';
  }
}

export function validateClientSideMcpForm(payload) {
  const errs = [];
  if (!Array.isArray(payload.search.defaultEngines) || payload.search.defaultEngines.length < 1 || payload.search.defaultEngines.length > 4) {
    errs.push('検索エンジンは 1〜4 個選択してください。');
  }
  return errs;
}

export function downloadJsonFile(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
