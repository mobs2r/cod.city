export function catalogErrorMessage(status, body = {}) {
  if (status === 401 || status === 403) return 'Sign in or renew verified game access to load the map catalog.';
  const release = /^[a-z0-9_./-]{1,120}$/i.test(body.release ?? '') ? body.release : null;
  const where = release ? ` (${release})` : '';
  if (body.code === 'pack_index_http_404') return `Protected pack index missing${where}. Upload cod-city-pack.json and its data folder, then retry.`;
  return `Protected map catalog unavailable${where}. Check asset delivery, then retry.`;
}
