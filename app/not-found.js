(() => {
  const STATE_KEY = "lotus_season_rev";
  const ASSET_VERSION = "6.40";

  const COPY_1 = [
    [
      "Page not found?",
      "That wasn't a real crash. Go back home — and whatever you do, don't search for Surprise."
    ],
    [
      "Back here already?",
      "You know this isn't a real 404 anymore. Go back home before you trigger Surprise again."
    ],
    [
      "You remember this room.",
      "Same dead route. Same warning. Keep chasing Surprise and the lights won't come back on."
    ]
  ];

  const COPY_2 = [
    [
      "I told you not to do it.",
      "You really couldn't resist pressing it again, huh? Go back home... next time I won't save your stuff."
    ],
    [
      "Still not listening.",
      "You tore the feed apart twice now. Go back home — press it one more time and everything local gets wiped."
    ],
    [
      "You broke it. Again.",
      "No warning dialog next time. No scroll. Just static — and goodbye to your saved pins."
    ],
    [
      "One chance left.",
      "Even this 404 page is starting to fray. Leave Surprise alone when you go back."
    ]
  ];

  const COPY_3 = [
    [
      "IT'S DONE.",
      "Everything you saved just dissolved into static. Go back to Home and see what's left."
    ],
    [
      "PURGED AGAIN.",
      "You didn't stop the first time. You didn't stop the second. One more cycle and nothing comes back."
    ],
    [
      "FATAL ERROR.",
      "Three purges. The core is dead. Go back to Home — nothing there will answer you anymore."
    ]
  ];

  function loadFxStyles() {
    if (document.getElementById("season-fx-css")) return;
    const link = document.createElement("link");
    link.id = "season-fx-css";
    link.rel = "stylesheet";
    link.href = `/styles/seasons/season-fx.css?v=${ASSET_VERSION}`;
    document.head.appendChild(link);
  }

  function getTodayTag(now = new Date()) {
    return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  }

  function applyShift(el, text, cls) {
    if (!el) return;
    if (text !== null) el.textContent = text;
    el.dataset.text = el.textContent;
    if (cls) el.classList.add("fx-shift", cls);
  }

  function renderHighlighted(el, text, keyword = "Surprise") {
    if (!el) return;
    el.textContent = "";
    const parts = String(text || "").split(new RegExp(`(${keyword})`, "gi"));
    if (parts.length <= 1) {
      applyShift(el, text, "fx-shift-soft");
      return;
    }
    const frag = document.createDocumentFragment();
    for (const part of parts) {
      if (!part) continue;
      if (part.toLowerCase() === keyword.toLowerCase()) {
        const span = document.createElement("span");
        span.className = "fx-word-glitch fx-shift fx-shift-hard";
        span.textContent = part;
        span.dataset.text = part;
        frag.appendChild(span);
      } else {
        frag.appendChild(document.createTextNode(part));
      }
    }
    el.appendChild(frag);
  }

  function buildCurve(amount) {
    const n = 256;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      const x = (i * 2) / n - 1;
      curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  function playNoise(ctx, dur, stride, freq, q, peak) {
    const now = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let hold = 0;
    for (let i = 0; i < len; i += 1) {
      if (i % stride === 0) hold = Math.random() * 2 - 1;
      ch[i] = hold;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(freq, now);
    bp.Q.value = q;
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(peak, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(bp);
    bp.connect(sg);
    sg.connect(ctx.destination);
    src.start(now);
    src.stop(now + dur);
  }

  function onAudioReady(begin) {
    let active = false;
    let stopFn = null;
    let ctx = null;
    const events = ["pointerdown", "pointermove", "keydown"];

    const unbind = () => {
      for (const ev of events) {
        window.removeEventListener(ev, unlock);
      }
    };

    const fire = (node) => {
      if (active) return;
      active = true;
      unbind();
      stopFn = begin(node) || null;
    };

    const unlock = () => {
      if (active) return;
      try {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        if (!ctx) ctx = new Ctx();
        if (ctx.state === "running") {
          fire(ctx);
        } else {
          ctx.resume().then(() => {
            if (ctx && ctx.state === "running") fire(ctx);
          }).catch(() => {});
        }
      } catch {}
    };

    window.addEventListener("pagehide", () => stopFn && stopFn(), { once: true });
    unlock();
    if (!active) {
      for (const ev of events) {
        window.addEventListener(ev, unlock);
      }
    }
  }

  function startAmbientTone(heavy) {
    onAudioReady((ctx) => {
      let timer = null;
      try {
        const t = ctx.currentTime;
        const shaper = ctx.createWaveShaper();
        shaper.curve = buildCurve(heavy ? 64 : 38);
        const flt = ctx.createBiquadFilter();
        flt.type = "lowpass";
        flt.frequency.setValueAtTime(heavy ? 260 : 220, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(heavy ? 0.17 : 0.12, t + 0.3);

        const o1 = ctx.createOscillator();
        const o2 = ctx.createOscillator();
        const o3 = ctx.createOscillator();
        o1.type = "sawtooth";
        o2.type = "sine";
        o3.type = "triangle";
        o1.frequency.setValueAtTime(heavy ? 36.71 : 73.42, t);
        o2.frequency.setValueAtTime(heavy ? 73.42 : 77.78, t);
        o3.frequency.setValueAtTime(heavy ? 51.91 : 103.83, t);

        o1.connect(shaper);
        o2.connect(shaper);
        o3.connect(shaper);
        shaper.connect(flt);
        flt.connect(g);
        g.connect(ctx.destination);
        o1.start(t);
        o2.start(t);
        o3.start(t);

        const motif = heavy ? [146.83, 155.56, 103.83, 110.0, 73.42] : [293.66, 311.13, 220.0, 207.65, 146.83];
        let step = 0;

        const pulse = () => {
          timer = setTimeout(() => {
            if (ctx.state !== "running") return;
            try {
              const now = ctx.currentTime;
              const note = ctx.createOscillator();
              const ng = ctx.createGain();
              note.type = heavy ? "sawtooth" : "triangle";
              const f = motif[step % motif.length];
              step += 1;
              note.frequency.setValueAtTime(f, now);
              note.frequency.linearRampToValueAtTime(f * 0.96, now + 0.65);
              note.detune.setValueAtTime((Math.random() - 0.5) * (heavy ? 36 : 24), now);
              ng.gain.setValueAtTime(0.001, now);
              ng.gain.linearRampToValueAtTime(heavy ? 0.1 : 0.085, now + 0.03);
              ng.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
              note.connect(ng);
              ng.connect(ctx.destination);
              note.start(now);
              note.stop(now + 0.75);

              if (heavy || step % 2 === 0) {
                playNoise(ctx, 0.08 + Math.random() * 0.14, heavy ? 6 : 9, 360 + Math.random() * 1600, heavy ? 4 : 3.2, heavy ? 0.12 : 0.07);
              }
            } catch {}
            pulse();
          }, heavy ? 560 + Math.random() * 520 : 920 + Math.random() * 680);
        };
        pulse();

        return () => {
          clearTimeout(timer);
          try {
            o1.stop();
            o2.stop();
            o3.stop();
          } catch {}
        };
      } catch {}
    });
  }

  function startFatalDirge() {
    const notes = [293.66, 349.23, 329.63, 277.18, 220.0, 233.08, 220.0, 207.65, 196.0, 174.61, 164.81, 146.83];
    onAudioReady((ctx) => {
      let timer = null;
      try {
        const t = ctx.currentTime;
        const master = ctx.createGain();
        master.gain.setValueAtTime(0.001, t);
        master.gain.linearRampToValueAtTime(0.24, t + 1.2);
        master.connect(ctx.destination);

        const droneFlt = ctx.createBiquadFilter();
        droneFlt.type = "lowpass";
        droneFlt.frequency.setValueAtTime(190, t);
        const droneG = ctx.createGain();
        droneG.gain.setValueAtTime(0.26, t);
        const d1 = ctx.createOscillator();
        const d2 = ctx.createOscillator();
        d1.type = "sawtooth";
        d2.type = "sine";
        d1.frequency.setValueAtTime(73.42, t);
        d2.frequency.setValueAtTime(110.0, t);
        d1.connect(droneFlt);
        d2.connect(droneFlt);
        droneFlt.connect(droneG);
        droneG.connect(master);
        d1.start(t);
        d2.start(t);

        let step = 0;
        const playNote = () => {
          if (ctx.state !== "running") return;
          try {
            const now = ctx.currentTime;
            const freq = notes[step % notes.length];
            step += 1;
            const detune = (Math.random() - 0.5) * 14;
            const o1 = ctx.createOscillator();
            const o2 = ctx.createOscillator();
            const flt = ctx.createBiquadFilter();
            const g = ctx.createGain();
            o1.type = "triangle";
            o2.type = "sine";
            o1.frequency.setValueAtTime(freq, now);
            o1.frequency.linearRampToValueAtTime(freq * 0.992, now + 1.5);
            o1.detune.setValueAtTime(detune, now);
            o2.frequency.setValueAtTime(freq * 2, now);
            o2.detune.setValueAtTime(-detune, now);
            flt.type = "lowpass";
            flt.frequency.setValueAtTime(1400, now);
            flt.frequency.exponentialRampToValueAtTime(360, now + 1.5);
            g.gain.setValueAtTime(0.001, now);
            g.gain.linearRampToValueAtTime(0.26, now + 0.04);
            g.gain.exponentialRampToValueAtTime(0.001, now + 1.65);
            o1.connect(flt);
            o2.connect(flt);
            flt.connect(g);
            g.connect(master);
            o1.start(now);
            o2.start(now);
            o1.stop(now + 1.7);
            o2.stop(now + 1.7);
          } catch {}
          timer = setTimeout(playNote, step % 4 === 0 ? 1550 : 960);
        };
        playNote();

        return () => {
          clearTimeout(timer);
          try {
            d1.stop();
            d2.stop();
          } catch {}
        };
      } catch {}
    });
  }

  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return;
    const state = JSON.parse(raw);
    if (!state || !state.r) return;
    if (state.d && state.d !== getTodayTag()) {
      if (state.l && state.l > Date.now()) {
        localStorage.setItem(STATE_KEY, JSON.stringify({ n: 0, h: 0, r: 0, c: 0, f: 0, l: state.l, a: state.a || 0, d: "" }));
      } else {
        localStorage.removeItem(STATE_KEY);
      }
      return;
    }

    loadFxStyles();

    const title = document.getElementById("not-found-heading");
    const desc = document.querySelector(".not-found-desc");
    const code = document.querySelector(".not-found-code");
    const card = document.querySelector(".not-found-card");

    if (state.r === 4) {
      document.body.classList.add("is-fatal-404");
      applyShift(title, "There is nothing left here.", "fx-shift-soft");
      if (desc) desc.textContent = "You kept pulling the thread until the whole world went dark. Go back... if anything is still waiting for you.";
      applyShift(code, null, "fx-shift-soft");
      startFatalDirge();
      return;
    }

    if (state.r === 3) {
      const idx = Math.max(0, (Number(state.c) || 1) - 1) % COPY_3.length;
      const [heading, body] = COPY_3[idx];
      document.body.classList.add("is-fatal-404");
      applyShift(title, heading, "fx-shift-hard");
      applyShift(desc, body, "fx-shift-soft");
      applyShift(code, null, "fx-shift-hard");
      if (card) card.classList.add("is-shifted");
      startAmbientTone(true);
      return;
    }

    if (state.r === 1 || state.r === 2) {
      const table = state.r === 1 ? COPY_1 : COPY_2;
      const baseIdx = Number(state.c) || 0;
      const [heading, body] = table[baseIdx % table.length];
      applyShift(title, heading, "fx-shift-soft");
      renderHighlighted(desc, body, "Surprise");
      applyShift(code, null, "fx-shift-soft");
      if (card) card.classList.add("is-shifted");
      startAmbientTone(false);
    }
  } catch {}
})();
