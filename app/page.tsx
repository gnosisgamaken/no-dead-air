"use client";

import Image from "next/image";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  BEAT_MS,
  BEAT_SECONDS,
  BPM,
  createAudioEngine,
  getBroadcastPlan,
  type AudioEngine,
} from "./audio-engine";
import {
  LiveRadioController,
  RADIO_STATIONS,
  buildNightDialLineup,
  formatStationTime,
  handoffReason,
  runMoodFor,
  type NightDialInput,
  type RadioSnapshot,
  type RadioStation,
} from "./live-radio";

type Screen = "title" | "soundcheck" | "play" | "result";
type RunMode = "daily" | "afterHours";
type PhraseKind =
  | "tune"
  | "patch"
  | "level"
  | "transmit"
  | "deadzone"
  | "storm"
  | "riff"
  | "drop";

type TiltInputMode = "starting" | "r1" | "phone" | "touch";
type InputSource = "native" | "pointer" | "keyboard";
type FeedbackTone = "info" | "perfect" | "great" | "good" | "miss";
type ResultPanel = "score" | "dial";

const AUTO_RADIO_START_DELAY_MS = 360;
const PAD_TIMING_WINDOWS_MS = [100, 190, 300] as const;
const PAD_APPROACH_MS = BEAT_MS * 0.9;
const PAD_GOOD_WINDOW_BEATS = PAD_TIMING_WINDOWS_MS[2] / BEAT_MS;

declare global {
  interface WindowEventMap {
    scrollUp: Event;
    scrollDown: Event;
    sideClick: Event;
    longPressStart: Event;
    longPressEnd: Event;
  }

  interface Window {
    webkitAudioContext?: typeof AudioContext;
    creationSensors?: {
      accelerometer?: {
        isAvailable?: () => Promise<boolean>;
        start: (
          callback: (data: unknown) => void,
          options?: { frequency?: number },
        ) => void;
        stop: () => void;
      };
    };
    creationStorage?: {
      plain: {
        getItem: (key: string) => Promise<string | null>;
        setItem: (key: string, value: string) => Promise<void>;
      };
    };
    PluginMessageHandler?: { postMessage: (message: string) => void };
    CreationVoiceHandler?: { postMessage: (message: string) => void };
    closeWebView?: { postMessage: (message: string) => void };
    onPluginMessage?: (data: unknown) => void;
  }
}

type Profile = {
  revision: number;
  carrots: number;
  allTimePB: number;
  dailyPB: Record<string, number>;
  dailyAttempts: Record<string, number>;
  completedDays: string[];
  discoveries: string[];
  perfectRuns: number;
  tutorialComplete: boolean;
  plays: number;
  lastPlayed: string | null;
  streak: number;
};

type Phrase = {
  kind: PhraseKind;
  command: string;
  activeBeats: number;
  durationBeats: number;
  variant: number;
  target?: number;
  target2?: number;
  pattern?: number[];
  cueBeats?: number[];
  actBeats?: number[];
  pttStartBeat?: number;
  pttReleaseCueBeat?: number;
  pttTargetBeat?: number;
};

type RunView = {
  globalBeat: number;
  localBeat: number;
  phaseIndex: number;
  score: number;
  chain: number;
  mix: number;
  feedback: string;
  surprise: string;
  actionFeedback: string;
  actionTone: FeedbackTone;
  verdictValue: number | null;
  verdictPoints: number;
  verdictNote: string;
  phraseValues: number[];
  stepResults: FeedbackTone[];
  patchResults: FeedbackTone[];
  pressedPad: number | null;
  tune: number;
  pttHeld: boolean;
  pttStartBeat: number | null;
  pttQuality: number | null;
};

type Runtime = {
  active: boolean;
  mode: RunMode;
  startTime: number;
  timer: number | null;
  nextBeat: number;
  phaseIndex: number;
  score: number;
  chain: number;
  maxChain: number;
  mix: number;
  attempt: number;
  phraseScores: number[];
  phraseValues: number[];
  phraseNotes: string[];
  phraseScored: boolean;
  tune: number;
  tuneLockTicks: number;
  tuneSamples: number;
  wheelInputs: number;
  patchNext: number;
  patchValue: number;
  patchErrorMs: number;
  level: number;
  levelError: number;
  levelSamples: number;
  levelInBandSamples: number;
  levelEngaged: boolean;
  levelPositive: boolean;
  levelNegative: boolean;
  pttHeld: boolean;
  pttStartBeat: number | null;
  pttReleaseBeat: number | null;
  pttQuality: number | null;
  pttSource: InputSource | null;
  deadFirst: number | null;
  deadSecond: number | null;
  dropWheel: number | null;
  dropLevel: number | null;
  dropLevelEngaged: boolean;
  dropLevelError: number;
  dropLevelSamples: number;
  dropLevelInBandSamples: number;
  feedback: string;
  surprise: string;
  actionFeedback: string;
  actionTone: FeedbackTone;
  actionFeedbackUntil: number;
  verdictValue: number | null;
  verdictPoints: number;
  verdictNote: string;
  stepResults: FeedbackTone[];
  patchResults: FeedbackTone[];
  pressedPad: number | null;
  lastRender: number;
};

const COUNT_IN_BEATS = 4;
const VERDICT_BEATS = 3;
const RULESET = "V3";
const STORAGE_KEY = "no-dead-air-profile-v2";
const LEGACY_STORAGE_KEY = "no-dead-air-profile-v1";

const DEFAULT_PROFILE: Profile = {
  revision: 0,
  carrots: 0,
  allTimePB: 0,
  dailyPB: {},
  dailyAttempts: {},
  completedDays: [],
  discoveries: [],
  perfectRuns: 0,
  tutorialComplete: false,
  plays: 0,
  lastPlayed: null,
  streak: 0,
};

const EMPTY_VIEW: RunView = {
  globalBeat: -COUNT_IN_BEATS,
  localBeat: 0,
  phaseIndex: -1,
  score: 0,
  chain: 0,
  mix: 0,
  feedback: "",
  surprise: "",
  actionFeedback: "",
  actionTone: "info",
  verdictValue: null,
  verdictPoints: 0,
  verdictNote: "",
  phraseValues: [],
  stepResults: [],
  patchResults: [],
  pressedPad: null,
  tune: 8,
  pttHeld: false,
  pttStartBeat: null,
  pttQuality: null,
};

function freshRuntime(attempt = 1, mode: RunMode = "daily"): Runtime {
  return {
    active: false,
    mode,
    startTime: 0,
    timer: null,
    nextBeat: -COUNT_IN_BEATS,
    phaseIndex: -1,
    score: 0,
    chain: 0,
    maxChain: 0,
    mix: 0,
    attempt,
    phraseScores: [],
    phraseValues: [],
    phraseNotes: [],
    phraseScored: false,
    tune: 8,
    tuneLockTicks: 0,
    tuneSamples: 0,
    wheelInputs: 0,
    patchNext: 0,
    patchValue: 0,
    patchErrorMs: 0,
    level: 0,
    levelError: 0,
    levelSamples: 0,
    levelInBandSamples: 0,
    levelEngaged: false,
    levelPositive: false,
    levelNegative: false,
    pttHeld: false,
    pttStartBeat: null,
    pttReleaseBeat: null,
    pttQuality: null,
    pttSource: null,
    deadFirst: null,
    deadSecond: null,
    dropWheel: null,
    dropLevel: null,
    dropLevelEngaged: false,
    dropLevelError: 0,
    dropLevelSamples: 0,
    dropLevelInBandSamples: 0,
    feedback: "",
    surprise: "",
    actionFeedback: "",
    actionTone: "info",
    actionFeedbackUntil: Number.NEGATIVE_INFINITY,
    verdictValue: null,
    verdictPoints: 0,
    verdictNote: "",
    stepResults: [],
    patchResults: [],
    pressedPad: null,
    lastRender: 0,
  };
}

function localDayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function dayBefore(dayKey: string) {
  const date = new Date(`${dayKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return localDayKey(date);
}

function weekSignalCount(completedDays: string[], dayKey: string) {
  if (!dayKey) return 0;
  const anchor = new Date(`${dayKey}T12:00:00Z`);
  const monday = new Date(anchor);
  monday.setUTCDate(anchor.getUTCDate() - ((anchor.getUTCDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setUTCDate(monday.getUTCDate() + 6);
  const start = localDayKey(monday);
  const end = localDayKey(sunday);
  return completedDays.filter((date) => date >= start && date <= end).length;
}

function hashSeed(input: string) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  return () => {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makePhrases(dayKey: string, attempt = 1): Phrase[] {
  const takeVariant = (Math.max(1, attempt) - 1) % 4;
  const random = mulberry32(
    hashSeed(`challenge:${RULESET}:${dayKey}:take:${takeVariant}`),
  );
  const pickTarget = () => {
    const target = 3 + Math.floor(random() * 10);
    return target >= 8 ? target + 1 : target;
  };
  const pattern = (length: number) =>
    Array.from({ length }, () => Math.floor(random() * 4));
  const shuffle = (items: Phrase[]) => {
    const shuffled = [...items];
    for (let index = shuffled.length - 1; index > 0; index -= 1) {
      const swap = Math.floor(random() * (index + 1));
      [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
    }
    return shuffled;
  };
  const deadOffset = 2 + Math.floor(random() * 3);
  const deadDirection = random() > 0.5 ? 1 : -1;
  const targetA = 8 + deadOffset * deadDirection;
  const targetB = 8 - deadOffset * deadDirection;
  const patchMaps = [
    { cues: [0.75, 2, 3.25], responseOffset: 4 },
    { cues: [0.5, 1.75, 3.25], responseOffset: 4 },
    { cues: [0.75, 2.25, 3.5], responseOffset: 3.65 },
    { cues: [0.5, 1.5, 3], responseOffset: 3.75 },
  ].map((map) => ({
    ...map,
    acts: map.cues.map((beat) => beat + map.responseOffset),
  }));
  const riffMaps = [
    [0.75, 2, 3.25, 4.5],
    [0.5, 1.75, 3.5, 4.75],
    [0.75, 2.25, 3.25, 5],
    [0.5, 1.5, 3, 4.5],
  ].map((cues) => ({
    cues,
    acts: cues.map((beat) => beat + 5.5),
  }));
  const patchMap = patchMaps[takeVariant];
  const riffMap = riffMaps[takeVariant];
  const simple: Phrase[] = [
    {
      kind: "tune",
      command: takeVariant === 2 ? "SWEEP!" : "TUNE!",
      activeBeats: 8,
      durationBeats: 8 + VERDICT_BEATS,
      variant: takeVariant,
      target: pickTarget(),
    },
    {
      kind: "patch",
      command: takeVariant === 1 ? "SYNC PATCH!" : "PATCH!",
      activeBeats: 8,
      durationBeats: 8 + VERDICT_BEATS,
      variant: takeVariant,
      pattern: pattern(3),
      cueBeats: patchMap.cues,
      actBeats: patchMap.acts,
    },
    {
      kind: "level",
      command: takeVariant % 2 ? "MIRROR LEVEL!" : "LEVEL!",
      activeBeats: 8,
      durationBeats: 8 + VERDICT_BEATS,
      variant: takeVariant,
    },
  ];
  const complex: Phrase[] = [
    {
      kind: "transmit",
      command: "TRANSMIT!",
      activeBeats: 12,
      durationBeats: 12 + VERDICT_BEATS,
      variant: takeVariant,
      pttStartBeat: 4.25,
      pttReleaseCueBeat: 9.65,
      pttTargetBeat: 10.5,
    },
    {
      kind: "deadzone",
      command: "FIND IT!",
      activeBeats: 12,
      durationBeats: 12 + VERDICT_BEATS,
      variant: takeVariant,
      target: targetA,
      target2: targetB,
      actBeats: [5.25, 10.75],
    },
    {
      kind: "storm",
      command: takeVariant === 3 ? "RED STORM!" : "RIDE IT!",
      activeBeats: 12,
      durationBeats: 12 + VERDICT_BEATS,
      variant: takeVariant,
    },
    {
      kind: "riff",
      command: takeVariant === 2 ? "GHOST RIFF!" : "PATCH RIFF!",
      activeBeats: 12,
      durationBeats: 12 + VERDICT_BEATS,
      variant: takeVariant,
      pattern: pattern(4),
      cueBeats: riffMap.cues,
      actBeats: riffMap.acts,
    },
  ];
  const drop: Phrase = {
    kind: "drop",
    command: "LIVE DROP!",
    activeBeats: 16,
    durationBeats: 16 + VERDICT_BEATS,
    variant: takeVariant,
    target: pickTarget(),
    pattern: pattern(2),
    cueBeats: [3.25, 4.25],
    actBeats: [5.5, 6.5],
    pttStartBeat: 11.25,
    pttReleaseCueBeat: 13.75,
    pttTargetBeat: 14.5,
  };

  return [
    ...(attempt === 1 ? simple : shuffle(simple)),
    ...(attempt === 1 ? complex : shuffle(complex)),
    drop,
  ];
}

function phraseStartBeat(phrases: Phrase[], index: number) {
  return phrases
    .slice(0, Math.max(0, index))
    .reduce((total, phrase) => total + phrase.durationBeats, 0);
}

function runBeatsFor(phrases: Phrase[]) {
  return phrases.reduce((total, phrase) => total + phrase.durationBeats, 0);
}

function phaseIndexAtBeat(phrases: Phrase[], globalBeat: number) {
  if (globalBeat < 0) return -1;
  let cursor = 0;
  for (let index = 0; index < phrases.length; index += 1) {
    cursor += phrases[index].durationBeats;
    if (globalBeat < cursor) return index;
  }
  return phrases.length - 1;
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function pttHoldValue(
  startBeat: number | null,
  releaseBeat: number | null,
  source: InputSource | null,
) {
  if (startBeat === null || releaseBeat === null) return 0;
  if (source === "native") return 1;
  const heldBeats = Math.max(0, releaseBeat - startBeat);
  if (heldBeats >= 1.25) return 1;
  if (heldBeats >= 0.8) return 0.8;
  if (heldBeats >= 0.45) return 0.55;
  return 0;
}

function timingValue(errorMs: number, windows = [75, 140, 220]) {
  if (errorMs <= windows[0]) return 1;
  if (errorMs <= windows[1]) return 0.8;
  if (errorMs <= windows[2]) return 0.55;
  return 0;
}

function valueLabel(value: number) {
  if (value >= 0.95) return "PERFECT";
  if (value >= 0.75) return "GREAT";
  if (value >= 0.5) return "GOOD";
  return "MISS";
}

function valueTone(value: number): FeedbackTone {
  if (value >= 0.95) return "perfect";
  if (value >= 0.75) return "great";
  if (value >= 0.5) return "good";
  return "miss";
}

function rankFor(score: number) {
  if (score >= 9400) return "S";
  if (score >= 8500) return "A";
  if (score >= 7200) return "B";
  if (score >= 5500) return "C";
  return "D";
}

function rewardFor(score: number, rankUp: boolean, noMisses: boolean, firstToday: boolean) {
  if (score < 3500) return { carrots: 0, gold: 0 };
  let carrots = 1;
  if (score >= 7200) carrots = 2;
  if (score >= 8500) carrots = 3;
  if (score >= 9400) carrots = 4;
  if (rankUp) carrots += 1;
  if (noMisses && firstToday) carrots += 1;
  return { carrots, gold: firstToday ? 1 : 0 };
}

function finiteNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function extractLateralTilt(payload: unknown) {
  let value = payload;
  for (let depth = 0; depth < 3; depth += 1) {
    if (typeof value === "string") {
      try {
        value = JSON.parse(value);
        continue;
      } catch {
        return null;
      }
    }
    if (!isRecord(value)) return null;
    const wrapped = value.data ?? value.detail;
    if (wrapped !== undefined && wrapped !== value) {
      value = wrapped;
      continue;
    }
    break;
  }
  if (!isRecord(value)) return null;

  const simplified = finiteNumber(value.tiltX);
  if (simplified !== null) {
    return Math.abs(simplified) <= 1.25
      ? clamp(simplified, -1, 1)
      : Math.sin((clamp(simplified, -90, 90) * Math.PI) / 180);
  }

  const documented = finiteNumber(value.x);
  if (documented !== null) {
    return Math.abs(documented) <= 1.25
      ? clamp(documented, -1, 1)
      : clamp(documented / 9.80665, -1, 1);
  }

  const raw = finiteNumber(value.rawX);
  return raw === null ? null : clamp(raw / 9.80665, -1, 1);
}

function median(values: number[]) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function shouldScoreLevel(phrase: Phrase, localBeat: number) {
  if (phrase.kind !== "level" && phrase.kind !== "storm") return false;
  return localBeat >= 0.45 && localBeat < phrase.activeBeats - 0.15;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeInteger(value: unknown, fallback: number, max: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(clamp(value, 0, max))
    : fallback;
}

function safeNumberMap(
  value: unknown,
  keyPattern: RegExp,
  maxValue: number,
) {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key, entry]) =>
          keyPattern.test(key) &&
          typeof entry === "number" &&
          Number.isFinite(entry),
      )
      .slice(-180)
      .map(([key, entry]) => [key, Math.round(clamp(entry as number, 0, maxValue))]),
  );
}

function safeStringList(value: unknown, pattern: RegExp, limit: number) {
  if (!Array.isArray(value)) return [];
  return Array.from(
    new Set(
      value.filter(
        (entry): entry is string =>
          typeof entry === "string" && pattern.test(entry),
      ),
    ),
  ).slice(-limit);
}

function sanitizeProfile(value: unknown): Profile {
  const stored = isRecord(value) ? value : {};
  const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
  const scorePattern = /^\d{4}-\d{2}-\d{2}:V\d+(?::AFTER)?$/;
  const lastPlayed =
    typeof stored.lastPlayed === "string" && dayPattern.test(stored.lastPlayed)
      ? stored.lastPlayed
      : null;
  return {
    revision: safeInteger(stored.revision, 0, 1_000_000_000),
    carrots: safeInteger(stored.carrots, 0, 1_000_000),
    allTimePB: safeInteger(stored.allTimePB, 0, 10_000),
    dailyPB: safeNumberMap(stored.dailyPB, scorePattern, 10_000),
    dailyAttempts: safeNumberMap(stored.dailyAttempts, scorePattern, 100_000),
    completedDays: safeStringList(stored.completedDays, dayPattern, 60),
    discoveries: safeStringList(stored.discoveries, /^[\w :.-]{1,120}$/, 40),
    perfectRuns: safeInteger(stored.perfectRuns, 0, 100_000),
    tutorialComplete: stored.tutorialComplete === true,
    plays: safeInteger(stored.plays, 0, 100_000),
    lastPlayed,
    streak: safeInteger(stored.streak, 0, 100_000),
  };
}

function parseStoredProfile(raw: string, encoded = false) {
  if (raw.length > 100_000) return { ...DEFAULT_PROFILE };
  return sanitizeProfile(JSON.parse(encoded ? atob(raw) : raw));
}

function resumeAudio(ctx: AudioContext) {
  if (ctx.state === "running") return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (running: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(running);
    };
    const timer = window.setTimeout(() => finish(false), 1_200);
    void ctx.resume().then(
      () => finish(ctx.state === "running"),
      () => finish(false),
    );
  });
}

async function loadProfile(): Promise<Profile> {
  const candidates: Profile[] = [];
  const collect = (raw: string | null, encoded = false) => {
    if (!raw) return;
    try {
      candidates.push(parseStoredProfile(raw, encoded));
    } catch {
      // Try the next persistence source instead of bricking the profile.
    }
  };

  if (window.creationStorage?.plain) {
    try {
      const encoded = await window.creationStorage.plain.getItem(STORAGE_KEY);
      collect(encoded, true);
    } catch {
      // Local storage may still contain the newest complete write.
    }
    try {
      const legacy = await window.creationStorage.plain.getItem(LEGACY_STORAGE_KEY);
      collect(legacy, true);
    } catch {
      // Continue through all independent persistence sources.
    }
  }
  try {
    collect(window.localStorage.getItem(STORAGE_KEY));
    collect(window.localStorage.getItem(LEGACY_STORAGE_KEY));
  } catch {
    // A fresh profile is always safe if storage is unavailable.
  }
  return candidates.reduce(
    (newest, candidate) => {
      if (candidate.revision !== newest.revision) {
        return candidate.revision > newest.revision ? candidate : newest;
      }
      if (candidate.plays !== newest.plays) {
        return candidate.plays > newest.plays ? candidate : newest;
      }
      return candidate.carrots > newest.carrots ? candidate : newest;
    },
    { ...DEFAULT_PROFILE },
  );
}

async function saveProfile(profile: Profile) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    if (window.creationStorage?.plain) {
      await window.creationStorage.plain.setItem(
        STORAGE_KEY,
        btoa(JSON.stringify(profile)),
      );
    }
  } catch {
    // Gameplay must never depend on persistence succeeding.
  }
}

export default function Home() {
  const [screen, setScreen] = useState<Screen>("title");
  const [profile, setProfile] = useState<Profile>(DEFAULT_PROFILE);
  const [profileReady, setProfileReady] = useState(false);
  const [tutorialStep, setTutorialStep] = useState(0);
  const [tutorialPTTHeld, setTutorialPTTHeld] = useState(false);
  const [view, setView] = useState<RunView>(EMPTY_VIEW);
  const [tilt, setTilt] = useState(0);
  const [tiltInputMode, setTiltInputMode] =
    useState<TiltInputMode>("starting");
  const [tiltCalibrated, setTiltCalibrated] = useState(false);
  const [result, setResult] = useState({
    score: 0,
    rank: "D",
    carrots: 0,
    gold: 0,
    newPB: false,
    ranked: true,
    improvement: "",
    maxChain: 0,
    attempt: 1,
    discovery: "",
    stationUnlock: 0,
  });
  const [status, setStatus] = useState("BUILD THE SONG. SAVE THE SIGNAL.");
  const [clock, setClock] = useState("");
  const [dayKey, setDayKey] = useState("");
  const [runMode, setRunMode] = useState<RunMode>("daily");
  const [launchRequest, setLaunchRequest] = useState(0);
  const [resultPanel, setResultPanel] = useState<ResultPanel>("score");
  const [radioIndex, setRadioIndex] = useState(0);
  const [radioSnapshot, setRadioSnapshot] = useState<RadioSnapshot>({
    state: "ready",
    stationId: null,
    message: "PTT TO OPEN CHANNEL",
  });
  const [radioNowPlaying, setRadioNowPlaying] = useState("");
  const [radioAutoPending, setRadioAutoPending] = useState(false);

  const dailyScoreKey = `${dayKey}:${RULESET}`;
  const afterHoursScoreKey = `${dailyScoreKey}:AFTER`;
  const dailyRuns = profile.dailyAttempts[dailyScoreKey] ?? 0;
  const afterHoursRuns = profile.dailyAttempts[afterHoursScoreKey] ?? 0;
  const chartAttempt = runMode === "daily" ? 1 : afterHoursRuns + 2;
  const phrases = useMemo(
    () => makePhrases(dayKey || "standby", chartAttempt),
    [dayKey, chartAttempt],
  );
  const runBeats = useMemo(() => runBeatsFor(phrases), [phrases]);
  const broadcast = useMemo(
    () => getBroadcastPlan(dayKey || "standby"),
    [dayKey],
  );
  const nightDialInput: NightDialInput = useMemo(
    () => ({
      dayKey: dayKey || "standby",
      score: result.score,
      maxChain: result.maxChain,
      attempt: result.attempt,
      rarity: broadcast.rarity,
    }),
    [broadcast.rarity, dayKey, result.attempt, result.maxChain, result.score],
  );
  const radioLineup = useMemo(
    () => buildNightDialLineup(nightDialInput),
    [nightDialInput],
  );
  const currentRadioStation =
    radioLineup[radioIndex] ?? RADIO_STATIONS[0];
  const radioMood = runMoodFor(nightDialInput);
  const runtimeRef = useRef<Runtime>(freshRuntime());
  const audioRef = useRef<AudioEngine | null>(null);
  const radioControllerRef = useRef<LiveRadioController | null>(null);
  const radioLineupRef = useRef(radioLineup);
  const radioIndexRef = useRef(radioIndex);
  const radioSnapshotRef = useRef(radioSnapshot);
  const resultPanelRef = useRef<ResultPanel>("score");
  const radioTuneTimerRef = useRef<number | null>(null);
  const radioAutoStartTimerRef = useRef<number | null>(null);
  const padReleaseTimerRef = useRef<number | null>(null);
  const profileRef = useRef(profile);
  const screenRef = useRef(screen);
  const dayKeyRef = useRef(dayKey);
  const tutorialStepRef = useRef(tutorialStep);
  const pendingStartRef = useRef<number | null>(null);
  const launchModeRef = useRef<RunMode | null>(null);
  const startingRef = useRef(false);
  const neutralRef = useRef(0);
  const smoothedTiltRef = useRef<number | null>(null);
  const tiltSourceRef = useRef<"r1" | "phone" | null>(null);
  const tiltCalibratedRef = useRef(false);
  const calibrationPendingRef = useRef(false);
  const calibrationSamplesRef = useRef<number[]>([]);
  const calibrationFirstSampleAtRef = useRef(0);
  const manualOverrideUntilRef = useRef(0);
  const lastTiltRenderRef = useRef(0);
  const r1TiltLiveRef = useRef(false);
  const phoneTiltLiveRef = useRef(false);
  const tiltInputModeRef = useRef<TiltInputMode>("starting");
  const startR1SensorRef = useRef<() => Promise<boolean>>(async () => false);
  const actionsRef = useRef<{
    wheel: (direction: number, eventTimeStamp?: number) => void;
    pad: (index: number, eventTimeStamp?: number) => void;
    pttDown: (eventTimeStamp?: number, source?: InputSource) => void;
    pttUp: (eventTimeStamp?: number, source?: InputSource) => void;
    start: () => void;
    startDaily: () => void;
    abort: () => void;
  }>({
    wheel: () => {},
    pad: () => {},
    pttDown: () => {},
    pttUp: () => {},
    start: () => {},
    startDaily: () => {},
    abort: () => {},
  });

  useEffect(() => {
    loadProfile().then((stored) => {
      setDayKey(localDayKey());
      setProfile(stored);
      profileRef.current = stored;
      setProfileReady(true);
    });
  }, []);

  useEffect(() => {
    if (window.parent === window) return;
    const eventNames = [
      "scrollUp",
      "scrollDown",
      "sideClick",
      "longPressStart",
      "longPressEnd",
    ];
    const onEmulatorMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const data = event.data as {
        __r1emu?: boolean;
        type?: string;
        event?: string;
        detail?: unknown;
        payload?: unknown;
      };
      if (!data || data.__r1emu !== true) return;
      if (
        data.type === "event" &&
        data.event &&
        eventNames.includes(data.event)
      ) {
        window.dispatchEvent(new CustomEvent(data.event, { detail: data.detail }));
      } else if (
        data.type === "pluginMessage" &&
        typeof window.onPluginMessage === "function"
      ) {
        window.onPluginMessage(data.payload);
      }
    };
    const relay = (channel: string) => ({
      postMessage: (message: string) => {
        window.parent.postMessage(
          { __r1emu: true, type: "outbound", channel, msg: message },
          "*",
        );
      },
    });
    window.addEventListener("message", onEmulatorMessage);
    window.PluginMessageHandler ??= relay("PluginMessageHandler");
    window.CreationVoiceHandler ??= relay("CreationVoiceHandler");
    window.closeWebView ??= relay("closeWebView");
    return () => window.removeEventListener("message", onEmulatorMessage);
  }, []);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  useEffect(() => {
    radioLineupRef.current = radioLineup;
  }, [radioLineup]);

  useEffect(() => {
    radioIndexRef.current = radioIndex;
  }, [radioIndex]);

  useEffect(() => {
    radioSnapshotRef.current = radioSnapshot;
  }, [radioSnapshot]);

  useEffect(() => {
    if (
      screen !== "result" ||
      resultPanel !== "dial" ||
      currentRadioStation.id !== "alhara"
    ) {
      return;
    }
    let active = true;
    const loadNowPlaying = async () => {
      try {
        const response = await fetch(
          "https://ch2.radioalhara.net/api/now-playing",
          { cache: "no-store" },
        );
        if (!response.ok) return;
        const data = (await response.json()) as {
          title?: unknown;
          artist?: unknown;
          mode?: unknown;
        };
        if (!active) return;
        const title =
          typeof data.title === "string" ? data.title.trim() : "";
        const artist =
          typeof data.artist === "string" ? data.artist.trim() : "";
        const mode = data.mode === "archive" ? "REBROADCAST" : "LIVE";
        const detail = [artist, title].filter(Boolean).join(" · ");
        if (detail) setRadioNowPlaying(`${mode} · ${detail}`);
      } catch {
        // Station identity remains accurate when metadata is unavailable.
      }
    };
    void loadNowPlaying();
    const timer = window.setInterval(loadNowPlaying, 5 * 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [currentRadioStation.id, resultPanel, screen]);

  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  useEffect(() => {
    dayKeyRef.current = dayKey;
  }, [dayKey]);

  useEffect(() => {
    tutorialStepRef.current = tutorialStep;
  }, [tutorialStep]);

  useEffect(() => {
    const updateClock = () => {
      const now = new Date();
      const today = localDayKey(now);
      if (
        dayKeyRef.current &&
        dayKeyRef.current !== today &&
        !runtimeRef.current.active
      ) {
        dayKeyRef.current = today;
        setDayKey(today);
        const engine = audioRef.current;
        audioRef.current = null;
        engine?.resetGestures();
        if (engine) void engine.destroy();
        radioControllerRef.current?.stop();
        if (radioTuneTimerRef.current !== null) {
          window.clearTimeout(radioTuneTimerRef.current);
          radioTuneTimerRef.current = null;
        }
        if (radioAutoStartTimerRef.current !== null) {
          window.clearTimeout(radioAutoStartTimerRef.current);
          radioAutoStartTimerRef.current = null;
        }
        setRadioAutoPending(false);
        launchModeRef.current = null;
        setRunMode("daily");
        screenRef.current = "title";
        setScreen("title");
        setStatus("NEW SIGNAL DETECTED.");
      }
      const nextUtcMidnight = Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() + 1,
      );
      const total = Math.max(0, nextUtcMidnight - now.getTime());
      const hours = String(Math.floor(total / 3_600_000)).padStart(2, "0");
      const minutes = String(Math.floor((total % 3_600_000) / 60_000)).padStart(2, "0");
      setClock(`${hours}:${minutes}`);
    };
    updateClock();
    const timer = window.setInterval(updateClock, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  function persist(next: Profile) {
    const versioned = {
      ...next,
      revision: Math.max(profileRef.current.revision, next.revision) + 1,
    };
    profileRef.current = versioned;
    setProfile(versioned);
    void saveProfile(versioned);
  }

  function ensureRadioController() {
    if (radioControllerRef.current) return radioControllerRef.current;
    const controller = new LiveRadioController((snapshot) => {
      const previous = radioSnapshotRef.current;
      radioSnapshotRef.current = snapshot;
      setRadioSnapshot(snapshot);
      const lineup = radioLineupRef.current;
      const stationIndex = snapshot.stationId
        ? lineup.findIndex((station) => station.id === snapshot.stationId)
        : -1;
      const wheelSelectionPending =
        radioTuneTimerRef.current !== null &&
        stationIndex !== radioIndexRef.current;
      if (stationIndex >= 0 && !wheelSelectionPending) {
        if (previous.stationId !== snapshot.stationId) setRadioNowPlaying("");
        radioIndexRef.current = stationIndex;
        setRadioIndex(stationIndex);
      }
      const station =
        stationIndex >= 0 ? lineup[stationIndex] : undefined;
      audioRef.current?.radioBed(
        snapshot.state === "offline"
          ? "offline"
          : snapshot.state === "tuning" || snapshot.state === "buffering"
            ? "tuning"
            : "off",
      );
      if (
        snapshot.state === "live" &&
        (previous.state !== "live" ||
          previous.stationId !== snapshot.stationId)
      ) {
        audioRef.current?.radioHandoff();
      }
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.playbackState =
            snapshot.state === "live"
              ? "playing"
              : snapshot.state === "paused"
                ? "paused"
                : "none";
          if (station && typeof MediaMetadata !== "undefined") {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: "Live signal",
              artist: station.name,
              album: `NO DEAD AIR! · ${station.city}`,
            });
          }
        } catch {
          // Media Session is an enhancement; R1 playback does not depend on it.
        }
      }
    });
    radioControllerRef.current = controller;
    if ("mediaSession" in navigator) {
      try {
        navigator.mediaSession.setActionHandler("play", () => {
          if (screenRef.current !== "result") return;
          const lineup = radioLineupRef.current;
          const station = lineup[radioIndexRef.current] ?? lineup[0];
          if (station) void controller.play(station, lineup);
        });
        navigator.mediaSession.setActionHandler("pause", () => {
          if (screenRef.current !== "result") return;
          controller.pause();
        });
      } catch {
        // Some WebViews expose Media Session without action handler support.
      }
    }
    return controller;
  }

  function orderedRadioFallbacks(selectedIndex: number) {
    const lineup = radioLineupRef.current;
    return Array.from({ length: lineup.length - 1 }, (_, offset) =>
      lineup[(selectedIndex + offset + 1) % lineup.length],
    );
  }

  function clearRadioAutoHandoff(updateState = true) {
    if (radioAutoStartTimerRef.current !== null) {
      window.clearTimeout(radioAutoStartTimerRef.current);
      radioAutoStartTimerRef.current = null;
    }
    if (updateState) setRadioAutoPending(false);
  }

  function selectResultPanel(panel: ResultPanel) {
    resultPanelRef.current = panel;
    setResultPanel(panel);
  }

  function scheduleAutomaticRadioHandoff(lineup: RadioStation[]) {
    clearRadioAutoHandoff(false);
    const station = lineup[0];
    if (!station) {
      setRadioAutoPending(false);
      return;
    }
    setRadioAutoPending(true);
    selectResultPanel("dial");
    radioAutoStartTimerRef.current = window.setTimeout(() => {
      radioAutoStartTimerRef.current = null;
      if (screenRef.current !== "result") return;
      audioRef.current?.radioOpen();
      setRadioAutoPending(false);
      void ensureRadioController().play(station, lineup.slice(1));
    }, AUTO_RADIO_START_DELAY_MS);
  }

  function stopRadio(resetPanel = true, preservePrime = false) {
    clearRadioAutoHandoff();
    if (radioTuneTimerRef.current !== null) {
      window.clearTimeout(radioTuneTimerRef.current);
      radioTuneTimerRef.current = null;
    }
    radioControllerRef.current?.stop(preservePrime);
    setRadioNowPlaying("");
    if (resetPanel) {
      radioIndexRef.current = 0;
      setRadioIndex(0);
      selectResultPanel("score");
    }
    if ("mediaSession" in navigator) {
      try {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = "none";
      } catch {
        // Ignore partial Media Session implementations.
      }
    }
  }

  function playRadioAt(index: number, withTuningSting = true) {
    clearRadioAutoHandoff();
    if (radioTuneTimerRef.current !== null) {
      window.clearTimeout(radioTuneTimerRef.current);
      radioTuneTimerRef.current = null;
    }
    const lineup = radioLineupRef.current;
    const station = lineup[index] ?? lineup[0];
    if (!station) return;
    selectResultPanel("dial");
    radioIndexRef.current = index;
    setRadioIndex(index);
    if (withTuningSting) audioRef.current?.radioOpen();
    const controller = ensureRadioController();
    void controller.play(station, orderedRadioFallbacks(index));
  }

  function toggleRadio() {
    clearRadioAutoHandoff();
    if (radioTuneTimerRef.current !== null) {
      window.clearTimeout(radioTuneTimerRef.current);
      radioTuneTimerRef.current = null;
    }
    const lineup = radioLineupRef.current;
    const index = radioIndexRef.current;
    const station = lineup[index] ?? lineup[0];
    if (!station) return;
    selectResultPanel("dial");
    const controller = ensureRadioController();
    if (
      controller.isPlaying &&
      controller.current.stationId === station.id
    ) {
      audioRef.current?.radioPause();
      controller.pause();
      return;
    }
    audioRef.current?.radioOpen();
    void controller.toggle(station, orderedRadioFallbacks(index));
  }

  function openNightDial() {
    clearRadioAutoHandoff();
    const state = radioSnapshotRef.current.state;
    if (
      state === "live" ||
      state === "buffering" ||
      state === "tuning" ||
      state === "paused"
    ) {
      selectResultPanel("dial");
      return;
    }
    toggleRadio();
  }

  function scanRadio(direction: number) {
    // Protect the automatic score-to-radio handoff from a residual wheel tick.
    // Once the dial is revealed, the wheel resumes its normal station scan role.
    if (radioAutoStartTimerRef.current !== null) return;
    clearRadioAutoHandoff();
    const lineup = radioLineupRef.current;
    if (lineup.length === 0) return;
    selectResultPanel("dial");
    const nextIndex =
      (radioIndexRef.current + (direction > 0 ? 1 : -1) + lineup.length) %
      lineup.length;
    radioIndexRef.current = nextIndex;
    setRadioIndex(nextIndex);
    setRadioNowPlaying("");
    audioRef.current?.radioScan(direction, nextIndex);
    if (radioTuneTimerRef.current !== null) {
      window.clearTimeout(radioTuneTimerRef.current);
      radioTuneTimerRef.current = null;
    }
    if (radioControllerRef.current?.isPlaying) {
      radioTuneTimerRef.current = window.setTimeout(() => {
        radioTuneTimerRef.current = null;
        playRadioAt(nextIndex, false);
      }, 380);
    }
  }

  function ensureAudio() {
    if (audioRef.current?.ctx.state === "closed") audioRef.current = null;
    if (!audioRef.current) {
      try {
        audioRef.current = createAudioEngine(dayKey || localDayKey());
      } catch {
        setStatus("AUDIO OFFLINE — TAP TO RETRY");
        return null;
      }
    }
    const engine = audioRef.current;
    if (engine?.ctx.state === "suspended") {
      void engine.ctx.resume().catch(() => {
        if (audioRef.current === engine) {
          setStatus("AUDIO BLOCKED — TAP TO RETRY");
        }
      });
    }
    return engine;
  }

  function currentBeat(eventTimeStamp?: number) {
    const runtime = runtimeRef.current;
    const ctx = audioRef.current?.ctx;
    if (!ctx || !runtime.active) return 0;
    const latency = clamp(ctx.outputLatency || ctx.baseLatency || 0, 0, 0.3);
    const eventAgeMs =
      typeof eventTimeStamp === "number" && Number.isFinite(eventTimeStamp)
        ? performance.now() - eventTimeStamp
        : Number.NaN;
    const dispatchAge =
      Number.isFinite(eventAgeMs) && eventAgeMs >= 0 && eventAgeMs <= 500
        ? Math.min(eventAgeMs / 1000, 0.25)
        : 0;
    return (
      (ctx.currentTime - dispatchAge - latency - runtime.startTime) /
      BEAT_SECONDS
    );
  }

  function beginTiltCalibration() {
    calibrationPendingRef.current = true;
    calibrationSamplesRef.current = [];
    calibrationFirstSampleAtRef.current = 0;
    tiltCalibratedRef.current = false;
    setTiltCalibrated(false);
    runtimeRef.current.level = 0;
    setTilt(0);
  }

  const setTiltMode = useCallback((mode: TiltInputMode) => {
    if (tiltInputModeRef.current === mode) return;
    tiltInputModeRef.current = mode;
    setTiltInputMode(mode);
  }, []);

  const applyManualTilt = useCallback((value: number) => {
    const nextTilt = clamp(value, -1, 1);
    const sensorIsLive = r1TiltLiveRef.current || phoneTiltLiveRef.current;
    manualOverrideUntilRef.current = performance.now() + 650;
    if (!sensorIsLive) {
      calibrationPendingRef.current = false;
    } else if (calibrationPendingRef.current) {
      calibrationSamplesRef.current = [];
      calibrationFirstSampleAtRef.current = 0;
    }
    tiltCalibratedRef.current = true;
    setTiltCalibrated(true);
    if (!sensorIsLive) {
      setTiltMode("touch");
    }
    runtimeRef.current.level = nextTilt;
    setTilt(nextTilt);
    if (
      screenRef.current === "soundcheck" &&
      tutorialStepRef.current === 2 &&
      Math.abs(nextTilt) >= 0.12
    ) {
      audioRef.current?.setLevel(nextTilt, 0.3, true);
      window.setTimeout(() => audioRef.current?.setLevel(0, 0, false), 150);
      setTutorialStep(3);
    }
  }, [setTiltMode]);

  const ingestTilt = useCallback(
    (
      sample: number,
      mode: Exclude<TiltInputMode, "starting" | "touch">,
    ) => {
      if (!Number.isFinite(sample)) return;
      if (mode === "phone" && r1TiltLiveRef.current) return;
      if (mode === "r1") r1TiltLiveRef.current = true;
      if (mode === "phone") phoneTiltLiveRef.current = true;
      setTiltMode(mode);

      if (performance.now() < manualOverrideUntilRef.current) return;
      const previousSource = tiltSourceRef.current;
      if (previousSource !== mode) {
        tiltSourceRef.current = mode;
        smoothedTiltRef.current = sample;
        if (previousSource !== null) {
          calibrationPendingRef.current = true;
          calibrationSamplesRef.current = [];
          calibrationFirstSampleAtRef.current = 0;
          tiltCalibratedRef.current = false;
          setTiltCalibrated(false);
          runtimeRef.current.level = 0;
          setTilt(0);
        }
      }

      if (calibrationPendingRef.current) {
        const sampleTime = performance.now();
        if (calibrationSamplesRef.current.length === 0) {
          calibrationFirstSampleAtRef.current = sampleTime;
        }
        calibrationSamplesRef.current.push(sample);
        if (
          calibrationSamplesRef.current.length < 8 ||
          sampleTime - calibrationFirstSampleAtRef.current < 220
        ) {
          return;
        }
        const calibrationWindow = calibrationSamplesRef.current;
        const spread =
          Math.max(...calibrationWindow) - Math.min(...calibrationWindow);
        if (spread > 0.06) {
          calibrationSamplesRef.current = [];
          calibrationFirstSampleAtRef.current = 0;
          return;
        }
        const neutral = median(calibrationWindow);
        neutralRef.current = neutral;
        smoothedTiltRef.current = neutral;
        calibrationPendingRef.current = false;
        tiltCalibratedRef.current = true;
        setTiltCalibrated(true);
        runtimeRef.current.level = 0;
        setTilt(0);
        return;
      }

      const previous = smoothedTiltRef.current ?? sample;
      const smoothed = previous + (sample - previous) * 0.32;
      smoothedTiltRef.current = smoothed;
      const relative = (smoothed - neutralRef.current) * 1.65;
      const nextTilt =
        Math.abs(relative) < 0.028 ? 0 : clamp(relative, -1, 1);
      runtimeRef.current.level = nextTilt;
      const renderNow = performance.now();
      if (renderNow - lastTiltRenderRef.current >= 25) {
        lastTiltRenderRef.current = renderNow;
        setTilt(nextTilt);
      }
      if (
        tiltCalibratedRef.current &&
        screenRef.current === "soundcheck" &&
        tutorialStepRef.current === 2 &&
        Math.abs(nextTilt) >= 0.12
      ) {
        audioRef.current?.setLevel(nextTilt, 0.3, true);
        window.setTimeout(() => audioRef.current?.setLevel(0, 0, false), 150);
        setTutorialStep(3);
      }
    },
    [setTiltMode],
  );

  async function requestPhoneTiltPermission() {
    const OrientationCtor = window.DeviceOrientationEvent as
      | (typeof DeviceOrientationEvent & {
          requestPermission?: () => Promise<"granted" | "denied">;
        })
      | undefined;
    const MotionCtor = window.DeviceMotionEvent as
      | (typeof DeviceMotionEvent & {
          requestPermission?: () => Promise<"granted" | "denied">;
        })
      | undefined;
    if (!OrientationCtor && !MotionCtor) {
      setTiltMode("touch");
      return false;
    }

    const requestPermission = (
      sensor:
        | {
            requestPermission?: () => Promise<"granted" | "denied">;
          }
        | undefined,
    ) => {
      if (!sensor) return Promise.resolve(false);
      if (typeof sensor.requestPermission !== "function") {
        return Promise.resolve(true);
      }
      try {
        return sensor.requestPermission().then(
          (permission) => permission === "granted",
          () => false,
        );
      } catch {
        return Promise.resolve(false);
      }
    };

    // Invoke both permission methods before the first await so iOS still sees
    // the original PLAY tap as the active user gesture.
    const orientationPermission = requestPermission(OrientationCtor);
    const motionPermission = requestPermission(MotionCtor);
    const [orientationGranted, motionGranted] = await Promise.all([
      orientationPermission,
      motionPermission,
    ]);
    if (orientationGranted || motionGranted) return true;
    setTiltMode("touch");
    return false;
  }

  function desiredLevel(phrase: Phrase, localBeat: number) {
    if (phrase.kind === "storm") {
      const direction = phrase.variant % 2 === 0 ? 1 : -1;
      const phase = phrase.variant >= 2 ? Math.PI * 0.5 : 0;
      const speed = phrase.variant === 3 ? 0.32 : 0.25;
      return (
        Math.sin(localBeat * Math.PI * speed + phase) *
        (phrase.variant === 3 ? 0.34 : 0.38) *
        direction
      );
    }
    if (phrase.kind === "drop") {
      if (localBeat < 8.25) return -0.24;
      if (localBeat < 9.5) return 0.24;
      return 0;
    }
    if (phrase.variant === 2) {
      return Math.floor(localBeat / 2) % 2 === 0 ? -0.24 : 0.24;
    }
    const direction = phrase.variant % 2 === 0 ? 1 : -1;
    if (localBeat < 3.2) return -0.26 * direction;
    if (localBeat < 5.25) return 0;
    return 0.26 * direction;
  }

  function resetPhrase(index: number) {
    const runtime = runtimeRef.current;
    audioRef.current?.resetGestures();
    runtime.phraseScored = false;
    runtime.tune = 8;
    runtime.tuneLockTicks = 0;
    runtime.tuneSamples = 0;
    runtime.wheelInputs = 0;
    runtime.patchNext = 0;
    runtime.patchValue = 0;
    runtime.patchErrorMs = 0;
    runtime.levelError = 0;
    runtime.levelSamples = 0;
    runtime.levelInBandSamples = 0;
    runtime.levelEngaged = false;
    runtime.levelPositive = false;
    runtime.levelNegative = false;
    runtime.pttHeld = false;
    runtime.pttStartBeat = null;
    runtime.pttReleaseBeat = null;
    runtime.pttQuality = null;
    runtime.pttSource = null;
    runtime.deadFirst = null;
    runtime.deadSecond = null;
    runtime.dropWheel = null;
    runtime.dropLevel = null;
    runtime.dropLevelEngaged = false;
    runtime.dropLevelError = 0;
    runtime.dropLevelSamples = 0;
    runtime.dropLevelInBandSamples = 0;
    runtime.feedback = "";
    runtime.actionFeedback = "";
    runtime.actionTone = "info";
    runtime.actionFeedbackUntil = Number.NEGATIVE_INFINITY;
    runtime.verdictValue = null;
    runtime.verdictPoints = 0;
    runtime.verdictNote = "";
    runtime.stepResults = [];
    runtime.patchResults = [];
    runtime.pressedPad = null;
    if (padReleaseTimerRef.current !== null) {
      window.clearTimeout(padReleaseTimerRef.current);
      padReleaseTimerRef.current = null;
    }
    if (index > 0) runtime.surprise = "";
    audioRef.current?.setLevel(0, 0, false);
    if (index >= 0) {
      const phrase = phrases[index];
      const engine = audioRef.current;
      const phraseStart =
        runtime.startTime + phraseStartBeat(phrases, index) * BEAT_SECONDS;
      setStatus(phrase.command);
      if (engine) {
        if (phrase.kind === "patch" || phrase.kind === "riff") {
          phrase.cueBeats?.forEach((beat, cueIndex) => {
            engine.cuePadAt(
              phrase.pattern?.[cueIndex] ?? 0,
              phraseStart + beat * BEAT_SECONDS,
            );
          });
          phrase.actBeats?.forEach((beat) => {
            engine.padGateAt(phraseStart + beat * BEAT_SECONDS);
          });
        } else if (phrase.kind === "tune") {
          engine.cueAt(phraseStart + 1.75 * BEAT_SECONDS, 4, true);
          engine.cueAt(phraseStart + 6.75 * BEAT_SECONDS, 7, true);
        } else if (phrase.kind === "level") {
          [3, 5, 7].forEach((beat, cueIndex) =>
            engine.cueAt(
              phraseStart + beat * BEAT_SECONDS,
              [0, 2, 4][cueIndex],
            ),
          );
        } else if (phrase.kind === "transmit") {
          [1, 2, 3, 4].forEach((beat, cueIndex) =>
            engine.cueAt(phraseStart + beat * BEAT_SECONDS, [0, 1, 2, 4][cueIndex]),
          );
          engine.cueAt(
            phraseStart + (phrase.pttReleaseCueBeat ?? 9.65) * BEAT_SECONDS,
            5,
            true,
          );
          engine.cueAt(
            phraseStart + (phrase.pttTargetBeat ?? 10.5) * BEAT_SECONDS,
            7,
            true,
          );
        } else if (phrase.kind === "deadzone") {
          phrase.actBeats?.forEach((beat, cueIndex) =>
            engine.cueAt(
              phraseStart + beat * BEAT_SECONDS,
              cueIndex === 0 ? 5 : 7,
              true,
            ),
          );
        } else if (phrase.kind === "storm") {
          [3, 5.5, 8, 10.5].forEach((beat, cueIndex) =>
            engine.cueAt(
              phraseStart + beat * BEAT_SECONDS,
              [0, 4, 2, 5][cueIndex],
            ),
          );
        } else if (phrase.kind === "drop") {
          engine.cueAt(phraseStart + 2.75 * BEAT_SECONDS, 7, true);
          phrase.cueBeats?.forEach((beat, cueIndex) =>
            engine.cuePadAt(
              phrase.pattern?.[cueIndex] ?? 0,
              phraseStart + beat * BEAT_SECONDS,
            ),
          );
          phrase.actBeats?.forEach((beat) => {
            engine.padGateAt(phraseStart + beat * BEAT_SECONDS);
          });
          engine.cueAt(phraseStart + 7 * BEAT_SECONDS, 4, true);
          engine.cueAt(
            phraseStart + (phrase.pttReleaseCueBeat ?? 13.75) * BEAT_SECONDS,
            5,
            true,
          );
          engine.cueAt(
            phraseStart + (phrase.pttTargetBeat ?? 14.5) * BEAT_SECONDS,
            7,
            true,
          );
        }
      }
    }
  }

  function scorePhrase(index: number) {
    const runtime = runtimeRef.current;
    const phrase = phrases[index];
    if (runtime.phraseScored) return runtime.verdictValue ?? 0;
    runtime.phraseScored = true;
    let value = 0;
    let note = "";

    if (phrase.kind === "tune") {
      const difference = Math.abs(runtime.tune - (phrase.target ?? 8));
      const landing = difference === 0 ? 1 : difference === 1 ? 0.8 : difference === 2 ? 0.55 : 0;
      const hold = runtime.tuneSamples
        ? runtime.tuneLockTicks / runtime.tuneSamples
        : 0;
      value =
        runtime.wheelInputs > 0
          ? clamp(landing * 0.8 + hold * 0.2, 0, 1)
          : 0;
      note =
        runtime.wheelInputs > 0
          ? `TUNE ${difference === 0 ? "LOCKED" : `${difference} STEPS OFF`}`
          : "TUNE NO INPUT";
    } else if (phrase.kind === "patch" || phrase.kind === "riff") {
      const count = phrase.pattern?.length ?? 1;
      value = runtime.patchValue / count;
      const hits = runtime.patchResults.filter(
        (result) => result && result !== "miss",
      ).length;
      note = `PATCH ${hits}/${count} HIT`;
    } else if (phrase.kind === "level" || phrase.kind === "storm") {
      const average = runtime.levelSamples
        ? runtime.levelError / runtime.levelSamples
        : 1;
      const inBand = runtime.levelSamples
        ? runtime.levelInBandSamples / runtime.levelSamples
        : 0;
      const tracking = clamp(1 - average / 0.5, 0, 1);
      value = runtime.levelSamples
        ? clamp(tracking * 0.55 + inBand * 0.45, 0, 1)
        : 0;
      note = runtime.levelSamples
        ? `LEVEL ${Math.round(inBand * 100)}% IN BAND`
        : "LEVEL NO SIGNAL";
    } else if (phrase.kind === "transmit") {
      const targetBeat = phrase.pttTargetBeat ?? 10.5;
      const errorMs =
        runtime.pttReleaseBeat === null
          ? Number.POSITIVE_INFINITY
          : Math.abs(runtime.pttReleaseBeat - targetBeat) * BEAT_MS;
      value = runtime.pttQuality ?? 0;
      note = `TRANSMIT ${
        Number.isFinite(errorMs)
          ? `${Math.round(errorMs)}ms ${
              errorMs <= 15
                ? "ON TIME"
                : runtime.pttReleaseBeat! < targetBeat
                  ? "EARLY"
                  : "LATE"
            }`
          : "MISSED"
      }`;
    } else if (phrase.kind === "deadzone") {
      const first = runtime.deadFirst ?? 0;
      const second = runtime.deadSecond ?? 0;
      value = runtime.wheelInputs > 0 ? (first + second) / 2 : 0;
      note = `DEAD ZONE ${Math.round(value * 100)}%`;
    } else if (phrase.kind === "drop") {
      const wheel = runtime.dropWheel ?? 0;
      const patchCount = Math.max(1, phrase.pattern?.length ?? 1);
      const patchAverage = runtime.patchValue / patchCount;
      const patch =
        runtime.patchNext >= patchCount
          ? patchAverage
          : Math.min(0.49, patchAverage);
      const levelValue = runtime.dropLevel ?? 0;
      const ptt = runtime.pttQuality ?? 0;
      const components = [wheel, patch, levelValue, ptt];
      runtime.pttQuality ??= 0;
      runtime.stepResults = components.map(valueTone);
      const completed = components.filter((component) => component >= 0.5).length;
      const average = components.reduce((sum, component) => sum + component, 0) / 4;
      value = completed >= 3 ? average : Math.min(0.49, average);
      note = `LIVE DROP ${Math.round(value * 100)}%`;
    }

    const points = Math.round(value * 1125);
    runtime.score += points;
    runtime.phraseScores.push(points);
    runtime.phraseValues.push(value);
    runtime.phraseNotes.push(note);
    if (value >= 0.5) {
      runtime.chain += 1;
      runtime.maxChain = Math.max(runtime.maxChain, runtime.chain);
      runtime.mix = Math.min(8, runtime.mix + 1);
      if (runtime.chain === 3) runtime.surprise = "PIRATE BASS CAPTURED";
      if (runtime.chain === 5) runtime.surprise = "SECRET STEM ONLINE";
      if (runtime.chain === 7) runtime.surprise = "GHOST SIGNAL";
      audioRef.current?.success(value, runtime.chain);
    } else {
      runtime.chain = 0;
      audioRef.current?.miss();
    }
    runtime.feedback = valueLabel(value);
    runtime.actionFeedback = "";
    runtime.verdictValue = value;
    runtime.verdictPoints = points;
    runtime.verdictNote = note;
    return value;
  }

  function recordMissedPhrase(index: number) {
    const runtime = runtimeRef.current;
    runtime.phraseScores.push(0);
    runtime.phraseValues.push(0);
    runtime.phraseNotes.push(`${phrases[index]?.command ?? "SIGNAL"} MISSED`);
    runtime.chain = 0;
    runtime.feedback = "MISS";
  }

  function finishRun() {
    const runtime = runtimeRef.current;
    if (!runtime.active) return;
    runtime.active = false;
    if (runtime.timer !== null) window.clearInterval(runtime.timer);
    runtime.timer = null;
    stopRadio(true, true);
    audioRef.current?.resetGestures();
    const flowBonus = Math.round((runtime.maxChain / 8) * 1000);
    const finalScore = clamp(runtime.score + flowBonus, 0, 10_000);
    const rank = rankFor(finalScore);
    const oldProfile = profileRef.current;
    const ranked = runtime.mode === "daily";
    const modeScoreKey = ranked ? dailyScoreKey : afterHoursScoreKey;
    const oldModePB = oldProfile.dailyPB[modeScoreKey] ?? 0;
    const newPB = finalScore > oldModePB;
    const eligibleDaily = ranked && finalScore >= 3500;
    const firstToday =
      eligibleDaily && !oldProfile.completedDays.includes(dayKey);
    const noMisses =
      runtime.phraseValues.length === phrases.length &&
      runtime.phraseValues.every((value) => value >= 0.5);
    const discovery =
      eligibleDaily &&
      broadcast.rarity !== "common" &&
      !oldProfile.discoveries.includes(broadcast.id)
        ? broadcast.name
        : "";
    const rankUp = newPB && rankFor(finalScore) !== rankFor(oldModePB);
    const reward = rewardFor(finalScore, rankUp, noMisses, firstToday);
    const nextCarrots = oldProfile.carrots + reward.carrots + reward.gold;
    const stationUnlock =
      Math.floor(nextCarrots / 25) > Math.floor(oldProfile.carrots / 25)
        ? Math.floor(nextCarrots / 25) + 1
        : 0;
    const nextStreak = !eligibleDaily
      ? oldProfile.streak
      : oldProfile.lastPlayed === dayKey
        ? oldProfile.streak
        : oldProfile.lastPlayed === dayBefore(dayKey)
          ? oldProfile.streak + 1
          : 1;
    const nextProfile: Profile = {
      ...oldProfile,
      carrots: nextCarrots,
      allTimePB: Math.max(oldProfile.allTimePB, finalScore),
      dailyPB: {
        ...oldProfile.dailyPB,
        [modeScoreKey]: Math.max(oldModePB, finalScore),
      },
      dailyAttempts: {
        ...oldProfile.dailyAttempts,
        [modeScoreKey]: (oldProfile.dailyAttempts[modeScoreKey] ?? 0) + 1,
      },
      completedDays: firstToday
        ? [...oldProfile.completedDays, dayKey].slice(-60)
        : oldProfile.completedDays,
      discoveries: discovery
        ? [...oldProfile.discoveries, broadcast.id].slice(-40)
        : oldProfile.discoveries,
      perfectRuns: oldProfile.perfectRuns + (noMisses ? 1 : 0),
      plays: oldProfile.plays + 1,
      lastPlayed: eligibleDaily ? dayKey : oldProfile.lastPlayed,
      streak: nextStreak,
    };
    persist(nextProfile);

    const weakestIndex = runtime.phraseScores.reduce(
      (lowest, score, index, all) => (score < all[lowest] ? index : lowest),
      0,
    );
    setResult({
      score: finalScore,
      rank,
      carrots: reward.carrots,
      gold: reward.gold,
      newPB,
      ranked,
      improvement: runtime.phraseNotes[weakestIndex] ?? "KEEP THE SIGNAL CLEAN",
      maxChain: runtime.maxChain,
      attempt: runtime.attempt,
      discovery,
      stationUnlock,
    });
    const finalDialInput: NightDialInput = {
      dayKey: dayKey || "standby",
      score: finalScore,
      maxChain: runtime.maxChain,
      attempt: runtime.attempt,
      rarity: broadcast.rarity,
    };
    const finalLineup = buildNightDialLineup(finalDialInput);
    radioLineupRef.current = finalLineup;
    radioIndexRef.current = 0;
    setRadioIndex(0);
    audioRef.current?.finale(finalScore, runtime.maxChain);
    setView((current) => ({ ...current, score: finalScore }));
    screenRef.current = "result";
    setScreen("result");
    setStatus(
      discovery
        ? `✦ ${discovery} CAPTURED`
        : stationUnlock
          ? `STATION ${String(stationUnlock).padStart(2, "0")} UNLOCKED`
        : noMisses
          ? "FULL SIGNAL · NO DROPOUTS"
          : finalScore >= 8500
            ? "THE CITY HEARD THAT."
            : "WE STAYED ON AIR.",
    );
    scheduleAutomaticRadioHandoff(finalLineup);
  }

  function updateRuntime() {
    const engine = audioRef.current;
    const runtime = runtimeRef.current;
    if (!engine || !runtime.active) return;
    const runBeatsNow = runBeatsFor(phrases);
    const now = engine.ctx.currentTime;
    const latency = clamp(
      engine.ctx.outputLatency || engine.ctx.baseLatency || 0,
      0,
      0.3,
    );
    const scheduleBeatPosition = (now - runtime.startTime) / BEAT_SECONDS;
    const globalBeat = (now - latency - runtime.startTime) / BEAT_SECONDS;

    while (
      runtime.nextBeat < runBeatsNow &&
      runtime.nextBeat <=
        Math.floor(scheduleBeatPosition + 0.16 / BEAT_SECONDS)
    ) {
      const beatTime = runtime.startTime + runtime.nextBeat * BEAT_SECONDS;
      const scheduledPhase = phaseIndexAtBeat(phrases, runtime.nextBeat);
      const scheduledLocalBeat =
        scheduledPhase < 0
          ? runtime.nextBeat
          : runtime.nextBeat - phraseStartBeat(phrases, scheduledPhase);
      engine.scheduleBeat(
        runtime.nextBeat,
        beatTime,
        runtime.mix,
        runtime.chain,
        scheduledPhase,
        scheduledLocalBeat,
      );
      runtime.nextBeat += 1;
    }

    if (globalBeat >= runBeatsNow + 0.04) {
      if (runtime.phaseIndex >= 0 && !runtime.phraseScored) {
        scorePhrase(runtime.phaseIndex);
      }
      for (
        let missed = Math.max(0, runtime.phaseIndex + 1);
        missed < phrases.length;
        missed += 1
      ) {
        recordMissedPhrase(missed);
      }
      finishRun();
      return;
    }

    const nextPhase = phaseIndexAtBeat(phrases, globalBeat);
    if (nextPhase !== runtime.phaseIndex) {
      if (runtime.phaseIndex >= 0 && !runtime.phraseScored) {
        scorePhrase(runtime.phaseIndex);
      }
      for (
        let missed = Math.max(0, runtime.phaseIndex + 1);
        missed < nextPhase;
        missed += 1
      ) {
        recordMissedPhrase(missed);
      }
      runtime.phaseIndex = nextPhase;
      resetPhrase(nextPhase);
    }

    if (nextPhase >= 0) {
      const phrase = phrases[nextPhase];
      const localBeat =
        globalBeat - phraseStartBeat(phrases, nextPhase);
      if (
        runtime.actionFeedback &&
        globalBeat >= runtime.actionFeedbackUntil
      ) {
        runtime.actionFeedback = "";
        runtime.pressedPad = null;
      }
      if (localBeat >= phrase.activeBeats) {
        if (!runtime.phraseScored) scorePhrase(nextPhase);
        engine.setLevel(0, 0, false);
        if (runtime.pttHeld) {
          runtime.pttHeld = false;
          engine.pttUp(0);
        }
      } else {
        if (
          phrase.kind === "patch" ||
          phrase.kind === "riff" ||
          phrase.kind === "drop"
        ) {
          expirePadTargets(phrase, localBeat);
        }
        if (phrase.kind === "tune" && localBeat >= 0.75) {
          runtime.tuneSamples += 1;
          if (runtime.tune === phrase.target) runtime.tuneLockTicks += 1;
        }
        if (phrase.kind === "level" || phrase.kind === "storm") {
          const desired = desiredLevel(phrase, localBeat);
          if (
            tiltCalibratedRef.current &&
            shouldScoreLevel(phrase, localBeat)
          ) {
            const error = Math.abs(runtime.level - desired);
            runtime.levelError += error;
            runtime.levelSamples += 1;
            if (error <= 0.13) runtime.levelInBandSamples += 1;
          }
          engine.setLevel(runtime.level, desired, true);
        }
        if (phrase.kind === "deadzone") {
          const checkpoints = phrase.actBeats ?? [5.25, 10.75];
          if (localBeat >= checkpoints[0] && runtime.deadFirst === null) {
            const diff = Math.abs(runtime.tune - (phrase.target ?? 8));
            runtime.deadFirst =
              runtime.wheelInputs === 0
                ? 0
                : diff === 0
                  ? 1
                  : diff === 1
                    ? 0.8
                    : diff === 2
                      ? 0.55
                      : 0;
            runtime.stepResults[0] = valueTone(runtime.deadFirst);
            flashActionFeedback(
              runtime.deadFirst >= 0.5
                ? `${valueLabel(runtime.deadFirst)} · LOCK 1/2 ✓`
                : "MISS · LOCK 1/2 ×",
              valueTone(runtime.deadFirst),
              localBeat,
              1.35,
            );
          }
          if (localBeat >= checkpoints[1] && runtime.deadSecond === null) {
            const diff = Math.abs(runtime.tune - (phrase.target2 ?? 8));
            runtime.deadSecond =
              runtime.wheelInputs === 0
                ? 0
                : diff === 0
                  ? 1
                  : diff === 1
                    ? 0.8
                    : diff === 2
                      ? 0.55
                      : 0;
            runtime.stepResults[1] = valueTone(runtime.deadSecond);
            flashActionFeedback(
              runtime.deadSecond >= 0.5
                ? `${valueLabel(runtime.deadSecond)} · LOCK 2/2 ✓`
                : "MISS · LOCK 2/2 ×",
              valueTone(runtime.deadSecond),
              localBeat,
              1.35,
            );
          }
        }
        if (phrase.kind === "drop") {
          if (localBeat >= 3 && runtime.dropWheel === null) {
            const diff = Math.abs(runtime.tune - (phrase.target ?? 8));
            runtime.dropWheel =
              runtime.wheelInputs === 0
                ? 0
                : diff === 0
                  ? 1
                  : diff === 1
                    ? 0.8
                    : diff === 2
                      ? 0.55
                      : 0;
            runtime.stepResults[0] = valueTone(runtime.dropWheel);
          }
          if (
            tiltCalibratedRef.current &&
            localBeat >= 7.45 &&
            localBeat < 11
          ) {
            const desired = desiredLevel(phrase, localBeat);
            const error = Math.abs(runtime.level - desired);
            runtime.dropLevelError += error;
            runtime.dropLevelSamples += 1;
            if (error <= 0.13) runtime.dropLevelInBandSamples += 1;
          }
          if (localBeat >= 11 && runtime.dropLevel === null) {
            const average = runtime.dropLevelSamples
              ? runtime.dropLevelError / runtime.dropLevelSamples
              : 1;
            const inBand = runtime.dropLevelSamples
              ? runtime.dropLevelInBandSamples / runtime.dropLevelSamples
              : 0;
            runtime.dropLevel = runtime.dropLevelSamples
              ? clamp((1 - average / 0.5) * 0.55 + inBand * 0.45, 0, 1)
              : 0;
            runtime.stepResults[2] = valueTone(runtime.dropLevel);
          }
          engine.setLevel(
            runtime.level,
            desiredLevel(phrase, localBeat),
            localBeat >= 7 && localBeat < 11,
          );
        }
      }
    }

    const renderNow = performance.now();
    if (renderNow - runtime.lastRender >= 33) {
      runtime.lastRender = renderNow;
      const localBeat =
        nextPhase < 0
          ? 0
          : globalBeat - phraseStartBeat(phrases, nextPhase);
      setView({
        globalBeat,
        localBeat,
        phaseIndex: nextPhase,
        score: runtime.score,
        chain: runtime.chain,
        mix: runtime.mix,
        feedback: runtime.feedback,
        surprise: runtime.surprise,
        actionFeedback: runtime.actionFeedback,
        actionTone: runtime.actionTone,
        verdictValue: runtime.verdictValue,
        verdictPoints: runtime.verdictPoints,
        verdictNote: runtime.verdictNote,
        phraseValues: [...runtime.phraseValues],
        stepResults: [...runtime.stepResults],
        patchResults: [...runtime.patchResults],
        pressedPad: runtime.pressedPad,
        tune: runtime.tune,
        pttHeld: runtime.pttHeld,
        pttStartBeat: runtime.pttStartBeat,
        pttQuality: runtime.pttQuality,
      });
    }
  }

  async function startRun() {
    if (startingRef.current || runtimeRef.current.active) return;
    stopRadio(true, true);
    startingRef.current = true;
    try {
      if (pendingStartRef.current !== null) {
        window.clearTimeout(pendingStartRef.current);
        pendingStartRef.current = null;
      }
      const today = localDayKey();
      if (dayKey && dayKey !== today) {
        dayKeyRef.current = today;
        setDayKey(today);
        setRunMode("daily");
        const staleEngine = audioRef.current;
        audioRef.current = null;
        if (staleEngine) void staleEngine.destroy();
        setStatus("NEW SIGNAL DETECTED — TAP TO PLAY");
        screenRef.current = "title";
        setScreen("title");
        return;
      }
      if (screenRef.current === "result" && audioRef.current) {
        const finishedEngine = audioRef.current;
        audioRef.current = null;
        void finishedEngine.destroy();
      }
      const engine = ensureAudio();
      if (!engine) return;
      if (!(await resumeAudio(engine.ctx))) {
        setStatus("AUDIO BLOCKED — TAP TO RETRY");
        screenRef.current = "title";
        setScreen("title");
        return;
      }
      if (
        engine.ctx.state !== "running" ||
        audioRef.current !== engine ||
        runtimeRef.current.active
      ) {
        setStatus("AUDIO OFFLINE — TAP TO RETRY");
        return;
      }
      const attempt =
        runMode === "daily"
          ? 1
          : (profileRef.current.dailyAttempts[afterHoursScoreKey] ?? 0) + 2;
      const bSide =
        runMode === "afterHours" &&
        (profileRef.current.dailyPB[dailyScoreKey] ?? 0) >= 8500;
      const runtime = freshRuntime(attempt, runMode);
      const remixLetter = String.fromCharCode(65 + ((attempt - 1) % 4));
      const openingSurprise = bSide
        ? "B-SIDE · AFTER HOURS"
        : runMode === "daily"
          ? "DAILY CHART · TAKE 1"
          : `TAKE ${attempt} · REMIX ${remixLetter}`;
      runtime.active = true;
      runtime.startTime =
        engine.ctx.currentTime + COUNT_IN_BEATS * BEAT_SECONDS + 0.08;
      runtime.nextBeat = -COUNT_IN_BEATS;
      runtime.surprise = openingSurprise;
      runtimeRef.current = runtime;
      engine.prepareRun(attempt, bSide, runBeats);
      beginTiltCalibration();
      setView({
        ...EMPTY_VIEW,
        surprise: openingSurprise,
      });
      screenRef.current = "play";
      setScreen("play");
      void startR1SensorRef.current();
      setStatus(
        runMode === "afterHours"
          ? `TAKE ${attempt} · REMIX ${remixLetter}`
          : "DAILY CHART · STAND BY",
      );
      runtime.timer = window.setInterval(updateRuntime, 24);
    } finally {
      startingRef.current = false;
    }
  }

  async function beginExperience() {
    const tiltPermission = window.creationSensors?.accelerometer
      ? Promise.resolve(true)
      : requestPhoneTiltPermission();
    if (!ensureAudio()) return;
    await tiltPermission;
    if (!profileRef.current.tutorialComplete) {
      setTutorialStep(0);
      screenRef.current = "soundcheck";
      setScreen("soundcheck");
      void startR1SensorRef.current();
      setStatus("SOUNDCHECK");
    } else {
      void startRun();
    }
  }

  function requestRun(mode: RunMode) {
    stopRadio();
    ensureRadioController().primeFromGesture();
    launchModeRef.current = mode;
    setRunMode(mode);
    setLaunchRequest((request) => request + 1);
  }

  function completeTutorial() {
    const next = { ...profileRef.current, tutorialComplete: true };
    persist(next);
    if (pendingStartRef.current !== null) {
      window.clearTimeout(pendingStartRef.current);
    }
    pendingStartRef.current = window.setTimeout(() => {
      pendingStartRef.current = null;
      void startRun();
    }, 220);
  }

  function flashActionFeedback(
    label: string,
    tone: FeedbackTone,
    localBeat: number,
    durationBeats = 1.15,
  ) {
    const runtime = runtimeRef.current;
    const phaseStart =
      runtime.phaseIndex < 0
        ? 0
        : phraseStartBeat(phrases, runtime.phaseIndex);
    runtime.actionFeedback = label;
    runtime.actionTone = tone;
    runtime.actionFeedbackUntil = phaseStart + localBeat + durationBeats;
    setView((current) => ({
      ...current,
      actionFeedback: label,
      actionTone: tone,
      stepResults: [...runtime.stepResults],
      patchResults: [...runtime.patchResults],
      pressedPad: runtime.pressedPad,
      pttHeld: runtime.pttHeld,
      pttStartBeat: runtime.pttStartBeat,
      pttQuality: runtime.pttQuality,
    }));
  }

  function handleWheel(direction: number, eventTimeStamp?: number) {
    if (screenRef.current === "result") {
      if (resultPanelRef.current === "dial") scanRadio(direction);
      return;
    }
    const engine = ensureAudio();
    if (screenRef.current === "soundcheck") {
      engine?.tick(direction, 8, false);
      if (tutorialStep === 0) setTutorialStep(1);
      return;
    }
    const runtime = runtimeRef.current;
    if (!runtime.active || runtime.phaseIndex < 0) return;
    const phrase = phrases[runtime.phaseIndex];
    const localBeat =
      currentBeat(eventTimeStamp) -
      phraseStartBeat(phrases, runtime.phaseIndex);
    const wheelWindow =
      phrase.kind === "tune" ||
      phrase.kind === "deadzone" ||
      (phrase.kind === "drop" && localBeat < 3);
    if (!wheelWindow || localBeat < 0 || localBeat >= phrase.activeBeats) {
      flashActionFeedback("WAIT · WRONG CONTROL", "info", localBeat);
      return;
    }
    const nextTune = clamp(runtime.tune + direction, 0, 16);
    if (nextTune === runtime.tune) return;
    runtime.tune = nextTune;
    runtime.wheelInputs += 1;
    const target =
      phrase.kind === "deadzone" &&
      localBeat >= (phrase.actBeats?.[0] ?? 5.25)
        ? phrase.target2 ?? 8
        : phrase.target ?? 8;
    engine?.tick(direction, runtime.tune, runtime.tune === target);
    const distance = Math.abs(runtime.tune - target);
    flashActionFeedback(
      distance === 0 ? "LOCKED ✓" : distance === 1 ? "CLOSE" : "TUNING",
      distance === 0 ? "perfect" : distance === 1 ? "good" : "info",
      localBeat,
      distance === 0 ? 1.4 : 0.65,
    );
    setView((current) => ({ ...current, tune: runtime.tune }));
  }

  function expirePadTargets(phrase: Phrase, localBeat: number) {
    const runtime = runtimeRef.current;
    const pattern = phrase.pattern ?? [];
    const actBeats = phrase.actBeats ?? [];
    let missed = 0;
    while (
      runtime.patchNext < pattern.length &&
      localBeat >
        (actBeats[runtime.patchNext] ?? Number.POSITIVE_INFINITY) +
          PAD_GOOD_WINDOW_BEATS
    ) {
      const missedIndex = runtime.patchNext;
      runtime.patchResults[missedIndex] = "miss";
      runtime.patchNext += 1;
      runtime.pressedPad = null;
      if (phrase.kind !== "drop") runtime.stepResults[missedIndex] = "miss";
      audioRef.current?.pad(pattern[missedIndex] ?? 0, 0);
      missed += 1;
    }
    if (missed > 0) {
      if (phrase.kind === "drop" && runtime.patchNext >= pattern.length) {
        runtime.stepResults[1] = valueTone(
          runtime.patchValue / Math.max(1, pattern.length),
        );
      }
      runtime.actionFeedback = missed > 1 ? `${missed} BEATS MISSED ×` : "BEAT MISSED ×";
      runtime.actionTone = "miss";
      runtime.actionFeedbackUntil =
        phraseStartBeat(phrases, runtime.phaseIndex) + localBeat + 0.85;
    }
    return missed;
  }

  function handlePad(index: number, eventTimeStamp?: number) {
    const engine = ensureAudio();
    if (screenRef.current === "soundcheck") {
      engine?.pad(index, 1);
      if (tutorialStep === 1) {
        beginTiltCalibration();
        setTutorialStep(2);
      }
      return;
    }
    const runtime = runtimeRef.current;
    if (!runtime.active || runtime.phaseIndex < 0) return;
    const phrase = phrases[runtime.phaseIndex];
    const localBeat =
      currentBeat(eventTimeStamp) -
      phraseStartBeat(phrases, runtime.phaseIndex);
    const isPadPhrase =
      phrase.kind === "patch" ||
      phrase.kind === "riff" ||
      phrase.kind === "drop";
    if (!isPadPhrase || localBeat < 0 || localBeat >= phrase.activeBeats) {
      engine?.pad(index, 0);
      flashActionFeedback(
        isPadPhrase
          ? "WAIT · LISTEN"
          : "WAIT · WRONG CONTROL",
        "info",
        localBeat,
      );
      return;
    }
    const expired = expirePadTargets(phrase, localBeat);
    const pattern = phrase.pattern ?? [];
    const actBeats = phrase.actBeats ?? [];
    const expectedIndex = runtime.patchNext;
    if (expectedIndex >= pattern.length) {
      flashActionFeedback(
        expired > 0 ? "RESYNC · NEXT CONTROL" : "PATTERN COMPLETE ✓",
        expired > 0 ? "miss" : "perfect",
        localBeat,
      );
      return;
    }
    const targetBeat = actBeats[expectedIndex] ?? Number.POSITIVE_INFINITY;
    const signedErrorMs = (localBeat - targetBeat) * BEAT_MS;
    if (Math.abs(signedErrorMs) > PAD_TIMING_WINDOWS_MS[2]) {
      engine?.pad(index, 0);
      flashActionFeedback(
        signedErrorMs < 0 ? "WAIT · FRAME CLOSING" : "MISS · RESYNCING",
        signedErrorMs < 0 ? "info" : "miss",
        localBeat,
        0.72,
      );
      return;
    }
    const correct = pattern[expectedIndex] === index;
    const errorMs = Math.abs(signedErrorMs);
    const value = correct
      ? timingValue(errorMs, [...PAD_TIMING_WINDOWS_MS])
      : 0;
    engine?.pad(index, value);
    runtime.patchValue += value;
    runtime.patchErrorMs = errorMs;
    runtime.patchNext += 1;
    runtime.pressedPad = index;
    const tone = valueTone(value);
    runtime.patchResults[expectedIndex] = tone;
    if (phrase.kind === "drop") {
      if (runtime.patchNext >= pattern.length) {
        runtime.stepResults[1] = valueTone(
          runtime.patchValue / Math.max(1, pattern.length),
        );
      }
    } else {
      runtime.stepResults[expectedIndex] = tone;
    }
    if (padReleaseTimerRef.current !== null) {
      window.clearTimeout(padReleaseTimerRef.current);
    }
    padReleaseTimerRef.current = window.setTimeout(() => {
      padReleaseTimerRef.current = null;
      if (runtimeRef.current !== runtime) return;
      runtime.pressedPad = null;
      setView((current) => ({ ...current, pressedPad: null }));
    }, 85);
    const timingDirection = signedErrorMs < 0 ? "EARLY" : "LATE";
    const timingReadout =
      errorMs <= 15
        ? "ON GRID"
        : `${Math.round(errorMs)}MS ${timingDirection}`;
    flashActionFeedback(
      !correct
        ? "WRONG PAD ×"
        : value > 0
          ? `${valueLabel(value)} · ${timingReadout}`
          : `${timingDirection} ×`,
      tone,
      localBeat,
      1.05,
    );
  }

  function handlePTTDown(
    eventTimeStamp?: number,
    source: InputSource = "pointer",
  ) {
    if (screenRef.current === "result") {
      if (resultPanelRef.current === "score") {
        selectResultPanel("dial");
      } else {
        toggleRadio();
      }
      return;
    }
    const engine = ensureAudio();
    engine?.setLevel(0, 0, false);
    if (screenRef.current === "soundcheck") {
      setTutorialPTTHeld(true);
      engine?.pttDown();
      return;
    }
    const runtime = runtimeRef.current;
    if (!runtime.active || runtime.phaseIndex < 0) return;
    const phrase = phrases[runtime.phaseIndex];
    if (!phrase) return;
    const localBeat =
      currentBeat(eventTimeStamp) -
      phraseStartBeat(phrases, runtime.phaseIndex);
    if (phrase.kind !== "transmit" && phrase.kind !== "drop") {
      engine?.pttUp(0);
      flashActionFeedback("WAIT · WRONG CONTROL", "info", localBeat);
      return;
    }
    if (runtime.phraseScored || localBeat < 0 || localBeat >= phrase.activeBeats) {
      flashActionFeedback("ROUND COMPLETE", "info", localBeat);
      return;
    }
    if (runtime.pttHeld) return;
    runtime.pttHeld = true;
    runtime.pttStartBeat = localBeat;
    runtime.pttReleaseBeat = null;
    runtime.pttQuality = null;
    runtime.pttSource = source;
    engine?.pttDown();
    const holdStart = phrase.pttStartBeat ?? 4.25;
    const target = phrase.pttTargetBeat ?? 10.5;
    flashActionFeedback(
      localBeat < holdStart
        ? "ARMED · KEEP HOLDING"
        : localBeat > target
          ? "LATE · RELEASE NOW"
          : "HOLDING · PTT LIVE",
      localBeat < holdStart ? "info" : "good",
      localBeat,
      1.5,
    );
  }

  function handlePTTUp(
    eventTimeStamp?: number,
    source: InputSource = "pointer",
  ) {
    if (screenRef.current === "result") return;
    if (screenRef.current === "soundcheck") {
      setTutorialPTTHeld(false);
      audioRef.current?.pttUp(1);
      if (tutorialStep === 3) completeTutorial();
      return;
    }
    const runtime = runtimeRef.current;
    if (!runtime.active || runtime.phaseIndex < 0) return;
    const phrase = phrases[runtime.phaseIndex];
    if (!phrase || (phrase.kind !== "transmit" && phrase.kind !== "drop")) {
      return;
    }
    const localBeat =
      currentBeat(eventTimeStamp) -
      phraseStartBeat(phrases, runtime.phaseIndex);
    if (!runtime.pttHeld) {
      flashActionFeedback("PTT NOT ARMED", "miss", localBeat);
      return;
    }
    runtime.pttHeld = false;
    runtime.pttReleaseBeat = localBeat;
    const target = phrase.pttTargetBeat ?? 10.5;
    const signedErrorMs = (localBeat - target) * BEAT_MS;
    const timing = timingValue(Math.abs(signedErrorMs), [120, 230, 360]);
    const hold = pttHoldValue(
      runtime.pttStartBeat,
      runtime.pttReleaseBeat,
      runtime.pttSource ?? source,
    );
    const pttQuality = timing * hold;
    runtime.pttQuality = pttQuality;
    if (phrase.kind === "drop") {
      runtime.stepResults[3] = valueTone(pttQuality);
    }
    audioRef.current?.pttUp(pttQuality);
    const timingDirection = signedErrorMs < 0 ? "EARLY" : "LATE";
    flashActionFeedback(
      hold === 0
        ? "HOLD LONGER ×"
        : timing === 0
          ? `${timingDirection} ×`
          : `${valueLabel(pttQuality)} · ${Math.round(Math.abs(signedErrorMs))}MS`,
      valueTone(pttQuality),
      localBeat,
      1.6,
    );
  }

  function handlePTTCancel() {
    if (screenRef.current === "result") return;
    setTutorialPTTHeld(false);
    const runtime = runtimeRef.current;
    const phrase =
      runtime.phaseIndex >= 0 ? phrases[runtime.phaseIndex] : undefined;
    const localBeat =
      runtime.active && runtime.phaseIndex >= 0
        ? currentBeat() - phraseStartBeat(phrases, runtime.phaseIndex)
        : 0;
    runtime.pttHeld = false;
    runtime.pttStartBeat = null;
    runtime.pttReleaseBeat = localBeat;
    runtime.pttQuality = 0;
    runtime.pttSource = null;
    if (phrase?.kind === "drop") runtime.stepResults[3] = "miss";
    audioRef.current?.resetGestures();
    if (runtime.active && (phrase?.kind === "transmit" || phrase?.kind === "drop")) {
      flashActionFeedback("INPUT LOST ×", "miss", localBeat, 1.4);
    } else {
      setView((current) => ({ ...current, pttHeld: false }));
    }
  }

  function abortRun() {
    const runtime = runtimeRef.current;
    const interrupted =
      runtime.active ||
      screenRef.current === "soundcheck" ||
      pendingStartRef.current !== null;
    if (pendingStartRef.current !== null) {
      window.clearTimeout(pendingStartRef.current);
      pendingStartRef.current = null;
    }
    runtime.active = false;
    if (runtime.timer !== null) window.clearInterval(runtime.timer);
    runtime.timer = null;
    runtime.pttHeld = false;
    setTutorialPTTHeld(false);
    const engine = audioRef.current;
    audioRef.current = null;
    engine?.resetGestures();
    if (engine) void engine.destroy();
    if (interrupted) {
      radioControllerRef.current?.stop();
      setStatus("SIGNAL LOST — TAP TO RESTART");
      screenRef.current = "title";
      setScreen("title");
    }
  }

  useEffect(() => {
    actionsRef.current = {
      wheel: handleWheel,
      pad: handlePad,
      pttDown: handlePTTDown,
      pttUp: handlePTTUp,
      start: () => void beginExperience(),
      startDaily: () => requestRun("daily"),
      abort: abortRun,
    };
  });

  useEffect(() => {
    if (launchModeRef.current !== runMode) return;
    launchModeRef.current = null;
    actionsRef.current.start();
  }, [launchRequest, runMode]);

  useEffect(() => {
    const scrollUp = (event: Event) =>
      actionsRef.current.wheel(-1, event.timeStamp);
    const scrollDown = (event: Event) =>
      actionsRef.current.wheel(1, event.timeStamp);
    const sideClick = () => {
      if (screenRef.current === "title") {
        actionsRef.current.startDaily();
      } else if (screenRef.current === "result") {
        actionsRef.current.pttDown(undefined, "native");
      }
    };
    const pttDown = (event: Event) =>
      actionsRef.current.pttDown(event.timeStamp, "native");
    const pttUp = (event: Event) =>
      actionsRef.current.pttUp(event.timeStamp, "native");
    window.addEventListener("scrollUp", scrollUp);
    window.addEventListener("scrollDown", scrollDown);
    window.addEventListener("sideClick", sideClick);
    window.addEventListener("longPressStart", pttDown);
    window.addEventListener("longPressEnd", pttUp);
    return () => {
      window.removeEventListener("scrollUp", scrollUp);
      window.removeEventListener("scrollDown", scrollDown);
      window.removeEventListener("sideClick", sideClick);
      window.removeEventListener("longPressStart", pttDown);
      window.removeEventListener("longPressEnd", pttUp);
    };
  }, []);

  useEffect(() => {
    let wheelAccumulator = 0;
    const isR1 = Boolean(window.PluginMessageHandler);
    const onWheel = (event: WheelEvent) => {
      if (isR1) return;
      event.preventDefault();
      wheelAccumulator += event.deltaY;
      if (Math.abs(wheelAccumulator) < 18) return;
      actionsRef.current.wheel(
        wheelAccumulator > 0 ? 1 : -1,
        event.timeStamp,
      );
      wheelAccumulator = 0;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      const interactiveTarget =
        event.target instanceof Element &&
        Boolean(event.target.closest("button, a, input, select, textarea"));
      if (
        interactiveTarget &&
        (event.key === "Enter" || event.code === "Space")
      ) {
        return;
      }
      if (event.key === "ArrowUp") {
        actionsRef.current.wheel(-1, event.timeStamp);
      }
      if (event.key === "ArrowDown") {
        actionsRef.current.wheel(1, event.timeStamp);
      }
      if (event.key === "ArrowLeft" || event.key.toLowerCase() === "a") {
        applyManualTilt(runtimeRef.current.level - 0.18);
      }
      if (event.key === "ArrowRight" || event.key.toLowerCase() === "d") {
        applyManualTilt(runtimeRef.current.level + 0.18);
      }
      if (event.code === "Space") {
        event.preventDefault();
        actionsRef.current.pttDown(event.timeStamp, "keyboard");
      }
      if (event.key === "Enter") {
        if (screenRef.current === "title") {
          actionsRef.current.startDaily();
        } else if (screenRef.current === "result") {
          actionsRef.current.pttDown(event.timeStamp, "keyboard");
        }
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      const interactiveTarget =
        event.target instanceof Element &&
        Boolean(event.target.closest("button, a, input, select, textarea"));
      if (interactiveTarget && event.code === "Space") return;
      if (event.code === "Space") {
        event.preventDefault();
        actionsRef.current.pttUp(event.timeStamp, "keyboard");
      }
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [applyManualTilt]);

  useEffect(() => {
    let active = true;
    let r1Started = false;
    let startInFlight = false;
    let retryCount = 0;
    let retryTimer: number | null = null;
    let lastR1SampleAt = 0;
    let lastPhoneSampleAt = 0;
    let lastOrientationAt = 0;

    const sensorWanted = () =>
      screenRef.current === "soundcheck" || screenRef.current === "play";

    const clearTimer = (timer: number | null) => {
      if (timer !== null) window.clearTimeout(timer);
    };

    const stopR1 = () => {
      if (r1Started) {
        try {
          window.creationSensors?.accelerometer?.stop();
        } catch {
          // The host may already have released the listener.
        }
      }
      r1Started = false;
      r1TiltLiveRef.current = false;
    };

    const scheduleRetry = () => {
      if (
        !active ||
        document.visibilityState === "hidden" ||
        !sensorWanted() ||
        retryTimer !== null ||
        retryCount >= 16
      ) {
        return;
      }
      retryCount += 1;
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        void startR1Sensor();
      }, retryCount < 5 ? 300 : 700);
    };

    const startR1Sensor = async () => {
      if (
        !active ||
        document.visibilityState === "hidden" ||
        !sensorWanted() ||
        r1TiltLiveRef.current
      ) {
        return r1TiltLiveRef.current;
      }
      const accelerometer = window.creationSensors?.accelerometer;
      if (!accelerometer) {
        scheduleRetry();
        return false;
      }
      if (startInFlight) return true;
      startInFlight = true;
      try {
        if (
          accelerometer.isAvailable &&
          !(await accelerometer.isAvailable())
        ) {
          scheduleRetry();
          return false;
        }
        stopR1();
        lastR1SampleAt = performance.now();
        accelerometer.start(
          (payload) => {
            if (!active) return;
            const sample = extractLateralTilt(payload);
            if (sample === null) return;
            r1TiltLiveRef.current = true;
            clearTimer(retryTimer);
            retryTimer = null;
            retryCount = 0;
            lastR1SampleAt = performance.now();
            ingestTilt(sample, "r1");
          },
          { frequency: 30 },
        );
        r1Started = true;
        return true;
      } catch {
        if (!phoneTiltLiveRef.current) setTiltMode("touch");
        scheduleRetry();
        return false;
      } finally {
        startInFlight = false;
      }
    };

    startR1SensorRef.current = startR1Sensor;

    const onOrientation = (event: DeviceOrientationEvent) => {
      if (!active || !sensorWanted() || event.gamma === null) return;
      lastOrientationAt = performance.now();
      if (r1TiltLiveRef.current) return;
      const gravity = Math.sin(
        (clamp(event.gamma, -90, 90) * Math.PI) / 180,
      );
      ingestTilt(gravity, "phone");
      lastPhoneSampleAt = performance.now();
    };

    const onMotion = (event: DeviceMotionEvent) => {
      if (
        !active ||
        !sensorWanted() ||
        r1TiltLiveRef.current ||
        performance.now() - lastOrientationAt < 500
      ) {
        return;
      }
      const lateral = finiteNumber(event.accelerationIncludingGravity?.x);
      if (lateral === null) return;
      ingestTilt(clamp(-lateral / 9.80665, -1, 1), "phone");
      lastPhoneSampleAt = performance.now();
    };

    window.addEventListener("deviceorientation", onOrientation, true);
    window.addEventListener("devicemotion", onMotion, true);
    void startR1Sensor();
    const fallbackTimer = window.setTimeout(() => {
      if (!r1TiltLiveRef.current && !phoneTiltLiveRef.current) {
        setTiltMode("touch");
      }
    }, 1_500);
    const watchdogInterval = window.setInterval(() => {
      if (!active || document.visibilityState === "hidden") return;
      if (!sensorWanted()) {
        stopR1();
        phoneTiltLiveRef.current = false;
        return;
      }
      const now = performance.now();
      if (
        r1Started &&
        !startInFlight &&
        now - lastR1SampleAt > 1_400
      ) {
        stopR1();
        r1TiltLiveRef.current = false;
        if (!phoneTiltLiveRef.current) setTiltMode("touch");
        scheduleRetry();
      }
      if (
        phoneTiltLiveRef.current &&
        now - lastPhoneSampleAt > 1_400
      ) {
        phoneTiltLiveRef.current = false;
        if (!r1TiltLiveRef.current) setTiltMode("touch");
      }
    }, 350);

    return () => {
      active = false;
      startR1SensorRef.current = async () => false;
      clearTimer(retryTimer);
      window.clearTimeout(fallbackTimer);
      window.clearInterval(watchdogInterval);
      stopR1();
      phoneTiltLiveRef.current = false;
      window.removeEventListener("deviceorientation", onOrientation, true);
      window.removeEventListener("devicemotion", onMotion, true);
    };
  }, [ingestTilt, setTiltMode]);

  useEffect(() => {
    const stopR1Sensor = () => {
      try {
        window.creationSensors?.accelerometer?.stop();
      } catch {
        // The host may already have released the listener.
      }
      r1TiltLiveRef.current = false;
    };
    const clearAutoHandoff = () => {
      if (radioAutoStartTimerRef.current !== null) {
        window.clearTimeout(radioAutoStartTimerRef.current);
        radioAutoStartTimerRef.current = null;
      }
      setRadioAutoPending(false);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        stopR1Sensor();
        clearAutoHandoff();
        actionsRef.current.abort();
      } else if (
        screenRef.current === "soundcheck" ||
        screenRef.current === "play"
      ) {
        void startR1SensorRef.current();
      }
    };
    const onPageHide = () => {
      stopR1Sensor();
      clearAutoHandoff();
      radioControllerRef.current?.stop();
      actionsRef.current.abort();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      if (pendingStartRef.current !== null) {
        window.clearTimeout(pendingStartRef.current);
        pendingStartRef.current = null;
      }
      const runtime = runtimeRef.current;
      runtime.active = false;
      if (runtime.timer !== null) window.clearInterval(runtime.timer);
      runtime.timer = null;
      const engine = audioRef.current;
      audioRef.current = null;
      if (engine) void engine.destroy();
      radioControllerRef.current?.stop();
      radioControllerRef.current = null;
      if ("mediaSession" in navigator) {
        try {
          navigator.mediaSession.setActionHandler("play", null);
          navigator.mediaSession.setActionHandler("pause", null);
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = "none";
        } catch {
          // Ignore incomplete Media Session cleanup in older WebViews.
        }
      }
      if (radioTuneTimerRef.current !== null) {
        window.clearTimeout(radioTuneTimerRef.current);
        radioTuneTimerRef.current = null;
      }
      if (radioAutoStartTimerRef.current !== null) {
        window.clearTimeout(radioAutoStartTimerRef.current);
        radioAutoStartTimerRef.current = null;
      }
      if (padReleaseTimerRef.current !== null) {
        window.clearTimeout(padReleaseTimerRef.current);
        padReleaseTimerRef.current = null;
      }
    };
  }, []);

  const phrase = view.phaseIndex >= 0 ? phrases[view.phaseIndex] : null;
  const stationLevel = Math.floor(profile.carrots / 25) + 1;
  const stationProgress = profile.carrots % 25;
  const todayPB = dayKey ? (profile.dailyPB[dailyScoreKey] ?? 0) : 0;
  const weeklySignals = weekSignalCount(profile.completedDays, dayKey);
  const signalDiscovered = profile.discoveries.includes(broadcast.id);
  const signalCode = dayKey
    ? `SIG-${dayKey.slice(5).replace("-", "")}-${RULESET}`
    : "SIG-····";
  const radioLocalTime = formatStationTime(currentRadioStation);
  const radioMatchReason = handoffReason(
    currentRadioStation,
    nightDialInput,
  );
  const radioStationMatches =
    radioSnapshot.stationId === currentRadioStation.id;
  const radioSelectionPending =
    radioSnapshot.stationId !== null && !radioStationMatches;
  const radioIsLive =
    radioSnapshot.state === "live" && radioStationMatches;
  const radioVisualState = radioAutoPending || radioSelectionPending
    ? "tuning"
    : radioSnapshot.state;
  const radioDisplayMessage = radioAutoPending
    ? "PATCHING WORLD RELAY · STAND BY"
    : radioSelectionPending
      ? "SCANNING · RELEASE WHEEL OR PTT TO TUNE"
      : radioSnapshot.message;
  const radioHeaderState =
    radioAutoPending ||
    radioSelectionPending ||
    radioSnapshot.state === "tuning" ||
    radioSnapshot.state === "buffering"
      ? "◌ ACQUIRING"
      : radioIsLive
        ? "● ON AIR"
        : radioSnapshot.state === "paused"
          ? "Ⅱ MUTED"
          : radioSnapshot.state === "offline" ||
              radioSnapshot.state === "blocked"
            ? "× NO CARRIER"
            : "○ STANDBY";
  const radioOfferAction = radioAutoPending
    ? "AUTO TUNING"
    : radioIsLive
      ? "OPEN DIAL"
      : radioSnapshot.state === "paused" && radioStationMatches
        ? "RESUME"
        : radioSnapshot.state === "tuning" ||
            radioSnapshot.state === "buffering"
          ? "ACQUIRING"
          : "TUNE IN";
  const radioOfferState = radioAutoPending
    ? "STAND BY"
    : radioIsLive
      ? "ON AIR"
      : radioSnapshot.state === "paused" && radioStationMatches
        ? "MUTED"
        : "USES DATA";
  const radioActionLabel =
    radioSelectionPending
      ? "TUNE NOW"
      : radioIsLive
      ? "PAUSE LIVE"
      : radioSnapshot.state === "buffering" ||
          radioSnapshot.state === "tuning"
        ? "CANCEL TUNE"
        : radioSnapshot.state === "paused"
          ? "RESUME LIVE"
          : radioSnapshot.state === "offline"
            ? "RETRY SIGNAL"
            : "TUNE IN LIVE";
  const radioCrewTitle = radioIsLive
    ? "SQUELCH MIXING"
    : radioSelectionPending ||
        radioAutoPending ||
        radioSnapshot.state === "tuning" ||
        radioSnapshot.state === "buffering"
      ? "PATCHING RELAY"
      : radioSnapshot.state === "paused"
        ? "CREW ON BREAK"
        : radioSnapshot.state === "offline" || radioSnapshot.state === "blocked"
          ? "NO CARRIER"
          : "NIGHT CREW READY";
  const radioCrewStatus = radioIsLive
    ? "STAY TUNED · RELAY STAYS OPEN"
    : radioSelectionPending ||
        radioAutoPending ||
        radioSnapshot.state === "tuning" ||
        radioSnapshot.state === "buffering"
      ? "HUNTING A CLEAN CARRIER"
      : radioSnapshot.state === "paused"
        ? "PTT TO PUT THEM BACK ON AIR"
        : radioSnapshot.state === "offline" || radioSnapshot.state === "blocked"
          ? "PTT TO RETRY THE WORLD RELAY"
          : "AUTO HANDOFF AFTER EVERY RUN";
  const countIn =
    view.phaseIndex < 0
      ? Math.min(COUNT_IN_BEATS, Math.max(1, Math.ceil(-view.globalBeat)))
      : null;
  const inVerdict = Boolean(
    phrase && view.localBeat >= phrase.activeBeats,
  );
  const pttStartBeat = phrase?.pttStartBeat ?? 4.25;
  const pttReleaseCueBeat = phrase?.pttReleaseCueBeat ?? 9.65;
  const pttTargetBeat = phrase?.pttTargetBeat ?? 10.5;
  const pttReleasePromptBeat = pttTargetBeat - 0.33;
  const levelTarget = phrase ? desiredLevel(phrase, view.localBeat) : 0;
  const levelError = Math.abs(tilt - levelTarget);
  const deadzoneSwitchBeat = phrase?.actBeats?.[0] ?? 5.25;
  const tiltStatus =
    tiltInputMode === "touch"
      ? "NO MOTION · DRAG FADER"
      : !tiltCalibrated
        ? "CALIBRATING · HOLD LEVEL"
        : tiltInputMode === "r1"
          ? "R1 SENSOR LIVE"
          : tiltInputMode === "phone"
            ? "PHONE MOTION LIVE"
            : "CONNECTING SENSOR…";

  function activeCommand() {
    if (!phrase) return "STAND BY";
    if (inVerdict) {
      return view.verdictValue !== null && view.verdictValue >= 0.5
        ? "SIGNAL LOCKED"
        : "DROPOUT";
    }
    if (
      !tiltCalibrated &&
      (phrase.kind === "level" ||
        phrase.kind === "storm" ||
        (phrase.kind === "drop" &&
          view.localBeat >= 7 &&
          view.localBeat < 11))
    ) {
      return tiltInputMode === "touch" ? "DRAG FADER!" : "HOLD LEVEL";
    }
    if (phrase.kind === "patch" || phrase.kind === "riff") {
      const firstAction = phrase.actBeats?.[0] ?? 4.75;
      const count = phrase.pattern?.length ?? 0;
      const heard = (phrase.cueBeats ?? []).filter(
        (beat) => view.localBeat >= beat,
      ).length;
      const step = Math.min(view.patchResults.length, count);
      if (view.localBeat < firstAction - 0.9) {
        return `LISTEN ${Math.min(heard, count)}/${count}`;
      }
      if (step >= count) return "PATTERN LOCKED";
      const targetBeat = phrase.actBeats?.[step] ?? firstAction;
      return view.localBeat < targetBeat - 0.9
        ? "READY"
        : `REPEAT ${step + 1}/${count}`;
    }
    if (phrase.kind === "transmit") {
      if (view.pttHeld && view.localBeat < pttStartBeat) return "ARMED";
      if (view.localBeat < pttStartBeat) return "READY";
      if (view.localBeat < pttReleaseCueBeat) return "HOLD";
      if (view.localBeat < pttReleasePromptBeat) return "GET READY";
      return "RELEASE!";
    }
    if (phrase.kind === "deadzone") {
      return view.localBeat < deadzoneSwitchBeat ? "FIND IT!" : "REVERSE!";
    }
    if (phrase.kind === "drop") {
      if (view.localBeat < 3) return "TUNE!";
      if (view.localBeat < 5) return "LISTEN";
      if (view.localBeat < 7) {
        return `REPEAT ${Math.min(view.patchResults.length + 1, 2)}/2`;
      }
      if (view.localBeat < 11) return "LEVEL!";
      if (view.pttHeld && view.localBeat < pttStartBeat) return "ARMED";
      if (view.localBeat < pttStartBeat) return "PTT READY";
      if (view.localBeat < pttReleaseCueBeat) return "HOLD!";
      if (view.localBeat < pttReleasePromptBeat) return "GET READY";
      return "RELEASE!";
    }
    return phrase.command;
  }

  function currentTarget() {
    if (!phrase) return 8;
    if (
      phrase.kind === "deadzone" &&
      view.localBeat >= deadzoneSwitchBeat
    ) {
      return phrase.target2 ?? 8;
    }
    return phrase.target ?? 8;
  }

  const cueIndex =
    phrase?.cueBeats?.reduce(
      (current, beat, index) =>
        view.localBeat >= beat && view.localBeat < beat + 0.58
          ? index
          : current,
      -1,
    ) ?? -1;

  const padResponseStep = view.patchResults.length;
  const padTargetBeat = phrase?.actBeats?.[padResponseStep];
  const padTimingDeltaMs =
    padTargetBeat === undefined
      ? null
      : (padTargetBeat - view.localBeat) * BEAT_MS;
  const padTimingHint =
    padTimingDeltaMs === null
      ? "PATTERN COMPLETE"
      : padTimingDeltaMs > PAD_APPROACH_MS
        ? "MEMORIZE · WAIT FOR THE FRAME"
        : Math.abs(padTimingDeltaMs) <= PAD_TIMING_WINDOWS_MS[0]
          ? `HIT NOW · STEP ${padResponseStep + 1}`
          : padTimingDeltaMs < -PAD_TIMING_WINDOWS_MS[2]
            ? "BEAT MISSED · RESYNCING"
            : padTimingDeltaMs < 0
              ? `LATE WINDOW · STEP ${padResponseStep + 1}`
              : `FRAME CLOSING · STEP ${padResponseStep + 1}`;

  const showPatch =
    phrase?.kind === "patch" ||
    phrase?.kind === "riff" ||
    (phrase?.kind === "drop" && view.localBeat >= 3 && view.localBeat < 7);
  const showLevel =
    phrase?.kind === "level" ||
    phrase?.kind === "storm" ||
    (phrase?.kind === "drop" && view.localBeat >= 7 && view.localBeat < 11);
  const showTransmit =
    phrase?.kind === "transmit" ||
    (phrase?.kind === "drop" && view.localBeat >= 11);
  const showTune =
    phrase?.kind === "tune" ||
    phrase?.kind === "deadzone" ||
    (phrase?.kind === "drop" && view.localBeat < 3);
  const pttState:
    | "ready"
    | "armed"
    | "holding"
    | "release"
    | "released"
    | "failed" =
    view.pttHeld
      ? view.localBeat < pttStartBeat
        ? "armed"
        : view.localBeat >= pttReleasePromptBeat
          ? "release"
          : "holding"
      : view.pttQuality !== null
        ? view.pttQuality >= 0.5
          ? "released"
          : "failed"
        : "ready";
  const currentDropStep =
    view.localBeat < 3 ? 0 : view.localBeat < 7 ? 1 : view.localBeat < 11 ? 2 : 3;
  const currentCommand = activeCommand();

  return (
    <main className="app-stage">
      <div className="device-wrap">
        <section
          className={`game-shell screen-${screen} signal-${broadcast.rarity}`}
          aria-live="polite"
        >
          <div className="paper-grain" />

          {screen === "title" && (
            <div className="title-screen">
              <Image
                className="key-art"
                src="/assets/key-art.webp"
                alt=""
                fill
                unoptimized
                priority
                sizes="240px"
              />
              <div className="title-shade" />
              <header className="title-header">
                <span>{signalCode}</span>
                <span>🥕 {profile.carrots}</span>
              </header>
              <div className="title-lockup">
                <h1>
                  NO
                  <br />
                  DEAD
                  <br />
                  AIR!
                </h1>
                <p>{status}</p>
              </div>
              <div className="station-strip">
                <span>STATION {String(stationLevel).padStart(2, "0")}</span>
                <i>
                  <b style={{ width: `${(stationProgress / 25) * 100}%` }} />
                </i>
                <span>PB {String(todayPB).padStart(5, "0")}</span>
              </div>
              <div className={`title-launches ${dailyRuns > 0 ? "has-after" : ""}`}>
                <button
                  className="primary-button"
                  onClick={() => requestRun("daily")}
                  disabled={!profileReady || !dayKey}
                >
                  <span className="play-triangle">▶</span>
                  {profileReady && dayKey ? "DAILY CHART" : "TUNING…"}
                </button>
                {dailyRuns > 0 && (
                  <button
                    className="primary-button secondary-button"
                    onClick={() => requestRun("afterHours")}
                    disabled={!profileReady || !dayKey}
                  >
                    AFTER HOURS
                  </button>
                )}
              </div>
              <footer className="title-footer">
                <span>
                  {broadcast.rarity === "common" || signalDiscovered
                    ? broadcast.name
                    : "✦ UNKNOWN CARRIER"}
                </span>
                <span>NEXT {clock}</span>
                <span>PTT / TAP</span>
              </footer>
            </div>
          )}

          {screen === "soundcheck" && (
            <div className="soundcheck">
              <header>
                <span>SOUNDCHECK</span>
                <span>{tutorialStep + 1}/4</span>
              </header>
              <div className="soundcheck-character">
                <div className="radio-mini">
                  <i />
                  <b>{tutorialStep === 3 ? "◡" : "•ᴗ•"}</b>
                </div>
                <div>
                  <strong>SQUELCH</strong>
                  <small>LET&apos;S MAKE SOME NOISE.</small>
                </div>
              </div>

              {tutorialStep === 0 && (
                <div className="lesson lesson-wheel">
                  <div className="lesson-dial">↻</div>
                  <h2>TURN THE WHEEL</h2>
                  <p>FIND THE GLOW</p>
                  <div className="desktop-nudges">
                    <button onClick={() => handleWheel(-1)}>▲</button>
                    <button onClick={() => handleWheel(1)}>▼</button>
                  </div>
                </div>
              )}
              {tutorialStep === 1 && (
                <div className="lesson lesson-patch">
                  <PatchPads
                    active={-1}
                    onPad={handlePad}
                    demoTiming
                    compact
                  />
                  <h2>PATCH</h2>
                  <p>FRAME CLOSES = TAP</p>
                </div>
              )}
              {tutorialStep === 2 && (
                <div className="lesson lesson-level">
                  <LevelMeter
                    value={tilt}
                    target={0.3}
                    onManualChange={applyManualTilt}
                    compact
                  />
                  <h2>LEVEL</h2>
                  <p>ROLL LEFT / RIGHT</p>
                  <small className="tilt-status">{tiltStatus}</small>
                  <div className="desktop-nudges">
                    <button
                      onPointerDown={() => applyManualTilt(-0.35)}
                      aria-label="Move level left"
                    >
                      ◀
                    </button>
                    <button
                      onPointerDown={() => applyManualTilt(0.35)}
                      aria-label="Move level right"
                    >
                      ▶
                    </button>
                  </div>
                </div>
              )}
              {tutorialStep === 3 && (
                <div className="lesson lesson-transmit">
                  <TransmitKey
                    held={tutorialPTTHeld}
                    state={tutorialPTTHeld ? "holding" : "ready"}
                    onDown={handlePTTDown}
                    onUp={handlePTTUp}
                    onCancel={handlePTTCancel}
                    compact
                  />
                  <h2>TRANSMIT</h2>
                  <p>HOLD PTT · RELEASE</p>
                </div>
              )}
            </div>
          )}

          {screen === "play" && (
            <div className="play-screen">
              <header className="hud">
                <span>{signalCode}</span>
                <strong>{String(view.score).padStart(5, "0")}</strong>
                <span>CHAIN {view.chain}</span>
              </header>
              <div className="broadcast-panel">
                <div className={`squelch-face mix-${view.mix}`}>
                  <i />
                  <b>
                    {inVerdict && (view.verdictValue ?? 0) < 0.5
                      ? "×﹏×"
                      : view.actionTone === "perfect" ||
                          view.actionTone === "great"
                        ? "^ᴗ^"
                        : view.pttHeld
                          ? "•o•"
                          : "•ᴗ•"}
                  </b>
                </div>
                <div className="command-stack">
                  <small>
                    {view.surprise ||
                      (view.phaseIndex >= 0
                        ? runMode === "afterHours"
                          ? `AFTER HOURS · ${view.phaseIndex + 1}/8`
                          : `DAILY CHART · ${view.phaseIndex + 1}/8`
                        : "GOING LIVE")}
                  </small>
                  <h2 className={currentCommand.length > 11 ? "command-long" : undefined}>
                    {currentCommand}
                  </h2>
                  <span>
                    {!tiltCalibrated && showLevel
                      ? tiltStatus
                      : inVerdict
                        ? view.verdictNote
                        : view.actionFeedback ||
                          (showPatch ? padTimingHint : view.feedback) ||
                          broadcast.frequency}
                  </span>
                </div>
              </div>

              <div
                className={`control-stage ${phrase?.kind === "drop" ? "with-roadmap" : ""}`}
              >
                {countIn && (
                  <div className="count-in" key={countIn}>
                    <strong>{countIn}</strong>
                    <span>{tiltCalibrated ? "STAND BY" : tiltStatus}</span>
                  </div>
                )}

                {!countIn && phrase?.kind === "drop" && (
                  <div className="drop-roadmap" aria-label="Live drop progress">
                    {["TUNE", "PATCH", "LEVEL", "PTT"].map((label, index) => (
                      <span
                        key={label}
                        className={`${index === currentDropStep && !inVerdict ? "current" : ""} ${view.stepResults[index] ? `tone-${view.stepResults[index]}` : ""}`}
                      >
                        <i>{view.stepResults[index] ? (view.stepResults[index] === "miss" ? "×" : "✓") : index + 1}</i>
                        {label}
                      </span>
                    ))}
                  </div>
                )}

                {!countIn && inVerdict && view.verdictValue !== null && (
                  <div className={`round-verdict tone-${valueTone(view.verdictValue)}`}>
                    <small>ROUND {view.phaseIndex + 1} COMPLETE</small>
                    <strong>{valueLabel(view.verdictValue)}</strong>
                    <b>+{view.verdictPoints}</b>
                    <span>{view.verdictNote}</span>
                    <em>
                      {view.chain > 0 ? `CHAIN ${view.chain}` : "REBUILD THE CHAIN"}
                    </em>
                  </div>
                )}

                {!countIn && !inVerdict && showTune && phrase && (
                  <TuneDial
                    value={view.tune}
                    target={currentTarget()}
                    onStep={handleWheel}
                    locked={view.tune === currentTarget()}
                    results={
                      phrase.kind === "deadzone" ? view.stepResults : []
                    }
                    showLocks={phrase.kind === "deadzone"}
                  />
                )}

                {!countIn && !inVerdict && showPatch && phrase && (
                  <PatchPads
                    active={
                      cueIndex >= 0 ? phrase.pattern?.[cueIndex] ?? -1 : -1
                    }
                    onPad={handlePad}
                    results={view.patchResults}
                    steps={phrase.pattern?.length ?? 0}
                    pressed={view.pressedPad}
                    timingDeltaMs={padTimingDeltaMs}
                  />
                )}

                {!countIn && !inVerdict && showLevel && phrase && (
                  <LevelMeter
                    value={tilt}
                    target={levelTarget}
                    onManualChange={applyManualTilt}
                    locked={levelError <= 0.13}
                    close={levelError > 0.13 && levelError <= 0.22}
                  />
                )}

                {!countIn && !inVerdict && showTransmit && (
                  <TransmitKey
                    held={view.pttHeld}
                    state={pttState}
                    charge={
                      view.pttHeld && view.pttStartBeat !== null
                        ? clamp(
                            (view.localBeat -
                              Math.max(view.pttStartBeat, pttStartBeat)) /
                              Math.max(
                                0.25,
                                pttTargetBeat -
                                  Math.max(view.pttStartBeat, pttStartBeat),
                              ),
                            0,
                            1,
                          )
                        : 0
                    }
                    onDown={handlePTTDown}
                    onUp={handlePTTUp}
                    onCancel={handlePTTCancel}
                  />
                )}

              </div>

              <div className="mix-strip">
                {Array.from({ length: 8 }, (_, index) => {
                  const resultValue = view.phraseValues[index];
                  return (
                    <i
                      key={index}
                      className={
                        resultValue !== undefined
                          ? `done tone-${valueTone(resultValue)}`
                          : index === view.phaseIndex
                            ? "current"
                            : ""
                      }
                    />
                  );
                })}
              </div>
              <footer className="play-footer">
                <span>
                  {phrase?.kind === "tune" || phrase?.kind === "deadzone"
                    ? "WHEEL"
                    : showPatch
                      ? "TOUCH"
                      : showLevel
                        ? tiltInputMode === "r1"
                          ? "TILT · R1"
                          : tiltInputMode === "phone"
                            ? "TILT · PHONE"
                            : "DRAG FADER"
                        : "PTT HOLD / RELEASE"}
                </span>
                <span>
                  {Math.max(0, Math.ceil((runBeats - Math.max(0, view.globalBeat)) * BEAT_SECONDS))}s
                </span>
                <span>{BPM} BPM</span>
              </footer>
            </div>
          )}

          {screen === "result" && (
            <div className={`result-screen panel-${resultPanel}`}>
              <Image
                className="result-art"
                src="/assets/key-art.webp"
                alt=""
                fill
                unoptimized
                sizes="240px"
              />
              <div className="result-shade" />
              {resultPanel === "score" ? (
                <>
                  <header>
                    <span>TRANSMISSION COMPLETE</span>
                    <span>{signalCode}</span>
                  </header>
                  <div className="result-rank">
                    <strong>{result.rank}</strong>
                    <div>
                      <small>
                        {result.newPB
                          ? result.ranked
                            ? "NEW DAILY PB"
                            : "NEW AFTER HOURS PB"
                          : result.ranked
                            ? "DAILY SCORE"
                            : "AFTER HOURS SCORE"}
                      </small>
                      <b>{String(result.score).padStart(5, "0")}</b>
                    </div>
                    <span className="result-host-portrait" aria-hidden="true">
                      <Image
                        src="/assets/host-signal-portrait-v1.webp"
                        alt=""
                        fill
                        unoptimized
                        sizes="62px"
                      />
                    </span>
                  </div>
                  <p className="result-status">{status}</p>
                  <div className="result-rewards">
                    <span>+{result.carrots} 🥕</span>
                    {result.gold > 0 && <span>+1 GOLD</span>}
                    <span>MAX {result.maxChain}</span>
                    <span>STREAK {profile.streak}</span>
                  </div>
                  <div className="improve-tape">
                    <small>NEXT FIX</small>
                    <strong>{result.improvement}</strong>
                  </div>
                  <button
                    type="button"
                    className={`night-dial-offer ${radioIsLive ? "is-live" : ""}`}
                    onClick={openNightDial}
                  >
                    <span className="night-dial-led" />
                    <span>
                      <small>NIGHT DIAL · LIVE HANDOFF</small>
                      <strong>{currentRadioStation.name}</strong>
                      <em>
                        {currentRadioStation.city} {radioLocalTime} · {radioMood}
                      </em>
                    </span>
                    <b>
                      {radioOfferAction}<br />
                      {radioOfferState}
                    </b>
                  </button>
                  <div className="result-actions">
                    <button
                      className="primary-button result-button secondary-button"
                      onClick={() => requestRun("daily")}
                    >
                      ↻ DAILY
                    </button>
                    <button
                      className="primary-button result-button"
                      onClick={() => requestRun("afterHours")}
                    >
                      AFTER HOURS · {afterHoursRuns + 2}
                    </button>
                  </div>
                  <footer>
                    <span>{weeklySignals}/7 PASSPORT</span>
                    <span>NEXT SIGNAL {clock}</span>
                  </footer>
                </>
              ) : (
                <>
                  <header className="radio-header">
                    <span>NIGHT DIAL · WORLD RELAY</span>
                    <span className={radioIsLive ? "live" : ""}>
                      {radioHeaderState}
                    </span>
                  </header>
                  <section
                    className={`night-tuner state-${radioVisualState}`}
                    aria-label={`${currentRadioStation.name} radio · ${radioHeaderState}`}
                  >
                    <div className="tuner-meta">
                      <span>PRESET {radioIndex + 1}/{radioLineup.length}</span>
                      <span>
                        {currentRadioStation.city}, {currentRadioStation.country} · {radioLocalTime}
                      </span>
                    </div>
                    <div className="tuner-call">{currentRadioStation.callSign}</div>
                    <h2>{currentRadioStation.name}</h2>
                    <div className="tuner-program">
                      {radioNowPlaying || "LIVE SIGNAL · HUMAN-CURATED RADIO"}
                    </div>
                    <div className="tuner-reason">{radioMatchReason}</div>
                  </section>
                  <section
                    className={`radio-studio state-${radioVisualState} ${radioIsLive ? "is-working" : ""}`}
                    aria-label={
                      radioIsLive
                        ? "Squelch and Patch operating the live Night Dial relay"
                        : "The Night Crew preparing the radio relay"
                    }
                  >
                      <span className="studio-character studio-squelch" aria-hidden="true">
                        <Image
                          src="/assets/squelch-studio-v1.png"
                          alt=""
                          width={61}
                          height={79}
                          unoptimized
                        />
                      </span>
                      <span className="studio-console">
                        <small>{radioIsLive ? "NIGHT CREW // LIVE" : "WORLD RELAY // STANDBY"}</small>
                        <i className="studio-meters" aria-hidden="true">
                          <b />
                          <b />
                          <b />
                        </i>
                        <strong>{radioCrewTitle}</strong>
                        <em>{radioCrewStatus}</em>
                      </span>
                      <span className="studio-character studio-patch" aria-hidden="true">
                        <Image
                          src="/assets/patch-studio-v1.png"
                          alt=""
                          width={55}
                          height={68}
                          unoptimized
                        />
                      </span>
                  </section>
                  <p className="radio-message" aria-live="polite">
                    {radioDisplayMessage}
                  </p>
                  <div className="radio-controls">
                    <button
                      type="button"
                      aria-label="Previous station"
                      onClick={() => scanRadio(-1)}
                    >
                      ◀
                    </button>
                    <button
                      type="button"
                      className="radio-live-button"
                      onClick={toggleRadio}
                      aria-pressed={radioIsLive}
                      aria-label={`${radioActionLabel}: ${currentRadioStation.name}`}
                    >
                      <span>{radioIsLive ? "■" : "▶"}</span>
                      {radioActionLabel}
                    </button>
                    <button
                      type="button"
                      aria-label="Next station"
                      onClick={() => scanRadio(1)}
                    >
                      ▶
                    </button>
                  </div>
                  <span className="radio-announcer" aria-live="polite">
                    Preset {radioIndex + 1}. {currentRadioStation.name}. {currentRadioStation.city}.
                  </span>
                  <div className="radio-result-rail">
                    <button type="button" onClick={() => requestRun(runMode)}>
                      ↻ RUN AGAIN
                    </button>
                    <button type="button" onClick={() => selectResultPanel("score")}>
                      SCORE {result.rank} · {String(result.score).padStart(5, "0")}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

function TuneDial({
  value,
  target,
  onStep,
  locked = false,
  results = [],
  showLocks = false,
}: {
  value: number;
  target: number;
  onStep: (direction: number) => void;
  locked?: boolean;
  results?: FeedbackTone[];
  showLocks?: boolean;
}) {
  const angle = -132 + (value / 16) * 264;
  const targetAngle = -132 + (target / 16) * 264;
  const frequency = (88.1 + value * 0.7).toFixed(1);
  return (
    <div className={`tune-control ${locked ? "locked" : ""}`}>
      {showLocks && (
        <div className="lock-rail" aria-label="Lock progress">
          {[0, 1].map((index) => (
            <i
              key={index}
              className={results[index] ? `tone-${results[index]}` : ""}
            >
              {results[index]
                ? results[index] === "miss"
                  ? "×"
                  : "✓"
                : index + 1}
            </i>
          ))}
        </div>
      )}
      <div className="frequency-readout">
        {locked ? "LOCKED" : frequency}
      </div>
      <div className="dial-bed">
        <i
          className="target-notch"
          style={{ transform: `rotate(${targetAngle}deg)` }}
        />
        <button
          className="dial"
          style={{ transform: `rotate(${angle}deg)` }}
          aria-label="Turn tuning dial"
          onClick={() => onStep(1)}
        >
          <b />
        </button>
      </div>
      <div className="dial-nudges">
        <button onClick={() => onStep(-1)}>◀</button>
        <span>TARGET {String(target).padStart(2, "0")}</span>
        <button onClick={() => onStep(1)}>▶</button>
      </div>
    </div>
  );
}

function PatchPads({
  active,
  onPad,
  results = [],
  steps = 0,
  pressed = null,
  timingDeltaMs = null,
  demoTiming = false,
  compact = false,
}: {
  active: number;
  onPad: (index: number, eventTimeStamp?: number) => void;
  results?: FeedbackTone[];
  steps?: number;
  pressed?: number | null;
  timingDeltaMs?: number | null;
  demoTiming?: boolean;
  compact?: boolean;
}) {
  const timingVisible =
    demoTiming ||
    (timingDeltaMs !== null &&
      timingDeltaMs <= PAD_APPROACH_MS &&
      timingDeltaMs >= -PAD_TIMING_WINDOWS_MS[2]);
  const timingDistance = Math.abs(timingDeltaMs ?? PAD_APPROACH_MS);
  const timingTone =
    timingDistance <= PAD_TIMING_WINDOWS_MS[0]
      ? "perfect"
      : timingDistance <= PAD_TIMING_WINDOWS_MS[1]
        ? "great"
        : "good";
  const timingScale =
    timingDeltaMs === null
      ? 1.85
      : 1 +
        clamp(timingDeltaMs / PAD_APPROACH_MS, 0, 1) * 0.85;
  return (
    <div className={`patch-control ${compact ? "compact" : ""}`}>
      {steps > 0 && (
        <div className="pattern-rail" aria-label="Pattern progress">
          {Array.from({ length: steps }, (_, index) => (
            <i
              key={index}
              className={`${results[index] ? `tone-${results[index]}` : ""} ${index === results.length ? "current" : ""}`}
            >
              {results[index] ? (results[index] === "miss" ? "×" : "✓") : index + 1}
            </i>
          ))}
        </div>
      )}
      {timingVisible && (
        <div
          className={`pad-gate tone-${timingTone} ${demoTiming ? "demo" : ""}`}
          style={{ transform: `scale(${timingScale})` }}
          aria-hidden="true"
        >
          <span>
            {demoTiming
              ? "HIT"
              : timingDistance <= PAD_TIMING_WINDOWS_MS[0]
                ? "NOW"
                : "CLOSE"}
          </span>
        </div>
      )}
      <div className="patch-grid">
        {["A", "B", "C", "D"].map((label, index) => (
          <button
            key={label}
            className={`${active === index ? "cue" : ""} ${pressed === index ? "pressed" : ""}`}
            onPointerDown={(event) => onPad(index, event.timeStamp)}
            aria-label={`Patch pad ${label}`}
          >
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function LevelMeter({
  value,
  target,
  onManualChange,
  locked = false,
  close = false,
  compact = false,
}: {
  value: number;
  target: number;
  onManualChange?: (value: number) => void;
  locked?: boolean;
  close?: boolean;
  compact?: boolean;
}) {
  const updateManual = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!onManualChange) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - bounds.left) / bounds.width;
    const nextValue = clamp(
      (ratio - 0.5) / 0.38,
      -1,
      1,
    );
    onManualChange(nextValue);
  };

  const handleKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!onManualChange) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      onManualChange(value - 0.1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      onManualChange(value + 0.1);
    }
  };

  return (
    <div className={`level-control ${locked ? "locked" : ""} ${close ? "close" : ""} ${compact ? "compact" : ""}`}>
      <div
        className={`level-scale ${onManualChange ? "manual" : ""}`}
        onPointerDown={(event) => {
          if (!onManualChange) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          updateManual(event);
        }}
        onPointerMove={(event) => {
          if (
            onManualChange &&
            event.currentTarget.hasPointerCapture(event.pointerId)
          ) {
            updateManual(event);
          }
        }}
        onKeyDown={handleKeyboard}
        role={onManualChange ? "slider" : undefined}
        aria-label={onManualChange ? "Level fader" : undefined}
        aria-valuemin={onManualChange ? -1 : undefined}
        aria-valuemax={onManualChange ? 1 : undefined}
        aria-valuenow={onManualChange ? Number(value.toFixed(2)) : undefined}
        tabIndex={onManualChange ? 0 : undefined}
      >
        <div
          className="target-band"
          style={{ left: `${50 + target * 38}%` }}
        />
        <div
          className="level-needle"
          style={{ left: `${50 + value * 38}%` }}
        >
          <i />
        </div>
        <div className="level-wave" />
      </div>
      <div className="level-readout">
        <span>−</span>
        <strong>{locked ? "LOCK ✓" : `${Math.round(value * 18)}°`}</strong>
        <span>+</span>
      </div>
    </div>
  );
}

function TransmitKey({
  held,
  charge = 0,
  state = "ready",
  onDown,
  onUp,
  onCancel,
  compact = false,
}: {
  held: boolean;
  charge?: number;
  state?:
    | "ready"
    | "armed"
    | "holding"
    | "release"
    | "released"
    | "failed";
  onDown: (eventTimeStamp?: number, source?: InputSource) => void;
  onUp: (eventTimeStamp?: number, source?: InputSource) => void;
  onCancel: () => void;
  compact?: boolean;
}) {
  return (
    <div
      className={`transmit-control state-${state} ${held ? "held" : ""} ${compact ? "compact" : ""}`}
    >
      <div className="charge-track">
        <i style={{ width: `${charge * 100}%` }} />
        <b />
      </div>
      <button
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          onDown(event.timeStamp, "pointer");
        }}
        onPointerUp={(event) => onUp(event.timeStamp, "pointer")}
        onPointerCancel={onCancel}
        onContextMenu={(event) => event.preventDefault()}
      >
        <span>TRANSMIT</span>
        <b>
          {state === "release"
            ? "RELEASE NOW"
            : state === "armed"
              ? "ARMED"
              : state === "holding"
                ? "KEEP HOLDING"
                : state === "released"
                  ? "SENT"
                  : state === "failed"
                    ? "NOT SENT"
                  : "PRESS + HOLD"}
        </b>
      </button>
    </div>
  );
}
