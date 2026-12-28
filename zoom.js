// Overgang tussen de filmrol en deze pagina, als één camerabeweging.
// Het beeld uit de filmrol is een uitsnede van foto 04. We beginnen schermvullend op
// die uitsnede en zoomen uit tot de hele rij in beeld staat. Terug gaat andersom.

const shots = document.querySelector(".shots");
const detail = document.querySelector(".detail");
const back = document.querySelector(".back");
const noMotion = matchMedia("(prefers-reduced-motion: reduce)");

// Schaal en vast punt waarbij de uitsnede het scherm vult, net als op de homepage.
function closeUp() {
  const row = shots.getBoundingClientRect();
  const box = detail.getBoundingClientRect();
  const cover = Math.max(innerWidth / detail.naturalWidth, innerHeight / detail.naturalHeight);
  const scaleX = (detail.naturalWidth * cover) / box.width;
  const scaleY = (detail.naturalHeight * cover) / box.height;
  const originX = (innerWidth / 2 - scaleX * (box.x + box.width / 2)) / (1 - scaleX);
  const originY = (innerHeight / 2 - scaleY * (box.y + box.height / 2)) / (1 - scaleY);
  return { scaleX, scaleY, origin: `${originX - row.x}px ${originY - row.y}px` };
}

function zoom(from, to, options) {
  document.body.classList.add("is-zooming");
  shots.getAnimations().forEach((animation) => animation.cancel());
  const { scaleX, scaleY, origin } = closeUp();
  shots.style.transformOrigin = origin;

  // Elke stap een vast percentage kleiner: zo voelt zoomen gelijkmatig.
  const frames = Array.from({ length: 41 }, (_, i) => {
    const amount = from + ((to - from) * i) / 40;
    return { transform: `scale(${scaleX ** amount}, ${scaleY ** amount})` };
  });
  return shots.animate(frames, { fill: "both", ...options });
}

async function zoomOut() {
  document.body.classList.remove("is-leaving");
  if (noMotion.matches) return;
  const animation = zoom(1, 0, { duration: 1000, easing: "cubic-bezier(0.6, 0, 0.15, 1)" });
  animation.pause();
  await Promise.allSettled([...shots.querySelectorAll("img")].map((image) => image.decode()));
  animation.play();
  await animation.finished;
  animation.cancel();
  document.body.classList.remove("is-zooming");
}

async function zoomIn() {
  document.body.classList.add("is-leaving");
  await zoom(0, 1, { duration: 650, easing: "cubic-bezier(0.5, 0, 0.2, 1)" }).finished;
  location.href = back.href;
}

back.addEventListener("click", (event) => {
  if (noMotion.matches || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  zoomIn().catch(() => {}); // afgebroken door een nieuwe zoom
});

// De maten van de uitsnede moeten bekend zijn voordat we iets kunnen berekenen.
const start = () => zoomOut().catch(() => {});
if (detail.complete) start();
else detail.addEventListener("load", start, { once: true });

// Teruggehaald uit het geheugen van de browser: dan staat de pagina nog ingezoomd.
addEventListener("pageshow", (event) => {
  if (event.persisted) start();
});
