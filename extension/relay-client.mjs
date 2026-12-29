// Standalone Apache-2.0 WebSocket relay client for Vibe Browser MCP Enhanced.
// Pure ESM — compatible with both Chrome/Edge MV3 service workers and Node.js tests.

const DEDUPE_MAX = 256;
const DEDUPE_TTL_MS = 120_000;

export function createRelayClient({
  wsUrl = 'ws://127.0.0.1:19889',
  WebSocketImpl = globalThis.WebSocket,
  getTools = () => [],
  onCallTool = async () => {
    throw new Error('onCallTool handler not configured');
  },
  onStatus = () => {},
  heartbeatMs = 15_000,
  reconnectBaseMs = 1_000,
  reconnectMaxMs = 15_000,
  maxMissedPongs = 2,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
} = {}) {
  let ws = null;
  let stopped = true;
  let state = 'disabled';
  let relayVersion = null;
  let lastError = null;
  let lastConnectedAt = null;
  let reconnectAttempts = 0;
  let missedPongs = 0;
  let reconnectTimer = null;
  let heartbeatTimer = null;
  let currentUrl = wsUrl;

  const inflight = new Map();
  const completed = new Map();

  function status() {
    return {
      state,
      wsUrl: currentUrl,
      relayVersion,
      lastError,
      lastConnectedAt,
      reconnectAttempts,
      missedPongs,
      toolCount: getTools().length,
    };
  }

  function setState(next, err = null) {
    state = next;
    if (err !== null) lastError = err;
    try {
      onStatus(status());
    } catch {
      // Listener errors must never destabilize relay connection loop.
    }
  }

  function clearTimers() {
    if (reconnectTimer !== null) {
      clearTimer(reconnectTimer);
      reconnectTimer = null;
    }
    if (heartbeatTimer !== null) {
      clearTimer(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function sendJson(obj) {
    if (!ws || ws.readyState !== 1) return false;
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch (e) {
      lastError = String(e?.message || e);
      return false;
    }
  }

  function pruneCompleted() {
    const cutoff = now() - DEDUPE_TTL_MS;
    for (const [id, entry] of completed) {
      if (entry.at < cutoff || completed.size > DEDUPE_MAX) {
        completed.delete(id);
      } else {
        break;
      }
    }
  }

  function scheduleHeartbeat() {
    if (heartbeatTimer !== null) clearTimer(heartbeatTimer);
    if (stopped || !ws || ws.readyState !== 1) return;
    heartbeatTimer = setTimer(() => {
      heartbeatTimer = null;
      if (stopped || !ws || ws.readyState !== 1) return;
      if (missedPongs >= maxMissedPongs) {
        try {
          ws.close(4000, 'heartbeat_timeout');
        } catch {
          // Ignore close errors.
        }
        return;
      }
      missedPongs++;
      sendJson({ type: 'connected' });
      scheduleHeartbeat();
    }, heartbeatMs);
  }

  function scheduleReconnect() {
    if (stopped || reconnectTimer !== null) return;
    const exp = Math.min(reconnectMaxMs, reconnectBaseMs * (2 ** Math.min(reconnectAttempts, 6)));
    const jitter = Math.floor(Math.random() * Math.min(500, Math.floor(exp * 0.25)));
    reconnectAttempts++;
    setState('reconnecting');
    reconnectTimer = setTimer(() => {
      reconnectTimer = null;
      if (!stopped) connectOnce();
    }, exp + jitter);
  }

  async function handleCallTool(msg) {
    const requestId = msg.requestId;
    const name = msg?.data?.name;
    const args = msg?.data?.arguments ?? {};
    if (!requestId || typeof name !== 'string' || !name) {
      if (requestId) {
        sendJson({ type: 'error', requestId, error: 'Invalid call_tool payload' });
      }
      return;
    }

    pruneCompleted();
    if (completed.has(requestId)) {
      const cached = completed.get(requestId);
      sendJson({ ...cached.frame, requestId });
      return;
    }
    if (inflight.has(requestId)) {
      return;
    }

    const work = (async () => {
      try {
        const result = await onCallTool(name, args);
        const frame = { type: 'tool_result', data: result };
        completed.set(requestId, { at: now(), frame });
        sendJson({ ...frame, requestId });
      } catch (e) {
        const frame = {
          type: 'error',
          error: String(e?.message || e || 'Tool execution failed'),
          ...(e?.code ? { errorCode: String(e.code) } : {}),
        };
        completed.set(requestId, { at: now(), frame });
        sendJson({ ...frame, requestId });
      } finally {
        inflight.delete(requestId);
        pruneCompleted();
      }
    })();

    inflight.set(requestId, work);
    await work;
  }

  function handleMessage(rawData) {
    missedPongs = 0;
    let msg;
    try {
      const text = typeof rawData === 'string'
        ? rawData
        : rawData?.toString?.('utf8') ?? String(rawData);
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'pong') {
      if (typeof msg.version === 'string') {
        relayVersion = msg.version;
        setState('connected');
      }
      return;
    }

    if (msg.type === 'list_tools') {
      sendJson({
        type: 'tools_list',
        ...(msg.requestId ? { requestId: msg.requestId } : {}),
        data: getTools(),
      });
      return;
    }

    if (msg.type === 'call_tool') {
      handleCallTool(msg).catch(() => {});
    }
  }

  function connectOnce() {
    if (stopped) return;
    if (typeof WebSocketImpl !== 'function') {
      setState('error', 'WebSocket API unavailable');
      return;
    }
    clearTimers();
    if (ws) {
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        ws.close();
      } catch {
        // Ignore stale socket close errors.
      }
      ws = null;
    }

    setState('connecting');
    let socket;
    try {
      socket = new WebSocketImpl(currentUrl);
    } catch (e) {
      lastError = String(e?.message || e);
      scheduleReconnect();
      return;
    }
    ws = socket;

    const onOpen = () => {
      if (ws !== socket || stopped) return;
      reconnectAttempts = 0;
      missedPongs = 0;
      lastError = null;
      lastConnectedAt = now();
      setState('connected');
      sendJson({ type: 'connected' });
      sendJson({ type: 'tools_list', data: getTools() });
      scheduleHeartbeat();
    };

    const onMessage = (ev) => {
      if (ws !== socket) return;
      handleMessage(ev?.data ?? ev);
    };

    const onError = (ev) => {
      if (ws !== socket) return;
      lastError = String(ev?.message || 'WebSocket connection error');
    };

    const onClose = () => {
      if (ws !== socket) return;
      ws = null;
      clearTimers();
      if (!stopped) scheduleReconnect();
      else setState('disabled');
    };

    if (typeof socket.addEventListener === 'function') {
      socket.addEventListener('open', onOpen);
      socket.addEventListener('message', onMessage);
      socket.addEventListener('error', onError);
      socket.addEventListener('close', onClose);
    } else {
      socket.onopen = onOpen;
      socket.onmessage = onMessage;
      socket.onerror = onError;
      socket.onclose = onClose;
    }
  }

  function start(nextUrl) {
    if (typeof nextUrl === 'string' && nextUrl.trim()) {
      currentUrl = nextUrl.trim();
    }
    stopped = false;
    reconnectAttempts = 0;
    connectOnce();
  }

  function stop() {
    stopped = true;
    clearTimers();
    if (ws) {
      const s = ws;
      ws = null;
      try {
        s.close(1000, 'stopped');
      } catch {
        // Ignore close errors.
      }
    }
    setState('disabled');
  }

  function announceTools() {
    return sendJson({ type: 'tools_list', data: getTools() });
  }

  return { start, stop, status, announceTools };
}
