// Spuit de volgende fase van het schilderij over de vorige.
// De vier stage-beelden zijn zo bewerkt dat ze precies op elkaar passen.

const LAST = 4;
const RADIUS = 105; // grootte van de spuitvlek, in canvaspixels (canvas is 1000 breed)
const DONE_AT = 0.99; // pas als zoveel echt bedekt is, ga je door naar de volgende fase
const HINT_AT = 0.85; // vanaf hier lichten de gemiste plekken op
const FADE = 0.7; // seconden

const painting = document.getElementById("painting");
const wall = painting.parentElement;
const buttons = [...document.querySelectorAll(".stages button")];
const paint = painting.getContext("2d");
const { width, height } = painting;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

const createCanvas = (w, h) => Object.assign(document.createElement("canvas"), { width: w, height: h });
const mask = createCanvas(width, height).getContext("2d"); // waar al gespoten is
const layer = createCanvas(width, height).getContext("2d"); // volgende fase, uitgeknipt met het masker
const probe = createCanvas(125, 153).getContext("2d", { willReadFrequently: true }); // verkleind masker om te meten
const foreground = getComputedStyle(document.documentElement).getPropertyValue("--foreground").trim();

const images = [];
for (let stage = 1; stage <= LAST; stage++) {
  images[stage] = new Image();
  images[stage].src = `assets/stage-${stage}.webp`;
}

let current = 1;
let fade = null; // { to, amount }
let covered = 0; // deel van het schilderij dat bedekt is, van 0 tot 1
let changed = false; // is het masker veranderd sinds de laatste meting?
let drips = []; // verf die naar beneden loopt
let nozzle = null; // laatste plek van de muis of vinger
let still = 0; // hoe lang er op één plek gespoten wordt
let touched = false;
let demo = null;
let frameId = 0;
let lastTime = 0;

/* ---------- Spuitvlekken ---------- */

// Een zachte kern met losse spetters eromheen; een paar varianten tegen herhaling.
const STAMPS = Array.from({ length: 6 }, () => {
  const size = RADIUS * 2;
  const stamp = createCanvas(size, size);
  const context = stamp.getContext("2d");
  const core = context.createRadialGradient(RADIUS, RADIUS, 0, RADIUS, RADIUS, RADIUS * 0.8);
  core.addColorStop(0, "rgb(0 0 0 / 0.55)");
  core.addColorStop(0.5, "rgb(0 0 0 / 0.25)");
  core.addColorStop(1, "rgb(0 0 0 / 0)");
  context.fillStyle = core;
  context.fillRect(0, 0, size, size);
  context.fillStyle = "#000";
  for (let i = 0; i < 420; i++) {
    const angle = Math.random() * Math.PI * 2;
    const distance = Math.sqrt(Math.random()) * Math.random() ** 0.3 * RADIUS * 0.97;
    context.beginPath();
    context.arc(
      RADIUS + Math.cos(angle) * distance,
      RADIUS + Math.sin(angle) * distance,
      0.6 + Math.random() * 1.8, 0, Math.PI * 2,
    );
    context.fill();
  }
  return stamp;
});

function dab(x, y) {
  const stamp = STAMPS[Math.floor(Math.random() * STAMPS.length)];
  mask.save();
  mask.translate(x, y);
  mask.rotate(Math.random() * Math.PI * 2);
  mask.drawImage(stamp, -RADIUS, -RADIUS);
  mask.restore();
  changed = true;
}

function sprayTo(x, y) {
  if (fade || current === LAST) return;
  const from = nozzle ?? { x, y };
  const distance = Math.hypot(x - from.x, y - from.y);
  const count = Math.max(1, Math.ceil(distance / (RADIUS * 0.22)));
  for (let i = 1; i <= count; i++) {
    dab(from.x + ((x - from.x) * i) / count, from.y + ((y - from.y) * i) / count);
  }
  if (distance > 12) still = 0;
  nozzle = { x, y };
  wake();
}

// Telt hoeveel punten van het schilderij voor meer dan de helft bedekt zijn.
function measure() {
  const { width: w, height: h } = probe.canvas;
  probe.clearRect(0, 0, w, h);
  probe.drawImage(mask.canvas, 0, 0, w, h);
  const { data } = probe.getImageData(0, 0, w, h);
  let count = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 127) count++;
  }
  covered = count / (w * h);
  changed = false;
  showProgress();
  if (covered >= DONE_AT) goTo(current + 1);
}

/* ---------- Fases ---------- */

function goTo(stage) {
  demo = null;
  if (fade) finish(); // een nieuwe keuze kapt de vorige overgang af
  if (stage === current && !covered) return;
  fade = { to: stage, amount: reducedMotion.matches ? 1 : 0 };
  showProgress();
  wake();
}

function finish() {
  current = fade.to;
  fade = null;
  covered = 0;
  changed = false;
  drips = [];
  mask.clearRect(0, 0, width, height);
  showProgress();
}

function showProgress() {
  const shown = fade ? fade.to : current;
  painting.setAttribute("aria-label", `Het schilderij, fase ${shown} van ${LAST}`);
  buttons.forEach((button, i) => {
    const stage = i + 1;
    let filled = stage <= shown ? 1 : 0;
    if (!fade && stage === current + 1) filled = covered;
    button.style.setProperty("--filled", filled);
    button.setAttribute("aria-pressed", stage === shown);
  });
}

