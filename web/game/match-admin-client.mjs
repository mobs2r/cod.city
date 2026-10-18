// Console and the admin panel call this. The handler posts to the web service.
// The browser never decides who is an admin.

let submit = () => ({ text: 'Admin commands are unavailable until the menu loads.' });

export function setMatchAdmin(fn) {
  if (typeof fn === 'function') submit = fn;
}

export function requestMatchAdmin(action, arg) {
  const result = submit(action, String(arg ?? ''));
  return result && typeof result.text === 'string' ? result : { text: 'Sent to the server.' };
}
