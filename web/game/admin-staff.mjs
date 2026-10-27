// The match menu asks /api/admin/me once. The server still decides kick and ban.
// A failed or signed-out lookup just leaves the admin section hidden.

let staff = false;
let pending = null;

export function adminStaff() {
  return staff;
}

export function noteAdminStaff(value) {
  staff = value === true;
  return staff;
}

export function refreshAdminStaff(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function' || typeof document === 'undefined') return Promise.resolve(staff);
  if (pending) return pending;
  pending = Promise.resolve()
    .then(() => fetchImpl('/api/admin/me', { credentials: 'same-origin', cache: 'no-store' }))
    .then(response => response?.ok ? response.json() : null)
    .then(data => { staff = data?.staff === true; return staff; })
    .catch(() => false)
    .finally(() => { pending = null; });
  return pending;
}
