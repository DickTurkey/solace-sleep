/**
 * updates.js - New versions of this page. Fetching happens in the background and is all or nothing (see sw.js).
 * Switching happens only when nothing is going on: no night, no sound, nobody touching the screen.
 */
import { planForNow } from './night-plan.js';

const LOOK_EVERY = 20 * 60000;
const QUIET_MS = 3 * 60000;
export const RELEASE = document.querySelector('meta[name="release"]')?.content || '';

/** May the page reload right now without anybody noticing? */
export function mayReload({ night, sounding, settings, now, hidden, touchedAt, asked = false, openedAt = 0 }) {
  if (night || sounding) return false;
  // He asked for it, or the page was opened a moment ago and nobody has touched it: also in the evening, as long as no night runs.
  if (asked || (!touchedAt && now - openedAt < 60000)) return true;
  const plan = planForNow(settings, now);
  if (now >= plan.winddownAt - 30 * 60000 && now < plan.finishAt) return false;
  return hidden || now - touchedAt > QUIET_MS;
}

export class Updates {
  constructor(app) {
    this.app = app;
    this.touchedAt = 0; // nobody has touched a page that was just opened, so a waiting version goes in right away
    this.openedAt = Date.now();
    this.reg = null;
    this.next = null; // number of the version that waits, null when there is none
    this.windows = new BroadcastChannel('solace-updates');
    this.windows.onmessage = () => this.follow();
    for (const what of ['pointerdown', 'keydown']) addEventListener(what, () => (this.touchedAt = Date.now()), { passive: true });
  }

  async start() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.controller?.postMessage({ started: RELEASE });
    navigator.serviceWorker.addEventListener('controllerchange', () => (this.switching ? location.reload() : this.follow()));
    this.reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => null);
    if (!this.reg) return;
    this.reg.addEventListener('updatefound', () => {
      const coming = this.reg.installing;
      coming?.addEventListener('statechange', () => coming.state === 'installed' && setTimeout(async () => {
        await this.see();
        this.app.redraw();
        this.maybe();
      }, 500));
    });
    setInterval(() => this.look(), LOOK_EVERY);
    setInterval(() => this.see().then(() => this.maybe()), 20000);
    document.addEventListener('visibilitychange', () => this.look());
    addEventListener('online', () => this.look());
    await this.see();
    this.maybe();
  }

  look() {
    return this.reg?.update().then(() => this.see()).then(() => this.maybe()).catch(() => {});
  }

  async see() {
    const w = this.reg?.waiting;
    this.next = w ? (await this.ask(w, 'which'))?.release || null : null;
  }

  /** Another window switched. This one still shows the version before, so it follows as soon as nothing is going on here. */
  async follow() {
    const use = (await this.ask(navigator.serviceWorker.controller, 'which'))?.use;
    this.behind = !!use && use !== `solace-r-${RELEASE}`;
    this.maybe();
  }

  /** A question to one of the two workers, answered within five seconds or not at all. */
  ask(worker, what) {
    return new Promise((ok) => {
      const line = new MessageChannel();
      line.port1.onmessage = (e) => ok(e.data);
      setTimeout(ok, 5000);
      worker?.postMessage(what, [line.port2]);
    });
  }

  /** After take() the new worker may still wait while this page is already its version. Then there is nothing left to do. */
  get waiting() {
    return !!this.reg?.waiting && !!this.next && this.next !== RELEASE;
  }

  /**
   * Normally the browser swaps the workers within a second and this page reloads (controllerchange).
   * Sometimes it lets the old one go on for minutes. The new copy is complete by then, so it is used without waiting for that.
   */
  switchTo(worker) {
    worker.postMessage('switch');
    setTimeout(async () => {
      if (!(await this.ask(worker, 'take'))?.taken || !this.switching) return;
      this.windows.postMessage('took');
      location.reload();
    }, 4000);
  }

  maybe(asked = false) {
    if (!(this.waiting || this.behind) || this.switching) return false;
    const { night, sound, link } = this.app;
    const go = mayReload({
      night, sounding: !!sound.trying, settings: link.settings, now: Date.now(), hidden: document.hidden, touchedAt: this.touchedAt, asked, openedAt: this.openedAt,
    });
    if (!go) return false;
    this.switching = true;
    if (this.waiting) this.switchTo(this.reg.waiting);
    else location.reload();
    setTimeout(() => (this.switching = false), 30000);
    return true;
  }
}
