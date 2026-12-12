type AudioContextWindow = typeof window & { webkitAudioContext?: typeof AudioContext };

class WalkAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private crowd?: GainNode;
  private ambienceStarted = false;
  private readonly samples = new Map<string, AudioBuffer>();
  private readonly sampleLoads = new Map<string, Promise<AudioBuffer | undefined>>();
  private environmentId = "global_neutral";
  private oceanSource?: AudioBufferSourceNode;
  private gravelStepIndex = 0;

  async start(kitId = "ground_natural", environmentId = "global_neutral") {
    const Context = window.AudioContext ?? (window as AudioContextWindow).webkitAudioContext;
    if (!Context) return false;
    this.context ??= new Context();
    this.environmentId = environmentId;
    if (!this.master) {
      this.master = this.context.createGain();
      this.master.gain.value = this.muted() ? 0 : 0.7;
      this.master.connect(this.context.destination);
    }
    if (!this.ambienceStarted) this.startAmbience();
    await this.context.resume();
    if (kitId === "plastic_mixed") {
      void this.loadSample("plastic", "/assets/audio/freesound-plastic-crumple.mp3");
    } else if (kitId === "ground_natural" || kitId === "rock_strata") {
      void this.loadSample("gravel", "/assets/audio/freesound-gravel-footsteps.mp3");
    }
    if (environmentId === "singapore_coast" || environmentId === "open_ocean") {
      void this.loadSample("waves", "/assets/audio/freesound-ocean-wave.mp3").then((buffer) => {
        if (buffer && (this.environmentId === "singapore_coast" || this.environmentId === "open_ocean")) this.startOceanLoop(buffer);
      });
    } else {
      this.stopOceanLoop();
    }
    return true;
  }

  muted() {
    try { return localStorage.getItem("fathom-muted") === "true"; } catch { return false; }
  }

  setMuted(muted: boolean) {
    try { localStorage.setItem("fathom-muted", String(muted)); } catch { /* Audio can still be muted when storage is unavailable. */ }
    if (this.context && this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.7, this.context.currentTime, 0.08);
  }

  setCrowd(level: number) {
    if (!this.context || !this.crowd) return;
    this.crowd.gain.setTargetAtTime(Math.max(0, Math.min(0.055, level)), this.context.currentTime, 0.35);
  }

  footstep(kitId = "ground_natural") {
    if (!this.context || !this.master) return;
    const context = this.context;
    if (kitId === "plastic_mixed") {
      const rustle = this.samples.get("plastic");
      if (rustle) {
        const duration = Math.min(0.23, rustle.duration * 0.7);
        const offset = Math.random() * Math.max(0, rustle.duration - duration);
        this.playSample(rustle, offset, duration, 0.92 + Math.random() * 0.22, 0.12);
      }
    } else if (kitId === "ground_natural" || kitId === "rock_strata") {
      const gravel = this.samples.get("gravel");
      if (gravel) {
        const offsets = [0.04, 0.7, 1.37, 2.05];
        const offset = offsets[this.gravelStepIndex++ % offsets.length]!;
        this.playSample(gravel, offset, 0.55, 0.95 + Math.random() * 0.14, 0.17);
      }
    }
    const buffer = context.createBuffer(1, Math.floor(context.sampleRate * 0.11), context.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < channel.length; index++) channel[index] = (Math.random() * 2 - 1) * (1 - index / channel.length);
    const source = context.createBufferSource(); source.buffer = buffer;
    const filter = context.createBiquadFilter(); filter.type = "lowpass";
    filter.frequency.value = kitId === "plastic_mixed" ? 1_180 : kitId === "food_waste_bagged" ? 320 : kitId === "rock_strata" ? 690 : 520;
    const gain = context.createGain(); const now = context.currentTime;
    const peak = kitId === "plastic_mixed" ? 0.16 : 0.22;
    gain.gain.setValueAtTime(0.0001, now); gain.gain.exponentialRampToValueAtTime(peak, now + 0.012); gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.105);
    source.connect(filter); filter.connect(gain); gain.connect(this.master); source.start(now); source.stop(now + 0.12);
    if (kitId === "plastic_mixed") {
      const tap = context.createOscillator(); tap.type = "triangle"; tap.frequency.setValueAtTime(1_080 + Math.random() * 260, now);
      const tapGain = context.createGain(); tapGain.gain.setValueAtTime(0.055, now); tapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);
      tap.connect(tapGain); tapGain.connect(this.master); tap.start(now); tap.stop(now + 0.04);
    }
  }

  tick() {
    if (!this.context || !this.master) return;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain(); const now = this.context.currentTime;
    oscillator.type = "sine"; oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.0001, now); gain.gain.exponentialRampToValueAtTime(0.12, now + 0.004); gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    oscillator.connect(gain); gain.connect(this.master); oscillator.start(now); oscillator.stop(now + 0.08);
  }

  private startAmbience() {
    if (!this.context || !this.master) return;
    this.ambienceStarted = true;
    const context = this.context;
    const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < channel.length; index++) channel[index] = Math.random() * 2 - 1;
    const wind = context.createBufferSource(); wind.buffer = buffer; wind.loop = true;
    const filter = context.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 340;
    const windGain = context.createGain(); windGain.gain.value = 0.06;
    wind.connect(filter); filter.connect(windGain); windGain.connect(this.master); wind.start();
    this.crowd = context.createGain(); this.crowd.gain.value = 0; this.crowd.connect(this.master);
    for (const frequency of [92, 117, 143]) {
      const tone = context.createOscillator(); tone.type = "sine"; tone.frequency.value = frequency;
      const voice = context.createGain(); voice.gain.value = 0.12;
      tone.connect(voice); voice.connect(this.crowd); tone.start();
    }
  }

  private loadSample(name: string, url: string) {
    const ready = this.samples.get(name);
    if (ready) return Promise.resolve(ready);
    const existing = this.sampleLoads.get(name);
    if (existing) return existing;
    const load = fetch(url)
      .then((response) => response.ok ? response.arrayBuffer() : undefined)
      .then((bytes) => bytes && this.context ? this.context.decodeAudioData(bytes) : undefined)
      .then((buffer) => {
        if (buffer) this.samples.set(name, buffer);
        return buffer;
      })
      .catch(() => undefined)
      .finally(() => this.sampleLoads.delete(name));
    this.sampleLoads.set(name, load);
    return load;
  }

  private playSample(buffer: AudioBuffer, offset: number, duration: number, rate: number, peak: number) {
    if (!this.context || !this.master || offset >= buffer.duration) return;
    const context = this.context;
    const playDuration = Math.min(duration, buffer.duration - offset);
    if (playDuration <= 0) return;
    const source = context.createBufferSource(); source.buffer = buffer; source.playbackRate.value = rate;
    const gain = context.createGain(); const now = context.currentTime;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.018);
    gain.gain.setTargetAtTime(0.0001, now + Math.max(0.04, playDuration / rate - 0.035), 0.025);
    source.connect(gain); gain.connect(this.master);
    source.start(now, offset, playDuration); source.stop(now + playDuration / rate + 0.03);
  }

  private startOceanLoop(buffer: AudioBuffer) {
    if (!this.context || !this.master || this.oceanSource) return;
    const source = this.context.createBufferSource(); source.buffer = buffer; source.loop = true;
    const filter = this.context.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 1_250;
    const gain = this.context.createGain(); gain.gain.value = 0.035;
    source.connect(filter); filter.connect(gain); gain.connect(this.master); source.start();
    this.oceanSource = source;
  }

  private stopOceanLoop() {
    try { this.oceanSource?.stop(); } catch { /* The loop may already be stopped. */ }
    this.oceanSource?.disconnect();
    this.oceanSource = undefined;
  }
}

export const walkAudio = new WalkAudio();
