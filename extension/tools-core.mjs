// Standalone Apache-2.0 MCP tool catalog & dispatcher for Vibe Browser MCP Enhanced extension.
// Pure ESM — compatible with both Chrome/Edge MV3 service workers and Node.js unit/E2E tests.

export const EXTENSION_REVISION = '2026-12-29-standalone-r1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const textResult = (text, isError = false) => ({
  content: [{ type: 'text', text: String(text) }],
  ...(isError ? { isError: true } : {}),
});
const jsonResult = (obj, isError = false) => textResult(JSON.stringify(obj), isError);

function resolvePageId(args = {}) {
  const id = args.pageId ?? args.tabId ?? args.page_id ?? args.tab_id;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function assertWebUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('url is required');
  }
  const u = new URL(rawUrl.trim());
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol (${u.protocol}). Only http:// and https:// are allowed.`);
  }
  return u.href;
}

export const TOOL_CATALOG = Object.freeze([
  {
    name: 'list_pages',
    description: 'List all open browser tabs with IDs, active marker, titles, and URLs.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'new_page',
    description: 'Open a new background or focused HTTP(S) browser tab.',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: { type: 'string' },
        focus: { type: 'boolean', default: false },
        waitForReady: { type: 'boolean', default: true },
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 60000, default: 20000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'close_page',
    description: 'Close a browser tab by explicit pageId.',
    inputSchema: {
      type: 'object',
      required: ['pageId'],
      properties: { pageId: { type: 'integer', minimum: 1 } },
      additionalProperties: false,
    },
  },
  {
    name: 'switch_to_page',
    description: 'Activate a browser tab and focus its window.',
    inputSchema: {
      type: 'object',
      required: ['pageId'],
      properties: { pageId: { type: 'integer', minimum: 1 } },
      additionalProperties: false,
    },
  },
  {
    name: 'navigate_page',
    description: 'Navigate a page to a URL, back, forward, or reload.',
    inputSchema: {
      type: 'object',
      required: ['type'],
      properties: {
        type: { type: 'string', enum: ['url', 'back', 'forward', 'reload'] },
        pageId: { type: 'integer', minimum: 1 },
        url: { type: 'string' },
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 60000, default: 30000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'resize_page',
    description: 'Resize the browser window containing pageId.',
    inputSchema: {
      type: 'object',
      required: ['width', 'height'],
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        width: { type: 'integer', minimum: 200, maximum: 7680 },
        height: { type: 'integer', minimum: 200, maximum: 4320 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'take_snapshot',
    description: 'Capture a compact structured DOM & interactive element snapshot of a page.',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        format: { type: 'string', enum: ['json', 'markdown'], default: 'json' },
        maxChars: { type: 'integer', minimum: 500, maximum: 60000, default: 16000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'take_screenshot',
    description: 'Capture a viewport screenshot of a tab via CDP.',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        format: { type: 'string', enum: ['png', 'jpeg', 'webp'], default: 'png' },
        quality: { type: 'integer', minimum: 10, maximum: 100, default: 80 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'evaluate_script',
    description: 'Evaluate a JavaScript expression inside the target tab via CDP Runtime.evaluate.',
    inputSchema: {
      type: 'object',
      required: ['script'],
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        script: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'web_fetch',
    description: 'Extract readable text content from the target tab or fetch a public HTTP(S) URL directly.',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        url: { type: 'string' },
        maxChars: { type: 'integer', minimum: 256, maximum: 50000, default: 12000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'click',
    description: 'Click an element by CSS selector inside the target tab.',
    inputSchema: {
      type: 'object',
      required: ['selector'],
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        selector: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'fill',
    description: 'Set the value of an input/textarea matching selector and dispatch input/change events.',
    inputSchema: {
      type: 'object',
      required: ['selector', 'value'],
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        selector: { type: 'string' },
        value: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'fill_form',
    description: 'Fill multiple form fields matching CSS selectors in one call.',
    inputSchema: {
      type: 'object',
      required: ['fields'],
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        fields: {
          type: 'array',
          minItems: 1,
          maxItems: 40,
          items: {
            type: 'object',
            required: ['selector', 'value'],
            properties: {
              selector: { type: 'string' },
              value: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'hover',
    description: 'Dispatch mouseover/mouseenter events on the element matching selector.',
    inputSchema: {
      type: 'object',
      required: ['selector'],
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        selector: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'press_key',
    description: 'Dispatch a keydown/keyup event on the active element or selector.',
    inputSchema: {
      type: 'object',
      required: ['key'],
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        key: { type: 'string' },
        selector: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'type_text',
    description: 'Insert text into the focused element or selector inside the target tab.',
    inputSchema: {
      type: 'object',
      required: ['text'],
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        text: { type: 'string' },
        selector: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'scroll_page',
    description: 'Scroll the target tab viewport by dx/dy pixels or to top/bottom.',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        dx: { type: 'number', default: 0 },
        dy: { type: 'number', default: 600 },
        position: { type: 'string', enum: ['delta', 'top', 'bottom'], default: 'delta' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'wait_for',
    description: 'Wait until text or CSS selector appears on the target tab.',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        text: { type: 'string' },
        selector: { type: 'string' },
        timeoutMs: { type: 'integer', minimum: 200, maximum: 30000, default: 10000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'wait_for_url',
    description: 'Wait until the target tab URL contains a substring.',
    inputSchema: {
      type: 'object',
      required: ['substring'],
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        substring: { type: 'string' },
        timeoutMs: { type: 'integer', minimum: 200, maximum: 30000, default: 10000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'wait_for_network_idle',
    description: 'Wait until the target tab reaches complete status.',
    inputSchema: {
      type: 'object',
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        timeoutMs: { type: 'integer', minimum: 200, maximum: 30000, default: 10000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'wait_for_condition',
    description: 'Wait until a JavaScript predicate evaluates truthy on the target tab via CDP.',
    inputSchema: {
      type: 'object',
      required: ['expression'],
      properties: {
        pageId: { type: 'integer', minimum: 1 },
        expression: { type: 'string' },
        timeoutMs: { type: 'integer', minimum: 200, maximum: 30000, default: 10000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'virtual_input',
    description: 'Isolated background-only virtual keyboard, mouse, touch, wheel, and virtual clipboard input (no OS input interference).',
    inputSchema: {
      type: 'object',
      required: ['tabId', 'steps'],
      properties: {
        tabId: { type: 'integer', minimum: 0 },
        engine: { type: 'string', enum: ['dom', 'cdp'], default: 'dom' },
        frameId: { type: 'integer', minimum: 0, default: 0 },
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 40,
          items: { type: 'object' },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'virtual_audio',
    description: 'Isolated background-only muted tab audio status, extraction, playback control, and streaming.',
    inputSchema: {
      type: 'object',
      required: ['tabId', 'action'],
      properties: {
        tabId: { type: 'integer', minimum: 0 },
        action: {
          type: 'string',
          enum: ['status', 'record', 'play', 'pause', 'extract', 'stream_start', 'stream_read', 'stream_stop', 'stream_status'],
        },
        seconds: { type: 'number', minimum: 1, maximum: 10, default: 3 },
        index: { type: 'integer', minimum: 0, maximum: 50, default: 0 },
        frameId: { type: 'integer', minimum: 0, default: 0 },
        offset: { type: 'number', minimum: 0, maximum: 86400, default: 0 },
        delivery: { type: 'string', enum: ['analysis', 'base64'], default: 'analysis' },
        sampleRate: { type: 'integer', enum: [16000, 24000, 48000], default: 16000 },
        channels: { type: 'integer', enum: [0, 1, 2], default: 1 },
        bitrate: { type: 'integer', minimum: 12, maximum: 256, default: 64 },
        bitrateMode: { type: 'string', enum: ['variable', 'constant'], default: 'variable' },
        streamId: { type: 'string' },
        maxSeconds: { type: 'number', default: 20 },
        chunkMs: { type: 'number', default: 500 },
        maxBytes: { type: 'integer', default: 256000 },
        waitMs: { type: 'number', default: 300 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'maintenance_extension_status',
    description: 'Return standalone extension revision, boot ID, version, and tab lifecycle status.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
]);

export function createToolDispatcher({
  api,
  cdp,
  lifecycle,
  isolatedIo,
  bootId = 'standalone-boot',
  manifestVersion = '0.3.6',
} = {}) {
  async function getTargetTabId(args) {
    const explicit = resolvePageId(args);
    if (explicit !== null) return explicit;
    const activeTabs = await api.tabs.query({ active: true, currentWindow: true });
    if (!activeTabs?.[0]?.id) throw new Error('No active tab found; pass explicit pageId');
    return activeTabs[0].id;
  }

  async function waitForTabComplete(tabId, timeoutMs = 20_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const t = await api.tabs.get(tabId);
      if (t?.status === 'complete') return t;
      await sleep(150);
    }
    return api.tabs.get(tabId);
  }

  async function runInPage(tabId, func, args = []) {
    const results = await api.scripting.executeScript({
      target: { tabId },
      world: 'ISOLATED',
      func,
      args,
    });
    return results?.[0]?.result;
  }

  async function withCdp(tabId, fn) {
    const attached = await cdp.acquire(tabId);
    try {
      return await fn();
    } finally {
      if (attached) await cdp.release(tabId).catch(() => {});
    }
  }

  async function callTool(rawName, rawArgs = {}) {
    const name = String(rawName || '').trim().toLowerCase().replace(/[-\s]/g, '_');
    const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

    switch (name) {
      case 'list_pages': {
        const tabs = await api.tabs.query({});
        const lines = tabs.map((t) => {
          const active = t.active ? ' [ACTIVE]' : '';
          const title = String(t.title || '').replace(/\r?\n/g, ' ');
          const url = String(t.url || '');
          return `Page ${t.id}${active}: "${title}" - ${url}`;
        });
        return textResult([`Found ${tabs.length} page(s):`, ...lines].join('\n'));
      }

      case 'new_page': {
        const url = assertWebUrl(args.url);
        const focus = args.focus === true;
        const tab = await lifecycle.create({ url, active: focus });
        if (args.waitForReady !== false) {
          await waitForTabComplete(tab.id, args.timeoutMs ?? 20_000);
        }
        const label = focus ? 'new page' : 'new background page';
        return textResult(`Successfully created ${label} (ID: ${tab.id}) -> ${url}`);
      }

      case 'close_page': {
        const pageId = resolvePageId(args);
        if (pageId === null) return textResult('Explicit pageId is required', true);
        await api.tabs.remove(pageId);
        return textResult(`Closed page ${pageId}`);
      }

      case 'switch_to_page': {
        const pageId = resolvePageId(args);
        if (pageId === null) return textResult('Explicit pageId is required', true);
        const tab = await api.tabs.update(pageId, { active: true });
        if (tab?.windowId !== undefined && api.windows?.update) {
          await api.windows.update(tab.windowId, { focused: true }).catch(() => {});
        }
        return textResult(`Switched to page ${pageId}`);
      }

      case 'navigate_page': {
        const pageId = await getTargetTabId(args);
        const type = args.type;
        if (type === 'url') {
          const url = assertWebUrl(args.url);
          await api.tabs.update(pageId, { url });
          const done = await waitForTabComplete(pageId, args.timeoutMs ?? 30_000);
          return textResult(`Navigated page ${pageId} to ${done?.url || url}`);
        }
        if (type === 'back') {
          await api.tabs.goBack(pageId);
          return textResult(`Navigated page ${pageId} back`);
        }
        if (type === 'forward') {
          await api.tabs.goForward(pageId);
          return textResult(`Navigated page ${pageId} forward`);
        }
        if (type === 'reload') {
          await api.tabs.reload(pageId);
          await waitForTabComplete(pageId, args.timeoutMs ?? 30_000);
          return textResult(`Reloaded page ${pageId}`);
        }
        return textResult(`Unsupported navigate_page type: ${type}`, true);
      }

      case 'resize_page': {
        const pageId = await getTargetTabId(args);
        const t = await api.tabs.get(pageId);
        await api.windows.update(t.windowId, { width: args.width, height: args.height });
        return textResult(`Resized window ${t.windowId} to ${args.width}x${args.height}`);
      }

      case 'take_snapshot': {
        const pageId = await getTargetTabId(args);
        const maxChars = Math.min(60_000, Math.max(500, Number(args.maxChars) || 16_000));
        if (args.format === 'markdown') {
          const md = await runInPage(pageId, (limit) => {
            const clean = (s, n = 200) => String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').replace(/[\[\]]/g, '').trim().slice(0, n);
            const lines = [];
            if (document.title) lines.push(`# ${clean(document.title, 180)}`);
            const seenUrls = new Set();
            const headingEls = [...document.querySelectorAll('h1,h2,h3,h4')].slice(0, 80);
            for (const h of headingEls) {
              const txt = clean(h.innerText || h.textContent, 180);
              if (!txt) continue;
              const lvl = Math.min(4, Math.max(2, Number(h.tagName.slice(1)) || 2));
              lines.push(`${'#'.repeat(lvl)} ${txt}`);
              const a = h.closest('a[href]') || h.querySelector('a[href]') || h.parentElement?.querySelector('a[href]');
              if (a && /^https?:\/\//i.test(a.href || '')) {
                seenUrls.add(a.href);
                lines.push(`[${txt}](${a.href})`);
                const box = h.closest('article,li,section,div');
                const rawSnippet = box ? clean(box.innerText || '', 320) : '';
                const snip = rawSnippet.replace(txt, '').trim().slice(0, 220);
                if (snip.length >= 16) lines.push(`  ${snip}`);
              }
            }
            const anchors = [...document.querySelectorAll('a[href]')].slice(0, 220);
            for (const a of anchors) {
              const href = a.href || '';
              if (!/^https?:\/\//i.test(href) || seenUrls.has(href)) continue;
              const label = clean(a.getAttribute('aria-label') || a.innerText || a.textContent || a.title, 160);
              if (label.length < 4) continue;
              seenUrls.add(href);
              lines.push(`[${label}](${href})`);
            }
            const bodyHead = String(document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, 2000);
            if (bodyHead && lines.length < 10) {
              lines.push('', bodyHead);
            }
            return lines.join('\n').slice(0, limit);
          }, [maxChars]);
          return textResult(typeof md === 'string' ? md : '');
        }
        const snap = await runInPage(pageId, (limit) => {
          const headings = [...document.querySelectorAll('h1,h2,h3')].slice(0, 30).map((h) => ({
            level: h.tagName.toLowerCase(),
            text: (h.innerText || '').trim().slice(0, 140),
          }));
          const controls = [...document.querySelectorAll('a[href],button,input,textarea,select,[role="button"],[role="link"]')].slice(0, 80).map((el, idx) => ({
            idx,
            tag: el.tagName.toLowerCase(),
            role: el.getAttribute('role') || el.tagName.toLowerCase(),
            type: el.getAttribute('type') || undefined,
            name: (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.getAttribute('name') || '').trim().slice(0, 100),
            id: el.id || undefined,
            href: el.getAttribute('href') || undefined,
          }));
          const text = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, limit);
          return { title: document.title, url: location.href, headings, controls, text };
        }, [maxChars]);
        return jsonResult({ pageId, ...snap });
      }

      case 'take_screenshot': {
        const pageId = await getTargetTabId(args);
        const format = ['png', 'jpeg', 'webp'].includes(args.format) ? args.format : 'png';
        const params = { format };
        if (format !== 'png') params.quality = Math.min(100, Math.max(10, Number(args.quality) || 80));
        const shot = await withCdp(pageId, () => cdp.send(pageId, 'Page.captureScreenshot', params));
        return {
          content: [{ type: 'image', data: shot.data, mimeType: `image/${format}` }],
        };
      }

      case 'evaluate_script': {
        const pageId = await getTargetTabId(args);
        const expr = args.script != null && String(args.script).trim().length > 0
          ? String(args.script)
          : (typeof args.function === 'string' && args.function.trim().length > 0
            ? `(${args.function})()`
            : '');
        const res = await withCdp(pageId, () =>
          cdp.send(pageId, 'Runtime.evaluate', {
            expression: expr,
            awaitPromise: true,
            returnByValue: true,
          })
        );
        if (res?.exceptionDetails) {
          return textResult(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Script error', true);
        }
        return jsonResult(res?.result?.value ?? null);
      }

      case 'web_fetch': {
        const maxChars = Math.min(50_000, Math.max(256, Number(args.maxChars) || 12_000));
        if (typeof args.url === 'string' && args.url.trim().length > 0) {
          const targetUrl = assertWebUrl(args.url);
          const resp = await fetch(targetUrl, {
            redirect: 'follow',
            signal: AbortSignal.timeout(12_000),
          });
          const ct = String(resp.headers.get('content-type') || '').toLowerCase();
          if (/^(image|audio|video|application\/octet-stream|application\/pdf)/i.test(ct)) {
            return jsonResult({ success: false, status: resp.status, url: resp.url || targetUrl, error: `Binary content-type: ${ct}` }, true);
          }
          let body = await resp.text();
          if (ct.includes('html') || /^\s*<!doctype\s+html|^\s*<html/i.test(body)) {
            body = body
              .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
              .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
              .replace(/<[^>]+>/g, ' ')
              .replace(/&nbsp;/gi, ' ')
              .replace(/&amp;/gi, '&')
              .replace(/&lt;/gi, '<')
              .replace(/&gt;/gi, '>')
              .replace(/\s+/g, ' ')
              .trim();
          }
          return jsonResult({
            success: resp.ok,
            status: resp.status,
            url: resp.url || targetUrl,
            content: body.slice(0, maxChars),
          }, !resp.ok);
        }
        const pageId = await getTargetTabId(args);
        const data = await runInPage(pageId, (limit) => {
          const root = document.querySelector('article,main') || document.body;
          return {
            title: document.title,
            url: location.href,
            text: (root?.innerText || '').replace(/\n{3,}/g, '\n\n').trim().slice(0, limit),
          };
        }, [maxChars]);
        return jsonResult({ pageId, ...data });
      }

      case 'click': {
        const pageId = await getTargetTabId(args);
        const ok = await runInPage(pageId, (sel) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          el.scrollIntoView({ block: 'center' });
          el.click();
          return true;
        }, [args.selector]);
        return ok ? textResult(`Clicked ${args.selector} on page ${pageId}`) : textResult(`Element not found: ${args.selector}`, true);
      }

      case 'fill': {
        const pageId = await getTargetTabId(args);
        const ok = await runInPage(pageId, (sel, val) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          el.focus();
          el.value = val;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }, [args.selector, String(args.value ?? '')]);
        return ok ? textResult(`Filled ${args.selector} on page ${pageId}`) : textResult(`Element not found: ${args.selector}`, true);
      }

      case 'fill_form': {
        const pageId = await getTargetTabId(args);
        const fields = Array.isArray(args.fields) ? args.fields : [];
        const res = await runInPage(pageId, (items) => {
          let filled = 0;
          const missing = [];
          for (const item of items) {
            const el = document.querySelector(item.selector);
            if (!el) { missing.push(item.selector); continue; }
            el.focus();
            el.value = String(item.value ?? '');
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
            filled++;
          }
          return { filled, missing };
        }, [fields]);
        return jsonResult({ pageId, ...res }, (res?.missing?.length || 0) > 0);
      }

      case 'hover': {
        const pageId = await getTargetTabId(args);
        const ok = await runInPage(pageId, (sel) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
          el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
          return true;
        }, [args.selector]);
        return ok ? textResult(`Hovered ${args.selector} on page ${pageId}`) : textResult(`Element not found: ${args.selector}`, true);
      }

      case 'press_key': {
        const pageId = await getTargetTabId(args);
        await runInPage(pageId, (key, sel) => {
          const el = (sel ? document.querySelector(sel) : null) || document.activeElement || document.body;
          if (!el) return false;
          el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
          return true;
        }, [String(args.key), args.selector || null]);
        return textResult(`Pressed ${args.key} on page ${pageId}`);
      }

      case 'type_text': {
        const pageId = await getTargetTabId(args);
        const ok = await runInPage(pageId, (text, sel) => {
          const el = (sel ? document.querySelector(sel) : null) || document.activeElement;
          if (!el) return false;
          el.focus?.();
          if (typeof el.value === 'string') {
            el.value += text;
            el.dispatchEvent(new Event('input', { bubbles: true }));
          } else {
            el.textContent = (el.textContent || '') + text;
          }
          return true;
        }, [String(args.text ?? ''), args.selector || null]);
        return ok ? textResult(`Typed text on page ${pageId}`) : textResult('No editable target element', true);
      }

      case 'scroll_page': {
        const pageId = await getTargetTabId(args);
        await runInPage(pageId, (dx, dy, position) => {
          if (position === 'top') window.scrollTo(0, 0);
          else if (position === 'bottom') window.scrollTo(0, document.documentElement.scrollHeight);
          else window.scrollBy(dx, dy);
          return true;
        }, [Number(args.dx) || 0, Number(args.dy) || 600, args.position || 'delta']);
        return textResult(`Scrolled page ${pageId}`);
      }

      case 'wait_for': {
        const pageId = await getTargetTabId(args);
        const deadline = Date.now() + Math.min(30_000, Math.max(200, Number(args.timeoutMs) || 10_000));
        while (Date.now() < deadline) {
          const found = await runInPage(pageId, (text, sel) => {
            if (sel && !document.querySelector(sel)) return false;
            if (text && !(document.body?.innerText || '').includes(text)) return false;
            return true;
          }, [args.text || null, args.selector || null]);
          if (found) return textResult(`Condition matched on page ${pageId}`);
          await sleep(150);
        }
        return textResult(`wait_for timed out on page ${pageId}`, true);
      }

      case 'wait_for_url': {
        const pageId = await getTargetTabId(args);
        const deadline = Date.now() + Math.min(30_000, Math.max(200, Number(args.timeoutMs) || 10_000));
        while (Date.now() < deadline) {
          const t = await api.tabs.get(pageId);
          if (String(t?.url || '').includes(args.substring)) return textResult(`URL matched: ${t.url}`);
          await sleep(150);
        }
        return textResult(`wait_for_url timed out waiting for "${args.substring}"`, true);
      }

      case 'wait_for_network_idle': {
        const pageId = await getTargetTabId(args);
        const t = await waitForTabComplete(pageId, Math.min(30_000, Math.max(200, Number(args.timeoutMs) || 10_000)));
        return textResult(`Page ${pageId} status=${t?.status || 'unknown'}`);
      }

      case 'wait_for_condition': {
        const pageId = await getTargetTabId(args);
        const deadline = Date.now() + Math.min(30_000, Math.max(200, Number(args.timeoutMs) || 10_000));
        while (Date.now() < deadline) {
          const res = await withCdp(pageId, () =>
            cdp.send(pageId, 'Runtime.evaluate', { expression: `Boolean(${args.expression})`, returnByValue: true })
          );
          if (res?.result?.value === true) return textResult(`Condition true on page ${pageId}`);
          await sleep(150);
        }
        return textResult(`wait_for_condition timed out on page ${pageId}`, true);
      }

      case 'virtual_input': {
        const res = await isolatedIo.input(args);
        return jsonResult(res);
      }

      case 'virtual_audio': {
        const res = await isolatedIo.audio(args);
        return jsonResult(res);
      }

      case 'maintenance_extension_status': {
        const lc = await lifecycle.status();
        return jsonResult({
          revision: EXTENSION_REVISION,
          boot: bootId,
          extensionId: api.runtime?.id || 'standalone',
          version: manifestVersion,
          lifecycle: lc,
        });
      }

      default:
        return textResult(`Unknown tool: ${rawName}`, true);
    }
  }

  return { callTool, getTools: () => TOOL_CATALOG };
}
