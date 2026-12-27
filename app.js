"use strict";

// Keep the shared script compatible with the app's iOS 9 WebView.
function byId(id) { return document.getElementById(id); }

function setHidden(element, hidden) {
  if (hidden) element.setAttribute("hidden", "");
  else element.removeAttribute("hidden");
}

var sentence = byId("sentence");
var characters = byId("characters");
var paper = byId("paper");
var glyphLayer = byId("glyph-layer");
var glyph = byId("glyph");
var paperHint = byId("paper-hint");
var progressFill = byId("progress-fill");
var playButton = byId("play");
var nextGroup = byId("next-group");
var nextCharacter = byId("next-character");
var loopSize = byId("loop-size");
var loopTicks = byId("loop-ticks").children;
var loopSizes = [3, 4, 5, 6, 0];
var speed = byId("speed");
var data = Object.create(null);
var bucketLoads = Object.create(null);
window.hanziStrokeData = data;

var composing = false;
var renderedSentence = null;
var selectedIndex = -1;
var selectedButton = null;
var characterButtons = [];
var selectionVersion = 0;
var groupSize = 0;
var loopTouch = null;
var paperSwipe = null;
var drawing = null;
var frame = 0;
var leavingGlyph = null;
var slideFrame = 0;

function codePoint(character) {
  if (character.length === 1) return character.charCodeAt(0);
  return 0x10000 + ((character.charCodeAt(0) - 0xd800) << 10) + character.charCodeAt(1) - 0xdc00;
}

function isHanzi(character) {
  var code = codePoint(character);
  return code === 0x3007
    || (code >= 0x2e80 && code <= 0x2eff)
    || (code >= 0x3400 && code <= 0x4dbf)
    || (code >= 0x4e00 && code <= 0x9fff)
    || (code >= 0xf900 && code <= 0xfaff)
    || (code >= 0x20000 && code <= 0x2ffff)
    || (code >= 0x30000 && code <= 0x323af);
}

function loadCharacter(character, loaded, failed) {
  var bucket = codePoint(character) >> 10;
  if (window.hanziStrokeBuckets.indexOf(bucket) === -1) {
    loaded(null);
    return;
  }
  if (data[bucket]) {
    loaded(data[bucket][character]);
    return;
  }

  var request = { character: character, loaded: loaded, failed: failed };
  if (bucketLoads[bucket]) {
    bucketLoads[bucket].push(request);
    return;
  }
  bucketLoads[bucket] = [request];
  var script = document.createElement("script");
  script.src = "./data/" + bucket + ".js";
  function finish() {
    var waiting = bucketLoads[bucket];
    delete bucketLoads[bucket];
    script.parentNode.removeChild(script);
    waiting.forEach(function (item) {
      if (data[bucket]) item.loaded(data[bucket][item.character]);
      else item.failed();
    });
  }
  script.onload = finish;
  script.onerror = finish;
  document.head.appendChild(script);
}

function svgElement(name, attributes, parent) {
  var element = document.createElementNS("http://www.w3.org/2000/svg", name);
  Object.keys(attributes).forEach(function (key) { element.setAttribute(key, attributes[key]); });
  parent.appendChild(element);
  return element;
}

function createDrawing(record, version) {
  var definitions = svgElement("defs", {}, glyph);
  // The data's y-axis runs upward, with its top edge at y = 900.
  var outline = svgElement("g", { transform: "translate(0 900) scale(1 -1)", class: "outline" }, glyph);
  var ink = svgElement("g", { transform: "translate(0 900) scale(1 -1)" }, glyph);
  var strokes = record.strokes.map(function (path, index) {
    svgElement("path", { d: path }, outline);
    var clipId = "stroke-clip-" + version + "-" + index;
    var clip = svgElement("clipPath", { id: clipId }, definitions);
    svgElement("path", { d: path }, clip);
    var group = svgElement("g", { visibility: "hidden" }, ink);
    var complete = svgElement("path", { d: path, class: "ink", visibility: "hidden" }, group);
    var trace = svgElement("path", {
      d: "M" + record.medians[index].map(function (point) { return point.join(" "); }).join("L"),
      "clip-path": "url(#" + clipId + ")",
      fill: "none",
      class: "tracing",
      "stroke-width": 200,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }, group);
    var length = trace.getTotalLength();
    var dashLength = length + 100;
    trace.setAttribute("stroke-dasharray", dashLength + " " + dashLength);
    return { group: group, complete: complete, trace: trace, dashLength: dashLength,
      duration: Math.min(780, 190 + length * 0.73) };
  });

  return {
    strokes: strokes,
    start: 0,
    end: strokes.length,
    index: 0,
    elapsed: 0,
    lastTime: null,
    paintedIndex: -1,
    running: false,
  };
}

