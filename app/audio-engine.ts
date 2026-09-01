export const BPM = 112;
export const BEAT_SECONDS = 60 / BPM;
export const BEAT_MS = BEAT_SECONDS * 1000;

export type SignalRarity = "common" | "odd" | "pirate" | "golden";

export type BroadcastPlan = {
  id: string;
  name: string;
  frequency: string;
  rarity: SignalRarity;
  palette: number;
};

type Palette = {
  root: number;
  scale: number[];
  progression: number[];
  chordTypes: Array<[number, number, number]>;
};

const PALETTES: Palette[] = [
  {
    root: 45,
    scale: [0, 2, 3, 5, 7, 9, 10],
    progression: [0, 3, 5, 7],
    chordTypes: [[0, 3, 7], [0, 4, 7], [0, 4, 7], [0, 3, 7]],
  },
  {
    root: 42,
    scale: [0, 2, 3, 5, 7, 9, 10],
    progression: [0, 5, 3, 7],
    chordTypes: [[0, 3, 7], [0, 4, 7], [0, 4, 7], [0, 3, 7]],
  },
  {
    root: 50,
    scale: [0, 2, 3, 5, 7, 9, 10],
    progression: [0, 3, 7, 5],
    chordTypes: [[0, 3, 7], [0, 4, 7], [0, 3, 7], [0, 4, 7]],
  },
];

