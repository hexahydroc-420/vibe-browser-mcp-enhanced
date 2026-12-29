import {
  DEFAULT_ENDPOINT,
  FEATURE_TOGGLE_SPECS,
  PRESET_OPTIONS,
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
const relayUrl = document.getElementById('relayUrl');
const relayStatusOut = document.getElementById('relayStatusOut');

const mcpEndpoint = document.getElementById('mcpEndpoint');
const mcpToken = document.getElementById('mcpToken');
const mcpStatusOut = document.getElementById('mcpStatusOut');

const saveSimpleBtn = document.getElementById('saveSimpleBtn');
const saveDevBtn = document.getElementById('saveDevBtn');
const reconnectBtn = document.getElementById('reconnectBtn');
const sweepTabsBtn = document.getElementById('sweepTabsBtn');
const refreshBtn = document.getElementById('refreshBtn');

const featureBoxes = {};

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
          applyFeatures(res.settings?.features);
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
    applyFeatures(data.settings?.features);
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
      const res = await saveEnhancedSettings(cfg, { features: collectFeatures() });
      mcpStatusOut.textContent = formatStatusSummary(res);
      showBanner('リレー設定と機能スイッチを保存しました。', true);
    } catch {
      showBanner('リレー設定を保存しました（HTTP MCP は未接続のため機能スイッチは未反映）。', true);
    }
    await refreshRelay();
  } catch (e) {
    showBanner(`保存エラー: ${e.message}`, false);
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
    await Promise.allSettled([refreshRelay(), refreshMcp(next)]);
    showBanner('開発者接続設定を保存して再取得しました。', true);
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
