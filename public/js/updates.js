/**
 * updates.js - New versions of this page. Fetching happens in the background and is all or nothing (see sw.js).
 * Switching happens only when nothing is going on: no night, no sound, nobody touching the screen.
 */
import { planForNow } from './night-plan.js';

const LOOK_EVERY = 20 * 60000;
const QUIET_MS = 3 * 60000;
export const RELEASE = document.querySelector('meta[name="release"]')?.content || '';

/** May the page reload right now without anybody noticing? */
export function mayReload({ night, sounding, settings, now, hidden, touchedAt }) {
  if (night || sounding) return false;
  const plan = planForNow(settings, now);
  if (now >= plan.winddownAt - 30 * 60000 && now < plan.finishAt) return false;
  return hidden || now - touchedAt > QUIET_MS;
}

export class Updates {
  constructor(app) {
    this.app = app;
    this.touchedAt = 0; // nobody has touched a page that was just opened, so a waiting version goes in right away
    this.reg = null;
    for (const what of ['pointerdown', 'keydown']) addEventListener(what, () => (this.touchedAt = Date.now()), { passive: true });
  }

  async start() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.controller?.postMessage({ started: RELEASE });
    navigator.serviceWorker.addEventListener('controllerchange', async () => {
      if (this.switching) return location.reload(); // this page asked for it
      // Another window switched. This one still shows the version before, so it follows as soon as nothing is going on here.
      const use = await this.inUse();
      this.behind = !!use && use !== `solace-r-${RELEASE}`;
      this.maybe();
    });
    this.reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => null);
    if (!this.reg) return;
    this.reg.addEventListener('updatefound', () => {
      const coming = this.reg.installing;
      coming?.addEventListener('statechange', () => coming.state === 'installed' && setTimeout(() => {
        this.app.redraw();
        this.maybe();
      }, 500));
    });
    setInterval(() => this.look(), LOOK_EVERY);
    setInterval(() => this.maybe(), 20000);
    document.addEventListener('visibilitychange', () => this.look());
    addEventListener('online', () => this.look());
    this.maybe();
  }

  look() {
    return this.reg?.update().then(() => this.maybe()).catch(() => {});
  }

  /** Which copy the browser opens this page from now. */
  inUse() {
    return new Promise((ok) => {
      const line = new MessageChannel();
      line.port1.onmessage = (e) => ok(e.data?.use);
      setTimeout(ok, 5000);
      navigator.serviceWorker.controller?.postMessage('which', [line.port2]);
    });
  }

  get waiting() {
    return !!this.reg?.waiting;
  }

  maybe(asked = false) {
    if (!(this.waiting || this.behind) || this.switching) return false;
    const { night, sound, link } = this.app;
    const go = mayReload({
      night, sounding: !!sound.trying, settings: link.settings, now: Date.now(), hidden: document.hidden, touchedAt: asked ? 0 : this.touchedAt,
    });
    if (!go) return false;
    this.switching = true;
    if (this.waiting) this.reg.waiting.postMessage('switch');
    else location.reload();
    setTimeout(() => (this.switching = false), 30000);
    return true;
  }
}