function hashSeed(input: string) {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function getBroadcastPlan(dayKey: string): BroadcastPlan {
  const musicSeed = hashSeed(`music:v2:${dayKey}`);
  const rareRoll = hashSeed(`rare:v2:${dayKey}`) % 100;
  const rarity: SignalRarity =
    rareRoll === 0
      ? "golden"
      : rareRoll < 6
        ? "pirate"
        : rareRoll < 25
          ? "odd"
          : "common";
  const names: Record<SignalRarity, string[]> = {
    common: ["MIDNIGHT FM", "AFTERGLOW", "NIGHT SHIFT", "SIGNAL FUNK"],
    odd: ["ODD CARRIER", "BLUE STATIC", "SIDE BAND"],
    pirate: ["PIRATE TAKEOVER", "REDLINE 77"],
    golden: ["GOLDEN SIGNAL"],
  };
  const options = names[rarity];
  const name = options[musicSeed % options.length];
  const frequency = (88.1 + (musicSeed % 120) / 10).toFixed(1);
  return {
    id: `${dayKey}:${rarity}:${name}`,
    name,
    frequency: `${frequency} FM`,
    rarity,
    palette: musicSeed % PALETTES.length,
  };
}

function midiToHz(midi: number) {
  return 440 * 2 ** ((midi - 69) / 12);
}

function makeSaturationCurve(amount = 2.1) {
  const curve = new Float32Array(512);
  for (let index = 0; index < curve.length; index += 1) {
    const x = (index / (curve.length - 1)) * 2 - 1;
    curve[index] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

export function createAudioEngine(dayKey: string) {
  const AudioCtor =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtor) return null;

  let ctx: AudioContext;
  try {
    ctx = new AudioCtor({ latencyHint: "interactive" });
  } catch {
    ctx = new AudioCtor();
  }

  const plan = getBroadcastPlan(dayKey);
  const palette = PALETTES[plan.palette];
  const master = ctx.createGain();
  const musicBus = ctx.createGain();
  const cueBus = ctx.createGain();
  const musicFilter = ctx.createBiquadFilter();
  const speakerHighpass = ctx.createBiquadFilter();
  const speakerPresence = ctx.createBiquadFilter();
  const saturator = ctx.createWaveShaper();
  const compressor = ctx.createDynamicsCompressor();
  const delayInput = ctx.createGain();
  const delay = ctx.createDelay(1);
  const delayFilter = ctx.createBiquadFilter();
  const delayFeedback = ctx.createGain();
  const delayWet = ctx.createGain();

  master.gain.value = 0.62;
  musicBus.gain.value = 0.78;
  cueBus.gain.value = 0.84;
  musicFilter.type = "lowpass";
  musicFilter.frequency.value = 7600;
  musicFilter.Q.value = 0.35;
  speakerHighpass.type = "highpass";
  speakerHighpass.frequency.value = 70;
  speakerHighpass.Q.value = 0.7;
  speakerPresence.type = "peaking";
  speakerPresence.frequency.value = 1900;
  speakerPresence.Q.value = 0.7;
  speakerPresence.gain.value = 1.8;
  saturator.curve = makeSaturationCurve();
  saturator.oversample = "2x";
  compressor.threshold.value = -20;
  compressor.knee.value = 16;
  compressor.ratio.value = 6;
  compressor.attack.value = 0.004;
  compressor.release.value = 0.16;
  delay.delayTime.value = BEAT_SECONDS * 0.375;
  delayFilter.type = "lowpass";
  delayFilter.frequency.value = 2300;
  delayFeedback.gain.value = 0.22;
  delayWet.gain.value = 0.17;

  musicBus.connect(musicFilter);
  musicFilter.connect(master);
  cueBus.connect(master);
  master.connect(speakerHighpass);
  speakerHighpass.connect(speakerPresence);
  speakerPresence.connect(saturator);
  saturator.connect(compressor);
  compressor.connect(ctx.destination);
  delayInput.connect(delay);
  delay.connect(delayFilter);
  delayFilter.connect(delayWet);
  delayWet.connect(master);
  delayFilter.connect(delayFeedback);
  delayFeedback.connect(delayInput);

  const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  let noiseState = hashSeed(`noise:${dayKey}`) || 1;
  for (let index = 0; index < noiseData.length; index += 1) {
    noiseState ^= noiseState << 13;
    noiseState ^= noiseState >>> 17;
    noiseState ^= noiseState << 5;
    noiseData[index] = ((noiseState >>> 0) / 2147483648 - 1) * 0.88;
  }

  const safeTime = (when = ctx.currentTime + 0.004) =>
    Math.max(when, ctx.currentTime + 0.002);

  const scaleMidi = (degree: number, octave = 0) => {
    const wrapped = ((degree % palette.scale.length) + palette.scale.length) % palette.scale.length;
    const carried = Math.floor(degree / palette.scale.length);
    return palette.root + palette.scale[wrapped] + (octave + carried) * 12;
  };

  let destroyed = false;
  let activeOneShots = 0;
  const MAX_ONE_SHOTS = 96;
  const claimVoice = () => {
    if (destroyed || activeOneShots >= MAX_ONE_SHOTS) return false;
    activeOneShots += 1;
    return true;
  };
  const releaseVoice = () => {
    activeOneShots = Math.max(0, activeOneShots - 1);
  };

  const holdParam = (param: AudioParam, when: number) => {
    try {
      param.cancelAndHoldAtTime(when);
    } catch {
      const heldValue = param.value;
      param.cancelScheduledValues(when);
      param.setValueAtTime(heldValue, when);
    }
  };

  const route = (
    node: AudioNode,
    destination: AudioNode = musicBus,
    delaySend = 0,
  ) => {
    const sends: GainNode[] = [];
    node.connect(destination);
    if (delaySend > 0) {
      const send = ctx.createGain();
      send.gain.value = delaySend;
      node.connect(send);
      send.connect(delayInput);
      sends.push(send);
    }
    return sends;
  };

  const disconnectNodes = (...nodes: AudioNode[]) => {
    nodes.forEach((node) => {
      try {
        node.disconnect();
      } catch {
        // A finished one-shot may already have been released by the browser.
      }
    });
  };

  const noiseBurst = (
    when: number,
    duration: number,
    gain: number,
    type: BiquadFilterType,
    frequency: number,
    destination: AudioNode = musicBus,
    delaySend = 0,
  ) => {
    if (!claimVoice()) return;
    const start = safeTime(when);
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = noiseBuffer;
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, start);
    filter.Q.value = type === "bandpass" ? 0.85 : 0.35;
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + 0.002);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(filter);
    filter.connect(envelope);
    const sends = route(envelope, destination, delaySend);
    source.onended = () => {
      releaseVoice();
      disconnectNodes(source, filter, envelope, ...sends);
    };
    const maxOffset = Math.max(0, noiseBuffer.duration - duration - 0.01);
    source.start(
      start,
      ((noiseState >>> 0) % 997) / 997 * maxOffset,
      duration + 0.01,
    );
    noiseState = Math.imul(noiseState ^ 0x9e3779b9, 1597334677);
  };

  const synth = (
    when: number,
    midi: number,
    duration: number,
    gain: number,
    type: OscillatorType = "triangle",
    cutoff = 1800,
    destination: AudioNode = musicBus,
    delaySend = 0,
    detune = 0,
  ) => {
    if (!claimVoice()) return;
    const start = safeTime(when);
    const oscillator = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(midiToHz(midi), start);
    oscillator.detune.value = detune;
    filter.type = "lowpass";
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(Math.max(220, cutoff * 1.5), start);
    filter.frequency.exponentialRampToValueAtTime(Math.max(180, cutoff * 0.42), start + duration);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + 0.006);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(filter);
    filter.connect(envelope);
    const sends = route(envelope, destination, delaySend);
    oscillator.onended = () => {
      releaseVoice();
      disconnectNodes(oscillator, filter, envelope, ...sends);
    };
    oscillator.start(start);
    oscillator.stop(start + duration + 0.025);
  };

  const fmBell = (
    when: number,
    midi: number,
    gain = 0.055,
    destination: AudioNode = cueBus,
    delaySend = 0.1,
  ) => {
    if (!claimVoice()) return;
    const start = safeTime(when);
    const carrier = ctx.createOscillator();
    const modulator = ctx.createOscillator();
    const modDepth = ctx.createGain();
    const envelope = ctx.createGain();
    const frequency = midiToHz(midi);
    carrier.type = "sine";
    carrier.frequency.value = frequency;
    modulator.type = "sine";
    modulator.frequency.value = frequency * 2.01;
    modDepth.gain.setValueAtTime(frequency * 1.3, start);
    modDepth.gain.exponentialRampToValueAtTime(0.01, start + 0.34);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + 0.003);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.38);
    modulator.connect(modDepth);
    modDepth.connect(carrier.frequency);
    carrier.connect(envelope);
    const sends = route(envelope, destination, delaySend);
    carrier.onended = () => {
      releaseVoice();
      disconnectNodes(carrier, modulator, modDepth, envelope, ...sends);
    };
    carrier.start(start);
    modulator.start(start);
    carrier.stop(start + 0.42);
    modulator.stop(start + 0.42);
  };

  const kick = (when: number, gain = 0.14) => {
    if (!claimVoice()) return;
    const start = safeTime(when);
    const body = ctx.createOscillator();
    const bodyEnvelope = ctx.createGain();
    body.type = "sine";
    body.frequency.setValueAtTime(145, start);
    body.frequency.exponentialRampToValueAtTime(49, start + 0.13);
    bodyEnvelope.gain.setValueAtTime(gain, start);
    bodyEnvelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
    body.connect(bodyEnvelope);
    const sends = route(bodyEnvelope);
    body.onended = () => {
      releaseVoice();
      disconnectNodes(body, bodyEnvelope, ...sends);
    };
    body.start(start);
    body.stop(start + 0.2);
    noiseBurst(start, 0.014, gain * 0.2, "highpass", 2800);
  };

  const snare = (when: number, gain = 0.085, clap = false) => {
    const start = safeTime(when);
    noiseBurst(start, 0.14, gain, "bandpass", 1750, musicBus, 0.05);
    synth(start, palette.root + 20, 0.075, gain * 0.35, "triangle", 900);
    if (clap) {
      noiseBurst(start + 0.014, 0.055, gain * 0.48, "highpass", 1200);
      noiseBurst(start + 0.032, 0.07, gain * 0.35, "highpass", 1400);
    }
  };

  const hat = (when: number, gain = 0.032, open = false) => {
    noiseBurst(when, open ? 0.13 : 0.038, gain, "highpass", 6100, musicBus, open ? 0.04 : 0);
  };

  const rim = (when: number, gain = 0.035) => {
    synth(when, palette.root + 31, 0.032, gain, "square", 3600);
    synth(when + 0.004, palette.root + 43, 0.026, gain * 0.5, "square", 4200);
  };

  const bass = (when: number, midi: number, gain = 0.075, long = false) => {
    synth(when, midi + 12, long ? 0.38 : 0.27, gain, "sawtooth", 780);
    synth(when, midi + 12, long ? 0.4 : 0.29, gain * 0.33, "sine", 420);
  };

  const chord = (when: number, chordRoot: number, typeIndex: number, gain = 0.028) => {
    const intervals = palette.chordTypes[typeIndex % palette.chordTypes.length];
    intervals.forEach((interval, index) => {
      synth(
        when + index * 0.003,
        chordRoot + 12 + interval,
        0.34,
        gain,
        index === 1 ? "triangle" : "sawtooth",
        1650,
        musicBus,
        0.12,
        (index - 1) * 4,
      );
    });
  };

  const pluck = (
    when: number,
    degree: number,
    gain = 0.035,
    destination: AudioNode = musicBus,
    delaySend = 0.14,
  ) => {
    synth(when, scaleMidi(degree, 2), 0.095, gain, "square", 2500, destination, delaySend);
  };

  const levelGain = ctx.createGain();
  const levelFilter = ctx.createBiquadFilter();
  const levelA = ctx.createOscillator();
  const levelB = ctx.createOscillator();
  levelGain.gain.value = 0.0001;
  levelFilter.type = "bandpass";
  levelFilter.frequency.value = 600;
  levelFilter.Q.value = 2.4;
  levelA.type = "triangle";
  levelB.type = "sine";
  levelA.frequency.value = 440;
  levelB.frequency.value = 446;
  levelA.connect(levelFilter);
  levelB.connect(levelFilter);
  levelFilter.connect(levelGain);
  route(levelGain, cueBus, 0.04);
  levelA.start();
  levelB.start();

  const pttGain = ctx.createGain();
  const pttFilter = ctx.createBiquadFilter();
  const pttCarrier = ctx.createOscillator();
  const pttNoise = ctx.createBufferSource();
  pttGain.gain.value = 0.0001;
  pttFilter.type = "bandpass";
  pttFilter.frequency.value = 260;
  pttFilter.Q.value = 3.2;
  pttCarrier.type = "sawtooth";
  pttCarrier.frequency.value = midiToHz(palette.root + 12);
  pttNoise.buffer = noiseBuffer;
  pttNoise.loop = true;
  pttCarrier.connect(pttFilter);
  pttNoise.connect(pttFilter);
  pttFilter.connect(pttGain);
  route(pttGain, cueBus, 0.08);
  pttCarrier.start();
  pttNoise.start();

  let runAttempt = 1;
  let bSide = false;
  let runLengthBeats = 64;
  let lastTickAt = Number.NEGATIVE_INFINITY;
  let lastRadioScanAt = Number.NEGATIVE_INFINITY;
  let lastPadAt = Number.NEGATIVE_INFINITY;
  let lastLevelActive = false;
  let lastLevelValue = Number.NaN;
  let lastLevelTarget = Number.NaN;

  const setLevel = (value: number, target: number, active: boolean) => {
    const now = ctx.currentTime;
    if (!active) {
      if (!lastLevelActive) return;
      holdParam(levelGain.gain, now);
      levelGain.gain.setTargetAtTime(0.0001, now, 0.025);
      lastLevelActive = false;
      return;
    }
    if (
      lastLevelActive &&
      Math.abs(value - lastLevelValue) < 0.012 &&
      Math.abs(target - lastLevelTarget) < 0.012
    ) {
      return;
    }
    const error = Math.abs(value - target);
    const base = midiToHz(scaleMidi(2 + Math.round((value + 1) * 2), 1));
    holdParam(levelGain.gain, now);
    holdParam(levelA.frequency, now);
    holdParam(levelB.frequency, now);
    holdParam(levelFilter.frequency, now);
    levelGain.gain.setTargetAtTime(0.012 + Math.min(0.01, Math.abs(value) * 0.008), now, 0.018);
    levelA.frequency.setTargetAtTime(base, now, 0.02);
    levelB.frequency.setTargetAtTime(base + 1 + error * 42, now, 0.02);
    levelFilter.frequency.setTargetAtTime(520 + (1 - Math.min(1, error)) * 1150, now, 0.025);
    lastLevelActive = true;
    lastLevelValue = value;
    lastLevelTarget = target;
  };

  const resetGestures = () => {
    const now = ctx.currentTime;
    holdParam(levelGain.gain, now);
    levelGain.gain.setTargetAtTime(0.0001, now, 0.018);
    holdParam(pttGain.gain, now);
    pttGain.gain.setTargetAtTime(0.0001, now, 0.018);
    holdParam(pttFilter.frequency, now);
    pttFilter.frequency.setTargetAtTime(260, now, 0.02);
    holdParam(pttCarrier.frequency, now);
    pttCarrier.frequency.setTargetAtTime(
      midiToHz(palette.root + 12),
      now,
      0.02,
    );
    lastLevelActive = false;
    lastLevelValue = Number.NaN;
    lastLevelTarget = Number.NaN;
  };

  const pttDown = () => {
    const now = ctx.currentTime;
    holdParam(pttGain.gain, now);
    holdParam(pttFilter.frequency, now);
    holdParam(pttCarrier.frequency, now);
    noiseBurst(now + 0.002, 0.026, 0.02, "highpass", 2600, cueBus);
    pttGain.gain.linearRampToValueAtTime(0.011, now + 0.018);
    pttGain.gain.exponentialRampToValueAtTime(0.038, now + 1.05);
    pttFilter.frequency.exponentialRampToValueAtTime(1900, now + 1.4);
    pttCarrier.frequency.exponentialRampToValueAtTime(midiToHz(palette.root + 24), now + 1.55);
  };

  const pttUp = (quality = 1) => {
    const now = ctx.currentTime;
    holdParam(pttGain.gain, now);
    holdParam(pttFilter.frequency, now);
    holdParam(pttCarrier.frequency, now);
    pttGain.gain.setTargetAtTime(0.0001, now, 0.035);
    pttFilter.frequency.setTargetAtTime(260, now, 0.035);
    pttCarrier.frequency.setTargetAtTime(
      midiToHz(palette.root + 12),
      now,
      0.035,
    );
    if (quality >= 0.5) {
      kick(now + 0.006, 0.13 + quality * 0.025);
      chord(now + 0.012, palette.root, 0, 0.027 + quality * 0.008);
      pluck(now + 0.025, 7, 0.048, cueBus, 0.2);
    } else {
      noiseBurst(now + 0.006, 0.1, 0.05, "bandpass", 720, cueBus);
      synth(now + 0.006, palette.root + 5, 0.1, 0.035, "sawtooth", 520, cueBus);
    }
  };

  const tick = (direction = 1, value = 8, locked = false) => {
    if (ctx.currentTime - lastTickAt < 0.028) return;
    lastTickAt = ctx.currentTime;
    const now = ctx.currentTime + 0.003;
    noiseBurst(now, 0.016, 0.018, "highpass", 3600, cueBus);
    pluck(now, value, locked ? 0.048 : 0.026, cueBus, locked ? 0.16 : 0.035);
    if (locked) fmBell(now + 0.018, scaleMidi(value, 2), 0.035, cueBus, 0.12);
    if (direction < 0) synth(now, scaleMidi(value, 1), 0.045, 0.012, "triangle", 1500, cueBus);
  };

  const padVoiceAt = (index: number, when: number, strength = 0.9) => {
    if (index === 0) {
      bass(when, scaleMidi(0), 0.085 * strength, false);
      rim(when, 0.018 * strength);
    } else if (index === 1) {
      chord(when, palette.root + palette.progression[1], 1, 0.031 * strength);
    } else if (index === 2) {
      fmBell(when, scaleMidi(4, 2), 0.065 * strength, cueBus, 0.13);
    } else {
      snare(when, 0.09 * strength, true);
      pluck(when + 0.018, 6, 0.027 * strength, cueBus, 0.16);
    }
  };

  const pad = (index: number, quality = 1) => {
    if (ctx.currentTime - lastPadAt < 0.032) return;
    lastPadAt = ctx.currentTime;
    const now = ctx.currentTime + 0.003;
    padVoiceAt(index, now, quality <= 0 ? 0.48 : 0.9);
    if (quality >= 0.95) {
      noiseBurst(now + 0.004, 0.018, 0.022, "highpass", 4800, cueBus);
      noiseBurst(now + 0.043, 0.014, 0.015, "highpass", 6200, cueBus);
      pluck(now + 0.028, 11, 0.018, cueBus, 0.08);
    } else if (quality >= 0.75) {
      noiseBurst(now + 0.005, 0.018, 0.018, "highpass", 4300, cueBus);
    }
    if (quality <= 0) noiseBurst(now, 0.055, 0.025, "bandpass", 620, cueBus);
  };

  const cueAt = (when: number, degree: number, bright = false) => {
    if (when < ctx.currentTime - 0.05) return;
    fmBell(when, scaleMidi(degree, bright ? 2 : 1), bright ? 0.052 : 0.038, cueBus, bright ? 0.2 : 0.08);
  };

  const cuePadAt = (index: number, when: number) => {
    if (when < ctx.currentTime - 0.05) return;
    padVoiceAt(index, when, 0.62);
  };

  const padGateAt = (when: number) => {
    if (when < ctx.currentTime - 0.05) return;
    const first = when - BEAT_SECONDS * 0.75;
    const second = when - BEAT_SECONDS * 0.25;
    noiseBurst(first, 0.018, 0.012, "highpass", 3200, cueBus);
    synth(first, scaleMidi(0, 2), 0.025, 0.008, "square", 2600, cueBus);
    noiseBurst(second, 0.014, 0.016, "highpass", 4800, cueBus);
    synth(second, scaleMidi(7, 2), 0.02, 0.009, "square", 3800, cueBus);
  };

  const success = (value = 1, chain = 1) => {
    const now = ctx.currentTime + 0.004;
    chord(now, palette.root + palette.progression[chain % 4], chain % 4, 0.026);
    rim(now, 0.03);
    if (value >= 0.75) {
      pluck(now + 0.025, chain + 2, 0.034, cueBus, 0.15);
      pluck(now + 0.105, chain + 4, 0.029, cueBus, 0.18);
    }
    if (value >= 0.95) {
      fmBell(now + 0.18, scaleMidi(chain + 7, 2), 0.047, cueBus, 0.22);
    }
  };

  const miss = () => {
    const now = ctx.currentTime;
    musicFilter.frequency.cancelScheduledValues(now);
    musicFilter.frequency.setValueAtTime(Math.max(700, musicFilter.frequency.value), now);
    musicFilter.frequency.exponentialRampToValueAtTime(520, now + 0.045);
    musicFilter.frequency.exponentialRampToValueAtTime(7600, now + 0.28);
    noiseBurst(now + 0.004, 0.13, 0.052, "bandpass", 680, cueBus);
    synth(now + 0.006, palette.root + 5, 0.12, 0.038, "sawtooth", 480, cueBus);
  };

  const scheduleBeat = (
    beat: number,
    when: number,
    mix: number,
    chain = 0,
    gameplayPhase?: number,
    gameplayLocalBeat?: number,
  ) => {
    if (when < ctx.currentTime - 0.05) return;
    const start = safeTime(when);
    if (beat < 0) {
      const countIndex = beat + 4;
      rim(start, beat === -1 ? 0.052 : 0.034);
      pluck(start, [0, 2, 4, 7][countIndex] ?? 0, beat === -1 ? 0.045 : 0.025, cueBus, 0.08);
      if (beat === -4) noiseBurst(start, 0.16, 0.026, "bandpass", 1200, cueBus, 0.03);
      if (beat === -1 && (runAttempt === 4 || plan.rarity !== "common")) {
        fmBell(start + BEAT_SECONDS * 0.5, scaleMidi(9, 2), 0.038, cueBus, 0.2);
      }
      if (beat === -2 && bSide) {
        pluck(start + BEAT_SECONDS * 0.5, 11, 0.034, cueBus, 0.18);
      }
      return;
    }

    const proportionalPhase = Math.min(
      7,
      Math.floor((beat / Math.max(1, runLengthBeats)) * 8),
    );
    const phase =
      gameplayPhase === undefined
        ? proportionalPhase
        : Math.max(0, Math.min(7, Math.floor(gameplayPhase)));
    const phaseStart = Math.floor((phase * runLengthBeats) / 8);
    const local =
      gameplayLocalBeat === undefined
        ? beat - phaseStart
        : gameplayLocalBeat;
    const barBeat = beat % 4;
    const bar = Math.floor(beat / 4);
    const remixVariant = (runAttempt - 1) % 4;
    const progressionIndex =
      (bar + remixVariant) % palette.progression.length;
    const chordRoot = palette.root + palette.progression[progressionIndex];
    const swing = BEAT_SECONDS * [0.54, 0.5, 0.58, 0.52][remixVariant];
    const breakPhase = [4, 3, 5, 4][remixVariant];
    const isBreak = phase === breakPhase && local < 2;
    const layer = phase === 7 ? Math.max(mix, 5) : mix;

    if (isBreak) {
      if (local === 0) {
        noiseBurst(start, 0.44, 0.04, "bandpass", 920, musicBus, 0.16);
        chord(start, chordRoot, progressionIndex, 0.019);
      }
      hat(start + swing, 0.02, true);
      return;
    }

    if (barBeat === 0 || barBeat === 2) kick(start, phase === 7 ? 0.165 : 0.14);
    if (barBeat === 1 || barBeat === 3) snare(start, 0.078, layer >= 2);
    hat(start + swing, 0.029 + Math.min(0.009, layer * 0.0015), barBeat === 3);
    if (barBeat === 2) rim(start + BEAT_SECONDS * 0.76, 0.022);

    if (layer >= 1) {
      const bassIntervals = [
        [0, 0, 7, 12],
        [0, 7, 12, 7],
        [0, 0, 10, 7],
        [0, 12, 7, 10],
      ][remixVariant];
      bass(
        start + 0.008,
        chordRoot + bassIntervals[barBeat],
        phase === 7 ? 0.085 : 0.068,
        barBeat === 0,
      );
    }
    if (layer >= 2 && barBeat === 3) {
      kick(start + BEAT_SECONDS * 0.73, 0.075);
    }
    if (layer >= 3 && (barBeat === 0 || barBeat === 3)) {
      chord(start + (barBeat === 3 ? BEAT_SECONDS * 0.5 : 0.012), chordRoot, progressionIndex, 0.023);
    }
    if (layer >= 4) {
      hat(start + BEAT_SECONDS * 0.25, 0.018);
      if (barBeat === 1) rim(start + BEAT_SECONDS * 0.73, 0.026);
    }
    if (bSide) {
      hat(start + BEAT_SECONDS * 0.75, 0.015, barBeat === 3);
      if (barBeat === 1) {
        pluck(start + BEAT_SECONDS * 0.28, progressionIndex + 6, 0.019, musicBus, 0.18);
      }
    }
    if (layer >= 5 && barBeat % 2 === 0) {
      pluck(start + swing, progressionIndex + barBeat + 2, 0.026, musicBus, 0.16);
    }
    if (layer >= 6) {
      pluck(start + BEAT_SECONDS * 0.25, progressionIndex + barBeat + 4, 0.022, musicBus, 0.13);
      if (barBeat === 3) pluck(start + BEAT_SECONDS * 0.76, progressionIndex + 8, 0.025, musicBus, 0.18);
    }
    if (layer >= 7 && (beat + hashSeed(dayKey)) % 4 === 0) {
      fmBell(start + swing, scaleMidi(progressionIndex + 7, 2), 0.024, musicBus, 0.2);
    }
    if (layer >= 8 || (chain >= 6 && phase === 7)) {
      pluck(start + BEAT_SECONDS * 0.75, progressionIndex + barBeat + 9, 0.024, musicBus, 0.19);
    }

    if (local === 7 && layer >= 2) {
      rim(start + BEAT_SECONDS * 0.48, 0.034);
      snare(start + BEAT_SECONDS * 0.72, 0.052, layer >= 5);
      if (layer >= 5) hat(start + BEAT_SECONDS * 0.88, 0.035, true);
    }
  };

  const prepareRun = (
    attempt = 1,
    useBSide = false,
    totalBeats = 64,
  ) => {
    runAttempt = Math.max(1, attempt);
    bSide = useBSide;
    runLengthBeats = Math.max(8, totalBeats);
    const now = ctx.currentTime;
    holdParam(musicBus.gain, now);
    musicBus.gain.setTargetAtTime(0.78, now, 0.025);
    holdParam(delayWet.gain, now);
    delayWet.gain.setTargetAtTime(0.17, now, 0.025);
    musicFilter.frequency.cancelScheduledValues(now);
    musicFilter.frequency.setValueAtTime(7600, now);
    resetGestures();
    lastTickAt = Number.NEGATIVE_INFINITY;
    lastPadAt = Number.NEGATIVE_INFINITY;
  };

  const finale = (score: number, chain: number) => {
    const now = ctx.currentTime + 0.015;
    kick(now, 0.16);
    chord(now, palette.root, 0, 0.038);
    pluck(now + 0.08, 4, 0.04, cueBus, 0.2);
    pluck(now + 0.17, 7, 0.04, cueBus, 0.22);
    if (score >= 8500 || chain >= 7) {
      fmBell(now + 0.28, scaleMidi(11, 2), 0.06, cueBus, 0.25);
      fmBell(now + 0.43, scaleMidi(14, 2), 0.052, cueBus, 0.25);
    }
  };

  const radioScan = (direction = 1, preset = 0) => {
    if (ctx.currentTime - lastRadioScanAt < 0.034) return;
    lastRadioScanAt = ctx.currentTime;
    const now = ctx.currentTime + 0.003;
    const center = 1500 + preset * 340;
    noiseBurst(now, 0.035, 0.028, "bandpass", center, cueBus);
    noiseBurst(now + 0.026, 0.05, 0.014, "highpass", 3200, cueBus);
    synth(
      now + 0.004,
      scaleMidi(2 + preset + (direction > 0 ? 1 : 0), 2),
      0.052,
      0.019,
      "square",
      2400,
      cueBus,
    );
  };

  const radioOpen = () => {
    const now = ctx.currentTime + 0.004;
    resetGestures();
    noiseBurst(now, 0.18, 0.042, "bandpass", 720, cueBus);
    noiseBurst(now + 0.07, 0.18, 0.038, "bandpass", 1900, cueBus);
    noiseBurst(now + 0.15, 0.11, 0.026, "highpass", 4300, cueBus);
    rim(now + 0.2, 0.04);
    fmBell(now + 0.225, scaleMidi(9, 2), 0.028, cueBus, 0.08);
  };

  const radioBed = (mode: "off" | "tuning" | "offline") => {
    const now = ctx.currentTime;
    holdParam(pttGain.gain, now);
    holdParam(pttFilter.frequency, now);
    holdParam(pttCarrier.frequency, now);
    if (mode === "off") {
      pttGain.gain.setTargetAtTime(0.0001, now, 0.08);
      pttFilter.frequency.setTargetAtTime(260, now, 0.08);
      pttCarrier.frequency.setTargetAtTime(
        midiToHz(palette.root + 12),
        now,
        0.08,
      );
      return;
    }
    const offline = mode === "offline";
    pttGain.gain.setTargetAtTime(offline ? 0.012 : 0.0055, now, 0.16);
    pttFilter.frequency.setTargetAtTime(offline ? 760 : 470, now, 0.18);
    pttCarrier.frequency.setTargetAtTime(
      midiToHz(palette.root + (offline ? 19 : 12)),
      now,
      0.2,
    );
  };

  const radioHandoff = () => {
    const now = ctx.currentTime;
    holdParam(musicBus.gain, now);
    musicBus.gain.setTargetAtTime(0.0001, now, 0.22);
    holdParam(delayWet.gain, now);
    delayWet.gain.setTargetAtTime(0.0001, now, 0.18);
    noiseBurst(now + 0.025, 0.018, 0.012, "highpass", 5100, cueBus);
    fmBell(now + 0.045, scaleMidi(9, 2), 0.018, cueBus, 0.04);
  };

  const radioPause = () => {
    const now = ctx.currentTime + 0.003;
    noiseBurst(now, 0.065, 0.028, "bandpass", 650, cueBus);
    synth(now, scaleMidi(0, 1), 0.055, 0.017, "triangle", 780, cueBus);
  };

  const destroy = async () => {
    if (destroyed) return;
    destroyed = true;
    resetGestures();
    [levelA, levelB, pttCarrier, pttNoise].forEach((source) => {
      try {
        source.stop();
      } catch {
        // A closed context has already stopped its permanent sources.
      }
    });
    disconnectNodes(
      levelA,
      levelB,
      levelFilter,
      levelGain,
      pttCarrier,
      pttNoise,
      pttFilter,
      pttGain,
      musicBus,
      cueBus,
      musicFilter,
      delayInput,
      delay,
      delayFilter,
      delayFeedback,
      delayWet,
      master,
      speakerHighpass,
      speakerPresence,
      saturator,
      compressor,
    );
    if (ctx.state !== "closed") {
      try {
        await ctx.close();
      } catch {
        // Some WebViews close the context before resolving pagehide cleanup.
      }
    }
  };

  return {
    ctx,
    plan,
    tick,
    pad,
    cueAt,
    cuePadAt,
    padGateAt,
    success,
    miss,
    scheduleBeat,
    setLevel,
    pttDown,
    pttUp,
    resetGestures,
    prepareRun,
    finale,
    radioScan,
    radioOpen,
    radioBed,
    radioHandoff,
    radioPause,
    destroy,
  };
}

export type AudioEngine = NonNullable<ReturnType<typeof createAudioEngine>>;
