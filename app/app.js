/* Camera Popup – overlay-app voor LG webOS.
 *
 * Home Assistant start deze app met launch-parameters, bijvoorbeeld:
 *   { "cams": ["voordeur", "voortuin"] }
 * Een nieuwe launch terwijl de app al open is komt binnen als 'webOSRelaunch'
 * en werkt de vensters bij. Een lege lijst sluit de app.
 * Optioneel: go2rtc, maxSeconds, tileHeight, debug.
 */
(function () {
  "use strict";

  var CFG = window.POPUP_CONFIG || {};
  var CODECS = [
    "avc1.640029", "avc1.64002A", "avc1.640033", "avc1.4D401F", "avc1.42E01E",
    "hvc1.1.6.L153.B0", "mp4a.40.2", "mp4a.40.5", "opus"
  ];

  var tilesEl = document.getElementById("tiles");
  var active = {};        // streamnaam -> camera-object
  var settings = { logUrl: CFG.logUrl || "" };
  var maxTimer = null;
  var closing = false;

  var T0 = Date.now();
  var RUN = Math.random().toString(36).substring(2, 6);

  function log(msg) {
    msg = "[" + RUN + " +" + ((Date.now() - T0) / 1000).toFixed(1) + "s] " + msg;
    console.log("[camerapopup] " + msg);
    var url = settings.logUrl;
    if (!url) { return; }
    try {
      // Beeld-request: geen CORS nodig, werkt vanaf file://
      new Image().src = url + "?m=" + encodeURIComponent(msg) + "&t=" + Date.now();
    } catch (e) {}
  }

  /* ---------- parameters ---------- */

  function parseParams(raw) {
    var p = raw;
    if (typeof p === "string") {
      try { p = p ? JSON.parse(p) : {}; } catch (e) { p = {}; }
    }
    return p || {};
  }

  function normaliseCams(cams) {
    if (cams === undefined || cams === null) { return null; }
    if (typeof cams === "string") {
      cams = cams.split(",");
    }
    var out = [];
    for (var i = 0; i < cams.length; i++) {
      var c = String(cams[i]).trim();
      if (c && out.indexOf(c) === -1) { out.push(c); }
    }
    return out;
  }

  function apply(rawParams) {
    var p = parseParams(rawParams);
    settings = {
      go2rtc: (p.go2rtc || CFG.go2rtc || "").replace(/\/+$/, ""),
      maxSeconds: Number(p.maxSeconds || CFG.maxSeconds || 600),
      tileHeight: Number(p.tileHeight || CFG.tileHeight || 0.34),
      fallbackAfter: Number(p.fallbackAfter || CFG.fallbackAfter || 8),
      mode: p.mode || CFG.mode || "mjpeg",
      debug: !!p.debug,
      logUrl: p.logUrl !== undefined ? p.logUrl : (CFG.logUrl || "")
    };

    var cams = normaliseCams(p.cams);
    if (cams === null) {
      // Gestart vanuit het app-menu zonder parameters: testmodus, alle camera's 20 s.
      cams = Object.keys(CFG.labels || {});
      settings.maxSeconds = 20;
    }
    log("apply " + JSON.stringify(cams));

    if (cams.length === 0) { closeApp(); return; }

    // Vensters weghalen die niet meer in de lijst staan
    Object.keys(active).forEach(function (name) {
      if (cams.indexOf(name) === -1) { stopCam(name); }
    });
    // Nieuwe vensters starten, in de gevraagde volgorde
    cams.forEach(function (name) {
      if (!active[name]) { startCam(name); }
    });
    cams.forEach(function (name) { tilesEl.appendChild(active[name].tile); });

    clearTimeout(maxTimer);
    maxTimer = setTimeout(closeApp, settings.maxSeconds * 1000);
  }

  /* ---------- venster per camera ---------- */

  function startCam(name) {
    var cam = { name: name, stopped: false, queue: [], sb: null, ws: null,
                ms: null, url: null, gotData: false, retry: null, fbTimer: null };

    var tile = document.createElement("div");
    tile.className = "tile";
    tile.style.height = (settings.tileHeight * 100) + "vh";
    tile.style.width = (settings.tileHeight * 100 * 0.75) + "vh";

    var video = document.createElement("video");
    video.muted = true;
    video.autoplay = true;
    video.setAttribute("playsinline", "");
    video.addEventListener("loadedmetadata", function () {
      if (video.videoWidth && video.videoHeight) {
        var ratio = video.videoWidth / video.videoHeight;
        tile.style.width = (settings.tileHeight * 100 * ratio) + "vh";
      }
    });
    tile.appendChild(video);
    video.addEventListener("playing", function () {
      log(name + ": video speelt " + video.videoWidth + "x" + video.videoHeight);
    });
    video.addEventListener("error", function () {
      var err = video.error;
      log(name + ": video-fout " + (err ? err.code + " " + (err.message || "") : "?"));
    });

    var status = document.createElement("div");
    status.className = "status";
    status.textContent = "Verbinden…";
    tile.appendChild(status);

    var label = document.createElement("div");
    label.className = "label";
    label.innerHTML = '<span class="dot"></span>';
    label.appendChild(document.createTextNode((CFG.labels && CFG.labels[name]) || name));
    tile.appendChild(label);

    cam.tile = tile;
    cam.video = video;
    cam.status = status;
    active[name] = cam;

    tilesEl.appendChild(tile);
    setTimeout(function () { tile.classList.add("show"); }, 30);

    if (settings.mode !== "mse") { useMjpeg(cam); return; }

    var supported = CODECS.filter(function (c) {
      return window.MediaSource &&
        MediaSource.isTypeSupported('video/mp4; codecs="' + c + '"');
    });
    log(name + ": MSE-codecs " + (supported.join(",") || "geen") +
        " | MediaSource=" + !!window.MediaSource);
    if (!supported.length) { useMjpeg(cam); return; }
    cam.codecs = supported.join(",");

    cam.fbTimer = setTimeout(function () {
      if (!cam.gotData && !cam.stopped) { log(name + ": geen beeld, MJPEG"); useMjpeg(cam); }
    }, settings.fallbackAfter * 1000);

    connect(cam);
  }

  function connect(cam) {
    if (cam.stopped || cam.mjpeg) { return; }
    var wsUrl = settings.go2rtc.replace(/^http/, "ws") +
      "/api/ws?src=" + encodeURIComponent(cam.name);
    log(cam.name + ": " + wsUrl);

    var ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";
    cam.ws = ws;

    ws.onerror = function () { log(cam.name + ": websocket-fout"); };

    ws.onopen = function () {
      log(cam.name + ": websocket open");
      ws.send(JSON.stringify({ type: "mse", value: cam.codecs }));
    };

    ws.onmessage = function (ev) {
      if (typeof ev.data === "string") {
        var msg;
        try { msg = JSON.parse(ev.data); } catch (e) { return; }
        log(cam.name + ": bericht " + ev.data.substring(0, 120));
        if (msg.type === "mse") {
          setupMse(cam, msg.value);
        } else if (msg.type === "error") {
          log(cam.name + ": go2rtc fout " + msg.value);
          useMjpeg(cam);
        }
        return;
      }
      cam.queue.push(ev.data);
      pump(cam);
    };

    ws.onclose = function (ce) {
      if (cam.stopped || cam.mjpeg) { return; }
      log(cam.name + ": websocket dicht code=" + ce.code);
      cam.status.textContent = "Opnieuw verbinden…";
      resetMse(cam);
      cam.retry = setTimeout(function () { connect(cam); }, 2000);
    };
  }

  function setupMse(cam, mime) {
    resetMse(cam);
    var ms = new MediaSource();
    cam.ms = ms;
    cam.url = URL.createObjectURL(ms);
    cam.video.src = cam.url;
    ms.addEventListener("sourceopen", function () {
      try {
        var sb = ms.addSourceBuffer(mime);
        sb.mode = "segments";
        sb.addEventListener("updateend", function () { pump(cam); });
        cam.sb = sb;
        pump(cam);
      } catch (e) {
        log(cam.name + ": MSE kan " + mime + " niet aan");
        useMjpeg(cam);
      }
    }, { once: true });
  }

  function resetMse(cam) {
    cam.sb = null;
    cam.queue = [];
    if (cam.url) { URL.revokeObjectURL(cam.url); cam.url = null; }
    cam.ms = null;
  }

  function pump(cam) {
    var sb = cam.sb;
    if (!sb || sb.updating) { return; }
    var video = cam.video;

    try {
      var b = sb.buffered;
      if (b.length) {
        var start = b.start(0), end = b.end(b.length - 1);
        // Buffer klein houden: alles ouder dan 10 s weg
        if (end - start > 15 && video.currentTime - start > 10) {
          sb.remove(start, video.currentTime - 5);
          return; // pump draait opnieuw na updateend
        }
        // Bij live-rand blijven
        if (end - video.currentTime > 1.5) {
          video.currentTime = end - 0.3;
        }
        if (video.paused) {
          var pr = video.play();
          if (pr && pr.catch) { pr.catch(function () {}); }
        }
      }

      if (cam.queue.length) {
        var data = cam.queue.length === 1 ? cam.queue[0] : concat(cam.queue);
        cam.queue = [];
        sb.appendBuffer(data);
        if (!cam.gotData) {
          cam.gotData = true;
          cam.status.style.display = "none";
          log(cam.name + ": eerste data ontvangen");
        }
      }
    } catch (e) {
      log(cam.name + ": pump " + e);
    }
  }

  function concat(list) {
    var len = 0, i;
    for (i = 0; i < list.length; i++) { len += list[i].byteLength; }
    var out = new Uint8Array(len), off = 0;
    for (i = 0; i < list.length; i++) {
      out.set(new Uint8Array(list[i]), off);
      off += list[i].byteLength;
    }
    return out.buffer;
  }

  function useMjpeg(cam) {
    if (cam.mjpeg || cam.stopped) { return; }
    cam.mjpeg = true;
    clearTimeout(cam.fbTimer);
    clearTimeout(cam.retry);
    if (cam.ws) { try { cam.ws.close(); } catch (e) {} }
    resetMse(cam);
    cam.video.removeAttribute("src");
    cam.video.style.display = "none";

    var img = document.createElement("img");
    cam.img = img;
    cam.tile.insertBefore(img, cam.status);
    var loaded = false;

    function fit() {
      if (img.naturalWidth && img.naturalHeight) {
        cam.tile.style.width =
          (settings.tileHeight * 100 * img.naturalWidth / img.naturalHeight) + "vh";
      }
    }

    img.onload = function () {
      if (!loaded) {
        loaded = true;
        cam.status.style.display = "none";
        log(cam.name + ": MJPEG-beeld " + img.naturalWidth + "x" + img.naturalHeight);
      }
      fit();
    };
    img.onerror = function () {
      log(cam.name + ": MJPEG-fout, over op losse beelden");
      usePolling(cam);
    };
    log(cam.name + ": MJPEG starten");
    img.src = settings.go2rtc + "/api/stream.mjpeg?src=" + encodeURIComponent(cam.name);

    cam.fbTimer = setTimeout(function () {
      if (!loaded && !cam.stopped) {
        log(cam.name + ": geen MJPEG na " + settings.fallbackAfter + " s, over op losse beelden");
        usePolling(cam);
      }
    }, settings.fallbackAfter * 1000);
  }

  // Laatste terugval: steeds een losse JPEG ophalen (dubbel gebufferd, geen flikkering)
  function usePolling(cam) {
    if (cam.polling || cam.stopped) { return; }
    cam.polling = true;
    clearTimeout(cam.fbTimer);
    if (cam.img) { cam.img.onload = cam.img.onerror = null; cam.img.src = ""; }
    var img = cam.img;
    var first = true;

    function next() {
      if (cam.stopped) { return; }
      var tmp = new Image();
      tmp.onload = function () {
        img.src = tmp.src;
        if (first) {
          first = false;
          cam.status.style.display = "none";
          log(cam.name + ": losse beelden " + tmp.naturalWidth + "x" + tmp.naturalHeight);
          cam.tile.style.width =
            (settings.tileHeight * 100 * tmp.naturalWidth / tmp.naturalHeight) + "vh";
        }
        cam.retry = setTimeout(next, 250);
      };
      tmp.onerror = function () { cam.retry = setTimeout(next, 1000); };
      tmp.src = settings.go2rtc + "/api/frame.jpeg?src=" +
        encodeURIComponent(cam.name) + "&t=" + Date.now();
    }
    next();
  }

  function stopCam(name) {
    var cam = active[name];
    if (!cam) { return; }
    cam.stopped = true;
    clearTimeout(cam.retry);
    clearTimeout(cam.fbTimer);
    if (cam.ws) { try { cam.ws.close(); } catch (e) {} }
    resetMse(cam);
    cam.video.removeAttribute("src");
    if (cam.img) { cam.img.onload = cam.img.onerror = null; cam.img.src = ""; }
    cam.tile.classList.remove("show");
    var tile = cam.tile;
    setTimeout(function () { if (tile.parentNode) { tile.parentNode.removeChild(tile); } }, 400);
    delete active[name];
  }

  /* ---------- sluiten ---------- */

  function closeApp() {
    if (closing) { return; }
    closing = true;
    Object.keys(active).forEach(stopCam);
    setTimeout(function () {
      try { window.close(); } catch (e) {}
      // Mocht window.close niet werken: via de launcher
      try {
        if (window.PalmServiceBridge) {
          var bridge = new PalmServiceBridge();
          bridge.call("luna://com.webos.applicationManager/closeByAppId",
            JSON.stringify({ id: "nl.jijzietdezenaam.camerapopup" }));
        }
      } catch (e2) {}
    }, 450);
  }

  /* ---------- events ---------- */

  document.addEventListener("webOSRelaunch", function (ev) {
    closing = false;
    apply(ev.detail);
  });

  document.addEventListener("keydown", function (ev) {
    // Terug-toets (461) of Esc sluit de popup
    if (ev.keyCode === 461 || ev.keyCode === 27) {
      ev.preventDefault();
      closeApp();
    }
  });


  /* ---------- diagnose: waarom laadt webOS de app opnieuw? ---------- */
  function beacon(msg) {
    var url = settings.logUrl;
    if (!url) { return; }
    msg = "[" + RUN + " +" + ((Date.now() - T0) / 1000).toFixed(1) + "s] " + msg;
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon(url + "?m=" + encodeURIComponent(msg), "");
        return;
      }
    } catch (e) {}
    log(msg);
  }
  try {
    var nav = performance.navigation ? performance.navigation.type : "?";
    log("diag nav=" + nav + " referrer=" + document.referrer +
        " hidden=" + document.hidden + " focus=" + document.hasFocus());
    if (window.PalmSystem) {
      var keys = [];
      for (var k in PalmSystem) { keys.push(k); }
      log("diag PalmSystem: " + keys.join(",").substring(0, 900));
      log("diag launchParams=" + PalmSystem.launchParams +
          " launchReason=" + PalmSystem.launchReason +
          " windowOrientation=" + PalmSystem.windowOrientation);
    }
    if (window.webOSSystem) {
      var k2 = [];
      for (var j in webOSSystem) { k2.push(j); }
      log("diag webOSSystem: " + k2.join(",").substring(0, 900));
    }
  } catch (e) { log("diag fout " + e); }

  ["webOSLaunch", "webOSRelaunch", "visibilitychange", "focus", "blur",
   "webOSLocaleChange", "keyboardStateChange"].forEach(function (evName) {
    var target = (evName === "focus" || evName === "blur") ? window : document;
    target.addEventListener(evName, function (ev) {
      var d = "";
      try { d = JSON.stringify(ev.detail || ""); } catch (e) {}
      log("event " + evName + " hidden=" + document.hidden + " " + d.substring(0, 200));
    });
  });
  ["pagehide", "beforeunload", "unload"].forEach(function (evName) {
    window.addEventListener(evName, function () { beacon("event " + evName); });
  });
  var beat = 0;
  var hb = setInterval(function () {
    beat++;
    log("tik hidden=" + document.hidden + " focus=" + document.hasFocus());
    if (beat >= 8) { clearInterval(hb); }
  }, 1000);

  var initial = (window.PalmSystem && window.PalmSystem.launchParams) || null;
  if (!initial && location.search.length > 1) {
    // Testen in een gewone browser: index.html?cams=voordeur,voortuin
    var q = {};
    location.search.substring(1).split("&").forEach(function (kv) {
      var parts = kv.split("=");
      q[decodeURIComponent(parts[0])] = decodeURIComponent(parts[1] || "");
    });
    initial = q;
  }
  log("start v" + ((window.PalmSystem && PalmSystem.identifier) || "") +
      " ua=" + navigator.userAgent.substring(0, 120) +
      " scherm=" + window.innerWidth + "x" + window.innerHeight);
  apply(initial);

  // webOS laten weten dat de app klaar is (anders kan hij hem opnieuw laden)
  try {
    if (window.webOSSystem && webOSSystem.stageReady) { webOSSystem.stageReady(); }
    else if (window.PalmSystem && PalmSystem.stageReady) { PalmSystem.stageReady(); }
  } catch (e) {}
})();
