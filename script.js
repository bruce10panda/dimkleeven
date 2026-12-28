// De beelden op de filmrol:
//   { src: "assets/film.mp4", title: "Titel" }          een video
//   { src: ..., title: ..., poster: "assets/voor.webp" }  een video met een eigen voorkant
//   { ..., details: "naam" }                            met de tekst uit #details-naam in index.html eronder
//   { image: "assets/foto.webp", title: "Titel" }       een afbeelding
//   { image: ..., title: ..., page: "project.html" }    een afbeelding die een pagina opent
//   {}                                                  een leeg vlak, zoals in het ontwerp
const ITEMS = [
  { image: "assets/therat.webp", title: "The Rat", page: "the-rat.html" },
  { src: "assets/ckv.mp4", title: "Habiba videoclip", poster: "assets/ckv-poster.webp", details: "ckv" },
  {},
  {},
  {},
];

// Maten uit Figma (ontwerp van 1920 x 1080).
const DESIGN_WIDTH = 1920;
const DESIGN_HEIGHT = 950; // op een ultrawide scherm bepaalt de hoogte de schaal
const MIN_UNIT = 0.5; // op kleine schermen worden de beelden niet kleiner dan 50%
const FRAME = { width: 640, height: 360 };
const GAP = 64;
const SELECTED_SCALE = 1.1; // zoveel groter wordt het beeld onder het pijltje

const radians = (degrees) => (degrees * Math.PI) / 180;

// center: midden van het geselecteerde beeld t.o.v. het midden van het scherm.
// direction: richting waarin de strip over het scherm loopt.
const LANDSCAPE = {
  // Ligt op de lijn uit Figma, zo gekozen dat het pijltje horizontaal in het midden staat.
  center: { x: -78.7, y: -64.96 },
  angle: 20,
  size: FRAME.width, // maat van een beeld in de looprichting
  direction: { x: Math.cos(radians(20)), y: Math.sin(radians(20)) },
  unit: () => Math.max(Math.min(innerWidth / DESIGN_WIDTH, innerHeight / DESIGN_HEIGHT), MIN_UNIT),
  translate: (distance) => `translateX(${distance}px)`,
};

// Staand scherm (telefoon): de strip loopt van boven naar beneden, het pijltje staat links.
const PORTRAIT = {
  center: { x: 24, y: -20 },
  angle: -20,
  size: FRAME.height,
  direction: { x: Math.sin(radians(20)), y: Math.cos(radians(20)) },
  unit: () => (innerWidth * 0.7) / FRAME.width, // een beeld is 70% van de schermbreedte
  translate: (distance) => `translateY(${distance}px)`,
};

// Gevoel van de beweging (afstanden in Figma-pixels).
const DRIFT = -60; // langzaam uit zichzelf bewegen, per seconde
const WHEEL_POWER = 12; // hoe hard het scrollwiel de strip aanduwt
const MAX_SPEED = 7000;
const GLIDE = 0.35; // seconden uitrollen na het scrollen

// Veren voor openen en sluiten. Hogere stiffness = sneller; damping onder 1 = veert iets na.
const OPEN_SPRING = {
  grow: { stiffness: 13, damping: 1 },
  turn: { stiffness: 11, damping: 1 },
};
const CLOSE_SPRING = {
  grow: { stiffness: 14, damping: 0.85 },
  turn: { stiffness: 12, damping: 0.7 },
};

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const portrait = matchMedia("(orientation: portrait)");

const strip = document.getElementById("strip");
const viewer = document.getElementById("viewer");
const closeButton = document.getElementById("viewer-close");
const page = document.querySelectorAll("header, main");

const frames = []; // { button, item, media, poster, x, view }
let mode = LANDSCAPE;
let step = mode.size + GAP; // van het ene beeld naar het volgende
let unit = 1;
let offset = 0;
let velocity = 0;
let drag = null;
let dragged = false; // was de laatste aanraking een veeg in plaats van een tik?
const views = new Set(); // previews die open zijn of nog bewegen
let active = null; // de preview die open is of opengaat
let topLayer = 0;

/* ---------- Strip opbouwen ---------- */

function createImage(src) {
  const image = document.createElement("img");
  image.className = "media";
  image.src = src;
  image.alt = "";
  image.draggable = false;
  return image;
}

