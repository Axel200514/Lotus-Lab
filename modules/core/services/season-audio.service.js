const SCORE_PATTERNS = {
  1: [293.66, 349.23, 220.0, 329.63, 293.66, 233.08, 220.0, 0],
  2: [293.66, 311.13, 277.18, 220.0, 207.65, 220.0, 155.56, 146.83],
  3: [146.83, 155.56, 0, 103.83, 0, 146.83, 110.0, 0],
  4: [293.66, 0, 220.0, 233.08, 174.61, 0, 164.81, 146.83]
};

const BASS_PATTERNS = {
  1: [73.42, 73.42, 73.42, 77.78],
  2: [73.42, 77.78, 73.42, 51.91],
  3: [36.71, 36.71, 51.91, 38.89],
  4: [73.42, 55.0, 58.27, 55.0]
};

const SCALE_CREEP = [293.66, 233.08, 220.0, 207.65, 155.56, 146.83, 110.0, 103.83];

const STAGE_CFG = {
  1: { cutoff: [190, 180], lvl: [0.08, 0.1], subFreq: 73.42, tensionFreq: [73.42, 4.36], detune: [6, 14], dur: 0.96, o1Type: "triangle", glide: 0.996, o2Mult: 2, flt0: [1280, -480], vol: 0.12, shaped: false, bDur: 0.56, bType: "triangle", bFlt: [210, 160], bVol: [0.09, 0.07], stepMin: 460, stepBase: [760, -220] },
  2: { cutoff: [230, 260], lvl: [0.17, 0.11], subFreq: 73.42, tensionFreq: 77.78, detune: [18, 20], dur: 0.72, o1Type: "sawtooth", glide: 0.982, o2Mult: 2, flt0: [980, 620], vol: [0.11, 0.06], shaped: true, bDur: 0.56, bType: "sawtooth", bFlt: [210, 160], bVol: [0.16, 0.08], stepMin: 320, stepBase: [580, -240] },
  3: { cutoff: 170, lvl: 0.24, subFreq: 36.71, tensionFreq: 51.91, detune: 28, dur: 1.55, o1Type: "triangle", glide: 0.982, o2Mult: 1.5, flt0: 620, vol: 0.14, shaped: true, bDur: 1.4, bType: "sawtooth", bFlt: 150, bVol: 0.24, stepMin: 1280, stepBase: 1280 },
  4: { cutoff: 190, lvl: 0.11, subFreq: 73.42, tensionFreq: 110.0, detune: 20, dur: 1.65, o1Type: "triangle", glide: 0.988, o2Mult: 2, flt0: 860, vol: 0.1, shaped: false, bDur: 1.4, bType: "triangle", bFlt: 170, bVol: 0.12, stepMin: 1380, stepBase: 1380 }
};

const TONE_CUES = {
  menu: { oscs: [["sawtooth", 73.42], ["sine", 103.83]], cutoff: 240, dur: 0.56, env: [["set", 0.001, 0], ["lin", 0.2, 0.05], ["exp", 0.001, 0.56]] },
  1: { oscs: [["triangle", 146.83], ["sine", 155.56]], cutoff: 420, dur: 0.85, env: [["set", 0.001, 0], ["lin", 0.13, 0.08], ["exp", 0.001, 0.85]] },
  2: { oscs: [["sawtooth", 146.83, 36.71, "exp", 0, 0.52], ["sine", 73.42]], cutoff: 320, dur: 0.56, env: [["set", 0.18, 0], ["exp", 0.001, 0.56]] },
  3: { oscs: [["sawtooth", 73.42], ["sawtooth", 77.78], ["sine", 103.83]], cutoff: 280, dur: 1.05, env: [["set", 0.001, 0], ["lin", 0.22, 0.14], ["exp", 0.001, 1.05]] },
  void: { oscs: [["sine", 36.71], ["sawtooth", 38.89], ["sine", 51.91]], cutoff: 160, dur: 0.5, env: [["set", 0.001, 0], ["lin", 0.28, 0.05], ["lin", 0.08, 0.17], ["lin", 0.32, 0.25], ["exp", 0.001, 0.5]] }
};

