import {
  DEFAULT_ENDPOINT,
  loadUiConfig,
  saveUiConfig,
  normalizeEndpoint,
  fetchEnhancedSettings,
  runEnhancedAction,
  formatStatusSummary,
} from './vibe-enhanced-settings.mjs';

const relayBadge = document.getElementById('relayBadge');
const relayEnabled = document.getElementById('relayEnabled');
const relayUrl = document.getElementById('relayUrl');
const relayStatusOut = document.getElementById('relayStatusOut');
const saveRelayBtn = document.getElementById('saveRelayBtn');
const reconnectBtn = document.getElementById('reconnectBtn');
const refreshBtn = document.getElementById('refreshBtn');

const mcpEndpoint = document.getElementById('mcpEndpoint');
const mcpToken = document.getElementById('mcpToken');
const saveMcpBtn = document.getElementById('saveMcpBtn');
const sweepTabsBtn = document.getElementById('sweepTabsBtn');
const mcpStatusOut = document.getElementById('mcpStatusOut');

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
    mcpStatusOut.textContent = formatStatusSummary(data);
  } catch (e) {
    mcpStatusOut.textContent = `HTTP MCP unreachable: ${e.message}`;
  }
}

saveRelayBtn.addEventListener('click', async () => {
  try {
    const res = await sendExt('saveRelayConfig', {
      config: { enabled: relayEnabled.checked, relayUrl: relayUrl.value.trim() },
    });
    if (res?.ok) await refreshRelay();
    else renderRelay(res);
  } catch (e) {
    renderRelay({ ok: false, error: e.message });
  }
});

reconnectBtn.addEventListener('click', async () => {
  try {
    await sendExt('reconnect');
    setTimeout(refreshRelay, 400);
  } catch (e) {
    renderRelay({ ok: false, error: e.message });
  }
});

refreshBtn.addEventListener('click', refreshRelay);

saveMcpBtn.addEventListener('click', async () => {
  const next = await saveUiConfig({
    endpoint: normalizeEndpoint(mcpEndpoint.value || DEFAULT_ENDPOINT),
    bearerToken: mcpToken.value || '',
  });
  mcpEndpoint.value = next.endpoint;
  await refreshMcp(next);
});

sweepTabsBtn.addEventListener('click', async () => {
  try {
    const cfg = await loadUiConfig();
    await runEnhancedAction(cfg, 'sweep_tabs');
    await refreshMcp(cfg);
  } catch (e) {
    mcpStatusOut.textContent = `Sweep error: ${e.message}`;
  }
});

(async () => {
  const cfg = await loadUiConfig();
  mcpEndpoint.value = cfg.endpoint || DEFAULT_ENDPOINT;
  mcpToken.value = cfg.bearerToken || '';
  await Promise.allSettled([refreshRelay(), refreshMcp(cfg)]);
})();