function cancelFrame() {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
}

function clearDrawing() {
  cancelFrame();
  drawing = null;
  glyph.textContent = "";
  progressFill.style.transform = "scaleX(0)";
  updateControls();
}

function updateLoopSize() {
  var index = Number(loopSize.value);
  var nextSize = loopSizes[index];
  loopSize.setAttribute("aria-valuetext", nextSize ? "每 " + nextSize + " 笔循环" : "整个字");
  for (var position = 0; position < loopTicks.length; position += 1) {
    loopTicks[position].setAttribute("aria-pressed", String(position === index));
  }
  if (groupSize === nextSize) return;
  groupSize = nextSize;
  if (drawing) playGroup(0);
}

function chooseLoopSize(index) {
  loopSize.value = String(index);
  updateLoopSize();
}

function tapLoopTrack(clientX) {
  var track = loopSize.getBoundingClientRect();
  // The thumb's center stops half a thumb width from either end of the input.
  var thumbRadius = 11;
  var steps = loopSizes.length - 1;
  var fraction = (clientX - track.left - thumbRadius) / (track.width - 2 * thumbRadius);
  chooseLoopSize(Math.round(Math.max(0, Math.min(1, fraction)) * steps));
}

function groupLabel() {
  if (drawing.start + 1 === drawing.end) return "第 " + drawing.end + " 笔";
  return "第 " + (drawing.start + 1) + "–" + drawing.end + " 笔";
}

function updateControls() {
  var playing = Boolean(drawing && drawing.running);
  playButton.disabled = !drawing;
  nextGroup.disabled = !drawing || drawing.end === drawing.strokes.length;
  nextCharacter.disabled = selectedIndex < 0 || selectedIndex + 1 >= characterButtons.length;
  byId("play-label").textContent = playing || !drawing ? "暂停" : "继续";
  byId("play-icon").querySelector("path").setAttribute("d", playing || !drawing ? "M9 5v14m6-14v14" : "m8 5 11 7-11 7Z");
}

function paint() {
  var strokes = drawing.strokes;
  var index = drawing.index;
  var active = index < drawing.end ? strokes[index] : null;
  if (drawing.paintedIndex !== index) {
    strokes.forEach(function (stroke, position) {
      stroke.group.setAttribute("visibility", position < index || (active && position === index) ? "visible" : "hidden");
      stroke.complete.setAttribute("visibility", position < index ? "visible" : "hidden");
      stroke.trace.style.display = active && position === index ? "" : "none";
    });
    byId("stroke-label").textContent = active
      ? "第 " + (index + 1) + " / " + strokes.length + " 笔"
      : (groupSize ? groupLabel() : "共 " + strokes.length + " 笔");
    drawing.paintedIndex = index;
  }

  var fraction = active ? drawing.elapsed / active.duration : 0;
  if (active) {
    active.trace.style.opacity = fraction === 0 ? "0" : "1";
    active.trace.setAttribute("stroke-dashoffset", (1 - fraction) * active.dashLength);
  }
  progressFill.style.transform = "scaleX(" + ((index - drawing.start + fraction) / (drawing.end - drawing.start)) + ")";
}

