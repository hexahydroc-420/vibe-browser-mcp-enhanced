import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const EXT_DIR = path.join(REPO_ROOT, 'extension');

const { createRelayClient } = await import(pathToFileURL(path.join(EXT_DIR, 'relay-client.mjs')).href);
const { createToolDispatcher, TOOL_CATALOG, EXTENSION_REVISION } = await import(
  pathToFileURL(path.join(EXT_DIR, 'tools-core.mjs')).href
);
const { createIsolatedRuntime } = await import(pathToFileURL(path.join(EXT_DIR, 'isolated-io.mjs')).href);

// Resolve WebSocket server from repo node_modules or fallback to skipping only if absent
let WebSocketImpl = globalThis.WebSocket;
let WebSocketServerImpl = null;
try {
  const wsMod = await import('ws');
  WebSocketServerImpl = wsMod.WebSocketServer;
  if (!WebSocketImpl) WebSocketImpl = wsMod.WebSocket;
} catch {
  try {
    const req = createRequire(import.meta.url);
    const wsMod = req('ws');
    WebSocketServerImpl = wsMod.WebSocketServer;
    if (!WebSocketImpl) WebSocketImpl = wsMod.WebSocket;
  } catch {
    // Handled in E2E test below.
  }
}

function makeMockEnv() {
  let nextId = 10;
  const tabs = new Map([
    [1, { id: 1, windowId: 1, active: true, highlighted: true, pinned: false, incognito: false, discarded: false, frozen: false, status: 'complete', title: 'Home', url: 'https://example.com/' }],
  ]);
  const owned = new Map();
  const cdpEvents = [];
  const api = {
    runtime: { id: 'standalone-test-ext' },
    tabs: {
      query: async (q = {}) => [...tabs.values()].filter((t) => (!q.active || t.active) && (!q.currentWindow || t.windowId === 1)),
      get: async (id) => {
        const t = tabs.get(id);
        if (!t) throw new Error(`No tab with id: ${id}`);
        return t;
      },
      update: async (id, patch) => {
        const t = tabs.get(id);
        if (!t) throw new Error(`No tab with id: ${id}`);
        Object.assign(t, patch);
        return t;
      },
      remove: async (id) => { tabs.delete(id); owned.delete(String(id)); },
      goBack: async () => {},
      goForward: async () => {},
      reload: async () => {},
    },
    windows: {
      update: async () => {},
    },
    storage: {
      session: {
        get: async () => ({ vibeTabLifecycleSessionV1: Object.fromEntries(owned) }),
      },
    },
    webNavigation: {
      getFrame: async ({ tabId }) => {
        const t = tabs.get(tabId);
        return t ? { documentId: `doc-${tabId}`, url: t.url } : null;
      },
    },
    scripting: {
      executeScript: async ({ target }) => [{ documentId: `doc-${target.tabId}`, result: { title: 'Snap', url: 'https://example.com/', headings: [], controls: [], text: 'hello' } }],
    },
  };
  const lifecycle = {
    create: async ({ url, active = false }) => {
      const id = ++nextId;
      const tab = {
        id,
        windowId: 1,
        active,
        highlighted: false,
        pinned: false,
        incognito: false,
        discarded: false,
        frozen: false,
        pendingUrl: null,
        status: 'complete',
        title: 'Created',
        url,
        mutedInfo: { muted: true },
      };
      tabs.set(id, tab);
      owned.set(String(id), { owned: true, adopted: false });
      return tab;
    },
    status: async () => ({ version: 'v2', total: tabs.size, managed: owned.size, legacy: tabs.size - owned.size }),
  };
  const cdp = {
    acquire: async () => true,
    release: async () => { cdpEvents.push(['release']); },
    send: async (tabId, method, params) => {
      cdpEvents.push([tabId, method, params]);
      if (method === 'Runtime.evaluate') return { result: { value: 'copied-virtual' } };
      if (method === 'Page.captureScreenshot') return { data: 'iVBORw0KGgo=' };
      return {};
    },
  };
  const isolatedIo = createIsolatedRuntime(api, cdp);
  const dispatcher = createToolDispatcher({
    api,
    cdp,
    lifecycle,
    isolatedIo,
    bootId: 'boot-test-1',
    manifestVersion: '0.3.6',
  });
  return { api, tabs, cdpEvents, dispatcher };
}

