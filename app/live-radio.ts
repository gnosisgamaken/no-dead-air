export type RadioMood =
  | "decompress"
  | "groove"
  | "peak"
  | "leftfield";

export type RadioStation = {
  id: string;
  name: string;
  city: string;
  country: string;
  timeZone: string;
  callSign: string;
  strapline: string;
  moods: RadioMood[];
  streamUrls: string[];
  gain: number;
  homepage: string;
  supportUrl: string;
};

export type RadioPlaybackState =
  | "ready"
  | "tuning"
  | "live"
  | "buffering"
  | "paused"
  | "blocked"
  | "offline";

export type RadioSnapshot = {
  state: RadioPlaybackState;
  stationId: string | null;
  message: string;
};

export type NightDialInput = {
  dayKey: string;
  score: number;
  maxChain: number;
  attempt: number;
  rarity: "common" | "odd" | "pirate" | "golden";
};

// Direct HTTPS feeds published or used by each station's own player. They are
// intentionally played in the browser: never proxied, cached, recorded, or
// passed through Web Audio. Keep station attribution visible in the UI.
export const RADIO_STATIONS: RadioStation[] = [
  {
    id: "kiosk",
    name: "KIOSK RADIO",
    city: "BRUSSELS",
    country: "BELGIUM",
    timeZone: "Europe/Brussels",
    callSign: "BXL.01",
    strapline: "ECLECTIC UNDERGROUND · COMMUNITY SIGNAL",
    moods: ["groove", "peak", "leftfield"],
    streamUrls: [
      "https://kioskradiobxl.out.airtime.pro/kioskradiobxl_b",
    ],
    gain: 0.52,
    homepage: "https://www.kioskradio.com/",
    supportUrl: "https://www.kioskradio.com/",
  },
  {
    id: "dublab",
    name: "DUBLAB",
    city: "LOS ANGELES",
    country: "USA",
    timeZone: "America/Los_Angeles",
    callSign: "LAX.02",
    strapline: "FUTURE ROOTS · FREEFORM TRANSMISSION",
    moods: ["decompress", "groove", "leftfield"],
    streamUrls: ["https://dublab.out.airtime.pro/dublab_a"],
    gain: 0.78,
    homepage: "https://www.dublab.com/",
    supportUrl: "https://shop.dublab.com/products/dublab-donation",
  },
  {
    id: "noods",
    name: "NOODS RADIO",
    city: "BRISTOL",
    country: "UK",
    timeZone: "Europe/London",
    callSign: "BRS.03",
    strapline: "LEFTFIELD RADIO · BRISTOL AFTER DARK",
    moods: ["groove", "peak", "leftfield"],
    streamUrls: ["https://noods-radio.radiocult.fm/stream"],
    gain: 0.4,
    homepage: "https://noodsradio.com/",
    supportUrl: "https://noodsradio.com/luvers",
  },
  {
    id: "alhara",
    name: "RADIO ALHARA",
    city: "BETHLEHEM",
    country: "PALESTINE",
    timeZone: "Asia/Hebron",
    callSign: "BLM.04",
    strapline: "COMMUNITY WAVES · GLOBAL EXPERIMENTAL",
    moods: ["decompress", "groove", "leftfield"],
    streamUrls: ["https://stream.radioalhara.net/ra"],
    gain: 0.46,
    homepage: "https://www.radioalhara.net/",
    supportUrl: "https://www.radioalhara.net/",
  },
  {
    id: "worldwide",
    name: "WORLDWIDE FM",
    city: "LONDON / WORLD",
    country: "GLOBAL",
    timeZone: "Europe/London",
    callSign: "GLB.05",
    strapline: "GLOBAL MUSIC · JAZZ · SOUL · ELECTRONIC",
    moods: ["decompress", "groove", "peak"],
    streamUrls: ["https://worldwide-fm.radiocult.fm/stream"],
    gain: 0.52,
    homepage: "https://worldwidefm.net/",
    supportUrl: "https://www.worldwidefm.net/membership",
  },
  {
    id: "mutant",
    name: "MUTANT RADIO",
    city: "TBILISI",
    country: "GEORGIA",
    timeZone: "Asia/Tbilisi",
    callSign: "TBS.06",
    strapline: "MUTANT WAVES · POST-PUNK · TECHNO",
    moods: ["peak", "groove", "leftfield"],
    streamUrls: ["https://www.radioking.com/play/mutant-radio"],
    gain: 0.38,
    homepage: "https://www.mutantradio.net/",
    supportUrl: "https://www.mutantradio.net/",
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

function stationHour(station: RadioStation, date: Date) {
  try {
    const hour = new Intl.DateTimeFormat("en-GB", {
      timeZone: station.timeZone,
      hour: "2-digit",
      hour12: false,
    }).formatToParts(date).find((part) => part.type === "hour")?.value;
    const parsed = Number(hour);
    return Number.isFinite(parsed) ? parsed % 24 : 12;
  } catch {
    return 12;
  }
}

export function stationIsAfterDark(station: RadioStation, date = new Date()) {
  const hour = stationHour(station, date);
  return hour >= 19 || hour < 6;
}

export function formatStationTime(station: RadioStation, date = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: station.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  } catch {
    return "--:--";
  }
}

export function runMoodFor(input: NightDialInput): RadioMood {
  if (input.rarity === "pirate" || input.rarity === "odd") {
    return "leftfield";
  }
  if (input.score >= 8500 || input.maxChain >= 7) return "peak";
  if (input.score >= 6000 || input.maxChain >= 4) return "groove";
  return "decompress";
}

export function buildNightDialLineup(
  input: NightDialInput,
  date = new Date(),
) {
  const mood = runMoodFor(input);
  const utcBucket = Math.floor(date.getUTCHours() / 3);
  return [...RADIO_STATIONS].sort((left, right) => {
    const rank = (station: RadioStation) => {
      const moodMatch = station.moods.includes(mood) ? 50 : 8;
      const afterDark = stationIsAfterDark(station, date) ? 30 : 0;
      const jitter =
        hashSeed(
          `${input.dayKey}:${utcBucket}:${input.attempt}:${Math.floor(input.score / 1000)}:${station.id}`,
        ) % 20;
      return moodMatch + afterDark + jitter;
    };
    return rank(right) - rank(left);
  });
}

export function handoffReason(
  station: RadioStation,
  input: NightDialInput,
  date = new Date(),
) {
  const night = stationIsAfterDark(station, date)
    ? `${station.city} AFTER DARK`
    : `LIVE FROM ${station.city}`;
  if (input.rarity === "pirate") return `PIRATE SIGNAL + ${night}`;
  if (input.rarity === "odd") return `ODD CARRIER + ${night}`;
  if (input.maxChain >= 6) return `${input.maxChain}-CHAIN + ${night}`;
  if (input.score >= 8500) return `${input.score} PULSE + ${night}`;
  if (input.score < 5500) return `COOLDOWN + ${night}`;
  return `NIGHT MATCH + ${night}`;
}

type MediaFactory = () => HTMLAudioElement;

type Attempt = {
  station: RadioStation;
  url: string;
};

// A ten-millisecond silent PCM sample. Looping it from the launch gesture keeps
// one reusable media element unlocked until the automatic post-run handoff.
const MEDIA_UNLOCK_SAMPLE =
  "data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==";

export class LiveRadioController {
  private activeAudio: HTMLAudioElement | null = null;
  private activeStation: RadioStation | null = null;
  private candidateAudio: HTMLAudioElement | null = null;
  private primedAudio: HTMLAudioElement | null = null;
  private desiredPlaying = false;
  private snapshot: RadioSnapshot = {
    state: "ready",
    stationId: null,
    message: "PTT TO OPEN CHANNEL",
  };
  private generation = 0;
  private startupTimer: number | null = null;
  private bufferTimer: number | null = null;
  private retryTimer: number | null = null;
  private stableTimer: number | null = null;
  private rampTimers = new Map<HTMLAudioElement, number>();
  private cleanups = new Map<HTMLAudioElement, () => void>();
  private media = new Set<HTMLAudioElement>();
  private fallbackStations: RadioStation[] = [];
  private recoveryUsed = false;

  constructor(
    private readonly onSnapshot: (snapshot: RadioSnapshot) => void,
    private readonly createMedia: MediaFactory = () => new Audio(),
  ) {}

  get current() {
    return this.snapshot;
  }

  get isPlaying() {
    return this.desiredPlaying && (
      this.snapshot.state === "live" ||
      this.snapshot.state === "buffering" ||
      this.snapshot.state === "tuning"
    );
  }

  primeFromGesture() {
    if (this.primedAudio || this.activeAudio || this.candidateAudio) return;
    const audio = this.createMedia();
    this.media.add(audio);
    this.primedAudio = audio;
    audio.preload = "auto";
    audio.loop = true;
    audio.volume = 0;
    audio.src = MEDIA_UNLOCK_SAMPLE;
    void audio.play().catch(() => {
      if (this.primedAudio !== audio) return;
      this.primedAudio = null;
      this.releaseMedia(audio);
    });
  }

  async toggle(station: RadioStation, fallbacks: RadioStation[]) {
    if (
      this.desiredPlaying &&
      this.snapshot.stationId === station.id &&
      (this.snapshot.state === "live" ||
        this.snapshot.state === "buffering" ||
        this.snapshot.state === "tuning")
    ) {
      this.pause();
      return;
    }
    await this.play(station, fallbacks);
  }

  async play(station: RadioStation, fallbacks: RadioStation[]) {
    this.desiredPlaying = true;
    this.clearTransientTimers();
    this.fallbackStations = fallbacks.filter(
      (candidate) => candidate.id !== station.id,
    );
    this.recoveryUsed = false;

    if (this.activeAudio && this.activeStation?.id === station.id) {
      await this.resumeActive();
      return;
    }

    const attempts = this.makeAttempts(station, this.fallbackStations);
    await this.startAttempt(attempts, 0, ++this.generation);
  }

  pause() {
    this.desiredPlaying = false;
    this.generation += 1;
    this.clearTransientTimers();
    if (this.candidateAudio) {
      this.releaseMedia(this.candidateAudio);
      this.candidateAudio = null;
    }
    if (this.activeAudio) {
      this.rampVolume(this.activeAudio, 0, 180, () => {
        if (!this.desiredPlaying) this.activeAudio?.pause();
      });
    }
    this.emit({
      state: "paused",
      stationId: this.activeStation?.id ?? this.snapshot.stationId,
      message: "CHANNEL MUTED · PTT TO RESUME",
    });
  }

  stop(preservePrime = false) {
    this.desiredPlaying = false;
    this.generation += 1;
    this.clearTransientTimers();
    const media = [...this.media];
    const preserved = preservePrime ? this.primedAudio : null;
    this.candidateAudio = null;
    this.activeAudio = null;
    this.activeStation = null;
    if (!preservePrime) this.primedAudio = null;
    media.forEach((element) => {
      if (element !== preserved) this.releaseMedia(element);
    });
    this.emit({
      state: "ready",
      stationId: null,
      message: "PTT TO OPEN CHANNEL",
    });
  }

  private makeAttempts(
    primary: RadioStation,
    fallbacks: RadioStation[],
  ) {
    const primaryAttempts = primary.streamUrls.map((url) => ({
      station: primary,
      url,
    }));
    const fallbackAttempts = fallbacks.flatMap((station) =>
      station.streamUrls.map((url) => ({ station, url })),
    );
    const seen = new Set<string>();
    return [...primaryAttempts, ...fallbackAttempts]
      .filter((attempt) => {
        const key = `${attempt.station.id}:${attempt.url}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 3);
  }

  private async resumeActive() {
    const audio = this.activeAudio;
    const station = this.activeStation;
    if (!audio || !station) return;
    const token = ++this.generation;
    this.emit({
      state: "tuning",
      stationId: station.id,
      message: "REOPENING CHANNEL…",
    });
    audio.volume = 0;
    try {
      await audio.play();
      if (token !== this.generation || !this.desiredPlaying) return;
      this.rampVolume(audio, station.gain, 700);
      this.emit({
        state: "live",
        stationId: station.id,
        message: "ON AIR · WHEEL TO SCAN",
      });
    } catch (error) {
      if (token !== this.generation) return;
      if (this.isAutoplayError(error)) this.desiredPlaying = false;
      this.emit({
        state: this.isAutoplayError(error) ? "blocked" : "offline",
        stationId: station.id,
        message: this.isAutoplayError(error)
          ? "ONE PRESS NEEDED · PTT TO START LIVE"
          : "NO CARRIER · PTT TO RETRY",
      });
    }
  }

  private async startAttempt(
    attempts: Attempt[],
    index: number,
    token: number,
  ): Promise<void> {
    if (token !== this.generation || !this.desiredPlaying) return;
    const attempt = attempts[index];
    if (!attempt) {
      if (this.activeAudio && this.activeStation) {
        this.emit({
          state: "live",
          stationId: this.activeStation.id,
          message: "SIGNAL HELD · ALT CHANNEL OFFLINE",
        });
      } else {
        this.emit({
          state: "offline",
          stationId: this.snapshot.stationId,
          message: "NO CARRIER · PTT TO RETRY",
        });
      }
      return;
    }

    if (this.candidateAudio) this.releaseMedia(this.candidateAudio);
    const audio = this.primedAudio ?? this.createMedia();
    if (audio === this.primedAudio) this.primedAudio = null;
    this.media.add(audio);
    this.candidateAudio = audio;
    audio.preload = "none";
    audio.loop = false;
    audio.volume = 0;
    audio.src = attempt.url;

    this.emit({
      state: "tuning",
      stationId: attempt.station.id,
      message: index === 0 ? "HUNTING CARRIER…" : "TRYING NIGHT RELAY…",
    });

    const fail = () => {
      if (token !== this.generation || this.candidateAudio !== audio) return;
      this.clearStartupTimer();
      this.releaseMedia(audio);
      this.candidateAudio = null;
      this.retryTimer = window.setTimeout(() => {
        this.retryTimer = null;
        void this.startAttempt(attempts, index + 1, token);
      }, 650);
    };

    const playing = () => {
      if (
        token !== this.generation ||
        !this.desiredPlaying ||
        this.candidateAudio !== audio
      ) {
        return;
      }
      this.clearStartupTimer();
      const previous = this.activeAudio;
      this.candidateAudio = null;
      this.activeAudio = audio;
      this.activeStation = attempt.station;
      this.rampVolume(audio, attempt.station.gain, 900);
      this.scheduleRecoveryReset(audio, token);
      if (previous && previous !== audio) {
        this.rampVolume(previous, 0, 180, () => this.releaseMedia(previous));
      }
      this.emit({
        state: "live",
        stationId: attempt.station.id,
        message: "ON AIR · WHEEL TO SCAN",
      });
    };

    const waiting = () => {
      if (this.candidateAudio !== audio || token !== this.generation) return;
      this.emit({
        state: "buffering",
        stationId: attempt.station.id,
        message: "LOCKING LIVE SIGNAL…",
      });
    };

    audio.addEventListener("playing", playing);
    audio.addEventListener("waiting", waiting);
    audio.addEventListener("stalled", waiting);
    audio.addEventListener("error", fail);
    audio.addEventListener("ended", fail);
    this.cleanups.set(audio, () => {
      audio.removeEventListener("playing", playing);
      audio.removeEventListener("waiting", waiting);
      audio.removeEventListener("stalled", waiting);
      audio.removeEventListener("error", fail);
      audio.removeEventListener("ended", fail);
    });

    this.startupTimer = window.setTimeout(fail, 8_000);
    try {
      await audio.play();
    } catch (error) {
      if (token !== this.generation || this.candidateAudio !== audio) return;
      if (this.isAutoplayError(error)) {
        this.clearStartupTimer();
        this.releaseMedia(audio);
        this.candidateAudio = null;
        if (this.activeAudio && this.activeStation) {
          this.desiredPlaying = true;
          this.emit({
            state: "live",
            stationId: this.activeStation.id,
            message: "SIGNAL HELD · TAP TO RETUNE",
          });
        } else {
          this.desiredPlaying = false;
          this.emit({
            state: "blocked",
            stationId: attempt.station.id,
            message: "ONE PRESS NEEDED · PTT TO START LIVE",
          });
        }
      } else {
        fail();
      }
    }
  }

  private wireActiveMedia(audio: HTMLAudioElement, station: RadioStation) {
    const existingCleanup = this.cleanups.get(audio);
    existingCleanup?.();
    const token = this.generation;
    const waiting = () => {
      if (
        token !== this.generation ||
        this.activeAudio !== audio ||
        !this.desiredPlaying
      ) {
        return;
      }
      this.emit({
        state: "buffering",
        stationId: station.id,
        message: "LIVE SIGNAL BUFFERING…",
      });
      this.clearBufferTimer();
      this.bufferTimer = window.setTimeout(() => {
        if (
          token === this.generation &&
          this.activeAudio === audio &&
          this.desiredPlaying
        ) {
          this.recoverActive(station);
        }
      }, 8_000);
    };
    const playing = () => {
      if (
        token !== this.generation ||
        this.activeAudio !== audio ||
        !this.desiredPlaying
      ) {
        return;
      }
      this.clearBufferTimer();
      this.scheduleRecoveryReset(audio, token);
      this.emit({
        state: "live",
        stationId: station.id,
        message: "ON AIR · WHEEL TO SCAN",
      });
    };
    const failed = () => {
      if (
        token === this.generation &&
        this.activeAudio === audio &&
        this.desiredPlaying
      ) {
        this.recoverActive(station);
      }
    };
    audio.addEventListener("waiting", waiting);
    audio.addEventListener("stalled", waiting);
    audio.addEventListener("playing", playing);
    audio.addEventListener("error", failed);
    audio.addEventListener("ended", failed);
    this.cleanups.set(audio, () => {
      audio.removeEventListener("waiting", waiting);
      audio.removeEventListener("stalled", waiting);
      audio.removeEventListener("playing", playing);
      audio.removeEventListener("error", failed);
      audio.removeEventListener("ended", failed);
    });
  }

  private recoverActive(station: RadioStation) {
    if (this.recoveryUsed) {
      const failedAudio = this.activeAudio;
      this.activeAudio = null;
      this.activeStation = null;
      if (failedAudio) this.releaseMedia(failedAudio);
      this.emit({
        state: "offline",
        stationId: station.id,
        message: "NO CARRIER · PTT TO RETRY",
      });
      return;
    }
    this.recoveryUsed = true;
    const failedAudio = this.activeAudio;
    this.activeAudio = null;
    this.activeStation = null;
    if (failedAudio) this.releaseMedia(failedAudio);
    const attempts = this.makeAttempts(station, this.fallbackStations);
    void this.startAttempt(attempts, 0, ++this.generation);
  }

  private rampVolume(
    audio: HTMLAudioElement,
    target: number,
    durationMs: number,
    onComplete?: () => void,
  ) {
    const oldTimer = this.rampTimers.get(audio);
    if (oldTimer !== undefined) window.clearInterval(oldTimer);
    const from = audio.volume;
    const started = performance.now();
    const timer = window.setInterval(() => {
      const progress = Math.min(1, (performance.now() - started) / durationMs);
      audio.volume = Math.max(0, Math.min(1, from + (target - from) * progress));
      if (progress >= 1) {
        window.clearInterval(timer);
        this.rampTimers.delete(audio);
        onComplete?.();
      }
    }, 35);
    this.rampTimers.set(audio, timer);
  }

  private releaseMedia(audio: HTMLAudioElement) {
    const ramp = this.rampTimers.get(audio);
    if (ramp !== undefined) {
      window.clearInterval(ramp);
      this.rampTimers.delete(audio);
    }
    this.cleanups.get(audio)?.();
    this.cleanups.delete(audio);
    this.media.delete(audio);
    try {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    } catch {
      // A closing WebView may have already released the media element.
    }
  }

  private clearStartupTimer() {
    if (this.startupTimer !== null) window.clearTimeout(this.startupTimer);
    this.startupTimer = null;
  }

  private clearBufferTimer() {
    if (this.bufferTimer !== null) window.clearTimeout(this.bufferTimer);
    this.bufferTimer = null;
  }

  private clearTransientTimers() {
    this.clearStartupTimer();
    this.clearBufferTimer();
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.stableTimer !== null) window.clearTimeout(this.stableTimer);
    this.stableTimer = null;
  }

  private scheduleRecoveryReset(audio: HTMLAudioElement, token: number) {
    if (this.stableTimer !== null) window.clearTimeout(this.stableTimer);
    this.stableTimer = window.setTimeout(() => {
      this.stableTimer = null;
      if (
        token === this.generation &&
        this.activeAudio === audio &&
        this.desiredPlaying
      ) {
        this.recoveryUsed = false;
      }
    }, 30_000);
  }

  private emit(snapshot: RadioSnapshot) {
    this.snapshot = snapshot;
    this.onSnapshot(snapshot);
    if (snapshot.state === "live" && this.activeAudio && this.activeStation) {
      this.wireActiveMedia(this.activeAudio, this.activeStation);
    }
  }

  private isAutoplayError(error: unknown) {
    return error instanceof DOMException && error.name === "NotAllowedError";
  }
}
