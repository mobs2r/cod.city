// Credentials stay in this form only; identity proofs are held in HttpOnly cookies.
export async function accountRequest(path, body, method = 'POST') {
  const response = await fetch('/api/account/' + path, { method, credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json();
  if (!response.ok) throw Object.assign(Error(data.error || 'Try again shortly.'), { statusCode: response.status });
  return data;
}

export async function resumeIllicitAccount() {
  const params = new URLSearchParams(location.hash.slice(1));
  const ticket = params.get('illicit_signup');
  if (ticket) {
    params.delete('illicit_signup');
    history.replaceState(null, '', location.pathname + location.search + (params.size ? '#' + params : ''));
  }
  let data;
  try { data = ticket ? await accountRequest('onboarding/claim', { ticket }) : await accountRequest('onboarding', undefined, 'GET'); }
  catch (error) { if (ticket) throw error; return; }
  if (data.profile?.step === 'continue') {
    const completed = await accountRequest('onboarding', { mode: 'continue' });
    if (!completed.requiresTwoFactor) return;
    data.profile.step = 'two_factor';
  }
  showIllicitSetup(data.profile);
}

export function showIllicitSetup(profile) {
  const dialog = document.createElement('dialog');
  dialog.className = 'city-dialog compact-dialog illicit-setup';
  dialog.setAttribute('aria-labelledby', 'illicit-setup-title');
  dialog.innerHTML = `<header class="city-dialog-head"><div><small>iLL · COD.CiTY</small><h1 id="illicit-setup-title">Create Illicit ID</h1></div><button type="button" data-cancel aria-label="Cancel sign-in">×</button></header>
    <div class="city-dialog-body"><p data-identity></p><form>
      <div data-credentials><label>Email<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
      <label>Password<input name="password" type="password" autocomplete="new-password" minlength="10" maxlength="200" required></label></div>
      <label data-factor hidden>Authenticator code or recovery key<input name="code" autocomplete="one-time-code" maxlength="64"></label>
      <p data-status role="status" aria-live="polite"></p>
      <button class="city-button primary" type="submit">Create & continue</button>
      <button class="city-button" type="button" data-toggle>Already have an Illicit ID?</button>
    </form></div>`;
  document.body.append(dialog);
  const form = dialog.querySelector('form'), submit = form.querySelector('[type=submit]'), toggle = form.querySelector('[data-toggle]');
  const heading = dialog.querySelector('h1'), message = form.querySelector('[data-status]');
  const credentials = form.querySelector('[data-credentials]'), factor = form.querySelector('[data-factor]');
  let mode = profile.step === 'setup' ? 'setup' : profile.step === 'two_factor' ? 'continue' : 'register';
  let busy = false, twoFactor = profile.step === 'two_factor';
  dialog.querySelector('[data-identity]').textContent = `${profile.name} · ${profile.provider === 'xbox' ? 'Xbox / Microsoft' : 'Steam'} verified`;
  function render() {
    heading.textContent = twoFactor ? 'Verify it’s you' : mode === 'login' ? 'Sign into Illicit ID' : mode === 'setup' ? 'Finish Illicit ID' : 'Create Illicit ID';
    credentials.hidden = twoFactor; factor.hidden = !twoFactor;
    for (const input of credentials.querySelectorAll('input')) input.required = !twoFactor;
    form.elements.password.minLength = mode === 'login' ? 1 : 10;
    form.elements.password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    form.elements.code.required = twoFactor;
    submit.textContent = twoFactor ? 'Verify & continue' : mode === 'login' ? 'Sign in & link' : mode === 'setup' ? 'Save & continue' : 'Create & continue';
    toggle.hidden = twoFactor || mode === 'setup';
    toggle.textContent = mode === 'login' ? 'Create an Illicit ID instead' : 'Already have an Illicit ID?';
  }
  async function cancel(event) {
    event?.preventDefault();
    if (busy) return;
    await accountRequest('onboarding', undefined, 'DELETE').catch(() => {});
    dialog.close(); dialog.remove();
  }
  dialog.querySelector('[data-cancel]').onclick = cancel;
  dialog.addEventListener('cancel', cancel);
  toggle.onclick = () => { mode = mode === 'login' ? 'register' : 'login'; message.textContent = ''; render(); form.elements.email.focus(); };
  form.onsubmit = async event => {
    event.preventDefault(); if (busy) return;
    busy = true; submit.disabled = toggle.disabled = true; message.textContent = 'Connecting…';
    try {
      const result = await accountRequest('onboarding', { mode, email: form.elements.email.value, password: form.elements.password.value, code: form.elements.code.value });
      if (result.requiresTwoFactor) { twoFactor = true; render(); message.textContent = ''; form.elements.code.focus(); }
      else { form.reset(); location.reload(); }
    } catch (error) { message.textContent = error.message; }
    finally { busy = false; submit.disabled = toggle.disabled = false; }
  };
  render(); dialog.showModal();
  (twoFactor ? form.elements.code : form.elements.email).focus();
  return dialog;
}

export async function mountAccountConnections(root) {
  root.replaceChildren();
  const title = document.createElement('h2'); title.textContent = 'Linked accounts'; root.append(title);
  const feedback = document.createElement('p'); feedback.setAttribute('role', 'status'); root.append(feedback);
  try {
    const { providers } = await accountRequest('connections', undefined, 'GET');
    for (const entry of providers) {
      const row = document.createElement('div'); row.className = 'account-connection';
      const label = document.createElement('span');
      label.textContent = ({ steam: 'Steam', xbox: 'Xbox / Microsoft', psn: 'PlayStation Network' })[entry.provider] || entry.provider;
      const button = document.createElement('button'); button.className = 'city-button'; button.type = 'button';
      button.textContent = entry.linked ? 'Linked' : entry.available ? 'Link' : 'Unavailable';
      button.disabled = entry.linked || !entry.available;
      button.title = entry.linked ? entry.name || 'Linked to this Illicit ID' : entry.available ? `Link ${label.textContent}` : 'Official sign-in is not configured yet.';
      button.onclick = async () => {
        button.disabled = true; feedback.textContent = '';
        try { const result = await accountRequest('connections', { provider: entry.provider }); location.assign(result.url); }
        catch (error) { feedback.textContent = error.message; button.disabled = false; }
      };
      row.append(label, button); root.append(row);
    }
  } catch (error) { feedback.textContent = error.message; }
}
