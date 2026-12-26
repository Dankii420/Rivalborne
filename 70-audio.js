/* 70-audio.js — G.Audio: fully synthesised WebAudio sound (SFX, ability sounds, crowd bed, low battle music).
   No audio files. Every sound-building function takes an "env" (context + buses) so the very same graph can be
   rendered through an OfflineAudioContext for level testing (see G.Audio._lab). */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  var AC = window.AudioContext || window.webkitAudioContext;
  var NO = {};
  var MAX_VOICES = 24;
  var STORE_KEY = 'aca_audio_muted';

  function rnd(a, b) { return a + Math.random() * (b - a); }
  function clampF(f) { return f < 20 ? 20 : f > 16000 ? 16000 : f; }

  /* =====================================================================================================
     Shared buffers (noise colours, crackle, reverb impulse) — generated once per sample rate and reused.
     ===================================================================================================== */
  var bufCache = {};
  function getBuffers(ctx) {
    var sr = ctx.sampleRate;
    if (bufCache[sr]) return bufCache[sr];
    var B = {};
    function mk(secs, fill) {
      var n = Math.floor(sr * secs), b = ctx.createBuffer(1, n, sr), d = b.getChannelData(0);
      fill(d, n);
      // crossfade the loop seam so looping never clicks
      var x = Math.floor(sr * 0.03), i, k;
      for (i = 0; i < x; i++) { k = i / x; d[n - x + i] = d[n - x + i] * (1 - k) + d[i] * k * 0.999; }
      return b;
    }
    B.white = mk(2, function (d, n) { for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1; });
    B.pink = mk(5, function (d, n) {
      var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, w;
      for (var i = 0; i < n; i++) {
        w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.14; b6 = w * 0.115926;
      }
    });
    B.brown = mk(4, function (d, n) {
      var last = 0, w;
      for (var i = 0; i < n; i++) { w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    });
    // sparse decaying impulses: fire crackle, ice splinters, leaf rustle
    B.crackle = mk(3, function (d, n) {
      var e = 0, i;
      for (i = 0; i < n; i++) {
        if (Math.random() < 0.0016) e = 0.35 + Math.random() * 0.65;
        d[i] = (Math.random() * 2 - 1) * e; e *= 0.992;
      }
    });
    // reverb impulse: stereo decaying noise that darkens over time (stone amphitheatre)
    var len = Math.floor(sr * 1.9), imp = ctx.createBuffer(2, len, sr), ch, i, t, lp, a, d2;
    for (ch = 0; ch < 2; ch++) {
      d2 = imp.getChannelData(ch); lp = 0;
      for (i = 0; i < len; i++) {
        t = i / len;
        a = 0.55 - 0.45 * t;                       // one-pole coefficient: later = darker
        lp += a * ((Math.random() * 2 - 1) - lp);
        d2[i] = lp * Math.pow(1 - t, 3.2) * (i < sr * 0.012 ? i / (sr * 0.012) : 1);
      }
      // a few discrete early reflections
      for (i = 0; i < 6; i++) d2[Math.floor(sr * (0.017 + 0.013 * i + Math.random() * 0.008))] += (Math.random() < 0.5 ? -1 : 1) * (0.5 - i * 0.06);
    }
    B.impulse = imp;
    bufCache[sr] = B;
    return B;
  }

  /* =====================================================================================================
     Env: master chain + buses.   sfx / amb / mus → master → compressor(limiter) → post → soft-clip → mute → out
     ===================================================================================================== */
  function buildEnv(ctx, o) {
    o = o || NO;
    var E = { ctx: ctx, noise: getBuffers(ctx) };
    E.master = ctx.createGain(); E.master.gain.value = 0.5 * (o.volume == null ? 1 : o.volume);
    E.mute = ctx.createGain(); E.mute.gain.value = 1;
    if (o.bypass) {
      E.master.connect(E.mute);
    } else {
      E.comp = ctx.createDynamicsCompressor();
      E.comp.threshold.value = -10; E.comp.knee.value = 8; E.comp.ratio.value = 14;
      E.comp.attack.value = 0.002; E.comp.release.value = 0.16;
      E.post = ctx.createGain(); E.post.gain.value = 0.62;      // cancels the compressor's automatic make-up gain
      E.clip = ctx.createWaveShaper();                           // safety: linear to 0.6, then tanh knee, hard ceiling 0.97
      var n = 2049, curve = new Float32Array(n), i, x, ax, y;
      for (i = 0; i < n; i++) {
        x = (i / (n - 1)) * 2 - 1; ax = Math.abs(x);
        y = ax <= 0.6 ? ax : 0.6 + 0.37 * Math.tanh((ax - 0.6) / 0.37);
        curve[i] = x < 0 ? -y : y;
      }
      E.clip.curve = curve;
      E.master.connect(E.comp); E.comp.connect(E.post); E.post.connect(E.clip); E.clip.connect(E.mute);
    }
    E.mute.connect(ctx.destination);
    E.sfx = ctx.createGain(); E.sfx.gain.value = 0.7; E.sfx.connect(E.master);
    E.amb = ctx.createGain(); E.amb.connect(E.master);
    E.mus = ctx.createGain(); E.mus.connect(E.master);
    E.revIn = ctx.createGain();
    E.rev = ctx.createConvolver(); E.rev.buffer = E.noise.impulse;
    E.revOut = ctx.createGain(); E.revOut.gain.value = 0.5;
    E.revIn.connect(E.rev); E.rev.connect(E.revOut); E.revOut.connect(E.master);
    return E;
  }

  /* =====================================================================================================
     Voice: one triggered sound. Sources self-disconnect when they end; the voice frees when all have ended.
     ===================================================================================================== */
  function Voice(E, t, vol, pan, pitch, dest, revDest) {
    var c = E.ctx;
    this.E = E; this.ctx = c; this.t = t; this.p = pitch || 1; this.end = t; this.live = 0; this.srcs = [];
    this.freed = false; this.onfree = null; this.pr = 1; this.key = '';
    this.out = c.createGain(); this.out.gain.value = vol;
    this.send = c.createGain(); this.send.gain.value = 0.15;
    this.pan = null;
    if (pan && c.createStereoPanner) {
      this.pan = c.createStereoPanner(); this.pan.pan.value = pan < -1 ? -1 : pan > 1 ? 1 : pan;
      this.out.connect(this.pan); this.pan.connect(dest); this.pan.connect(this.send);
    } else { this.out.connect(dest); this.out.connect(this.send); }
    this.send.connect(revDest);
  }
  var VP = Voice.prototype;
  VP.wet = function (x) { this.send.gain.value = x; return this; };
  VP._track = function (src, node, endT) {
    var v = this;
    v.live++; v.srcs.push(src); if (endT > v.end) v.end = endT;
    src.onended = function () {
      try { src.disconnect(); if (node) node.disconnect(); } catch (e) { /* ignore */ }
      if (--v.live <= 0) v.free();
    };
  };
  VP.free = function () {
    if (this.freed) return; this.freed = true;
    try { this.out.disconnect(); this.send.disconnect(); if (this.pan) this.pan.disconnect(); } catch (e) { /* ignore */ }
    this.srcs.length = 0;
    if (this.onfree) this.onfree(this);
  };
  VP.kill = function () {                      // voice stealing: 30 ms fade then stop
    var now = this.ctx.currentTime, i;
    try {
      this.out.gain.cancelScheduledValues(now); this.out.gain.setTargetAtTime(0, now, 0.012);
      for (i = 0; i < this.srcs.length; i++) { try { this.srcs[i].stop(now + 0.07); } catch (e) { /* not started */ } }
    } catch (e2) { /* ignore */ }
  };
  // envelope shapes: default percussive (attack a, exp decay), 'swell' (slow rise, quick fall), 'hold' (a / sustain / r)
  function env(gp, t, dur, peak, o) {
    var a = o.a != null ? o.a : 0.004, r;
    if (peak < 0.0002) peak = 0.0002;
    if (o.env === 'swell') {
      r = o.r != null ? o.r : Math.min(0.07, dur * 0.25);
      gp.setValueAtTime(0, t); gp.linearRampToValueAtTime(peak * 0.06, t + Math.min(0.02, dur * 0.1));
      gp.exponentialRampToValueAtTime(peak, t + dur - r); gp.linearRampToValueAtTime(0, t + dur);
    } else if (o.env === 'hold') {
      r = o.r != null ? o.r : Math.min(0.1, dur * 0.4); if (a > dur * 0.5) a = dur * 0.5;
      if (r > dur - a) r = dur - a;
      gp.setValueAtTime(0, t); gp.linearRampToValueAtTime(peak, t + a);
      gp.setValueAtTime(peak, t + dur - r); gp.linearRampToValueAtTime(0, t + dur);
    } else {
      if (a > dur * 0.6) a = dur * 0.6;
      gp.setValueAtTime(0, t); gp.linearRampToValueAtTime(peak, t + a); gp.exponentialRampToValueAtTime(0.0001, t + dur);
    }
  }
  // oscillator with pitch glide. returns {s: osc, g: gain}
  VP.osc = function (type, f0, f1, at, dur, g, o) {
    o = o || NO;
    var c = this.ctx, t = this.t + at, p = this.p, s = c.createOscillator(), gn = c.createGain();
    s.type = type; s.frequency.setValueAtTime(clampF(f0 * p), t);
    if (f1 && f1 !== f0) s.frequency.exponentialRampToValueAtTime(clampF(f1 * p), t + dur * (o.sweep || 1));
    if (o.detune) s.detune.value = o.detune;
    env(gn.gain, t, dur, g, o);
    s.connect(gn); gn.connect(o.dest || this.out);
    s.start(t); s.stop(t + dur + 0.03); this._track(s, gn, t + dur + 0.03);
    return { s: s, g: gn };
  };
  // filtered noise with filter sweep. kind: white|pink|brown|crackle
  VP.nz = function (kind, ftype, f0, f1, q, at, dur, g, o) {
    o = o || NO;
    var c = this.ctx, t = this.t + at, p = this.p, s = c.createBufferSource(), f = c.createBiquadFilter(), gn = c.createGain();
    var b = this.E.noise[kind];
    s.buffer = b; s.loop = true; if (o.rate) s.playbackRate.value = o.rate;
    f.type = ftype; f.Q.value = q; f.frequency.setValueAtTime(clampF(f0 * p), t);
    if (f1 && f1 !== f0) {
      if (o.mid) {                               // rise-then-fall style sweep via a mid point
        f.frequency.exponentialRampToValueAtTime(clampF(o.mid * p), t + dur * (o.midAt || 0.4));
        f.frequency.exponentialRampToValueAtTime(clampF(f1 * p), t + dur);
      } else f.frequency.exponentialRampToValueAtTime(clampF(f1 * p), t + dur * (o.sweep || 1));
    }
    env(gn.gain, t, dur, g, o);
    s.connect(f); f.connect(gn); gn.connect(o.dest || this.out);
    s.start(t, Math.random() * (b.duration - 0.1)); s.stop(t + dur + 0.03);
    this._track(s, gn, t + dur + 0.03);
    return { s: s, g: gn, f: f };
  };
  // 2-operator FM: carrier fc0→fc1, modulator at ratio, index idx0→idx1
  VP.fm = function (fc0, fc1, ratio, idx0, idx1, at, dur, g, o) {
    o = o || NO;
    var c = this.ctx, t = this.t + at, p = this.p, car = c.createOscillator(), mod = c.createOscillator(),
      mg = c.createGain(), gn = c.createGain();
    fc0 = clampF(fc0 * p); fc1 = clampF((fc1 || fc0 / p) * p);
    car.frequency.setValueAtTime(fc0, t); car.frequency.exponentialRampToValueAtTime(fc1, t + dur);
    mod.frequency.setValueAtTime(clampF(fc0 * ratio), t); mod.frequency.exponentialRampToValueAtTime(clampF(fc1 * ratio), t + dur);
    mg.gain.setValueAtTime(Math.max(0.001, idx0 * fc0), t); mg.gain.linearRampToValueAtTime(Math.max(0.001, idx1 * fc1), t + dur);
    if (o.detune) car.detune.value = o.detune;
    env(gn.gain, t, dur, g, o);
    mod.connect(mg); mg.connect(car.frequency); car.connect(gn); gn.connect(o.dest || this.out);
    car.start(t); mod.start(t); car.stop(t + dur + 0.03); mod.stop(t + dur + 0.03);
    this._track(car, gn, t + dur + 0.03); this._track(mod, mg, t + dur + 0.03);
    return { s: car, g: gn };
  };
  // LFO into any AudioParam
  VP.lfo = function (type, f0, f1, depth, at, dur, param) {
    var c = this.ctx, t = this.t + at, s = c.createOscillator(), gn = c.createGain();
    s.type = type; s.frequency.setValueAtTime(f0, t); if (f1 && f1 !== f0) s.frequency.linearRampToValueAtTime(f1, t + dur);
    gn.gain.value = depth; s.connect(gn); gn.connect(param);
    s.start(t); s.stop(t + dur + 0.03); this._track(s, gn, t + dur + 0.03);
  };
  // an extra filter in front of the voice output (returned node is a valid o.dest)
  VP.filt = function (type, f0, f1, q, at, dur) {
    var c = this.ctx, t = this.t + at, f = c.createBiquadFilter();
    f.type = type; f.Q.value = q; f.frequency.setValueAtTime(clampF(f0), t);
    if (f1 && f1 !== f0) f.frequency.exponentialRampToValueAtTime(clampF(f1), t + dur);
    f.connect(this.out);
    return f;
  };
  // additive inharmonic partials: parts = [[ratio, gain, decayMul], ...]
  var P_CHIME = [[1, 1, 1], [2.76, 0.42, 0.55], [5.4, 0.2, 0.3], [8.93, 0.08, 0.18]];
  var P_BELL = [[0.5, 0.35, 1.2], [1, 1, 1], [1.19, 0.45, 0.8], [1.5, 0.3, 0.7], [2, 0.45, 0.55], [2.74, 0.25, 0.4], [4.07, 0.12, 0.25]];
  var P_CLANG = [[1, 1, 1], [1.48, 0.7, 0.8], [2.09, 0.55, 0.62], [2.83, 0.4, 0.45], [3.71, 0.28, 0.34], [4.63, 0.18, 0.25]];
  var P_GLASS = [[1, 1, 1], [1.59, 0.7, 0.7], [2.32, 0.6, 0.55], [2.97, 0.45, 0.4], [3.85, 0.3, 0.3]];
  VP.parts = function (f, parts, at, dur, g, o) {
    for (var i = 0; i < parts.length; i++) {
      var pr = parts[i];
      if (f * pr[0] * this.p < 15000) this.osc('sine', f * pr[0], 0, at, Math.max(0.03, dur * pr[2]), g * pr[1], o);
    }
  };
  // brass-like note: two detuned saws through a low-pass whose cutoff blooms with the attack
  VP.brass = function (f, at, dur, g, bright, o) {
    o = o || NO;
    var c = this.ctx, t = this.t + at, lp = c.createBiquadFilter(), gn = c.createGain(), i, s;
    f *= this.p; bright = bright || 5;
    lp.type = 'lowpass'; lp.Q.value = 1.1;
    lp.frequency.setValueAtTime(clampF(f * 1.2), t); lp.frequency.linearRampToValueAtTime(clampF(f * bright), t + 0.07);
    lp.frequency.setTargetAtTime(clampF(f * bright * 0.55), t + 0.07, 0.3);
    env(gn.gain, t, dur, g, { env: 'hold', a: o.a || 0.035, r: o.r || Math.min(0.16, dur * 0.4) });
    lp.connect(gn); gn.connect(this.out);
    for (i = 0; i < 2; i++) {
      s = c.createOscillator(); s.type = 'sawtooth'; s.frequency.value = f; s.detune.value = i ? 7 : -7;
      s.connect(lp); s.start(t); s.stop(t + dur + 0.03); this._track(s, i ? gn : lp, t + dur + 0.03);
    }
    if (dur > 0.35) this.lfo('sine', 5.2, 5.6, f * 0.004, at + 0.15, dur - 0.15, s.frequency);
  };

  /* =====================================================================================================
     Building blocks (each adds layers to a voice at offset `at`)
     ===================================================================================================== */
  function thump(v, at, f, dur, g) {            // body hit: sine drop + dull noise
    v.osc('sine', f, f * 0.34, at, dur, g, { a: 0.003 });
    v.nz('brown', 'lowpass', f * 6, f * 1.5, 0.7, at, dur * 0.7, g * 0.7, { a: 0.002 });
  }
  function swish(v, at, f0, mid, f1, dur, g, q) { // blade through air
    v.nz('white', 'bandpass', f0, f1, q || 1.6, at, dur, g, { mid: mid, midAt: 0.45, a: dur * 0.4 });
  }
  function clang(v, at, f, dur, g) {            // steel on steel
    v.parts(f, P_CLANG, at, dur, g * 0.45);
    v.nz('white', 'highpass', 3500, 0, 0.7, at, 0.03, g * 0.5, { a: 0.001 });
  }
  function twang(v, at, f, g) {                 // bowstring release
    var lp = v.filt('lowpass', 2600, 900, 0.8, at, 0.25);
    var o1 = v.osc('sawtooth', f * 1.12, f, at, 0.26, g * 0.6, { dest: lp, a: 0.002, sweep: 0.2 });
    v.lfo('sine', 46, 30, f * 0.06, at, 0.26, o1.s.frequency);
    v.osc('triangle', f * 2.02, f * 2, at, 0.16, g * 0.35, { dest: lp, a: 0.002 });
    v.nz('white', 'bandpass', 2200, 0, 1.2, at, 0.025, g * 0.6, { a: 0.001 });   // string slap on the bracer
    v.osc('triangle', 520, 300, at, 0.05, g * 0.3, { a: 0.001 });                 // limb knock
  }
  function whistle(v, at, dur, g, f) {          // arrow in flight
    f = f || 3000;
    v.nz('white', 'bandpass', f * 0.75, f * 1.5, 9, at, dur, g, { a: dur * 0.25 });
    v.nz('pink', 'bandpass', 900, 2000, 1.2, at, dur * 0.8, g * 0.6, { a: dur * 0.2 });
  }
  function thunk(v, at, g, heavy) {             // arrow biting into armour / flesh
    v.osc('sine', heavy ? 190 : 240, heavy ? 60 : 95, at, heavy ? 0.14 : 0.08, g, { a: 0.002 });
    v.osc('triangle', 640, 340, at, 0.045, g * 0.5, { a: 0.001 });
    v.nz('white', 'bandpass', heavy ? 1500 : 2200, 0, 1, at, 0.03, g * 0.55, { a: 0.001 });
    var w = v.osc('sine', 150, 135, at + 0.02, 0.18, g * 0.16, { a: 0.01 });      // shaft quiver
    v.lfo('sine', 34, 22, 18, at + 0.02, 0.18, w.s.frequency);
  }
  function boom(v, at, f, dur, g) {             // explosion body
    v.osc('sine', f, f * 0.3, at, dur, g, { a: 0.004 });
    v.nz('brown', 'lowpass', 1400, 140, 0.6, at, dur * 1.1, g * 0.9, { a: 0.004 });
    v.nz('white', 'bandpass', 1800, 600, 0.8, at, 0.09, g * 0.35, { a: 0.002 });
  }
  function crackle(v, at, dur, g, f, o) {       // fire crackle / ice splinters / leaf rustle
    v.nz('crackle', 'highpass', f || 1500, 0, 0.6, at, dur, g, o || NO);
  }
  function shimmer(v, at, dur, g, f, o) {       // airy glitter
    v.nz('white', 'bandpass', f || 7000, (f || 7000) * 1.4, 2.5, at, dur, g, o || NO);
  }
  function chime(v, at, f, dur, g) { v.parts(f, P_CHIME, at, dur, g * 0.6); }
  function zap(v, at, f0, f1, ratio, idx, dur, g) {      // detuned FM pair
    v.fm(f0, f1, ratio, idx, 0.4, at, dur, g * 0.55);
    v.fm(f0 * 1.013, f1 * 1.02, ratio, idx * 0.8, 0.3, at, dur, g * 0.45, { detune: 14 });
  }
  function darkSwell(v, at, dur, g) {           // reversed-sounding swell: grows then is cut off
    v.nz('pink', 'bandpass', 260, 1500, 2.8, at, dur, g, { env: 'swell' });
    v.osc('sawtooth', 58, 110, at, dur, g * 0.3, { env: 'swell', dest: v.filt('lowpass', 240, 900, 1.5, at, dur) });
    v.osc('sine', 220, 110, at, dur, g * 0.2, { env: 'swell' });
  }
  function pluck(v, at, f, dur, g) {            // soft woody pluck
    var lp = v.filt('lowpass', f * 6, f * 1.6, 0.9, at, dur * 0.5);
    v.osc('triangle', f * 1.01, f, at, dur, g, { dest: lp, a: 0.003, sweep: 0.1 });
    v.osc('sine', f * 2, 0, at, dur * 0.4, g * 0.3, { a: 0.002 });
    v.osc('triangle', 700, 420, at, 0.03, g * 0.35, { a: 0.001 });                // wooden knock
  }
  function rustle(v, at, dur, g) { v.nz('crackle', 'bandpass', 2600, 3400, 0.9, at, dur, g, { a: dur * 0.3 }); }
  function crack(v, at, g, f) {                 // sharp snap (ice, interrupt)
    v.nz('white', 'highpass', f || 2800, 0, 0.7, at, 0.045, g, { a: 0.001 });
    v.osc('square', 1900, 420, at, 0.03, g * 0.25, { a: 0.001 });
  }
  function shatter(v, at, f, dur, g) {          // glassy break
    v.parts(f, P_GLASS, at, dur, g * 0.3);
    v.parts(f * 1.37, P_GLASS, at + 0.015, dur * 0.7, g * 0.2);
    crackle(v, at, dur * 1.2, g * 0.6, 4200);
  }
  function crowd(v, at, dur, g, a, r) {         // many voices: three formant-ish noise bands with wobble
    var o = { env: 'hold', a: a, r: r };
    var n1 = v.nz('pink', 'bandpass', 620, 760, 0.9, at, dur, g, o);
    var n2 = v.nz('pink', 'bandpass', 1250, 1500, 1.1, at, dur, g * 0.75, { env: 'hold', a: a, r: r, rate: 1.21 });
    v.nz('white', 'bandpass', 2700, 3000, 1.4, at, dur, g * 0.22, { env: 'hold', a: a * 1.2, r: r, rate: 0.8 });
    v.lfo('sine', 3.1, 5.3, 70, at, dur, n1.f.frequency);
    v.lfo('sine', 4.7, 2.9, 160, at, dur, n2.f.frequency);
  }

  /* =====================================================================================================
     Sound definitions.  def(key, trim, priority, fn(v, x))   — flags: nv = no random pitch variation
     ===================================================================================================== */
  var DEF = Object.create(null);
  function def(key, trim, pr, fn, nv) { DEF[key] = { fn: fn, trim: trim, pr: pr, nv: !!nv }; }

  /* ---------- UI / match ---------- */
  def('click', 0.5, 2, function (v) {
    v.wet(0.04);
    v.osc('triangle', 980, 520, 0, 0.055, 0.6, { a: 0.001 });
    v.nz('white', 'bandpass', 3200, 0, 1.2, 0, 0.022, 0.4, { a: 0.001 });
    v.osc('sine', 190, 120, 0, 0.05, 0.4, { a: 0.002 });
  });
  def('hover', 0.22, 0, function (v) {
    v.wet(0.03);
    v.osc('sine', 1350, 1650, 0, 0.04, 0.5, { a: 0.006 });
    v.nz('white', 'bandpass', 5200, 0, 2, 0, 0.02, 0.15, { a: 0.003 });
  });
  def('start', 1, 3, function (v) {
    v.wet(0.3);
    thump(v, 0, 125, 0.34, 0.9);
    chime(v, 0.02, 293.7, 0.9, 0.5); chime(v, 0.11, 440, 0.9, 0.45); chime(v, 0.2, 587.3, 1.1, 0.4);
    shimmer(v, 0, 0.5, 0.07, 5500, { env: 'swell' });
  }, true);
  def('countdown', 0.9, 3, function (v) {
    v.wet(0.22);
    v.osc('sine', 880, 0, 0, 0.16, 0.6, { a: 0.002 });
    v.osc('triangle', 1760, 0, 0, 0.06, 0.25, { a: 0.001 });
    v.osc('sine', 220, 140, 0, 0.09, 0.5, { a: 0.002 });
    v.nz('white', 'bandpass', 2400, 0, 2, 0, 0.015, 0.25, { a: 0.001 });
  }, true);
  def('gate', 1, 4, function (v) {
    v.wet(0.3);
    // stone/iron grind (1.7 s), chain rattle, then the slam
    var g1 = v.nz('brown', 'bandpass', 210, 130, 1.6, 0, 1.75, 0.9, { env: 'hold', a: 0.12, r: 0.15 });
    v.lfo('sawtooth', 15, 22, 0.45, 0, 1.75, g1.g.gain);
    var g2 = v.nz('pink', 'bandpass', 820, 560, 3.2, 0, 1.75, 0.3, { env: 'hold', a: 0.2, r: 0.2 });
    v.lfo('square', 27, 19, 0.2, 0, 1.75, g2.g.gain);
    var ch = v.nz('crackle', 'highpass', 3200, 0, 0.8, 0.05, 1.6, 0.3, { env: 'hold', a: 0.1, r: 0.3 });
    v.lfo('square', 11, 14, 0.2, 0.05, 1.6, ch.g.gain);
    v.osc('sawtooth', 43, 61, 0, 1.75, 0.25, { env: 'hold', a: 0.2, r: 0.1, dest: v.filt('lowpass', 260, 0, 1, 0, 1) });
    thump(v, 1.72, 95, 0.6, 1.2);
    v.parts(196, P_CLANG, 1.72, 0.9, 0.22);
    v.nz('brown', 'lowpass', 500, 90, 0.7, 1.72, 0.9, 0.7, { a: 0.004 });
  }, true);
  def('fight', 1, 4, function (v) {
    v.wet(0.4);
    // war horn: D2 + D3 + A3 with a short rip up to the note
    v.brass(73.42, 0, 1.45, 0.5, 6, { a: 0.09, r: 0.4 });
    v.brass(146.83, 0.02, 1.4, 0.55, 5.5, { a: 0.08, r: 0.4 });
    v.brass(220, 0.05, 1.35, 0.4, 4.5, { a: 0.1, r: 0.4 });
    v.brass(293.66, 0.5, 0.9, 0.22, 4, { a: 0.2, r: 0.4 });
    v.nz('pink', 'bandpass', 500, 900, 0.8, 0, 1.3, 0.1, { env: 'hold', a: 0.05, r: 0.5 });   // breath
    thump(v, 0, 80, 0.5, 0.7);
  }, true);
  def('hit', 1, 1, function (v) {
    v.wet(0.08);
    thump(v, 0, 165, 0.15, 0.9);
    v.nz('white', 'bandpass', 2400, 1200, 0.9, 0, 0.035, 0.28, { a: 0.001 });
  });
  def('crit', 0.9, 2, function (v) {
    v.wet(0.16);
    thump(v, 0, 200, 0.24, 1);
    v.osc('sine', 68, 40, 0, 0.32, 0.6, { a: 0.004 });
    crack(v, 0, 0.6, 2000);
    v.parts(1180, P_CLANG, 0, 0.22, 0.13);
  });
  def('death', 1, 4, function (v) {
    v.wet(0.35);
    boom(v, 0, 92, 0.95, 1);
    v.osc('sine', 230, 68, 0.03, 0.8, 0.16, { a: 0.02 });
    // exhale
    v.nz('pink', 'bandpass', 1050, 330, 1.3, 0.14, 0.95, 0.42, { env: 'hold', a: 0.1, r: 0.7 });
    v.nz('white', 'bandpass', 2600, 1200, 1.6, 0.14, 0.7, 0.1, { env: 'hold', a: 0.08, r: 0.55 });
  });
  def('victory', 0.8, 4, function (v) {
    v.wet(0.4);
    // D major fanfare: A3 D4 F#4 | A4 — | D5 chord
    v.brass(220, 0, 0.15, 0.5); v.brass(293.66, 0.16, 0.15, 0.5); v.brass(369.99, 0.32, 0.15, 0.5);
    v.brass(440, 0.48, 0.32, 0.55);
    v.brass(293.66, 0.84, 1.35, 0.34, 5, { r: 0.6 }); v.brass(369.99, 0.84, 1.35, 0.3, 5, { r: 0.6 });
    v.brass(440, 0.84, 1.35, 0.3, 5, { r: 0.6 }); v.brass(587.33, 0.84, 1.35, 0.42, 4.5, { r: 0.6 });
    v.brass(146.83, 0.84, 1.35, 0.3, 5, { r: 0.6 });
    thump(v, 0.48, 118, 0.4, 0.6); thump(v, 0.84, 98, 0.7, 0.8);
    v.nz('white', 'highpass', 5200, 0, 0.7, 0.84, 1.4, 0.16, { a: 0.01 });        // cymbal wash
    chime(v, 0.84, 1174.7, 1.3, 0.2);
  }, true);
  def('defeat', 1, 4, function (v) {
    v.wet(0.45);
    // falling D minor phrase: A4 F4 D4 → low A2/D3
    v.brass(440, 0, 0.4, 0.42, 3); v.brass(349.23, 0.4, 0.4, 0.42, 3); v.brass(293.66, 0.8, 0.45, 0.42, 3);
    v.brass(233.08, 1.25, 1.5, 0.3, 2.6, { a: 0.08, r: 0.9 }); v.brass(146.83, 1.25, 1.5, 0.4, 3, { a: 0.08, r: 0.9 });
    v.brass(73.42, 1.25, 1.5, 0.4, 4, { a: 0.08, r: 0.9 });
    thump(v, 1.25, 70, 0.9, 0.9);
    v.nz('brown', 'lowpass', 300, 90, 0.7, 1.25, 1.4, 0.4, { a: 0.02 });
  }, true);
  def('error', 0.5, 1, function (v) {
    v.wet(0.02);
    var lp = v.filt('lowpass', 420, 0, 0.7, 0, 0.2);
    v.osc('square', 118, 96, 0, 0.17, 0.5, { env: 'hold', a: 0.012, r: 0.07, dest: lp });
    v.osc('sawtooth', 121, 99, 0, 0.17, 0.3, { env: 'hold', a: 0.012, r: 0.07, dest: lp });
  }, true);
  def('heal', 1, 1, function (v) {
    v.wet(0.35);
    chime(v, 0, 523.25, 0.6, 0.5); chime(v, 0.07, 659.25, 0.6, 0.45); chime(v, 0.14, 783.99, 0.8, 0.45);
    v.osc('sine', 261.6, 0, 0, 0.5, 0.25, { a: 0.03 });
    shimmer(v, 0, 0.45, 0.06, 6500, { a: 0.15 });
  });
  def('shield', 1, 1, function (v) {
    v.wet(0.3);
    v.osc('sine', 110, 175, 0, 0.5, 0.5, { env: 'hold', a: 0.05, r: 0.3 });
    chime(v, 0.03, 329.6, 0.9, 0.5); chime(v, 0.03, 493.9, 0.8, 0.35);
    v.nz('white', 'bandpass', 1800, 4600, 3, 0, 0.3, 0.2, { a: 0.12 });
  });
  def('stun', 1, 2, function (v) {
    v.wet(0.2);
    v.parts(610, P_CLANG, 0, 0.28, 0.35);
    thump(v, 0, 150, 0.12, 0.6);
    var w = v.osc('sine', 980, 640, 0.04, 0.55, 0.2, { a: 0.02 });                 // seeing-stars warble
    v.lfo('sine', 13, 7, 90, 0.04, 0.55, w.s.frequency);
    v.osc('sine', 1470, 960, 0.1, 0.4, 0.09, { a: 0.02 });
  });
  def('interrupt', 0.85, 2, function (v) {
    v.wet(0.15);
    crack(v, 0, 0.8, 1600);
    v.fm(1250, 180, 1.7, 5, 0.5, 0, 0.17, 0.5);
    v.osc('square', 420, 110, 0, 0.13, 0.3, { dest: v.filt('lowpass', 1800, 400, 1, 0, 0.13) });
    thump(v, 0, 140, 0.1, 0.5);
  });
  def('stealth', 1.6, 1, function (v) {
    v.wet(0.35);
    v.nz('pink', 'bandpass', 1500, 180, 2.2, 0, 0.6, 0.7, { a: 0.03 });
    v.osc('sine', 330, 82, 0, 0.55, 0.22, { a: 0.02 });
    v.nz('white', 'highpass', 6000, 0, 0.7, 0, 0.25, 0.08, { a: 0.02 });
  });
  def('blink', 1, 1, function (v) {
    v.wet(0.3);
    v.fm(420, 2500, 2.01, 3, 0.5, 0, 0.11, 0.45, { a: 0.01 });
    v.fm(2400, 760, 1.5, 2, 0.2, 0.11, 0.2, 0.4);
    v.nz('white', 'bandpass', 2600, 8500, 3, 0, 0.13, 0.3, { a: 0.05 });
    v.osc('sine', 150, 70, 0.11, 0.12, 0.5, { a: 0.003 });                         // arrival pop
  });
  def('trap', 1, 2, function (v) {
    v.wet(0.15);
    v.parts(820, P_CLANG, 0, 0.16, 0.4);
    v.osc('sine', 300, 950, 0, 0.07, 0.3, { a: 0.003 });                           // spring
    v.nz('white', 'bandpass', 2600, 0, 1, 0, 0.025, 0.6, { a: 0.001 });
    thump(v, 0.01, 170, 0.1, 0.5);
  });
  def('cheer', 1.4, 0, function (v) {
    v.wet(0.3);
    crowd(v, 0, 2.5, 0.8, 0.55, 1.4);
    v.nz('pink', 'bandpass', 900, 1700, 0.8, 0.1, 1.2, 0.35, { env: 'hold', a: 0.4, r: 0.7 });   // the "waaay" lift
  });
  def('gasp', 1.5, 0, function (v) {
    v.wet(0.3);
    v.nz('pink', 'bandpass', 1100, 2500, 1.1, 0, 0.5, 0.8, { env: 'hold', a: 0.2, r: 0.26 });
    v.nz('white', 'bandpass', 2600, 4800, 1.4, 0, 0.42, 0.2, { env: 'hold', a: 0.18, r: 0.2 });
    v.nz('pink', 'bandpass', 700, 500, 0.9, 0.42, 0.6, 0.3, { env: 'hold', a: 0.1, r: 0.45 });    // "ooooh" settle
  });

  /* ---------- generic ---------- */
  def('gen:cast', 0.6, 0, function (v, x) {
    var d = x.dur || 0.3; v.wet(0.25);
    v.nz('pink', 'bandpass', 500, 1600, 2, 0, d, 0.5, { env: 'swell' });
    v.osc('sine', 220, 440, 0, d, 0.2, { env: 'swell' });
  });
  def('gen:launch', 0.8, 1, function (v) { v.wet(0.12); swish(v, 0, 700, 3000, 1100, 0.2, 0.8); });
  def('gen:settle', 0.35, 0, function (v) {
    v.wet(0.25);
    v.osc('sine', 420, 300, 0, 0.14, 0.5, { a: 0.01 });
    v.nz('pink', 'bandpass', 1400, 700, 1.5, 0, 0.1, 0.25, { a: 0.01 });
  });

  /* ---------- FIRE: noisy whoosh + crackle and boom ---------- */
  def('fire:cast', 0.7, 0, function (v, x) {
    var d = x.dur || 0.3; v.wet(0.2);
    v.nz('pink', 'bandpass', 320, 1100, 1.2, 0, d, 0.5, { env: 'swell' });
    crackle(v, 0, d, 0.55, 1400, { env: 'hold', a: d * 0.5, r: 0.06 });
    v.osc('sine', 70, 150, 0, d, 0.22, { env: 'swell' });
  });
  def('fire:launch', 1, 1, function (v) {
    v.wet(0.18);
    v.nz('pink', 'bandpass', 420, 900, 0.9, 0, 0.42, 0.9, { mid: 2600, midAt: 0.3, a: 0.06 });
    v.nz('brown', 'lowpass', 900, 200, 0.7, 0, 0.35, 0.6, { a: 0.03 });
    crackle(v, 0, 0.4, 0.45, 1800);
    v.osc('sine', 210, 85, 0, 0.22, 0.45, { a: 0.01 });
  });
  def('fire:impact', 1, 2, function (v) {
    v.wet(0.28);
    boom(v, 0, 135, 0.5, 1);
    crackle(v, 0.02, 0.7, 0.5, 2000);
    v.nz('pink', 'bandpass', 2400, 500, 0.8, 0, 0.3, 0.4, { a: 0.004 });
  });

  /* ---------- FROST: glassy shimmer + crack ---------- */
  def('frost:cast', 0.6, 0, function (v, x) {
    var d = x.dur || 0.3, i, n = Math.max(2, Math.round(d * 6)); v.wet(0.35);
    shimmer(v, 0, d, 0.25, 7500, { env: 'swell' });
    for (i = 0; i < n; i++) v.parts(1900 + Math.random() * 1700, P_GLASS, (i / n) * d, 0.22, 0.12 + 0.12 * i / n);
  });
  def('frost:launch', 1, 1, function (v) {
    v.wet(0.25);
    v.nz('white', 'bandpass', 3600, 9500, 3, 0, 0.26, 0.6, { a: 0.05 });
    v.parts(1760, P_GLASS, 0, 0.35, 0.25); v.parts(2640, P_GLASS, 0.03, 0.25, 0.14);
    v.nz('pink', 'bandpass', 900, 2200, 1.2, 0, 0.2, 0.4, { a: 0.04 });
  });
  def('frost:impact', 1, 2, function (v) {
    v.wet(0.25);
    crack(v, 0, 0.9, 3000);
    shatter(v, 0.005, 2150, 0.38, 0.9);
    v.osc('sine', 190, 75, 0, 0.12, 0.6, { a: 0.002 });
  });

  /* ---------- ARCANE: detuned FM zap / warble ---------- */
  def('arcane:cast', 0.6, 0, function (v, x) {
    var d = x.dur || 0.3; v.wet(0.3);
    var a = v.fm(210, 340, 1.41, 1.5, 5, 0, d, 0.4, { env: 'swell' });
    var b = v.fm(213, 349, 1.41, 1.2, 4, 0, d, 0.3, { env: 'swell', detune: 16 });
    v.lfo('sine', 6, 13, 9, 0, d, a.s.frequency); v.lfo('sine', 7.3, 11, 7, 0, d, b.s.frequency);
    shimmer(v, 0, d, 0.07, 4500, { env: 'swell' });
  });
  def('arcane:launch', 1, 1, function (v) {
    v.wet(0.25);
    zap(v, 0, 950, 280, 2.7, 6, 0.24, 0.9);
    v.nz('white', 'bandpass', 3000, 1200, 2.5, 0, 0.12, 0.25, { a: 0.004 });
  });
  def('arcane:impact', 0.85, 2, function (v) {
    v.wet(0.3);
    zap(v, 0, 520, 115, 3.3, 8, 0.36, 0.9);
    v.osc('sine', 1320, 0, 0, 0.5, 0.16, { a: 0.003 }); v.osc('sine', 1337, 0, 0, 0.5, 0.14, { a: 0.003 });
    thump(v, 0, 140, 0.16, 0.6);
  });

  /* ---------- HOLY: bell-like additive chime ---------- */
  def('holy:cast', 0.6, 0, function (v, x) {
    var d = x.dur || 0.3; v.wet(0.4);
    var a = v.osc('sine', 392, 0, 0, d, 0.3, { env: 'swell' }), b = v.osc('sine', 587.3, 0, 0, d, 0.22, { env: 'swell' });
    v.osc('triangle', 784, 0, 0, d, 0.1, { env: 'swell' });
    v.lfo('sine', 5, 6, 3, 0, d, a.s.frequency); v.lfo('sine', 5.5, 6.2, 4, 0, d, b.s.frequency);
    shimmer(v, 0, d, 0.08, 8000, { env: 'swell' });
  });
  def('holy:launch', 1, 1, function (v) {
    v.wet(0.35);
    v.parts(784, P_BELL, 0, 0.5, 0.3); chime(v, 0.02, 1174.7, 0.45, 0.4);
    v.nz('white', 'highpass', 3000, 8000, 0.8, 0, 0.16, 0.2, { a: 0.03 });
  });
  def('holy:impact', 1, 2, function (v) {
    v.wet(0.38);
    chime(v, 0, 1046.5, 0.7, 0.45); chime(v, 0.01, 1318.5, 0.6, 0.35); chime(v, 0.02, 1568, 0.6, 0.3);
    v.osc('sine', 261.6, 0, 0, 0.4, 0.35, { a: 0.006 });
    v.nz('white', 'bandpass', 4200, 2000, 1, 0, 0.07, 0.3, { a: 0.002 });
  });

  /* ---------- SHADOW: dark reversed-swell whoosh ---------- */
  def('shadow:cast', 0.9, 0, function (v, x) { v.wet(0.35); darkSwell(v, 0, x.dur || 0.3, 0.6); });
  def('shadow:launch', 1, 1, function (v) {
    v.wet(0.35);
    darkSwell(v, 0, 0.32, 0.9);
    v.osc('sine', 120, 50, 0.3, 0.2, 0.6, { a: 0.004 });
    v.nz('pink', 'bandpass', 1300, 300, 2, 0.3, 0.25, 0.4, { a: 0.004 });
  });
  def('shadow:impact', 1, 2, function (v) {
    v.wet(0.3);
    v.osc('sine', 105, 36, 0, 0.42, 0.9, { a: 0.004 });
    v.nz('pink', 'bandpass', 700, 150, 1.6, 0, 0.36, 0.6, { a: 0.004 });
    v.fm(150, 70, 0.5, 4, 0.5, 0, 0.4, 0.3);
  });

  /* ---------- NATURE: soft woody pluck / rustle ---------- */
  def('nature:cast', 0.9, 0, function (v, x) {
    var d = x.dur || 0.3; v.wet(0.3);
    rustle(v, 0, d, 0.6); pluck(v, 0, 330, 0.25, 0.3); if (d > 0.5) pluck(v, d * 0.5, 440, 0.25, 0.3);
  });
  def('nature:launch', 1, 1, function (v) {
    v.wet(0.3);
    pluck(v, 0, 392, 0.3, 0.7); pluck(v, 0.06, 587.3, 0.25, 0.4);
    rustle(v, 0, 0.22, 0.5);
  });
  def('nature:impact', 1, 2, function (v) {
    v.wet(0.3);
    pluck(v, 0, 293.7, 0.32, 0.7); pluck(v, 0.05, 440, 0.3, 0.45);
    rustle(v, 0, 0.3, 0.5); thump(v, 0, 150, 0.1, 0.35);
  });

  /* ---------- PHYSICAL by class ---------- */
  // Vanguard: heavy greatsword
  def('phys_vanguard:cast', 1.0, 0, function (v, x) { v.wet(0.1); swish(v, 0, 300, 900, 500, x.dur || 0.25, 0.6, 1.2); });
  def('phys_vanguard:launch', 1, 1, function (v) {
    v.wet(0.12);
    swish(v, 0, 380, 2000, 600, 0.3, 0.9, 1.4);
    v.nz('brown', 'bandpass', 220, 180, 1, 0, 0.3, 0.5, { mid: 520, a: 0.12 });
  });
  def('phys_vanguard:impact', 1, 2, function (v) {
    v.wet(0.16);
    thump(v, 0, 125, 0.3, 1); clang(v, 0, 560, 0.4, 0.55);
    v.nz('white', 'bandpass', 1700, 700, 0.9, 0, 0.07, 0.35, { a: 0.001 });
  });
  // Shade: daggers
  def('phys_shade:cast', 1.0, 0, function (v, x) { v.wet(0.08); swish(v, 0, 1500, 3500, 2200, x.dur || 0.2, 0.5, 2.5); });
  def('phys_shade:launch', 1, 1, function (v) { v.wet(0.08); swish(v, 0, 1400, 5200, 2000, 0.13, 0.8, 2.6); });
  def('phys_shade:impact', 1, 2, function (v) {
    v.wet(0.1);
    v.nz('white', 'bandpass', 3000, 1100, 1.3, 0, 0.05, 0.7, { a: 0.001 });
    thump(v, 0, 210, 0.1, 0.7);
    v.parts(1650, P_CLANG, 0, 0.12, 0.1);
  });
  // Ranger: bow
  def('phys_ranger:cast', 0.6, 0, function (v, x) {              // draw: creaking limb + string tension
    var d = x.dur || 0.3; v.wet(0.08);
    var bp = v.filt('bandpass', 620, 980, 5, 0, d);
    var c1 = v.osc('sawtooth', 62, 98, 0, d, 0.9, { env: 'hold', a: d * 0.3, r: 0.05, dest: bp });
    v.lfo('square', 13, 24, 0.5, 0, d, c1.g.gain);
    v.nz('pink', 'bandpass', 1800, 2600, 4, 0, d, 0.12, { env: 'swell' });
  });
  def('phys_ranger:launch', 1, 1, function (v) { v.wet(0.1); twang(v, 0, 172, 0.9); whistle(v, 0.02, 0.24, 0.22); });
  def('phys_ranger:impact', 1, 2, function (v) { v.wet(0.1); thunk(v, 0, 0.9, false); });

  /* ---------- notable abilities ---------- */
  // Vanguard
  def('rending_blow:impact', 1, 2, function (v) {
    v.wet(0.16); thump(v, 0, 130, 0.28, 1); clang(v, 0, 520, 0.35, 0.4);
    v.nz('white', 'bandpass', 1300, 3400, 1.4, 0.01, 0.16, 0.5, { a: 0.02 });       // tearing rip
  });
  def('bull_rush:launch', 1, 2, function (v) {
    v.wet(0.15);
    v.nz('brown', 'lowpass', 180, 520, 0.8, 0, 0.45, 0.9, { env: 'swell' });         // thundering approach
    v.nz('pink', 'bandpass', 500, 1900, 1.2, 0, 0.45, 0.45, { env: 'swell' });
    thump(v, 0, 110, 0.12, 0.6); thump(v, 0.13, 115, 0.12, 0.65); thump(v, 0.25, 120, 0.12, 0.7);
    v.osc('sawtooth', 82, 128, 0, 0.42, 0.25, { env: 'swell', dest: v.filt('lowpass', 500, 1100, 2, 0, 0.42) });  // roar
  });
  def('bull_rush:impact', 0.75, 3, function (v) {
    v.wet(0.22); thump(v, 0, 115, 0.4, 1.1); clang(v, 0, 430, 0.4, 0.5);
    v.osc('sine', 58, 34, 0, 0.45, 0.6, { a: 0.004 });
    v.nz('white', 'bandpass', 1500, 500, 0.8, 0, 0.1, 0.4, { a: 0.001 });
  });
  def('crippling_sweep:launch', 1, 2, function (v) {
    v.wet(0.15);
    swish(v, 0, 360, 2200, 520, 0.24, 0.8, 1.4); swish(v, 0.17, 420, 2600, 480, 0.3, 0.9, 1.4);
    v.nz('brown', 'bandpass', 200, 170, 1, 0, 0.45, 0.5, { mid: 480, a: 0.15 });
  });
  def('executioners_arc:launch', 1, 2, function (v) {
    v.wet(0.15);
    swish(v, 0, 300, 2400, 420, 0.36, 1, 1.3);
    v.nz('brown', 'bandpass', 160, 140, 1, 0, 0.36, 0.7, { mid: 420, a: 0.16 });
    v.osc('sawtooth', 70, 110, 0, 0.3, 0.2, { env: 'swell', dest: v.filt('lowpass', 420, 0, 1, 0, 0.3) });
  });
  def('executioners_arc:impact', 0.72, 3, function (v) {
    v.wet(0.25); thump(v, 0, 120, 0.42, 1.1); clang(v, 0, 470, 0.55, 0.6);
    v.osc('sine', 62, 30, 0, 0.5, 0.7, { a: 0.004 });
    v.nz('white', 'bandpass', 1500, 3800, 1.3, 0.01, 0.2, 0.45, { a: 0.02 });
    crack(v, 0, 0.5, 1800);
  });
  def('skullcrack:impact', 0.85, 3, function (v) {
    v.wet(0.15);
    v.osc('triangle', 520, 250, 0, 0.07, 0.9, { a: 0.001 });                         // pommel on helm: hollow bonk
    v.parts(690, P_CLANG, 0, 0.3, 0.35); thump(v, 0, 170, 0.14, 0.8); crack(v, 0.005, 0.4, 1800);
  });
  def('iron_resolve:launch', 1, 2, function (v) {
    v.wet(0.3);
    clang(v, 0, 330, 0.9, 0.7); clang(v, 0.07, 247, 0.9, 0.45);
    v.osc('sine', 62, 98, 0, 0.6, 0.6, { env: 'hold', a: 0.08, r: 0.35 });
    v.nz('brown', 'lowpass', 300, 600, 0.8, 0, 0.5, 0.4, { env: 'hold', a: 0.1, r: 0.3 });
  });
  def('unbound:launch', 1, 3, function (v) {
    v.wet(0.3);
    crack(v, 0, 0.8, 2200); v.parts(940, P_CLANG, 0, 0.3, 0.3); v.parts(1410, P_CLANG, 0.04, 0.25, 0.22);   // chains snap
    v.nz('white', 'bandpass', 800, 7000, 2, 0.02, 0.35, 0.4, { a: 0.1 });            // release rush
    v.osc('sine', 196, 392, 0.02, 0.4, 0.3, { a: 0.02 }); v.osc('sine', 294, 588, 0.02, 0.4, 0.2, { a: 0.02 });
    thump(v, 0, 130, 0.18, 0.6);
  });
  // Arcanist
  def('ember_lance:impact', 1.05, 3, function (v) {
    v.wet(0.3); boom(v, 0, 140, 0.6, 1.1); crackle(v, 0.02, 0.9, 0.6, 1800);
    v.nz('pink', 'bandpass', 2600, 420, 0.8, 0, 0.4, 0.5, { a: 0.004 });
    v.osc('sine', 55, 30, 0, 0.5, 0.5, { a: 0.006 });
  });
  def('glacial_spike:launch', 1, 1, function (v) {
    v.wet(0.25);
    v.nz('white', 'bandpass', 3000, 10000, 3.5, 0, 0.22, 0.7, { a: 0.03 });
    v.parts(2090, P_GLASS, 0, 0.3, 0.28); crack(v, 0, 0.35, 3500);
    v.nz('pink', 'bandpass', 1000, 2600, 1.2, 0, 0.18, 0.4, { a: 0.03 });
  });
  def('frost_shackle:launch', 1, 3, function (v) {                                    // frost nova
    v.wet(0.35);
    v.nz('white', 'bandpass', 900, 8000, 1.2, 0, 0.4, 0.8, { a: 0.05 });
    v.nz('pink', 'lowpass', 500, 2500, 0.8, 0, 0.3, 0.5, { a: 0.04 });
    shatter(v, 0.06, 1800, 0.55, 0.8); crack(v, 0.05, 0.7, 2600);
    v.osc('sine', 150, 60, 0.03, 0.3, 0.6, { a: 0.005 });
  });
  def('stasis_prism:impact', 1, 3, function (v) {                                     // crystal seals shut
    v.wet(0.4);
    v.parts(1320, P_GLASS, 0, 0.8, 0.35); v.parts(1980, P_GLASS, 0.05, 0.7, 0.25); v.parts(2640, P_GLASS, 0.1, 0.6, 0.2);
    zap(v, 0, 300, 900, 2.01, 3, 0.18, 0.5);
    v.osc('sine', 110, 82, 0.1, 0.4, 0.4, { a: 0.01 });
    crack(v, 0.12, 0.3, 4000);
  });
  def('spell_rift:launch', 1, 3, function (v) {                                       // tearing the weave
    v.wet(0.3);
    zap(v, 0, 2200, 160, 1.73, 9, 0.22, 0.9);
    v.nz('white', 'bandpass', 5000, 700, 2.2, 0, 0.2, 0.5, { a: 0.003 });
    crack(v, 0, 0.5, 2400);
  });
  def('phase_step:launch', 1, 2, function (v) {
    v.wet(0.35);
    v.fm(380, 2700, 2.01, 3, 0.5, 0, 0.1, 0.45, { a: 0.01 });
    v.fm(2600, 700, 1.5, 2.5, 0.2, 0.1, 0.22, 0.4);
    v.nz('white', 'bandpass', 2400, 9000, 3, 0, 0.12, 0.3, { a: 0.05 });
    v.osc('sine', 160, 70, 0.1, 0.13, 0.5, { a: 0.003 });
    v.osc('sine', 1320, 0, 0.1, 0.4, 0.12, { a: 0.003 }); v.osc('sine', 1335, 0, 0.1, 0.4, 0.1, { a: 0.003 });   // ward hum
  });
  // Shade
  def('viper_strike:launch', 1, 1, function (v) {
    v.wet(0.08); swish(v, 0, 1500, 5400, 2100, 0.11, 0.8, 2.6); swish(v, 0.09, 1700, 6000, 2300, 0.11, 0.8, 2.6);
  });
  def('viper_strike:impact', 1, 2, function (v) {
    v.wet(0.12);
    v.nz('white', 'bandpass', 3000, 1100, 1.3, 0, 0.05, 0.7, { a: 0.001 }); thump(v, 0, 210, 0.1, 0.7);
    v.nz('white', 'bandpass', 3300, 1200, 1.3, 0.08, 0.05, 0.7, { a: 0.001 }); thump(v, 0.08, 190, 0.1, 0.7);
    v.nz('white', 'bandpass', 6500, 4800, 4, 0.1, 0.32, 0.22, { a: 0.04 });          // venom hiss
  });
  def('nerve_strike:impact', 1, 3, function (v) {
    v.wet(0.18);
    thump(v, 0, 185, 0.16, 0.9); v.nz('white', 'bandpass', 2600, 1000, 1.3, 0, 0.04, 0.5, { a: 0.001 });
    var w = v.osc('sine', 1250, 720, 0.03, 0.4, 0.2, { a: 0.01 }); v.lfo('sine', 16, 8, 110, 0.03, 0.4, w.s.frequency);
    v.osc('sine', 80, 45, 0, 0.25, 0.5, { a: 0.004 });
  });
  def('shadowstep:launch', 1, 2, function (v) {
    v.wet(0.4);
    darkSwell(v, 0, 0.26, 0.9);
    v.osc('sine', 130, 48, 0.25, 0.22, 0.7, { a: 0.004 });
    v.nz('pink', 'bandpass', 1700, 260, 2.2, 0.25, 0.3, 0.6, { a: 0.004 });
    v.nz('white', 'highpass', 5000, 0, 0.7, 0.25, 0.1, 0.12, { a: 0.003 });
  });
  def('throat_jab:impact', 1, 3, function (v) {
    v.wet(0.1);
    thump(v, 0, 230, 0.09, 0.8); crack(v, 0, 0.5, 2000);
    v.nz('pink', 'bandpass', 900, 380, 3, 0.02, 0.16, 0.5, { a: 0.01 });             // choked gulp
    v.osc('square', 260, 120, 0.02, 0.1, 0.18, { dest: v.filt('lowpass', 900, 300, 1, 0.02, 0.1) });
  });
  def('veil:launch', 1.5, 2, function (v) {
    v.wet(0.45);
    v.nz('pink', 'bandpass', 1900, 150, 2.4, 0, 0.75, 0.8, { a: 0.03 });
    v.osc('sine', 392, 73, 0, 0.7, 0.25, { a: 0.02 });
    v.nz('white', 'highpass', 6500, 0, 0.7, 0, 0.3, 0.1, { a: 0.02 });
    v.fm(180, 60, 0.5, 3, 0.2, 0, 0.6, 0.18, { a: 0.03 });
  });
  def('phantom_guard:launch', 1, 2, function (v) {
    v.wet(0.4);
    darkSwell(v, 0, 0.22, 0.7);
    v.osc('sine', 98, 0, 0.2, 0.7, 0.6, { a: 0.01 }); v.osc('sine', 147.5, 0, 0.2, 0.6, 0.3, { a: 0.01 });
    v.parts(392, P_BELL, 0.2, 0.7, 0.14);                                             // hollow ghost bell
    v.nz('pink', 'bandpass', 500, 220, 3, 0.2, 0.5, 0.4, { a: 0.02 });
  });
  // Lightwarden
  def('mending_light:impact', 1, 2, function (v) {
    v.wet(0.4);
    chime(v, 0, 523.25, 0.7, 0.5); chime(v, 0.06, 659.25, 0.7, 0.45); chime(v, 0.12, 783.99, 0.7, 0.42); chime(v, 0.18, 1046.5, 0.9, 0.4);
    v.osc('sine', 261.6, 0, 0, 0.6, 0.3, { a: 0.03 }); v.osc('sine', 392, 0, 0, 0.6, 0.18, { a: 0.03 });
    shimmer(v, 0, 0.5, 0.07, 7000, { a: 0.15 });
  }, true);
  def('renewing_bloom:launch', 1, 2, function (v) {
    v.wet(0.35);
    pluck(v, 0, 392, 0.35, 0.6); pluck(v, 0.07, 493.9, 0.35, 0.5); pluck(v, 0.14, 587.3, 0.4, 0.5);
    rustle(v, 0, 0.35, 0.45);
    v.osc('sine', 784, 0, 0.14, 0.4, 0.12, { a: 0.01 });
  }, true);
  def('aegis_of_dawn:launch', 1, 2, function (v) {
    v.wet(0.35);
    v.osc('sine', 98, 196, 0, 0.5, 0.5, { env: 'hold', a: 0.05, r: 0.3 });
    v.parts(392, P_BELL, 0.03, 1.0, 0.3); chime(v, 0.03, 587.3, 0.9, 0.35); chime(v, 0.08, 784, 0.8, 0.25);
    v.nz('white', 'bandpass', 1600, 5200, 3, 0, 0.32, 0.25, { a: 0.14 });
  }, true);
  def('radiant_lash:launch', 1, 1, function (v) {
    v.wet(0.3);
    v.nz('white', 'bandpass', 1500, 9000, 2.2, 0, 0.14, 0.6, { a: 0.07 });           // whip of light
    crack(v, 0.12, 0.6, 3500);
    chime(v, 0.12, 1568, 0.35, 0.4); v.parts(1046.5, P_BELL, 0.12, 0.3, 0.14);
  });
  def('radiant_lash:impact', 1, 2, function (v) {
    v.wet(0.32);
    chime(v, 0, 1318.5, 0.5, 0.45); chime(v, 0.01, 1975.5, 0.4, 0.3);
    crackle(v, 0, 0.4, 0.4, 3000);                                                   // searing sizzle
    v.osc('sine', 220, 110, 0, 0.14, 0.5, { a: 0.003 });
    v.nz('white', 'bandpass', 4200, 2000, 1, 0, 0.06, 0.4, { a: 0.002 });
  });
  def('purify:launch', 1.4, 2, function (v) {
    v.wet(0.4);
    var f = [783.99, 987.77, 1174.7, 1568, 1975.5], i;
    for (i = 0; i < f.length; i++) chime(v, i * 0.045, f[i], 0.45, 0.4 - i * 0.03);
    v.nz('white', 'highpass', 4000, 9000, 0.8, 0, 0.3, 0.14, { a: 0.1 });
  }, true);
  def('blinding_radiance:launch', 0.72, 3, function (v) {
    v.wet(0.45);
    v.nz('white', 'highpass', 900, 5000, 0.7, 0, 0.5, 0.8, { a: 0.004 });            // flash
    v.parts(880, P_BELL, 0, 1.1, 0.3); v.parts(1318.5, P_BELL, 0, 0.9, 0.22); v.parts(1760, P_BELL, 0.01, 0.8, 0.16);
    v.osc('sine', 3520, 3400, 0.05, 0.9, 0.05, { a: 0.1 });                           // ear-ring
    thump(v, 0, 150, 0.2, 0.7);
  });
  // Ranger
  def('piercing_shot:launch', 1, 2, function (v) {
    v.wet(0.14);
    twang(v, 0, 138, 1); v.osc('sine', 100, 55, 0, 0.14, 0.6, { a: 0.003 });
    whistle(v, 0.02, 0.34, 0.3, 2600);
  });
  def('piercing_shot:impact', 0.78, 3, function (v) {
    v.wet(0.16); thunk(v, 0, 1, true); thump(v, 0, 135, 0.22, 0.8);
    v.nz('white', 'bandpass', 1200, 3200, 1.4, 0.005, 0.12, 0.35, { a: 0.015 });
  });
  def('quick_volley:launch', 1, 2, function (v) {
    v.wet(0.1);
    twang(v, 0, 180, 0.75); twang(v, 0.085, 192, 0.75); twang(v, 0.17, 204, 0.8);
    whistle(v, 0.02, 0.36, 0.2, 3300);
  });
  def('hobbling_shot:impact', 1, 2, function (v) {
    v.wet(0.12); thunk(v, 0, 0.9, false);
    v.osc('triangle', 300, 150, 0.01, 0.09, 0.5, { a: 0.002 });                       // bone/greave knock
    v.nz('brown', 'lowpass', 600, 200, 0.8, 0.02, 0.16, 0.5, { a: 0.01 });           // stumble scuff
  });
  def('amber_trap:launch', 1, 1, function (v) {                                        // toss + clack on the sand
    v.wet(0.15);
    swish(v, 0, 600, 2000, 800, 0.2, 0.5, 1.5);
    v.parts(760, P_CLANG, 0.2, 0.14, 0.35); thump(v, 0.2, 180, 0.09, 0.5);
    rustle(v, 0.2, 0.15, 0.4);
  });
  def('amber_trap:impact', 1, 3, function (v) {                                        // snap + resin hardening
    v.wet(0.3);
    v.parts(820, P_CLANG, 0, 0.16, 0.4); v.nz('white', 'bandpass', 2600, 0, 1, 0, 0.025, 0.6, { a: 0.001 });
    v.nz('pink', 'bandpass', 400, 1800, 2.5, 0.03, 0.3, 0.5, { env: 'swell' });      // glooping rise
    v.parts(990, P_GLASS, 0.3, 0.5, 0.3); v.parts(1485, P_GLASS, 0.33, 0.4, 0.2);
    pluck(v, 0.3, 247, 0.3, 0.5);
  });
  def('vault:launch', 1, 2, function (v) {
    v.wet(0.1);
    thump(v, 0, 170, 0.09, 0.6);                                                      // push-off
    v.nz('pink', 'bandpass', 500, 700, 1.1, 0.02, 0.36, 0.7, { mid: 2400, midAt: 0.4, a: 0.12 });   // cloak rush
    v.nz('brown', 'lowpass', 500, 300, 0.8, 0.02, 0.3, 0.3, { a: 0.1 });
  });
  def('wild_aspect:launch', 1, 2, function (v) {
    v.wet(0.3);
    var lp = v.filt('lowpass', 500, 1500, 3, 0, 0.5);                                 // beast growl
    var g = v.osc('sawtooth', 78, 118, 0, 0.55, 0.5, { env: 'hold', a: 0.1, r: 0.25, dest: lp });
    v.lfo('sawtooth', 27, 38, 0.3, 0, 0.55, g.g.gain);
    v.nz('pink', 'bandpass', 700, 1500, 2, 0, 0.5, 0.3, { env: 'hold', a: 0.1, r: 0.25 });
    rustle(v, 0, 0.5, 0.5); pluck(v, 0.05, 196, 0.4, 0.5); pluck(v, 0.15, 293.7, 0.4, 0.4);
  });
  // auto attacks ('auto' id) — class comes from opts.cls when given
  def('auto:launch', 0.6, 0, function (v) { v.wet(0.08); swish(v, 0, 700, 3200, 1100, 0.17, 0.8, 1.8); });
  def('auto:impact', 0.75, 1, DEF.hit.fn);

  /* ability id + phase → [definition key, extra, volume multiplier] */
  var PHASES = { cast: 1, launch: 1, impact: 1 };
  function abilityKey(id, phase, opts) {
    var ph = PHASES[phase] ? phase : 'impact';
    var ab = (G.ABILITIES && typeof id === 'string' && Object.prototype.hasOwnProperty.call(G.ABILITIES, id)) ? G.ABILITIES[id] : null;
    var k = id + ':' + ph, cls = (opts && opts.cls) || (ab && ab.cls);
    if (DEF[k]) return k;
    if (id === 'auto' && cls === 'ranger') return 'phys_ranger:' + ph;
    if (ab) {
      // self-only buffs: the 'launch' sound is the whole event; 'impact' is just a soft settle so calling both never doubles
      if (ph === 'impact' && (ab.target === 'self' || ab.target === 'dir') && !(ab.fx && ab.fx[0] && ab.fx[0].t === 'aoe')) return 'gen:settle';
      if (ab.school === 'physical') { k = 'phys_' + cls + ':' + ph; if (DEF[k]) return k; }
      k = ab.school + ':' + ph; if (DEF[k]) return k;
    }
    return ph === 'cast' ? 'gen:cast' : ph === 'launch' ? 'gen:launch' : 'hit';
  }

  /* trigger a defined sound on an env at time t (pure — used live and offline) */
  function trigger(E, key, t, o) {
    var d = DEF[key]; if (!d) return null;
    o = o || NO;
    var v = new Voice(E, t, (o.vol == null ? 1 : o.vol) * d.trim, o.pan || 0, o.pitch || 1, o.dest || E.sfx, o.rev || E.revIn);
    v.pr = d.pr; v.key = key;
    d.fn(v, o.x || NO);
    if (!v.live) v.free();
    return v;
  }

  /* =====================================================================================================
     Ambience: crowd bed + low music.  A "layer" per mode, cross-faded; notes scheduled with lookahead.
     ===================================================================================================== */
  var MODES = {
    arena: { step: 60 / 76 / 4, steps: 32 },
    menu: { step: 60 / 60 / 4, steps: 32 }
  };
  var D4 = 293.66;
  function semi(n) { return D4 * Math.pow(2, n / 12); }
  // arena motifs (D phrygian/aeolian colour): [step, semitones from D4, length in steps]
  var ARENA_PHRASES = [
    null,
    [[0, 0, 6], [8, 3, 3], [12, 1, 3], [16, 0, 10]],
    null,
    [[0, 7, 6], [8, 8, 3], [12, 7, 3], [16, 5, 4], [22, 3, 8]],
    null,
    [[4, -5, 4], [10, 0, 4], [16, 1, 6], [24, 0, 8]],
    [[0, 0, 6], [8, 3, 3], [12, 5, 3], [16, 7, 10]],
    [[0, 12, 8], [10, 10, 3], [14, 8, 3], [18, 7, 10]]
  ];
  var ARENA_LOW = { 0: 1, 6: 0.6, 16: 0.9, 22: 0.6, 28: 0.7, 30: 0.8 };
  var ARENA_MID = { 10: 0.5, 13: 0.4, 26: 0.5 };
  var ARENA_RIM = { 4: 0.5, 12: 0.5, 20: 0.5, 27: 0.35 };
  // menu motifs (D dorian, harp/bell)
  var MENU_PHRASES = [
    [[0, 0, 8], [6, 7, 8], [12, 10, 8], [20, 9, 10]],
    null,
    [[0, 12, 8], [8, 10, 6], [14, 7, 6], [20, 3, 6], [26, 2, 6]],
    [[2, -5, 8], [10, 0, 8], [18, 3, 8], [24, 5, 8]],
    null,
    [[0, 7, 12], [16, 5, 12]],
    [[0, 0, 8], [6, 7, 8], [12, 10, 8], [20, 14, 10]],
    null
  ];
  var MENU_PADS = [[-12, -5, 2], [-16, -9, 0], [-12, -5, 3], [-14, -7, 2]];   // Dm(add9)-ish, Bb, Dm, C

  function taiko(v, f, vel) {
    v.wet(0.3);
    v.osc('sine', f * 1.9, f, 0, 0.42, vel, { a: 0.003, sweep: 0.12 });
    v.osc('triangle', f * 2.9, f * 1.6, 0, 0.1, vel * 0.3, { a: 0.002 });
    v.nz('brown', 'lowpass', 700, 160, 0.7, 0, 0.16, vel * 0.5, { a: 0.002 });
    v.nz('white', 'bandpass', 1500, 700, 1, 0, 0.02, vel * 0.18, { a: 0.001 });   // stick
  }
  function rim(v, vel) {
    v.wet(0.35);
    v.osc('triangle', 860, 700, 0, 0.035, vel, { a: 0.001 });
    v.nz('white', 'bandpass', 1900, 0, 2.5, 0, 0.02, vel * 0.5, { a: 0.001 });
  }
  function reed(v, f, dur, g) {                 // dark breathy lead (duduk-ish)
    v.wet(0.6);
    var lp = v.filt('lowpass', f * 2.2, f * 3, 0.8, 0, dur * 0.4);
    var a = v.osc('triangle', f, 0, 0, dur, g, { env: 'hold', a: 0.09, r: Math.min(0.5, dur * 0.5), dest: lp });
    v.osc('sawtooth', f, 0, 0, dur, g * 0.18, { env: 'hold', a: 0.14, r: Math.min(0.5, dur * 0.5), dest: lp, detune: 5 });
    v.lfo('sine', 4.6, 5.4, f * 0.006, 0.15, Math.max(0.05, dur - 0.15), a.s.frequency);
    v.nz('pink', 'bandpass', f * 2, 0, 1.5, 0, dur, g * 0.12, { env: 'hold', a: 0.05, r: dur * 0.5 });
  }
  function harp(v, f, dur, g) {
    v.wet(0.7);
    var lp = v.filt('lowpass', f * 5, f * 1.5, 0.7, 0, dur * 0.4);
    v.osc('triangle', f, 0, 0, dur, g, { a: 0.006, dest: lp });
    v.osc('sine', f * 2, 0, 0, dur * 0.5, g * 0.25, { a: 0.004 });
    v.osc('sine', f * 3.01, 0, 0, dur * 0.25, g * 0.08, { a: 0.003 });
  }
  function pad(v, f, dur, g) {
    v.wet(0.5);
    v.osc('sine', f, 0, 0, dur, g, { env: 'hold', a: dur * 0.35, r: dur * 0.45 });
    v.osc('triangle', f * 1.003, 0, 0, dur, g * 0.3, { env: 'hold', a: dur * 0.4, r: dur * 0.45 });
  }
  function musVoice(E, L, t, vol) { return new Voice(E, t, vol * L.lvl, 0, 1, L.mus, L.rev); }

  function createLayer(E, mode, t) {
    var c = E.ctx, L = { mode: mode, cfg: MODES[mode], step: 0, nextT: t + 0.08, nextMod: t, nextCheer: t + rnd(7, 14), srcs: [], nodes: [], mods: [] };
    L.g = c.createGain(); L.g.gain.value = 0; L.g.connect(E.amb);        // layer fader (dry)
    L.rev = c.createGain(); L.rev.gain.value = 0; L.rev.connect(E.revIn); // layer fader (reverb sends)
    L.amb = c.createGain(); L.amb.connect(L.g);
    L.mus = c.createGain(); L.mus.connect(L.g);
    L.lvl = mode === 'arena' ? 0.13 : 0.2;                               // music sits far under the SFX
    L.nodes.push(L.g, L.rev, L.amb, L.mus);
    function noiseBed(kind, ftype, f, q, gain, rate) {
      var s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain(), b = E.noise[kind];
      s.buffer = b; s.loop = true; s.playbackRate.value = rate;
      fl.type = ftype; fl.frequency.value = f; fl.Q.value = q; g.gain.value = gain;
      s.connect(fl); fl.connect(g); g.connect(L.amb); s.start(t, Math.random() * (b.duration - 0.2));
      L.srcs.push(s); L.nodes.push(fl, g); L.mods.push({ g: g, f: fl, base: gain, f0: f });
    }
    function drone(type, f, gain, dest, det) {
      var s = c.createOscillator(), g = c.createGain();
      s.type = type; s.frequency.value = f; if (det) s.detune.value = det; g.gain.value = gain * L.lvl;
      s.connect(g); g.connect(dest); s.start(t); L.srcs.push(s); L.nodes.push(g);
      return s;
    }
    var lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.8; lp.connect(L.mus); L.nodes.push(lp); L.droneLp = lp;
    if (mode === 'arena') {
      // crowd murmur: three bands of pink noise, each wandering independently
      noiseBed('pink', 'bandpass', 520, 0.7, 0.34, 0.83);
      noiseBed('pink', 'bandpass', 1150, 0.9, 0.2, 1.17);
      noiseBed('pink', 'bandpass', 2300, 1.2, 0.06, 1.0);
      noiseBed('brown', 'lowpass', 140, 0.7, 0.14, 0.9);               // stadium rumble
      lp.frequency.value = 170;
      drone('sawtooth', 36.71, 0.34, lp, -6); drone('sawtooth', 73.42, 0.2, lp, 7); drone('sine', 110, 0.07, lp, 0);
    } else {
      noiseBed('brown', 'bandpass', 380, 0.5, 0.06, 0.8);                // distant wind in the empty stands
      noiseBed('pink', 'bandpass', 900, 0.6, 0.02, 1.1);
      lp.frequency.value = 380;
      drone('sine', 73.42, 0.3, lp, 0); drone('sine', 110.3, 0.13, lp, 0); drone('triangle', 146.83, 0.06, lp, 5);
    }
    return L;
  }
  // slow random amplitude / colour drift of the beds and the drone filter (call every ~0.9 s of timeline)
  function scheduleMod(L, t) {
    var i, m;
    for (i = 0; i < L.mods.length; i++) {
      m = L.mods[i];
      m.g.gain.setTargetAtTime(m.base * rnd(0.5, 1.15), t, rnd(0.5, 1.1));
      m.f.frequency.setTargetAtTime(m.f0 * rnd(0.86, 1.16), t, 1.2);
    }
    L.droneLp.frequency.setTargetAtTime((L.mode === 'arena' ? 170 : 380) * rnd(0.8, 1.35), t, 2);
  }
  // one 16th-note step of music at absolute time t
  function scheduleStep(E, L, t) {
    var n = L.cfg.steps, s = L.step % n, loop = Math.floor(L.step / n), sd = L.cfg.step, ph, i, nt, v, h = (Math.random() - 0.5) * 0.008;
    if (L.mode === 'arena') {
      if (ARENA_LOW[s]) { v = musVoice(E, L, t + h, 1); taiko(v, 50, ARENA_LOW[s] * rnd(0.85, 1)); }
      if (ARENA_MID[s]) { v = musVoice(E, L, t + h, 1); taiko(v, 76, ARENA_MID[s] * rnd(0.8, 1)); }
      if (ARENA_RIM[s]) { v = musVoice(E, L, t + h, 1); rim(v, ARENA_RIM[s] * 0.5); }
      if (loop % 4 === 3 && s >= 24 && s <= 27) { v = musVoice(E, L, t + h, 1); taiko(v, 64, 0.3 + (s - 24) * 0.12); }   // fill
      if (s === 0 || s === 16) { v = musVoice(E, L, t, 1); v.wet(0.2); v.osc('sine', 73.42, 0, 0, 1.1, 0.45, { a: 0.02 }); }
      ph = ARENA_PHRASES[loop % ARENA_PHRASES.length];
      if (ph) for (i = 0; i < ph.length; i++) { nt = ph[i]; if (nt[0] === s) { v = musVoice(E, L, t, 1); reed(v, semi(nt[1]) / 2, nt[2] * sd * 1.05, 0.34); } }
    } else {
      ph = MENU_PHRASES[loop % MENU_PHRASES.length];
      if (ph) for (i = 0; i < ph.length; i++) { nt = ph[i]; if (nt[0] === s) { v = musVoice(E, L, t + h, 1); harp(v, semi(nt[1]), nt[2] * sd * 1.6, 0.4); } }
      if (s === 0) {
        ph = MENU_PADS[loop % MENU_PADS.length];
        for (i = 0; i < ph.length; i++) { v = musVoice(E, L, t, 1); pad(v, semi(ph[i]), n * sd * 1.05, 0.2); }
      }
    }
    L.step++;
  }
  function killLayer(L, t, delayMs) {
    var i;
    for (i = 0; i < L.srcs.length; i++) { try { L.srcs[i].stop(t); } catch (e) { /* ignore */ } }
    setTimeout(function () {
      var j;
      for (j = 0; j < L.srcs.length; j++) { try { L.srcs[j].disconnect(); } catch (e) { /* ignore */ } }
      for (j = 0; j < L.nodes.length; j++) { try { L.nodes[j].disconnect(); } catch (e2) { /* ignore */ } }
    }, delayMs);
  }

  /* =====================================================================================================
     Live engine state
     ===================================================================================================== */
  var ctx = null, E = null, failed = false;
  var muted = false, volume = 1, wantMode = 'off', layer = null, dying = [], timer = null;
  var voices = [], lastAt = Object.create(null), resumeAskedAt = 0, hiddenBound = false;
  try { muted = window.localStorage.getItem(STORE_KEY) === '1'; } catch (e) { /* storage unavailable */ }

  function hidden() { return typeof document !== 'undefined' && document.hidden; }
  function tryResume() {
    if (!ctx || ctx.state !== 'suspended' || hidden() || muted) return;
    try { var p = ctx.resume(); if (p && p.catch) p.catch(function () { /* autoplay blocked */ }); } catch (e) { /* ignore */ }
  }
  function tick() {
    if (!E || !layer || muted || ctx.state !== 'running') return;
    try {
      var now = ctx.currentTime, L = layer;
      if (L.nextT < now) L.nextT = now + 0.06;                          // after a pause: never burst-schedule the past
      while (L.nextT < now + 0.35) { scheduleStep(E, L, L.nextT); L.nextT += L.cfg.step; }
      if (now >= L.nextMod) { scheduleMod(L, now); L.nextMod = now + rnd(0.7, 1.2); }
      if (L.mode === 'arena' && now >= L.nextCheer) {                   // occasional distant cheer / murmur swell
        trigger(E, Math.random() < 0.8 ? 'cheer' : 'gasp', now + 0.05, { vol: rnd(0.1, 0.22), pitch: rnd(0.8, 0.95), pan: rnd(-0.6, 0.6), dest: L.amb, rev: L.rev });
        L.nextCheer = now + rnd(9, 22);
      }
    } catch (e) { /* never throw from the scheduler */ }
  }
  function syncRun() {                                                   // run scheduler only when audible
    if (!ctx) return;
    var run = !muted && !hidden();
    if (run) {
      tryResume();
      if (!timer) timer = setInterval(tick, 100);
    } else {
      if (timer) { clearInterval(timer); timer = null; }
      setTimeout(function () {                                           // let the mute fade finish, then stop the clock
        if ((muted || hidden()) && ctx && ctx.state === 'running') { try { ctx.suspend(); } catch (e) { /* ignore */ } }
      }, muted && !hidden() ? 150 : 0);
    }
  }
  function applyAmbience() {
    if (!E) return;
    var now = ctx.currentTime, FADE = 1.5, L;
    if (layer && layer.mode === wantMode) return;
    if (layer) {                                                         // fade the old layer out
      L = layer; layer = null;
      L.g.gain.cancelScheduledValues(now); L.g.gain.setValueAtTime(L.g.gain.value, now); L.g.gain.linearRampToValueAtTime(0, now + FADE);
      L.rev.gain.cancelScheduledValues(now); L.rev.gain.setValueAtTime(L.rev.gain.value, now); L.rev.gain.linearRampToValueAtTime(0, now + FADE);
      killLayer(L, now + FADE + 0.1, (FADE + 0.4) * 1000);   // disconnect only after the fade has finished
    }
    if (wantMode === 'arena' || wantMode === 'menu') {
      L = createLayer(E, wantMode, now);
      L.g.gain.setValueAtTime(0, now); L.g.gain.linearRampToValueAtTime(1, now + FADE);
      L.rev.gain.setValueAtTime(0, now); L.rev.gain.linearRampToValueAtTime(1, now + FADE);
      scheduleMod(L, now);
      layer = L;
    }
  }

  function init() {
    try {
      if (failed) return;
      if (!ctx) {
        if (!AC) { failed = true; return; }
        ctx = new AC({ latencyHint: 'interactive' });
        E = buildEnv(ctx, { volume: volume });
        E.mute.gain.value = muted ? 0 : 1;
        if (!hiddenBound && typeof document !== 'undefined') {
          hiddenBound = true;
          document.addEventListener('visibilitychange', function () { try { syncRun(); } catch (e) { /* ignore */ } });
        }
        applyAmbience();
      }
      resumeAskedAt = Date.now();
      syncRun();
    } catch (e) { failed = true; ctx = null; E = null; }
  }

  function onVoiceFree(v) { var i = voices.indexOf(v); if (i >= 0) voices.splice(i, 1); }
  function playKey(key, opts, x, volMul) {
    if (!E || muted || !DEF[key] || hidden()) return;
    if (ctx.state !== 'running') {                                       // don't queue sounds on a stalled clock
      tryResume();
      if (Date.now() - resumeAskedAt > 400) return;
    }
    var now = ctx.currentTime, d = DEF[key], last = lastAt[key], vol = volMul || 1, i, victim, o = opts || NO;
    if (last != null && now - last < 0.04 && now >= last) return;        // identical sound within 40 ms: drop
    if (last != null && now - last < 0.13 && now >= last) vol *= 0.6;    // rapid repeats: attenuate
    if (voices.length >= MAX_VOICES) {                                   // steal the oldest voice of lowest priority
      victim = null;
      for (i = 0; i < voices.length; i++) if (voices[i].pr <= d.pr && (!victim || voices[i].pr < victim.pr)) victim = voices[i];
      if (!victim) return;
      onVoiceFree(victim); victim.onfree = null; victim.kill();
    }
    lastAt[key] = now;
    vol *= 1 / (1 + voices.length * 0.03);                               // busy mix: duck new voices a little
    vol *= (o.vol == null ? 1 : Math.max(0, Math.min(2, +o.vol || 0))) * rnd(0.9, 1.04);
    var pitch = (o.pitch > 0 ? +o.pitch : 1) * (d.nv ? 1 : rnd(0.955, 1.045));
    var v = trigger(E, key, now + 0.004, { vol: vol, pan: +o.pan || 0, pitch: pitch, x: x });
    if (v && !v.freed) { v.onfree = onVoiceFree; voices.push(v); }
  }

  var api = G.Audio = {
    init: init,
    play: function (name, opts) {
      try { if (typeof name === 'string' && name.indexOf(':') < 0) playKey(name, opts); } catch (e) { /* never throw */ }
    },
    ability: function (abId, phase, opts) {
      try {
        if (!E || muted) return;
        var key = abilityKey(abId, phase, opts), ab = G.ABILITIES && typeof abId === 'string' && Object.prototype.hasOwnProperty.call(G.ABILITIES, abId) ? G.ABILITIES[abId] : null, x = null, vm = 1;
        if (phase === 'cast') {
          if (ab && ab.cast > 0) x = { dur: Math.min(3, ab.cast) };
          else { x = { dur: 0.22 }; vm = 0.5; if (ab && ab.school === 'physical') key = 'gen:cast'; }   // instants: just a soft tick
        }
        playKey(key, opts, x, vm);
      } catch (e) { /* never throw */ }
    },
    setAmbience: function (mode) {
      try {
        wantMode = (mode === 'arena' || mode === 'menu') ? mode : 'off';
        applyAmbience();
      } catch (e) { /* never throw */ }
    },
    setMuted: function (b) {
      try {
        muted = !!b;
        try { window.localStorage.setItem(STORE_KEY, muted ? '1' : '0'); } catch (e) { /* storage unavailable */ }
        if (!E) return;
        var now = ctx.currentTime;
        E.mute.gain.cancelScheduledValues(now); E.mute.gain.setTargetAtTime(muted ? 0 : 1, now, 0.03);
        if (!muted) resumeAskedAt = Date.now();
        syncRun();
      } catch (e2) { /* never throw */ }
    },
    isMuted: function () { return muted; },
    setVolume: function (x) {
      try {
        x = +x; if (!(x >= 0)) x = 0; if (x > 1) x = 1;
        volume = x;
        if (E) E.master.gain.setTargetAtTime(0.5 * volume, ctx.currentTime, 0.03);
      } catch (e) { /* never throw */ }
    },
    getVolume: function () { return volume; },
    /* test bench: the same graph builders, usable with an OfflineAudioContext */
    _lab: {
      buildEnv: buildEnv, trigger: trigger, abilityKey: abilityKey,
      keys: function () { return Object.keys(DEF); },
      ambience: function (env, mode, t0, secs) {
        var L = createLayer(env, mode, t0), t;
        L.g.gain.value = 1; L.rev.gain.value = 1;
        for (t = t0; t < t0 + secs; t += 0.9) scheduleMod(L, t);
        while (L.nextT < t0 + secs) { scheduleStep(env, L, L.nextT); L.nextT += L.cfg.step; }
        return L;
      },
      stats: function () { return { voices: voices.length, state: ctx ? ctx.state : 'none', mode: layer ? layer.mode : 'off', step: layer ? layer.step : 0, timer: !!timer }; }
    }
  };
  void api;
})();