const CLICK_LEVELS = {
  1: { dur: 0.1, stride: 12, nf: 1350, nq: 2.6, np: 0.1, type: "square", f0: 311.13, f1: 103.83, vol: 0.11, shaped: false },
  2: { dur: 0.1, stride: 8, nf: 1350, nq: 2.6, np: 0.15, type: "square", f0: 293.66, f1: 103.83, vol: 0.11, shaped: true },
  3: { dur: 0.14, stride: 5, nf: 980, nq: 2.6, np: 0.24, type: "sawtooth", f0: 110, f1: 36.71, vol: 0.22, shaped: true },
  4: { dur: 0.18, stride: 12, nf: 620, nq: 4.2, np: 0.1, type: "triangle", f0: 220, f1: 73.42, vol: 0.14, shaped: true }
};

const STATIC_TIERS = {
  1: { dur: 0.86, peak: 0.28, stride: 14, gated: 11, nf0: 1800, nf1: 146.83, nq: 1.8, sub: [220, 146.83, 293.66], subVol: 0.2 },
  2: { dur: 0.98, peak: 0.34, stride: 10, gated: 11, nf0: 1800, nf1: 146.83, nq: 1.8, sub: [220, 146.83, 293.66], subVol: 0.2, fm: { steps: [980, 510, 1180], modF: 48, modD: 180, v0: 0.1, v1: 0.12 } },
  3: { dur: 1.2, peak: 0.42, stride: 6, gated: 9, nf0: 2900, nf1: 73.42, nq: 3.8, sub: [73.42, 103.83, 51.91], subVol: 0.34, fm: { steps: [1640, 620, 1920], modF: 95, modD: 420, v0: 0.18, v1: 0.22 } },
  4: { dur: 1.45, peak: 0.62, stride: 4, gated: 9, nf0: 3600, nf1: 73.42, nq: 4.8, sub: [73.42, 103.83, 51.91], subVol: 0.5, fm: { steps: [2280, 710, 2640], modF: 140, modD: 680, v0: 0.3, v1: 0.36 } }
};

const lerp = (v, w) => (Array.isArray(v) ? v[0] + v[1] * w : v);

let audioNode = null;
let masterBus = null;
let driveCurve = null;
let activeLoopStop = null;
let activeScore = null;
let clickLevel = 0;
let clickHookBound = false;
let lastClickAt = 0;

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    stopScore(0.05);
    stopNoticeLoop();
  });
}

function getDriveCurve() {
  if (driveCurve) return driveCurve;
  const n = 256;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = (i * 2) / n - 1;
    curve[i] = (67 * x * 20 * (Math.PI / 180)) / (Math.PI + 64 * Math.abs(x));
  }
  driveCurve = curve;
  return curve;
}

export function initAudio() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioNode) {
      audioNode = new Ctx();
      const comp = audioNode.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 16;
      comp.ratio.value = 10;
      comp.attack.value = 0.002;
      comp.release.value = 0.12;
      comp.connect(audioNode.destination);
      masterBus = comp;
    }
    if (audioNode.state === "suspended") audioNode.resume();
    return audioNode;
  } catch {
    return null;
  }
}

function withAudio(fn) {
  const ctx = initAudio();
  if (!ctx || !masterBus) return;
  try {
    fn(ctx);
  } catch {}
}

function makeShaper(ctx) {
  const s = ctx.createWaveShaper();
  s.curve = getDriveCurve();
  s.oversample = "2x";
  return s;
}

function onAudioReady(fn, extraEvents = []) {
  const events = ["pointerdown", "keydown", "touchstart", ...extraEvents];
  let done = false;
  let cancelled = false;

  const unbind = () => {
    for (const ev of events) window.removeEventListener(ev, tryUnlock, true);
  };

  const fire = (ctx) => {
    if (cancelled || done) return;
    done = true;
    unbind();
    fn(ctx);
  };

  const tryUnlock = () => {
    if (cancelled || done) return;
    const ctx = initAudio();
    if (!ctx) return;
    if (ctx.state === "running") {
      fire(ctx);
      return;
    }
    ctx.resume().then(() => {
      if (ctx.state === "running") fire(ctx);
    }).catch(() => {});
  };

  tryUnlock();
  if (!done) {
    for (const ev of events) window.addEventListener(ev, tryUnlock, true);
  }
  return () => {
    cancelled = true;
    unbind();
  };
}

function applyGainEnv(param, t, env) {
  for (const [mode, val, dt] of env) {
    if (mode === "set") param.setValueAtTime(val, t + dt);
    else if (mode === "lin") param.linearRampToValueAtTime(val, t + dt);
    else param.exponentialRampToValueAtTime(val, t + dt);
  }
}

