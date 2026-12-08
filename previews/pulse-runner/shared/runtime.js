(() => {
  "use strict";
  const canvas = document.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const overlay = document.getElementById("screen");
  const headline = document.getElementById("screen-title");
  const detail = document.getElementById("screen-detail");
  const actionButton = document.getElementById("start");
  const scoreValue = document.getElementById("score");
  const bestValue = document.getElementById("best");
  const keys = new Set();
  const pointer = { x: 400, y: 260, active: false };
  const keyMap = { ArrowLeft: "left", a: "left", A: "left", ArrowRight: "right", d: "right", D: "right", ArrowUp: "up", w: "up", W: "up", ArrowDown: "down", s: "down", S: "down", " ": "action", Enter: "action" };
  let game, running = false, paused = false, score = 0, best = 0, last = 0;
  const id = document.body.dataset.gameId || "unknown";
  try { best = Number(localStorage.getItem("synapz-preview-best:" + id)) || 0; } catch (_) { /* sandboxed frames may prohibit storage */ }
  bestValue.textContent = String(best);
  function setScore(value) {
    score = Math.max(0, Math.floor(value));
    scoreValue.textContent = String(score);
    if (score > best) {
      best = score;
      bestValue.textContent = String(best);
      try { localStorage.setItem("synapz-preview-best:" + id, String(best)); } catch (_) { /* preview best is session-only here */ }
    }
  }
  function show(title, message, button) {
    headline.textContent = title;
    detail.textContent = message;
    actionButton.textContent = button;
    overlay.hidden = false;
  }
  function start() {
    if (!game) return;
    keys.clear();
    setScore(0);
    game.reset();
    running = true;
    paused = false;
    overlay.hidden = true;
  }
  function end(message) {
    running = false;
    show("GAME OVER", message + " · Score " + score, "PLAY AGAIN");
  }
  function togglePause() {
    if (!running) return;
    paused = !paused;
    if (paused) show("PAUSED", "Your run is on hold.", "RESUME");
    else overlay.hidden = true;
  }
  actionButton.addEventListener("click", () => paused ? togglePause() : start());
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "p" || ev.key === "P" || ev.key === "Escape") { ev.preventDefault(); togglePause(); return; }
    const key = keyMap[ev.key];
    if (!key) return;
    ev.preventDefault();
    if (key === "action" && !running && !paused) { start(); return; }
    keys.add(key);
    if (key === "action" && running && !paused) game.action?.();
  });
  document.addEventListener("keyup", (ev) => {
    const key = keyMap[ev.key];
    if (key) keys.delete(key);
  });
  window.addEventListener("blur", () => { keys.clear(); if (running && !paused) togglePause(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && running && !paused) togglePause(); });
  window.addEventListener("message", (ev) => {
    if (ev.source !== window.parent || !ev.data || ev.data.synapz !== "evt") return;
    if ((ev.data.event === "pause" || (ev.data.event === "visibility" && !ev.data.visible)) && running && !paused) togglePause();
  });
  function setPointer(ev) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = Math.max(0, Math.min(800, (ev.clientX - rect.left) * 800 / rect.width));
    pointer.y = Math.max(0, Math.min(520, (ev.clientY - rect.top) * 520 / rect.height));
    pointer.active = true;
  }
  canvas.addEventListener("pointermove", setPointer);
  canvas.addEventListener("pointerdown", (ev) => {
    setPointer(ev);
    if (!running && !paused) start();
    else if (running && !paused) game.action?.();
  });
  for (const btn of document.querySelectorAll("[data-control]")) {
    const key = btn.dataset.control;
    const release = (ev) => { ev.preventDefault(); keys.delete(key); btn.classList.remove("pressed"); };
    btn.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      btn.setPointerCapture(ev.pointerId);
      keys.add(key); btn.classList.add("pressed");
      if (!running && !paused) start();
      if (key === "action" && running && !paused) game.action?.();
    });
    btn.addEventListener("pointerup", release);
    btn.addEventListener("pointercancel", release);
    btn.addEventListener("lostpointercapture", () => { keys.delete(key); btn.classList.remove("pressed"); });
  }
  const api = { ctx, keys, pointer, addScore: (n) => setScore(score + n), setScore, end, get score() { return score; } };
  function loop(now) {
    const dt = Math.min(.04, Math.max(0, (now - last) / 1000 || 0));
    last = now;
    if (game) {
      if (running && !paused) game.update(dt, api);
      game.draw(ctx, api);
    }
    requestAnimationFrame(loop);
  }
  window.SynapzArcade = {
    register(spec) {
      if (game) throw new Error("one game per page");
      game = spec;
      game.reset();
      show(spec.title, spec.instructions, "START GAME");
      requestAnimationFrame(loop);
    }
  };
})();