export function createNativeKinoClient({ onProgress = () => {} } = {}) {
  const worker = new Worker(new URL('./native-kino-worker.mjs', import.meta.url), { type: 'module' });
  const pending = new Map(); let sequence = 0, disposed = false;
  const rejectPending = error => { for (const request of pending.values()) request.reject(error); pending.clear(); };
  worker.addEventListener('message', ({ data }) => {
    const request = pending.get(data.id); if (!request) return;
    if (data.progress) { onProgress(data.progress); return; }
    pending.delete(data.id);
    data.error ? request.reject(new Error(data.error)) : request.resolve(data.result);
  });
  worker.addEventListener('error', event => { disposed = true; worker.terminate(); rejectPending(new Error(event.message || 'Native Kino worker failed.')); });
  const request = (command, payload) => {
    if (disposed) return Promise.reject(new Error('Native Kino client is disposed.'));
    const id = ++sequence;
    return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); worker.postMessage({ id, command, payload }); });
  };
  return { initialize: () => request('initialize'), loadWorld: () => request('world'), trace: payload => request('trace', payload),
    dispose() { if (disposed) return; disposed = true; worker.terminate(); rejectPending(new Error('Native Kino session cancelled.')); },
  };
}