function createMedia({ src, image }) {
  if (image) return createImage(image);
  const media = document.createElement(src ? "video" : "div");
  media.className = "media";
  if (src) {
    media.src = `${src}#t=0.1`; // toont het eerste beeld als stilstaand frame
    media.preload = "metadata";
    media.playsInline = true;
  }
  return media;
}

function putMedia({ media, poster }, parent) {
  parent.append(media);
  if (poster) parent.append(poster);
}

function addFrame(item, index, isCopy) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "frame";
  button.setAttribute("aria-label", `${item.title ?? `Beeld ${index + 1}`} openen`);
  if (isCopy) {
    // Kopieën vullen alleen de lus op; toetsenbord en schermlezer slaan ze over.
    button.tabIndex = -1;
    button.setAttribute("aria-hidden", "true");
  }

  const frame = { button, item, media: createMedia(item), poster: null, x: 0, view: null };
  if (item.poster) {
    frame.poster = createImage(item.poster);
    frame.poster.classList.add("poster");
  }
  putMedia(frame, button);
  button.addEventListener("click", (event) => {
    if (event.detail > 0 && dragged) return;
    open(frame, event.detail > 0);
  });
  button.addEventListener("focus", () => {
    // Met Tab: precies genoeg snelheid om dit beeld in het midden te laten uitrollen.
    if (button.matches(":focus-visible")) velocity = -frame.x / GLIDE;
  });
  strip.append(button);
  frames.push(frame);
}

function layout() {
  const previousStep = step;
  mode = portrait.matches ? PORTRAIT : LANDSCAPE;
  step = mode.size + GAP;
  offset *= step / previousStep; // hetzelfde beeld blijft geselecteerd na het draaien
  unit = mode.unit();
  document.documentElement.style.setProperty("--u", `${unit}px`);
  strip.style.transform =
    `translate(${mode.center.x * unit}px, ${mode.center.y * unit}px) rotate(${mode.angle}deg)`;

  // Genoeg beelden zodat het terugspringen altijd buiten het scherm gebeurt.
  const needed = Math.hypot(innerWidth, innerHeight) / unit + 2 * (Math.hypot(mode.center.x, mode.center.y) + step);
  while (ITEMS.length && frames.length * step < needed) {
    const isCopy = frames.length > 0;
    ITEMS.forEach((item, index) => addFrame(item, index, isCopy));
  }
  render();
  views.forEach((view) => {
    view.x = view.frame.x;
    updateView(view, 0);
  });
  if (active) showDetails(active.frame);
}

// Plek en grootte in de strip, op afstand x van het pijltje.
function place(x) {
  // 0 = recht onder het pijltje, 1 = een heel beeld (of meer) ervandaan.
  const distance = Math.min(Math.abs(x) / step, 1);
  const away = distance * distance * (3 - 2 * distance);
  // Buren schuiven net zoveel op als het beeld groeit: de tussenruimte blijft gelijk.
  const push = (mode.size * (SELECTED_SCALE - 1)) / 2;
  return {
    shown: x + Math.sign(x) * push * away,
    scale: 1 + (SELECTED_SCALE - 1) * (1 - away),
  };
}

function render() {
  const total = frames.length * step;
  const half = total / 2;
  frames.forEach((frame, i) => {
    const position = (i * step + offset + half) % total;
    frame.x = (position + total) % total - half;
    const { shown, scale } = place(frame.x);
    frame.button.style.transform = `${mode.translate(shown * unit)} scale(${scale})`;
  });
}

function moveStrip(distance) {
  offset += distance;
  // Previews tellen zelf door, zodat ze niet verspringen als de lus rondgaat.
  views.forEach((view) => (view.x += distance));
}

/* ---------- Beweging ---------- */

let lastTime = performance.now();

function tick(now) {
  const dt = Math.min(Math.max(now - lastTime, 0) / 1000, 0.1);
  lastTime = now;

  if (!drag) {
    const decay = Math.exp(-dt / GLIDE);
    moveStrip(velocity * GLIDE * (1 - decay));
    velocity *= decay;

    const keyboardFocus = strip.querySelector(":focus-visible");
    if (!active && !reducedMotion.matches && !keyboardFocus) moveStrip(DRIFT * dt);
    render();
  }
  views.forEach((view) => updateView(view, dt));
  // De pagina wordt donker naarmate een video groter is.
  const videos = [...views].filter((view) => !view.frame.item.page);
  const dim = Math.max(0, ...videos.map((view) => view.grow.value));
  viewer.style.setProperty("--dim", Math.min(dim, 1));
  requestAnimationFrame(tick);
}

