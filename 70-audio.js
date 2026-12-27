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
    // SFX room: short (0.7 s), dark, decays to exact digital silence — gives hits a tail without any hiss
    len = Math.floor(sr * 0.7); imp = ctx.createBuffer(2, len, sr);
    for (ch = 0; ch < 2; ch++) {
      d2 = imp.getChannelData(ch); lp = 0;
      for (i = 0; i < len; i++) {
        t = i / len;
        a = 0.3 * Math.pow(1 - t, 2) + 0.02;         // one-pole coefficient: ~2.5 kHz at the start, a few hundred Hz at the end
        lp += a * ((Math.random() * 2 - 1) - lp);
        d2[i] = lp * 1.6 * Math.pow(1 - t, 4) * (i < sr * 0.006 ? i / (sr * 0.006) : 1);
      }
      for (i = 0; i < 5; i++) d2[Math.floor(sr * (0.011 + 0.009 * i + Math.random() * 0.006))] += (Math.random() < 0.5 ? -1 : 1) * (0.5 - i * 0.07);
    }
    B.room = imp;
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
    // SFX send: short dark room, low-passed so reverb tails can never read as hiss
    E.sfxRevIn = ctx.createGain();
    E.sfxRev = ctx.createConvolver(); E.sfxRev.buffer = E.noise.room;
    E.sfxRevLp = ctx.createBiquadFilter(); E.sfxRevLp.type = 'lowpass'; E.sfxRevLp.frequency.value = 3800; E.sfxRevLp.Q.value = 0.5;
    E.sfxRevOut = ctx.createGain(); E.sfxRevOut.gain.value = 0.5;
    E.sfxRevIn.connect(E.sfxRev); E.sfxRev.connect(E.sfxRevLp); E.sfxRevLp.connect(E.sfxRevOut); E.sfxRevOut.connect(E.master);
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
  // layer output: optional tremolo o.am = [type, hz0, hz1, depth 0..1] applied AFTER the envelope (so tails still reach
  // silence), optional stereo placement o.pan (→ o.panTo over the layer's length), then the voice (or o.dest)
  VP._to = function (gn, o, t, dur) {
    var c = this.ctx, node = gn, a, l, lg, p;
    if (o.am) {
      a = c.createGain(); a.gain.value = 1 - o.am[3] * 0.5;
      l = c.createOscillator(); lg = c.createGain(); l.type = o.am[0]; l.frequency.setValueAtTime(o.am[1], t);
      if (o.am[2]) l.frequency.linearRampToValueAtTime(o.am[2], t + dur);
      lg.gain.value = o.am[3] * 0.5; l.connect(lg); lg.connect(a.gain);
      l.start(t); l.stop(t + dur + 0.03); this._track(l, lg, t + dur + 0.03);
      node.connect(a); node = a;
    }
    if ((o.pan != null || o.panTo != null) && c.createStereoPanner) {
      p = c.createStereoPanner(); p.pan.setValueAtTime(o.pan || 0, t);
      if (o.panTo != null) p.pan.linearRampToValueAtTime(o.panTo, t + dur);
      node.connect(p); node = p;
    }
    node.connect(o.dest || this.out);
  };
  // oscillator with pitch glide. returns {s: osc, g: gain}
  VP.osc = function (type, f0, f1, at, dur, g, o) {
    o = o || NO;
    var c = this.ctx, t = this.t + at, p = this.p, s = c.createOscillator(), gn = c.createGain();
    s.type = type; s.frequency.setValueAtTime(clampF(f0 * p), t);
    if (f1 && f1 !== f0) s.frequency.exponentialRampToValueAtTime(clampF(f1 * p), t + dur * (o.sweep || 1));
    if (o.detune) s.detune.value = o.detune;
    env(gn.gain, t, dur, g, o);
    s.connect(gn); this._to(gn, o, t, dur);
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
    s.connect(f); f.connect(gn); this._to(gn, o, t, dur);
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
    mod.connect(mg); mg.connect(car.frequency); car.connect(gn); this._to(gn, o, t, dur);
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
     Building blocks (each adds layers to a voice at offset `at`).
     Design rule: every hit = transient (≤30 ms) + body + tail. Noise layers are always short, band-limited
     and enveloped to silence — nothing here may leave a sustained hiss.
     ===================================================================================================== */
  function side() { return Math.random() < 0.5 ? -1 : 1; }
  function late(d, len) { return d > len ? d - len : 0; }            // start offset so a layer only covers the last `len` s
  function tk(v, at, f, g, q) { v.nz('white', 'bandpass', f, 0, q || 1.4, at, 0.018, g, { a: 0.001 }); }
  function sub(v, at, f, dur, g) { v.osc('sine', f, f * 0.5, at, dur, g, { a: 0.006 }); }
  function thump(v, at, f, dur, g) {            // body hit: sine drop + knock transient + dull noise
    v.osc('sine', f, f * 0.34, at, dur, g, { a: 0.003 });
    v.osc('triangle', f * 2.3, f * 1.1, at, Math.min(0.045, dur * 0.4), g * 0.28, { a: 0.001 });
    v.nz('brown', 'lowpass', f * 6, f * 1.5, 0.7, at, dur * 0.7, g * 0.6, { a: 0.002 });
  }
  function swish(v, at, f0, mid, f1, dur, g, q) { // blade through air: resonant edge + airy body, sweeping across the stereo field
    var s = side() * 0.4;
    v.nz('white', 'bandpass', f0, f1, q || 1.6, at, dur, g, { mid: mid, midAt: 0.45, a: dur * 0.4, pan: -s, panTo: s });
    v.nz('pink', 'bandpass', f0 * 0.45, f1 * 0.5, 1, at, dur, g * 0.55, { mid: mid * 0.4, midAt: 0.5, a: dur * 0.45, pan: -s * 0.5, panTo: s * 0.5 });
  }
  function ring(v, at, f, dur, g) {             // blade singing: inharmonic partials with a slight doppler fall
    v.osc('sine', f * 1.025, f, at, dur, g * 0.5, { a: 0.012 });
    v.osc('sine', f * 2.82, f * 2.76, at, dur * 0.6, g * 0.2, { a: 0.008 });
    v.osc('sine', f * 5.5, f * 5.4, at, dur * 0.35, g * 0.09, { a: 0.005 });
  }
  function clang(v, at, f, dur, g) {            // steel on steel
    v.parts(f, P_CLANG, at, dur, g * 0.45);
    v.osc('sine', f * 6.9, f * 6.7, at, dur * 0.2, g * 0.06, { a: 0.001 });
    tk(v, at, 4200, g * 0.45, 0.9);
  }
  function plate(v, at, g) {                    // blow landing on plate: dull slab ring + buckle rattle
    v.parts(310 * rnd(0.92, 1.08), P_CLANG, at, 0.16, g * 0.26);
    v.nz('crackle', 'bandpass', 2400, 1500, 1.2, at + 0.012, 0.12, g * 0.5, { a: 0.004, rate: 1.7 });
    v.nz('pink', 'bandpass', 900, 420, 1.1, at, 0.06, g * 0.5, { a: 0.001 });
  }
  function flesh(v, at, g) {                    // blade/arrow biting through leather and meat
    v.nz('pink', 'bandpass', 1100, 320, 1.4, at, 0.07, g * 0.7, { a: 0.002 });
    v.osc('sine', 150, 70, at, 0.09, g * 0.6, { a: 0.002 });
  }
  function snick(v, at, g, f) {                 // dagger: tiny bright slice + hair-thin ring
    f = f || 5200;
    v.nz('white', 'bandpass', f, f * 0.6, 2.2, at, 0.03, g * 0.8, { a: 0.001 });
    v.osc('sine', 2950, 2850, at, 0.09, g * 0.1, { a: 0.001 });
    v.osc('sine', 4410, 4300, at, 0.06, g * 0.06, { a: 0.001 });
  }
  function knock(v, at, f, g) {                 // wood: staff butt, bow limb, trap jaws
    v.osc('triangle', f * 1.5, f, at, 0.06, g, { a: 0.001 });
    v.osc('sine', f * 2.6, f * 2.5, at, 0.04, g * 0.35, { a: 0.001 });
    v.nz('pink', 'bandpass', f * 4.5, 0, 2.5, at, 0.025, g * 0.5, { a: 0.001 });
  }
  function creak(v, at, dur, g) {               // bow limbs flexing + string tension rising
    var bp = v.filt('bandpass', 620, 980, 5, at, dur), bp2 = v.filt('bandpass', 1500, 2300, 9, at, dur);
    v.osc('sawtooth', 62, 98, at, dur, g, { env: 'hold', a: dur * 0.3, r: 0.05, dest: bp, am: ['square', 13, 24, 0.75] });
    v.osc('sawtooth', 124, 196, at, dur, g * 0.3, { env: 'swell', dest: bp2, am: ['square', 19, 31, 0.5] });
  }
  function twang(v, at, f, g) {                 // bowstring release
    var lp = v.filt('lowpass', 2600, 900, 0.8, at, 0.25);
    var o1 = v.osc('sawtooth', f * 1.12, f, at, 0.26, g * 0.6, { dest: lp, a: 0.002, sweep: 0.2 });
    v.lfo('sine', 46, 30, f * 0.06, at, 0.26, o1.s.frequency);
    v.osc('triangle', f * 2.02, f * 2, at, 0.16, g * 0.35, { dest: lp, a: 0.002 });
    v.osc('sine', f * 0.5, f * 0.48, at, 0.12, g * 0.3, { a: 0.003 });           // limb body
    tk(v, at, 2200, g * 0.6, 1.2);                                              // string slap on the bracer
    knock(v, at, 330, g * 0.3);
  }
  function whistle(v, at, dur, g, f) {          // arrow in flight: fletching hiss (narrow) + doppler tone
    f = f || 3000;
    var s = side() * 0.5;
    v.nz('white', 'bandpass', f * 1.2, f * 0.8, 9, at, dur, g, { a: dur * 0.25, pan: -s, panTo: s });
    v.nz('pink', 'bandpass', 1500, 900, 1.2, at, dur * 0.8, g * 0.6, { a: dur * 0.2, pan: -s, panTo: s });
    v.osc('sine', f * 1.15, f * 0.8, at, dur, g * 0.1, { a: dur * 0.3 });
  }
  function thunk(v, at, g, heavy) {             // arrow biting into armour / flesh
    v.osc('sine', heavy ? 190 : 240, heavy ? 60 : 95, at, heavy ? 0.14 : 0.08, g, { a: 0.002 });
    v.osc('triangle', 640, 340, at, 0.045, g * 0.5, { a: 0.001 });
    v.nz('white', 'bandpass', heavy ? 1500 : 2200, 0, 1, at, 0.03, g * 0.55, { a: 0.001 });
    flesh(v, at + 0.004, g * 0.4);
    var w = v.osc('sine', 150, 135, at + 0.02, 0.2, g * 0.16, { a: 0.01 });       // shaft quiver
    v.lfo('sine', 34, 22, 18, at + 0.02, 0.2, w.s.frequency);
  }
  function boom(v, at, f, dur, g) {             // explosion: crack + chest thud + rolling body
    tk(v, at, 2600, g * 0.4, 0.7);
    v.osc('sine', f, f * 0.3, at, dur, g, { a: 0.004 });
    v.osc('sine', f * 0.5, f * 0.22, at, dur * 1.2, g * 0.45, { a: 0.008 });
    v.nz('brown', 'lowpass', 1400, 140, 0.6, at, Math.min(1.1, dur * 1.1), g * 0.85, { a: 0.004 });
    v.nz('white', 'bandpass', 1800, 600, 0.8, at, 0.09, g * 0.3, { a: 0.002 });
  }
  function crackle(v, at, dur, g, f, o) {       // fire crackle / ice splinters / leaf rustle (sparse impulses, not hiss)
    v.nz('crackle', 'highpass', f || 1500, 0, 0.6, at, Math.min(dur, 1.15), g, o || NO);
  }
  function roar(v, at, dur, g, f) {             // flame body: breathy mid band + low rumble + fluttering throat
    f = f || 1; dur = Math.min(dur, 1.1);
    var s = side() * 0.25;
    v.nz('pink', 'bandpass', 360 * f, 700 * f, 0.9, at, dur, g, { mid: 2200 * f, midAt: 0.3, a: dur * 0.18, pan: -s, panTo: s });
    v.nz('brown', 'lowpass', 800, 200, 0.7, at, dur * 0.85, g * 0.6, { a: dur * 0.1 });
    v.osc('sawtooth', 52 * f, 38 * f, at, dur, g * 0.3, { a: dur * 0.2, dest: v.filt('lowpass', 320, 120, 1, at, dur), am: ['sine', 23, 14, 0.7] });
  }
  function shimmer(v, at, dur, g, f, o) {       // airy glitter (always short, narrow band)
    v.nz('white', 'bandpass', f || 7000, (f || 7000) * 1.4, 3.5, at, Math.min(dur, 0.6), g, o || NO);
  }
  function sparkle(v, at, n, span, f0, f1, g) { // tonal glitter: n tiny sine pings scattered over `span` seconds
    for (var i = 0; i < n; i++) {
      var f = f0 * Math.pow(f1 / f0, Math.random());
      v.osc('sine', f, 0, at + span * (i + Math.random() * 0.7) / n, 0.09 + Math.random() * 0.08, g * rnd(0.5, 1), { a: 0.002, pan: rnd(-0.6, 0.6) });
    }
  }
  function chime(v, at, f, dur, g) { v.parts(f, P_CHIME, at, dur, g * 0.6); }
  function bell(v, at, f, dur, g) {             // struck bell: clapper tick + inharmonic body with a beating hum
    v.parts(f, P_BELL, at, dur, g);
    v.osc('sine', f * 1.004, 0, at, dur * 0.9, g * 0.5, { a: 0.004 });
    tk(v, at, f * 4 > 6000 ? 6000 : f * 4, g * 0.6, 1.6);
  }
  function choir(v, at, f, dur, g, o) {         // "aah" pad: detuned saws through vowel formants (no noise)
    o = o || NO;
    var bus = v.ctx.createGain(), F = [[650, 1, 5], [1080, 0.55, 6], [2700, 0.16, 7]], i, fl, e = o.env || 'hold';
    for (i = 0; i < F.length; i++) { fl = v.filt('bandpass', F[i][0], 0, F[i][2], at, dur); bus.connect(fl); }
    bus.gain.value = 2.6;
    var a = v.osc('sawtooth', f, 0, at, dur, g, { env: e, a: o.a || dur * 0.3, r: o.r || dur * 0.4, dest: bus, detune: -8 });
    var b = v.osc('sawtooth', f, 0, at, dur, g, { env: e, a: o.a || dur * 0.3, r: o.r || dur * 0.4, dest: bus, detune: 9 });
    v.osc('sawtooth', f * 2, 0, at, dur, g * 0.35, { env: e, a: o.a || dur * 0.35, r: o.r || dur * 0.4, dest: bus, detune: 4 });
    v.lfo('sine', 5.1, 5.7, f * 0.005, at, dur, a.s.frequency); v.lfo('sine', 4.6, 5.3, f * 0.005, at, dur, b.s.frequency);
  }
  function zap(v, at, f0, f1, ratio, idx, dur, g) {      // detuned FM pair, spread left/right
    v.fm(f0, f1, ratio, idx, 0.4, at, dur, g * 0.55, { pan: -0.35 });
    v.fm(f0 * 1.013, f1 * 1.02, ratio, idx * 0.8, 0.3, at, dur, g * 0.45, { detune: 14, pan: 0.35 });
  }
  function revSwell(v, at, dur, g, f) {         // "reversed" arcane chime: detuned partials that bloom and are cut off
    v.osc('sine', f, 0, at, dur, g * 0.5, { env: 'swell', pan: -0.3 });
    v.osc('sine', f * 1.012, 0, at, dur, g * 0.4, { env: 'swell', pan: 0.3 });
    v.osc('sine', f * 2.76, 0, at, dur, g * 0.18, { env: 'swell' });
    v.fm(f * 0.5, f * 0.5, 2.01, 0.2, 3, at, dur, g * 0.3, { env: 'swell' });
  }
  function darkSwell(v, at, dur, g) {           // shadow pull: grows then is cut off
    var n = Math.min(dur, 0.8);
    v.nz('pink', 'bandpass', 260, 1500, 2.8, at + dur - n, n, g, { env: 'swell' });
    v.osc('sawtooth', 58, 110, at, dur, g * 0.3, { env: 'swell', dest: v.filt('lowpass', 240, 900, 1.5, at, dur) });
    v.osc('sine', 220, 110, at, dur, g * 0.2, { env: 'swell' });
    v.osc('sine', 233, 116.5, at, dur, g * 0.12, { env: 'swell' });               // minor-second rub
  }
  function subDrop(v, at, f, dur, g) {          // shadow impact: the floor falls away
    v.osc('sine', f, f * 0.3, at, dur, g, { a: 0.004 });
    v.fm(f * 1.5, f * 0.6, 0.5, 4, 0.4, at, dur * 0.9, g * 0.3);
    v.nz('pink', 'bandpass', 700, 150, 1.6, at, Math.min(0.4, dur * 0.85), g * 0.55, { a: 0.004 });
  }
  function whisper(v, at, dur, g, f) {          // whisper-like flutter: narrow band, tremolo'd, wandering in stereo; ≤0.9 s
    dur = Math.min(dur, 0.9); f = f || 2100;
    var p = rnd(-0.6, 0.6);
    v.nz('pink', 'bandpass', f, f * 0.7, 5, at, dur, g, { mid: f * 1.5, midAt: 0.5, env: 'hold', a: dur * 0.3, r: dur * 0.45, pan: p, panTo: -p, am: ['sine', rnd(6, 9), rnd(10, 14), 0.9] });
    v.nz('pink', 'bandpass', f * 0.5, f * 0.62, 6, at + 0.03, dur * 0.8, g * 0.7, { env: 'hold', a: dur * 0.3, r: dur * 0.4, pan: -p, panTo: p, am: ['sine', rnd(4, 6), rnd(8, 11), 0.9] });
  }
  function sizzle(v, at, dur, g) {              // fel acid-fire: spitting crackle + bubbling resonance + gritty FM
    dur = Math.min(dur, 1.1);
    v.nz('crackle', 'bandpass', 3400, 2200, 1.4, at, dur, g, { rate: 1.9, a: 0.01 });
    v.nz('pink', 'bandpass', 520, 980, 7, at, dur * 0.8, g * 0.9, { a: 0.02, am: ['square', 17, 31, 0.9] });
    v.fm(180, 120, 3.37, 2, 6, at, dur * 0.7, g * 0.22, { a: 0.02 });
  }
  function pluck(v, at, f, dur, g) {            // soft woody pluck
    var lp = v.filt('lowpass', f * 6, f * 1.6, 0.9, at, dur * 0.5);
    v.osc('triangle', f * 1.01, f, at, dur, g, { dest: lp, a: 0.003, sweep: 0.1 });
    v.osc('sine', f * 2, 0, at, dur * 0.4, g * 0.3, { a: 0.002 });
    v.osc('sine', f * 3.01, 0, at, dur * 0.2, g * 0.1, { a: 0.002 });
    v.osc('triangle', 700, 420, at, 0.03, g * 0.35, { a: 0.001 });                // wooden knock
  }
  function rustle(v, at, dur, g) { v.nz('crackle', 'bandpass', 2600, 3400, 0.9, at, Math.min(dur, 0.9), g, { a: dur * 0.3, pan: rnd(-0.4, 0.4) }); }
  function crack(v, at, g, f) {                 // sharp snap (ice, interrupt)
    v.nz('white', 'highpass', f || 2800, 0, 0.7, at, 0.045, g, { a: 0.001 });
    v.osc('square', 1900, 420, at, 0.03, g * 0.25, { a: 0.001 });
  }
  function shatter(v, at, f, dur, g) {          // glassy break: two detuned glass bodies + falling splinters
    v.parts(f, P_GLASS, at, dur, g * 0.3, { pan: -0.3 });
    v.parts(f * 1.37, P_GLASS, at + 0.015, dur * 0.7, g * 0.2, { pan: 0.3 });
    crackle(v, at, dur * 1.2, g * 0.55, 4200);
    sparkle(v, at + 0.03, 5, dur * 0.8, 2600, 6500, g * 0.07);
  }

  /* =====================================================================================================
     Sound definitions.  def(key, trim, priority, fn(v, x))   — flags: nv = no random pitch variation
     ===================================================================================================== */
  var DEF = Object.create(null);
  function def(key, trim, pr, fn, nv) { DEF[key] = { fn: fn, trim: trim, pr: pr, nv: !!nv }; }

  /* ---------- UI ---------- */
  def('click', 0.5, 2, function (v) {           // seal pressed into wax: wood tick + small brass ping + low bump
    v.wet(0.05);
    knock(v, 0, 560, 0.55);
    v.osc('sine', 2093, 2060, 0, 0.07, 0.12, { a: 0.001 });
    v.osc('sine', 190, 110, 0, 0.055, 0.45, { a: 0.002 });
  });
  def('hover', 0.2, 0, function (v) {           // feather-light glass tap
    v.wet(0.04);
    v.osc('sine', 1480, 1760, 0, 0.045, 0.5, { a: 0.006 });
    v.osc('sine', 2960, 3520, 0, 0.03, 0.12, { a: 0.004 });
  });
  def('tab', 0.6, 1, function (v) {            // page turn: soft flick + two rising notes
    v.wet(0.06);
    v.nz('pink', 'bandpass', 900, 2600, 1.6, 0, 0.07, 0.3, { a: 0.02, pan: -0.3, panTo: 0.3 });
    v.osc('triangle', 660, 0, 0.005, 0.07, 0.4, { a: 0.002 }); v.osc('triangle', 990, 0, 0.055, 0.09, 0.4, { a: 0.002 });
    v.osc('sine', 160, 110, 0, 0.05, 0.3, { a: 0.002 });
  }, true);
  def('start', 1, 3, function (v) {             // commit: drum + rising open-fifth bells + bright sparkle
    v.wet(0.3);
    thump(v, 0, 125, 0.34, 0.9); sub(v, 0, 62, 0.5, 0.4);
    chime(v, 0.02, 293.7, 0.9, 0.5); chime(v, 0.11, 440, 0.9, 0.45); chime(v, 0.2, 587.3, 1.1, 0.42);
    bell(v, 0.2, 587.3, 1.2, 0.07);
    sparkle(v, 0.2, 6, 0.45, 2300, 5200, 0.035);
    revSwell(v, 0, 0.2, 0.25, 293.7);
  }, true);
  def('countdown', 0.9, 3, function (v) {       // temple block + small bell
    v.wet(0.22);
    knock(v, 0, 440, 0.5);
    v.osc('sine', 880, 0, 0, 0.18, 0.55, { a: 0.002 });
    v.osc('sine', 1766, 0, 0, 0.1, 0.16, { a: 0.001 });
    v.osc('sine', 220, 140, 0, 0.09, 0.5, { a: 0.002 });
  }, true);
  def('error', 0.5, 1, function (v) {           // muffled double "uh-uh"
    v.wet(0.02);
    var lp = v.filt('lowpass', 460, 0, 0.7, 0, 0.3), i;
    for (i = 0; i < 2; i++) {
      v.osc('square', 124 - i * 22, 112 - i * 22, i * 0.085, 0.075, 0.5, { env: 'hold', a: 0.008, r: 0.03, dest: lp });
      v.osc('sawtooth', 127 - i * 22, 114 - i * 22, i * 0.085, 0.075, 0.3, { env: 'hold', a: 0.008, r: 0.03, dest: lp });
    }
    v.osc('sine', 90, 70, 0, 0.06, 0.3, { a: 0.003 });
  }, true);

  /* ---------- match ---------- */
  def('gate', 1, 4, function (v) {              // windlass ratchet + iron groan (1.7 s), then the slam. No noise beds.
    v.wet(0.3);
    var i, n = 12, t, p;
    for (i = 0; i < n; i++) {                   // each ratchet tooth: iron pawl clack + a short scrape of stone
      t = 1.66 * Math.pow(i / n, 1.15) + rnd(0, 0.012); p = rnd(-0.35, 0.35);
      v.osc('triangle', rnd(520, 640), 300, t, 0.05, 0.3, { a: 0.001, pan: p });
      v.osc('sine', rnd(1250, 1500), 0, t, 0.06, 0.07, { a: 0.001, pan: p });
      v.nz('brown', 'bandpass', 230, 150, 1.6, t, 0.13, 0.85, { a: 0.012 });
      if (i % 3 === 1) v.nz('crackle', 'bandpass', 2600, 1800, 1.5, t, 0.12, 0.22, { a: 0.005, rate: 1.5, pan: -p });   // chain links
    }
    v.osc('sawtooth', 43, 61, 0, 1.75, 0.42, { env: 'hold', a: 0.2, r: 0.1, dest: v.filt('lowpass', 240, 420, 2, 0, 1.75), am: ['sawtooth', 15, 22, 0.8] });
    v.fm(470, 760, 1.41, 0.5, 1.6, 0.25, 1.3, 0.035, { env: 'hold', a: 0.4, r: 0.5, pan: 0.3 });   // hinge squeal
    thump(v, 1.72, 95, 0.6, 1.2); sub(v, 1.72, 48, 0.7, 0.6);
    v.parts(196, P_CLANG, 1.72, 0.9, 0.22); plate(v, 1.73, 0.5);
    v.nz('brown', 'lowpass', 500, 90, 0.7, 1.72, 0.7, 0.7, { a: 0.004 });
  }, true);
  def('fight', 1, 4, function (v) {             // war horn: D2 + D3 + A3 with a late octave, on a drum hit
    v.wet(0.4);
    v.brass(73.42, 0, 1.45, 0.5, 6, { a: 0.09, r: 0.4 });
    v.brass(146.83, 0.02, 1.4, 0.55, 5.5, { a: 0.08, r: 0.4 });
    v.brass(220, 0.05, 1.35, 0.4, 4.5, { a: 0.1, r: 0.4 });
    v.brass(293.66, 0.5, 0.9, 0.22, 4, { a: 0.2, r: 0.4 });
    v.nz('pink', 'bandpass', 500, 900, 0.8, 0, 0.35, 0.12, { env: 'hold', a: 0.04, r: 0.25 });   // breath chiff at the attack only
    thump(v, 0, 80, 0.5, 0.75); sub(v, 0, 55, 0.6, 0.4);
    thump(v, 0.5, 96, 0.3, 0.35);
  }, true);
  def('hit', 1, 1, function (v) {
    v.wet(0.08);
    thump(v, 0, 165, 0.15, 0.9);
    flesh(v, 0.003, 0.45);
    tk(v, 0, 2400, 0.3, 0.9);
  });
  def('crit', 0.85, 2, function (v) {
    v.wet(0.16);
    thump(v, 0, 200, 0.24, 1);
    sub(v, 0, 68, 0.34, 0.6);
    crack(v, 0, 0.55, 2000);
    plate(v, 0.004, 0.5);
    ring(v, 0.005, 1180, 0.3, 0.2);
  });
  def('death', 1, 4, function (v) {             // collapse: heavy fall, armour clatter, last breath, fading soul tone
    v.wet(0.35);
    boom(v, 0, 92, 0.9, 1);
    plate(v, 0.09, 0.45); plate(v, 0.21, 0.28);
    v.osc('sine', 230, 68, 0.03, 0.8, 0.16, { a: 0.02 });
    v.osc('sine', 466, 233, 0.1, 0.9, 0.06, { a: 0.1 }); v.osc('sine', 440, 220, 0.1, 0.9, 0.06, { a: 0.1 });
    v.nz('pink', 'bandpass', 1050, 330, 1.3, 0.14, 0.75, 0.36, { env: 'hold', a: 0.1, r: 0.55 });   // exhale
  });
  def('victory', 0.8, 4, function (v) {         // D major fanfare: A3 D4 F#4 | A4 — | D5 chord, timpani, bells
    v.wet(0.4);
    v.brass(220, 0, 0.15, 0.5); v.brass(293.66, 0.16, 0.15, 0.5); v.brass(369.99, 0.32, 0.15, 0.5);
    v.brass(440, 0.48, 0.32, 0.55);
    v.brass(293.66, 0.84, 1.35, 0.34, 5, { r: 0.6 }); v.brass(369.99, 0.84, 1.35, 0.3, 5, { r: 0.6 });
    v.brass(440, 0.84, 1.35, 0.3, 5, { r: 0.6 }); v.brass(587.33, 0.84, 1.35, 0.42, 4.5, { r: 0.6 });
    v.brass(146.83, 0.84, 1.35, 0.3, 5, { r: 0.6 });
    thump(v, 0, 147, 0.2, 0.35); thump(v, 0.48, 118, 0.4, 0.6); thump(v, 0.84, 98, 0.7, 0.85); sub(v, 0.84, 73.4, 0.9, 0.4);
    v.nz('white', 'bandpass', 6200, 3200, 0.8, 0.84, 0.55, 0.13, { a: 0.004 });   // short cymbal splash (decays fully in 0.55 s)
    bell(v, 0.84, 1174.7, 1.3, 0.1); chime(v, 0.84, 1760, 1.0, 0.1);
    sparkle(v, 0.9, 8, 0.8, 2400, 5600, 0.03);
  }, true);
  def('defeat', 1, 4, function (v) {            // falling D minor phrase: A4 F4 D4 → low chord, tolling bell
    v.wet(0.45);
    v.brass(440, 0, 0.4, 0.42, 3); v.brass(349.23, 0.4, 0.4, 0.42, 3); v.brass(293.66, 0.8, 0.45, 0.42, 3);
    v.brass(233.08, 1.25, 1.5, 0.3, 2.6, { a: 0.08, r: 0.9 }); v.brass(146.83, 1.25, 1.5, 0.4, 3, { a: 0.08, r: 0.9 });
    v.brass(73.42, 1.25, 1.5, 0.4, 4, { a: 0.08, r: 0.9 });
    thump(v, 1.25, 70, 0.9, 0.9);
    bell(v, 1.25, 146.83, 1.6, 0.16);
    v.nz('brown', 'lowpass', 300, 90, 0.7, 1.25, 0.8, 0.4, { a: 0.02 });
  }, true);
  def('heal', 1, 1, function (v) {              // rising triad chimes on a warm choir breath
    v.wet(0.35);
    chime(v, 0, 523.25, 0.6, 0.5); chime(v, 0.07, 659.25, 0.6, 0.45); chime(v, 0.14, 783.99, 0.8, 0.45);
    v.osc('sine', 261.6, 0, 0, 0.5, 0.25, { a: 0.03 });
    choir(v, 0, 261.6, 0.55, 0.07, { a: 0.12, r: 0.35 });
    sparkle(v, 0.1, 4, 0.3, 2600, 5200, 0.03);
  });
  def('shield', 1, 1, function (v) {            // dome forming: rising hum, glassy shell ring, quick closing sweep
    v.wet(0.3);
    v.osc('sine', 110, 175, 0, 0.5, 0.5, { env: 'hold', a: 0.05, r: 0.3 });
    chime(v, 0.03, 329.6, 0.9, 0.5); chime(v, 0.03, 493.9, 0.8, 0.35);
    v.parts(1318, P_GLASS, 0.16, 0.4, 0.06);
    v.nz('white', 'bandpass', 1800, 4600, 3, 0, 0.3, 0.2, { a: 0.12, pan: -0.5, panTo: 0.5 });
  });
  def('stun', 1, 2, function (v) {              // helm rung like a bell, then seeing stars
    v.wet(0.2);
    v.parts(610, P_CLANG, 0, 0.28, 0.35);
    thump(v, 0, 150, 0.12, 0.6);
    var w = v.osc('sine', 980, 640, 0.04, 0.55, 0.2, { a: 0.02 });
    v.lfo('sine', 13, 7, 90, 0.04, 0.55, w.s.frequency);
    v.osc('sine', 1470, 960, 0.1, 0.4, 0.09, { a: 0.02 });
    sparkle(v, 0.12, 5, 0.4, 1900, 3800, 0.05);
  });
  def('interrupt', 0.85, 2, function (v) {      // spell snapped: glass crack, pitch collapsing, choke
    v.wet(0.15);
    crack(v, 0, 0.8, 1600);
    v.fm(1250, 180, 1.7, 5, 0.5, 0, 0.17, 0.5);
    v.osc('square', 420, 110, 0, 0.13, 0.3, { dest: v.filt('lowpass', 1800, 400, 1, 0, 0.13) });
    v.parts(1700, P_GLASS, 0, 0.1, 0.12);
    thump(v, 0, 140, 0.1, 0.5);
  });
  def('stealth', 2.4, 1, function (v) {         // the world closes over you: falling sweep, sub sigh, a whisper
    v.wet(0.35);
    v.nz('pink', 'bandpass', 1500, 180, 2.2, 0, 0.55, 0.7, { a: 0.03, pan: 0.5, panTo: -0.5 });
    v.osc('sine', 330, 82, 0, 0.55, 0.22, { a: 0.02 });
    v.osc('sine', 349, 87, 0, 0.5, 0.1, { a: 0.03 });
    whisper(v, 0.08, 0.45, 0.16, 2400);
  });
  def('blink', 1, 1, function (v) {             // fold space: reverse swell up, pop, arrival ping
    v.wet(0.3);
    v.fm(420, 2500, 2.01, 3, 0.5, 0, 0.11, 0.45, { a: 0.01, pan: -0.5 });
    v.fm(2400, 760, 1.5, 2, 0.2, 0.11, 0.2, 0.4, { pan: 0.5 });
    v.nz('white', 'bandpass', 2600, 7000, 3, 0, 0.12, 0.26, { a: 0.05 });
    v.osc('sine', 150, 70, 0.11, 0.12, 0.5, { a: 0.003 });
    v.osc('sine', 1320, 0, 0.11, 0.3, 0.1, { a: 0.003, pan: 0.5 });
  });
  def('trap', 1, 2, function (v) {              // jaws snap: spring release, iron bite, thud
    v.wet(0.15);
    v.parts(820, P_CLANG, 0, 0.16, 0.4);
    v.fm(300, 950, 2.5, 3, 0.5, 0, 0.07, 0.25, { a: 0.003 });                      // spring
    tk(v, 0, 2600, 0.6, 1);
    knock(v, 0.006, 300, 0.4);
    thump(v, 0.01, 170, 0.1, 0.5);
  });
  def('jump', 0.9, 0, function (v) {            // push-off + cloth lift (soft, no highs)
    v.wet(0.05);
    v.osc('sine', 120, 190, 0, 0.09, 0.5, { a: 0.008 });
    v.nz('pink', 'bandpass', 380, 1000, 1.1, 0.005, 0.15, 0.4, { a: 0.05 });
    v.nz('brown', 'lowpass', 500, 250, 0.7, 0, 0.06, 0.5, { a: 0.004 });
  });
  def('land', 0.8, 0, function (v) {            // soft two-foot landing thud (no footstep texture)
    v.wet(0.06);
    v.osc('sine', 115, 52, 0, 0.13, 0.9, { a: 0.004 });
    v.nz('brown', 'lowpass', 420, 140, 0.7, 0, 0.09, 0.8, { a: 0.003 });
    v.nz('pink', 'bandpass', 700, 300, 0.9, 0.004, 0.05, 0.18, { a: 0.004 });
  });
  // crowd sounds were removed at the user's request: kept as silent definitions so old callers stay harmless
  def('cheer', 0, 0, function () { /* silent */ });
  def('gasp', 0, 0, function () { /* silent */ });

  /* ---------- generic ---------- */
  def('gen:cast', 0.5, 0, function (v, x) {     // readying: grip creak + small rising tone (instant abilities use this quietly)
    var d = x.dur || 0.3, n = Math.min(d, 0.5); v.wet(0.2);
    v.nz('pink', 'bandpass', 500, 1500, 2, d - n, n, 0.4, { env: 'swell' });
    v.osc('sine', 220, 440, 0, d, 0.2, { env: 'swell' });
    v.osc('triangle', 330, 660, 0, d, 0.06, { env: 'swell' });
  });
  def('gen:launch', 1.0, 1, function (v) { v.wet(0.12); swish(v, 0, 700, 3000, 1100, 0.2, 0.8); });
  def('gen:settle', 0.35, 0, function (v) {
    v.wet(0.25);
    v.osc('sine', 420, 300, 0, 0.14, 0.5, { a: 0.01 });
    v.osc('sine', 630, 450, 0, 0.1, 0.15, { a: 0.01 });
    v.nz('pink', 'bandpass', 1400, 700, 1.5, 0, 0.08, 0.2, { a: 0.01 });
  });

  /* ---------- FIRE: roar + crackle and boom ---------- */
  def('fire:cast', 0.7, 0, function (v, x) {
    var d = x.dur || 0.3, n = Math.min(d, 0.8); v.wet(0.2);
    crackle(v, late(d, 1.1), d, 0.5, 1400, { env: 'hold', a: Math.min(d, 1.1) * 0.5, r: 0.06 });
    v.osc('sine', 70, 150, 0, d, 0.22, { env: 'swell' });
    v.osc('sawtooth', 46, 92, 0, d, 0.4, { env: 'swell', dest: v.filt('lowpass', 200, 800, 1.2, 0, d), am: ['sine', 9, 22, 0.8] });   // fluttering flame
    v.nz('pink', 'bandpass', 320, 1100, 1.2, d - n, n, 0.45, { env: 'swell' });
  });
  def('fire:launch', 1, 1, function (v) {
    v.wet(0.18);
    roar(v, 0, 0.42, 0.9);
    crackle(v, 0, 0.4, 0.45, 1800);
    v.osc('sine', 210, 85, 0, 0.22, 0.45, { a: 0.01 });
  });
  def('fire:impact', 1, 2, function (v) {
    v.wet(0.28);
    boom(v, 0, 135, 0.5, 1);
    crackle(v, 0.02, 0.7, 0.5, 2000);
    v.nz('pink', 'bandpass', 2400, 500, 0.8, 0, 0.3, 0.4, { a: 0.004 });
  });

  /* ---------- FROST: glassy crack + tonal shimmer ---------- */
  def('frost:cast', 0.6, 0, function (v, x) {
    var d = x.dur || 0.3, i, n = Math.max(2, Math.round(d * 6)); v.wet(0.35);
    shimmer(v, late(d, 0.5), 0.5, 0.2, 7500, { env: 'swell' });
    for (i = 0; i < n; i++) v.parts(1900 + Math.random() * 1700, P_GLASS, (i / n) * d, 0.22, 0.12 + 0.12 * i / n, { pan: rnd(-0.5, 0.5) });
    v.osc('sine', 1320, 1980, 0, d, 0.05, { env: 'swell' });
  });
  def('frost:launch', 1, 1, function (v) {
    v.wet(0.25);
    v.nz('white', 'bandpass', 3600, 8000, 3, 0, 0.24, 0.5, { a: 0.05, pan: -0.4, panTo: 0.4 });
    v.parts(1760, P_GLASS, 0, 0.35, 0.25); v.parts(2640, P_GLASS, 0.03, 0.25, 0.14);
    v.nz('pink', 'bandpass', 900, 2200, 1.2, 0, 0.2, 0.4, { a: 0.04 });
    crack(v, 0, 0.25, 3600);
  });
  def('frost:impact', 1, 2, function (v) {
    v.wet(0.25);
    crack(v, 0, 0.9, 3000);
    shatter(v, 0.005, 2150, 0.38, 0.9);
    v.osc('sine', 190, 75, 0, 0.12, 0.6, { a: 0.002 });
  });

  /* ---------- ARCANE: detuned FM zap / reverse swells ---------- */
  def('arcane:cast', 0.6, 0, function (v, x) {
    var d = x.dur || 0.3; v.wet(0.3);
    var a = v.fm(210, 340, 1.41, 1.5, 5, 0, d, 0.4, { env: 'swell', pan: -0.4 });
    var b = v.fm(213, 349, 1.41, 1.2, 4, 0, d, 0.3, { env: 'swell', detune: 16, pan: 0.4 });
    v.lfo('sine', 6, 13, 9, 0, d, a.s.frequency); v.lfo('sine', 7.3, 11, 7, 0, d, b.s.frequency);
    revSwell(v, late(d, 0.6), Math.min(d, 0.6), 0.2, 1108);
  });
  def('arcane:launch', 1, 1, function (v) {
    v.wet(0.25);
    zap(v, 0, 950, 280, 2.7, 6, 0.24, 0.9);
    v.nz('white', 'bandpass', 3000, 1200, 2.5, 0, 0.12, 0.25, { a: 0.004 });
    v.osc('sine', 1661, 0, 0, 0.2, 0.08, { a: 0.002 });
  });
  def('arcane:impact', 0.85, 2, function (v) {
    v.wet(0.3);
    zap(v, 0, 520, 115, 3.3, 8, 0.36, 0.9);
    v.osc('sine', 1320, 0, 0, 0.5, 0.16, { a: 0.003, pan: -0.4 }); v.osc('sine', 1337, 0, 0, 0.5, 0.14, { a: 0.003, pan: 0.4 });
    thump(v, 0, 140, 0.16, 0.6);
  });

  /* ---------- HOLY: bells, chimes and a choir-like pad ---------- */
  def('holy:cast', 0.6, 0, function (v, x) {
    var d = x.dur || 0.3; v.wet(0.4);
    var a = v.osc('sine', 392, 0, 0, d, 0.3, { env: 'swell' }), b = v.osc('sine', 587.3, 0, 0, d, 0.22, { env: 'swell' });
    v.osc('triangle', 784, 0, 0, d, 0.1, { env: 'swell' });
    v.lfo('sine', 5, 6, 3, 0, d, a.s.frequency); v.lfo('sine', 5.5, 6.2, 4, 0, d, b.s.frequency);
    choir(v, 0, 196, d, 0.09, { env: 'swell' });
    if (d > 0.5) sparkle(v, d * 0.4, Math.round(d * 4), d * 0.55, 2400, 5200, 0.035);
  });
  def('holy:launch', 1, 1, function (v) {
    v.wet(0.35);
    bell(v, 0, 784, 0.5, 0.3); chime(v, 0.02, 1174.7, 0.45, 0.4);
    v.nz('white', 'bandpass', 3000, 7000, 1.5, 0, 0.16, 0.16, { a: 0.03 });
  });
  def('holy:impact', 1, 2, function (v) {
    v.wet(0.38);
    chime(v, 0, 1046.5, 0.7, 0.45); chime(v, 0.01, 1318.5, 0.6, 0.35); chime(v, 0.02, 1568, 0.6, 0.3);
    v.osc('sine', 261.6, 0, 0, 0.4, 0.35, { a: 0.006 });
    tk(v, 0, 3600, 0.35, 1);
    choir(v, 0, 523.25, 0.35, 0.05, { a: 0.03, r: 0.25 });
  });

  /* ---------- SHADOW: sub drops, dark swells, whisper-like sweeps ---------- */
  def('shadow:cast', 0.9, 0, function (v, x) {
    var d = x.dur || 0.3; v.wet(0.35);
    darkSwell(v, 0, d, 0.6);
    if (d > 0.4) whisper(v, d * 0.25, Math.min(0.8, d * 0.6), 0.14);
  });
  def('shadow:launch', 1, 1, function (v) {
    v.wet(0.35);
    darkSwell(v, 0, 0.32, 0.9);
    v.osc('sine', 120, 50, 0.3, 0.2, 0.6, { a: 0.004 });
    v.nz('pink', 'bandpass', 1300, 300, 2, 0.3, 0.25, 0.4, { a: 0.004, pan: -0.4, panTo: 0.4 });
  });
  def('shadow:impact', 1, 2, function (v) {
    v.wet(0.3);
    subDrop(v, 0, 105, 0.42, 0.9);
    whisper(v, 0.05, 0.3, 0.1, 1700);
  });

  /* ---------- NATURE: woody plucks, rustles ---------- */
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

  /* ---------- FEL: sizzling acid-fire ---------- */
  def('fel:cast', 0.8, 0, function (v, x) {
    var d = x.dur || 0.3; v.wet(0.25);
    sizzle(v, late(d, 1), d, 0.45);
    v.fm(98, 147, 3.37, 1, 5, 0, d, 0.3, { env: 'swell' });
    v.osc('sine', 311, 466, 0, d, 0.1, { env: 'swell' });
  });
  def('fel:launch', 1.4, 1, function (v) {
    v.wet(0.22);
    v.nz('pink', 'bandpass', 500, 800, 2.5, 0, 0.3, 0.8, { mid: 2600, midAt: 0.25, a: 0.03, pan: -0.3, panTo: 0.3 });   // spit
    sizzle(v, 0.02, 0.35, 0.5);
    v.fm(330, 110, 3.37, 5, 1, 0, 0.25, 0.4);
  });
  def('fel:impact', 1, 2, function (v) {
    v.wet(0.25);
    thump(v, 0, 150, 0.22, 0.9);
    sizzle(v, 0.01, 0.7, 0.6);
    v.fm(220, 70, 3.37, 7, 1, 0, 0.3, 0.4);
    v.osc('sine', 622, 311, 0, 0.3, 0.1, { a: 0.004 });
  });

  /* ---------- PHYSICAL by class ---------- */
  // Vanguard: heavy greatsword
  def('phys_vanguard:cast', 1.0, 0, function (v, x) { v.wet(0.1); swish(v, 0, 300, 900, 500, Math.min(x.dur || 0.25, 0.6), 0.6, 1.2); });
  def('phys_vanguard:launch', 1, 1, function (v) {
    v.wet(0.12);
    swish(v, 0, 380, 2000, 600, 0.3, 0.9, 1.4);
    v.nz('brown', 'bandpass', 220, 180, 1, 0, 0.3, 0.5, { mid: 520, a: 0.12 });
    ring(v, 0.06, 1480, 0.3, 0.1);
  });
  def('phys_vanguard:impact', 1, 2, function (v) {
    v.wet(0.16);
    thump(v, 0, 125, 0.3, 1); clang(v, 0, 560, 0.4, 0.5); plate(v, 0.004, 0.4);
  });
  // Shade: daggers
  def('phys_shade:cast', 1.0, 0, function (v, x) { v.wet(0.08); swish(v, 0, 1500, 3500, 2200, Math.min(x.dur || 0.2, 0.4), 0.5, 2.5); });
  def('phys_shade:launch', 1, 1, function (v) { v.wet(0.08); swish(v, 0, 1400, 5200, 2000, 0.13, 0.8, 2.6); ring(v, 0.03, 2950, 0.12, 0.06); });
  def('phys_shade:impact', 1, 2, function (v) {
    v.wet(0.1);
    snick(v, 0, 0.7); flesh(v, 0.004, 0.7);
    thump(v, 0, 210, 0.1, 0.6);
  });
  // Ranger: bow
  def('phys_ranger:cast', 0.6, 0, function (v, x) { v.wet(0.08); creak(v, 0, Math.min(x.dur || 0.3, 1.5), 0.9); });
  def('phys_ranger:launch', 1, 1, function (v) { v.wet(0.1); twang(v, 0, 172, 0.9); whistle(v, 0.02, 0.24, 0.22); });
  def('phys_ranger:impact', 1, 2, function (v) { v.wet(0.1); thunk(v, 0, 0.9, false); });

  // auto attacks ('auto' id) — the weapon is chosen by opts.cls
  def('auto:launch', 0.85, 0, function (v) { v.wet(0.08); swish(v, 0, 700, 3200, 1100, 0.17, 0.8, 1.8); });
  def('auto:impact', 0.75, 1, DEF.hit.fn);
  def('auto_vanguard:launch', 0.9, 0, function (v) {           // greatsword: slow heavy whoosh with a blade ring
    v.wet(0.1); swish(v, 0, 340, 1900, 560, 0.26, 0.85, 1.4); ring(v, 0.05, 1320, 0.24, 0.09);
  });
  def('auto_vanguard:impact', 0.72, 1, function (v) {
    v.wet(0.12); thump(v, 0, 135, 0.2, 0.9); plate(v, 0.003, 0.45); v.parts(640, P_CLANG, 0, 0.2, 0.14);
  });
  def('auto_shade:launch', 0.85, 0, function (v) { v.wet(0.06); swish(v, 0, 1600, 5600, 2300, 0.1, 0.75, 2.8); });
  def('auto_shade:impact', 0.72, 1, function (v) { v.wet(0.08); snick(v, 0, 0.75, rnd(4600, 5800)); flesh(v, 0.003, 0.8); });
  def('auto_ranger:launch', 0.62, 0, function (v) { v.wet(0.1); twang(v, 0, 184, 0.85); whistle(v, 0.02, 0.2, 0.2, 3200); });
  def('auto_ranger:impact', 0.72, 1, function (v) { v.wet(0.1); thunk(v, 0, 0.9, false); });
  def('auto_staff:launch', 1.3, 0, function (v) {              // staff: hollow low whoosh
    v.wet(0.08); v.nz('pink', 'bandpass', 300, 420, 1.3, 0, 0.22, 0.9, { mid: 1100, midAt: 0.45, a: 0.09, pan: -0.3, panTo: 0.3 });
  });
  def('auto_staff:impact', 0.72, 1, function (v) {              // staff: woody thud
    v.wet(0.1); knock(v, 0, 190, 0.9); thump(v, 0, 150, 0.12, 0.6); v.osc('sine', 392, 380, 0, 0.09, 0.12, { a: 0.002 });
  });

  /* =====================================================================================================
     Per-ability identity
     ===================================================================================================== */
  /* ---------- Vanguard ---------- */
  def('rending_blow:launch', 1, 1, function (v) {               // short brutal chop
    v.wet(0.12); swish(v, 0, 420, 2300, 520, 0.22, 0.9, 1.5); ring(v, 0.04, 1560, 0.22, 0.1);
    v.osc('sine', 150, 90, 0, 0.12, 0.25, { a: 0.02 });
  });
  def('rending_blow:impact', 1, 2, function (v) {
    v.wet(0.16); thump(v, 0, 130, 0.28, 1); clang(v, 0, 520, 0.35, 0.35); flesh(v, 0.004, 0.6);
    v.nz('white', 'bandpass', 1300, 3400, 1.4, 0.01, 0.16, 0.5, { a: 0.02, pan: -0.3, panTo: 0.3 });   // tearing rip
  });
  def('bull_rush:launch', 1, 2, function (v) {
    v.wet(0.15);
    v.nz('brown', 'lowpass', 180, 520, 0.8, 0, 0.45, 0.9, { env: 'swell' });         // thundering approach
    v.nz('pink', 'bandpass', 500, 1900, 1.2, 0, 0.45, 0.45, { env: 'swell', pan: -0.5, panTo: 0.5 });
    thump(v, 0, 110, 0.12, 0.6); thump(v, 0.13, 115, 0.12, 0.65); thump(v, 0.25, 120, 0.12, 0.7);
    plate(v, 0.02, 0.2); plate(v, 0.15, 0.22); plate(v, 0.27, 0.25);                 // armour jangling at a run
    v.osc('sawtooth', 82, 128, 0, 0.42, 0.25, { env: 'swell', dest: v.filt('lowpass', 500, 1100, 2, 0, 0.42) });  // roar
  });
  def('bull_rush:impact', 0.72, 3, function (v) {
    v.wet(0.22); thump(v, 0, 115, 0.4, 1.1); clang(v, 0, 430, 0.4, 0.45); plate(v, 0.004, 0.55);
    sub(v, 0, 58, 0.45, 0.6);
    v.nz('white', 'bandpass', 1500, 500, 0.8, 0, 0.1, 0.4, { a: 0.001 });
  });
  def('crippling_sweep:launch', 1, 2, function (v) {
    v.wet(0.15);
    swish(v, 0, 360, 2200, 520, 0.24, 0.8, 1.4); swish(v, 0.17, 420, 2600, 480, 0.3, 0.9, 1.4);
    v.nz('brown', 'bandpass', 200, 170, 1, 0, 0.45, 0.5, { mid: 480, a: 0.15 });
    ring(v, 0.2, 1240, 0.35, 0.12);
  });
  def('crippling_sweep:impact', 0.9, 2, function (v) {          // low cut across the greaves
    v.wet(0.15); thump(v, 0, 140, 0.2, 0.9); plate(v, 0.003, 0.55); flesh(v, 0.008, 0.5);
    v.osc('triangle', 300, 150, 0.01, 0.09, 0.4, { a: 0.002 });
  });
  def('executioners_arc:launch', 1, 2, function (v) {
    v.wet(0.15);
    swish(v, 0, 300, 2400, 420, 0.36, 1, 1.3);
    v.nz('brown', 'bandpass', 160, 140, 1, 0, 0.36, 0.7, { mid: 420, a: 0.16 });
    v.osc('sawtooth', 70, 110, 0, 0.3, 0.2, { env: 'swell', dest: v.filt('lowpass', 420, 0, 1, 0, 0.3) });
    ring(v, 0.1, 990, 0.4, 0.14);
  });
  def('executioners_arc:impact', 0.7, 3, function (v) {
    v.wet(0.25); thump(v, 0, 120, 0.42, 1.1); clang(v, 0, 470, 0.55, 0.55); plate(v, 0.004, 0.5);
    sub(v, 0, 62, 0.5, 0.7);
    v.nz('white', 'bandpass', 1500, 3800, 1.3, 0.01, 0.2, 0.45, { a: 0.02, pan: 0.3, panTo: -0.3 });
    crack(v, 0, 0.5, 1800);
  });
  def('skullcrack:launch', 1.3, 1, function (v) { v.wet(0.08); swish(v, 0, 500, 1800, 700, 0.12, 0.7, 1.6); });   // pommel jab
  def('skullcrack:impact', 0.85, 3, function (v) {
    v.wet(0.15);
    v.osc('triangle', 520, 250, 0, 0.07, 0.9, { a: 0.001 });                         // pommel on helm: hollow bonk
    v.parts(690, P_CLANG, 0, 0.3, 0.35); thump(v, 0, 170, 0.14, 0.8); crack(v, 0.005, 0.4, 1800);
    v.osc('sine', 2760, 2700, 0.02, 0.35, 0.03, { a: 0.02 });                         // ears ringing
  });
  def('iron_resolve:launch', 1, 2, function (v) {               // sword slammed on shield, stance set
    v.wet(0.3);
    clang(v, 0, 330, 0.9, 0.7); clang(v, 0.07, 247, 0.9, 0.45);
    v.osc('sine', 62, 98, 0, 0.6, 0.6, { env: 'hold', a: 0.08, r: 0.35 });
    v.nz('brown', 'lowpass', 300, 600, 0.8, 0, 0.5, 0.4, { env: 'hold', a: 0.1, r: 0.3 });
    plate(v, 0.01, 0.4);
  });
  def('unbound:launch', 1, 3, function (v) {                    // chains snap, breath of freedom
    v.wet(0.3);
    crack(v, 0, 0.8, 2200); v.parts(940, P_CLANG, 0, 0.3, 0.3, { pan: -0.4 }); v.parts(1410, P_CLANG, 0.04, 0.25, 0.22, { pan: 0.4 });
    v.nz('white', 'bandpass', 800, 6000, 2, 0.02, 0.33, 0.36, { a: 0.1 });           // release rush
    v.osc('sine', 196, 392, 0.02, 0.4, 0.3, { a: 0.02 }); v.osc('sine', 294, 588, 0.02, 0.4, 0.2, { a: 0.02 });
    v.nz('crackle', 'bandpass', 2400, 1600, 1.4, 0.03, 0.3, 0.3, { a: 0.005, rate: 1.6 });   // links hitting the sand
    thump(v, 0, 130, 0.18, 0.6);
  });

  /* ---------- Arcanist ---------- */
  def('ember_lance:cast', 0.7, 0, function (v, x) {             // gathering a lance of fire: flutter rises to a tight whine
    var d = x.dur || 1.5, n = Math.min(d, 0.8); v.wet(0.22);
    crackle(v, late(d, 1.1), d, 0.5, 1500, { env: 'hold', a: Math.min(d, 1.1) * 0.6, r: 0.05 });
    v.osc('sawtooth', 46, 104, 0, d, 0.42, { env: 'swell', dest: v.filt('lowpass', 180, 900, 1.4, 0, d), am: ['sine', 8, 26, 0.8] });
    v.osc('sine', 65, 165, 0, d, 0.22, { env: 'swell' });
    v.osc('sine', 440, 880, 0, d, 0.05, { env: 'swell' });
    v.nz('pink', 'bandpass', 300, 1500, 1.4, d - n, n, 0.45, { env: 'swell' });
  });
  def('ember_lance:launch', 1, 1, function (v) {                // tight jet + spit
    v.wet(0.18);
    roar(v, 0, 0.45, 0.9, 1.25);
    crackle(v, 0, 0.4, 0.45, 1800);
    v.osc('sine', 260, 85, 0, 0.2, 0.5, { a: 0.008 });
    v.osc('sine', 1100, 500, 0, 0.16, 0.08, { a: 0.004 });
    tk(v, 0, 2800, 0.3, 0.8);
  });
  def('ember_lance:impact', 1.0, 3, function (v) {
    v.wet(0.3); boom(v, 0, 140, 0.6, 1.1); crackle(v, 0.02, 0.9, 0.6, 1800);
    v.nz('pink', 'bandpass', 2600, 420, 0.8, 0, 0.4, 0.5, { a: 0.004, pan: -0.4, panTo: 0.4 });
  });
  def('glacial_spike:launch', 1, 1, function (v) {
    v.wet(0.25);
    v.nz('white', 'bandpass', 3000, 8500, 3.5, 0, 0.22, 0.6, { a: 0.03, pan: -0.4, panTo: 0.4 });
    v.parts(2090, P_GLASS, 0, 0.3, 0.28); crack(v, 0, 0.35, 3500);
    v.nz('pink', 'bandpass', 1000, 2600, 1.2, 0, 0.18, 0.4, { a: 0.03 });
  });
  def('glacial_spike:impact', 1, 2, function (v) {              // shard punches in, then splinters
    v.wet(0.25);
    crack(v, 0, 0.9, 3200); thunk(v, 0, 0.6, false);
    shatter(v, 0.01, 2480, 0.34, 0.85);
    v.osc('sine', 3300, 3100, 0.03, 0.3, 0.03, { a: 0.01 });                          // cold ring
  });
  def('frost_shackle:launch', 1, 3, function (v) {              // frost nova
    v.wet(0.35);
    v.nz('white', 'bandpass', 900, 7000, 1.2, 0, 0.4, 0.7, { a: 0.05 });
    v.nz('pink', 'lowpass', 500, 2500, 0.8, 0, 0.3, 0.5, { a: 0.04 });
    shatter(v, 0.06, 1800, 0.55, 0.8); crack(v, 0.05, 0.7, 2600);
    v.osc('sine', 150, 60, 0.03, 0.3, 0.6, { a: 0.005 });
  });
  def('frost_shackle:impact', 0.8, 2, function (v) {            // ice clamps shut around the legs
    v.wet(0.25);
    crack(v, 0, 0.7, 2800); knock(v, 0.002, 380, 0.5);
    v.parts(1480, P_GLASS, 0.01, 0.3, 0.3); v.parts(2220, P_GLASS, 0.05, 0.22, 0.2);
    crackle(v, 0.03, 0.35, 0.4, 3800);
  });
  def('stasis_prism:cast', 0.6, 0, function (v, x) {            // facets assembling: stepped glass tones over a tightening hum
    var d = x.dur || 1.5, i, n = Math.max(3, Math.round(d * 5)), sc = [1, 1.189, 1.498, 1.782, 2, 2.378, 2.997, 3.564]; v.wet(0.35);
    for (i = 0; i < n; i++) v.parts(660 * sc[i % sc.length], P_GLASS, (i / n) * d, 0.28, 0.1 + 0.1 * i / n, { pan: (i % 2 ? 0.5 : -0.5) });
    var a = v.fm(165, 330, 2.01, 1, 4, 0, d, 0.3, { env: 'swell' });
    v.lfo('sine', 5, 15, 8, 0, d, a.s.frequency);
    revSwell(v, late(d, 0.7), Math.min(d, 0.7), 0.22, 1320);
  });
  def('stasis_prism:launch', 1, 2, function (v) {
    v.wet(0.3);
    zap(v, 0, 1400, 500, 2.01, 5, 0.2, 0.8);
    v.parts(1980, P_GLASS, 0, 0.3, 0.2);
    v.nz('white', 'bandpass', 2400, 5200, 3, 0, 0.14, 0.22, { a: 0.04 });
  });
  def('stasis_prism:impact', 1, 3, function (v) {               // crystal seals shut
    v.wet(0.4);
    v.parts(1320, P_GLASS, 0, 0.8, 0.35, { pan: -0.4 }); v.parts(1980, P_GLASS, 0.05, 0.7, 0.25, { pan: 0.4 }); v.parts(2640, P_GLASS, 0.1, 0.6, 0.2);
    zap(v, 0, 300, 900, 2.01, 3, 0.18, 0.5);
    v.osc('sine', 110, 82, 0.1, 0.4, 0.4, { a: 0.01 });
    crack(v, 0.12, 0.3, 4000);
  });
  def('spell_rift:launch', 1, 3, function (v) {                 // tearing the weave
    v.wet(0.3);
    zap(v, 0, 2200, 160, 1.73, 9, 0.22, 0.9);
    v.nz('white', 'bandpass', 5000, 700, 2.2, 0, 0.2, 0.5, { a: 0.003, pan: -0.5, panTo: 0.5 });
    crack(v, 0, 0.5, 2400);
  });
  def('spell_rift:impact', 0.9, 3, function (v) {               // the target's spell is ripped out of the air
    v.wet(0.3);
    revSwell(v, 0, 0.09, 0.5, 880);
    crack(v, 0.09, 0.7, 2000); v.parts(1560, P_GLASS, 0.09, 0.18, 0.18);
    zap(v, 0.09, 700, 90, 2.3, 7, 0.3, 0.8);
    thump(v, 0.09, 130, 0.14, 0.5);
  });
  def('phase_step:launch', 1, 2, function (v) {
    v.wet(0.35);
    v.fm(380, 2700, 2.01, 3, 0.5, 0, 0.1, 0.45, { a: 0.01, pan: -0.6 });
    v.fm(2600, 700, 1.5, 2.5, 0.2, 0.1, 0.22, 0.4, { pan: 0.6 });
    v.nz('white', 'bandpass', 2400, 7500, 3, 0, 0.12, 0.26, { a: 0.05 });
    v.osc('sine', 160, 70, 0.1, 0.13, 0.5, { a: 0.003 });
    v.osc('sine', 1320, 0, 0.1, 0.4, 0.12, { a: 0.003, pan: -0.3 }); v.osc('sine', 1335, 0, 0.1, 0.4, 0.1, { a: 0.003, pan: 0.3 });   // ward hum
  });

  /* ---------- Shade ---------- */
  def('viper_strike:launch', 1, 1, function (v) {
    v.wet(0.08); swish(v, 0, 1500, 5400, 2100, 0.11, 0.8, 2.6); swish(v, 0.09, 1700, 6000, 2300, 0.11, 0.8, 2.6);
  });
  def('viper_strike:impact', 1, 2, function (v) {
    v.wet(0.12);
    snick(v, 0, 0.7, 5000); flesh(v, 0.003, 0.7); thump(v, 0, 210, 0.1, 0.5);
    snick(v, 0.08, 0.7, 5800); flesh(v, 0.083, 0.7); thump(v, 0.08, 190, 0.1, 0.5);
    v.nz('white', 'bandpass', 6000, 4200, 5, 0.1, 0.28, 0.2, { a: 0.04 });           // venom hiss (narrow, 0.28 s)
    v.fm(240, 160, 3.37, 2, 5, 0.1, 0.25, 0.08, { a: 0.03 });                         // venom bubbling
  });
  def('nerve_strike:launch', 1.2, 1, function (v) {               // one precise stab
    v.wet(0.06); swish(v, 0, 1800, 4600, 2600, 0.09, 0.7, 3); v.osc('sine', 200, 120, 0, 0.06, 0.2, { a: 0.004 });
  });
  def('nerve_strike:impact', 1, 3, function (v) {
    v.wet(0.18);
    thump(v, 0, 185, 0.16, 0.9); snick(v, 0, 0.45, 4200);
    var w = v.osc('sine', 1250, 720, 0.03, 0.4, 0.2, { a: 0.01 }); v.lfo('sine', 16, 8, 110, 0.03, 0.4, w.s.frequency);   // nerves jangling
    sub(v, 0, 80, 0.25, 0.5);
  });
  def('shadowstep:launch', 1, 2, function (v) {
    v.wet(0.4);
    darkSwell(v, 0, 0.26, 0.9);
    v.osc('sine', 130, 48, 0.25, 0.22, 0.7, { a: 0.004 });
    v.nz('pink', 'bandpass', 1700, 260, 2.2, 0.25, 0.3, 0.6, { a: 0.004, pan: -0.6, panTo: 0.6 });
    whisper(v, 0.27, 0.3, 0.12, 2600);
  });
  def('throat_jab:launch', 1.3, 1, function (v) { v.wet(0.06); swish(v, 0, 1100, 3200, 1500, 0.08, 0.7, 2.2); });
  def('throat_jab:impact', 1, 3, function (v) {
    v.wet(0.1);
    thump(v, 0, 230, 0.09, 0.8); crack(v, 0, 0.5, 2000);
    v.nz('pink', 'bandpass', 900, 380, 3, 0.02, 0.16, 0.5, { a: 0.01 });             // choked gulp
    v.osc('square', 260, 120, 0.02, 0.1, 0.18, { dest: v.filt('lowpass', 900, 300, 1, 0.02, 0.1) });
  });
  def('veil:launch', 1.6, 2, function (v) {                     // the long vanish
    v.wet(0.45);
    v.nz('pink', 'bandpass', 1900, 150, 2.4, 0, 0.7, 0.8, { a: 0.03, pan: 0.6, panTo: -0.6 });
    v.osc('sine', 392, 73, 0, 0.7, 0.25, { a: 0.02 });
    v.fm(180, 60, 0.5, 3, 0.2, 0, 0.6, 0.18, { a: 0.03 });
    whisper(v, 0.1, 0.55, 0.16, 2300);
    v.osc('sine', 1568, 1480, 0, 0.5, 0.03, { a: 0.05 });
  });
  def('phantom_guard:launch', 1, 2, function (v) {
    v.wet(0.4);
    darkSwell(v, 0, 0.22, 0.7);
    v.osc('sine', 98, 0, 0.2, 0.7, 0.6, { a: 0.01 }); v.osc('sine', 147.5, 0, 0.2, 0.6, 0.3, { a: 0.01 });
    v.parts(392, P_BELL, 0.2, 0.7, 0.14);                                             // hollow ghost bell
    v.nz('pink', 'bandpass', 500, 220, 3, 0.2, 0.5, 0.4, { a: 0.02 });
  });

  /* ---------- Dawnkeeper (lightwarden) ---------- */
  def('mending_light:cast', 0.6, 0, function (v, x) {           // a hymn gathering: choir swell + climbing chimes
    var d = x.dur || 1.8, i, n = Math.max(2, Math.round(d * 3)), sc = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568]; v.wet(0.4);
    choir(v, 0, 261.6, d, 0.11, { env: 'swell' }); choir(v, 0, 392, d, 0.06, { env: 'swell' });
    v.osc('sine', 130.8, 0, 0, d, 0.25, { env: 'swell' });
    for (i = 0; i < n; i++) chime(v, d * 0.15 + (i / n) * d * 0.8, sc[i % sc.length], 0.4, 0.12 + 0.1 * i / n);
  });
  def('mending_light:launch', 1, 1, function (v) {
    v.wet(0.38);
    bell(v, 0, 1046.5, 0.45, 0.22); chime(v, 0.03, 1568, 0.4, 0.3);
    v.osc('sine', 523.25, 1046.5, 0, 0.16, 0.2, { a: 0.02 });
    sparkle(v, 0, 5, 0.25, 2600, 5200, 0.04);
  }, true);
  def('mending_light:impact', 1, 2, function (v) {
    v.wet(0.4);
    chime(v, 0, 523.25, 0.7, 0.5); chime(v, 0.06, 659.25, 0.7, 0.45); chime(v, 0.12, 783.99, 0.7, 0.42); chime(v, 0.18, 1046.5, 0.9, 0.4);
    v.osc('sine', 261.6, 0, 0, 0.6, 0.3, { a: 0.03 }); v.osc('sine', 392, 0, 0, 0.6, 0.18, { a: 0.03 });
    choir(v, 0, 261.6, 0.7, 0.08, { a: 0.15, r: 0.4 });
    sparkle(v, 0.15, 5, 0.4, 2600, 5600, 0.03);
  }, true);
  def('renewing_bloom:launch', 1, 2, function (v) {
    v.wet(0.35);
    pluck(v, 0, 392, 0.35, 0.6); pluck(v, 0.07, 493.9, 0.35, 0.5); pluck(v, 0.14, 587.3, 0.4, 0.5);
    rustle(v, 0, 0.35, 0.45);
    v.osc('sine', 784, 0, 0.14, 0.4, 0.12, { a: 0.01 });
  }, true);
  def('renewing_bloom:impact', 0.8, 2, function (v) {           // petals opening on the target
    v.wet(0.35);
    pluck(v, 0, 587.3, 0.3, 0.5); pluck(v, 0.06, 784, 0.3, 0.4);
    rustle(v, 0, 0.22, 0.35);
    v.osc('sine', 1174.7, 0, 0.06, 0.35, 0.1, { a: 0.01 });
  }, true);
  def('aegis_of_dawn:launch', 1, 2, function (v) {
    v.wet(0.35);
    v.osc('sine', 98, 196, 0, 0.5, 0.5, { env: 'hold', a: 0.05, r: 0.3 });
    bell(v, 0.03, 392, 1.0, 0.3); chime(v, 0.03, 587.3, 0.9, 0.35); chime(v, 0.08, 784, 0.8, 0.25);
    v.nz('white', 'bandpass', 1600, 5200, 3, 0, 0.32, 0.22, { a: 0.14, pan: -0.5, panTo: 0.5 });
  }, true);
  def('aegis_of_dawn:impact', 0.7, 2, function (v) {            // the dome settles on the ally
    v.wet(0.35);
    v.parts(784, P_GLASS, 0, 0.4, 0.3); chime(v, 0.02, 1174.7, 0.5, 0.3);
    v.osc('sine', 196, 0, 0, 0.35, 0.3, { a: 0.02 });
  }, true);
  def('radiant_lash:launch', 1, 1, function (v) {
    v.wet(0.3);
    v.nz('white', 'bandpass', 1500, 8000, 2.2, 0, 0.14, 0.55, { a: 0.07, pan: -0.5, panTo: 0.5 });   // whip of light
    crack(v, 0.12, 0.6, 3500);
    chime(v, 0.12, 1568, 0.35, 0.4); v.parts(1046.5, P_BELL, 0.12, 0.3, 0.14);
  });
  def('radiant_lash:impact', 1, 2, function (v) {
    v.wet(0.32);
    chime(v, 0, 1318.5, 0.5, 0.45); chime(v, 0.01, 1975.5, 0.4, 0.3);
    crackle(v, 0, 0.4, 0.4, 3000);                                                   // searing sizzle
    v.osc('sine', 220, 110, 0, 0.14, 0.5, { a: 0.003 });
    tk(v, 0, 3400, 0.45, 1);
  });
  def('purify:launch', 1.3, 2, function (v) {
    v.wet(0.4);
    var f = [783.99, 987.77, 1174.7, 1568, 1975.5], i;
    for (i = 0; i < f.length; i++) chime(v, i * 0.045, f[i], 0.45, 0.4 - i * 0.03);
    sparkle(v, 0.05, 6, 0.3, 3000, 6000, 0.05);
  }, true);
  def('purify:impact', 1.3, 2, function (v) {                   // the taint lifts: a clean upward wipe
    v.wet(0.38);
    v.osc('sine', 660, 1980, 0, 0.22, 0.25, { a: 0.03 });
    chime(v, 0.12, 1975.5, 0.5, 0.35); chime(v, 0.16, 2637, 0.4, 0.2);
    v.nz('white', 'bandpass', 2000, 6000, 3, 0, 0.2, 0.15, { a: 0.1, pan: -0.4, panTo: 0.4 });
  }, true);
  def('blinding_radiance:launch', 0.72, 3, function (v) {
    v.wet(0.45);
    v.nz('white', 'bandpass', 1200, 4200, 0.6, 0, 0.4, 0.8, { a: 0.004 });           // flash (0.4 s, band-limited)
    bell(v, 0, 880, 1.1, 0.3); v.parts(1318.5, P_BELL, 0, 0.9, 0.22, { pan: -0.4 }); v.parts(1760, P_BELL, 0.01, 0.8, 0.16, { pan: 0.4 });
    v.osc('sine', 3520, 3400, 0.05, 0.9, 0.05, { a: 0.1 });                           // ear-ring
    thump(v, 0, 150, 0.2, 0.7);
  });
  def('blinding_radiance:impact', 1.1, 2, function (v) {        // dazzled: a sting and a ringing
    v.wet(0.3);
    tk(v, 0, 3800, 0.5, 1); chime(v, 0, 2093, 0.3, 0.4);
    v.osc('sine', 3136, 3050, 0.01, 0.5, 0.06, { a: 0.02 });
  });

  /* ---------- Ranger ---------- */
  def('piercing_shot:cast', 0.6, 0, function (v, x) {           // full draw: long creak, string singing higher, breath held
    var d = Math.min(x.dur || 1.5, 2); v.wet(0.08);
    creak(v, 0, d, 0.9);
    v.osc('sine', 330, 495, 0, d, 0.04, { env: 'swell' });
    v.osc('sine', 82, 110, 0, d, 0.18, { env: 'swell' });
  });
  def('piercing_shot:launch', 1, 2, function (v) {
    v.wet(0.14);
    twang(v, 0, 138, 1); v.osc('sine', 100, 55, 0, 0.14, 0.6, { a: 0.003 });
    whistle(v, 0.02, 0.34, 0.3, 2600);
  });
  def('piercing_shot:impact', 0.78, 3, function (v) {
    v.wet(0.16); thunk(v, 0, 1, true); thump(v, 0, 135, 0.22, 0.8); plate(v, 0.003, 0.35);
    v.nz('white', 'bandpass', 1200, 3200, 1.4, 0.005, 0.12, 0.35, { a: 0.015 });
  });
  def('quick_volley:launch', 1, 2, function (v) {
    v.wet(0.1);
    twang(v, 0, 180, 0.75); twang(v, 0.085, 192, 0.75); twang(v, 0.17, 204, 0.8);
    whistle(v, 0.02, 0.36, 0.2, 3300);
  });
  def('quick_volley:impact', 0.85, 2, function (v) {            // three arrows landing in a ripple
    v.wet(0.1); thunk(v, 0, 0.75, false); thunk(v, 0.07, 0.7, false); thunk(v, 0.14, 0.8, false);
  });
  def('hobbling_shot:launch', 1, 1, function (v) {              // low shot at the legs: duller twang, lower whistle
    v.wet(0.1); twang(v, 0, 150, 0.9); whistle(v, 0.02, 0.26, 0.2, 2100);
  });
  def('hobbling_shot:impact', 1, 2, function (v) {
    v.wet(0.12); thunk(v, 0, 0.9, false);
    v.osc('triangle', 300, 150, 0.01, 0.09, 0.5, { a: 0.002 });                       // bone/greave knock
    v.nz('brown', 'lowpass', 600, 200, 0.8, 0.02, 0.16, 0.5, { a: 0.01 });           // stumble scuff
  });
  def('amber_trap:launch', 1, 1, function (v) {                 // toss + clack on the sand
    v.wet(0.15);
    swish(v, 0, 600, 2000, 800, 0.2, 0.5, 1.5);
    v.parts(760, P_CLANG, 0.2, 0.14, 0.35); thump(v, 0.2, 180, 0.09, 0.5); knock(v, 0.2, 280, 0.35);
    rustle(v, 0.2, 0.15, 0.4);
  });
  def('amber_trap:impact', 1, 3, function (v) {                 // snap + resin hardening
    v.wet(0.3);
    v.parts(820, P_CLANG, 0, 0.16, 0.4); tk(v, 0, 2600, 0.6, 1); knock(v, 0.004, 300, 0.4);
    v.nz('pink', 'bandpass', 400, 1800, 2.5, 0.03, 0.3, 0.5, { env: 'swell' });      // glooping rise
    v.parts(990, P_GLASS, 0.3, 0.5, 0.3); v.parts(1485, P_GLASS, 0.33, 0.4, 0.2);
    pluck(v, 0.3, 247, 0.3, 0.5);
  });
  def('vault:launch', 1, 2, function (v) {
    v.wet(0.1);
    thump(v, 0, 170, 0.09, 0.6);                                                      // push-off
    v.nz('pink', 'bandpass', 500, 700, 1.1, 0.02, 0.36, 0.7, { mid: 2400, midAt: 0.4, a: 0.12, pan: -0.5, panTo: 0.5 });   // cloak rush
    v.nz('brown', 'lowpass', 500, 300, 0.8, 0.02, 0.3, 0.3, { a: 0.1 });
  });
  def('wild_aspect:launch', 1, 2, function (v) {
    v.wet(0.3);
    var lp = v.filt('lowpass', 500, 1500, 3, 0, 0.5);                                 // beast growl
    v.osc('sawtooth', 78, 118, 0, 0.55, 0.6, { env: 'hold', a: 0.1, r: 0.25, dest: lp, am: ['sawtooth', 27, 38, 0.7] });
    v.nz('pink', 'bandpass', 700, 1500, 2, 0, 0.5, 0.3, { env: 'hold', a: 0.1, r: 0.25 });
    rustle(v, 0, 0.5, 0.5); pluck(v, 0.05, 196, 0.4, 0.5); pluck(v, 0.15, 293.7, 0.4, 0.4);
  });

  /* ---------- Hexwright (blightcaller) ---------- */
  def('withering_curse:launch', 1.3, 1, function (v) {            // a muttered hex: whisper + sagging minor moan
    v.wet(0.38);
    whisper(v, 0, 0.5, 0.3, 2000);
    v.fm(196, 147, 0.5, 2, 4, 0, 0.5, 0.3, { a: 0.05 });
    v.osc('sine', 311, 233, 0.02, 0.45, 0.16, { a: 0.04, pan: -0.3 }); v.osc('sine', 330, 247, 0.02, 0.45, 0.1, { a: 0.04, pan: 0.3 });
  });
  def('withering_curse:impact', 0.9, 2, function (v) {          // life drying up: brittle crackle, drooping tones
    v.wet(0.32);
    sub(v, 0, 92, 0.4, 0.7);
    v.nz('crackle', 'bandpass', 1800, 900, 1.5, 0, 0.5, 0.6, { a: 0.02, rate: 0.7 });
    v.osc('triangle', 466, 277, 0, 0.5, 0.18, { a: 0.02, pan: -0.4 }); v.osc('triangle', 494, 294, 0.03, 0.5, 0.12, { a: 0.02, pan: 0.4 });
    whisper(v, 0.1, 0.35, 0.1, 1600);
  });
  def('cinder_brand:launch', 1.4, 1, function (v) {               // flicked gob of fel-fire
    v.wet(0.22);
    v.nz('pink', 'bandpass', 600, 900, 2.5, 0, 0.24, 0.8, { mid: 3000, midAt: 0.25, a: 0.02, pan: -0.4, panTo: 0.4 });
    sizzle(v, 0.02, 0.3, 0.5);
    v.fm(370, 123, 3.37, 5, 1, 0, 0.22, 0.4);
    tk(v, 0, 3000, 0.3, 1);
  });
  def('cinder_brand:impact', 1, 2, function (v) {               // the brand stamps on and keeps searing
    v.wet(0.25);
    thump(v, 0, 160, 0.16, 0.9); v.parts(520, P_CLANG, 0, 0.12, 0.16);
    sizzle(v, 0.02, 0.9, 0.65);
    v.fm(247, 82, 3.37, 8, 1, 0, 0.35, 0.4);
    v.osc('sine', 740, 370, 0, 0.3, 0.08, { a: 0.004 });
  });
  def('lifeleech:cast', 0.9, 0, function (v, x) {               // drawing on a pulse: dark swell with a quickening heartbeat
    var d = x.dur || 1.4, i, n = Math.max(2, Math.round(d * 2.6)), t; v.wet(0.35);
    darkSwell(v, 0, d, 0.55);
    for (i = 0; i < n; i++) {
      t = d * Math.pow(i / n, 0.8);
      v.osc('sine', 82, 46, t, 0.12, 0.3 + 0.3 * i / n, { a: 0.006 }); v.osc('sine', 70, 40, t + 0.11, 0.1, 0.18 + 0.2 * i / n, { a: 0.006 });
    }
    if (d > 0.5) whisper(v, d * 0.35, Math.min(0.7, d * 0.5), 0.12, 1900);
  });
  def('lifeleech:launch', 1, 1, function (v) {                  // shadowbolt leaves the hand
    v.wet(0.35);
    darkSwell(v, 0, 0.2, 0.8);
    v.osc('sine', 140, 52, 0.19, 0.25, 0.7, { a: 0.004 });
    v.nz('pink', 'bandpass', 1500, 300, 2.2, 0.19, 0.3, 0.5, { a: 0.004, pan: -0.5, panTo: 0.5 });
    v.fm(294, 98, 0.5, 5, 1, 0.19, 0.3, 0.25);
  });
  def('lifeleech:impact', 1, 2, function (v) {                  // hit, then the stolen life is sucked back
    v.wet(0.32);
    subDrop(v, 0, 110, 0.32, 0.9);
    v.nz('pink', 'bandpass', 300, 2200, 4, 0.1, 0.4, 0.4, { env: 'swell', pan: 0.5, panTo: -0.5 });   // drain: rising, cut off
    v.osc('sine', 196, 587, 0.1, 0.4, 0.14, { env: 'swell' }); v.osc('sine', 233, 698, 0.1, 0.4, 0.1, { env: 'swell' });
    v.osc('sine', 82, 46, 0.5, 0.14, 0.4, { a: 0.006 });                              // one stolen heartbeat
  });
  def('unravel:launch', 1.4, 2, function (v) {                    // threads of magic pulled loose: fast falling glassy run
    v.wet(0.32);
    var f = [1975.5, 1661, 1480, 1245, 1109, 932], i;
    for (i = 0; i < f.length; i++) v.fm(f[i], f[i] * 0.94, 1.41, 2, 0.3, i * 0.035, 0.12, 0.3, { a: 0.002, pan: (i % 2 ? 0.5 : -0.5) });
    v.nz('pink', 'bandpass', 2600, 500, 3, 0, 0.26, 0.3, { a: 0.02 });
    v.osc('sine', 140, 70, 0.2, 0.2, 0.4, { a: 0.004 });
  });
  def('unravel:impact', 0.95, 2, function (v) {                 // threads snap one after another
    v.wet(0.3);
    var i;
    for (i = 0; i < 4; i++) { tk(v, i * 0.045, 2600 + i * 500, 0.5, 2); v.osc('triangle', 1400 - i * 220, 500, i * 0.045, 0.05, 0.25, { a: 0.001, pan: (i % 2 ? 0.5 : -0.5) }); }
    subDrop(v, 0.02, 100, 0.34, 0.8);
    v.osc('sine', 932, 466, 0.16, 0.3, 0.08, { a: 0.01 });
  });
  def('terrify:cast', 0.9, 0, function (v, x) {                 // dread building: beating dissonant cluster, whispers closing in
    var d = x.dur || 1.2; v.wet(0.4);
    v.osc('sine', 207.7, 220, 0, d, 0.2, { env: 'swell', pan: -0.5 }); v.osc('sine', 220, 233, 0, d, 0.2, { env: 'swell', pan: 0.5 });
    v.osc('sine', 311, 330, 0, d, 0.1, { env: 'swell' });
    v.osc('sawtooth', 52, 78, 0, d, 0.35, { env: 'swell', dest: v.filt('lowpass', 200, 700, 2, 0, d), am: ['sine', 5, 17, 0.7] });
    if (d > 0.4) { whisper(v, d * 0.15, Math.min(0.8, d * 0.5), 0.14, 2300); whisper(v, late(d, 0.7), Math.min(d, 0.7), 0.18, 2900); }
  });
  def('terrify:launch', 1, 2, function (v) {                    // the scream: falling filtered FM wail
    v.wet(0.4);
    var bp = v.filt('bandpass', 1500, 700, 3, 0, 0.5);
    var s = v.fm(880, 330, 1.007, 3, 6, 0, 0.5, 1.2, { a: 0.03, dest: bp });
    v.lfo('sine', 11, 19, 30, 0, 0.5, s.s.frequency);
    v.fm(932, 349, 1.5, 2, 5, 0.01, 0.45, 0.25, { a: 0.03, pan: 0.5 });
    sub(v, 0, 110, 0.4, 0.5);
    whisper(v, 0, 0.4, 0.2, 2800);
  });
  def('terrify:impact', 0.9, 3, function (v) {                  // heart in the throat: drop, then a shivering tone
    v.wet(0.35);
    subDrop(v, 0, 96, 0.4, 0.9);
    v.osc('sine', 622, 587, 0.02, 0.6, 0.16, { a: 0.02, am: ['sine', 14, 9, 0.9], pan: -0.3 });
    v.osc('sine', 659, 622, 0.02, 0.6, 0.12, { a: 0.02, am: ['sine', 12, 8, 0.9], pan: 0.3 });
    v.osc('sine', 82, 46, 0.22, 0.12, 0.4, { a: 0.006 }); v.osc('sine', 82, 46, 0.4, 0.12, 0.3, { a: 0.006 });   // racing heart
  });
  def('umbral_ward:launch', 1, 2, function (v) {                // a shell of night: sub rise, hollow minor bell, hush
    v.wet(0.4);
    v.osc('sine', 65, 98, 0, 0.6, 0.6, { env: 'hold', a: 0.06, r: 0.35 });
    v.parts(311, P_BELL, 0.04, 0.9, 0.2); v.parts(370, P_BELL, 0.07, 0.7, 0.1);
    v.nz('pink', 'bandpass', 1400, 300, 2.5, 0, 0.4, 0.45, { a: 0.1, pan: -0.5, panTo: 0.5 });
    whisper(v, 0.1, 0.4, 0.1, 1800);
  });

  /* ability id + phase → definition key */
  var PHASES = { cast: 1, launch: 1, impact: 1 };
  var STAFF_CLS = { arcanist: 1, lightwarden: 1, blightcaller: 1, grovekeeper: 1 };
  function abilityKey(id, phase, opts) {
    var ph = PHASES[phase] ? phase : 'impact';
    var ab = (G.ABILITIES && typeof id === 'string' && Object.prototype.hasOwnProperty.call(G.ABILITIES, id)) ? G.ABILITIES[id] : null;
    var k = id + ':' + ph, cls = (opts && opts.cls) || (ab && ab.cls);
    if (id === 'auto' && ph !== 'cast' && typeof cls === 'string') {     // auto attacks: weapon by class
      var wk = 'auto_' + (STAFF_CLS[cls] === 1 ? 'staff' : cls) + ':' + ph;
      if (DEF[wk]) return wk;
    }
    if (DEF[k]) return k;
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
    var v = new Voice(E, t, (o.vol == null ? 1 : o.vol) * d.trim, o.pan || 0, o.pitch || 1, o.dest || E.sfx, o.rev || E.sfxRevIn || E.revIn);
    v.pr = d.pr; v.key = key;
    d.fn(v, o.x || NO);
    if (!v.live) v.free();
    return v;
  }

  /* =====================================================================================================
     Ambience = adaptive, fully synthesised MUSIC (no crowd, no noise beds, nothing sustained but oscillators).
     One "layer" per mode, cross-faded; 16th-note steps scheduled with lookahead against ctx.currentTime.
       menu  : "Rivalborne" main theme, D minor, 66 BPM, 32-bar form  A | B | A' | B'
       arena : battle music, D minor (phrygian bII in B), 112 BPM, 4-bar intro then a 48-bar loop
               A1 | A2 | B1 | B2 | C (breakdown) | A3 | T (turnaround)
     Intensity 0..1 (G.Audio.setIntensity, smoothed ~2 s) gates drum density, brass and the lead.
     The music section is self-contained: it only needs env.ctx, env.amb and env.revIn.
     ===================================================================================================== */
  var MODES = {
    arena: { step: 60 / 112 / 4, steps: 16, lvl: 0.16 },   // calibrated offline: ~-16 dB RMS vs a typical impact SFX at intensity 0.5
    menu: { step: 60 / 66 / 4, steps: 16, lvl: 0.25 }      // menu has no combat SFX to sit under: ~-12 dB
  };
  function mf(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  // chords: b = bass note (MIDI), v = upper voicing chosen for smooth voice-leading
  var CH = {
    Dm: { n: 'Dm', b: 38, v: [57, 62, 65] }, Bb: { n: 'Bb', b: 34, v: [58, 62, 65] }, F: { n: 'F', b: 41, v: [57, 60, 65] },
    C: { n: 'C', b: 36, v: [55, 60, 64] }, Gm: { n: 'Gm', b: 43, v: [58, 62, 67] }, A: { n: 'A', b: 33, v: [57, 61, 64] },
    Gm2: { n: 'Gm', b: 43, v: [55, 58, 62] }, Dm2: { n: 'Dm', b: 38, v: [53, 57, 62] }, Bb2: { n: 'Bb', b: 34, v: [53, 58, 62] },
    F2: { n: 'F', b: 41, v: [53, 57, 60] }, DmF: { n: 'Dm/F', b: 41, v: [57, 62, 65] }, Eo: { n: 'Edim', b: 40, v: [55, 58, 62] },
    Eb: { n: 'Eb', b: 39, v: [55, 58, 63] }
  };
  // melodies: per bar, [beat, midi, length in beats].  Theme motif = D-A (rising fifth) then G-F step descent.
  var MENU_A = [
    [[0, 62, 1], [1, 69, 2.5], [3.5, 67, 0.5]], [[0, 65, 2], [2, 62, 2]],
    [[0, 65, 1], [1, 72, 2.5], [3.5, 70, 0.5]], [[0, 69, 1.5], [1.5, 67, 0.5], [2, 64, 2]],
    [[0, 62, 1], [1, 69, 1.5], [2.5, 74, 1.5]], [[0, 72, 1], [1, 70, 2], [3, 67, 1]],
    [[0, 65, 1], [1, 70, 2], [3, 69, 0.5], [3.5, 67, 0.5]], [[0, 69, 3.5]]
  ];
  var MENU_B = [
    [[0, 74, 1.5], [1.5, 72, 0.5], [2, 70, 2]], [[0, 69, 1.5], [1.5, 67, 0.5], [2, 65, 2]],
    [[0, 70, 1], [1, 74, 1], [2, 77, 2]], [[0, 72, 2], [2, 69, 2]],
    [[0, 74, 1.5], [1.5, 72, 0.5], [2, 70, 1], [3, 67, 1]], [[0, 69, 2], [2, 74, 2]],
    [[0, 76, 1], [1, 74, 1], [2, 70, 1], [3, 67, 1]], [[0, 69, 3], [3, 73, 1]]
  ];
  var MENU_B2 = MENU_B.slice(0, 5).concat([[[0, 76, 1], [1, 73, 1], [2, 69, 2]], [[0, 74, 3.6]], []]);
  var ARENA_A = [
    [[0, 62, 1], [1, 69, 3]], [[0, 67, 1], [1, 65, 1], [2, 64, 1], [3, 65, 1]],
    [[0, 62, 1], [1, 70, 3]], [[0, 69, 1], [1, 67, 1], [2, 64, 2]],
    [[0, 62, 1], [1, 69, 2], [3, 74, 1]], [[0, 72, 1], [1, 70, 1], [2, 69, 2]],
    [[0, 70, 1.5], [1.5, 69, 0.5], [2, 67, 1], [3, 65, 1]], [[0, 69, 3], [3, 73, 1]]
  ];
  var ARENA_B = [
    [[0, 67, 1.5], [1.5, 70, 0.5], [2, 74, 2]], [[0, 74, 1], [1, 72, 1], [2, 70, 1], [3, 67, 1]],
    [[0, 69, 1.5], [1.5, 74, 0.5], [2, 77, 2]], [[0, 77, 1], [1, 76, 1], [2, 74, 2]],
    [[0, 75, 2], [2, 74, 1], [3, 70, 1]], [[0, 67, 1], [1, 70, 1], [2, 75, 2]],
    [[0, 76, 3], [3, 73, 1]], [[0, 69, 2]]
  ];
  var ARENA_C = [
    [[0, 62, 4]], [[0, 69, 4]], [[0, 67, 4]], [[0, 64, 2], [2, 67, 2]],
    [[0, 65, 4]], [[0, 62, 2], [2, 65, 2]], [[0, 64, 4]], [[0, 61, 2], [2, 64, 2]]
  ];
  var ARENA_T = [[[0, 70, 2], [2, 74, 2]], [[0, 77, 4]], [[0, 76, 2], [2, 79, 2]], [[0, 76, 1], [1, 73, 1], [2, 69, 2]]];
  // drum patterns, velocity per 16th.  Hits >= 0.8 always play; weaker ones need more intensity.
  var DR = {
    lowA: [1, 0, 0, 0.5, 0, 0, 0.8, 0, 0.9, 0, 0, 0.5, 0, 0, 0.7, 0],
    midA: [0, 0, 0.4, 0, 0.6, 0, 0, 0.4, 0, 0, 0.5, 0, 0.7, 0, 0, 0.5],
    rimA: [0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0.3],
    lowB: [1, 0, 0.5, 0, 0, 0, 0.8, 0, 1, 0, 0.5, 0, 0.8, 0, 0.6, 0],
    midB: [0, 0, 0, 0.5, 0.6, 0, 0, 0.5, 0, 0, 0, 0.5, 0.6, 0.4, 0, 0.5],
    rimB: [0, 0, 0.3, 0, 0.5, 0, 0.3, 0, 0, 0, 0.3, 0, 0.5, 0, 0.3, 0],
    lowC: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.6, 0, 0, 0, 0, 0],
    midC: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.4, 0]
  };
  var OST_A = [0, 0, 7, 0, 12, 0, 7, 12];                      // 8ths, semitones above the chord root
  var OST_B = [0, -1, 0, 0, 0, -1, 0, 0, 12, -1, 0, 0, 7, -1, 0, 0];   // 16th gallop (-1 = rest)
  var BR_A0 = [[0, 3, 1], [10, 1.5, 0.7], [12, 2.5, 0.85]], BR_A1 = [[6, 1.5, 0.7], [8, 4, 0.9]];
  var BR_B0 = [[0, 2, 1], [3, 1, 0.6], [6, 2.5, 0.8]], BR_B1 = [[0, 2, 1], [3, 1, 0.6], [6, 2, 0.8], [12, 1, 0.7], [14, 1.5, 0.85]];

  function buildForm(mode) {
    var F = [], i;
    function sec(name, chords, o) {
      for (i = 0; i < chords.length; i++) F.push({ sec: name, k: i, len: chords.length, ch: CH[chords[i]], mel: o.mel ? o.mel[i] : null, o: o });
    }
    if (mode === 'menu') {
      sec('A', ['Dm', 'Bb', 'F', 'C', 'Dm', 'Gm', 'Bb', 'A'], { mel: MENU_A, lead: 'horn', harp: 0 });
      sec('B', ['Gm2', 'Dm2', 'Bb2', 'F2', 'Gm2', 'DmF', 'Eo', 'A'], { mel: MENU_B, lead: 'flute', harp: 1 });
      sec("A'", ['Dm', 'Bb', 'F', 'C', 'Dm', 'Gm', 'Bb', 'A'], { mel: MENU_A, lead: 'both', harp: 0, rich: 1 });
      sec("B'", ['Gm2', 'Dm2', 'Bb2', 'F2', 'Gm2', 'A', 'Dm', 'Dm'], { mel: MENU_B2, lead: 'both2', harp: 1, rich: 1, end: 1 });
      F.intro = 0;
    } else {
      sec('Intro', ['Dm', 'Dm', 'Dm', 'Dm'], { dr: 'I', ost: 'I' });
      sec('A1', ['Dm', 'Dm', 'Bb', 'C', 'Dm', 'Dm', 'Bb', 'A'], { dr: 'A', ost: 'A', br: 'A' });
      sec('A2', ['Dm', 'Dm', 'Bb', 'C', 'Dm', 'Dm', 'Bb', 'A'], { dr: 'A', ost: 'A', br: 'A', mel: ARENA_A });
      sec('B1', ['Gm2', 'Gm2', 'Dm', 'Dm', 'Eb', 'Eb', 'A', 'A'], { dr: 'B', ost: 'B', br: 'B' });
      sec('B2', ['Gm2', 'Gm2', 'Dm', 'Dm', 'Eb', 'Eb', 'A', 'A'], { dr: 'B', ost: 'B', br: 'B', mel: ARENA_B });
      sec('C', ['Dm', 'Dm', 'C', 'C', 'Bb', 'Bb', 'A', 'A'], { dr: 'C', ost: 'C', mel: ARENA_C, soft: 1 });
      sec('A3', ['Dm', 'Dm', 'Bb', 'C'], { dr: 'A', ost: 'A', br: 'A', mel: ARENA_A, dbl: 1 });
      sec('T', ['Bb', 'Bb', 'C', 'A'], { dr: 'T', ost: 'T', br: 'T', mel: ARENA_T, dbl: 1 });
      F.intro = 4;
    }
    return F;
  }
  var FORMS = { menu: buildForm('menu'), arena: buildForm('arena') };
  function formBar(mode, bar) {
    var F = FORMS[mode];
    return F[bar < F.length ? bar : F.intro + (bar - F.intro) % (F.length - F.intro)];
  }

  /* ---- tiny note builder: oscillators -> [lowpass] -> envelope gain -> bus; everything stops & disconnects itself ---- */
  var mNoiseCache = {};
  function mNoiseBuf(c) {
    var sr = c.sampleRate, b = mNoiseCache[sr], d, i;
    if (!b) { b = c.createBuffer(1, Math.floor(sr * 0.15), sr); d = b.getChannelData(0); for (i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; mNoiseCache[sr] = b; }
    return b;
  }
  function mDone(L, src, nodes) {
    L.live++;
    src.onended = function () {
      var i; L.live--;
      for (i = 0; i < nodes.length; i++) { try { nodes[i].disconnect(); } catch (e) { /* ignore */ } }
    };
  }
  // o: {dest,t,dur,peak,a,r,perc,swell, oscs:[[type,f,gain,detune,fStart,sweepT]], lp:[f0,f1,q,sweepT], vib:[rate,depthHz,delay]}
  function mNote(L, o) {
    if (!L.lab && L.live >= 40) return;                                  // CPU guard (never reached in normal play)
    var c = L.c, t = o.t, peak = o.peak > 0.0003 ? o.peak : 0.0003, a = o.a || 0.005, r = o.r || 0.1, dur = o.dur, end, i, os, s, og;
    var g = c.createGain(), head = g, nodes = [g], last = null, lfo = null, lg = null, f;
    if (a > dur * 0.5) a = dur * 0.5;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a);
    if (o.perc) { end = t + dur; g.gain.exponentialRampToValueAtTime(peak * 0.001, end); }
    else { end = t + dur + r; g.gain.linearRampToValueAtTime(peak * (o.swell || 1), t + dur); g.gain.linearRampToValueAtTime(0, end); }
    if (o.lp) {
      f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = o.lp[2];
      f.frequency.setValueAtTime(clampF(o.lp[0]), t);
      if (o.lp[1]) f.frequency.exponentialRampToValueAtTime(clampF(o.lp[1]), t + o.lp[3]);
      f.connect(g); head = f; nodes.push(f);
    }
    g.connect(o.dest);
    if (o.vib) {
      lfo = c.createOscillator(); lfo.frequency.value = o.vib[0]; lg = c.createGain();
      lg.gain.setValueAtTime(0, t + o.vib[2]); lg.gain.linearRampToValueAtTime(o.vib[1], t + o.vib[2] + 0.3);
      lfo.connect(lg); lfo.start(t); lfo.stop(end + 0.02); nodes.push(lfo, lg);
    }
    for (i = 0; i < o.oscs.length; i++) {
      os = o.oscs[i]; s = c.createOscillator(); s.type = os[0];
      if (os[4]) { s.frequency.setValueAtTime(os[4], t); s.frequency.exponentialRampToValueAtTime(os[1], t + os[5]); } else s.frequency.value = os[1];
      if (os[3]) s.detune.value = os[3];
      og = c.createGain(); og.gain.value = os[2]; s.connect(og); og.connect(head);
      if (lg) lg.connect(s.frequency);
      s.start(t); s.stop(end + 0.02); nodes.push(s, og); last = s;
    }
    if (last) mDone(L, last, nodes);
    if (L.spans) L.spans.push([t, end]);
  }
  // very short, band-limited, quiet noise tick (drum-skin attack only; always < 150 ms)
  function mTick(L, dest, t, dur, fc, q, peak) {
    if (!L.lab && L.live >= 40) return;
    var c = L.c, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    if (dur > 0.12) dur = 0.12;
    s.buffer = mNoiseBuf(c); f.type = 'bandpass'; f.frequency.value = fc; f.Q.value = q;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + 0.002); g.gain.exponentialRampToValueAtTime(peak * 0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(dest); s.start(t, Math.random() * 0.02); s.stop(t + dur + 0.005);
    mDone(L, s, [s, f, g]);
  }

  /* ---- instruments ---- */
  function iPad(L, t, dur, ms, g) {                      // low string section: detuned saws, dark lowpass, slow bow
    var o = [], i, f;
    for (i = 0; i < ms.length; i++) { f = mf(ms[i]); o.push(['sawtooth', f, 1, -5], ['sawtooth', f, 0.8, 6]); }
    mNote(L, { dest: L.bPad, t: t, dur: dur, peak: g, a: Math.min(0.9, dur * 0.3), r: 0.9, oscs: o, lp: [520, 760, 0.5, dur * 0.5] });
    L.cur.n += ms.length;
  }
  function iHorn(L, t, dur, m, g) {                      // horn / low brass lead
    var f = mf(m);
    mNote(L, { dest: L.bLead, t: t, dur: dur, peak: g, a: 0.07, r: 0.2, oscs: [['sawtooth', f, 1, 0], ['triangle', f, 0.6, 3]],
      lp: [f * 1.5, Math.min(2600, f * 3.4), 0.8, 0.14], vib: [5, f * 0.0045, 0.28] });
    L.cur.n++;
  }
  function iFlute(L, t, dur, m, g) {                     // wooden flute: near-sine with weak partials, no breath noise
    var f = mf(m);
    mNote(L, { dest: L.bLead, t: t, dur: dur, peak: g, a: 0.06, r: 0.22, oscs: [['sine', f, 1, 0], ['sine', f * 2, 0.16, 0], ['sine', f * 3, 0.05, 0]],
      vib: [5.3, f * 0.005, 0.2] });
    L.cur.n++;
  }
  function iHarp(L, t, m, g, dur) {
    var f = mf(m); dur = dur || 1.7;
    mNote(L, { dest: L.bHarp, t: t, dur: dur, peak: g, a: 0.004, perc: 1, oscs: [['triangle', f, 1, 0], ['sine', f * 2, 0.3, 0]],
      lp: [Math.min(3600, f * 6), f * 1.5, 0.6, dur * 0.4] });
    L.cur.n++;
  }
  function iTimp(L, t, m, vel) {
    var f = mf(m);
    mNote(L, { dest: L.bDrum, t: t, dur: 1.2, peak: vel * 0.45, a: 0.004, perc: 1, oscs: [['sine', f, 1, 0, f * 1.6, 0.07], ['sine', f * 1.5, 0.22, 0]] });
    mNote(L, { dest: L.bDrum, t: t, dur: 0.22, peak: vel * 0.12, a: 0.002, perc: 1, oscs: [['triangle', f * 2, 1, 0, f * 3, 0.04]] });
    mTick(L, L.bDrum, t, 0.05, 350, 1, vel * 0.05);
    L.cur.n++; L.cur.d++;
  }
  function iTaiko(L, t, f, vel) {
    mNote(L, { dest: L.bDrum, t: t, dur: 0.38, peak: vel * 0.42, a: 0.003, perc: 1, oscs: [['sine', f, 1, 0, f * 2.1, 0.05]] });
    mNote(L, { dest: L.bDrum, t: t, dur: 0.07, peak: vel * 0.16, a: 0.002, perc: 1, oscs: [['triangle', f * 2.6, 1, 0, f * 4, 0.03]] });
    mTick(L, L.bDrum, t, 0.03, 900, 1.2, vel * 0.06);
    L.cur.n++; L.cur.d++;
  }
  function iRim(L, t, vel) {
    mNote(L, { dest: L.bDrum, t: t, dur: 0.05, peak: vel * 0.3, a: 0.001, perc: 1, oscs: [['triangle', 620, 1, 0, 820, 0.02]] });
    mTick(L, L.bDrum, t, 0.02, 1700, 2, vel * 0.05);
    L.cur.n++; L.cur.d++;
  }
  function iGhost(L, t, vel) {
    mNote(L, { dest: L.bDrum, t: t, dur: 0.09, peak: vel * 0.4, a: 0.002, perc: 1, oscs: [['sine', 165, 1, 0, 240, 0.02]] });
    L.cur.n++; L.cur.d++;
  }
  function iBoom(L, t, vel) {
    mNote(L, { dest: L.bDrum, t: t, dur: 1.0, peak: vel * 0.35, a: 0.006, perc: 1, oscs: [['sine', 44, 1, 0, 100, 0.12]] });
    L.cur.n++; L.cur.d++;
  }
  function iOst(L, t, m, dur, vel) {                     // staccato low strings
    var f = mf(m);
    mNote(L, { dest: L.bOst, t: t, dur: dur, peak: vel * 0.36, a: 0.006, perc: 1, oscs: [['sawtooth', f, 1, -4], ['sawtooth', f, 0.8, 5]],
      lp: [800 + 700 * vel, 240, 1.1, dur * 0.8] });
    L.cur.n++;
  }
  function iBass(L, t, m, dur, g) {
    var f = mf(m);
    mNote(L, { dest: L.bBass, t: t, dur: dur, peak: g, a: 0.03, r: 0.15, oscs: [['sine', f, 1, 0], ['triangle', f, 0.6, 0], ['sine', f * 2, 0.25, 0]] });
    L.cur.n++;
  }
  function iBrass(L, t, dur, ms, vel, swell) {           // brass section stab / swell
    var o = [], i;
    for (i = 0; i < ms.length; i++) o.push(['sawtooth', mf(ms[i]), 1, i % 2 ? 4 : -4]);
    o.push(['sawtooth', mf(ms[0] - 12), 0.7, 0]);
    mNote(L, { dest: L.bBrass, t: t, dur: dur, peak: vel * 0.14, a: swell ? dur * 0.5 : 0.03, r: 0.12, swell: swell || 1, oscs: o,
      lp: [450, 1300 + 900 * vel, 0.9, swell ? dur * 0.8 : 0.06] });
    L.cur.n += ms.length;
  }

  function leadG(mode, x) { return mode === 'menu' ? 0.8 + 0.2 * x : Math.max(0, Math.min(1, (x - 0.3) / 0.4)); }
  function brassG(mode, x) { return mode === 'menu' ? 1 : Math.max(0, Math.min(1, (x - 0.15) / 0.35)); }
  function drumG(mode, x) { return mode === 'menu' ? 0.6 + 0.4 * x : 0.6 + 0.4 * x; }
  function ostG(mode, x) { return mode === 'menu' ? 1 : 0.65 + 0.35 * x; }
  function setLayerIntensity(L, x, t, tau) {
    var p = [[L.bLead, leadG], [L.bBrass, brassG], [L.bDrum, drumG], [L.bOst, ostG]], i, v;
    for (i = 0; i < p.length; i++) {
      v = p[i][1](L.mode, x) * p[i][0].base;
      if (tau) p[i][0].gain.setTargetAtTime(v, t, tau); else p[i][0].gain.setValueAtTime(v, t);
    }
  }

  function createLayer(E, mode, t, x0) {
    var c = E.ctx, L = { mode: mode, cfg: MODES[mode], c: c, step: 0, nextT: t + 0.08, srcs: [], nodes: [], live: 0, lab: false, spans: null, form: null };
    L.x = L.xT = x0 == null ? 0.5 : x0;
    L.cur = { n: 0, d: 0 };
    L.g = c.createGain(); L.g.gain.value = 0; L.g.connect(E.amb);        // layer fader (dry)
    L.rev = c.createGain(); L.rev.gain.value = 0; L.rev.connect(E.revIn); // layer fader (reverb sends)
    L.amb = c.createGain(); L.amb.connect(L.g);                          // (legacy crowd bus: nothing feeds it any more)
    L.mus = c.createGain(); L.mus.gain.value = L.cfg.lvl;
    L.tone = c.createBiquadFilter(); L.tone.type = 'lowpass'; L.tone.frequency.value = 4800; L.tone.Q.value = 0.5;   // nothing bright leaves the music bus
    L.mus.connect(L.tone); L.tone.connect(L.g);
    L.wet = c.createBiquadFilter(); L.wet.type = 'lowpass'; L.wet.frequency.value = 2000; L.wet.Q.value = 0.5;       // dark reverb send
    L.wet.connect(L.rev);
    L.nodes.push(L.g, L.rev, L.amb, L.mus, L.tone, L.wet);
    function bus(level, send) {
      var b = c.createGain(), sg = c.createGain();
      b.base = level; b.gain.value = level; sg.gain.value = send;
      b.connect(L.mus); b.connect(sg); sg.connect(L.wet); L.nodes.push(b, sg);
      return b;
    }
    L.bPad = bus(mode === 'menu' ? 1 : 0.7, 0.3); L.bLead = bus(1, 0.4); L.bHarp = bus(1, 0.35); L.bDrum = bus(1, 0.16);
    L.bOst = bus(1, 0.08); L.bBass = bus(1, 0); L.bBrass = bus(1, 0.28);
    setLayerIntensity(L, L.x, t, 0);
    return L;
  }

  function hitOk(v, x) { return v >= 0.8 || (v >= 0.5 ? x >= 0.25 : x >= 0.6); }
  function stepMenu(L, B, s, t, sd, x, h) {
    var o = B.o, ch = B.ch, k = B.k, beat = sd * 4, i, nt, T, pat, idx, mel = B.mel, A2 = 45, D2 = 38;
    if (s === 0) {
      iPad(L, t, 16 * sd - 0.5, [ch.b + 12].concat(ch.v), 0.042);
      iBass(L, t, ch.b, 16 * sd - 0.3, 0.075);
    }
    // harp: 8th-note arpeggio over the chord (bass, voicing, top octave); thinner at the very end of the form
    if (s % 2 === 0) {
      T = [ch.b + 12, ch.v[0], ch.v[1], ch.v[2], ch.v[0] + 12];
      pat = o.harp ? [0, 2, 1, 3, 2, 4, 3, 1] : [0, 1, 2, 3, 4, 3, 2, 1];
      idx = s / 2;
      if (!(o.end && k === 7) || idx < 5) iHarp(L, t + h, T[o.end && k === 7 ? idx : pat[idx]], (idx % 4 === 0 ? 0.21 : 0.15) * (0.9 + Math.random() * 0.2));
      if (o.rich && idx % 4 === 2 && x >= 0.3) iHarp(L, t + h + 0.02, T[4] + (ch.v[1] - ch.v[0]), 0.08, 1.2);     // high sparkle on A'/B'
    }
    if (mel) for (i = 0; i < mel.length; i++) {
      nt = mel[i];
      if (Math.round(nt[0] * 4) === s) {
        if (o.lead === 'horn') iHorn(L, t, nt[2] * beat * 0.94, nt[1], 0.2);
        else if (o.lead === 'flute') iFlute(L, t, nt[2] * beat * 0.94, nt[1], 0.2);
        else if (o.lead === 'both') { iHorn(L, t, nt[2] * beat * 0.94, nt[1], 0.2); if (x >= 0.2) iFlute(L, t + 0.01, nt[2] * beat * 0.94, nt[1] + 12, 0.08); }
        else { iFlute(L, t, nt[2] * beat * 0.94, nt[1], 0.2); iHorn(L, t + 0.01, nt[2] * beat * 0.94, nt[1] - 12, 0.11); }
      }
    }
    // sparse timpani (D and A)
    if (o.end) {
      if (k === 5 && s % 2 === 0 && s >= 8) iTimp(L, t, A2, 0.3 + s * 0.035);
      if (k === 6 && s === 0) { iTimp(L, t, D2, 1); iBoom(L, t, 0.5); }
    } else if (o.harp) {
      if (k === 0 && s === 0) iTimp(L, t, D2, 0.6);
      if (k === 7 && s % 2 === 0 && (x >= 0.3 || s >= 12)) iTimp(L, t, A2, 0.25 + s * 0.04);
    } else {
      if ((k === 0 || k === 4) && s === 0) iTimp(L, t, D2, k ? 0.7 : 0.9);
      if (o.rich && (k === 2 || k === 6) && s === 0 && x >= 0.5) iTimp(L, t, D2, 0.45);
      if (k === 7 && (s === 8 || s === 12 || s === 14)) iTimp(L, t, A2, 0.4 + s * 0.02);
    }
  }
  function stepArena(L, B, s, t, sd, x, h, bar) {
    var o = B.o, ch = B.ch, k = B.k, beat = sd * 4, i, nt, v, pv, dv = 0.8 + 0.2 * x, mel = B.mel, br, root = ch.b + 12, off;
    var fill4 = (k % 4 === 3) && k !== B.len - 1, fill8 = k === B.len - 1, lowP, midP, rimP, prev;
    if (s === 0) {
      iPad(L, t, 16 * sd - 0.3, ch.v, o.soft ? 0.045 : 0.03);
      if (o.dr === 'B') { iBass(L, t, ch.b + 12, 6 * sd, 0.085); } else iBass(L, t, ch.b + 12, (o.soft ? 15 : 13) * sd, 0.085);
      prev = bar > 0 ? formBar('arena', bar - 1) : null;
      if (prev && (prev.k === prev.len - 1)) { iTaiko(L, t, 52, 1.15); iBoom(L, t, 0.8); }     // section downbeat
    }
    if (s === 8 && o.dr === 'B') iBass(L, t, ch.b + 12, 6 * sd, 0.075);
    // ---- drums
    if (o.dr === 'I') {
      if (k === 0) { if (s === 0 || s === 8) iTaiko(L, t + h, 55, 0.9); }
      else if (k === 1) { if (s === 0 || s === 6 || s === 8 || s === 14) iTaiko(L, t + h, 55, s % 8 ? 0.6 : 0.9); }
      else { v = DR.lowA[s]; if (v) iTaiko(L, t + h, 55, v * dv); if (k === 3 && DR.midA[s] && s < 8) iTaiko(L, t + h, 88, DR.midA[s]); }
    } else if (o.dr === 'T' && k >= 2) {
      if (k === 2) { if (s % 2 === 0) iTaiko(L, t + h, s % 4 ? 88 : 55, 0.55 + s * 0.02); }
      else iTaiko(L, t + h, s % 4 === 0 ? 55 : (s % 2 ? 110 : 82), 0.45 + s * 0.045);
    } else if (!(fill8 && s >= 8)) {
      lowP = o.dr === 'C' ? DR.lowC : o.dr === 'A' ? DR.lowA : DR.lowB;
      midP = o.dr === 'C' ? DR.midC : o.dr === 'A' ? DR.midA : DR.midB;
      rimP = o.dr === 'C' ? null : o.dr === 'A' ? DR.rimA : DR.rimB;
      v = lowP[s]; if (v && hitOk(v, x)) iTaiko(L, t + h, 55, v * dv * (0.92 + Math.random() * 0.12));
      if (!(fill4 && s >= 12)) {
        v = midP[s]; if (v && hitOk(v, x + (o.dr === 'C' ? 0.3 : 0))) iTaiko(L, t + h, 88, v * 0.8 * dv);
        v = rimP ? rimP[s] : 0; if (v && x >= 0.35) iRim(L, t + h, v);
        if (x >= 0.75 && o.dr !== 'C' && s % 2 === 1 && !lowP[s] && !midP[s]) iGhost(L, t + h, 0.22 + (x - 0.75) * 0.5);
      }
      if (o.dr === 'C' && k >= 6 && (k === 7 || s % 2 === 0) && s >= (k === 7 ? 0 : 8)) iGhost(L, t + h, 0.2 + (k - 6) * 0.25 + s * 0.02);   // breakdown build
    }
    if (fill4 && s >= 12 && o.dr !== 'I' && o.dr !== 'T' && x >= 0.15) iTaiko(L, t + h, s % 2 ? 110 : 88, (0.45 + (s - 12) * 0.13) * dv);
    if (fill8 && s >= 8 && o.dr !== 'T') { pv = (0.4 + (s - 8) * 0.075) * dv; if (o.dr === 'C' || o.dr === 'I') { if (s % 2 === 0 || s >= 12) iTaiko(L, t + h, s % 2 ? 88 : 55, pv); } else iTaiko(L, t + h, s % 4 === 0 ? 55 : (s % 2 ? 110 : 82), pv); }
    // ---- ostinato low strings
    if (o.ost === 'A' || (o.ost === 'I' && k >= 2)) {
      if (s % 2 === 0) iOst(L, t + h, root + OST_A[s / 2], sd * 1.7, s % 4 === 0 ? 0.9 : 0.65);
      else if (x >= 0.6 && o.ost === 'A' && (s === 3 || s === 11 || s === 15)) iOst(L, t + h, root, sd * 0.9, 0.45);
    } else if (o.ost === 'B') {
      off = OST_B[s]; if (off >= 0) iOst(L, t + h, root + off, sd * 1.1, s % 4 === 0 ? 0.95 : 0.6);
    } else if (o.ost === 'C') {
      if (s % 4 === 0) iOst(L, t + h, root + [0, 7, 12, 7][s / 4], sd * 3.4, 0.6);
    } else if (o.ost === 'T') {
      if (s % 2 === 0 || k === 3) iOst(L, t + h, root + (s >= 8 ? 12 : 0), sd * 1.5, 0.6 + s * 0.02);
    }
    // ---- brass
    if (o.br === 'T') { if (s === 0) iBrass(L, t, 15 * sd, ch.v, 0.75, k % 2 ? 1.5 : 1.25); }
    else if (o.br) {
      br = o.br === 'A' ? (k % 2 ? BR_A1 : BR_A0) : (k % 2 ? BR_B1 : BR_B0);
      for (i = 0; i < br.length; i++) if (br[i][0] === s && !(fill8 && s >= 8)) iBrass(L, t, br[i][1] * sd, ch.v, br[i][2] * (0.8 + 0.2 * x));
    } else if (o.dr === 'C' && k === 7 && s === 0) iBrass(L, t, 15 * sd, ch.v, 0.6, 1.6);
    // ---- lead (theme)
    if (mel) for (i = 0; i < mel.length; i++) {
      nt = mel[i];
      if (Math.round(nt[0] * 4) === s) {
        iHorn(L, t, nt[2] * beat * 0.9, nt[1], o.soft ? 0.17 : 0.22);
        if (o.dbl && x >= 0.7) iFlute(L, t, nt[2] * beat * 0.9, nt[1] + 12, 0.06);
        if (o.soft) iFlute(L, t + 0.02, nt[2] * beat * 0.9, nt[1] + 12, 0.05);
      }
    }
  }
  // one 16th-note step of music at absolute time t
  function scheduleStep(E, L, t) {
    var sd = L.cfg.step, s = L.step % 16, bar = Math.floor(L.step / 16), B = formBar(L.mode, bar), h = (Math.random() - 0.5) * 0.006;
    L.x += (L.xT - L.x) * (1 - Math.exp(-sd / 0.7));                     // ~2 s smoothing of the intensity
    if (s === 0) {
      L.cur = { bar: bar, sec: B.sec, chord: B.ch.n, x: Math.round(L.x * 100) / 100, n: 0, d: 0 };
      if (L.form) L.form.push(L.cur);
    }
    if (L.mode === 'arena') stepArena(L, B, s, t, sd, L.x, h, bar); else stepMenu(L, B, s, t, sd, L.x, h);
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
  var muted = false, volume = 1, wantMode = 'off', layer = null, dying = [], timer = null, intensity = 0.5;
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
      L.xT = intensity;
      while (L.nextT < now + 0.35) { scheduleStep(E, L, L.nextT); L.nextT += L.cfg.step; }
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
  function applyAmbience(fade) {
    if (!E) return;
    var now = ctx.currentTime, FADE = fade || 1.5, L;
    if (layer && layer.mode === wantMode) return;
    if (layer) {                                                         // fade the old layer out
      L = layer; layer = null;
      L.g.gain.cancelScheduledValues(now); L.g.gain.setValueAtTime(L.g.gain.value, now); L.g.gain.linearRampToValueAtTime(0, now + FADE);
      L.rev.gain.cancelScheduledValues(now); L.rev.gain.setValueAtTime(L.rev.gain.value, now); L.rev.gain.linearRampToValueAtTime(0, now + FADE);
      killLayer(L, now + FADE + 0.1, (FADE + 0.4) * 1000);   // disconnect only after the fade has finished
    }
    if (wantMode === 'arena' || wantMode === 'menu') {
      L = createLayer(E, wantMode, now, intensity);
      L.g.gain.setValueAtTime(0, now); L.g.gain.linearRampToValueAtTime(1, now + FADE);
      L.rev.gain.setValueAtTime(0, now); L.rev.gain.linearRampToValueAtTime(1, now + FADE);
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
      if (name === 'cheer' || name === 'gasp') return;   // crowd sounds removed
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
        applyAmbience(mode === 'victory' || mode === 'defeat' ? 0.6 : 1.5);   // end stings are SFX: just clear the music fast
      } catch (e) { /* never throw */ }
    },
    setIntensity: function (x) {                                         // 0..1 combat intensity, smoothed over ~2 s
      try {
        x = +x; if (!(x >= 0)) x = 0; if (x > 1) x = 1;
        intensity = x;
        if (E && layer) { layer.xT = x; setLayerIntensity(layer, x, ctx.currentTime, 0.7); }
      } catch (e) { /* never throw */ }
    },
    getIntensity: function () { return intensity; },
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
      ambience: function (env, mode, t0, secs, o) {                      // o: {intensity, startBar}; returns the layer (L.form = per-bar log, L.spans = note spans)
        o = o || NO;
        var L = createLayer(env, mode, t0, o.intensity == null ? 0.5 : o.intensity);
        L.lab = true; L.form = []; L.spans = [];
        L.g.gain.value = 1; L.rev.gain.value = 1;
        if (o.startBar) L.step = o.startBar * 16;
        while (L.nextT < t0 + secs) { scheduleStep(env, L, L.nextT); L.nextT += L.cfg.step; }
        return L;
      },
      musicForm: function (mode) { return FORMS[mode] ? FORMS[mode].map(function (b, i) { return { bar: i, sec: b.sec, chord: b.ch.n }; }) : []; },
      stats: function () { return { voices: voices.length, state: ctx ? ctx.state : 'none', mode: layer ? layer.mode : 'off', step: layer ? layer.step : 0, timer: !!timer }; }
    }
  };
  void api;
})();
