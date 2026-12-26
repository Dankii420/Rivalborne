/* 15-gl.js — shared WebGL renderer settings (so every module is authored + tested under identical output settings). */
(function () {
  'use strict';
  var G = window.G;
  // sim (x, y) on the ground plane  →  three.js (x, 0, z = y).  +Y is up.  Units are identical (a character is ~84 tall).
  G.makeRenderer = function (canvas, opts) {
    opts = opts || {};
    var r = new THREE.WebGLRenderer({ canvas: canvas, antialias: opts.antialias !== false, alpha: !!opts.alpha, powerPreference: 'high-performance' });
    r.outputEncoding = THREE.sRGBEncoding;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.15;
    r.shadowMap.enabled = opts.shadows !== false;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    return r;
  };
  G.makeCamera = function (aspect) { return new THREE.PerspectiveCamera(55, aspect || 16 / 9, 4, 14000); };
})();
