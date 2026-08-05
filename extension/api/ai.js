const AiApi = {
  generate: async (requestData, signal) => {
    const token = await TokenUtil.getValidAccessToken();
    if (!token) {
      throw new Error('User is not authenticated. Please log in.');
    }

    return await ApiBridge.request('/api/ai/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: requestData,
      signal
    });
  },

  // Real token streaming over a long-lived chrome.runtime.connect port — a one-shot
  // sendMessage/sendResponse (see ApiBridge.request above) can only resolve once, so it
  // can't carry incremental chunks. Callbacks fire as: onChunk* -> onDone, or onError.
  generateStream: async (requestData, { onChunk, onDone, onError, signal } = {}) => {
    const token = await TokenUtil.getValidAccessToken();
    if (!token) {
      if (onError) onError('User is not authenticated. Please log in.');
      return;
    }

    const port = chrome.runtime.connect({ name: 'ai-stream' });
    let settled = false;

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      try { port.disconnect(); } catch (e) { /* already disconnected */ }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      try { port.postMessage({ action: 'abortStream' }); } catch (e) { /* port already gone */ }
      cleanup();
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    port.onMessage.addListener((msg) => {
      if (settled) return;
      if (msg.type === 'chunk') {
        if (onChunk) onChunk(msg.text);
      } else if (msg.type === 'done') {
        settled = true;
        if (onDone) onDone();
        cleanup();
      } else if (msg.type === 'error') {
        settled = true;
        if (onError) onError(msg.message || 'Unable to generate answer right now. Please try again.');
        cleanup();
      }
    });

    port.onDisconnect.addListener(() => {
      if (!settled) {
        settled = true;
        if (onError) onError('Connection to the extension background was lost. Please try again.');
      }
    });

    port.postMessage({
      action: 'startStream',
      payload: {
        path: '/api/ai/generate/stream',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: requestData
      }
    });
  }
};
