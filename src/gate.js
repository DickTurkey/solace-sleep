/** gate.js - The sign-in page. Nothing else on the site is reachable without it. */

export function gatePage(ownerExists) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex" />
  <meta name="theme-color" content="#060913" />
  <title>Private Access</title>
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
    .err { color: #ffb4b4; font-size: 0.81rem; margin-top: 11px; text-align: center; display: none; }
  </style>
</head>
<body>
  <main class="vault">
    <div class="lock">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
    </div>
    <h1>${ownerExists ? 'Private Access' : 'Initialize Private Owner Access'}</h1>
    <p>${ownerExists ? 'Sign in with your username and PIN.' : 'Create your single-owner login once. Public access and search indexing are permanently disabled.'}</p>
    <form id="f">
      ${ownerExists ? '' : '<label for="n">Owner Name</label><input id="n" type="text" placeholder="Name" autocomplete="name" />'}
      <label for="e">${ownerExists ? 'Username' : 'Username or Email'}</label>
      <input id="e" type="text" placeholder="Username" autocomplete="username" autocapitalize="none" required />
      <label for="p">PIN</label>
      <input id="p" type="password" inputmode="numeric" placeholder="PIN" autocomplete="current-password" required />
      <div class="err" id="err"></div>
      <button type="submit" id="b">${ownerExists ? 'Unlock' : 'Lock to My Account'}</button>
    </form>
  </main>
  <script>
    const ownerExists = ${ownerExists ? 'true' : 'false'};
    document.getElementById('f').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const err = document.getElementById('err');
      const btn = document.getElementById('b');
      err.style.display = 'none';
      btn.disabled = true;
      try {
        const res = await fetch(ownerExists ? '/api/auth/login' : '/api/auth/signup', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            username: document.getElementById('e').value.trim(),
            email: document.getElementById('e').value.trim(),
            password: document.getElementById('p').value.trim(),
            displayName: document.getElementById('n')?.value?.trim() || document.getElementById('e').value.trim() || 'Owner',
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || 'Access denied');
        location.reload();
      } catch (e) {
        err.textContent = e.message || 'Access denied';
        err.style.display = 'block';
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
  return html;
}
