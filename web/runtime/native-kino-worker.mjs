import { loadNativeKinoSession } from './native-kino-session.mjs';
let session, initializing = false;
self.addEventListener('message', async ({ data }) => {
  const { id, command, payload } = data ?? {};
  if (!Number.isSafeInteger(id) || id < 1) return;
  try {
    let result;
    if (command === 'initialize') {
      if (session || initializing) throw new Error('Native Kino worker is already initialized or loading.');
      initializing = true;
      try {
        const response = await fetch('/api/native-kino', { cache: 'no-store' });
        if (!response.ok) throw new Error(`Native Kino manifest: HTTP ${response.status}`);
        session = await loadNativeKinoSession(await response.json(), { onProgress: progress => self.postMessage({ id, progress }) });
        result = session.report;
      } finally { initializing = false; }
    } else if (command === 'trace') {
      if (!session || initializing) throw new Error('Original Kino collision is not loaded.');
      result = session.trace(payload);
    } else if (command === 'world') {
      if (!session || initializing) throw new Error('Original Kino database is not loaded.');
      result = await session.loadWorld();
      // One immutable asset snapshot per worker. Sending copies preserves the
      // session cache, so a renderer retry cannot receive detached buffers.
    } else if (command === 'dispose') {
      if (initializing) throw new Error('Terminate this worker to cancel initialization.');
      session?.dispose(); session = null; result = { disposed: true };
    } else throw new Error('Unknown native Kino worker command.');
    self.postMessage({ id, result });
  } catch (error) { self.postMessage({ id, error: error.message }); }
});
