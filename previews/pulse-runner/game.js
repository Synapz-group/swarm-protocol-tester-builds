/* Pulse Runner — original SYNAPZ Arcade game. All art is drawn procedurally on
   Canvas and all music/SFX are synthesised live with WebAudio. No external assets. */
(() => {
  "use strict";
  const W = 800, H = 520, GROUND = 410, PX = 170, PX_PER_BEAT = 192;
  const PLAYER_W = 30, STAND_H = 48, SLIDE_H = 22, JUMP_H = 150, AIR_BEATS = 1.0;
  const START_BPM = 112, MAX_BPM = 172, BPM_STEP = 4, BARS_PER_TIER = 4;
  const TYPES = {
    low: { w: 30, h: 44, kind: "jump", color: "#ff3fd0" },
    tall: { w: 30, h: 68, kind: "jump", color: "#ff7a3f" },
    wide: { w: 66, h: 34, kind: "jump", color: "#c45bff" },
    gate: { w: 26, h: 0, kind: "slide", color: "#ffe14a" }
  };
  const GATE_BOTTOM = GROUND - 36;
  const BAR_PATTERNS = [
    [[[0, "low"]], [[2, "low"]], [[0, "low"], [1, "orb"]], [[1, "orb"], [2, "low"]]],
    [[[0, "low"], [2, "low"]], [[0, "gate"]], [[0, "low"], [2, "gate"]], [[0, "gate"], [2, "low"]], [[0, "tall"]]],
    [[[0, "tall"], [2, "low"]], [[0, "wide"], [2, "gate"]], [[0, "gate"], [1, "gate"], [3, "orb"]], [[0, "low"], [2, "tall"]], [[0, "wide"], [1, "orb"], [2, "low"]]],
    [[[0, "gate"], [1, "gate"], [3, "low"]], [[0, "tall"], [2, "wide"]], [[0, "low"], [2, "gate"], [3, "gate"]], [[0, "wide"], [2, "tall"]], [[0, "low"], [2, "low"], [3, "orb"]]]
  ];
  const s = {};
  let rng = mulberry(7);
  const skyline = Array.from({ length: 3 }, (_, layer) => {
    const r = mulberry(31 + layer), out = []; let x = 0;
    while (x < 1600) { const w = 26 + r() * 60; out.push({ x, w, h: 40 + r() * (70 + layer * 50), win: r() }); x += w + 4 + r() * 14; }
    return out;
  });
  function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  function reset() {
    rng = mulberry((Date.now() & 0xffff) + 1);
    Object.assign(s, {
      beat: -0.0001, bpm: START_BPM, bar: 0, plannedBar: 1, step: -1, items: [], lastJumpBeat: -99,
      y: 0, vy: 0, air: false, jumpStart: 0, jumpBpm: START_BPM, diving: false, slideUntil: -1,
      combo: 0, bestCombo: 0, bonus: 0, beatsSurvived: 0, popups: [], particles: [], trail: [],
      dead: false, deadAt: 0, upHeld: false, downHeld: false, started: false, tier: 0, flash: 0, lastDraw: 0
    });
  }

  /* ---------- Audio: original synthesised score + SFX ---------- */
  const audio = { ctx: null, master: null, muted: false, noise: null };
  function ensureAudio() {
    if (audio.ctx) { if (audio.ctx.state === "suspended") audio.ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      audio.ctx = new AC();
      const comp = audio.ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 4;
      audio.master = audio.ctx.createGain();
      audio.master.gain.value = audio.muted ? 0 : 0.55;
      audio.master.connect(comp); comp.connect(audio.ctx.destination);
      const len = audio.ctx.sampleRate * 0.5, buf = audio.ctx.createBuffer(1, len, audio.ctx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      audio.noise = buf;
    } catch (_) { audio.ctx = null; }
  }
  function setMuted(m) {
    audio.muted = m;
    if (audio.master) audio.master.gain.setTargetAtTime(m ? 0 : 0.55, audio.ctx.currentTime, 0.02);
    const btn = document.getElementById("pr-mute");
    if (btn) { btn.setAttribute("aria-pressed", String(m)); btn.textContent = m ? "✕♪" : "♪"; btn.setAttribute("aria-label", m ? "Unmute sound" : "Mute sound"); }
  }
  function tone(freq, start, dur, type, vol, endFreq) {
    const c = audio.ctx; if (!c || audio.muted) return;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, start);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
    g.gain.setValueAtTime(0.0001, start); g.gain.exponentialRampToValueAtTime(vol, start + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g); g.connect(audio.master); o.start(start); o.stop(start + dur + 0.02);
  }
  function noise(start, dur, vol, hp) {
    const c = audio.ctx; if (!c || audio.muted || !audio.noise) return;
    const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = audio.noise; f.type = "highpass"; f.frequency.value = hp;
    g.gain.setValueAtTime(vol, start); g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(f); f.connect(g); g.connect(audio.master); src.start(start); src.stop(start + dur + 0.02);
  }
  const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
  const PROG = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
  function musicStep(step) {
    const c = audio.ctx; if (!c || audio.muted) return;
    const t = c.currentTime + 0.015, sixteenth = 15 / s.bpm, inBar = step % 16, bar = Math.floor(step / 16);
    const chord = PROG[bar % 4], tier = s.tier;
    if (inBar % 4 === 0 || (tier >= 2 && inBar === 14)) tone(150, t, 0.16, "sine", 0.9, 42);            // kick
    if (inBar === 4 || inBar === 12) { noise(t, 0.14, 0.35, 1800); tone(220, t, 0.08, "triangle", 0.18, 120); } // clap
    if (inBar % 2 === 1 || tier >= 3) noise(t, 0.035, inBar % 2 ? 0.12 : 0.06, 8000);                  // hats
    if (inBar % 2 === 0) tone(midi(chord[0] - 24 + (inBar % 8 === 6 ? 12 : 0)), t, sixteenth * 1.7, "sawtooth", 0.16); // bass
    if (tier >= 1 && inBar % 2 === 0) tone(midi(chord[(inBar / 2) % 3] + 12), t, sixteenth * 0.9, "square", 0.045); // arp
    if (tier >= 2 && inBar % 2 === 1) tone(midi(chord[(inBar + 1) % 3] + 24), t, sixteenth * 0.6, "triangle", 0.05);
    if (inBar === 0) chord.forEach((n) => tone(midi(n), t, sixteenth * 14, "triangle", 0.03));          // pad
  }
  const sfx = {
    jump() { if (audio.ctx) tone(330, audio.ctx.currentTime, 0.16, "square", 0.12, 880); },
    slide() { if (audio.ctx) { noise(audio.ctx.currentTime, 0.18, 0.18, 900); tone(420, audio.ctx.currentTime, 0.14, "sawtooth", 0.06, 140); } },
    orb() { if (audio.ctx) { const t = audio.ctx.currentTime; tone(1320, t, 0.12, "sine", 0.16); tone(1980, t + 0.05, 0.14, "sine", 0.1); } },
    perfect() { if (audio.ctx) { const t = audio.ctx.currentTime; [76, 79, 83].forEach((n, i) => tone(midi(n), t + i * 0.03, 0.18, "triangle", 0.09)); } },
    crash() { if (audio.ctx) { const t = audio.ctx.currentTime; tone(300, t, 0.6, "sawtooth", 0.25, 40); noise(t, 0.5, 0.4, 200); } }
  };
  document.addEventListener("pointerdown", ensureAudio, true);
  const pending = { up: 0, down: 0 };
  document.addEventListener("keydown", (ev) => {
    ensureAudio();
    if (!ev.repeat && (ev.key === "ArrowUp" || ev.key === "w" || ev.key === "W")) pending.up = performance.now();
    if (!ev.repeat && (ev.key === "ArrowDown" || ev.key === "s" || ev.key === "S")) pending.down = performance.now();
    if (ev.key === "m" || ev.key === "M") { ev.preventDefault(); setMuted(!audio.muted); }
  }, true);

  /* ---------- Extra UI: pause + mute buttons, swipe gestures ---------- */
  const pauseBtn = document.getElementById("pr-pause"), muteBtn = document.getElementById("pr-mute");
  if (pauseBtn) pauseBtn.addEventListener("click", () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "p", bubbles: true, cancelable: true })));
  if (muteBtn) muteBtn.addEventListener("click", () => { ensureAudio(); setMuted(!audio.muted); });
  const canvas = document.querySelector("canvas");
  let swipe = null;
  canvas.addEventListener("pointerdown", (ev) => { swipe = { y: ev.clientY, x: ev.clientX, t: performance.now(), done: false }; });
  canvas.addEventListener("pointermove", (ev) => {
    if (!swipe || swipe.done) return;
    const scale = H / canvas.getBoundingClientRect().height;
    if ((ev.clientY - swipe.y) * scale > 34 && performance.now() - swipe.t < 450) { swipe.done = true; s.swipeSlide = true; }
  });
  const endSwipe = () => { swipe = null; };
  canvas.addEventListener("pointerup", endSwipe); canvas.addEventListener("pointercancel", endSwipe);

  /* ---------- Gameplay ---------- */
  const beatDur = () => 60 / s.bpm;
  function jump() {
    if (s.dead || s.air) return;
    s.air = true; s.diving = false; s.jumpStart = s.beat; s.jumpBpm = s.bpm; s.slideUntil = -1;
    judgeTiming("jump"); sfx.jump();
  }
  function slide() {
    if (s.dead) return;
    if (s.air) { s.diving = true; }
    if (s.slideUntil < s.beat + 0.2) sfx.slide();
    s.slideUntil = s.beat + 0.75;
    if (!s.air) judgeTiming("slide");
  }
  function judgeTiming(kind) {
    const next = s.items.find((it) => it.type !== "orb" && !it.judged && it.target - s.beat > 0.15 && it.target - s.beat < 1.2 && TYPES[it.type].kind === kind);
    if (!next) return;
    next.judged = true;
    const off = Math.abs(s.beat - Math.round(s.beat));
    if (off <= 0.12) {
      s.combo = Math.min(s.combo + 1, 16); s.bestCombo = Math.max(s.bestCombo, s.combo);
      const gain = 25 * Math.min(8, s.combo); s.bonus += gain; s.flash = 1;
      popup("ON BEAT +" + gain, "#7ef8f3"); sfx.perfect();
    } else { s.combo = 0; popup("OFF BEAT", "#ff8fb1"); }
  }
  function popup(text, color) { s.popups.push({ text, color, life: 1, y: GROUND - 120 - s.popups.length * 24 }); }
  function playerBox() {
    const sliding = !s.air && s.slideUntil > s.beat;
    const h = sliding ? SLIDE_H : STAND_H;
    return { x: PX - PLAYER_W / 2 + 4, y: GROUND - s.y - h + 4, w: PLAYER_W - 8, h: h - 6, sliding };
  }
  function itemX(it) { return PX + (it.target - s.beat) * PX_PER_BEAT; }
  function planBar(bar) {
    const tier = Math.min(3, Math.floor((bar - 2) / BARS_PER_TIER));
    let pool = BAR_PATTERNS[Math.max(0, tier)];
    if (tier >= 1 && rng() < 0.3) pool = BAR_PATTERNS[tier - 1];
    const pattern = pool[Math.floor(rng() * pool.length)];
    let lastObstacle = s.items.filter((i) => i.type !== "orb").reduce((m, i) => Math.max(m, i.target), -99);
    let lastType = s.items.filter((i) => i.type !== "orb" && i.target === lastObstacle)[0]?.type;
    for (const [off, type] of pattern) {
      const target = bar * 4 + off + 0.5; // obstacles meet the runner half a beat after the beat line
      if (type === "orb") { s.items.push({ type, target, got: false, h: 118 + rng() * 22 }); continue; }
      const gap = target - lastObstacle;
      const ok = gap >= 2 || (gap >= 1 && type === "gate" && lastType === "gate");
      if (!ok) continue;
      s.items.push({ type, target, judged: false, phase: rng() * 6 });
      lastObstacle = target; lastType = type;
    }
  }
  function update(dt, api) {
    if (s.dead) return;
    s.started = true;
    const prevBeat = s.beat;
    s.beat += dt * s.bpm / 60;
    // Music + tempo on the 16th-note grid
    const step = Math.floor(s.beat * 4);
    if (step !== s.step) {
      for (let k = s.step + 1; k <= step; k++) if (k >= 0) {
        if (k % 16 === 0) {
          s.bar = k / 16;
          s.tier = Math.max(0, Math.min(3, Math.floor((s.bar - 2) / BARS_PER_TIER)));
          const target = Math.min(MAX_BPM, START_BPM + Math.floor(s.bar / BARS_PER_TIER) * BPM_STEP);
          if (target !== s.bpm) { s.bpm = target; if (s.bar % BARS_PER_TIER === 0 && s.bar > 0) popup("TEMPO " + target + " BPM", "#ffe14a"); }
        }
        musicStep(k);
      }
      s.step = step;
    }
    while (s.plannedBar < Math.floor(s.beat / 4) + 4) { if (s.plannedBar >= 2) planBar(s.plannedBar); s.plannedBar++; }
    if (Math.floor(s.beat) > Math.floor(prevBeat)) { s.beatsSurvived++; }
    // Input
    // Edges come from keydown timestamps (so taps shorter than a frame still count) or held on-screen buttons
    const nowMs = performance.now(), freshUp = nowMs - pending.up < 150, freshDown = nowMs - pending.down < 150;
    pending.up = pending.down = 0;
    const up = api.keys.has("up");
    if ((up && !s.upHeld) || freshUp) jump();
    s.upHeld = up;
    const down = api.keys.has("down");
    if ((down && !s.downHeld) || freshDown || s.swipeSlide) slide();
    if (down && !s.air) s.slideUntil = Math.max(s.slideUntil, s.beat + 0.1);
    s.downHeld = down; s.swipeSlide = false;
    // Jump arc: a fixed-height parabola that lasts AIR_BEATS beats at the tempo it began
    if (s.air) {
      const T = AIR_BEATS * 60 / s.jumpBpm;
      if (s.diving) { s.vy -= 5200 * dt; s.y = Math.max(0, s.y + s.vy * dt); if (s.vy > 0) s.vy = -600; }
      else { const p = (s.beat - s.jumpStart) / AIR_BEATS; s.y = 4 * JUMP_H * p * (1 - p); s.vy = 4 * JUMP_H * (1 - 2 * p) / T; }
      const pp = (s.beat - s.jumpStart) / AIR_BEATS;
      if ((s.diving && s.y <= 0) || (!s.diving && pp >= 1)) {
        s.y = 0; s.air = false; s.vy = 0;
        if (s.diving) { s.diving = false; s.slideUntil = Math.max(s.slideUntil, s.beat + 0.6); }
        burst(PX, GROUND, "#7ef8f3", 8);
      }
    }
    // Collisions
    const p = playerBox();
    for (const it of s.items) {
      const x = itemX(it);
      if (it.type === "orb") {
        if (!it.got && Math.abs(x - PX) < 24 && Math.abs((GROUND - it.h) - (p.y + p.h / 2)) < 34) {
          it.got = true; s.bonus += 50; popup("+50", "#58f8e0"); sfx.orb(); burst(x, GROUND - it.h, "#58f8e0", 14);
        }
        continue;
      }
      const t = TYPES[it.type];
      const box = it.type === "gate" ? { x: x - t.w / 2, y: -20, w: t.w, h: GATE_BOTTOM + 20 } : { x: x - t.w / 2, y: GROUND - t.h, w: t.w, h: t.h };
      if (p.x < box.x + box.w && p.x + p.w > box.x && p.y < box.y + box.h && p.y + p.h > box.y) {
        s.dead = true; s.deadAt = performance.now(); s.combo = 0;
        burst(PX, GROUND - s.y - 24, "#ff3fd0", 40); sfx.crash();
        api.setScore(score());
        api.end(it.type === "gate" ? "Caught by a laser gate" : "You hit a pulse wall");
        return;
      }
      if (!it.passed && x < PX - 40) { it.passed = true; if (!it.judged) s.combo = 0; }
    }
    s.items = s.items.filter((it) => itemX(it) > -120);
    // Trail, particles, popups
    s.trail.unshift({ y: s.y, sl: p.sliding }); if (s.trail.length > 7) s.trail.pop();
    api.setScore(score());
  }
  function score() { return s.beatsSurvived * 10 + s.bonus; }
  function burst(x, y, color, n) {
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, v = 80 + Math.random() * 260; s.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, life: 1, color }); }
  }

  /* ---------- Rendering: procedural neon ---------- */
  function draw(ctx) {
    const now = performance.now();
    const fdt = Math.min(0.05, Math.max(0, (now - (s.lastDraw || now)) / 1000)); s.lastDraw = now;
    for (const q of s.particles) { q.x += q.vx * fdt; q.y += q.vy * fdt; q.vy += 500 * fdt; q.life -= fdt * 1.6; }
    s.particles = s.particles.filter((q) => q.life > 0);
    for (const q of s.popups) { q.life -= fdt * 0.9; q.y -= 40 * fdt; }
    s.popups = s.popups.filter((q) => q.life > 0);
    s.flash = Math.max(0, s.flash - fdt * 3);
    const idle = !s.started;
    const beat = idle ? now / 1000 * START_BPM / 60 : s.beat;
    const frac = ((beat % 1) + 1) % 1, pulse = Math.exp(-frac * 5);
    // Sky
    const sky = ctx.createLinearGradient(0, 0, 0, GROUND);
    sky.addColorStop(0, "#07021a"); sky.addColorStop(0.55, "#1b0838"); sky.addColorStop(1, "#3a0d4a");
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    // Stars
    ctx.fillStyle = "#b9c8ff";
    for (let i = 0; i < 60; i++) { const sx = (i * 137.5 - beat * 6) % W, sy = (i * 71) % 220; ctx.globalAlpha = 0.3 + 0.5 * ((i * 7) % 5) / 5; ctx.fillRect((sx + W) % W, sy, 2, 2); }
    ctx.globalAlpha = 1;
    // Sun with beat pulse
    const sunR = 92 + pulse * 6, sunY = 250;
    const sun = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
    sun.addColorStop(0, "#ffe76a"); sun.addColorStop(0.5, "#ff6fb0"); sun.addColorStop(1, "#8b2cff");
    ctx.save(); ctx.shadowColor = "#ff4fd8"; ctx.shadowBlur = 40 + pulse * 30; ctx.fillStyle = sun;
    ctx.beginPath(); ctx.arc(560, sunY, sunR, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.arc(560, sunY, sunR + 1, 0, Math.PI * 2); ctx.clip(); ctx.fillStyle = "#1b0838";
    for (let i = 0; i < 6; i++) { const yy = sunY + 8 + i * 14; ctx.fillRect(460, yy, 200, 2 + i * 1.3); }
    ctx.restore();
    // Skyline parallax
    const layerCol = ["#1a0b3a", "#140830", "#0d0622"];
    skyline.forEach((layer, li) => {
      const speed = [10, 22, 40][li], base = GROUND - 2;
      ctx.fillStyle = layerCol[li];
      for (const b of layer) {
        let x = (b.x - beat * speed) % 1600; if (x < -100) x += 1600;
        if (x > W) continue;
        const h = b.h * (li === 2 ? 0.9 : 1) + (li === 2 ? pulse * 4 : 0);
        ctx.fillRect(x, base - h, b.w, h);
        if (li === 2 && b.win > 0.4) { ctx.fillStyle = b.win > 0.8 ? "#ff4fd855" : "#2fe6ff40"; for (let wy = base - h + 8; wy < base - 8; wy += 12) ctx.fillRect(x + 6, wy, b.w - 12, 3); ctx.fillStyle = layerCol[li]; }
      }
    });
    // Floor + perspective grid
    ctx.fillStyle = "#08021a"; ctx.fillRect(0, GROUND, W, H - GROUND);
    ctx.strokeStyle = `rgba(255,79,216,${0.25 + pulse * 0.35})`; ctx.lineWidth = 1;
    for (let i = 1; i < 9; i++) { const yy = GROUND + Math.pow(i / 8, 1.8) * (H - GROUND); ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(W, yy); ctx.stroke(); }
    const gOff = (beat * PX_PER_BEAT / 2) % 60;
    for (let x = -600; x < W + 600; x += 60) { const x0 = x - gOff; ctx.beginPath(); ctx.moveTo(x0, GROUND); ctx.lineTo(PX + (x0 - PX) * 3.2, H); ctx.stroke(); }
    // Ground line
    ctx.save(); ctx.shadowColor = "#2fe6ff"; ctx.shadowBlur = 12 + pulse * 14; ctx.strokeStyle = "#7ef8f3"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, GROUND); ctx.lineTo(W, GROUND); ctx.stroke(); ctx.restore();
    // Beat lines: every beat; launch beats (half a beat before an obstacle) glow magenta
    const launch = new Set(s.items.filter((i) => i.type !== "orb").map((i) => Math.round(i.target - 0.5)));
    for (let k = Math.floor(beat) - 2; k < beat + 6; k++) {
      const x = PX + (k - beat) * PX_PER_BEAT; if (x < -10 || x > W + 10) continue;
      const hot = !idle && launch.has(k);
      ctx.fillStyle = hot ? "#ff4fd8" : "#2fe6ff55";
      ctx.fillRect(x - (hot ? 2 : 1), GROUND + 2, hot ? 4 : 2, hot ? 22 : 10);
      if (hot) { ctx.beginPath(); ctx.moveTo(x - 7, GROUND + 30); ctx.lineTo(x, GROUND + 24); ctx.lineTo(x + 7, GROUND + 30); ctx.strokeStyle = "#ff4fd8"; ctx.lineWidth = 2; ctx.stroke(); }
    }
    // Items
    if (!idle) for (const it of s.items) {
      const x = itemX(it); if (x < -80 || x > W + 80) continue;
      if (it.type === "orb") {
        if (it.got) continue;
        const y = GROUND - it.h, r = 9 + pulse * 2;
        ctx.save(); ctx.translate(x, y); ctx.rotate(beat * Math.PI / 2); ctx.shadowColor = "#58f8e0"; ctx.shadowBlur = 18;
        ctx.fillStyle = "#58f8e0"; ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0); ctx.closePath(); ctx.fill();
        ctx.fillStyle = "#e9fffd"; ctx.fillRect(-2, -2, 4, 4); ctx.restore();
        continue;
      }
      const t = TYPES[it.type];
      ctx.save(); ctx.shadowColor = t.color; ctx.shadowBlur = 16 + pulse * 18;
      if (it.type === "gate") {
        ctx.fillStyle = "#2a2140"; ctx.fillRect(x - t.w / 2, 0, t.w, GATE_BOTTOM - 8);
        ctx.strokeStyle = t.color; ctx.lineWidth = 2; ctx.strokeRect(x - t.w / 2, -2, t.w, GATE_BOTTOM - 6);
        ctx.fillStyle = t.color; ctx.fillRect(x - t.w / 2 - 6, GATE_BOTTOM - 8, t.w + 12, 8);
        ctx.globalAlpha = 0.35 + pulse * 0.5; ctx.fillRect(x - 1, GATE_BOTTOM, 2, 8 + pulse * 6); ctx.globalAlpha = 1;
      } else {
        const top = GROUND - t.h;
        ctx.fillStyle = "#1a0a2e"; ctx.fillRect(x - t.w / 2, top, t.w, t.h);
        ctx.strokeStyle = t.color; ctx.lineWidth = 2.5; ctx.strokeRect(x - t.w / 2, top, t.w, t.h);
        ctx.shadowBlur = 0; ctx.fillStyle = t.color;
        const bars = Math.max(2, Math.floor(t.w / 10));
        for (let b = 0; b < bars; b++) { const bh = (t.h - 10) * (0.35 + 0.65 * Math.abs(Math.sin(beat * Math.PI + it.phase + b))); ctx.fillRect(x - t.w / 2 + 4 + b * ((t.w - 8) / bars), GROUND - 4 - bh, (t.w - 8) / bars - 2, bh); }
      }
      ctx.restore();
    }
    // Player trail + runner
    const p = playerBox();
    s.trail.forEach((tr, i) => { if (!i) return; ctx.globalAlpha = 0.18 * (1 - i / 7); ctx.fillStyle = "#2fe6ff"; const h = tr.sl ? SLIDE_H : STAND_H; ctx.fillRect(PX - PLAYER_W / 2 - i * 9, GROUND - tr.y - h, PLAYER_W, h); });
    ctx.globalAlpha = 1;
    if (!s.dead) drawRunner(ctx, beat, p.sliding, idle);
    // Particles + popups
    for (const q of s.particles) { ctx.globalAlpha = Math.max(0, q.life); ctx.fillStyle = q.color; ctx.fillRect(q.x, q.y, 3, 3); }
    ctx.globalAlpha = 1;
    ctx.textAlign = "center"; ctx.font = "bold 18px monospace";
    for (const q of s.popups) { ctx.globalAlpha = Math.min(1, q.life * 2); ctx.fillStyle = q.color; ctx.fillText(q.text, PX + 40, q.y); }
    ctx.globalAlpha = 1;
    if (s.dead) { const k = Math.min(1, (now - s.deadAt) / 400); ctx.fillStyle = `rgba(255,40,140,${0.25 * (1 - k)})`; ctx.fillRect(0, 0, W, H); }
    if (s.flash > 0) { ctx.fillStyle = `rgba(126,248,243,${s.flash * 0.08})`; ctx.fillRect(0, 0, W, H); }
    // HUD
    ctx.textAlign = "left"; ctx.font = "bold 14px monospace"; ctx.fillStyle = "#d6eaf8";
    ctx.fillText(`BPM ${idle ? START_BPM : s.bpm}`, 18, 26);
    ctx.fillText(`LEVEL ${(s.tier || 0) + 1}`, 18, 46);
    if (s.combo > 1) { ctx.fillStyle = "#7ef8f3"; ctx.fillText(`COMBO x${Math.min(8, s.combo)}`, 18, 66); }
    ctx.textAlign = "right"; ctx.fillStyle = audio.muted ? "#ff8fb1" : "#7bb6c9";
    ctx.fillText(audio.muted ? "SOUND OFF (M)" : "SOUND ON (M)", W - 18, 26);
    for (let i = 0; i < 4; i++) { ctx.fillStyle = Math.floor(beat) % 4 === i ? "#ff4fd8" : "#3b2a5a"; ctx.fillRect(W - 18 - (4 - i) * 16, 38, 12, 6); }
    ctx.textAlign = "left";
  }
  function drawRunner(ctx, beat, sliding, idle) {
    const x = PX, base = GROUND - s.y;
    ctx.save(); ctx.shadowColor = "#2fe6ff"; ctx.shadowBlur = 18; ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (sliding) {
      ctx.fillStyle = "#7ef8f3"; ctx.beginPath(); ctx.ellipse(x, base - 11, 22, 10, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#ff4fd8"; ctx.fillRect(x + 4, base - 17, 14, 5);
      ctx.strokeStyle = "#7ef8f3"; ctx.lineWidth = 2; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(x - 30 - i * 10, base - 4 - i * 6); ctx.lineTo(x - 46 - i * 12, base - 4 - i * 6); ctx.stroke(); }
    } else {
      const run = idle || !s.air ? Math.sin(beat * Math.PI * 2) : 0.6;
      ctx.strokeStyle = "#7ef8f3"; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(x, base - 20); ctx.lineTo(x + run * 10, base - 9); ctx.lineTo(x + run * 6, base); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, base - 20); ctx.lineTo(x - run * 10, base - 9); ctx.lineTo(x - run * 12 - 2, base - 1); ctx.stroke();
      ctx.fillStyle = "#7ef8f3"; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - 9, base - 42, 18, 24, 7) : ctx.rect(x - 9, base - 42, 18, 24); ctx.fill();
      ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x - 4, base - 34); ctx.lineTo(x - 4 - run * 9, base - 24); ctx.stroke();
      ctx.beginPath(); ctx.arc(x + 1, base - 50, 8, 0, Math.PI * 2); ctx.fill();
      ctx.shadowColor = "#ff4fd8"; ctx.fillStyle = "#ff4fd8"; ctx.fillRect(x + 1, base - 53, 9, 4);
    }
    ctx.restore();
  }
  function action() { jump(); }

  reset();
  window.PulseRunnerDebug = Object.freeze({ snapshot: () => ({ beat: s.beat, bpm: s.bpm, y: s.y, air: s.air, sliding: !s.air && s.slideUntil > s.beat, dead: s.dead, combo: s.combo, items: s.items.filter((i) => i.type !== "orb").map((i) => ({ type: i.type, inBeats: i.target - s.beat })), muted: audio.muted, audio: audio.ctx ? audio.ctx.state : "none", score: score() }) });
  SynapzArcade.register({
    title: "PULSE RUNNER",
    instructions: "Run the neon beat. Jump (Space, ↑, W or tap) over pulse walls and slide (↓, S, swipe down or SLIDE) under laser gates. Hit jumps on the glowing beat lines for ON-BEAT combo points. The tempo rises every few bars. P pauses, M mutes.",
    reset, update, draw, action
  });
})();
