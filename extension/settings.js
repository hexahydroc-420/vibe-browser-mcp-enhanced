import {
  DEFAULT_ENDPOINT,
  FEATURE_TOGGLE_SPECS,
  PRESET_OPTIONS,
  SEARCH_ENGINES,
  SEARCH_MODE_OPTIONS,
  PROFILE_OPTIONS,
  ARCHIVE_PROVIDER_OPTIONS,
  el,
  loadUiConfig,
  saveUiConfig,
  normalizeEndpoint,
  fetchEnhancedSettings,
  saveEnhancedSettings,
  runEnhancedAction,
  formatStatusSummary,
} from './vibe-enhanced-settings.mjs';

const banner = document.getElementById('banner');
const presetGrid = document.getElementById('presetGrid');
const featureList = document.getElementById('featureList');

const relayBadge = document.getElementById('relayBadge');
const relayEnabled = document.getElementById('relayEnabled');
const basicTlEnabled = document.getElementById('basicTlEnabled');
const relayUrl = document.getElementById('relayUrl');
const relayStatusOut = document.getElementById('relayStatusOut');

const mcpEndpoint = document.getElementById('mcpEndpoint');
const mcpToken = document.getElementById('mcpToken');
const mcpStatusOut = document.getElementById('mcpStatusOut');

const advSrMode = document.getElementById('advSrMode');
const advEnginesWrap = document.getElementById('advEnginesWrap');
const advSrMaxPerEngine = document.getElementById('advSrMaxPerEngine');
const advArProviders = document.getElementById('advArProviders');
const advArFallback = document.getElementById('advArFallback');
const advArEscalation = document.getElementById('advArEscalation');
const advTlTtlMinutes = document.getElementById('advTlTtlMinutes');
const advTlMaxOpen = document.getElementById('advTlMaxOpen');
const advCcMaxPublic = document.getElementById('advCcMaxPublic');
const advCcMaxBrowser = document.getElementById('advCcMaxBrowser');

const advRsProfile = document.getElementById('advRsProfile');
const advSrCacheTtl = document.getElementById('advSrCacheTtl');
const advArTimeoutMs = document.getElementById('advArTimeoutMs');
const advTlMinIdle = document.getElementById('advTlMinIdle');
const advTlSweepInterval = document.getElementById('advTlSweepInterval');

const saveSimpleBtn = document.getElementById('saveSimpleBtn');
const saveDetailBtn = document.getElementById('saveDetailBtn');
const saveDevBtn = document.getElementById('saveDevBtn');
const reconnectBtn = document.getElementById('reconnectBtn');
const sweepTabsBtn = document.getElementById('sweepTabsBtn');
const refreshBtn = document.getElementById('refreshBtn');

const featureBoxes = {};
const engineBoxes = {};

function showBanner(msg, ok = true) {
  banner.style.display = 'block';
  banner.textContent = msg;
  banner.style.background = ok ? '#ecfdf5' : '#fef2f2';
  banner.style.color = ok ? '#065f46' : '#991b1b';
  banner.style.border = `1px solid ${ok ? '#6ee7b7' : '#fca5a5'}`;
}

function sendExt(action, payload = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'vibeEnhancedExt', action, ...payload }, (res) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(res);
    });
  });
}

function populateSelect(selectEl, options) {
  selectEl.replaceChildren(...options.map(([value, text]) => el('option', { value, text })));
}
populateSelect(advSrMode, SEARCH_MODE_OPTIONS);
populateSelect(advRsProfile, PROFILE_OPTIONS);
populateSelect(advArProviders, ARCHIVE_PROVIDER_OPTIONS);

for (const [id, label] of SEARCH_ENGINES) {
  const cb = el('input', { type: 'checkbox', id: `eng_${id}` });
  engineBoxes[id] = cb;
  advEnginesWrap.append(
    el('label', { for: `eng_${id}` }, [cb, document.createTextNode(label)])
  );
}