function playNoise(ctx, dest, { dur, stride, f0, f1, q = 2.6, peak, gated = 0, env = null, shaper = false }) {
  const t = ctx.currentTime;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const ch = buf.getChannelData(0);
  let hold = 0;
  for (let i = 0; i < len; i += 1) {
    if (i % stride === 0) hold = Math.random() * 2 - 1;
    ch[i] = gated ? hold * (((i >> gated) % 3 === 0) ? 0.14 : 1) : hold;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.setValueAtTime(f0, t);
  if (f1) bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
  bp.Q.value = q;
  const g = ctx.createGain();
  if (env) {
    for (const [val, dt] of env) g.gain.setValueAtTime(val, t + dt);
  } else {
    g.gain.setValueAtTime(peak, t);
  }
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(bp);
  if (shaper) {
    const sh = makeShaper(ctx);
    bp.connect(sh);
    sh.connect(g);
  } else {
    bp.connect(g);
  }
  g.connect(dest);
  src.start(t);
  src.stop(t + dur + 0.005);
}

function playVoice(ctx, dest, { oscs, dur, tail = 0.01, filter = null, shaper = false, shaperAfter = false, env }) {
  const t = ctx.currentTime;
  const g = ctx.createGain();
  applyGainEnv(g.gain, t, env);
  g.connect(dest);

  let tailNode = g;
  if (shaper && shaperAfter) {
    const sh = makeShaper(ctx);
    sh.connect(tailNode);
    tailNode = sh;
  }
  if (filter) {
    const flt = ctx.createBiquadFilter();
    flt.type = filter.type || "lowpass";
    flt.frequency.setValueAtTime(filter.f0, t);
    if (filter.f1) flt.frequency.exponentialRampToValueAtTime(filter.f1, t + dur);
    if (filter.q) flt.Q.value = filter.q;
    flt.connect(tailNode);
    tailNode = flt;
  }
  if (shaper && !shaperAfter) {
    const sh = makeShaper(ctx);
    sh.connect(tailNode);
    tailNode = sh;
  }

  for (const [type, f0, f1, ramp, detune, fDur] of oscs) {
    const o = ctx.createOscillator();
    o.type = type;
    if (Array.isArray(f0)) {
      for (const [freq, dt] of f0) o.frequency.setValueAtTime(freq, t + dt);
    } else {
      o.frequency.setValueAtTime(f0, t);
    }
    if (f1) {
      const endT = t + (fDur || dur);
      if (ramp === "lin") o.frequency.linearRampToValueAtTime(f1, endT);
      else o.frequency.exponentialRampToValueAtTime(f1, endT);
    }
    if (detune) o.detune.setValueAtTime(detune, t);
    o.connect(tailNode);
    o.start(t);
    o.stop(t + dur + tail);
  }
}

function playFmBurst(ctx, dest, { dur, carType, modType, carSteps, carEnd, modFreq, modDepth, gainEnv, shaped = false }) {
  const t = ctx.currentTime;
  const car = ctx.createOscillator();
  const mod = ctx.createOscillator();
  const modGain = ctx.createGain();
  const g = ctx.createGain();
  car.type = carType;
  mod.type = modType;
  for (const [freq, dt] of carSteps) car.frequency.setValueAtTime(freq, t + dt);
  car.frequency.exponentialRampToValueAtTime(carEnd, t + dur);
  mod.frequency.setValueAtTime(modFreq, t);
  modGain.gain.setValueAtTime(modDepth, t);
  applyGainEnv(g.gain, t, gainEnv);
  mod.connect(modGain);
  modGain.connect(car.frequency);
  if (shaped) {
    const sh = makeShaper(ctx);
    car.connect(sh);
    sh.connect(g);
  } else {
    car.connect(g);
  }
  g.connect(dest);
  car.start(t);
  mod.start(t);
  car.stop(t + dur + 0.01);
  mod.stop(t + dur + 0.01);
}

function createDrone(ctx, dest, { specs, cutoff, gainVal, rampSec }) {
  const t = ctx.currentTime;
  const shaper = makeShaper(ctx);
  const flt = ctx.createBiquadFilter();
  flt.type = "lowpass";
  if (cutoff) flt.frequency.setValueAtTime(cutoff, t);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.001, t);
  if (gainVal) gain.gain.linearRampToValueAtTime(gainVal, t + (rampSec || 0.25));
  shaper.connect(flt);
  flt.connect(gain);
  gain.connect(dest);

  const oscs = specs.map(([type, freq, bypassShaper]) => {
    const o = ctx.createOscillator();
    o.type = type;
    if (freq) o.frequency.setValueAtTime(freq, t);
    o.connect(bypassShaper ? flt : shaper);
    return o;
  });

  return {
    flt,
    gain,
    oscs,
    start() {
      const now = ctx.currentTime;
      for (const o of oscs) o.start(now);
    },
    stop(fadeSec = 0.14) {
      const end = ctx.currentTime;
      gain.gain.cancelScheduledValues(end);
      gain.gain.setValueAtTime(Math.max(0.001, gain.gain.value), end);
      gain.gain.exponentialRampToValueAtTime(0.001, end + Math.max(0.02, fadeSec));
      const stopAt = end + Math.max(0.04, fadeSec + 0.02);
      for (const o of oscs) {
        try { o.stop(stopAt); } catch {}
      }
    }
  };
}