/* ---------- Tekenen ---------- */

const ready = (stage) => images[stage].complete && images[stage].naturalWidth > 0;

const hinting = () => !fade && current < LAST && covered >= HINT_AT;

function draw() {
  if (!ready(current)) return;
  paint.drawImage(images[current], 0, 0, width, height);

  if ((covered || changed) && current < LAST && ready(current + 1)) {
    layer.globalCompositeOperation = "copy";
    layer.drawImage(mask.canvas, 0, 0);
    layer.globalCompositeOperation = "source-in";
    layer.drawImage(images[current + 1], 0, 0, width, height);
    paint.drawImage(layer.canvas, 0, 0);

    if (hinting()) {
      layer.globalCompositeOperation = "copy";
      layer.fillStyle = foreground;
      layer.fillRect(0, 0, width, height);
      layer.globalCompositeOperation = "destination-out";
      layer.drawImage(mask.canvas, 0, 0);
      const pulse = reducedMotion.matches ? 0.5 : 0.5 - 0.5 * Math.cos(performance.now() / 350);
      paint.globalAlpha = 0.15 + 0.5 * pulse;
      paint.drawImage(layer.canvas, 0, 0);
      paint.globalAlpha = 1;
    }
  }
  if (fade && ready(fade.to)) {
    paint.globalAlpha = Math.min(fade.amount, 1);
    paint.drawImage(images[fade.to], 0, 0, width, height);
    paint.globalAlpha = 1;
  }
}

function runDrips(dt) {
  if (!drips.length) return;
  changed = true;
  mask.fillStyle = "#000";
  for (const drip of drips) {
    const next = drip.y + drip.speed * dt;
    mask.beginPath();
    mask.roundRect(drip.x - drip.size, drip.y - drip.size, drip.size * 2, next - drip.y + drip.size * 2, drip.size);
    mask.fill();
    drip.y = next;
    drip.speed *= Math.exp(-dt * 1.1);
  }
  drips = drips.filter((drip) => drip.speed > 8 && drip.y < height);
}

function tick(now) {
  const dt = Math.min(Math.max(now - lastTime, 0) / 1000, 0.05);
  lastTime = now;

  if (demo) {
    // Eén voorbeeldstreek, zodat je ziet dat je kunt spuiten.
    demo.time += dt;
    const t = Math.min(demo.time / 1.4, 1);
    const eased = t * t * (3 - 2 * t);
    sprayTo(width * (0.12 + 0.76 * eased), height * (0.3 + 0.08 * Math.sin(eased * Math.PI * 3)));
    if (t === 1) {
      demo = null;
      nozzle = null;
    }
  } else if (nozzle && !fade && current < LAST) {
    // Blijf je op één plek, dan spuit de bus door en gaat de verf druipen.
    still += dt;
    if (still < 1.2) dab(nozzle.x, nozzle.y);
    if (still > 0.35 && still < 1.2 && Math.random() < dt * 7) {
      drips.push({
        x: nozzle.x + (Math.random() - 0.5) * RADIUS,
        y: nozzle.y + RADIUS * 0.3,
        size: 2.5 + Math.random() * 3,
        speed: 130 + Math.random() * 170,
      });
    }
  }

  runDrips(dt);
  if (changed && !fade) measure();

  if (fade && ready(fade.to)) {
    fade.amount += dt / FADE;
    if (fade.amount >= 1) finish();
  }
  draw();

  const busy = demo || hinting() || fade || drips.length || (nozzle && still < 1.2);
  frameId = busy ? requestAnimationFrame(tick) : 0;
}

function wake() {
  if (frameId) return;
  lastTime = performance.now();
  frameId = requestAnimationFrame(tick);
}

/* ---------- Bediening ---------- */

function spray(event) {
  if (demo) nozzle = null;
  demo = null;
  touched = true;
  const box = painting.getBoundingClientRect();
  const events = event.getCoalescedEvents?.() ?? [];
  for (const { clientX, clientY } of events.length ? events : [event]) {
    sprayTo(((clientX - box.left) / box.width) * width, ((clientY - box.top) / box.height) * height);
  }
}

function lift() {
  if (demo) return;
  nozzle = null;
  still = 0;
}

wall.addEventListener("pointerdown", spray);
wall.addEventListener("pointermove", spray);
wall.addEventListener("pointerleave", lift);
wall.addEventListener("pointercancel", lift);

buttons.forEach((button) => {
  button.addEventListener("click", () => {
    touched = true;
    goTo(Number(button.dataset.stage));
  });
});

// Een foto uit de rij opent dezelfde fase in het grote schilderij.
document.querySelectorAll(".shot").forEach((shot) => {
  shot.addEventListener("click", () => {
    touched = true;
    goTo(Number(shot.dataset.stage));
  });
});

new IntersectionObserver((entries, observer) => {
  if (!entries.some((entry) => entry.isIntersecting)) return;
  observer.disconnect();
  if (touched || reducedMotion.matches) return;
  Promise.all([images[1].decode(), images[2].decode()]).then(() => {
    if (touched) return;
    demo = { time: 0 };
    wake();
  }, () => {});
}, { threshold: 0.6 }).observe(wall);

images.forEach((image) => image.addEventListener("load", wake));
showProgress();
wake();
