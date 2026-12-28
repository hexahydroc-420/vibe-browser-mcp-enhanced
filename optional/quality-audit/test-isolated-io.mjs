import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const { validateSteps, createIsolatedRuntime } = await import(
  pathToFileURL(path.join(REPO_ROOT, 'overlay/extension-isolated-io/isolated-io.mjs')).href
);

const click = { action: 'click', x: 20, y: 20 };

function createMockRuntime({ active = false, owned = true, muted = true, errorAt = 0 } = {}) {
  const events = [];
  let count = 0;
  const tab = {
    id: 1,
    url: 'https://example.org',
    status: 'complete',
    active,
    highlighted: false,
    pinned: false,
    incognito: false,
    discarded: false,
    frozen: false,
    pendingUrl: null,
    mutedInfo: { muted },
  };
  const api = {
    tabs: {
      get: async () => tab,
    },
    storage: {
      session: {
        get: async () => ({ vibeTabLifecycleSessionV1: { 1: { owned } } }),
      },
    },
    webNavigation: {
      getFrame: async () => ({ documentId: 'doc', url: tab.url }),
    },
    scripting: {
      executeScript: async () => [{ documentId: 'doc', result: { bytes: 100, mime: 'audio/wav' } }],
    },
  };
  const cdp = {
    acquire: async () => true,
    release: async () => { events.push(['release']); },
    send: async (tabId, method, params) => {
      events.push([method, params]);
      if (++count === errorAt) throw new Error('injected failure');
      if (method === 'Runtime.evaluate') return { result: { value: 'virtual' } };
      return {};
    },
  };
  return { api, cdp, events, tab, runtime: createIsolatedRuntime(api, cdp) };
}

test('validateSteps rejects unbalanced input, unknown keys, native clipboard chords, bad coords, and wait overflow', () => {
  const badSequences = [
    [{ action: 'down', x: 1, y: 1 }],
    [{ action: 'keyDown', key: 'Control' }, { action: 'key', key: 'c' }, { action: 'keyUp', key: 'Control' }],
    [{ action: 'key', key: 'constructor' }],
    [{ action: 'click', x: -1, y: 2 }],
    Array.from({ length: 4 }, () => ({ action: 'wait', ms: 1000 })),
  ];
  for (const steps of badSequences) {
    assert.throws(() => validateSteps(steps));
  }
});

test('virtual_input CDP executes background click, Unicode text, virtual copy/paste, and releases CDP', async () => {
  const { runtime, events } = createMockRuntime();
  const res = await runtime.input({
    tabId: 1,
    engine: 'cdp',
    steps: [click, { action: 'text', text: '日本語テスト' }, { action: 'copy' }, { action: 'paste' }],
  });
  assert.equal(res.ok, true);
  assert.equal(res.engine, 'cdp');
  assert.equal(res.trustedEvents, true);
  assert.equal(res.virtualClipboardChars, 7);
  assert.ok(events.some(([m, p]) => m === 'Input.insertText' && p.text === 'virtual'));
  assert.equal(events.at(-1)[0], 'release');
});

test('virtual_input rejects active or non-AI-owned (legacy) tabs before acquiring CDP', async () => {
  for (const opts of [{ active: true }, { owned: false }]) {
    const { runtime, events } = createMockRuntime(opts);
    await assert.rejects(() => runtime.input({ tabId: 1, engine: 'cdp', steps: [click] }));
    assert.equal(events.length, 0);
  }
});

test('virtual_input CDP releases held mouse button and detaches on mid-sequence error', async () => {
  const { runtime, events } = createMockRuntime({ errorAt: 3 });
  await assert.rejects(() => runtime.input({ tabId: 1, engine: 'cdp', steps: [click] }));
  assert.ok(events.some(([m, p]) => m === 'Input.dispatchMouseEvent' && p.type === 'mouseReleased'));
  assert.equal(events.at(-1)[0], 'release');
});

test('virtual_input stops sequence immediately if tab becomes foreground', async () => {
  const { runtime, tab, cdp, events } = createMockRuntime();
  const origSend = cdp.send;
  cdp.send = async (...args) => {
    const out = await origSend(...args);
    if (args[1] === 'Input.dispatchMouseEvent' && args[2]?.type === 'mouseReleased') {
      tab.active = true;
    }
    return out;
  };
  await assert.rejects(() => runtime.input({ tabId: 1, engine: 'cdp', steps: [click, { action: 'text', text: 'blocked' }] }));
  assert.ok(!events.some(([m]) => m === 'Input.insertText'));
});

test('virtual_audio enforces mute requirement for play/pause/record and returns bounded extract result', async () => {
  const unmuted = createMockRuntime({ muted: false });
  await assert.rejects(() => unmuted.runtime.audio({ tabId: 1, action: 'play' }), /muted/);
  await assert.rejects(() => unmuted.runtime.audio({ tabId: 1, action: 'record' }), /muted/);

  const muted = createMockRuntime({ muted: true });
  const extracted = await muted.runtime.audio({ tabId: 1, action: 'extract' });
  assert.equal(extracted.bytes, 100);
  assert.equal(extracted.tabMuted, true);
});