export function stopScore(fadeSec = 0.18) {
  if (activeScore) {
    activeScore.stop(fadeSec);
    activeScore = null;
  }
}

export function startScore(initialStage = 1) {
  if (activeScore && !activeScore.stopped) {
    activeScore.setStage(initialStage);
    return activeScore;
  }
  stopScore(0.1);

  let stopped = false;
  let started = false;
  let stage = initialStage;
  let weight = 0;
  let stepTimer = null;
  let stepIndex = 0;
  let bus = null;
  let drone = null;

  const updatePad = (ctx) => {
    if (!ctx || !drone) return;
    const cfg = STAGE_CFG[stage] || STAGE_CFG[1];
    const t = ctx.currentTime;
    drone.flt.frequency.setTargetAtTime(lerp(cfg.cutoff, weight), t, 0.22);
    drone.gain.gain.setTargetAtTime(lerp(cfg.lvl, weight), t, 0.22);
    drone.oscs[0].frequency.setTargetAtTime(73.42, t, 0.25);
    drone.oscs[1].frequency.setTargetAtTime(lerp(cfg.tensionFreq, weight), t, 0.25);
    drone.oscs[2].frequency.setTargetAtTime(cfg.subFreq, t, 0.25);
  };

  const playStep = (ctx) => {
    if (stopped || ctx.state !== "running" || !bus) return;
    const cfg = STAGE_CFG[stage] || STAGE_CFG[1];
    const motif = SCORE_PATTERNS[stage] || SCORE_PATTERNS[1];
    const bassLine = BASS_PATTERNS[stage] || BASS_PATTERNS[1];
    const rawFreq = motif[stepIndex % motif.length];
    const bassFreq = bassLine[Math.floor(stepIndex / 2) % bassLine.length];
    const idx = stepIndex;
    stepIndex += 1;

    try {
      if (rawFreq > 0) {
        const freq = rawFreq * (stage === 1 && weight > 0.62 ? 0.5 : 1);
        const detune = (Math.random() - 0.5) * lerp(cfg.detune, weight);
        playVoice(ctx, bus, {
          oscs: [
            [cfg.o1Type, freq, freq * cfg.glide, "lin", detune],
            ["sine", freq * cfg.o2Mult, 0, null, -detune]
          ],
          dur: cfg.dur,
          tail: 0.04,
          filter: { type: "lowpass", f0: lerp(cfg.flt0, weight), f1: 220 },
          shaper: cfg.shaped,
          shaperAfter: true,
          env: [["set", 0.001, 0], ["lin", lerp(cfg.vol, weight), 0.03], ["exp", 0.001, cfg.dur]]
        });
      }

      if (idx % 2 === 0 && (stage >= 2 || weight > 0.25)) {
        playVoice(ctx, bus, {
          oscs: [[cfg.bType, bassFreq]],
          dur: cfg.bDur,
          tail: 0.04,
          filter: { type: "lowpass", f0: lerp(cfg.bFlt, weight) },
          env: [["set", 0.001, 0], ["lin", lerp(cfg.bVol, weight), 0.04], ["exp", 0.001, cfg.bDur]]
        });
      }
    } catch {}

    stepTimer = setTimeout(() => playStep(ctx), Math.max(cfg.stepMin, lerp(cfg.stepBase, weight)));
  };

  const cancelUnlock = onAudioReady((ctx) => {
    if (stopped || started || !masterBus) return;
    started = true;
    try {
      const t = ctx.currentTime;
      bus = ctx.createGain();
      bus.gain.setValueAtTime(0.001, t);
      bus.gain.linearRampToValueAtTime(0.52, t + 0.45);
      bus.connect(masterBus);

      drone = createDrone(ctx, bus, {
        specs: [["sawtooth", 0, false], ["triangle", 0, false], ["sine", 0, true]]
      });
      updatePad(ctx);
      drone.start();
      playStep(ctx);
    } catch {}
  }, ["wheel"]);

  const stop = (fadeSec = 0.18) => {
    if (stopped) return;
    stopped = true;
    clearTimeout(stepTimer);
    cancelUnlock();
    try {
      if (bus && audioNode) {
        const end = audioNode.currentTime;
        bus.gain.cancelScheduledValues(end);
        bus.gain.setValueAtTime(Math.max(0.001, bus.gain.value), end);
        bus.gain.exponentialRampToValueAtTime(0.001, end + Math.max(0.02, fadeSec));
      }
      drone?.stop(fadeSec);
    } catch {}
  };

  const controller = {
    get stopped() {
      return stopped;
    },
    setStage(nextStage) {
      stage = nextStage;
      if (started && audioNode) updatePad(audioNode);
    },
    setWeight(nextWeight) {
      weight = Math.max(0, Math.min(1, nextWeight));
      if (started && audioNode) updatePad(audioNode);
    },
    stop
  };
  activeScore = controller;
  return controller;
}