function animate(time) {
  var lastTime = drawing.lastTime;
  // Limit catch-up after a background tab becomes visible again.
  if (lastTime !== null && !slideFrame) drawing.elapsed += Math.min(time - lastTime, 50) * Number(speed.value);
  drawing.lastTime = time;

  var stroke = drawing.index < drawing.end ? drawing.strokes[drawing.index] : null;
  var duration = stroke ? stroke.duration : 1050;
  if (drawing.elapsed >= duration) {
    drawing.elapsed -= duration;
    drawing.index = stroke ? drawing.index + 1 : drawing.start;
  }
  paint();
  frame = requestAnimationFrame(animate);
}

function setPlaying(playing) {
  cancelFrame();
  drawing.running = playing;
  drawing.lastTime = null;
  if (playing) frame = requestAnimationFrame(animate);
  updateControls();
}

function playGroup(start) {
  var count = drawing.strokes.length;
  drawing.start = start;
  drawing.end = groupSize ? Math.min(start + groupSize, count) : count;
  drawing.index = start;
  drawing.elapsed = 0;
  drawing.paintedIndex = -1;
  paint();
  setPlaying(true);
  byId("announcement").textContent = "「" + selectedButton.textContent + "」，"
    + (groupSize ? "循环" + groupLabel() : "共 " + count + " 笔");
}

function clearCharacterSlide() {
  if (slideFrame) cancelAnimationFrame(slideFrame);
  slideFrame = 0;
  if (leavingGlyph) {
    paper.removeChild(leavingGlyph);
    leavingGlyph = null;
  }
  if (glyphLayer) glyphLayer.style.transform = "";
}

