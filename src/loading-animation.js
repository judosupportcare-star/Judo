const loader = document.querySelector("[data-judo-page-loader]");
const card = loader?.querySelector(".judo-page-loader__card");

if (!loader || !card) {
  throw new Error("The JUDO page loader could not be initialized.");
}

const flipCycleMs = 1400;
const minimumVisibleMs = flipCycleMs * 2 + 120;
let hideTimer = 0;
let hideAt = 0;
let flipStartedAt = 0;

function restartCardFlip() {
  card.classList.remove("is-flipping");
  void card.offsetWidth;
  card.classList.add("is-flipping");
  flipStartedAt = performance.now();
}

function scheduleHideAt(deadline) {
  hideAt = Math.max(hideAt, deadline);
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    loader.classList.add("is-hidden");
    hideTimer = 0;
  }, Math.max(0, hideAt - performance.now()));
}

function showForNavigation() {
  loader.classList.remove("is-hidden");
  restartCardFlip();
  scheduleHideAt(performance.now() + minimumVisibleMs);
}

function handleInternalLinkClick(event) {
  if (
    event.defaultPrevented
    || event.button !== 0
    || event.metaKey
    || event.ctrlKey
    || event.shiftKey
    || event.altKey
    || !(event.target instanceof Element)
  ) {
    return;
  }

  const link = event.target.closest("a[href]");
  if (!(link instanceof HTMLAnchorElement)) return;
  const destination = new URL(link.href);
  const current = new URL(window.location.href);
  if (
    destination.origin !== current.origin
    || destination.pathname !== current.pathname
    || destination.search !== current.search
    || !destination.hash
    || !document.getElementById(destination.hash.slice(1))
  ) {
    return;
  }

  showForNavigation();
}

function hideLoaderWhenReady() {
  scheduleHideAt(flipStartedAt + minimumVisibleMs);
}

restartCardFlip();

if (document.readyState === "complete") {
  hideLoaderWhenReady();
} else {
  window.addEventListener("load", hideLoaderWhenReady, { once: true });
}

document.addEventListener("click", handleInternalLinkClick);
window.addEventListener("hashchange", showForNavigation);