test('extension/manifest.json is clean standalone MV3 with required files and no upstream key/oauth2/newtab hijack', () => {
  const manifestPath = path.join(EXT_DIR, 'manifest.json');
  assert.ok(fs.existsSync(manifestPath));
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(m.manifest_version, 3);
  assert.equal(m.name, 'Vibe Browser MCP Enhanced');
  assert.equal(m.background?.type, 'module');
  assert.equal(m.key, undefined);
  assert.equal(m.oauth2, undefined);
  assert.equal(m.chrome_url_overrides, undefined);

  for (const rel of [
    m.background.service_worker,
    m.options_page,
    ...Object.values(m.icons),
    ...m.content_scripts.flatMap((c) => c.js),
    'relay-client.mjs',
    'tools-core.mjs',
    'isolated-io.mjs',
    'isolated-dom.mjs',
    'isolated-audio.mjs',
    'isolated-stream.mjs',
    'vibe-tab-lifecycle.mjs',
    'vibe-enhanced-settings.mjs',
    'settings.js',
  ]) {
    assert.ok(fs.existsSync(path.join(EXT_DIR, rel)), `Missing extension file: ${rel}`);
  }
});

test('TOOL_CATALOG exposes core browser tools plus virtual_input, virtual_audio, and maintenance_extension_status', () => {
  const names = new Set(TOOL_CATALOG.map((t) => t.name));
  for (const required of [
    'list_pages',
    'new_page',
    'close_page',
    'switch_to_page',
    'navigate_page',
    'take_snapshot',
    'take_screenshot',
    'evaluate_script',
    'click',
    'fill',
    'virtual_input',
    'virtual_audio',
    'maintenance_extension_status',
  ]) {
    assert.ok(names.has(required), `Missing tool in catalog: ${required}`);
  }
});

test('createToolDispatcher handles list_pages format, new_page->close_page, virtual_input CDP, virtual_audio guard, and status', async () => {
  const { dispatcher, cdpEvents } = makeMockEnv();

  const lp = await dispatcher.callTool('list_pages', {});
  assert.match(lp.content[0].text, /^Found 1 page\(s\):\nPage 1 \[ACTIVE\]: "Home" - https:\/\/example\.com\/$/);

  const created = await dispatcher.callTool('new_page', { url: 'https://example.org/test', focus: false });
  const m = /Successfully created new background page \(ID:\s*(\d+)\)/.exec(created.content[0].text);
  assert.ok(m, created.content[0].text);
  const newId = Number(m[1]);

  const vi = await dispatcher.callTool('virtual_input', {
    tabId: newId,
    engine: 'cdp',
    steps: [
      { action: 'click', x: 10, y: 20 },
      { action: 'text', text: '日本語' },
      { action: 'copy' },
      { action: 'paste' },
    ],
  });
  const viJson = JSON.parse(vi.content[0].text);
  assert.equal(viJson.ok, true);
  assert.equal(viJson.trustedEvents, true);
  assert.equal(viJson.virtualClipboardChars, 'copied-virtual'.length);
  assert.ok(cdpEvents.some((e) => e[1] === 'Input.insertText' && e[2]?.text === 'copied-virtual'));

  const va = await dispatcher.callTool('virtual_audio', { tabId: newId, action: 'status' });
  const vaJson = JSON.parse(va.content[0].text);
  assert.equal(vaJson.tabMuted, true);

  const st = await dispatcher.callTool('maintenance_extension_status', {});
  const stJson = JSON.parse(st.content[0].text);
  assert.equal(stJson.revision, EXTENSION_REVISION);
  assert.equal(stJson.lifecycle.version, 'v2');

  const closed = await dispatcher.callTool('close_page', { pageId: newId });
  assert.match(closed.content[0].text, /Closed page/);
});