export function emitCorruptClick(level = 1) {
  const nowMs = Date.now();
  if (nowMs - lastClickAt < 110) return;
  lastClickAt = nowMs;
  const c = CLICK_LEVELS[level] || CLICK_LEVELS[1];
  withAudio((ctx) => {
    playNoise(ctx, masterBus, { dur: 0.06, stride: c.stride, f0: c.nf, q: c.nq, peak: c.np });
    playVoice(ctx, masterBus, {
      oscs: [[c.type, c.f0, c.f1, "exp", (Math.random() - 0.5) * 45]],
      dur: c.dur,
      shaper: c.shaped,
      env: [["set", c.vol, 0], ["exp", 0.001, c.dur]]
    });
  });
}

export function setClickLevel(level) {
  clickLevel = level;
  if (level > 0 && !clickHookBound) {
    clickHookBound = true;
    document.addEventListener("pointerdown", () => {
      if (clickLevel > 0) emitCorruptClick(clickLevel);
    }, true);
  }
}

export function armAmbientScore(level) {
  setClickLevel(level);
  if (level === 3) startScore(3);
  else if (level === 2) startScore(2);
  else stopScore();
}

function playCuePreset(key) {
  const preset = TONE_CUES[key] || TONE_CUES[3];
  withAudio((ctx) => {
    playVoice(ctx, masterBus, {
      oscs: preset.oscs,
      dur: preset.dur,
      tail: 0.03,
      filter: { type: "lowpass", f0: preset.cutoff },
      shaper: true,
      env: preset.env
    });
  });
}

export const emitMenuCue = () => playCuePreset("menu");
export const emitCue = (mode) => playCuePreset(mode === 1 || mode === 2 ? mode : 3);
export const emitVoidHum = () => playCuePreset("void");

export function emitScrollCreep(ratio) {
  withAudio((ctx) => {
    playNoise(ctx, masterBus, { dur: 0.055, stride: 10, f0: 1400 + ratio * 900, q: 2.4, peak: 0.09 + ratio * 0.05 });
    const base = SCALE_CREEP[Math.min(SCALE_CREEP.length - 1, Math.floor(ratio * SCALE_CREEP.length))] * 2;
    playVoice(ctx, masterBus, {
      oscs: [["sawtooth", base, base * 0.48, "exp", 0, 0.14]],
      dur: 0.15,
      filter: { type: "bandpass", f0: 980 - ratio * 320, q: 1.6 },
      env: [["set", 0.09 + ratio * 0.05, 0], ["exp", 0.001, 0.15]]
    });
  });
}

