// Standalone Apache-2.0 MV3 service worker for Vibe Browser MCP Enhanced.
import { createLifecycle as createTabLifecycle } from './vibe-tab-lifecycle.mjs';
import { createIsolatedRuntime } from './isolated-io.mjs';
import { createRelayClient } from './relay-client.mjs';
import { createToolDispatcher, TOOL_CATALOG, EXTENSION_REVISION } from './tools-core.mjs';

const RELAY_CFG_KEY = 'vibeEnhancedRelayConfigV1';
const DEFAULT_RELAY_CFG = Object.freeze({
  enabled: true,
  relayUrl: 'ws://127.0.0.1:19889',
});

const bootId = crypto.randomUUID();
const manifestVersion = chrome.runtime.getManifest?.()?.version || '0.3.6';

// Refcounted chrome.debugger lease manager shared by tools-core and isolated-io.
function createCdpLeaseManager(api) {
  const counts = new Map();
  const attaching = new Map();

  api.debugger.onDetach.addListener((source) => {
    if (typeof source?.tabId === 'number') {
      counts.delete(source.tabId);
      attaching.delete(source.tabId);
    }
  });

  async function acquire(tabId) {
    const cur = counts.get(tabId) || 0;
    if (cur > 0) {
      counts.set(tabId, cur + 1);
      return true;
    }
    if (!attaching.has(tabId)) {
      attaching.set(
        tabId,
        api.debugger
          .attach({ tabId }, '1.3')
          .then(() => {
            counts.set(tabId, 1);
            return true;
          })
          .finally(() => attaching.delete(tabId))
      );
    } else {
      await attaching.get(tabId);
      counts.set(tabId, (counts.get(tabId) || 0) + 1);
      return true;
    }
    return attaching.get(tabId);
  }

  async function release(tabId) {
    const cur = counts.get(tabId) || 0;
    if (cur <= 1) {
      counts.delete(tabId);
      await api.debugger.detach({ tabId }).catch(() => {});
    } else {
      counts.set(tabId, cur - 1);
    }
  }

  function send(tabId, method, params = {}) {
    return api.debugger.sendCommand({ tabId }, method, params);
  }

  return { acquire, release, send };
}

function normalizeRelayUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return DEFAULT_RELAY_CFG.relayUrl;
  try {
    const u = new URL(s);
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return DEFAULT_RELAY_CFG.relayUrl;
    return u.toString().replace(/\/$/, '');
  } catch {
    return DEFAULT_RELAY_CFG.relayUrl;
  }
}

async function loadRelayConfig() {
  try {
    const res = await chrome.storage.local.get(RELAY_CFG_KEY);
    const saved = res?.[RELAY_CFG_KEY] || {};
    return {
      enabled: saved.enabled !== false,
      relayUrl: normalizeRelayUrl(saved.relayUrl || DEFAULT_RELAY_CFG.relayUrl),
    };
  } catch {
    return { ...DEFAULT_RELAY_CFG };
  }
}

const lifecycle = createTabLifecycle(chrome);
lifecycle.install();

const cdp = createCdpLeaseManager(chrome);
const isolatedIo = createIsolatedRuntime(chrome, cdp);
const dispatcher = createToolDispatcher({
  api: chrome,
  cdp,
  lifecycle,
  isolatedIo,
  bootId,
  manifestVersion,
});

const relay = createRelayClient({
  wsUrl: DEFAULT_RELAY_CFG.relayUrl,
  getTools: () => TOOL_CATALOG,
  onCallTool: (name, args) => dispatcher.callTool(name, args),
});

let relayConfig = { ...DEFAULT_RELAY_CFG };

async function applyRelayConfig(nextCfg) {
  relayConfig = {
    enabled: nextCfg.enabled !== false,
    relayUrl: normalizeRelayUrl(nextCfg.relayUrl),
  };
  await chrome.storage.local.set({ [RELAY_CFG_KEY]: relayConfig });
  if (relayConfig.enabled) relay.start(relayConfig.relayUrl);
  else relay.stop();
  return { config: relayConfig, relay: relay.status() };
}

async function bootstrap() {
  relayConfig = await loadRelayConfig();
  if (relayConfig.enabled) {
    relay.start(relayConfig.relayUrl);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create('vibe-enhanced-keepalive', { periodInMinutes: 1 });
  bootstrap().catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('vibe-enhanced-keepalive', { periodInMinutes: 1 });
  bootstrap().catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'vibe-enhanced-keepalive' && relayConfig.enabled) {
    const st = relay.status();
    if (st.state === 'disabled' || st.state === 'error') {
      relay.start(relayConfig.relayUrl);
    }
  }
});

chrome.action?.onClicked?.addListener(() => {
  chrome.runtime.openOptionsPage().catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || msg?.type !== 'vibeEnhancedExt') return false;
  (async () => {
    if (msg.action === 'getStatus') {
      return {
        ok: true,
        revision: EXTENSION_REVISION,
        version: manifestVersion,
        boot: bootId,
        config: relayConfig,
        relay: relay.status(),
        lifecycle: await lifecycle.status(),
      };
    }
    if (msg.action === 'saveRelayConfig') {
      const res = await applyRelayConfig(msg.config || {});
      return { ok: true, ...res };
    }
    if (msg.action === 'reconnect') {
      relayConfig = await loadRelayConfig();
      if (relayConfig.enabled) relay.start(relayConfig.relayUrl);
      else relay.stop();
      return { ok: true, config: relayConfig, relay: relay.status() };
    }
    throw new Error(`Unknown action: ${msg.action}`);
  })().then(reply, (e) => reply({ ok: false, error: String(e?.message || e) }));
  return true;
});

chrome.alarms.create('vibe-enhanced-keepalive', { periodInMinutes: 1 });
bootstrap().catch(() => {});
