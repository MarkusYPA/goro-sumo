const MUTE_STORAGE_KEY = "sumo-superdash:muted";

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/**
 * Lightweight zero-asset procedural Web Audio SFX engine for Sumo Superdash.
 * Safely unlocks on first user gesture and persists mute preference in localStorage.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted: boolean;
  private lastCollisionSoundTime = 0;
  private lastDashSoundTime = 0;

  constructor() {
    this.muted = this.loadMutedPreference();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, nextMuted ? "1" : "0");
    } catch {
      // Ignore storage failures in private browsing.
    }
  }

  public toggleMuted(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.unlock();
      this.playCountdownTick();
    }
    return this.muted;
  }

  /**
   * Call inside a pointerdown / keydown handler to unlock Web Audio safely.
   */
  public unlock(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume().catch(() => {
        // Autoplay still blocked; will retry on next gesture.
      });
    }
  }

  public playDash(strength: number, isSpin: boolean): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastDashSoundTime < 0.045) return;
    this.lastDashSoundTime = now;

    const s = Math.min(Math.max(strength, 0.2), 1);

    // Filtered noise whoosh
    const noise = this.createNoiseSource(ctx);
    if (noise) {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(isSpin ? 620 : 380, now);
      filter.frequency.exponentialRampToValueAtTime(isSpin ? 1450 : 190, now + 0.14);
      filter.Q.value = isSpin ? 2.4 : 1.1;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11 * s, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + 0.16);
    }

    // Subtle spin whistle or low thrust swoosh
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = isSpin ? "triangle" : "sine";
    osc.frequency.setValueAtTime(isSpin ? 260 : 145, now);
    osc.frequency.exponentialRampToValueAtTime(isSpin ? 460 + s * 140 : 72, now + 0.13);

    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(0.08 * s, now + 0.015);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  public playCollision(impactSpeed: number): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (now - this.lastCollisionSoundTime < 0.04) return;
    this.lastCollisionSoundTime = now;

    const intensity = Math.min(Math.max(impactSpeed / 360, 0.18), 1.1);

    // Meaty sumo belly thud (pitch-dropping sine)
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(125 + intensity * 45, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.12);

    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(0.22 * intensity, now + 0.006);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);

    // Crisp slap transient on medium/hard collisions
    const noise = this.createNoiseSource(ctx);
    if (noise && intensity > 0.35) {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 950;
      filter.Q.value = 0.9;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11 * intensity, now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + 0.07);
    }
  }

  public playThrow(strength: number, isSpin: boolean, slipped: boolean = false): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const s = Math.min(Math.max(strength, 0.2), 1);

    if (slipped) {
      // Crisp cloth-slip / tug snap when throw distance broke before release
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(460, now);
      osc.frequency.exponentialRampToValueAtTime(145, now + 0.09);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.11);
      return;
    }

    // Heavy sumo heave thump (rising lift then release drop)
    const heave = ctx.createOscillator();
    const heaveGain = ctx.createGain();
    heave.type = "triangle";
    heave.frequency.setValueAtTime(105, now);
    heave.frequency.exponentialRampToValueAtTime(175 + s * 55, now + 0.055);
    heave.frequency.exponentialRampToValueAtTime(64, now + 0.18);

    heaveGain.gain.setValueAtTime(0.001, now);
    heaveGain.gain.linearRampToValueAtTime(0.18 * s, now + 0.015);
    heaveGain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

    heave.connect(heaveGain);
    heaveGain.connect(ctx.destination);
    heave.start(now);
    heave.stop(now + 0.21);

    // Sweeping fling whoosh
    const noise = this.createNoiseSource(ctx);
    if (noise) {
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(320, now);
      filter.frequency.exponentialRampToValueAtTime(
        isSpin ? 1550 : 980 + s * 320,
        now + 0.17,
      );
      filter.Q.value = isSpin ? 2.2 : 1.3;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.14 * s, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);
      noise.stop(now + 0.2);
    }
  }

  /**
   * Authentic wooden hyoshigi clapper tick for 3 - 2 - 1 countdown.
   */
  public playCountdownTick(): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(640, now + 0.045);

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1200;
    filter.Q.value = 3.2;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  /**
   * Resonant taiko drum + bright hyoshigi double-clack on "HAKKEYOI!".
   */
  public playHakkeyoi(): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    // Deep taiko hit
    const drum = ctx.createOscillator();
    const drumGain = ctx.createGain();
    drum.type = "sine";
    drum.frequency.setValueAtTime(155, now);
    drum.frequency.exponentialRampToValueAtTime(58, now + 0.28);

    drumGain.gain.setValueAtTime(0.001, now);
    drumGain.gain.linearRampToValueAtTime(0.28, now + 0.008);
    drumGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    drum.connect(drumGain);
    drumGain.connect(ctx.destination);
    drum.start(now);
    drum.stop(now + 0.36);

    // Bright clapper accent
    const clack = ctx.createOscillator();
    const clackGain = ctx.createGain();
    clack.type = "triangle";
    clack.frequency.setValueAtTime(1180, now);
    clack.frequency.exponentialRampToValueAtTime(860, now + 0.07);

    clackGain.gain.setValueAtTime(0.001, now);
    clackGain.gain.linearRampToValueAtTime(0.12, now + 0.004);
    clackGain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    clack.connect(clackGain);
    clackGain.connect(ctx.destination);
    clack.start(now);
    clack.stop(now + 0.09);
  }

  /**
   * Dramatic ring-out taiko boom (plus celebratory chime on victory).
   */
  public playRingOut(isVictory: boolean = false): void {
    const ctx = this.getReadyContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    // Low taiko boom
    const boom = ctx.createOscillator();
    const boomGain = ctx.createGain();
    boom.type = "sine";
    boom.frequency.setValueAtTime(130, now);
    boom.frequency.exponentialRampToValueAtTime(40, now + 0.42);

    boomGain.gain.setValueAtTime(0.001, now);
    boomGain.gain.linearRampToValueAtTime(0.28, now + 0.01);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    boom.connect(boomGain);
    boomGain.connect(ctx.destination);
    boom.start(now);
    boom.stop(now + 0.48);

    if (isVictory) {
      const notes = [523.25, 659.25, 783.99]; // C5 - E5 - G5 celebratory triad
      for (let i = 0; i < notes.length; i++) {
        const t = now + 0.06 + i * 0.07;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(notes[i], t);

        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.11, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.36);
      }
    }
  }

  private loadMutedPreference(): boolean {
    try {
      return window.localStorage.getItem(MUTE_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      return null;
    }
  }

  private getReadyContext(): AudioContext | null {
    if (this.muted) return null;
    const ctx = this.ensureContext();
    if (!ctx) return null;
    if (ctx.state === "suspended") {
      void ctx.resume().catch(() => {
        // Ignore until next user gesture.
      });
    }
    return ctx;
  }

  private createNoiseSource(ctx: AudioContext): AudioBufferSourceNode | null {
    if (!this.noiseBuffer) {
      const length = Math.floor(ctx.sampleRate * 0.25);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buffer;
    }

    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    return source;
  }
}
