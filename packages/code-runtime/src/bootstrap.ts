// @ts-nocheck — plain JavaScript that runs inside the sandbox (see the note below).
/**
 * The sketch runtime. Serialized with Function#toString into the preview page, so it must stay
 * self-contained plain JavaScript (no imports, no closures over module scope, no TS syntax).
 *
 * Responsibilities, in order of importance:
 * 1. Keep the host informed: stats twice a second double as the heartbeat the host watchdog uses
 *    to detect a frozen sketch (infinite loop) and replace this iframe.
 * 2. Make frame pacing honest: a rAF meter reports fps / avg / p95 / worst frame time.
 * 3. Contain cost: cap devicePixelRatio, pause by holding rAF callbacks, release every WebGL
 *    context on dispose (browsers cap live contexts at ~16 and silently kill the oldest).
 * 4. Report errors with line numbers that match the user's code, and forward console output
 *    (batched, capped) without flooding the host.
 */
export function runtimeBootstrap() {
  'use strict';
  var parentWin = window.parent;

  // Sandboxed (opaque-origin) pages throw on localStorage / sessionStorage access; libraries such as
  // q5 read them at startup. Give the sketch working in-memory storage instead.
  ['localStorage', 'sessionStorage'].forEach(function (name) {
    try {
      void window[name];
    } catch (e) {
      var data = {};
      var store = {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
        setItem: function (k, v) { data[k] = String(v); },
        removeItem: function (k) { delete data[k]; },
        clear: function () { data = {}; },
        key: function (i) { return Object.keys(data)[i] || null; },
        get length() { return Object.keys(data).length; },
      };
      try {
        Object.defineProperty(window, name, { configurable: true, value: store });
      } catch (e2) {
        /* keep the throwing accessor */
      }
    }
  });
  var send = function (msg) {
    msg.__psdc = 1;
    try {
      parentWin.postMessage(msg, '*');
    } catch (e) {
      /* host gone */
    }
  };

  // ---- frame scheduler: one pump per real frame; held while paused ---------------------------
  // Chromium can run a document's animation frames several times per vsync (with the same
  // timestamp) when several previews share a renderer process. Sketches would then draw 2–4×
  // per frame for nothing. All rAF callbacks go through one native callback that runs them at
  // most once per distinct frame timestamp.
  var nativeRaf = window.requestAnimationFrame.bind(window);
  var paused = false;
  var callbacks = new Map();
  var nextId = 1;
  var pumpPending = false;
  var lastStamp = -1;
  var schedulePump = function () {
    if (pumpPending || paused || !callbacks.size) return;
    pumpPending = true;
    nativeRaf(pump);
  };
  var pump = function (t) {
    pumpPending = false;
    if (paused) return;
    if (t === lastStamp) {
      schedulePump();
      return;
    }
    lastStamp = t;
    var list = callbacks;
    callbacks = new Map();
    list.forEach(function (cb) {
      try {
        cb(t);
      } catch (err) {
        // Report like an uncaught error without stopping the other callbacks this frame.
        if (typeof reportError === 'function') reportError(err);
        else
          setTimeout(function () {
            throw err;
          });
      }
    });
    schedulePump();
  };
  window.requestAnimationFrame = function (cb) {
    var id = nextId++;
    callbacks.set(id, cb);
    schedulePump();
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    callbacks.delete(id);
  };
  var resume = function () {
    if (!paused) return;
    paused = false;
    lastFrame = 0;
    schedulePump();
  };

  // ---- WebGL context tracking (released on dispose) ------------------------------------------
  var contexts = [];
  var track = function (proto) {
    if (!proto || !proto.getContext) return;
    var original = proto.getContext;
    proto.getContext = function (kind) {
      var ctx = original.apply(this, arguments);
      if (ctx && /webgl|experimental-webgl/.test(String(kind)) && contexts.indexOf(ctx) < 0) contexts.push(ctx);
      return ctx;
    };
  };
  track(window.HTMLCanvasElement && HTMLCanvasElement.prototype);
  track(window.OffscreenCanvas && OffscreenCanvas.prototype);
  var releaseContexts = function () {
    for (var i = 0; i < contexts.length; i++) {
      try {
        var ext = contexts[i].getExtension('WEBGL_lose_context');
        if (ext) ext.loseContext();
      } catch (e) {
        /* already lost */
      }
    }
    contexts = [];
  };

  // ---- frame meter (also the heartbeat) -------------------------------------------------------
  var samples = [];
  var frames = 0;
  var lastFrame = 0;
  // The meter is an ordinary callback of the frame scheduler above, so it counts exactly the
  // frames the sketch gets. Exactly one meter registration may exist at a time.
  var meterId = 0;
  var scheduleMeter = function () {
    if (meterId) return;
    meterId = window.requestAnimationFrame(meter);
  };
  var meter = function (t) {
    meterId = 0;
    if (lastFrame) {
      samples.push(t - lastFrame);
      frames++;
    }
    lastFrame = t;
    scheduleMeter();
  };
  var report = function () {
    var s = samples;
    samples = [];
    var stats = { fps: 0, avg: 0, p95: 0, worst: 0, frames: frames };
    if (s.length) {
      var sum = 0;
      for (var i = 0; i < s.length; i++) sum += s[i];
      var sorted = s.slice().sort(function (a, b) {
        return a - b;
      });
      stats.avg = Math.round((sum / s.length) * 10) / 10;
      stats.fps = Math.round(1000 / (sum / s.length));
      stats.p95 = Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] * 10) / 10;
      stats.worst = Math.round(sorted[sorted.length - 1] * 10) / 10;
    }
    send({ type: 'stats', stats: stats, paused: paused, contexts: contexts.length });
  };
  setInterval(report, 500);

  // ---- console forwarding (batched every 100ms, at most 500 entries per run) --------------------
  var queue = [];
  var dropped = 0;
  var forwarded = 0;
  var fmt = function (v) {
    if (typeof v === 'string') return v;
    if (v instanceof Error) return v.name + ': ' + v.message;
    try {
      var j = JSON.stringify(v);
      return j === undefined ? String(v) : j.length > 2000 ? j.slice(0, 2000) + '…' : j;
    } catch (e) {
      return String(v);
    }
  };
  ['log', 'info', 'warn', 'error'].forEach(function (level) {
    var original = console[level].bind(console);
    console[level] = function () {
      original.apply(null, arguments);
      if (forwarded >= 500) {
        dropped++;
        return;
      }
      forwarded++;
      queue.push({ level: level, text: Array.prototype.map.call(arguments, fmt).join(' ').slice(0, 4000) });
    };
  });
  setInterval(function () {
    if (!queue.length && !dropped) return;
    send({ type: 'console', entries: queue, dropped: dropped });
    queue = [];
    dropped = 0;
  }, 100);

  // ---- loop guard (runtime half of loop-guard.ts) ------------------------------------------------
  window.__psdcLoop = function (line, limit) {
    var err = new Error('An endless loop was stopped at line ' + line + ': it ran for more than ' + (limit || 1000) / 1000 + ' s. If it is meant to run that long, add the comment // psdc-noprotect.');
    err.psdcLine = line;
    throw err;
  };

  // ---- errors -----------------------------------------------------------------------------------
  var userUrl = '';
  var lineOffset = 0;
  // The guard's error is thrown from this script, so take its line from the error, or its message.
  var loopLine = function (e) {
    if (e.error && e.error.psdcLine) return e.error.psdcLine;
    var m = /endless loop was stopped at line (\d+)/.exec(String(e.message || ''));
    return m ? Number(m[1]) : 0;
  };
  window.addEventListener('error', function (e) {
    var fromUser = !e.filename || e.filename === userUrl;
    send({
      type: 'error',
      error: {
        message: (e.error && e.error.message) || e.message || 'Script error',
        line: loopLine(e) || (fromUser && e.lineno ? Math.max(0, e.lineno - lineOffset) : 0),
        column: fromUser ? e.colno || 0 : 0,
        kind: /SyntaxError/.test(String(e.message)) ? 'syntax' : 'runtime',
      },
    });
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    send({ type: 'error', error: { message: (r && r.message) || String(r), line: (r && r.psdcLine) || 0, column: 0, kind: 'promise' } });
  });

  // ---- runners ----------------------------------------------------------------------------------
  var loadScript = function (src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.crossOrigin = 'anonymous'; // real error messages from library scripts (served with CORS)
      s.src = src;
      s.onload = resolve;
      s.onerror = function () {
        reject(new Error('Could not load ' + src));
      };
      document.head.appendChild(s);
    });
  };
  var blobUrl = function (code, type) {
    return URL.createObjectURL(new Blob([code], { type: type }));
  };

  var runGlsl = function (source, props) {
    var canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    var gl = canvas.getContext('webgl2', { premultipliedAlpha: true, alpha: true });
    if (!gl) throw new Error('WebGL 2 is not available');
    var header = /^\s*#version/.test(source) ? '' : '#version 300 es\nprecision highp float;\nuniform float u_time;\nuniform vec2 u_resolution;\nuniform vec2 u_mouse;\nout vec4 fragColor;\n';
    lineOffset = header ? header.split('\n').length - 1 : 0;
    var compile = function (type, src) {
      var sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        var log = gl.getShaderInfoLog(sh) || 'Shader error';
        var m = /ERROR:\s*\d+:(\d+):\s*(.*)/.exec(log);
        var err = new Error(m ? m[2] : log);
        err.glslLine = m ? Math.max(0, Number(m[1]) - lineOffset) : 0;
        throw err;
      }
      return sh;
    };
    var prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, '#version 300 es\nin vec2 p;\nvoid main(){gl_Position=vec4(p,0.,1.);}'));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, header + source));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'Link error');
    gl.useProgram(prog);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    var uTime = gl.getUniformLocation(prog, 'u_time');
    var uRes = gl.getUniformLocation(prog, 'u_resolution');
    var uMouse = gl.getUniformLocation(prog, 'u_mouse');
    var mouse = [0, 0];
    window.addEventListener('pointermove', function (e) {
      mouse = [e.clientX * devicePixelRatio, (innerHeight - e.clientY) * devicePixelRatio];
    });
    var start = performance.now();
    var frame = function (t) {
      var w = Math.round(innerWidth * devicePixelRatio);
      var h = Math.round(innerHeight * devicePixelRatio);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.uniform1f(uTime, (t - start) / 1000);
      gl.uniform2f(uRes, w, h);
      gl.uniform2f(uMouse, mouse[0], mouse[1]);
      // numeric props become float uniforms: props.speed → u_speed
      var p = window.psdc.props;
      for (var k in p) {
        if (typeof p[k] === 'number') {
          var l = gl.getUniformLocation(prog, 'u_' + k);
          if (l) gl.uniform1f(l, p[k]);
        }
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };

  var run = function (msg) {
    var realDpr = window.devicePixelRatio || 1;
    var cap = msg.pixelRatio > 0 ? msg.pixelRatio : 2;
    try {
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: function () { return Math.min(realDpr, cap); } });
    } catch (e) {
      /* read-only in this browser: sketches see the real ratio */
    }
    var listeners = [];
    window.psdc = {
      props: msg.props || {},
      onProps: function (cb) {
        listeners.push(cb);
      },
      _emit: function (p) {
        window.psdc.props = p;
        for (var i = 0; i < listeners.length; i++) listeners[i](p);
      },
    };
    if (msg.paused) paused = true;
    if (!msg.standalone) scheduleMeter();

    var started = function () {
      send({ type: 'started', runtime: msg.runtime });
    };
    var fail = function (err, kind) {
      send({ type: 'error', error: { message: (err && err.message) || String(err), line: (err && err.glslLine) || 0, column: 0, kind: kind } });
    };

    if (msg.runtime === 'glsl') {
      try {
        runGlsl(msg.code, msg.props);
        started();
      } catch (err) {
        fail(err, err && err.glslLine !== undefined ? 'syntax' : 'runtime');
      }
      return;
    }
    if (msg.runtime === 'q5') {
      // q5 starts itself once loaded and looks for setup/draw then: load the sketch first. It also
      // asks jsdelivr for its latest version when online; answer that locally (offline-first).
      var q5Fetch = window.fetch;
      window.fetch = function (input) {
        var url = String((input && input.url) || input);
        if (url.indexOf('data.jsdelivr.com') >= 0) return Promise.reject(new Error('offline'));
        return q5Fetch.apply(this, arguments);
      };
      userUrl = blobUrl(msg.code, 'text/javascript');
      loadScript(userUrl)
        .then(function () {
          return loadScript(msg.libs.q5);
        })
        .then(function () {
          started();
        })
        .catch(function (err) {
          fail(err, 'load');
        });
      return;
    }
    if (msg.runtime === 'p5') {
      if (msg.standalone && window.fetch) {
        // p5 fetches its error-message translations at load (a local file, then a CDN) and ignores
        // failures; exports stay offline, so answer those two requests locally.
        var realFetch = window.fetch;
        window.fetch = function (input) {
          var url = String((input && input.url) || input);
          if (/\/translations\/|^\.\/[\w-]+\.json$/.test(url)) return Promise.reject(new Error('offline export'));
          return realFetch.apply(this, arguments);
        };
      }
      loadScript(msg.libs.p5)
        .then(function () {
          // Exports are production pages: no friendly-error system (it also fetches translations from a CDN).
          if (msg.standalone && window.p5) window.p5.disableFriendlyErrors = true;
          userUrl = blobUrl(msg.code, 'text/javascript');
          return loadScript(userUrl);
        })
        .then(function () {
          // p5 only auto-starts global mode at page load; start it ourselves.
          if ((typeof window.setup === 'function' || typeof window.draw === 'function') && !window.p5.instance) new window.p5();
          started();
        })
        .catch(function (err) {
          fail(err, 'load');
        });
      return;
    }
    // Module sketches (three, canvas, html): bare imports resolve through an import map.
    var map = document.createElement('script');
    map.type = 'importmap';
    map.textContent = JSON.stringify({ imports: msg.importMap || { three: msg.libs.three, 'three/addons/': msg.libs.threeAddons } });
    document.head.appendChild(map);
    userUrl = blobUrl(msg.code, 'text/javascript');
    var s = document.createElement('script');
    s.type = 'module';
    s.src = userUrl;
    s.onload = started;
    s.onerror = function () {
      fail(new Error('Could not load the sketch'), 'load');
    };
    document.head.appendChild(s);
  };

  // Exported pages call this directly (no host).
  window.__psdcRun = run;

  window.addEventListener('message', function (e) {
    if (e.source !== parentWin) return;
    var msg = e.data;
    if (!msg || typeof msg.type !== 'string') return;
    if (msg.type === 'run') run(msg);
    else if (msg.type === 'pause') paused = true;
    else if (msg.type === 'resume') resume();
    else if (msg.type === 'props' && window.psdc) window.psdc._emit(msg.props || {});
    else if (msg.type === 'dispose') {
      paused = true;
      releaseContexts();
      send({ type: 'disposed' });
    }
  });
  send({ type: 'ready' });
}
