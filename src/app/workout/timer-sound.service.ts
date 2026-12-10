import { Injectable, signal } from '@angular/core';

const STORAGE_KEY = 'fitness.timerSound.enabled';

/**
 * Short beep + vibration when a timer reaches its target (rest over, timed set done).
 *
 * The tone is synthesised with the Web Audio API so there is no sound file to load. Browsers only
 * let a page make noise after the user has interacted with it, so {@link unlock} must be called from
 * a click/tap handler (ticking off a set is enough) before the beep is needed.
 */
@Injectable({ providedIn: 'root' })
export class TimerSoundService {
  /** User preference, remembered across sessions. On by default. */
  readonly enabled = signal<boolean>(readStoredPreference());

  private audioContext: AudioContext | null = null;

  toggle(): void {
    this.setEnabled(!this.enabled());
  }

  setEnabled(value: boolean): void {
    this.enabled.set(value);
    try {
      localStorage.setItem(STORAGE_KEY, value ? '1' : '0');
    } catch {
      // Private mode or storage disabled - the setting just won't persist.
    }
    if (value) {
      this.unlock();
    }
  }

  /** Call from a user gesture so the browser allows audio later, when the timer fires on its own. */
  unlock(): void {
    if (!this.enabled()) return;
    const ctx = this.getContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
  }

  /** Three short beeps and a vibration pattern. No-op when disabled or unsupported. */
  beep(): void {
    if (!this.enabled()) return;
    this.playTones();
    this.vibrate();
  }

  private playTones(): void {
    const ctx = this.getContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    const beepLength = 0.15;
    const gap = 0.1;
    const start = ctx.currentTime + 0.01;
    for (let i = 0; i < 3; i++) {
      const at = start + i * (beepLength + gap);
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = i === 2 ? 1320 : 880; // last beep a bit higher
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.4, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + beepLength);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(at);
      oscillator.stop(at + beepLength + 0.02);
    }
  }

  private vibrate(): void {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    try {
      navigator.vibrate([200, 100, 200, 100, 300]);
    } catch {
      // Some browsers throw when vibration is not allowed - not worth surfacing.
    }
  }

  private getContext(): AudioContext | null {
    if (this.audioContext) return this.audioContext;
    const Ctor = typeof AudioContext !== 'undefined' ? AudioContext : null;
    if (!Ctor) return null;
    try {
      this.audioContext = new Ctor();
    } catch {
      this.audioContext = null;
    }
    return this.audioContext;
  }
}

function readStoredPreference(): boolean {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored == null ? true : stored === '1';
  } catch {
    return true;
  }
}
