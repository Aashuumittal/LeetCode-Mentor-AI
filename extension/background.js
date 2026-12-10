const BACKEND_URL = 'https://leetcode-mentor-ai-backend.onrender.com';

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

const COLD_START_TIMEOUT_MS = 120000; // 120 seconds for Render free tier cold-start
const SERVER_WAKING_MESSAGE = 'Server is waking up, this can take up to 2 minutes…';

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
        sendResponse({ success: false, message: err.message || SERVER_WAKING_MESSAGE });
      });
    return true;
  }

  if (request.action === 'abortRequest') {
    const handle = activeRequests.get(request.requestId);
    if (handle) {
      handle.abort();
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

  const executeAttempt = async () => {
    const controller = new AbortController();
    let isClientAbort = false;
    let isTimeout = false;

    if (requestId) {
      activeRequests.set(requestId, {
        abort: () => {
          isClientAbort = true;
          controller.abort();
        }
      });
    }

    const timer = setTimeout(() => {
      isTimeout = true;
      controller.abort();
    }, COLD_START_TIMEOUT_MS);

    try {
      const response = await fetch(`${BACKEND_URL}${path}`, {
        method: method || 'GET',
        headers: headers || {},
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
      clearTimeout(timer);

      const status = response.status;
      if (status === 502 || status === 503 || status === 504) {
        return { isServerError: true, status };
      }

      let json;
      try {
        json = await response.json();
      } catch (e) {
        json = {};
      }

      if (!response.ok && json.success === undefined) {
        return { success: false, status, message: json.message || `Server responded with ${status}` };
      }

      if (json.status === undefined) json.status = status;
      return json;
    } catch (error) {
      clearTimeout(timer);
      if (isClientAbort) {
        return { success: false, aborted: true, message: 'Request aborted.' };
      }
      return { isNetworkError: true, isTimeout, error };
    } finally {
      clearTimeout(timer);
      if (requestId) activeRequests.delete(requestId);
    }
  };

  // First attempt
  let result = await executeAttempt();
  if (result.aborted) return result;

  // Retry once on network failure or 502/503/504
  if (result.isNetworkError || result.isServerError) {
    await new Promise(r => setTimeout(r, 1500));
    result = await executeAttempt();
    if (result.aborted) return result;

    if (result.isNetworkError || result.isServerError) {
      return {
        success: false,
        status: result.status || 503,
        message: SERVER_WAKING_MESSAGE
      };
    }
  }

  return result;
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

async function handleStreamRequest(port, payload, clientController) {
  const { path, method, headers, body } = payload;

  const attemptStream = async () => {
    const internalController = new AbortController();
    let isClientAbort = false;
    let isFirstByteTimeout = false;

    const onClientAbort = () => {
      isClientAbort = true;
      internalController.abort();
    };
    clientController.signal.addEventListener('abort', onClientAbort, { once: true });

    // Timeout applied only while waiting for the first byte
    let firstByteTimer = setTimeout(() => {
      isFirstByteTimeout = true;
      internalController.abort();
    }, COLD_START_TIMEOUT_MS);

    try {
      const response = await fetch(`${BACKEND_URL}${path}`, {
        method: method || 'POST',
        headers: headers || {},
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: internalController.signal
      });

      if (response.status === 502 || response.status === 503 || response.status === 504) {
        clearTimeout(firstByteTimer);
        clientController.signal.removeEventListener('abort', onClientAbort);
        return { isServerError: true, status: response.status };
      }

      if (!response.ok || !response.body) {
        clearTimeout(firstByteTimer);
        clientController.signal.removeEventListener('abort', onClientAbort);
        let message = `Server responded with ${response.status}`;
        try {
          const errJson = await response.json();
          if (errJson && errJson.message) message = errJson.message;
        } catch (e) { /* non-JSON error body */ }
        return { isOtherError: true, message };
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let receivedFirstChunk = false;

      while (true) {
        const { done, value } = await reader.read();
        if (!receivedFirstChunk) {
          receivedFirstChunk = true;
          // Successfully received the first byte/chunk: clear timeout so healthy streams run unimpeded
          clearTimeout(firstByteTimer);
        }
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

      clientController.signal.removeEventListener('abort', onClientAbort);
      return { success: true };
    } catch (error) {
      clearTimeout(firstByteTimer);
      clientController.signal.removeEventListener('abort', onClientAbort);
      if (isClientAbort) {
        return { isClientAbort: true };
      }
      return { isNetworkError: true, isTimeout: isFirstByteTimeout, error };
    }
  };

  // Attempt 1
  let res = await attemptStream();
  if (res.isClientAbort || res.success) return;
  if (res.isOtherError) {
    safePostMessage(port, { type: 'error', message: res.message });
    return;
  }

  // Retry once on network failure or 502/503/504
  if (res.isNetworkError || res.isServerError) {
    if (clientController.signal.aborted) return;
    await new Promise(r => setTimeout(r, 1500));
    if (clientController.signal.aborted) return;

    res = await attemptStream();
    if (res.isClientAbort || res.success) return;
    if (res.isOtherError) {
      safePostMessage(port, { type: 'error', message: res.message });
      return;
    }
    if (res.isNetworkError || res.isServerError) {
      safePostMessage(port, { type: 'error', message: SERVER_WAKING_MESSAGE });
      return;
    }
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

  const executeRefresh = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), COLD_START_TIMEOUT_MS);
    try {
      const response = await fetch(`${BACKEND_URL}/api/auth/refresh`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ refreshToken }),
        signal: controller.signal
      });
      clearTimeout(timer);
      return response;
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
  };

  let response;
  try {
    response = await executeRefresh();
  } catch (e) {
    // Retry once before declaring network failure
    await new Promise(r => setTimeout(r, 1500));
    try {
      response = await executeRefresh();
    } catch (retryError) {
      console.warn('Backend unavailable during refresh token exchange:', retryError);
      throw new Error(SERVER_WAKING_MESSAGE);
    }
  }

  if (response.status === 502 || response.status === 503 || response.status === 504) {
    throw new Error(SERVER_WAKING_MESSAGE);
  }

  const json = await response.json();
  if (json.success && json.data) {
    await chrome.storage.local.set({
      accessToken: json.data.accessToken,
      refreshToken: json.data.refreshToken,
      user: json.data.user
    });
    return json.data.accessToken;
  } else {
    // Server explicitly rejected the token (invalid or expired refresh token)
    await chrome.storage.local.remove(['accessToken', 'refreshToken', 'user']);
    throw new Error(json.message || 'Token refresh rejected by server');
  }
}