test('createRelayClient performs full WebSocket handshake, pong version tracking, tool_list, and call_tool roundtrip', async (t) => {
  if (!WebSocketServerImpl || !WebSocketImpl) {
    t.skip('ws package not installed in this environment');
    return;
  }

  const { dispatcher } = makeMockEnv();
  const wss = new WebSocketServerImpl({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => wss.once('listening', resolve));
  const { port } = wss.address();

  const received = [];
  let client;
  try {
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Relay E2E timed out')), 5000);
      wss.on('connection', (ws) => {
        ws.on('message', (buf) => {
          const msg = JSON.parse(buf.toString('utf8'));
          received.push(msg);
          if (msg.type === 'connected') {
            ws.send(JSON.stringify({ type: 'pong', version: '0.3.6-test' }));
          } else if (msg.type === 'tools_list' && !msg.requestId) {
            ws.send(JSON.stringify({
              type: 'call_tool',
              requestId: 'req-e2e-1',
              data: { name: 'list_pages', arguments: {} },
            }));
          } else if (msg.type === 'tool_result' && msg.requestId === 'req-e2e-1') {
            clearTimeout(timer);
            resolve(msg);
          }
        });
      });
    });

    client = createRelayClient({
      wsUrl: `ws://127.0.0.1:${port}`,
      WebSocketImpl,
      getTools: () => TOOL_CATALOG,
      onCallTool: (name, args) => dispatcher.callTool(name, args),
      heartbeatMs: 60_000,
    });
    client.start();

    const resultMsg = await done;
    assert.match(resultMsg.data.content[0].text, /^Found 1 page\(s\):/);
    assert.equal(client.status().relayVersion, '0.3.6-test');
    assert.ok(received.some((m) => m.type === 'connected'));
    assert.ok(received.some((m) => m.type === 'tools_list' && Array.isArray(m.data) && m.data.length >= 20));
  } finally {
    client?.stop();
    await new Promise((resolve) => wss.close(resolve));
  }
});

test('extension/background.js named imports match actual module exports', async () => {
  const bgSrc = fs.readFileSync(path.join(EXT_DIR, 'background.js'), 'utf8');
  const importRe = /^import\s+\{([^}]+)\}\s+from\s+['"](\.[^'"]+)['"];?/gm;
  let match;
  let checked = 0;
  while ((match = importRe.exec(bgSrc)) !== null) {
    const specifiers = match[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => s.split(/\s+as\s+/)[0].trim());
    const targetPath = path.join(EXT_DIR, match[2]);
    const mod = await import(pathToFileURL(targetPath).href);
    for (const name of specifiers) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(mod, name),
        `background.js imports missing export "${name}" from ${match[2]}`
      );
      checked++;
    }
  }
  assert.ok(checked >= 5, `expected >= 5 named imports checked, got ${checked}`);
});

test('evaluate_script supports upstream function parameter fallback', async () => {
  const { dispatcher, cdpEvents } = makeMockEnv();
  const res = await dispatcher.callTool('evaluate_script', {
    tabId: 1,
    function: '() => ({ ok: true })',
  });
  assert.equal(res.isError, undefined);
  const evalCall = cdpEvents.find((e) => e[1] === 'Runtime.evaluate');
  assert.ok(evalCall, 'Runtime.evaluate was called');
  assert.equal(evalCall[2].expression, '(() => ({ ok: true }))()');
});

test('overlay/dist/server.js guards null dexterSchema in catalogSources and CallTool handler', () => {
  const serverSrc = fs.readFileSync(path.join(REPO_ROOT, 'overlay', 'dist', 'server.js'), 'utf8');
  assert.match(serverSrc, /const local=\[[^\]]*dexterSchema[^\]]*\]\.filter\(Boolean\)/);
  assert.doesNotMatch(serverSrc, /if\(name===dexterSchema\.name/);
});

test('take_snapshot supports format="markdown" for research_multi_search extraction', async () => {
  const { api, cdp, lifecycle, isolatedIo } = makeMockEnv();
  api.scripting.executeScript = async ({ target }) => [
    {
      documentId: `doc-${target.tabId}`,
      result: '# Search\n## Example Result Title\n[Example Result Title](https://example.org/article)\n  Useful snippet text here.',
    },
  ];
  const dispatcher = createToolDispatcher({
    api,
    cdp,
    lifecycle,
    isolatedIo,
    bootId: 'md-test',
    manifestVersion: '0.3.6',
  });
  const res = await dispatcher.callTool('take_snapshot', { pageId: 1, format: 'markdown' });
  assert.equal(res.isError, undefined);
  assert.match(res.content[0].text, /## Example Result Title/);
  assert.match(res.content[0].text, /\[Example Result Title\]\(https:\/\/example\.org\/article\)/);
});

test('web_fetch supports direct HTTP(S) url mode for research_batch_fetch', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => ({
    ok: true,
    status: 200,
    url: String(url),
    headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
    text: async () => '<!doctype html><html><head><script>bad()</script></head><body><h1>Hello Batch</h1><p>Clean text</p></body></html>',
  });
  try {
    const { dispatcher } = makeMockEnv();
    const res = await dispatcher.callTool('web_fetch', { url: 'https://example.com/' });
    assert.equal(res.isError, undefined);
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.success, true);
    assert.match(parsed.content, /Hello Batch/);
    assert.doesNotMatch(parsed.content, /bad\(\)/);
  } finally {
    globalThis.fetch = origFetch;
  }
});
