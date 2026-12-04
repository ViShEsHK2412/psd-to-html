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
 *
 * Background thread (Phase 9.2): the same function also runs inside a worker. The page hands its
 * canvas over (OffscreenCanvas), starts a worker from its own script text and relays: host messages
 * and input events in, everything the worker reports out. In the worker, a small `document` stand-in
 * gives the sketch's first canvas request the page's canvas, so most three.js / WebGL / canvas
 * sketches run there unchanged; module imports are rewritten to blob URLs (workers have no import maps).
 */
export function runtimeBootstrap() {
  'use strict';
  var inWorker = typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope;
  // the page script's own text: the worker runs exactly this code
  var ownSource = !inWorker && document.currentScript ? document.currentScript.textContent : '';
  var window = self;
  var parentWin = inWorker ? null : window.parent;

  // Sandboxed (opaque-origin) pages throw on localStorage / sessionStorage access; libraries such as
  // q5 read them at startup. Give the sketch working in-memory storage instead.
  if (!inWorker) ['localStorage', 'sessionStorage'].forEach(function (name) {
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
      if (inWorker) self.postMessage(msg);
      else parentWin.postMessage(msg, '*');
    } catch (e) {
      /* host gone */
    }
  };

  // ---- the worker's stand-ins for the page (Phase 9.2) ------------------------------------------
  var mainCanvas = null; // the page's canvas, transferred (an OffscreenCanvas)
  var canvasHandedOut = false;
  var seenCanvases = [];
  var view = { width: 300, height: 150 };
  var docShim = null;
  var noop = function () {};
  if (inWorker) {
    var shimNode = function () {
      return { style: {}, append: noop, prepend: noop, appendChild: function (n) { return n; }, removeChild: function (n) { return n; }, insertBefore: function (n) { return n; }, setAttribute: noop, classList: { add: noop, remove: noop, toggle: noop, contains: function () { return false; } } };
    };
    docShim = new EventTarget();
    docShim.body = shimNode();
    docShim.head = shimNode();
    docShim.documentElement = shimNode();
    docShim.hidden = false;
    docShim.visibilityState = 'visible';
    docShim.createElement = function (tag) {
      var t = String(tag).toLowerCase();
      if (t === 'canvas') {
        if (mainCanvas && !canvasHandedOut) {
          canvasHandedOut = true;
          return mainCanvas;
        }
        var extra = new OffscreenCanvas(300, 150);
        extra.style = {};
        return extra;
      }
      throw new Error('<' + t + '> elements are not available in the background thread (it has no page). ' + (t === 'img' ? 'Load images with createImageBitmap(await (await fetch(url)).blob()) or THREE.ImageBitmapLoader, ' : '') + 'or turn off Quality → Background thread.');
    };
    docShim.createElementNS = function (ns, tag) {
      return docShim.createElement(tag);
    };
    docShim.getElementById = function () {
      return null;
    };
    docShim.querySelector = function (sel) {
      return sel === 'canvas' ? seenCanvases[0] || null : null;
    };
    docShim.querySelectorAll = function (sel) {
      return sel === 'canvas' ? seenCanvases.slice() : [];
    };
    self.document = docShim;
    self.window = self;
    Object.defineProperty(self, 'innerWidth', { configurable: true, get: function () { return view.width; } });
    Object.defineProperty(self, 'innerHeight', { configurable: true, get: function () { return view.height; } });
  }
  /** The transferred canvas, dressed as the element libraries expect (sizes, pointer capture, root node). */
  var decorate = function (c) {
    c.style = {};
    var size = function (key) {
      Object.defineProperty(c, key, { configurable: true, get: function () { return key.indexOf('Height') > 0 ? view.height : view.width; } });
    };
    ['clientWidth', 'clientHeight', 'offsetWidth', 'offsetHeight'].forEach(size);
    c.getBoundingClientRect = function () {
      return { left: 0, top: 0, x: 0, y: 0, width: view.width, height: view.height, right: view.width, bottom: view.height };
    };
    c.setPointerCapture = noop;
    c.releasePointerCapture = noop;
    c.hasPointerCapture = function () {
      return false;
    };
    c.focus = noop;
    c.blur = noop;
    c.getRootNode = function () {
      return docShim;
    };
    c.ownerDocument = docShim;
    c.parentElement = c.parentNode = docShim.body;
    c.tagName = c.nodeName = 'CANVAS';
    c.nodeType = 1;
    c.isConnected = true;
    c.remove = noop;
    c.setAttribute = noop;
    c.getAttribute = function () {
      return null;
    };
    c.classList = docShim.body.classList;
  };
  /** An input event from the page, delivered like a bubbling one: canvas, then document, then window. */
  var fireInput = function (d) {
    if (!mainCanvas) return;
    var stopped = false;
    var targets = [mainCanvas, docShim, self];
    for (var i = 0; i < targets.length && !stopped; i++) {
      var ev = new Event(d.type, { cancelable: true });
      for (var k in d) {
        if (k === 'type') continue;
        try {
          Object.defineProperty(ev, k, { configurable: true, value: d[k] });
        } catch (e) {
          /* read-only */
        }
      }
      Object.defineProperty(ev, 'target', { configurable: true, value: mainCanvas });
      Object.defineProperty(ev, 'srcElement', { configurable: true, value: mainCanvas });
      ev.stopPropagation = function () {
        stopped = true;
      };
      targets[i].dispatchEvent(ev);
    }
  };

  // ---- clock: the sketch's time is virtual (Phase 8.4) -------------------------------------------
  // performance.now(), Date.now() and requestAnimationFrame timestamps all read one virtual clock that
  // advances only when a frame runs: by real elapsed time ('realtime': it stands still while the
  // transport is stopped or the preview hidden) or by exactly 1/fps ('fixed': paced to real time when
  // the sketch keeps up, never skipping a frame when it can't). So pause, step, seek and loop work the
  // same for every library. The frame meter, the watchdog and the loop guard use real time.
  var realNow = performance.now.bind(performance);
  window.__psdcNow = realNow;
  var realDateNow = Date.now.bind(Date);
  var vnow = realNow();
  var dateOffset = realDateNow() - vnow;
  try {
    performance.now = function () {
      return vnow;
    };
    Date.now = function () {
      return Math.floor(vnow + dateOffset);
    };
  } catch (e) {
    /* frozen built-ins: the sketch sees real time */
  }
  var clock = { mode: 'realtime', fps: 60, duration: 0, loop: false };
  var elapsed = 0; // virtual ms since the start
  var total = 0; // frames since the start (frame 0 runs at time 0)
  var firstDone = false;
  var lastDt = 0;
  var playing = true; // the transport
  var seekTarget = -1;
  var acc = 0; // fixed mode: real ms not yet turned into frames
  var lastReal = 0;
  var frameMs = function () {
    return 1000 / Math.max(1, clock.fps);
  };
  var advance = function (dt) {
    if (!firstDone) {
      firstDone = true;
      lastDt = 0;
      return;
    }
    vnow += dt;
    elapsed += dt;
    lastDt = dt;
    total++;
  };
  var timeInfo = function () {
    var t = elapsed / 1000;
    var fr = total;
    if (clock.duration > 0 && clock.loop) {
      t = t % clock.duration;
      if (clock.mode === 'fixed') fr = fr % Math.max(1, Math.round(clock.duration * clock.fps));
    }
    return { frame: fr, time: t, total: total, playing: playing && !paused, seeking: seekTarget >= 0 };
  };

  // ---- frame scheduler: one pump per real frame; held while paused, stopped or seeking ----------
  // Chromium can run a document's animation frames several times per vsync (with the same
  // timestamp) when several previews share a renderer process. Sketches would then draw 2–4×
  // per frame for nothing. All rAF callbacks go through one native callback that runs them at
  // most once per distinct frame timestamp.
  var nativeRaf = window.requestAnimationFrame
    ? window.requestAnimationFrame.bind(window)
    : function (cb) {
        return setTimeout(function () {
          cb(realNow());
        }, 16);
      };
  var paused = false; // the host: hidden preview, or the user's Pause
  var callbacks = new Map();
  var nextId = 1;
  var pumpPending = false;
  var lastStamp = -1;
  var halted = function () {
    return paused || !playing || seekTarget >= 0;
  };
  var schedulePump = function () {
    if (pumpPending || halted()) return;
    pumpPending = true;
    nativeRaf(pump);
  };
  var captureWanted = false;
  var firstFrameDone = false;
  /** The sketch's picture: its largest canvas (WebGL is read right after drawing, so it isn't blank). */
  var capture = function () {
    captureWanted = false;
    var best = null;
    var all = document.querySelectorAll('canvas');
    for (var i = 0; i < all.length; i++) if (!best || all[i].width * all[i].height > best.width * best.height) best = all[i];
    var out = { type: 'capture', width: 0, height: 0 };
    if (best && best.width && best.height && !best.toDataURL && best.convertToBlob) {
      // an OffscreenCanvas (background thread): the snapshot is taken now, encoded asynchronously
      var w = best.width;
      var h = best.height;
      best.convertToBlob({ type: 'image/png' }).then(
        function (blob) {
          var fr = new FileReader();
          fr.onload = function () {
            send({ type: 'capture', image: fr.result, width: w, height: h });
          };
          fr.onerror = function () {
            send(out);
          };
          fr.readAsDataURL(blob);
        },
        function () {
          send(out);
        },
      );
      return;
    }
    if (best && best.width && best.height) {
      try {
        out.image = best.toDataURL('image/png');
        out.width = best.width;
        out.height = best.height;
      } catch (e) {
        /* tainted canvas */
      }
    }
    send(out);
  };
  var runFrame = function () {
    var list = callbacks;
    callbacks = new Map();
    var began = gpuBegin();
    var t0 = realNow();
    list.forEach(function (cb) {
      try {
        cb(vnow);
      } catch (err) {
        // Report like an uncaught error without stopping the other callbacks this frame.
        if (typeof reportError === 'function') reportError(err);
        else
          setTimeout(function () {
            throw err;
          });
      }
    });
    cpuSum += realNow() - t0;
    cpuFrames++;
    gpuEnd(began);
    if (gpuWanted) webgpuTime();
    if (!firstFrameDone) {
      // exported pages show a still until the sketch has drawn
      firstFrameDone = true;
      if (inWorker) send({ type: 'first-frame' });
      var poster = document.getElementById('psdc-poster');
      if (poster) setTimeout(function () { poster.remove(); }, 0);
    }
    if (captureWanted) capture();
  };
  var sendTime;
  var atEnd = function () {
    // a duration without loop stops at its end, like a video
    if (clock.duration > 0 && !clock.loop && elapsed >= clock.duration * 1000 - 0.5 && playing) {
      playing = false;
      sendTime();
    }
  };
  var pump = function (t) {
    pumpPending = false;
    if (halted()) return;
    if (t === lastStamp) {
      schedulePump();
      return;
    }
    lastStamp = t;
    var real = lastReal ? Math.min(100, t - lastReal) : 0;
    lastReal = t;
    if (clock.mode === 'fixed') {
      if (firstDone) {
        acc += real;
        if (acc < frameMs() - 0.5) {
          schedulePump();
          return;
        }
        acc = Math.min(acc - frameMs(), frameMs()); // never catch up by skipping frames
      }
      advance(frameMs());
    } else advance(real || frameMs());
    runFrame();
    atEnd();
    schedulePump();
  };
  // Started with the transport stopped: still draw frame 0 once, so there is a picture to step from.
  var firstPending = false;
  var scheduleFirst = function () {
    if (firstPending || firstDone) return;
    firstPending = true;
    nativeRaf(function () {
      firstPending = false;
      if (firstDone || playing || seekTarget >= 0) return;
      advance(0);
      runFrame();
      sendTime();
    });
  };
  window.requestAnimationFrame = function (cb) {
    var id = nextId++;
    callbacks.set(id, cb);
    schedulePump();
    if (!playing && !firstDone && cb !== meter) scheduleFirst(); // the sketch's own frame, not the meter's
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    callbacks.delete(id);
  };
  var resume = function () {
    if (!paused) return;
    paused = false;
    lastFrame = 0;
    lastReal = 0;
    schedulePump();
  };
  /** One frame forward (the transport stays as it is). */
  var stepFrame = function () {
    if (seekTarget >= 0) return;
    advance(frameMs());
    runFrame();
    sendTime();
  };
  /** Fast-forwards to a later frame in 12 ms slices (the heartbeat keeps going). */
  var seekTo = function (target) {
    if (firstDone && target <= total) {
      sendTime();
      return;
    }
    seekTarget = target;
    var slice = function () {
      var end = realNow() + 12;
      while ((total < seekTarget || !firstDone) && realNow() < end) {
        advance(frameMs());
        runFrame();
      }
      if (total < seekTarget) {
        sendTime();
        setTimeout(slice, 0);
        return;
      }
      seekTarget = -1;
      lastReal = 0;
      acc = 0;
      sendTime();
      schedulePump();
    };
    slice();
  };

  // ---- WebGL context tracking (released on dispose) ------------------------------------------
  var contexts = [];
  var track = function (proto) {
    if (!proto || !proto.getContext) return;
    var original = proto.getContext;
    proto.getContext = function (kind) {
      var ctx = original.apply(this, arguments);
      if (ctx && inWorker && seenCanvases.indexOf(this) < 0) seenCanvases.push(this);
      if (ctx && String(kind) === 'webgpu') sawWebGPU = true;
      else if (ctx && String(kind) === '2d') saw2d = true;
      if (ctx && /webgl|experimental-webgl/.test(String(kind)) && contexts.indexOf(ctx) < 0) {
        contexts.push(ctx);
        if (this.addEventListener && !this.__psdcLost) {
          this.__psdcLost = true;
          this.addEventListener('webglcontextlost', function () {
            if (disposing) return;
            lost++;
            queue.push({ level: 'warn', text: 'A WebGL context was lost (too many live contexts, or the GPU was reset). Browsers keep about 16 per page: reuse one renderer instead of creating one per run or resize.' });
          });
        }
      }
      return ctx;
    };
  };
  track(window.HTMLCanvasElement && HTMLCanvasElement.prototype);
  track(window.OffscreenCanvas && OffscreenCanvas.prototype);

  // ---- performance figures (Phase 9.1) ---------------------------------------------------------
  // Draw calls, triangles and live WebGL objects are counted all the time (an increment per call);
  // GPU time needs a timer query per frame, so it runs only while the HUD or adaptive resolution
  // asks for it.
  var cpuSum = 0;
  var cpuFrames = 0;
  var drawSum = 0;
  var triSum = 0;
  var lost = 0;
  var gpuWanted = false;
  var gpuSum = 0;
  var gpuFrames = 0;
  var gpuSupported = false;
  var live = { textures: 0, buffers: 0, programs: 0, framebuffers: 0 };
  var liveSet = typeof WeakSet === 'function' ? new WeakSet() : null;
  var tris = function (mode, count, instances) {
    // TRIANGLES 4, TRIANGLE_STRIP 5, TRIANGLE_FAN 6
    var n = mode === 4 ? Math.floor(count / 3) : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0;
    return n * (instances || 1);
  };
  var instrument = function (proto) {
    if (!proto) return;
    var counted = function (name, key) {
      var create = proto['create' + name];
      var destroy = proto['delete' + name];
      if (!create || !destroy) return;
      proto['create' + name] = function () {
        var o = create.apply(this, arguments);
        if (o && liveSet && !liveSet.has(o)) {
          liveSet.add(o);
          live[key]++;
        }
        return o;
      };
      proto['delete' + name] = function (o) {
        if (o && liveSet && liveSet.has(o)) {
          liveSet.delete(o);
          live[key]--;
        }
        return destroy.apply(this, arguments);
      };
    };
    counted('Texture', 'textures');
    counted('Buffer', 'buffers');
    counted('Program', 'programs');
    counted('Framebuffer', 'framebuffers');
    var draw = function (name, countArg, instArg) {
      var original = proto[name];
      if (!original) return;
      proto[name] = function (mode) {
        drawSum++;
        triSum += tris(mode, arguments[countArg], instArg >= 0 ? arguments[instArg] : 1);
        return original.apply(this, arguments);
      };
    };
    draw('drawArrays', 2, -1);
    draw('drawElements', 1, -1);
    draw('drawArraysInstanced', 2, 3);
    draw('drawElementsInstanced', 1, 4);
    draw('drawRangeElements', 3, -1);
  };
  instrument(window.WebGLRenderingContext && WebGLRenderingContext.prototype);
  instrument(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype);

  // WebGPU (Phase 9.3): devices, draw calls (triangles from each pipeline's topology), live textures,
  // buffers and pipelines, and the queues submitted to (for the GPU time, see runFrame).
  var gpuDevices = [];
  var gpuQueues = [];
  var sawWebGPU = false;
  var saw2d = false;
  var topologies = typeof WeakMap === 'function' ? new WeakMap() : null;
  var passTopology = typeof WeakMap === 'function' ? new WeakMap() : null;
  var gpuTris = function (topology, count, instances) {
    var n = !topology || topology === 'triangle-list' ? Math.floor(count / 3) : topology === 'triangle-strip' ? Math.max(0, count - 2) : 0;
    return n * (instances || 1);
  };
  var wrapMethod = function (proto, name, make) {
    if (proto && typeof proto[name] === 'function') proto[name] = make(proto[name]);
  };
  var countLive = function (key) {
    return function (original) {
      return function () {
        var o = original.apply(this, arguments);
        if (o && liveSet && !liveSet.has(o)) {
          liveSet.add(o);
          live[key]++;
        }
        return o;
      };
    };
  };
  var countDestroy = function (key) {
    return function (original) {
      return function () {
        if (liveSet && liveSet.has(this)) {
          liveSet.delete(this);
          live[key]--;
        }
        return original.apply(this, arguments);
      };
    };
  };
  if (typeof GPUAdapter !== 'undefined') {
    wrapMethod(GPUAdapter.prototype, 'requestDevice', function (original) {
      return function () {
        return original.apply(this, arguments).then(function (d) {
          if (d && gpuDevices.indexOf(d) < 0) gpuDevices.push(d);
          return d;
        });
      };
    });
  }
  if (typeof GPUDevice !== 'undefined') {
    var notePipeline = function (p, desc) {
      if (p && topologies) topologies.set(p, (desc && desc.primitive && desc.primitive.topology) || 'triangle-list');
      if (p && liveSet && !liveSet.has(p)) {
        liveSet.add(p);
        live.programs++;
      }
      return p;
    };
    wrapMethod(GPUDevice.prototype, 'createTexture', countLive('textures'));
    wrapMethod(GPUDevice.prototype, 'createBuffer', countLive('buffers'));
    wrapMethod(GPUDevice.prototype, 'createComputePipeline', countLive('programs'));
    wrapMethod(GPUDevice.prototype, 'createRenderPipeline', function (original) {
      return function (desc) {
        return notePipeline(original.apply(this, arguments), desc);
      };
    });
    wrapMethod(GPUDevice.prototype, 'createRenderPipelineAsync', function (original) {
      return function (desc) {
        return original.apply(this, arguments).then(function (p) {
          return notePipeline(p, desc);
        });
      };
    });
  }
  if (typeof GPUTexture !== 'undefined') wrapMethod(GPUTexture.prototype, 'destroy', countDestroy('textures'));
  if (typeof GPUBuffer !== 'undefined') wrapMethod(GPUBuffer.prototype, 'destroy', countDestroy('buffers'));
  [typeof GPURenderPassEncoder !== 'undefined' && GPURenderPassEncoder.prototype, typeof GPURenderBundleEncoder !== 'undefined' && GPURenderBundleEncoder.prototype].forEach(function (proto) {
    if (!proto) return;
    wrapMethod(proto, 'setPipeline', function (original) {
      return function (p) {
        if (passTopology && topologies) passTopology.set(this, topologies.get(p));
        return original.apply(this, arguments);
      };
    });
    ['draw', 'drawIndexed'].forEach(function (name) {
      wrapMethod(proto, name, function (original) {
        return function (count, instances) {
          drawSum++;
          triSum += gpuTris(passTopology && passTopology.get(this), count, instances === undefined ? 1 : instances);
          return original.apply(this, arguments);
        };
      });
    });
    ['drawIndirect', 'drawIndexedIndirect'].forEach(function (name) {
      wrapMethod(proto, name, function (original) {
        return function () {
          drawSum++; // the counts live in a GPU buffer
          return original.apply(this, arguments);
        };
      });
    });
  });
  if (typeof GPUQueue !== 'undefined') {
    wrapMethod(GPUQueue.prototype, 'submit', function (original) {
      return function () {
        if (gpuWanted && gpuQueues.indexOf(this) < 0) gpuQueues.push(this);
        return original.apply(this, arguments);
      };
    });
  }
  /** WebGPU GPU time: from the end of the frame's JavaScript until the queues report the work done. */
  var webgpuTime = function () {
    if (!gpuQueues.length) return;
    var queues = gpuQueues;
    gpuQueues = [];
    var t0 = realNow();
    var left = queues.length;
    queues.forEach(function (q) {
      q.onSubmittedWorkDone().then(function () {
        if (--left) return;
        gpuSum += realNow() - t0;
        gpuFrames++;
        gpuSupported = true;
      }, noop);
    });
  };
  var hasWebGPU = function () {
    if (typeof navigator === 'undefined' || !navigator.gpu) return Promise.resolve(false);
    return navigator.gpu.requestAdapter().then(
      function (a) {
        return !!a;
      },
      function () {
        return false;
      },
    );
  };

  // GPU time: one TIME_ELAPSED query around each frame, per WebGL 2 context; results arrive a
  // frame or two later and are discarded when the GPU reports a disjoint (e.g. a clock change).
  var timers = typeof WeakMap === 'function' ? new WeakMap() : null;
  var timerOf = function (gl) {
    if (!timers || typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) return null;
    var t = timers.get(gl);
    if (!t) {
      var ext = null;
      try {
        ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
      } catch (e) {
        /* not available */
      }
      t = { ext: ext, pending: [] };
      timers.set(gl, t);
    }
    return t.ext ? t : null;
  };
  var gpuCollect = function (gl, t) {
    var frameGpu = 0;
    var got = false;
    while (t.pending.length) {
      var q = t.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      t.pending.shift();
      var disjoint = gl.getParameter(t.ext.GPU_DISJOINT_EXT);
      var ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
      gl.deleteQuery(q);
      if (!disjoint) {
        frameGpu += ns / 1e6;
        got = true;
      }
    }
    return got ? frameGpu : -1;
  };
  var gpuBegin = function () {
    if (!gpuWanted || !contexts.length) return null;
    var began = [];
    var total = 0;
    var any = false;
    for (var i = 0; i < contexts.length; i++) {
      var gl = contexts[i];
      if (gl.isContextLost && gl.isContextLost()) continue;
      var t = timerOf(gl);
      if (!t) continue;
      gpuSupported = true;
      var ms = gpuCollect(gl, t);
      if (ms >= 0) {
        total += ms;
        any = true;
      }
      if (t.pending.length > 4) continue; // results are late: don't pile up queries
      try {
        var q = gl.createQuery();
        gl.beginQuery(t.ext.TIME_ELAPSED_EXT, q);
        began.push({ gl: gl, t: t, q: q });
      } catch (e) {
        /* a query is already running (the sketch times itself) */
      }
    }
    if (any) {
      gpuSum += total;
      gpuFrames++;
    }
    return began;
  };
  var gpuEnd = function (began) {
    if (!began) return;
    for (var i = 0; i < began.length; i++) {
      var b = began[i];
      try {
        b.gl.endQuery(b.t.ext.TIME_ELAPSED_EXT);
        b.t.pending.push(b.q);
      } catch (e) {
        /* context lost meanwhile */
      }
    }
  };
  var disposing = false;
  var releaseContexts = function () {
    disposing = true;
    for (var d = 0; d < gpuDevices.length; d++) {
      try {
        gpuDevices[d].destroy();
      } catch (e) {
        /* already gone */
      }
    }
    gpuDevices = [];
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
  var meter = function () {
    meterId = 0;
    var t = realNow();
    if (lastFrame && seekTarget < 0) {
      samples.push(t - lastFrame);
      frames++;
    }
    lastFrame = t;
    scheduleMeter();
  };
  var relaying = false; // this page only relays a worker (Phase 9.2)
  var report = function () {
    if (relaying) return;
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
    var perf = perfStats(s);
    send({ type: 'stats', stats: stats, paused: paused, contexts: contexts.length, perf: perf });
    adapt(stats, perf);
  };
  var round1 = function (v) {
    return Math.round(v * 10) / 10;
  };
  var perfStats = function (s) {
    var big = { width: 0, height: 0 };
    var all = document.querySelectorAll('canvas');
    for (var i = 0; i < all.length; i++) if (all[i].width * all[i].height > big.width * big.height) big = { width: all[i].width, height: all[i].height };
    var n = Math.max(1, cpuFrames);
    var p = {
      cpu: round1(cpuSum / n),
      // small averages keep a decimal: a sketch drawing every other frame (p5 at 60 fps on a 144 Hz screen) is not 0
      drawCalls: drawSum / n < 10 ? round1(drawSum / n) : Math.round(drawSum / n),
      triangles: Math.round(triSum / n),
      textures: live.textures,
      buffers: live.buffers,
      programs: live.programs,
      framebuffers: live.framebuffers,
      canvas: big,
      dpr: Math.round(dprNow() * 100) / 100,
      scale: Math.round(scaleNow * 100) / 100,
      lost: lost,
      samples: s.map(round1),
      worker: inWorker,
    };
    var api = sawWebGPU && gpuDevices.length ? 'webgpu' : '';
    for (var c = 0; !api && c < contexts.length; c++) if (typeof WebGL2RenderingContext !== 'undefined' && contexts[c] instanceof WebGL2RenderingContext && !contexts[c].isContextLost()) api = 'webgl2';
    if (!api && contexts.length) api = 'webgl';
    if (!api && saw2d) api = '2d';
    if (api) p.api = api;
    if (gpuWanted && gpuSupported && gpuFrames) p.gpu = round1(gpuSum / gpuFrames);
    var mem = performance.memory;
    if (mem && mem.usedJSHeapSize) p.heap = round1(mem.usedJSHeapSize / 1048576);
    if (!cpuFrames) {
      p.cpu = 0;
      p.drawCalls = 0;
      p.triangles = 0;
    }
    cpuSum = cpuFrames = drawSum = triSum = gpuSum = gpuFrames = 0;
    return p;
  };

  // ---- render resolution (Phase 9.1) -------------------------------------------------------------
  // The sketch sees devicePixelRatio = min(screen, cap) × scale. Adaptive resolution lowers the scale
  // in steps while frames miss the target and raises it again when there is plenty of room, never
  // above the chosen scale; every change fires a resize event so the sketch resizes its canvas.
  var realDpr = window.devicePixelRatio || 1;
  var dprCap = 2;
  var render = { scale: 1, adaptive: false, minScale: 0.5, targetFps: 60 };
  var scaleNow = 1;
  var lastDown = 0;
  var calm = 0;
  var dprNow = function () {
    return Math.min(realDpr, dprCap) * scaleNow;
  };
  var clampScale = function (v) {
    return Math.max(0.1, Math.min(1, Math.round(v * 100) / 100));
  };
  var setRender = function (r) {
    r = r || {};
    render = {
      scale: clampScale(r.scale > 0 ? r.scale : 1),
      adaptive: !!r.adaptive,
      minScale: clampScale(r.minScale > 0 ? r.minScale : 0.5),
      targetFps: r.targetFps > 0 ? r.targetFps : 60,
    };
    if (render.minScale > render.scale) render.minScale = render.scale;
    gpuWanted = hudOn || render.adaptive;
  };
  var applyScale = function (v) {
    v = clampScale(v);
    if (Math.abs(v - scaleNow) < 0.005) return;
    scaleNow = v;
    try {
      window.dispatchEvent(new Event('resize'));
    } catch (e) {
      /* no listeners can fail us */
    }
  };
  var hudOn = false;
  var adapt = function (stats, perf) {
    if (!render.adaptive || halted() || stats.frames < 1 || perf.samples.length < 8) return;
    var budget = 1000 / render.targetFps;
    var busy = perf.cpu + (perf.gpu || 0);
    var now = realNow();
    if (stats.avg > budget * 1.2 || busy > budget * 0.9) {
      calm = 0;
      if (scaleNow > render.minScale) {
        lastDown = now;
        applyScale(Math.max(render.minScale, scaleNow * 0.85));
      }
    } else if (stats.avg < budget * 1.08 && busy < budget * 0.5) {
      // three calm windows (1.5 s) in a row, and not right after a step down
      if (++calm >= 3 && now - lastDown > 4000 && scaleNow < render.scale) {
        calm = 0;
        applyScale(Math.min(render.scale, scaleNow * 1.12));
      }
    } else calm = 0;
  };
  setInterval(report, 500);

  // ---- time reports: ~10×/s while the clock moves, at once after transport actions --------------
  var lastSent = -1;
  var lastPlaying = null;
  sendTime = function () {
    var ti = timeInfo();
    lastSent = ti.total;
    lastPlaying = ti.playing;
    send({ type: 'time', time: ti });
  };
  setInterval(function () {
    if (!firstDone) return;
    var ti = timeInfo();
    if (ti.total !== lastSent || ti.playing !== lastPlaying) sendTime();
  }, 100);

  // ---- parameters (psdc.params) ------------------------------------------------------------------
  var HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  var hex6 = function (v) {
    return /^#[0-9a-f]{3}$/i.test(v) ? '#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3] : v;
  };
  var triggers = {};
  var on = function (name, cb) {
    (triggers[name] = triggers[name] || []).push(cb);
  };
  /** Declarations in any shorthand → { name: spec } (see ParamSpec in @psdc/model). */
  var normalizeParams = function (decl) {
    var out = {};
    for (var k in decl) {
      if (!Object.prototype.hasOwnProperty.call(decl, k)) continue;
      var d = decl[k];
      var spec = null;
      if (typeof d === 'number') spec = { type: 'number', value: d };
      else if (typeof d === 'boolean') spec = { type: 'boolean', value: d };
      else if (typeof d === 'string') spec = HEX.test(d) ? { type: 'color', value: hex6(d) } : { type: 'text', value: d };
      else if (Array.isArray(d)) spec = { type: 'vector', value: d.map(Number) };
      else if (typeof d === 'function') {
        spec = { type: 'button' };
        on(k, d);
      } else if (d && typeof d === 'object') {
        var v = d.value;
        var type =
          d.type ||
          (Array.isArray(d.options) ? 'select' : typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : Array.isArray(v) ? 'vector' : typeof v === 'string' ? (HEX.test(v) ? 'color' : 'text') : typeof d.min === 'number' || typeof d.max === 'number' ? 'number' : 'button');
        spec = { type: type };
        if (type === 'button') {
          var fn = d.onClick || d.action;
          if (typeof fn === 'function') on(k, fn);
        } else if (type === 'select') {
          spec.options = (d.options || []).filter(function (o) {
            return typeof o === 'string' || typeof o === 'number';
          });
          spec.value = v !== undefined ? v : spec.options[0];
        } else if (type === 'number') spec.value = typeof v === 'number' ? v : typeof d.min === 'number' ? d.min : 0;
        else if (type === 'vector') spec.value = Array.isArray(v) ? v.map(Number) : [0, 0];
        else if (type === 'color') spec.value = hex6(typeof v === 'string' ? v : '#ffffff');
        else if (type === 'boolean') spec.value = !!v;
        else spec.value = v === undefined ? '' : String(v);
        ['min', 'max', 'step'].forEach(function (key) {
          if (typeof d[key] === 'number') spec[key] = d[key];
        });
        if (typeof d.label === 'string') spec.label = d.label;
        if (typeof d.folder === 'string') spec.folder = d.folder;
      }
      if (spec) out[k] = spec;
    }
    return out;
  };
  /** Whether a saved value still fits its declaration (else the declared default is used). */
  var fits = function (spec, v) {
    if (spec.type === 'number') return typeof v === 'number' && isFinite(v);
    if (spec.type === 'boolean') return typeof v === 'boolean';
    if (spec.type === 'color') return typeof v === 'string' && HEX.test(v);
    if (spec.type === 'text') return typeof v === 'string';
    if (spec.type === 'vector') return Array.isArray(v) && v.length === spec.value.length;
    if (spec.type === 'select') return spec.options.indexOf(v) >= 0;
    return false;
  };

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
    // Shadertoy style (void mainImage(out vec4, in vec2) with iTime, iResolution…): the shader is
    // wrapped, so code pasted from Shadertoy runs as it is (iChannel textures aside).
    var footer = '';
    if (header && /\bvoid\s+mainImage\s*\(/.test(source) && !/\bvoid\s+main\s*\(\s*\)/.test(source)) {
      [['vec3', 'iResolution'], ['float', 'iTime'], ['float', 'iTimeDelta'], ['int', 'iFrame'], ['vec4', 'iMouse']].forEach(function (u) {
        if (!new RegExp('\\buniform\\s+\\w+\\s+' + u[1] + '\\b').test(source)) header += 'uniform ' + u[0] + ' ' + u[1] + ';\n';
      });
      footer = '\nvoid main() { mainImage(fragColor, gl_FragCoord.xy); }\n';
      // texture inputs: iChannel0–3 (images from the asset library: `uniform sampler2D iChannel0; // asset=noise.png`)
      for (var ch = 0; ch < 4; ch++) {
        if (new RegExp('\\biChannel' + ch + '\\b').test(source) && !new RegExp('\\buniform\\s+\\w+\\s+iChannel' + ch + '\\b').test(source)) header += 'uniform sampler2D iChannel' + ch + ';\n';
      }
      if (/\biChannelResolution\b/.test(source) && !/\buniform\s+\w+\s+iChannelResolution\b/.test(source)) header += 'uniform vec3 iChannelResolution[4];\n';
    }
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
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, header + source + footer));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'Link error');
    gl.useProgram(prog);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    // Uniforms declared like `uniform float u_speed; // value=1 min=0 max=5` become parameters.
    var decl = {};
    var re = /uniform\s+(float|int|bool|vec2|vec3|vec4)\s+u_(\w+)\s*;[ \t]*(?:\/\/[ \t]*(.*))?/g;
    var m;
    while ((m = re.exec(source))) {
      var name = m[2];
      if (name === 'time' || name === 'resolution' || name === 'mouse' || name === 'frame') continue;
      var opts = {};
      String(m[3] || '').replace(/(\w+)\s*=\s*(#[0-9a-fA-F]+|[-\d.]+(?:\s*,\s*[-\d.]+)*|\w+)/g, function (_, key, val) {
        opts[key] = val;
        return '';
      });
      var num = function (v, d) {
        var n = parseFloat(v);
        return isFinite(n) ? n : d;
      };
      var d = { label: opts.label };
      if (m[1] === 'bool') d.value = opts.value === 'true' || opts.value === '1';
      else if (m[1] === 'vec3' && (opts.color !== undefined || (opts.value && opts.value[0] === '#'))) d.value = opts.value && opts.value[0] === '#' ? opts.value : '#ffffff';
      else if (m[1].indexOf('vec') === 0) {
        var size = Number(m[1][3]);
        var parts = String(opts.value || '').split(',').map(function (x) { return num(x, 0); });
        while (parts.length < size) parts.push(0);
        d.value = parts.slice(0, size);
      } else {
        d.value = num(opts.value, m[1] === 'int' ? 1 : 0.5);
        if (opts.min !== undefined) d.min = num(opts.min, 0);
        if (opts.max !== undefined) d.max = num(opts.max, 1);
        d.step = opts.step !== undefined ? num(opts.step, 0.01) : m[1] === 'int' ? 1 : undefined;
      }
      decl[name] = d;
    }
    if (Object.keys(decl).length) window.psdc.params(decl);
    // Textures (Phase 9.4): every sampler2D gets a texture unit, transparent until its image loads.
    // `// asset=wood.jpg wrap=repeat|clamp|mirror filter=mipmap|linear|nearest flip=true|false`
    // (defaults: repeat, mipmap, flipped so the image is upright, as on Shadertoy).
    var samplers = [];
    var full = header + source;
    var sre = /uniform\s+sampler2D\s+(\w+)\s*;[ \t]*(?:\/\/[ \t]*(.*))?/g;
    var sm;
    while ((sm = sre.exec(full))) {
      var sopts = {};
      String(sm[2] || '').replace(/(\w+)\s*=\s*([^\s]+)/g, function (_, key, val) {
        sopts[key] = val;
        return '';
      });
      var line = full.slice(0, sm.index).split('\n').length - lineOffset;
      samplers.push({ name: sm[1], opts: sopts, line: Math.max(0, line) });
    }
    var iChanRes = gl.getUniformLocation(prog, 'iChannelResolution');
    var chanRes = new Float32Array(12);
    samplers.forEach(function (s, unit) {
      var loc = gl.getUniformLocation(prog, s.name);
      if (!loc) return; // declared but unused: compiled away
      var tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      gl.uniform1i(loc, unit);
      var name = s.opts.asset;
      if (!name) return;
      var report = function (err) {
        send({ type: 'error', error: { message: s.name + ': ' + ((err && err.message) || String(err)), line: s.line, column: 0, kind: 'runtime' } });
      };
      var url;
      try {
        url = window.psdc.asset(name);
      } catch (err) {
        report(err);
        return;
      }
      if (!/\.(png|jpe?g|webp|avif|gif|bmp)$/i.test(name)) {
        report(new Error(name + ' is not an image: shader textures take .png, .jpg, .webp, .avif or .gif'));
        return;
      }
      var flip = s.opts.flip !== 'false';
      fetch(url)
        .then(function (r) {
          if (!r.ok) throw new Error('Could not load ' + name + ' (HTTP ' + r.status + ')');
          return r.blob();
        })
        .then(function (blob) {
          return createImageBitmap(blob, { imageOrientation: flip ? 'flipY' : 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
        })
        .then(function (bmp) {
          if (gl.isContextLost()) return;
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
          var wrap = s.opts.wrap === 'clamp' ? gl.CLAMP_TO_EDGE : s.opts.wrap === 'mirror' ? gl.MIRRORED_REPEAT : gl.REPEAT;
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
          var filter = s.opts.filter || 'mipmap';
          if (filter === 'mipmap') gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter === 'nearest' ? gl.NEAREST : filter === 'mipmap' ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === 'nearest' ? gl.NEAREST : gl.LINEAR);
          var ch = /^iChannel([0-3])$/.exec(s.name);
          if (ch && iChanRes) {
            chanRes.set([bmp.width, bmp.height, 1], Number(ch[1]) * 3);
            gl.uniform3fv(iChanRes, chanRes);
          }
          if (bmp.close) bmp.close();
          if (!playing && !paused && seekTarget < 0) runFrame(); // the transport is stopped: show the texture now
        })
        .catch(report);
    });
    var uFrame = gl.getUniformLocation(prog, 'u_frame');
    var hexToRgb = function (h) {
      var n = parseInt(h.slice(1, 7), 16);
      return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    };
    var uTime = gl.getUniformLocation(prog, 'u_time');
    var uRes = gl.getUniformLocation(prog, 'u_resolution');
    var uMouse = gl.getUniformLocation(prog, 'u_mouse');
    var mouse = [0, 0];
    var click = [0, 0]; // Shadertoy's iMouse.zw: where the button went down (negative once released)
    var down = false;
    window.addEventListener('pointermove', function (e) {
      mouse = [e.clientX * devicePixelRatio, (innerHeight - e.clientY) * devicePixelRatio];
    });
    window.addEventListener('pointerdown', function (e) {
      down = true;
      mouse = [e.clientX * devicePixelRatio, (innerHeight - e.clientY) * devicePixelRatio];
      click = mouse.slice();
    });
    window.addEventListener('pointerup', function () {
      down = false;
      click = [-Math.abs(click[0]), -Math.abs(click[1])];
    });
    var iRes = gl.getUniformLocation(prog, 'iResolution');
    var iTime = gl.getUniformLocation(prog, 'iTime');
    var iDelta = gl.getUniformLocation(prog, 'iTimeDelta');
    var iFrame = gl.getUniformLocation(prog, 'iFrame');
    var iMouse = gl.getUniformLocation(prog, 'iMouse');
    var start = performance.now();
    var frame = function (t) {
      var w = Math.round(innerWidth * devicePixelRatio);
      var h = Math.round(innerHeight * devicePixelRatio);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.uniform1f(uTime, window.psdc.time);
      if (uFrame) gl.uniform1f(uFrame, window.psdc.frame);
      gl.uniform2f(uRes, w, h);
      gl.uniform2f(uMouse, mouse[0], mouse[1]);
      if (iRes) gl.uniform3f(iRes, w, h, 1);
      if (iTime) gl.uniform1f(iTime, window.psdc.time);
      if (iDelta) gl.uniform1f(iDelta, window.psdc.deltaTime);
      if (iFrame) gl.uniform1i(iFrame, window.psdc.frame);
      if (iMouse) gl.uniform4f(iMouse, mouse[0], mouse[1], click[0], click[1]);
      // props become uniforms: numbers and booleans → float, "#hex" → vec3, arrays → vec2–4
      var p = window.psdc.props;
      for (var k in p) {
        var l = gl.getUniformLocation(prog, 'u_' + k);
        if (!l) continue;
        var v = p[k];
        if (typeof v === 'number') gl.uniform1f(l, v);
        else if (typeof v === 'boolean') gl.uniform1f(l, v ? 1 : 0);
        else if (typeof v === 'string' && v[0] === '#') gl.uniform3fv(l, hexToRgb(v));
        else if (Array.isArray(v) && v.length >= 2 && v.length <= 4) gl['uniform' + v.length + 'fv'](l, v);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };

  // ---- the asset library (Phase 9.4) ---------------------------------------------------------------
  // psdc.asset(name) → a URL any loader takes (three's, p5's loadImage / loadModel, fetch, <video>).
  // Exports carry assets as data: URLs; each becomes a blob URL when first asked for, ending in
  // "#<name>" so loaders that look at the extension (p5's loadModel) still see it.
  var assetUrls = {};
  var assetCache = {};
  var assetKey = function (name) {
    name = String(name);
    if (Object.prototype.hasOwnProperty.call(assetUrls, name)) return name;
    // forgiving: a path ("textures/wood.png", as a .gltf refers to its files) and any letter case
    var base = name.split(/[\\/]/).pop().split(/[?#]/)[0];
    try {
      base = decodeURIComponent(base);
    } catch (e) {
      /* not encoded */
    }
    var lower = base.toLowerCase();
    for (var k in assetUrls) if (k.toLowerCase() === lower) return k;
    return null;
  };
  var assetUrl = function (name) {
    var key = assetKey(name);
    if (key === null) return null;
    if (!assetCache[key]) {
      var u = assetUrls[key];
      var m = /^data:([^;,]*)(;base64)?,/.exec(u);
      if (m) {
        var body = u.slice(m[0].length);
        var bytes;
        if (m[2]) {
          var bin = atob(body);
          bytes = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        } else bytes = new TextEncoder().encode(decodeURIComponent(body));
        u = URL.createObjectURL(new Blob([bytes], { type: m[1] || 'application/octet-stream' })) + '#' + encodeURIComponent(key);
      }
      assetCache[key] = u;
    }
    return assetCache[key];
  };
  var assetNames = function () {
    return Object.keys(assetUrls).sort();
  };
  var missingAsset = function (name, standalone) {
    var names = assetNames();
    return new Error(
      'No file "' + name + '" in the asset library' +
        (names.length ? '. It has: ' + names.slice(0, 12).join(', ') + (names.length > 12 ? ', …' : '') : standalone ? '' : ': it is empty. Add files in the Assets tab of the Sketch view'),
    );
  };
  // Exports inline three's addons as data: URLs; the loaders' default decoder locations (relative to
  // import.meta.url) become psdc-lib:/<path>, answered from the files the export carries.
  var libFiles = {};
  var libFetch = null;
  var installLibFetch = function () {
    if (libFetch || !window.fetch) return;
    libFetch = window.fetch;
    window.fetch = function (input) {
      var url = String((input && input.url) || input);
      if (url.indexOf('psdc-lib:') === 0) {
        var path = url.slice('psdc-lib:'.length).replace(/^\/+/, '');
        if (Object.prototype.hasOwnProperty.call(libFiles, path)) return libFetch.call(this, libFiles[path]);
        return Promise.reject(new TypeError('This export does not include ' + path));
      }
      return libFetch.apply(this, arguments);
    };
  };

  var run = function (msg) {
    assetUrls = msg.assets || {};
    assetCache = {};
    libFiles = msg.libFiles || {};
    installLibFetch();
    realDpr = window.devicePixelRatio || 1;
    dprCap = msg.pixelRatio > 0 ? msg.pixelRatio : 2;
    hudOn = !!msg.hud;
    setRender(msg.render);
    scaleNow = render.scale;
    try {
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: dprNow });
    } catch (e) {
      /* read-only in this browser: sketches see the real ratio */
    }
    var listeners = [];
    if (msg.clock) clock = { mode: msg.clock.mode === 'fixed' ? 'fixed' : 'realtime', fps: msg.clock.fps > 0 ? msg.clock.fps : 60, duration: msg.clock.duration > 0 ? msg.clock.duration : 0, loop: !!msg.clock.loop };
    if (msg.stopped) playing = false;
    var props = msg.props || {};
    window.psdc = {
      props: props,
      onProps: function (cb) {
        listeners.push(cb);
      },
      /**
       * Declares the sketch's parameters and returns the live props object (values the editor saved
       * win when they still fit; new ones start at their declared default). Shorthands: a number, a
       * boolean, a "#hex" colour, a string, an array (vector), a function (button), or an object
       * { value, min, max, step, options, label, folder, type }.
       */
      params: function (decl) {
        var schema = normalizeParams(decl || {});
        for (var k in schema) {
          if (schema[k].type === 'button') continue;
          if (!fits(schema[k], props[k])) props[k] = Array.isArray(schema[k].value) ? schema[k].value.slice() : schema[k].value;
        }
        send({ type: 'params', schema: schema });
        return props;
      },
      /** psdc.on('name', fn): runs when the button parameter "name" is pressed. */
      on: on,
      /** The URL of a file in the project's asset library, for any loader: psdc.asset('robot.glb'). */
      asset: function (name) {
        var u = assetUrl(name);
        if (u === null) throw missingAsset(name, msg.standalone);
        return u;
      },
      /** Whether the asset library has a file (by name; any letter case). */
      hasAsset: function (name) {
        return assetKey(name) !== null;
      },
      _emit: function (p) {
        // update in place: sketches may hold the object psdc.params() returned
        for (var k in props) if (!(k in p)) delete props[k];
        for (var j in p) props[j] = p[j];
        for (var i = 0; i < listeners.length; i++) listeners[i](props);
      },
    };
    Object.defineProperties(window.psdc, {
      /** seconds since the start (wraps with a looping duration) */
      time: { get: function () { return timeInfo().time; } },
      /** frames since the start (wraps with a looping duration in fixed mode) */
      frame: { get: function () { return timeInfo().frame; } },
      /** seconds the last frame advanced */
      deltaTime: { get: function () { return lastDt / 1000; } },
      fps: { get: function () { return clock.fps; } },
      duration: { get: function () { return clock.duration; } },
      /** 0–1 through the duration (0 when open-ended) */
      progress: { get: function () { return clock.duration > 0 ? Math.min(1, timeInfo().time / clock.duration) : 0; } },
      playing: { get: function () { return timeInfo().playing; } },
      /** the asset library's file names */
      assets: { get: assetNames },
    });
    if (msg.paused) paused = true;
    if (!msg.standalone || render.adaptive) scheduleMeter();

    var started = function () {
      send({ type: 'started', runtime: msg.runtime });
      if (msg.startFrame > 0) seekTo(msg.startFrame);
      else sendTime();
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
      // q5's own style (\`await Canvas(…)\` at the top, \`q5.draw = …\`) needs top-level await: q5 loads
      // first and the sketch runs as a module. Classic p5 style (setup / draw) loads before q5.
      var modern = /\bawait\s+Canvas\s*\(/.test(msg.code) || (/\bCanvas\s*\(/.test(msg.code) && !/\bfunction\s+(setup|draw)\b/.test(msg.code));
      (modern
        ? loadScript(msg.libs.q5).then(function () {
            return new Promise(function (resolve, reject) {
              var m = document.createElement('script');
              m.type = 'module';
              m.src = userUrl;
              m.onload = resolve;
              m.onerror = function () {
                reject(new Error('Could not load the sketch'));
              };
              document.head.appendChild(m);
            });
          })
        : loadScript(userUrl).then(function () {
            return loadScript(msg.libs.q5);
          })
      )
        .then(function () {
          started();
        })
        .catch(function (err) {
          fail(err, 'load');
        });
      return;
    }
    if (msg.runtime === 'p5' || msg.runtime === 'p5webgpu') {
      // WEBGPU mode (Phase 9.3): the add-on loads after p5; without a WebGPU adapter, createCanvas(…,
      // WEBGPU) falls back to p5's WebGL mode, so the sketch still runs.
      var wantsGpu = msg.runtime === 'p5webgpu' || /\bWEBGPU\b/.test(msg.code);
      var gpuReady = wantsGpu ? hasWebGPU() : Promise.resolve(false);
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
          return wantsGpu && msg.libs.p5webgpu ? loadScript(msg.libs.p5webgpu) : undefined;
        })
        .then(function () {
          return gpuReady;
        })
        .then(function (gpu) {
          // Exports are production pages: no friendly-error system (it also fetches translations from a CDN).
          if (msg.standalone && window.p5) window.p5.disableFriendlyErrors = true;
          if (wantsGpu && window.p5) {
            var createCanvas = window.p5.prototype.createCanvas;
            var warned = false;
            window.p5.prototype.createCanvas = function (w, h, renderer) {
              var args = Array.prototype.slice.call(arguments);
              if (renderer === 'webgpu' && (!gpu || !window.p5.renderers || !window.p5.renderers.webgpu)) {
                args[2] = 'webgl';
                if (!warned) console.info('WebGPU is not available here: the sketch runs in WEBGL mode instead.');
                warned = true;
              }
              return createCanvas.apply(this, args);
            };
          }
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
    if (inWorker) {
      runModulesInWorker(msg, started, fail);
      return;
    }
    // Module sketches (three, canvas, html): bare imports resolve through an import map.
    var map = document.createElement('script');
    map.type = 'importmap';
    var imports = msg.importMap || { three: msg.libs.three, 'three/addons/': msg.libs.threeAddons };
    // a multi-file sketch's other files: each its own module, by specifier
    if (msg.files) {
      imports = Object.assign({}, imports);
      for (var spec in msg.files) imports[spec] = /^data:/.test(msg.files[spec]) ? msg.files[spec] : blobUrl(msg.files[spec], 'text/javascript');
    }
    map.textContent = JSON.stringify({ imports: imports });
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

  // ---- module loading in the worker (Phase 9.2) ---------------------------------------------------
  // Workers have no import maps: every module is fetched, its import specifiers resolved through the
  // sketch's map (or relative to the module) and rewritten to blob URLs of the rewritten imports, so
  // each library is still one instance (three's addons share the sketch's three). Lines never move.
  var IMPORT_RE = /(\bimport\s*(?:[\w*{}\s,$]+?\s*from\s*)?|\bexport\s*(?:\*|\{[^}]*\})\s*(?:as\s+\w+\s*)?from\s*|\bimport\s*\(\s*)(['"])([^'"\n]+)\2/g;
  var runModulesInWorker = function (msg, started, fail) {
    var imports = Object.assign({}, msg.importMap || { three: msg.libs.three, 'three/addons/': msg.libs.threeAddons });
    var local = msg.files || {};
    var loaded = {};
    var resolveSpec = function (spec, base) {
      if (Object.prototype.hasOwnProperty.call(imports, spec)) return imports[spec];
      var best = '';
      for (var key in imports) if (key.charAt(key.length - 1) === '/' && spec.indexOf(key) === 0 && key.length > best.length) best = key;
      if (best) return imports[best] + spec.slice(best.length);
      if (/^[a-z][a-z0-9+.-]*:/i.test(spec)) return spec;
      if (base && /^\.{0,2}\//.test(spec)) {
        try {
          return new URL(spec, base).href;
        } catch (e) {
          /* not resolvable */
        }
      }
      return null;
    };
    var rewrite = function (src, base, chain) {
      var specs = [];
      src.replace(IMPORT_RE, function (all, head, q, spec) {
        specs.push(spec);
        return all;
      });
      return Promise.all(
        specs.map(function (spec) {
          if (Object.prototype.hasOwnProperty.call(local, spec)) {
            var f = local[spec];
            return /^data:/.test(f) ? load(f, chain) : cached('file:' + spec, function () { return rewrite(f, null, chain); });
          }
          var url = resolveSpec(spec, base);
          return url ? load(url, chain) : Promise.resolve(null);
        }),
      ).then(function (urls) {
        var i = 0;
        return src.replace(IMPORT_RE, function (all, head, q) {
          var u = urls[i++];
          return u ? head + q + u + q : all;
        });
      });
    };
    var cached = function (key, make) {
      if (!loaded[key])
        loaded[key] = make().then(function (code) {
          return blobUrl(code, 'text/javascript');
        });
      return loaded[key];
    };
    var load = function (url, chain) {
      if (chain.indexOf(url) >= 0) return Promise.resolve(url); // an import cycle: load it as it is
      return cached(url, function () {
        return fetch(url)
          .then(function (r) {
            if (!r.ok) throw new Error('Could not load ' + url);
            return r.text();
          })
          .then(function (src) {
            // the module runs from a blob: URL, which nothing resolves against: files it finds next
            // to itself (three's Draco and Basis decoders) stay where it came from
            if (/^https?:/.test(url)) src = src.replace(/\bimport\.meta\.url\b/g, JSON.stringify(url));
            return rewrite(src, url, chain.concat([url]));
          });
      });
    };
    rewrite(msg.code, null, [])
      .then(function (code) {
        userUrl = blobUrl(code, 'text/javascript');
        // through Function: bundlers rewrite a literal import() when this file is part of an app build
        return new Function('u', 'return import(u)')(userUrl);
      })
      .then(started, function (err) {
        var stack = String((err && err.stack) || '');
        var at = userUrl ? stack.indexOf(userUrl + ':') : -1;
        var lm = at >= 0 ? /^:(\d+)/.exec(stack.slice(at + userUrl.length)) : null;
        var line = lm ? Number(lm[1]) : 0;
        send({ type: 'error', error: { message: (err && err.message) || String(err), line: line, column: 0, kind: err && err.name === 'SyntaxError' ? 'syntax' : at >= 0 ? 'runtime' : 'load' } });
      });
  };

  // ---- the page side of a background-thread sketch (Phase 9.2) ------------------------------------
  var WORKER_RUNTIMES = { glsl: true, three: true, webgpu: true, canvas: true, webgl: true };
  var worker = null;
  /** Background thread: on for GLSL unless turned off, opt-in for three.js, canvas and WebGL. */
  var wantsWorker = function (msg) {
    var r = msg.render || {};
    var on = r.worker !== undefined ? !!r.worker : msg.runtime === 'glsl';
    return !!(on && WORKER_RUNTIMES[msg.runtime] && ownSource && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && window.HTMLCanvasElement && HTMLCanvasElement.prototype.transferControlToOffscreen);
  };
  var INPUT_FIELDS = ['clientX', 'clientY', 'pageX', 'pageY', 'offsetX', 'offsetY', 'screenX', 'screenY', 'movementX', 'movementY', 'button', 'buttons', 'pointerId', 'pointerType', 'isPrimary', 'pressure', 'width', 'height', 'tiltX', 'tiltY', 'deltaX', 'deltaY', 'deltaZ', 'deltaMode', 'detail', 'ctrlKey', 'shiftKey', 'altKey', 'metaKey', 'key', 'code', 'repeat', 'location', 'timeStamp'];
  var startWorker = function (msg) {
    relaying = true;
    var c = document.createElement('canvas');
    c.style.cssText = 'display:block;width:100%;height:100%;touch-action:none';
    document.body.appendChild(c);
    var off = c.transferControlToOffscreen();
    // a data: URL, not a blob: one: in a sandboxed (opaque-origin) page Chrome makes blob workers
    // non-secure contexts, which have no WebGPU; data: workers keep it
    var w = new Worker('data:text/javascript;charset=utf-8,' + encodeURIComponent(ownSource));
    worker = w;
    w.onmessage = function (e) {
      var d = e.data;
      if (!d) return;
      if (d.type === 'first-frame') {
        var poster = document.getElementById('psdc-poster');
        if (poster) poster.remove();
        return;
      }
      try {
        parentWin.postMessage(d, '*');
      } catch (err) {
        /* host gone */
      }
    };
    w.onerror = function (e) {
      e.preventDefault();
      send({ type: 'error', error: { message: e.message || 'The background thread stopped with an error', line: 0, column: 0, kind: 'runtime' } });
    };
    w.postMessage({ type: 'init', canvas: off, width: innerWidth, height: innerHeight, dpr: window.devicePixelRatio || 1 }, [off]);
    w.postMessage(msg);
    window.addEventListener('resize', function () {
      w.postMessage({ type: 'size', width: innerWidth, height: innerHeight, dpr: window.devicePixelRatio || 1 });
    });
    var forward = function (e) {
      var d = { type: e.type };
      for (var i = 0; i < INPUT_FIELDS.length; i++) {
        var v = e[INPUT_FIELDS[i]];
        if (v !== undefined && typeof v !== 'object' && typeof v !== 'function') d[INPUT_FIELDS[i]] = v;
      }
      if (e.type === 'pointerdown') {
        try {
          c.setPointerCapture(e.pointerId);
        } catch (err) {
          /* synthetic */
        }
      }
      if (e.type === 'wheel' || e.type === 'contextmenu') e.preventDefault();
      w.postMessage({ type: 'input', event: d });
    };
    ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave', 'click', 'dblclick', 'contextmenu'].forEach(function (t) {
      c.addEventListener(t, forward);
    });
    c.addEventListener('wheel', forward, { passive: false });
    window.addEventListener('keydown', forward);
    window.addEventListener('keyup', forward);
  };
  var start = function (msg) {
    if (!inWorker && wantsWorker(msg)) startWorker(msg);
    else run(msg);
  };

  // Exported pages call this directly (no host).
  window.__psdcRun = start;

  window.addEventListener('message', function (e) {
    if (e.source !== parentWin) return;
    var msg = e.data;
    if (!msg || typeof msg.type !== 'string') return;
    if (inWorker) {
      if (msg.type === 'init') {
        mainCanvas = msg.canvas;
        decorate(mainCanvas);
        view = { width: msg.width, height: msg.height };
        realDpr = msg.dpr || 1;
        Object.defineProperty(self, 'devicePixelRatio', { configurable: true, value: realDpr });
        return;
      }
      if (msg.type === 'size') {
        view = { width: msg.width, height: msg.height };
        realDpr = msg.dpr || 1;
        try {
          self.dispatchEvent(new Event('resize'));
        } catch (err) {
          /* a listener failed: reported as an error */
        }
        return;
      }
      if (msg.type === 'input') {
        fireInput(msg.event);
        return;
      }
    } else if (worker) {
      // this page relays a background-thread sketch: everything goes to the worker
      worker.postMessage(msg);
      if (msg.type === 'dispose') {
        var w = worker;
        setTimeout(function () {
          w.terminate();
        }, 50);
      }
      return;
    }
    if (msg.type === 'run') start(msg);
    else if (msg.type === 'pause') paused = true;
    else if (msg.type === 'resume') resume();
    else if (msg.type === 'props' && window.psdc) window.psdc._emit(msg.props || {});
    else if (msg.type === 'transport') {
      if (msg.action === 'play') {
        playing = true;
        lastReal = 0;
        acc = 0;
        schedulePump();
      } else if (msg.action === 'stop') playing = false;
      else if (msg.action === 'step') stepFrame();
      sendTime();
    } else if (msg.type === 'seek') seekTo(Math.max(0, Math.floor(msg.frame)));
    else if (msg.type === 'clock' && msg.clock) {
      clock = { mode: msg.clock.mode === 'fixed' ? 'fixed' : 'realtime', fps: msg.clock.fps > 0 ? msg.clock.fps : 60, duration: msg.clock.duration > 0 ? msg.clock.duration : 0, loop: !!msg.clock.loop };
      acc = 0;
      sendTime();
    } else if (msg.type === 'capture') {
      // the next frame, right after it draws; at once when no frame is coming (stopped, hidden, static)
      captureWanted = true;
      if (halted() || !callbacks.size) capture();
    } else if (msg.type === 'hud') {
      hudOn = !!msg.on;
      gpuWanted = hudOn || render.adaptive;
    } else if (msg.type === 'render') {
      var before = render;
      setRender(msg.render);
      // a new chosen scale applies at once; adaptive keeps working below it
      if (render.scale !== before.scale || !render.adaptive) applyScale(render.scale);
      else if (scaleNow > render.scale) applyScale(render.scale);
      else if (scaleNow < render.minScale) applyScale(render.minScale);
    } else if (msg.type === 'trigger') {
      (triggers[msg.name] || []).forEach(function (cb) {
        try {
          cb();
        } catch (err) {
          if (typeof reportError === 'function') reportError(err);
        }
      });
    }
    else if (msg.type === 'dispose') {
      paused = true;
      releaseContexts();
      send({ type: 'disposed' });
    }
  });
  // the page announces itself; a worker is started with its run message already on the way
  if (!inWorker) send({ type: 'ready' });
}
