const BACKEND_URL = 'http://16.192.43.42:9094';

// ─────────────────────────────────────────────────────────────────────────
// All network calls to the backend live here in the service worker.
// LeetCode is served over HTTPS, and content scripts execute inside that
// page's security context — Chrome's mixed-content policy blocks them from
// fetching plain http:// resources (our AWS backend is http://, not https://).
// The background service worker runs in the extension's own context, which
// is NOT subject to the page's mixed-content rules, so all fetch() calls to
// BACKEND_URL must happen here. Content scripts talk to this file via
// chrome.runtime.sendMessage (one-shot request/response) or
// chrome.runtime.connect (long-lived streaming).
// ─────────────────────────────────────────────────────────────────────────

// Track in-flight one-shot requests by id so they can be aborted on request.
const activeRequests = new Map();

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'refreshToken') {
    handleRefreshToken()
      .then(accessToken => sendResponse({ accessToken }))
      .catch(err => {
        console.error('Refresh token failed:', err);
        sendResponse({ accessToken: null });
      });
    return true; // Keep message channel open for asynchronous sendResponse
  }

  if (request.action === 'apiRequest') {
    handleApiRequest(request.payload)
      .then(sendResponse)
      .catch(err => {
        console.error('API request failed:', err);
        sendResponse({ success: false, message: err.message || 'Network error occurred.' });
      });
    return true;
  }

  if (request.action === 'abortRequest') {
    const controller = activeRequests.get(request.requestId);
    if (controller) {
      controller.abort();
      activeRequests.delete(request.requestId);
    }
    sendResponse({ aborted: true });
    return false;
  }
});

// Generic one-shot JSON request handler used by all api/*.js modules
// (auth, progress, revision, review, company-questions, user).
async function handleApiRequest(payload) {
  const { requestId, path, method, headers, body } = payload;
  const controller = new AbortController();
  if (requestId) activeRequests.set(requestId, controller);

  try {
    const response = await fetch(`${BACKEND_URL}${path}`, {
      method: method || 'GET',
      headers: headers || {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });

    const status = response.status;
    let json;
    try {
      json = await response.json();
    } catch (e) {
      json = {};
    }

    if (!response.ok && json.success === undefined) {
      // Server returned a non-2xx without our standard envelope shape
      return { success: false, status, message: json.message || `Server responded with ${status}` };
    }

    if (json.status === undefined) json.status = status;
    return json;
  } catch (error) {
    if (error.name === 'AbortError') {
      return { success: false, aborted: true, message: 'Request aborted.' };
    }
    throw error;
  } finally {
    if (requestId) activeRequests.delete(requestId);
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Real token streaming (AI mentor console). A one-shot sendMessage/sendResponse
// can only resolve once, so incremental chunks need a long-lived port instead —
// this is the 'long-lived streaming' case mentioned in the comment above.
// fetch() doesn't parse Server-Sent Events for us (and EventSource can't carry a
// Bearer header), so the SSE frames are parsed by hand off the response stream.
// ─────────────────────────────────────────────────────────────────────────

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'ai-stream') return;

  let controller = null;

  port.onMessage.addListener((msg) => {
    if (msg.action === 'startStream') {
      controller = new AbortController();
      handleStreamRequest(port, msg.payload, controller);
    } else if (msg.action === 'abortStream') {
      if (controller) controller.abort();
    }
  });

  port.onDisconnect.addListener(() => {
    if (controller) controller.abort();
  });
});

async function handleStreamRequest(port, payload, controller) {
  const { path, method, headers, body } = payload;

  try {
    const response = await fetch(`${BACKEND_URL}${path}`, {
      method: method || 'POST',
      headers: headers || {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });

    if (!response.ok || !response.body) {
      let message = `Server responded with ${response.status}`;
      try {
        const errJson = await response.json();
        if (errJson && errJson.message) message = errJson.message;
      } catch (e) { /* non-JSON error body, keep default message */ }
      safePostMessage(port, { type: 'error', message });
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // SSE frames are separated by a blank line.
      let frameEnd;
      while ((frameEnd = buffer.indexOf('\n\n')) !== -1) {
        const rawFrame = buffer.slice(0, frameEnd);
        buffer = buffer.slice(frameEnd + 2);
        handleSseFrame(port, rawFrame);
      }
    }
  } catch (error) {
    if (error.name === 'AbortError') {
      return; // Intentional client-side abort (user action or superseding request); nothing to report.
    }
    safePostMessage(port, { type: 'error', message: error.message || 'Network error occurred.' });
  }
}

function handleSseFrame(port, rawFrame) {
  let eventName = null;
  const dataLines = [];

  for (const line of rawFrame.split('\n')) {
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }

  const rawData = dataLines.join('\n');

  if (eventName === 'done') {
    safePostMessage(port, { type: 'done' });
  } else if (eventName === 'error') {
    safePostMessage(port, { type: 'error', message: rawData || 'AI generation error.' });
  } else {
    // Regular chunks are JSON-encoded strings on the wire (see backend's encodeTokenForWire)
    // so that tokens which are pure/leading/trailing whitespace survive transport intact.
    let text = '';
    try {
      text = JSON.parse(rawData);
    } catch (e) {
      text = rawData;
    }
    if (text) safePostMessage(port, { type: 'chunk', text });
  }
}

function safePostMessage(port, msg) {
  try {
    port.postMessage(msg);
  } catch (e) {
    // Port already disconnected (tab closed/navigated away) — nothing more to do.
  }
}

async function handleRefreshToken() {
  const data = await chrome.storage.local.get(['refreshToken']);
  const refreshToken = data.refreshToken;

  if (!refreshToken) {
    throw new Error('No refresh token available');
  }

  try {
    const response = await fetch(`${BACKEND_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ refreshToken })
    });

    const json = await response.json();
    if (json.success && json.data) {
      await chrome.storage.local.set({
        accessToken: json.data.accessToken,
        refreshToken: json.data.refreshToken,
        user: json.data.user
      });
      return json.data.accessToken;
    } else {
      // Invalidate tokens
      await chrome.storage.local.remove(['accessToken', 'refreshToken', 'user']);
      throw new Error(json.message || 'Token refresh rejected by server');
    }
  } catch (error) {
    console.error('Network error during refresh token exchange:', error);
    await chrome.storage.local.remove(['accessToken', 'refreshToken', 'user']);
    throw error;
  }
}