export function emitPulse(ratio) {
  withAudio((ctx) => {
    playNoise(ctx, masterBus, { dur: 0.075, stride: 6, f0: 1750 + ratio * 1200, q: 2.8, peak: 0.14 + ratio * 0.07 });
    const f = SCALE_CREEP[Math.floor(Math.random() * SCALE_CREEP.length)] * (ratio > 0.4 ? 2.5 : 1.5);
    playFmBurst(ctx, masterBus, {
      dur: 0.15,
      carType: Math.random() > 0.4 ? "sawtooth" : "square",
      modType: "square",
      carSteps: [[f, 0]],
      carEnd: Math.max(48, f * 0.24),
      modFreq: 48 + ratio * 150,
      modDepth: 160 + ratio * 320,
      gainEnv: [["set", 0.14 + ratio * 0.07, 0], ["exp", 0.001, 0.15]],
      shaped: true
    });
  });
}

export function emitStatic(tier = 1) {
  const cfg = STATIC_TIERS[tier] || STATIC_TIERS[1];
  withAudio((ctx) => {
    playNoise(ctx, masterBus, {
      dur: cfg.dur,
      stride: cfg.stride,
      gated: cfg.gated,
      f0: cfg.nf0,
      f1: cfg.nf1,
      q: cfg.nq,
      shaper: true,
      env: [[cfg.peak, 0], [0.08, 0.13], [cfg.peak + 0.08, 0.22], [0.06, 0.42], [cfg.peak + 0.06, 0.54]]
    });

    playVoice(ctx, masterBus, {
      oscs: [["sawtooth", [[cfg.sub[0], 0], [cfg.sub[1], 0.16], [cfg.sub[2], 0.34]], 22, "exp"]],
      dur: cfg.dur,
      tail: 0,
      shaper: true,
      env: [["set", cfg.subVol, 0], ["exp", 0.001, cfg.dur]]
    });

    if (cfg.fm) {
      playFmBurst(ctx, masterBus, {
        dur: cfg.dur,
        carType: "square",
        modType: "sawtooth",
        carSteps: [[cfg.fm.steps[0], 0], [cfg.fm.steps[1], 0.16], [cfg.fm.steps[2], 0.34]],
        carEnd: 73.42,
        modFreq: cfg.fm.modF,
        modDepth: cfg.fm.modD,
        gainEnv: [["set", cfg.fm.v0, 0], ["set", 0.04, 0.22], ["set", cfg.fm.v1, 0.36], ["exp", 0.001, cfg.dur]]
      });
    }
  });
}

export function stopNoticeLoop() {
  if (typeof activeLoopStop === "function") {
    activeLoopStop();
    activeLoopStop = null;
  }
}

export function startNoticeLoop() {
  stopScore(0.12);
  stopNoticeLoop();
  let stopped = false;
  let burstTimer = null;
  let drone = null;

  const scheduleBurst = (ctx) => {
    if (stopped) return;
    burstTimer = setTimeout(() => {
      if (stopped || ctx.state !== "running") return;
      try {
        const dur = 0.09 + Math.random() * 0.22;
        const f0 = 320 + Math.random() * 2200;
        playNoise(ctx, masterBus, {
          dur,
          stride: 5 + Math.floor(Math.random() * 9),
          f0,
          f1: Math.max(120, f0 * 0.35),
          q: 4.5,
          peak: 0.22,
          shaper: true
        });

        if (Math.random() > 0.35) {
          const f = SCALE_CREEP[Math.floor(Math.random() * SCALE_CREEP.length)] * (Math.random() > 0.5 ? 2 : 1);
          playVoice(ctx, masterBus, {
            oscs: [[Math.random() > 0.5 ? "sawtooth" : "square", f, 36.71, "exp"]],
            dur,
            tail: 0,
            env: [["set", 0.11, 0], ["exp", 0.001, dur]]
          });
        }
      } catch {}
      scheduleBurst(ctx);
    }, 140 + Math.random() * 520);
  };

  const cancelUnlock = onAudioReady((ctx) => {
    if (stopped || !masterBus) return;
    try {
      drone = createDrone(ctx, masterBus, {
        specs: [["sawtooth", 36.71, false], ["sine", 73.42, false], ["triangle", 77.78, false]],
        cutoff: 220,
        gainVal: 0.2,
        rampSec: 0.25
      });
      drone.start();
      scheduleBurst(ctx);
    } catch {}
  }, ["pointermove"]);

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(burstTimer);
    cancelUnlock();
    try { drone?.stop(0.14); } catch {}
    drone = null;
  };

  activeLoopStop = cleanup;
  return cleanup;
}