function prepareCharacterSlide(direction) {
  if (!glyphLayer || !direction ||
      (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) {
    clearCharacterSlide();
    return;
  }
  // Keep the last visible glyph if the previous selection is still loading.
  if (!glyph.firstChild && !paperHint.textContent) return;
  clearCharacterSlide();
  leavingGlyph = glyphLayer.cloneNode(true);
  leavingGlyph.removeAttribute("id");
  leavingGlyph.firstElementChild.removeAttribute("id");
  leavingGlyph.lastElementChild.removeAttribute("id");
  paper.insertBefore(leavingGlyph, glyphLayer);
}

function startCharacterSlide(direction) {
  if (!leavingGlyph) return;
  var started = null;
  var offset = 100 * direction;
  glyphLayer.style.transform = "translateX(" + offset + "%)";
  function slide(time) {
    if (started === null) started = time;
    var fraction = Math.min((time - started) / 230, 1);
    if (fraction === 1) {
      clearCharacterSlide();
      return;
    }
    var remaining = Math.pow(1 - fraction, 3);
    glyphLayer.style.transform = "translateX(" + offset * remaining + "%)";
    leavingGlyph.style.transform = "translateX(" + offset * (remaining - 1) + "%)";
    slideFrame = requestAnimationFrame(slide);
  }
  slideFrame = requestAnimationFrame(slide);
}

function selectCharacter(button, index) {
  var step = index - selectedIndex;
  var direction = button && selectedButton && step ? (step < 0 ? -1 : 1) : 0;
  prepareCharacterSlide(direction);
  var version = ++selectionVersion;
  if (selectedButton) selectedButton.setAttribute("aria-pressed", "false");
  selectedButton = button;
  selectedIndex = index;
  clearDrawing();
  var label = byId("stroke-label");
  var announcement = byId("announcement");
  paperHint.textContent = "";

  if (!button) {
    label.textContent = "选一个字开始";
    announcement.textContent = "";
    return;
  }

  button.setAttribute("aria-pressed", "true");
  var character = button.textContent;
  label.textContent = "正在准备笔顺…";
  announcement.textContent = "";
  function failed() {
    if (version !== selectionVersion) return;
    clearDrawing();
    paperHint.textContent = character;
    label.textContent = "笔顺加载失败，再点一次试试";
    announcement.textContent = label.textContent;
    startCharacterSlide(direction);
  }

  loadCharacter(character, function (record) {
    if (version !== selectionVersion) return;
    if (!record) {
      paperHint.textContent = character;
      label.textContent = "这个字暂时没有笔顺数据";
      announcement.textContent = "「" + character + "」暂时没有笔顺数据";
      startCharacterSlide(direction);
      return;
    }

    try {
      drawing = createDrawing(record, version);
      playGroup(0);
      startCharacterSlide(direction);
    } catch (error) {
      failed();
    }
  }, failed);
}

function stepGroup(direction) {
  if (!drawing || !groupSize) return;
  var start = drawing.start + direction * groupSize;
  if (start >= 0 && start < drawing.strokes.length) playGroup(start);
}

function stepCharacter(direction) {
  var index = selectedIndex + direction;
  var button = characterButtons[index];
  if (!button) return;
  selectCharacter(button, index);

  // Reveal the selected tile in its own row without scrolling the page.
  var row = characters.getBoundingClientRect();
  var tile = button.getBoundingClientRect();
  if (tile.right > row.right) characters.scrollLeft += tile.right - row.right + 3;
  else if (tile.left < row.left) characters.scrollLeft += tile.left - row.left - 3;
}

function renderSentence() {
  var value = sentence.value;
  if (renderedSentence === value) return;
  renderedSentence = value;
  setHidden(byId("clear"), value.length === 0);
  var previousCharacter = selectedButton && selectedButton.textContent;
  var choices = [];
  var tiles = document.createDocumentFragment();

  // Match surrogate pairs together to keep supplementary ideographs clickable.
  var units = value.match(/[\ud800-\udbff][\udc00-\udfff]|[\s\S]/g) || [];
  units.forEach(function (character) {
    if (!isHanzi(character)) {
      if (!character.trim()) return;
      var text = document.createElement("span");
      text.className = "other-text";
      text.textContent = character;
      tiles.appendChild(text);
      return;
    }
    var button = document.createElement("button");
    button.type = "button";
    button.className = "character";
    button.textContent = character;
    button.setAttribute("aria-pressed", "false");
    var index = choices.length;
    choices.push(button);
    button.addEventListener("click", function () {
      selectCharacter(button, index);
    });
    tiles.appendChild(button);
  });

  var hint = byId("picker-hint");
  setHidden(hint, choices.length > 0);
  if (!choices.length) {
    hint.textContent = value.trim() ? "句子里还没有汉字。" : "输入后，汉字会出现在这里。";
  }
  characters.textContent = "";
  if (choices.length) characters.appendChild(tiles);
  characterButtons = choices;

  var index = selectedIndex;
  if (!choices[index] || choices[index].textContent !== previousCharacter) {
    index = 0;
    for (var position = 0; position < choices.length; position += 1) {
      if (choices[position].textContent === previousCharacter) {
        index = position;
        break;
      }
    }
  }

  var next = choices[index];
  if (next && next.textContent === previousCharacter && selectedButton) {
    selectedButton = next;
    selectedIndex = index;
    next.setAttribute("aria-pressed", "true");
    updateControls();
  } else {
    selectCharacter(next, next ? index : -1);
  }
}

sentence.addEventListener("compositionstart", function () { composing = true; });
sentence.addEventListener("compositionend", function () {
  composing = false;
  renderSentence();
});
sentence.addEventListener("input", function (event) {
  if (!composing && !event.isComposing) renderSentence();
});
byId("clear").addEventListener("click", function () {
  sentence.value = "";
  renderSentence();
  sentence.focus();
});
loopSize.addEventListener("input", updateLoopSize);
loopSize.addEventListener("change", updateLoopSize);
loopSize.addEventListener("click", function (event) {
  if (event.detail) tapLoopTrack(event.clientX);
});
// Older WebKit may accept a native drag but ignore a tap outside the thumb.
loopSize.addEventListener("touchstart", function (event) {
  loopTouch = event.touches.length === 1 ? event.touches[0] : null;
});
loopSize.addEventListener("touchend", function (event) {
  var start = loopTouch;
  var end = event.changedTouches[0];
  loopTouch = null;
  if (!start || start.identifier !== end.identifier ||
      Math.abs(end.clientX - start.clientX) > 8 || Math.abs(end.clientY - start.clientY) > 8) return;
  if (event.cancelable) event.preventDefault();
  tapLoopTrack(end.clientX);
});
loopSize.addEventListener("touchcancel", function () { loopTouch = null; });
Array.prototype.forEach.call(loopTicks, function (button, index) {
  button.addEventListener("click", function () { chooseLoopSize(index); });
});
playButton.addEventListener("click", function () { setPlaying(!drawing.running); });
nextGroup.addEventListener("click", function () { stepGroup(1); });
nextCharacter.addEventListener("click", function () { stepCharacter(1); });

function startPaperSwipe(id, x, y) {
  paperSwipe = { id: id, x: x, y: y, axis: null };
}

function trackPaperSwipe(id, x, y) {
  if (!paperSwipe || paperSwipe.id !== id) return false;
  if (!paperSwipe.axis) {
    var dx = Math.abs(x - paperSwipe.x);
    var dy = Math.abs(y - paperSwipe.y);
    if (dx >= 6 && dx > dy * 1.2) paperSwipe.axis = "horizontal";
    else if (dy >= 10 && dy >= dx) paperSwipe.axis = "vertical";
  }
  return paperSwipe.axis === "horizontal";
}

function finishPaperSwipe(id, x, y) {
  var swipe = paperSwipe;
  if (!swipe || swipe.id !== id) return;
  paperSwipe = null;
  if (swipe.axis === "vertical") return;
  var dx = x - swipe.x;
  var dy = y - swipe.y;
  if (Math.abs(dx) < 24 || Math.abs(dx) <= Math.abs(dy) * 1.2) return;
  var direction = dx < 0 ? 1 : -1;
  if (groupSize) stepGroup(direction);
  else stepCharacter(direction);
}

if (window.PointerEvent) {
  paper.addEventListener("pointerdown", function (event) {
    if (!event.isPrimary) {
      paperSwipe = null;
      return;
    }
    if (event.button !== 0) return;
    startPaperSwipe(event.pointerId, event.clientX, event.clientY);
    paper.setPointerCapture(event.pointerId);
  });
  paper.addEventListener("pointermove", function (event) {
    trackPaperSwipe(event.pointerId, event.clientX, event.clientY);
  });
  paper.addEventListener("pointerup", function (event) {
    finishPaperSwipe(event.pointerId, event.clientX, event.clientY);
  });
  paper.addEventListener("lostpointercapture", function (event) {
    if (paperSwipe && paperSwipe.id === event.pointerId) paperSwipe = null;
  });
} else {
  // iOS 9 WebKit has touch events but no Pointer Events or touch-action pan-y.
  paper.addEventListener("touchstart", function (event) {
    paperSwipe = null;
    if (event.touches.length !== 1) return;
    var touch = event.touches[0];
    startPaperSwipe(touch.identifier, touch.clientX, touch.clientY);
  });
  paper.addEventListener("touchmove", function (event) {
    if (event.touches.length !== 1) {
      paperSwipe = null;
      return;
    }
    var touch = event.touches[0];
    if (trackPaperSwipe(touch.identifier, touch.clientX, touch.clientY) && event.cancelable) {
      event.preventDefault();
    }
  }, { passive: false });
  paper.addEventListener("touchend", function (event) {
    if (!event.touches.length && event.changedTouches.length === 1) {
      var touch = event.changedTouches[0];
      finishPaperSwipe(touch.identifier, touch.clientX, touch.clientY);
    }
    paperSwipe = null;
  });
  paper.addEventListener("touchcancel", function () { paperSwipe = null; });
}

updateLoopSize();
renderSentence();

if (location.protocol !== "file:" && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(function (error) {
    console.warn("离线缓存暂时无法启用。", error);
  });
}