addEventListener("wheel", (event) => {
  if (active || event.ctrlKey) return;
  const { deltaX, deltaY, deltaMode } = event;
  const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
  const pixels = delta * [1, 33, innerHeight][deltaMode];
  const speed = velocity - pixels * WHEEL_POWER;
  velocity = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, speed));
}, { passive: true });

// Op een touchscreen is er geen scrollwiel: daar sleep je de strip.
addEventListener("pointerdown", (event) => {
  if (active || drag) return;
  dragged = false;
  if (event.pointerType !== "touch") return;
  velocity = 0;
  drag = {
    id: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    x: event.clientX,
    y: event.clientY,
    time: event.timeStamp,
  };
});

addEventListener("pointermove", (event) => {
  if (event.pointerId !== drag?.id) return;
  if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 10) dragged = true;
  const { direction } = mode;
  const moved =
    ((event.clientX - drag.x) * direction.x + (event.clientY - drag.y) * direction.y) / unit;
  const seconds = Math.max(event.timeStamp - drag.time, 1) / 1000;
  velocity = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, moved / seconds));
  moveStrip(moved);
  Object.assign(drag, { x: event.clientX, y: event.clientY, time: event.timeStamp });
  render();
});

function endDrag(event) {
  if (event.pointerId !== drag?.id) return;
  if (event.timeStamp - drag.time > 80) velocity = 0; // vinger lag al stil
  drag = null;
}
addEventListener("pointerup", endDrag);
addEventListener("pointercancel", endDrag);

/* ---------- Openen en sluiten ---------- */

// Elk geopend beeld krijgt een eigen preview, zodat er één nog kan sluiten
// terwijl je alweer scrollt of de volgende opent.

const isVideo = (media) => media.tagName === "VIDEO";
const mix = (from, to, amount) => from + (to - from) * amount;

// Hoe groot het beeld wordt. Met tekst eronder blijft er net een randje van de titel zichtbaar.
function fullSize({ item }) {
  if (!item.details) return { width: innerWidth, height: innerHeight, top: 0 };
  const top = Math.max(72, 84 * unit); // ruimte voor de terugpijl, zodat die niet over de video valt
  const peek = Math.max(48, 72 * unit);
  const height = Math.min(innerHeight - peek - top, (innerWidth * 9) / 16);
  return { width: innerWidth, height, top };
}

function showDetails(frame) {
  viewer.classList.toggle("has-details", Boolean(frame?.item.details));
  viewer.querySelectorAll(".details").forEach((element) => {
    element.hidden = element.id !== `details-${frame?.item.details}`;
  });
  if (!frame) return;
  viewer.setAttribute("aria-label", frame.item.title ?? "Geopend beeld");
  const { top, height } = fullSize(frame);
  viewer.style.setProperty("--player-bottom", `${top + height}px`);
}

function open(frame, byPointer) {
  if (active) return;

  if (!frame.view) {
    const element = document.createElement("div");
    element.className = "preview";
    // Het beeld zelf verhuist mee, zodat de video niet opnieuw laadt.
    putMedia(frame, element);
    frame.view = {
      frame,
      element,
      x: frame.x,
      scrolled: 0, // hoe ver er gescrold was bij het sluiten
      volume: frame.media.volume,
      grow: { value: 0, speed: 0 }, // 0 = in de strip, 1 = schermvullend
      turn: { value: 0, speed: 0 }, // 0 = schuin, 1 = recht
    };
    element.addEventListener("click", (event) => {
      if (event.detail > 1 || dragged) return; // dubbelklik of veeg
      if (active !== frame.view) open(frame, true);
      else if (!isVideo(frame.media)) close();
    });
    viewer.insertBefore(element, closeButton);
    views.add(frame.view);
  }

  active = frame.view;
  active.byPointer = byPointer;
  active.settled = false;
  active.element.style.zIndex = ++topLayer;
  velocity = -active.x / GLIDE; // de strip rolt achter de preview door tot onder het pijltje

  viewer.classList.toggle("is-open", !frame.item.page); // geen terugpijl als je doorgaat
  showDetails(frame);
  page.forEach((element) => (element.inert = true));
  closeButton.focus({ preventScroll: true });

  if (isVideo(frame.media)) {
    frame.media.volume = active.volume;
    frame.media.play().catch((error) => {
      if (error.name !== "AbortError") console.warn("Video kan niet afspelen:", error);
    });
  }
}