// Build preset buttons
for (const preset of PRESET_OPTIONS) {
  presetGrid.append(
    el('button', {
      type: 'button',
      className: 'preset-btn',
      onClick: async () => {
        try {
          const cfg = await loadUiConfig();
          const res = await saveEnhancedSettings(cfg, preset.patch);
          applySettings(res.settings);
          mcpStatusOut.textContent = formatStatusSummary(res);
          showBanner(`プリセット「${preset.label}」を適用しました。`, true);
        } catch (e) {
          showBanner(`プリセット適用にはローカル HTTP MCP 接続が必要です: ${e.message}`, false);
        }
      },
    }, [
      el('strong', { text: preset.label }),
      el('span', { text: preset.desc }),
    ])
  );
}

// Build feature ON/OFF toggles
for (const [k, label] of FEATURE_TOGGLE_SPECS) {
  const cb = el('input', { type: 'checkbox', id: `feat_${k}` });
  cb.checked = true;
  featureBoxes[k] = cb;
  featureList.append(
    el('div', { className: 'row' }, [
      el('label', { for: `feat_${k}`, text: label }),
      cb,
    ])
  );
}

function applyFeatures(features = {}) {
  for (const [k] of FEATURE_TOGGLE_SPECS) {
    if (featureBoxes[k]) featureBoxes[k].checked = features[k] !== false;
  }
}

function applyDetailSettings(settings = {}) {
  if (settings.tabLedger) {
    basicTlEnabled.checked = settings.tabLedger.enabled !== false;
    if (settings.tabLedger.ttlMinutes !== undefined) advTlTtlMinutes.value = String(settings.tabLedger.ttlMinutes);
    if (settings.tabLedger.maxOpen !== undefined) advTlMaxOpen.value = String(settings.tabLedger.maxOpen);
    if (settings.tabLedger.minIdleSeconds !== undefined) advTlMinIdle.value = String(settings.tabLedger.minIdleSeconds);
    if (settings.tabLedger.sweepIntervalSeconds !== undefined) advTlSweepInterval.value = String(settings.tabLedger.sweepIntervalSeconds);
  }
  if (settings.search) {
    if (settings.search.localSearchMode) advSrMode.value = settings.search.localSearchMode;
    const selectedEngines = new Set(settings.search.defaultEngines || ['google', 'bing', 'brave']);
    for (const [id] of SEARCH_ENGINES) {
      if (engineBoxes[id]) engineBoxes[id].checked = selectedEngines.has(id);
    }
    if (settings.search.maxPerEngine !== undefined) advSrMaxPerEngine.value = String(settings.search.maxPerEngine);
    if (settings.search.cacheTtlSeconds !== undefined) advSrCacheTtl.value = String(settings.search.cacheTtlSeconds);
  }
  if (settings.response?.defaultProfile) {
    advRsProfile.value = settings.response.defaultProfile;
  }
  if (settings.archive) {
    if (settings.archive.defaultProviders) advArProviders.value = settings.archive.defaultProviders;
    advArFallback.checked = !!settings.archive.defaultArchiveFallback;
    advArEscalation.checked = settings.archive.allowBrowserEscalation !== false;
    if (settings.archive.timeoutMs !== undefined) advArTimeoutMs.value = String(settings.archive.timeoutMs);
  }
  if (settings.concurrency) {
    if (settings.concurrency.maxPublicConcurrency !== undefined) {
      advCcMaxPublic.value = String(settings.concurrency.maxPublicConcurrency);
    }
    if (settings.concurrency.maxBrowserConcurrency !== undefined) {
      advCcMaxBrowser.value = String(settings.concurrency.maxBrowserConcurrency);
    }
  }
}

function applySettings(settings = {}) {
  applyFeatures(settings?.features);
  applyDetailSettings(settings);
}

function collectIntInRange(inputEl, min, max) {
  const v = Number(inputEl.value);
  return Number.isInteger(v) && v >= min && v <= max ? v : undefined;
}

