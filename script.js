(function () {
  "use strict";

  // ===================== Constants =====================
  var TEAM_COLORS = ["#e6503a", "#2fb45a", "#7a5cff", "#f2b632"];
  var DEFAULT_TEAM_NAMES = [
    "טייסת האליאס",
    "הכטבמים המתפוצצים",
    "טסים לניצחון",
    "מפקחים על האויב",
    "הבקרים האלופים",
    "סיירת המילים",
  ];
  var BOARD_STEPS = 30; // הלוח תמיד בן 30 צעדים
  var STORAGE_KEY = "elitas_game_state_v4";
  var CARD_SIZE = 5;
  var UI_LOCK_MS = 220;
  var SVG_NS = "http://www.w3.org/2000/svg";

  // ===================== Landing-pattern board geometry =====================
  // הלוח בנוי כהקפת נחיתה מלבנית לרוחב: המראה ימינה לאורך המסלול (צלע מול הרוח),
  // צלע צולבת למעלה, צלע עם הרוח שמאלה, צלע בסיס למטה ופיינל — ונחיתה במשבצת 30.
  var BOARD_STEP_GAP = 34;
  var BOARD_LEFT = 40;
  var BOARD_TOP = 30;
  var BOARD_STEP_R = 11;
  var PATTERN_LEGS = [
    { name: "צלע מול הרוח", segs: 5, dx: 1, dy: 0 },
    { name: "צלע צולבת", segs: 6, dx: 0, dy: -1 },
    { name: "צלע עם הרוח", segs: 10, dx: -1, dy: 0 },
    { name: "צלע בסיס", segs: 6, dx: 0, dy: 1 },
    { name: "פיינל", segs: 3, dx: 1, dy: 0 },
  ]; // 5 + 6 + 10 + 6 + 3 = 30 צעדים
  var BOARD_BOTTOM = BOARD_TOP + 6 * BOARD_STEP_GAP;
  var BOARD_RIGHT = BOARD_LEFT + 10 * BOARD_STEP_GAP;
  // צורת המטוס (מבט מלמעלה, החרטום פונה ימינה) — זהה למטוסים המעופפים ב-index.html
  var PLANE_PATH = "M12,0 C12,-1.5 10.5,-2.2 8.5,-2.2 L3,-2.2 L-2,-11 L-5,-11 L-2.5,-2.2 L-8,-2.2 L-10.5,-6.5 L-12.5,-6.5 L-11.5,0 L-12.5,6.5 L-10.5,6.5 L-8,2.2 L-2.5,2.2 L-5,11 L-2,11 L3,2.2 L8.5,2.2 C10.5,2.2 12,1.5 12,0 Z";
  var PLANE_SCALE = 0.82;
  var PLANE_STEP_MS = 200;
  var PLANE_OFFSETS = [
    [[0, 0]],
    [[-6, -6], [6, 6]],
    [[-7, -7], [7, -7], [0, 7]],
    [[-7, -7], [7, -7], [-7, 7], [7, 7]],
  ];

  // ===================== State =====================
  var shuffledDefaultNames = shuffle(DEFAULT_TEAM_NAMES);

  var state = {
    screen: "settings",
    settings: {
      numTeams: 2,
      teamNames: shuffledDefaultNames.slice(0, 2),
      timerDuration: 60,
    },
    game: null,
  };

  var timerIntervalId = null;
  var countdownTimeoutIds = [];
  var uiLocked = false;
  var displayedPositions = null; // המיקומים שהוצגו לאחרונה על הלוח — לאנימציית תנועת המטוסים
  var boardAnimFrame = null;
  var pendingStartAfterHelp = false;
  var audioCtx = null;

  // ===================== Voice-over sound files =====================
  // עדכנו את הנתיבים כך שיתאימו למיקום קבצי ה-mp3 בפרויקט שלכם.
  var VOICE_SOUND_PATHS = {
    whoIsUp: "assets/sounds/מי עולה.mp3.mpeg",
    // בלחיצה על "ממריאים!"
    briefingStart: "assets/sounds/שימו לב תדריך מתחיל עכשיו.mp3 (1).mpeg",
    // אחרי בחירת הקבוצה (ידנית או אקראית) — מושמעים זה אחרי זה
    roundIntro: "assets/sounds/audio_amplified.mp3.mpeg",
    takeoffCountdown: "assets/sounds/converted_audio.mp3.mpeg",
  };

  // הסאונדים שמושמעים ברצף אחרי בחירת הקבוצה, לפני תחילת הסיבוב
  var ROUND_START_SOUNDS = ["roundIntro", "takeoffCountdown"];
  // אם קובץ לא מתנגן (חסר/פגום/חסום ע"י הדפדפן) — ממתינים כך וממשיכים הלאה
  var SOUND_FALLBACK_MS = 2500;
  // הסנכרון של הספירה על המסך עם ההקלטה converted_audio (נמדד מתוך ההקלטה עצמה):
  // שלושה צפצופים קצרים — "3", "2", "1" — ואז צפצוף ארוך שבו מתחיל הסיבוב.
  // השניות נמדדות מתחילת ההקלטה. אם מחליפים את ההקלטה — יש לעדכן את הזמנים.
  var COUNTDOWN_MARKS_SEC = [
    { at: 0.12, text: "3" },
    { at: 1.12, text: "2" },
    { at: 2.12, text: "1" },
  ];
  var COUNTDOWN_GO_SEC = 3.12;
  var countdownSyncId = null;

  var voiceSounds = {};
  Object.keys(VOICE_SOUND_PATHS).forEach(function (key) {
    var audio = new Audio(VOICE_SOUND_PATHS[key]);
    audio.preload = "auto";
    voiceSounds[key] = audio;
  });

  var soundSequenceToken = 0;

  // מנגן כמה סאונדים ברצף, ובסיום קורא ל-onDone. כל סאונד שנכשל מדולג.
  // onClipStart(index, durationMs) נקרא בתחילת כל סאונד.
  function playSoundSequence(keys, onClipStart, onDone) {
    var token = ++soundSequenceToken;
    var i = 0;

    function next() {
      if (token !== soundSequenceToken) return; // הרצף בוטל
      if (i >= keys.length) {
        onDone();
        return;
      }
      var index = i++;
      var audio = voiceSounds[keys[index]];
      var advanced = false;
      var fallbackId = null;
      function advance() {
        if (advanced) return;
        advanced = true;
        clearTimeout(fallbackId);
        audio.onended = null;
        audio.onerror = null;
        next();
      }
      if (!audio || audio.error) {
        advance();
        return;
      }
      audio.onended = advance;
      audio.onerror = advance;
      try {
        audio.pause();
        audio.currentTime = 0;
        var p = audio.play();
        var started = function () {
          var ms = isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : SOUND_FALLBACK_MS;
          if (onClipStart) onClipStart(index, ms);
          // רשת ביטחון למקרה שאירוע הסיום לא מגיע
          fallbackId = setTimeout(advance, ms + 1500);
        };
        if (p && typeof p.then === "function") {
          p.then(started, function () {
            // הדפדפן חסם/לא הצליח לנגן — ממשיכים אחרי המתנה קצרה
            fallbackId = setTimeout(advance, SOUND_FALLBACK_MS);
          });
        } else {
          started();
        }
      } catch (e) {
        advance();
      }
    }

    next();
  }

  function cancelSoundSequence() {
    soundSequenceToken++;
    ROUND_START_SOUNDS.forEach(stopVoiceSound);
  }

  function playVoiceSound(key) {
    var audio = voiceSounds[key];
    if (!audio) return;
    try {
      audio.pause();
      audio.currentTime = 0;
      var p = audio.play();
      if (p && typeof p.catch === "function") p.catch(function () {});
    } catch (e) {
      /* ignore playback failures (e.g. autoplay restrictions) */
    }
  }

  function stopVoiceSound(key) {
    var audio = voiceSounds[key];
    if (!audio) return;
    try {
      audio.pause();
      audio.currentTime = 0;
    } catch (e) {
      /* ignore */
    }
  }

  function clearCountdownTimeouts() {
    countdownTimeoutIds.forEach(function (id) {
      clearTimeout(id);
    });
    countdownTimeoutIds = [];
    clearInterval(countdownSyncId);
    countdownSyncId = null;
  }

  // ===================== Utilities =====================
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function randomizeDefaultNames() {
    shuffledDefaultNames = shuffle(DEFAULT_TEAM_NAMES);
  }

  function buildDeck(pool) {
    var deck = [];
    for (var i = 0; i < pool.length; i += CARD_SIZE) {
      deck.push(pool.slice(i, i + CARD_SIZE));
    }
    return deck;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function $(id) {
    return document.getElementById(id);
  }

  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    for (var k in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, k)) el.setAttribute(k, attrs[k]);
    }
    return el;
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      /* ignore storage failures */
    }
  }

  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      var parsed = JSON.parse(raw);
      if (!parsed || !parsed.settings) return false;
      state = parsed;
      return true;
    } catch (e) {
      return false;
    }
  }

  // ===================== Audio & Haptics =====================
  function getAudioCtx() {
    if (!audioCtx) {
      try {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        audioCtx = new Ctx();
      } catch (e) {
        audioCtx = null;
      }
    }
    return audioCtx;
  }

  function playTone(freq, durationMs, type) {
    var ctx = getAudioCtx();
    if (!ctx) return;
    try {
      if (ctx.state === "suspended") ctx.resume();
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = type || "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.22, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationMs / 1000);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + durationMs / 1000);
    } catch (e) {
      /* ignore */
    }
  }

  function playBuzzer() {
    playTone(220, 550, "sawtooth");
  }

  function playCountdownBeep() {
    playTone(523, 150, "sine");
  }

  function playCountdownGo() {
    playTone(659, 260, "sine");
  }

  function playSuccessSound() {
    playTone(880, 90, "sine");
    setTimeout(function () {
      playTone(1318, 150, "sine");
    }, 90);
  }

  function playSkipSound() {
    playTone(300, 110, "sine");
    setTimeout(function () {
      playTone(190, 160, "sine");
    }, 90);
  }

  function vibrate(pattern) {
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (e) {
      /* ignore */
    }
  }

  // ===================== Screen management =====================
  function showScreen(name) {
    state.screen = name;
    var screens = document.querySelectorAll(".screen");
    for (var i = 0; i < screens.length; i++) {
      screens[i].classList.toggle("active", screens[i].id === "screen-" + name);
    }
    document.body.classList.toggle("hide-header-ingame", name === "cardgame");
    saveState();
  }

  function openModal(id) {
    $(id).classList.remove("hidden");
  }

  function closeModal(id) {
    $(id).classList.add("hidden");
  }

  // ===================== Settings screen =====================
  function renderSettings() {
    var s = state.settings;

    var countBtns = document.querySelectorAll("#team-count-selector .segmented-btn");
    countBtns.forEach(function (btn) {
      btn.classList.toggle("selected", Number(btn.dataset.value) === s.numTeams);
    });

    var timerBtns = document.querySelectorAll("#timer-selector .segmented-btn");
    timerBtns.forEach(function (btn) {
      btn.classList.toggle("selected", Number(btn.dataset.value) === s.timerDuration);
    });

    renderTeamNamesList();
  }

  function renderTeamNamesList() {
    var s = state.settings;
    var wrap = $("team-names-list");
    wrap.innerHTML = "";
    for (var i = 0; i < s.numTeams; i++) {
      var input = document.createElement("input");
      input.type = "text";
      input.className = "team-name-input";
      input.maxLength = 40;
      input.value = s.teamNames[i] || shuffledDefaultNames[i] || "קבוצה " + (i + 1);
      input.placeholder = "שם קבוצה " + (i + 1);
      (function (idx, inputEl) {
        inputEl.addEventListener("input", function () {
          s.teamNames[idx] = inputEl.value;
          saveState();
        });
      })(i, input);
      wrap.appendChild(input);
    }
  }

  function setNumTeams(n) {
    var s = state.settings;
    s.numTeams = n;
    var names = [];
    for (var i = 0; i < n; i++) {
      names.push(s.teamNames[i] || shuffledDefaultNames[i]);
    }
    s.teamNames = names;
    renderSettings();
    saveState();
  }

  function setTimerDuration(sec) {
    state.settings.timerDuration = sec;
    renderSettings();
    saveState();
  }

  // ===================== Game init =====================
  function startNewGame() {
    var s = state.settings;
    var teams = [];
    for (var i = 0; i < s.numTeams; i++) {
      teams.push({
        name: (s.teamNames[i] || shuffledDefaultNames[i] || "קבוצה " + (i + 1)).trim() || "קבוצה " + (i + 1),
        color: TEAM_COLORS[i],
        position: 0,
      });
    }

    displayedPositions = null;
    state.game = {
      teams: teams,
      timerDuration: s.timerDuration,
      deck: buildDeck(shuffle(WORDS)),
      usedWords: [],
      currentCard: null,
      currentWordIndex: 0,
      round: null,
    };

    saveState();
    pendingStartAfterHelp = true;
    playVoiceSound("briefingStart");
    openModal("modal-help");
  }

  // ===================== Deck / word flow =====================
  function loadNextCard() {
    var g = state.game;
    if (g.deck.length === 0) {
      if (g.usedWords.length > 0) {
        g.deck = buildDeck(shuffle(g.usedWords));
        g.usedWords = [];
      } else {
        g.deck = buildDeck(shuffle(WORDS));
      }
    }
    g.currentCard = g.deck.shift();
    g.currentWordIndex = 0;
  }

  function ensureCurrentCard() {
    var g = state.game;
    if (!g.currentCard || g.currentWordIndex >= g.currentCard.length) {
      loadNextCard();
    }
  }

  function advanceWord() {
    var g = state.game;
    var word = g.currentCard[g.currentWordIndex];
    g.usedWords.push(word);
    g.currentWordIndex++;
    if (g.currentWordIndex >= g.currentCard.length) {
      loadNextCard();
    }
  }

  // ===================== Landing-pattern board =====================
  // מחזיר 31 נקודות: נקודה 0 היא עמדת ההמראה על המסלול, 1–30 הן משבצות הלוח.
  function computePatternPoints() {
    var finalSegs = PATTERN_LEGS[PATTERN_LEGS.length - 1].segs;
    var p = { x: BOARD_LEFT + (finalSegs + 2) * BOARD_STEP_GAP, y: BOARD_BOTTOM };
    var points = [p];
    PATTERN_LEGS.forEach(function (leg) {
      for (var i = 0; i < leg.segs; i++) {
        p = { x: p.x + leg.dx * BOARD_STEP_GAP, y: p.y + leg.dy * BOARD_STEP_GAP };
        points.push(p);
      }
    });
    return points;
  }

  // כיוון החרטום של המטוס בכל משבצת: לפי הצלע שבה היא נמצאת.
  // בצלע הבסיס (שיורדת על הלוח) המטוס נשאר אופקי, כדי שלא ייראה כאילו הוא צולל.
  function headingAt(pos) {
    var acc = 0;
    var leg = PATTERN_LEGS[0];
    for (var i = 0; i < PATTERN_LEGS.length; i++) {
      leg = PATTERN_LEGS[i];
      acc += leg.segs;
      if (pos <= acc) break;
    }
    if (leg.dy < 0) return "rotate(-90)";
    if (leg.dx < 0 || leg.dy > 0) return "scale(-1,1)";
    return "";
  }

  function pointsToPath(points) {
    return (
      "M " +
      points
        .map(function (p) {
          return p.x.toFixed(1) + "," + p.y.toFixed(1);
        })
        .join(" L ")
    );
  }

  function svgText(x, y, text, cls, extra) {
    var attrs = { x: x.toFixed(1), y: y.toFixed(1), class: cls, "text-anchor": "middle" };
    var more = extra || {};
    for (var k in more) {
      if (Object.prototype.hasOwnProperty.call(more, k)) attrs[k] = more[k];
    }
    var el = svgEl("text", attrs);
    el.textContent = text;
    return el;
  }

  // אייקון מטוס קטן בצבע הקבוצה, לשימוש ברשימות (HTML)
  function planeIcon(color) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "-13 -12 26 24");
    svg.setAttribute("class", "team-plane-icon");
    svg.setAttribute("aria-hidden", "true");
    svg.appendChild(svgEl("path", { d: PLANE_PATH, fill: color }));
    return svg;
  }

  function drawRunway(svg, points) {
    var y = BOARD_BOTTOM;
    var left = points[BOARD_STEPS].x - 24;
    var right = points[2].x + 26;
    svg.appendChild(
      svgEl("rect", { x: left, y: y - 14, width: right - left, height: 28, rx: 4, class: "board-runway" })
    );
    svg.appendChild(
      svgEl("line", { x1: left + 14, y1: y, x2: right - 6, y2: y, class: "board-runway-centerline" })
    );
    // סימוני סף המסלול (בצד הנחיתה)
    for (var i = -2; i <= 2; i++) {
      if (i === 0) continue;
      svg.appendChild(
        svgEl("rect", { x: left + 3, y: y + i * 5 - 1.5, width: 7, height: 3, class: "board-runway-mark" })
      );
    }
  }

  function drawPatternDecor(svg, points) {
    // תוויות הצלעות, בתוך המלבן
    var idx = 0;
    var cx = (BOARD_LEFT + BOARD_RIGHT) / 2;
    var cy = (BOARD_TOP + BOARD_BOTTOM) / 2;
    PATTERN_LEGS.forEach(function (leg) {
      var a = points[idx];
      var b = points[idx + leg.segs];
      idx += leg.segs;
      var mx = (a.x + b.x) / 2;
      var my = (a.y + b.y) / 2;
      var extra = null;
      if (leg.dx === 0) {
        mx += mx < cx ? 26 : -26;
        extra = { transform: "rotate(-90 " + mx.toFixed(1) + " " + my.toFixed(1) + ")" };
      } else {
        my += my < cy ? 26 : -24;
      }
      svg.appendChild(svgText(mx, my + 3.5, leg.name, "board-leg-label", extra));
    });
  }

  function groupOffsets(positions) {
    var byPos = {};
    positions.forEach(function (pos, idx) {
      (byPos[pos] = byPos[pos] || []).push(idx);
    });
    var offsets = [];
    Object.keys(byPos).forEach(function (pos) {
      var group = byPos[pos];
      group.forEach(function (teamIdx, k) {
        offsets[teamIdx] = PLANE_OFFSETS[group.length - 1][k];
      });
    });
    return offsets;
  }

  function placePlane(plane, x, y, heading) {
    plane.setAttribute(
      "transform",
      "translate(" + x.toFixed(1) + " " + y.toFixed(1) + ") scale(" + PLANE_SCALE + ") " + heading
    );
  }

  // ===================== Board screen =====================
  function renderBoard() {
    var g = state.game;
    var svg = $("board-track");
    if (boardAnimFrame) clearTimeout(boardAnimFrame);
    boardAnimFrame = null;
    svg.innerHTML = "";
    var points = computePatternPoints();
    var fullD = pointsToPath(points);

    drawRunway(svg, points);
    drawPatternDecor(svg, points);

    svg.appendChild(svgEl("path", { d: fullD, class: "board-path-bg" }));
    svg.appendChild(svgEl("path", { d: fullD, class: "board-path" }));

    // מסלול ההתקדמות של כל קבוצה
    g.teams.forEach(function (team) {
      var pos = clamp(team.position, 0, BOARD_STEPS);
      if (pos === 0) return;
      svg.appendChild(
        svgEl("path", {
          d: pointsToPath(points.slice(0, pos + 1)),
          class: "board-progress-trail",
          stroke: team.color,
          opacity: "0.55",
        })
      );
    });

    // 30 משבצות ממוספרות; משבצות הפנייה בין הצלעות מודגשות
    var turnSteps = {};
    var acc = 0;
    PATTERN_LEGS.forEach(function (leg) {
      acc += leg.segs;
      turnSteps[acc] = true;
    });
    for (var i = 1; i <= BOARD_STEPS; i++) {
      var p = points[i];
      var cls = "board-step";
      if (i === BOARD_STEPS) cls += " board-step-finish";
      else if (turnSteps[i]) cls += " board-step-turn";
      svg.appendChild(svgEl("circle", { cx: p.x, cy: p.y, r: BOARD_STEP_R, class: cls }));
      svg.appendChild(svgText(p.x, p.y + 3.3, String(i), "board-step-num"));
    }

    // המראה ונחיתה — מתחת למסלול
    var start = points[0];
    svg.appendChild(svgText(start.x, start.y + 30, "המראה", "board-marker-label"));
    var finish = points[BOARD_STEPS];
    svg.appendChild(svgText(finish.x, finish.y + 30, "נחיתה", "board-marker-label"));

    // מטוסי הקבוצות
    var targets = g.teams.map(function (team) {
      return clamp(team.position, 0, BOARD_STEPS);
    });
    var origins =
      displayedPositions && displayedPositions.length === targets.length ? displayedPositions : targets;
    var fromOffsets = groupOffsets(origins);
    var toOffsets = groupOffsets(targets);
    var planes = g.teams.map(function (team, idx) {
      var plane = svgEl("g", { class: "track-plane" });
      plane.appendChild(svgEl("path", { d: PLANE_PATH, fill: team.color }));
      var title = svgEl("title", {});
      title.textContent = team.name + " — משבצת " + team.position;
      plane.appendChild(title);
      svg.appendChild(plane);
      return plane;
    });
    displayedPositions = targets.slice();
    animatePlanes(planes, points, origins, targets, fromOffsets, toOffsets);

    var list = $("board-teams-list");
    list.innerHTML = "";
    g.teams.forEach(function (team, idx) {
      var row = document.createElement("div");
      row.className = "board-team-row";
      row.appendChild(planeIcon(team.color));

      var nameSpan = document.createElement("div");
      nameSpan.className = "board-team-name-editable";
      nameSpan.textContent = team.name;
      nameSpan.addEventListener("click", function () {
        startEditTeamName(row, idx, nameSpan);
      });
      row.appendChild(nameSpan);

      var posSpan = document.createElement("div");
      posSpan.className = "board-team-pos";
      posSpan.dir = "ltr";
      posSpan.textContent = team.position + " / " + BOARD_STEPS;
      row.appendChild(posSpan);

      list.appendChild(row);
    });
  }

  // המטוסים "טסים" משבצת אחר משבצת מהמיקום הקודם שהוצג למיקום הנוכחי.
  function animatePlanes(planes, points, origins, targets, fromOffsets, toOffsets) {
    var reduceMotion =
      window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var maxSteps = 0;
    targets.forEach(function (t, i) {
      maxSteps = Math.max(maxSteps, Math.abs(t - origins[i]));
    });

    function frame(progressSteps) {
      planes.forEach(function (plane, i) {
        var from = origins[i];
        var to = targets[i];
        var dist = Math.abs(to - from);
        var dir = to >= from ? 1 : -1;
        var travelled = Math.min(progressSteps, dist);
        var whole = Math.floor(travelled);
        var frac = travelled - whole;
        var a = from + dir * whole;
        var b = Math.min(BOARD_STEPS, Math.max(0, a + (frac > 0 ? dir : 0)));
        var pa = points[a];
        var pb = points[b];
        var t = dist === 0 ? 1 : travelled / dist;
        var ox = fromOffsets[i][0] + (toOffsets[i][0] - fromOffsets[i][0]) * t;
        var oy = fromOffsets[i][1] + (toOffsets[i][1] - fromOffsets[i][1]) * t;
        var x = pa.x + (pb.x - pa.x) * frac + ox;
        var y = pa.y + (pb.y - pa.y) * frac + oy;
        placePlane(plane, x, y, headingAt(frac > 0 ? Math.max(a, b) : a));
      });
    }

    if (maxSteps === 0 || reduceMotion) {
      frame(maxSteps);
      return;
    }
    // תזמון מבוסס setTimeout (ולא requestAnimationFrame) כדי שהמטוס תמיד יגיע ליעדו,
    // גם אם הלשונית ברקע.
    frame(0);
    var startTime = Date.now();
    var total = maxSteps * PLANE_STEP_MS;
    function tick() {
      var elapsed = Math.min(total, Date.now() - startTime);
      frame(elapsed / PLANE_STEP_MS);
      boardAnimFrame = elapsed < total ? setTimeout(tick, 16) : null;
    }
    boardAnimFrame = setTimeout(tick, 16);
  }

  function startEditTeamName(row, idx, nameSpan) {
    var input = document.createElement("input");
    input.type = "text";
    input.className = "board-team-name-input";
    input.maxLength = 40;
    input.value = state.game.teams[idx].name;
    row.replaceChild(input, nameSpan);
    input.focus();
    input.select();

    function commit() {
      var val = input.value.trim();
      if (val) state.game.teams[idx].name = val;
      saveState();
      renderBoard();
    }

    input.addEventListener("blur", commit);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") input.blur();
    });
  }

  function openTeamPickModal() {
    var g = state.game;
    var list = $("team-pick-list");
    list.innerHTML = "";
    g.teams.forEach(function (team, idx) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "team-pick-btn";
      btn.textContent = team.name;
      btn.addEventListener("click", function () {
        closeModal("modal-team-pick");
        beginRound(idx);
      });
      list.appendChild(btn);
    });
    openModal("modal-team-pick");
  }

  function randomTeamPick() {
    var g = state.game;
    var idx = Math.floor(Math.random() * g.teams.length);
    var buttons = document.querySelectorAll("#team-pick-list .team-pick-btn");
    buttons.forEach(function (btn, i) {
      btn.classList.toggle("picked", i === idx);
    });
    setTimeout(function () {
      closeModal("modal-team-pick");
      beginRound(idx);
    }, 650);
  }

  // ===================== End game mid-way =====================
  function endGameNow() {
    clearInterval(timerIntervalId);
    clearCountdownTimeouts();
    cancelSoundSequence();
    timerIntervalId = null;
    state.game = null;
    displayedPositions = null;
    renderSettings();
    showScreen("settings");
  }

  // ===================== Round flow =====================
  function beginRound(teamIndex) {
    var g = state.game;
    g.round = {
      teamIndex: teamIndex,
      correct: 0,
      skipped: 0,
      startPosition: g.teams[teamIndex].position,
    };
    saveState();
    startCountdown(teamIndex);
  }

  function startCountdown(teamIndex) {
    var g = state.game;
    var team = g.teams[teamIndex];
    $("countdown-team-name").textContent = team.name;
    $("countdown-number").textContent = "";
    showScreen("countdown");

    clearCountdownTimeouts();
    stopVoiceSound("briefingStart"); // שלא יתנגש עם סאונדי תחילת הסיבוב

    // אחרי בחירת הקבוצה מנגנים את audio_amplified, ומיד אחריו את converted_audio
    // שבו נשמעת הספירה לאחור — והמספרים 3, 2, 1 מוצגים על המסך בדיוק יחד עם הצפצופים.
    playSoundSequence(["roundIntro"], null, runSyncedCountdown);
  }

  // מציג את 3, 2, 1 לפי זמן הניגון האמיתי של ההקלטה (audio.currentTime),
  // כך שהתצוגה נשארת מסונכרנת גם אם הניגון מתחיל באיחור קל.
  // אם ההקלטה לא מתנגנת, הספירה ממשיכה לפי השעון באותם זמנים.
  function runSyncedCountdown() {
    clearCountdownTimeouts();
    var token = ++soundSequenceToken;
    var audio = voiceSounds.takeoffCountdown;
    var shown = -1;
    var calledAt = Date.now();
    var startedAt = null; // מתי ההקלטה באמת התחילה להתנגן
    var audioState = "pending"; // pending → playing / failed
    var MAX_WAIT_FOR_AUDIO_SEC = 1.5;

    try {
      audio.pause();
      audio.currentTime = 0;
      var p = audio.play();
      if (p && typeof p.then === "function") {
        p.then(
          function () {
            audioState = "playing";
            startedAt = Date.now();
          },
          function () {
            audioState = "failed";
          }
        );
      } else {
        audioState = "playing";
        startedAt = Date.now();
      }
    } catch (e) {
      audioState = "failed";
    }

    countdownSyncId = setInterval(function () {
      if (token !== soundSequenceToken) {
        clearCountdownTimeouts();
        return;
      }
      var sinceCall = (Date.now() - calledAt) / 1000;
      var t;
      if (audioState === "playing" && !audio.error) {
        // לפי מיקום הניגון בפועל; רשת ביטחון לפי השעון אם הניגון נתקע
        t = Math.max(audio.currentTime, (Date.now() - startedAt) / 1000 - 0.4);
      } else if (audioState === "pending" && sinceCall < MAX_WAIT_FOR_AUDIO_SEC) {
        return; // ממתינים שההקלטה תתחיל, כדי שהמספר לא יופיע לפני הצפצוף
      } else {
        // ההקלטה לא מתנגנת — ממשיכים לפי השעון באותם זמנים
        t = sinceCall - (audioState === "pending" ? MAX_WAIT_FOR_AUDIO_SEC : 0);
      }
      while (shown + 1 < COUNTDOWN_MARKS_SEC.length && t >= COUNTDOWN_MARKS_SEC[shown + 1].at) {
        shown++;
        $("countdown-number").textContent = COUNTDOWN_MARKS_SEC[shown].text;
      }
      if (t >= COUNTDOWN_GO_SEC) {
        clearCountdownTimeouts();
        startCardGame();
      }
    }, 15);
  }

  function startCardGame() {
    ensureCurrentCard();
    renderCardGame();
    $("steal-btn").classList.add("hidden");
    setCardButtonsEnabled(true);
    showScreen("cardgame");
    startTimer();
  }

  function renderCardGame() {
    var g = state.game;
    $("active-word").textContent = g.currentCard[g.currentWordIndex];
    $("stat-correct").textContent = "✓ " + g.round.correct;
    $("stat-skipped").textContent = "✕ " + g.round.skipped;
  }

  function setCardButtonsEnabled(enabled) {
    $("correct-btn").disabled = !enabled;
    $("skip-btn").disabled = !enabled;
  }

  function startTimer() {
    var g = state.game;
    g.round.timeLeft = g.timerDuration;
    renderTimer();
    clearInterval(timerIntervalId);
    timerIntervalId = setInterval(timerTick, 1000);
    saveState();
  }

  function renderTimer() {
    var t = state.game.round.timeLeft;
    var el = $("cardgame-timer");
    el.textContent = String(t);
    el.classList.toggle("timer-warning", t <= 3 && t > 0);
  }

  function timerTick() {
    var g = state.game;
    g.round.timeLeft--;
    if (g.round.timeLeft <= 0) {
      clearInterval(timerIntervalId);
      timerIntervalId = null;
      renderTimer();
      onTimeUp();
    } else {
      if (g.round.timeLeft <= 3) {
        vibrate(60);
      }
      renderTimer();
      saveState();
    }
  }

  function withUiLock(fn) {
    if (uiLocked) return;
    uiLocked = true;
    fn();
    setTimeout(function () {
      uiLocked = false;
    }, UI_LOCK_MS);
  }

  function onCorrect() {
    withUiLock(function () {
      var g = state.game;
      if (!g.round) return;
      playSuccessSound();
      var timeWasUp = g.round.timeLeft <= 0;
      g.round.correct++;
      advanceWord();
      if (timeWasUp) {
        goToSummary();
      } else {
        renderCardGame();
        saveState();
      }
    });
  }

  function onSkip() {
    withUiLock(function () {
      var g = state.game;
      if (!g.round) return;
      playSkipSound();
      var timeWasUp = g.round.timeLeft <= 0;
      g.round.skipped++;
      advanceWord();
      if (timeWasUp) {
        goToSummary();
      } else {
        renderCardGame();
        saveState();
      }
    });
  }

  function onTimeUp() {
    playBuzzer();
    vibrate([120, 60, 200]);
    $("steal-btn").classList.remove("hidden");
    saveState();
  }

  function openStealModal() {
    var g = state.game;
    var list = $("steal-pick-list");
    list.innerHTML = "";
    g.teams.forEach(function (team, idx) {
      if (idx === g.round.teamIndex) return;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "team-pick-btn";
      btn.textContent = team.name;
      btn.addEventListener("click", function () {
        closeModal("modal-steal-pick");
        awardSteal(idx);
      });
      list.appendChild(btn);
    });
    openModal("modal-steal-pick");
  }

  function awardSteal(teamIndex) {
    var g = state.game;
    var word = g.currentCard[g.currentWordIndex];
    g.usedWords.push(word);

    var team = g.teams[teamIndex];
    team.position = clamp(team.position + 1, 0, BOARD_STEPS);
    saveState();

    if (team.position >= BOARD_STEPS) {
      finishActiveWordAfterSteal();
      showVictory(teamIndex);
      return;
    }
    finishActiveWordAfterSteal();
    goToSummary();
  }

  function finishActiveWordAfterSteal() {
    var g = state.game;
    g.currentWordIndex++;
    if (g.currentWordIndex >= g.currentCard.length) {
      loadNextCard();
    }
  }

  function noOneStole() {
    var g = state.game;
    var word = g.currentCard[g.currentWordIndex];
    g.usedWords.push(word);
    g.currentWordIndex++;
    if (g.currentWordIndex >= g.currentCard.length) {
      loadNextCard();
    }
    saveState();
    goToSummary();
  }

  // ===================== Round summary =====================
  // הסיכום מחושב אוטומטית מנתוני הסיבוב ומוצג לקריאה בלבד.
  function computeRoundEndPosition() {
    var r = state.game.round;
    return clamp(r.startPosition + (r.correct - r.skipped), 0, BOARD_STEPS);
  }

  function goToSummary() {
    var g = state.game;
    g.teams[g.round.teamIndex].position = computeRoundEndPosition();
    renderSummary();
    showScreen("summary");
    saveState();
  }

  function renderSummary() {
    var g = state.game;
    var r = g.round;
    var team = g.teams[r.teamIndex];
    $("summary-team-name").textContent = team.name;
    $("summary-correct").textContent = r.correct;
    $("summary-skipped").textContent = r.skipped;
    $("summary-my-pos").textContent = team.position;

    var standings = g.teams
      .map(function (t, idx) {
        return { team: t, idx: idx };
      })
      .sort(function (a, b) {
        return b.team.position - a.team.position || a.idx - b.idx;
      });
    var list = $("summary-standings");
    list.innerHTML = "";
    standings.forEach(function (entry) {
      var row = document.createElement("div");
      row.className = "summary-standing-row" + (entry.idx === r.teamIndex ? " current" : "");

      row.appendChild(planeIcon(entry.team.color));

      var name = document.createElement("div");
      name.className = "summary-standing-name";
      name.textContent = entry.team.name;
      row.appendChild(name);

      var pos = document.createElement("div");
      pos.className = "summary-standing-pos";
      pos.dir = "ltr";
      pos.textContent = entry.team.position + " / " + BOARD_STEPS;
      row.appendChild(pos);

      list.appendChild(row);
    });
  }

  function onSummaryContinue() {
    var g = state.game;
    var team = g.teams[g.round.teamIndex];
    g.round = null;
    saveState();
    if (team.position >= BOARD_STEPS) {
      showVictory(g.teams.indexOf(team));
    } else {
      goToBoard();
    }
  }

  // ===================== Board / Victory navigation =====================
  function goToBoard() {
    renderBoard();
    showScreen("board");
  }

  function showVictory(teamIndex) {
    clearInterval(timerIntervalId);
    timerIntervalId = null;
    var team = state.game.teams[teamIndex];
    $("victory-team-name").textContent = team.name;
    showScreen("victory");
  }

  function startNewGameFromVictory() {
    state.game = null;
    displayedPositions = null;
    randomizeDefaultNames();
    renderSettings();
    showScreen("settings");
  }

  // ===================== Help modal =====================
  function closeHelp() {
    closeModal("modal-help");
    if (pendingStartAfterHelp) {
      pendingStartAfterHelp = false;
      goToBoard();
    }
  }

  // ===================== Restore on load =====================
  function restoreScreenOnLoad() {
    if (!state.game) {
      renderSettings();
      showScreen("settings");
      return;
    }
    switch (state.screen) {
      case "board":
        goToBoard();
        break;
      case "summary":
        if (state.game.round) {
          renderBoard();
          renderSummary();
          showScreen("summary");
        } else {
          goToBoard();
        }
        break;
      case "cardgame":
        if (state.game.round && state.game.currentCard && state.game.round.timeLeft > 0) {
          resumeCardGame();
        } else {
          goToBoard();
        }
        break;
      case "victory":
        if (state.game.teams && state.game.teams.length) {
          var winner = state.game.teams.filter(function (t) {
            return t.position >= BOARD_STEPS;
          })[0];
          if (winner) {
            $("victory-team-name").textContent = winner.name;
            showScreen("victory");
          } else {
            goToBoard();
          }
        } else {
          goToBoard();
        }
        break;
      default:
        goToBoard();
    }
  }

  function resumeCardGame() {
    renderCardGame();
    $("steal-btn").classList.add("hidden");
    setCardButtonsEnabled(true);
    renderTimer();
    showScreen("cardgame");
    clearInterval(timerIntervalId);
    timerIntervalId = setInterval(timerTick, 1000);
  }

  // ===================== Event wiring =====================
  function wireEvents() {
    document.querySelectorAll("#team-count-selector .segmented-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setNumTeams(Number(btn.dataset.value));
      });
    });

    document.querySelectorAll("#timer-selector .segmented-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setTimerDuration(Number(btn.dataset.value));
      });
    });

    $("start-game-btn").addEventListener("click", startNewGame);

    $("start-round-btn").addEventListener("click", openTeamPickModal);
    $("random-team-btn").addEventListener("click", randomTeamPick);
    $("team-pick-close-btn").addEventListener("click", function () {
      closeModal("modal-team-pick");
    });

    $("end-game-btn").addEventListener("click", function () {
      openModal("modal-end-game");
    });
    $("end-game-cancel-btn").addEventListener("click", function () {
      closeModal("modal-end-game");
    });
    $("end-game-confirm-btn").addEventListener("click", function () {
      closeModal("modal-end-game");
      endGameNow();
    });

    $("correct-btn").addEventListener("click", onCorrect);
    $("skip-btn").addEventListener("click", onSkip);
    $("steal-btn").addEventListener("click", openStealModal);
    $("steal-cancel-btn").addEventListener("click", function () {
      closeModal("modal-steal-pick");
      noOneStole();
    });
    $("steal-modal-close-btn").addEventListener("click", function () {
      closeModal("modal-steal-pick");
    });
    $("summary-continue-btn").addEventListener("click", onSummaryContinue);

    $("new-game-btn").addEventListener("click", startNewGameFromVictory);

    $("help-btn").addEventListener("click", function () {
      pendingStartAfterHelp = false;
      openModal("modal-help");
    });
    $("help-close-btn").addEventListener("click", closeHelp);

    $("contact-btn").addEventListener("click", function () {
      openModal("modal-contact");
    });
    $("contact-close-btn").addEventListener("click", function () {
      closeModal("modal-contact");
    });
    $("contact-close-x").addEventListener("click", function () {
      closeModal("modal-contact");
    });

    $("splash-continue-btn").addEventListener("click", leaveSplash);
  }

  // ===================== Splash screen =====================
  function showSplash() {
    var screens = document.querySelectorAll(".screen");
    for (var i = 0; i < screens.length; i++) {
      screens[i].classList.toggle("active", screens[i].id === "screen-splash");
    }
    document.body.classList.add("on-splash");
    $("splash-continue-btn").textContent = state.game ? "המשך משחק" : "התחל";
  }

  function leaveSplash() {
    if (!state.game) {
      playVoiceSound("whoIsUp");
    }
    document.body.classList.remove("on-splash");
    restoreScreenOnLoad();
  }

  // ===================== Init =====================
  function init() {
    loadState();
    wireEvents();
    randomizeDefaultNames();
    if (!state.settings.teamNames || state.settings.teamNames.length !== state.settings.numTeams) {
      state.settings.teamNames = shuffledDefaultNames.slice(0, state.settings.numTeams);
    }
    showSplash();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
