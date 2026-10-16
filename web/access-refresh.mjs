// Renew short-lived server grants without trusting saved browser claims. Ignore
// responses for an account that signed out/switched while the request ran.
export function createAccessRefresher({ account, apply, fetchImpl = fetch }) {
  let pending;
  return function refresh() {
    const current = account();
    if (current?.verified !== true || !current.linkId) return Promise.resolve();
    if (pending) return pending;
    pending = (async () => {
      try {
        const response = await fetchImpl('/api/access/status', { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) return;
        const value = await response.json();
        if (value?.schema === 1 && account()?.verified === true && account().linkId === current.linkId) apply(value);
      } catch { /* Expired grants fail closed; a later refresh can recover. */ }
    })().finally(() => { pending = null; });
    return pending;
  };
}