function collectDetailPatch() {
  const engines = [];
  for (const [id] of SEARCH_ENGINES) {
    if (engineBoxes[id]?.checked) engines.push(id);
  }
  if (engines.length < 1 || engines.length > 4) {
    throw new Error('検索エンジンは 1〜4 個選択してください。');
  }
  const search = { localSearchMode: advSrMode.value, defaultEngines: engines };
  const maxPerEngine = collectIntInRange(advSrMaxPerEngine, 1, 8);
  if (maxPerEngine !== undefined) search.maxPerEngine = maxPerEngine;

  const archive = {
    defaultProviders: advArProviders.value,
    defaultArchiveFallback: !!advArFallback.checked,
    allowBrowserEscalation: !!advArEscalation.checked,
  };

  const tabLedger = {};
  const ttlMinutes = collectIntInRange(advTlTtlMinutes, 1, 1440);
  const maxOpen = collectIntInRange(advTlMaxOpen, 1, 32);
  if (ttlMinutes !== undefined) tabLedger.ttlMinutes = ttlMinutes;
  if (maxOpen !== undefined) tabLedger.maxOpen = maxOpen;

  const concurrency = {};
  const maxPublic = collectIntInRange(advCcMaxPublic, 1, 8);
  const maxBrowser = collectIntInRange(advCcMaxBrowser, 1, 4);
  if (maxPublic !== undefined) concurrency.maxPublicConcurrency = maxPublic;
  if (maxBrowser !== undefined) concurrency.maxBrowserConcurrency = maxBrowser;

  const patch = { search, archive };
  if (Object.keys(tabLedger).length) patch.tabLedger = tabLedger;
  if (Object.keys(concurrency).length) patch.concurrency = concurrency;
  return patch;
}

function collectAdvancedPatch() {
  const patch = {
    response: { defaultProfile: advRsProfile.value },
  };
  const cacheTtl = collectIntInRange(advSrCacheTtl, 0, 600);
  if (cacheTtl !== undefined) patch.search = { cacheTtlSeconds: cacheTtl };

  const timeoutMs = collectIntInRange(advArTimeoutMs, 3000, 60000);
  if (timeoutMs !== undefined) patch.archive = { timeoutMs };

  const tabLedger = {};
  const minIdle = collectIntInRange(advTlMinIdle, 10, 3600);
  const sweepInterval = collectIntInRange(advTlSweepInterval, 15, 600);
  if (minIdle !== undefined) tabLedger.minIdleSeconds = minIdle;
  if (sweepInterval !== undefined) tabLedger.sweepIntervalSeconds = sweepInterval;
  if (Object.keys(tabLedger).length) patch.tabLedger = tabLedger;

  return patch;
}

function collectFeatures() {
  const out = {};
  for (const [k] of FEATURE_TOGGLE_SPECS) {
    if (featureBoxes[k]) out[k] = !!featureBoxes[k].checked;
  }
  return out;
}

function renderRelay(res) {
  if (!res?.ok) {
    relayBadge.className = 'badge warn';
    relayBadge.textContent = 'error';
    relayStatusOut.textContent = res?.error || 'Failed to read extension status';
    return;
  }
  const st = res.relay || {};
  relayEnabled.checked = res.config?.enabled !== false;
  relayUrl.value = res.config?.relayUrl || 'ws://127.0.0.1:19889';
  relayBadge.textContent = st.state || 'unknown';
  relayBadge.className = st.state === 'connected' ? 'badge ok' : 'badge warn';
  const lines = [
    `State        : ${st.state || 'unknown'}`,
    `Relay URL    : ${st.wsUrl || '-'}`,
    `Relay Version: ${st.relayVersion || '(waiting for pong)'}`,
    `Tools        : ${st.toolCount ?? 0}`,
    `Extension    : v${res.version || '0.3.6'} (${res.revision || 'standalone'})`,
    `Last Error   : ${st.lastError || 'none'}`,
  ];
  if (res.lifecycle) {
    lines.push(`Tabs         : total=${res.lifecycle.total ?? '?'}, managed=${res.lifecycle.managed ?? '?'}, legacy=${res.lifecycle.legacy ?? '?'}`);
  }
  relayStatusOut.textContent = lines.join('\n');
}

async function refreshRelay() {
  try {
    renderRelay(await sendExt('getStatus'));
  } catch (e) {
    renderRelay({ ok: false, error: e.message });
  }
}

