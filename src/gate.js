/** gate.js - The door: sign in, the very first account, or a new one with an invite. Nothing else on the site is reachable without it. */

const TEXT = {
  signin: ['Private Access', 'Sign in with your username and PIN.', 'Unlock'],
  first: ['Initialize Private Owner Access', 'Create the owner account. Everybody else needs an invite from you.', 'Create'],
  join: ['Welcome to Solace', 'Sleep sound, lights and wake-up for your bedroom. Your account is private: nobody else sees your nights, not even the person who invited you.', 'Create my account'],
};

/** @param {'signin'|'first'|'join'} kind */
export function gatePage(kind) {
  const [title, intro, action] = TEXT[kind];
  const fresh = kind !== 'signin';
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex" />
  <meta name="theme-color" content="#060913" />
  <title>${kind === 'join' ? 'Solace' : 'Private Access'}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: radial-gradient(circle at 50% 0%, #111833 0%, #060913 68%);
      color: #eef1ff; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      padding: 20px;
    }
    .vault {
      width: 100%; max-width: 380px; background: rgba(15, 21, 40, 0.88);
      border: 1px solid rgba(157, 141, 241, 0.24); border-radius: 22px;
      padding: 30px 26px; box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
      backdrop-filter: blur(18px);
    }
    .lock {
      width: 44px; height: 44px; border-radius: 14px; margin: 0 auto 14px;
      background: rgba(157, 141, 241, 0.16); border: 1px solid rgba(157, 141, 241, 0.32);
      display: flex; align-items: center; justify-content: center; color: #c7bcff;
    }
    h1 { font-size: 1.2rem; font-weight: 600; text-align: center; margin: 0 0 6px; }
    p { font-size: 0.84rem; color: #9aa4c7; text-align: center; margin: 0 0 20px; line-height: 1.45; }
    label { display: block; font-size: 0.78rem; color: #b5bee0; margin: 12px 0 5px; }
    input {
      width: 100%; padding: 11px 13px; border-radius: 11px; border: 1px solid rgba(255,255,255,0.13);
      background: rgba(6, 9, 19, 0.75); color: #fff; font-size: 0.94rem; outline: none;
    }
    input:focus { border-color: #9d8df1; }
    button {
      width: 100%; margin-top: 18px; padding: 12px; border-radius: 12px; border: none;
      background: linear-gradient(135deg, #9d8df1, #64c4b8); color: #070b18;
      font-weight: 700; font-size: 0.94rem; cursor: pointer;
    }
    .hint { font-size: 0.76rem; text-align: left; margin: 6px 0 0; }
    .err { color: #ffb4b4; font-size: 0.81rem; margin-top: 11px; text-align: center; display: none; }
  </style>
</head>
<body>
  <main class="vault">
    <div class="lock">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
    </div>
    <h1>${title}</h1>
    <p>${intro}</p>
    <form id="f">
      <label for="e">${fresh ? 'Choose a username' : 'Username'}</label>
      <input id="e" type="text" placeholder="Username" autocomplete="username" autocapitalize="none" maxlength="60" required />
      <label for="p">${fresh ? 'Choose a PIN' : 'PIN'}</label>
      <input id="p" type="password" inputmode="numeric" placeholder="PIN" autocomplete="${fresh ? 'new-password' : 'current-password'}" required />
      ${fresh ? `<label for="p2">The same PIN again</label>
      <input id="p2" type="password" inputmode="numeric" placeholder="PIN" autocomplete="new-password" required />
      <p class="hint">At least 6 numbers. Nobody can look it up for you, so keep it somewhere safe.</p>` : ''}
      <div class="err" id="err" role="alert"></div>
      <button type="submit" id="b">${action}</button>
    </form>
  </main>
  <script>
    const kind = '${kind}';
    const el = (id) => document.getElementById(id);
    // Kept for this tab, so a reload in between does not lose the invite.
    const invite = kind === 'join' ? location.hash.slice(1) || sessionStorage.getItem('invite') || '' : '';
    if (invite) { sessionStorage.setItem('invite', invite); history.replaceState(null, '', '/join'); }
    const bad = (text) => { el('err').textContent = text; el('err').style.display = 'block'; };
    if (kind === 'join' && !invite) bad('The invite is missing. Open the whole link you were sent.');
    el('f').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      el('err').style.display = 'none';
      const name = el('e').value.trim(), pin = el('p').value.trim();
      if (el('p2') && el('p2').value.trim() !== pin) return bad('The two PINs are not the same.');
      el('b').disabled = true;
      try {
        const res = await fetch(kind === 'signin' ? '/api/auth/login' : '/api/auth/signup', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ username: name, email: name, password: pin, displayName: name, invite, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || 'Access denied');
        sessionStorage.removeItem('invite');
        location.replace('/');
      } catch (e) {
        bad(e.message || 'Access denied');
        el('b').disabled = false;
      }
    });
  </script>
</body>
</html>`;
  return html;
}