function close() {
  if (!active) return;
  const view = active;
  const { button, media } = view.frame;
  active = null;
  view.settled = false;
  view.volume = media.volume;
  if (isVideo(media)) media.controls = false;
  velocity = -view.x / GLIDE;

  view.scrolled += viewer.scrollTop; // vertrek vanaf waar het beeld nu staat
  viewer.scrollTop = 0;
  showDetails(null);
  updateView(view, 0);

  // De pagina is meteen weer te bedienen, de preview landt ondertussen.
  viewer.classList.remove("is-open");
  page.forEach((element) => (element.inert = false));
  if (view.byPointer) closeButton.blur();
  else button.focus({ preventScroll: true });
}

function land(view) {
  const { button, media } = view.frame;
  if (isVideo(media)) {
    media.pause();
    media.volume = view.volume;
  }
  putMedia(view.frame, button);
  view.element.remove();
  views.delete(view);
  view.frame.view = null;
}

// Een veer neemt zijn snelheid mee als het doel verandert, dus omkeren gaat vloeiend.
function moveSpring(spring, target, { stiffness, damping }, dt) {
  const steps = Math.ceil(dt * 240);
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const pull = stiffness * stiffness * (target - spring.value);
    spring.speed += (pull - 2 * damping * stiffness * spring.speed) * h;
    spring.value += spring.speed * h;
  }
}

function updateView(view, dt) {
  const { grow, turn, frame } = view;
  const target = view === active ? 1 : 0;

  if (!view.settled && dt > 0) {
    if (target) view.scrolled *= Math.exp(-dt * 12);
    const springs = target ? OPEN_SPRING : CLOSE_SPRING;
    moveSpring(grow, target, springs.grow, dt);
    moveSpring(turn, target, springs.turn, dt);
    // De projectpagina begint met hetzelfde schermvullende beeld, dus niet wachten op het staartje.
    const leaving = target && frame.item.page && grow.value > 0.99;
    view.settled = leaving || reducedMotion.matches || [grow, turn].every(
      ({ value, speed }) => Math.abs(value - target) < 0.001 && Math.abs(speed) < 0.02,
    );
    if (view.settled) {
      grow.value = turn.value = target;
      grow.speed = turn.speed = 0;
      view.scrolled = 0;
      if (!target) return land(view);
      if (isVideo(frame.media)) frame.media.controls = true;
      if (frame.item.page) location.href = frame.item.page;
    }
  }

  const visible = Math.min(Math.max(grow.value, 0), 1);
  if (!target) frame.media.volume = view.volume * visible;
  if (frame.poster) frame.poster.style.opacity = Math.min((1 - visible) / 0.4, 1); // pas aan het eind over in de video

  // Tussen de plek in de strip (die gewoon doorbeweegt) en het hele scherm.
  const { shown, scale } = place(view.x);
  const full = fullSize(frame);
  const fullTop = full.top + (full.height - innerHeight) / 2 - view.scrolled;
  const left = mix((mode.center.x + shown * mode.direction.x) * unit, 0, grow.value);
  const top = mix((mode.center.y + shown * mode.direction.y) * unit, fullTop, grow.value);
  const { style } = view.element;
  style.width = `${mix(FRAME.width * scale * unit, full.width, grow.value)}px`;
  style.height = `${mix(FRAME.height * scale * unit, full.height, grow.value)}px`;
  style.transform =
    `translate(-50%, -50%) translate(${left}px, ${top}px) rotate(${mix(mode.angle, 0, turn.value)}deg)`;
}

closeButton.addEventListener("click", close);
addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !document.fullscreenElement) close();
});

/* ---------- Terug van een projectpagina ---------- */

// index.html#the-rat: begin schermvullend en laat het beeld terugvliegen in de strip.
function returnFromPage() {
  const name = location.hash.slice(1);
  const index = ITEMS.findIndex(({ page }) => name && page === `${name}.html`);
  if (index < 0) return;
  history.replaceState(null, "", location.href.split("#")[0]);

  offset = -index * step;
  render();
  open(frames[index], true);
  const { view, media } = frames[index];
  view.grow.value = view.turn.value = 1;
  view.settled = true;
  media.decode().catch(() => {}).then(close);
}

// Met de terugknop haalt de browser de pagina soms uit zijn geheugen, met het beeld nog open.
addEventListener("pageshow", (event) => {
  if (event.persisted) close();
});

addEventListener("resize", layout);
layout();
returnFromPage();
requestAnimationFrame(tick);