async function refreshMcp(cfg) {
  try {
    const data = await fetchEnhancedSettings(cfg);
    applySettings(data.settings);
    mcpStatusOut.textContent = formatStatusSummary(data);
  } catch (e) {
    mcpStatusOut.textContent = `HTTP MCP unreachable: ${e.message}`;
  }
}

saveSimpleBtn.addEventListener('click', async () => {
  try {
    await sendExt('saveRelayConfig', {
      config: { enabled: relayEnabled.checked, relayUrl: relayUrl.value.trim() },
    });
    const cfg = await loadUiConfig();
    try {
      const res = await saveEnhancedSettings(cfg, {
        features: collectFeatures(),
        tabLedger: { enabled: !!basicTlEnabled.checked },
      });
      applySettings(res.settings);
      mcpStatusOut.textContent = formatStatusSummary(res);
      showBanner('基本設定（リレー・タブ回収方針・機能スイッチ）を保存しました。', true);
    } catch {
      showBanner('リレー設定を保存しました（HTTP MCP は未接続のためサーバー側設定は未反映）。', true);
    }
    await refreshRelay();
  } catch (e) {
    showBanner(`保存エラー: ${e.message}`, false);
  }
});

saveDetailBtn.addEventListener('click', async () => {
  try {
    const patch = collectDetailPatch();
    const cfg = await loadUiConfig();
    const res = await saveEnhancedSettings(cfg, patch);
    applySettings(res.settings);
    mcpStatusOut.textContent = formatStatusSummary(res);
    showBanner('詳細設定を保存して反映しました。', true);
  } catch (e) {
    showBanner(`詳細設定の保存に失敗しました: ${e.message}`, false);
  }
});

saveDevBtn.addEventListener('click', async () => {
  try {
    await sendExt('saveRelayConfig', {
      config: { enabled: relayEnabled.checked, relayUrl: relayUrl.value.trim() },
    });
    const next = await saveUiConfig({
      endpoint: normalizeEndpoint(mcpEndpoint.value || DEFAULT_ENDPOINT),
      bearerToken: mcpToken.value || '',
    });
    mcpEndpoint.value = next.endpoint;
    let mcpSaved = false;
    try {
      const res = await saveEnhancedSettings(next, collectAdvancedPatch());
      applySettings(res.settings);
      mcpStatusOut.textContent = formatStatusSummary(res);
      mcpSaved = true;
    } catch (e) {
      mcpStatusOut.textContent = `HTTP MCP unreachable: ${e.message}`;
    }
    await refreshRelay();
    if (!mcpSaved) await refreshMcp(next);
    showBanner(
      mcpSaved
        ? '上級者向け設定（接続・ツールプロファイル・内部定数）を保存して再取得しました。'
        : '接続設定を保存しました（HTTP MCP 未接続のため内部定数は未反映）。',
      true
    );
  } catch (e) {
    showBanner(`保存エラー: ${e.message}`, false);
  }
});

reconnectBtn.addEventListener('click', async () => {
  try {
    await sendExt('reconnect');
    setTimeout(refreshRelay, 400);
    showBanner('ローカルリレーへ再接続を要求しました。', true);
  } catch (e) {
    showBanner(`再接続エラー: ${e.message}`, false);
  }
});

sweepTabsBtn.addEventListener('click', async () => {
  try {
    const cfg = await loadUiConfig();
    await runEnhancedAction(cfg, 'sweep_tabs');
    await refreshMcp(cfg);
    showBanner('MCP タブ整理を実行しました。', true);
  } catch (e) {
    showBanner(`タブ整理エラー: ${e.message}`, false);
  }
});

refreshBtn.addEventListener('click', async () => {
  const cfg = await loadUiConfig();
  await Promise.allSettled([refreshRelay(), refreshMcp(cfg)]);
});

(async () => {
  const cfg = await loadUiConfig();
  mcpEndpoint.value = cfg.endpoint || DEFAULT_ENDPOINT;
  mcpToken.value = cfg.bearerToken || '';
  await Promise.allSettled([refreshRelay(), refreshMcp(cfg)]);
})();
