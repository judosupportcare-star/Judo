const intro = document.querySelector("[data-judo-intro]");
const app = document.querySelector("#app");
const cardUniverse = intro?.querySelector("[data-card-universe]");
const swipeControl = intro?.querySelector("[data-swipe-control]");
const headline = intro?.querySelector("[data-kinetic-copy]");
const copyLines = [...(headline?.querySelectorAll("[data-copy-line]") ?? [])];
const completionKey = "judo-intro-v2-completed";
const enterTransitionMs = 1150;
const cardArtworkFront = (index) => `/500ppi/landing%20page/700ppi/f${index + 1}.png`;
const cardArtworkBack = "/images/judo-final-card-back.png";
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const introCards = [
  {
    depth: "35px",
    layer: 5,
    roll: "-13deg",
    tiltX: "8deg",
    tiltY: "-12deg",
    floatDuration: "3.4s",
    floatDelay: "-2.4s",
    turnDuration: "6s",
    turnDelay: "-5s",
  },
  {
    depth: "-70px",
    layer: 1,
    roll: "12deg",
    tiltX: "-9deg",
    tiltY: "13deg",
    floatDuration: "4.1s",
    floatDelay: "-4.3s",
    turnDuration: "8s",
    turnDelay: "-10s",
  },
  {
    depth: "-110px",
    layer: 0,
    roll: "8deg",
    tiltX: "12deg",
    tiltY: "-8deg",
    floatDuration: "4.5s",
    floatDelay: "-1.2s",
    turnDuration: "7s",
    turnDelay: "-15s",
  },
  {
    depth: "75px",
    layer: 6,
    roll: "-9deg",
    tiltX: "-11deg",
    tiltY: "8deg",
    floatDuration: "3.8s",
    floatDelay: "-5.1s",
    turnDuration: "5s",
    turnDelay: "-8s",
  },
  {
    depth: "-40px",
    layer: 2,
    roll: "15deg",
    tiltX: "-7deg",
    tiltY: "-10deg",
    floatDuration: "4.9s",
    floatDelay: "-3.6s",
    turnDuration: "7s",
    turnDelay: "-13s",
  },
  {
    depth: "110px",
    layer: 7,
    roll: "-15deg",
    tiltX: "10deg",
    tiltY: "11deg",
    floatDuration: "3.6s",
    floatDelay: "-6.4s",
    turnDuration: "5.5s",
    turnDelay: "-3s",
  },
  {
    depth: "-135px",
    layer: 0,
    roll: "8deg",
    tiltX: "-8deg",
    tiltY: "9deg",
    floatDuration: "5.2s",
    floatDelay: "-7.4s",
    turnDuration: "9s",
    turnDelay: "-19s",
  },
  {
    depth: "-95px",
    layer: 1,
    roll: "-7deg",
    tiltX: "9deg",
    tiltY: "-12deg",
    floatDuration: "4.2s",
    floatDelay: "-2.8s",
    turnDuration: "8s",
    turnDelay: "-17s",
  },
];

const phrases = [
  ["NOT EVERY GAME", "IS PLAYED THE SAME."],
  ["NO FILTER.", ""],
  ["NO HIDING.", ""],
  ["JUST JUDO.", ""],
];

if (!intro || !app || !cardUniverse || !swipeControl || !headline || copyLines.length !== 2) {
  throw new Error("JUDO intro could not find a required page element.");
}

function readIntroCompletion() {
  try {
    return window.sessionStorage.getItem(completionKey) === "true";
  } catch (error) {
    console.error("Could not read JUDO intro session state.", error);
    return false;
  }
}

function saveIntroCompletion() {
  try {
    window.sessionStorage.setItem(completionKey, "true");
  } catch (error) {
    console.error("Could not save JUDO intro session state.", error);
  }
}

function renderCards() {
  cardUniverse.innerHTML = introCards
    .map(
      (card, index) => `
        <div
          class="judo-intro__card"
          data-intro-card
          data-depth="${index + 1}"
          style="
            --card-depth: ${card.depth};
            --card-layer: ${card.layer};
            --card-roll: ${card.roll};
            --base-tilt-x: ${card.tiltX};
            --base-tilt-y: ${card.tiltY};
            --float-duration: ${card.floatDuration};
            --float-delay: ${card.floatDelay};
            --turn-duration: ${card.turnDuration};
            --turn-delay: ${card.turnDelay};
          "
        >
          <div class="judo-card__float">
            <div class="judo-card__tilt">
              <div class="judo-card__turn">
                <div class="judo-card__face judo-card__front">
                  <img class="judo-card__artwork" src="${cardArtworkFront(index)}" alt="" />
                </div>
                <div class="judo-card__face judo-card__back">
                  <img class="judo-card__artwork" src="${cardArtworkBack}" alt="" />
                </div>
              </div>
            </div>
          </div>
        </div>
      `,
    )
    .join("");
}

let phraseIndex = 0;
let phraseTimer = 0;

function showPhrase(index) {
  const phrase = phrases[index];
  headline.classList.remove("is-revealing");
  copyLines.forEach((line, lineIndex) => {
    line.textContent = phrase[lineIndex];
    line.hidden = !phrase[lineIndex];
  });
  void headline.offsetWidth;
  headline.classList.add("is-revealing");
}

let pointerFrame = 0;
let pointerPosition = { x: 0, y: 0 };
const cards = [];

function updateCardParallax() {
  pointerFrame = 0;
  cards.forEach((card) => {
    const depth = Number(card.dataset.depth);
    const depthFactor = 1 - depth / 12;
    card.style.setProperty("--pointer-x", `${(pointerPosition.x * 11 * depthFactor).toFixed(2)}px`);
    card.style.setProperty("--pointer-y", `${(pointerPosition.y * 11 * depthFactor).toFixed(2)}px`);
    card.style.setProperty("--pointer-tilt-x", `${(pointerPosition.x * 4 * depthFactor).toFixed(2)}deg`);
    card.style.setProperty("--pointer-tilt-y", `${(pointerPosition.y * -4 * depthFactor).toFixed(2)}deg`);
  });
}

function handlePointerMove(event) {
  if (event.pointerType === "touch" || reducedMotion.matches) {
    return;
  }

  pointerPosition = {
    x: (event.clientX / window.innerWidth - 0.5) * 2,
    y: (event.clientY / window.innerHeight - 0.5) * 2,
  };
  if (!pointerFrame) {
    pointerFrame = window.requestAnimationFrame(updateCardParallax);
  }
}

function resetCardParallax() {
  pointerPosition = { x: 0, y: 0 };
  if (!pointerFrame) {
    pointerFrame = window.requestAnimationFrame(updateCardParallax);
  }
}

let entering = false;

function enterWorld() {
  if (entering) {
    return;
  }
  entering = true;
  window.clearInterval(phraseTimer);
  saveIntroCompletion();
  intro.classList.add("is-entering");
  intro.setAttribute("aria-hidden", "true");
  swipeControl.disabled = true;

  window.setTimeout(() => {
    intro.remove();
    app.inert = false;
    app.removeAttribute("aria-hidden");
    const dialogControl = app.querySelector("dialog[open] input, dialog[open] button, dialog[open] [href]");
    const focusTarget = dialogControl ?? app.querySelector(".wordmark");
    focusTarget?.focus({ preventScroll: true });
    window.dispatchEvent(new Event("judo:entry-auth-request"));
  }, reducedMotion.matches ? 0 : enterTransitionMs);
}

let dragStartY = 0;
let dragProgress = 0;
let isDragging = false;
let movedDuringDrag = false;

function updateSwipeProgress(progress) {
  dragProgress = Math.max(0, Math.min(1, progress));
  swipeControl.style.setProperty("--swipe-progress", dragProgress.toFixed(3));
  swipeControl.style.setProperty("--swipe-offset", `${(-22 * dragProgress).toFixed(2)}px`);
  swipeControl.classList.toggle("is-ready", dragProgress >= 1);
}

function handleSwipeStart(event) {
  if (entering || (event.pointerType === "mouse" && event.button !== 0)) {
    return;
  }
  dragStartY = event.clientY;
  dragProgress = 0;
  isDragging = true;
  movedDuringDrag = false;
  swipeControl.classList.add("is-dragging");
  swipeControl.setPointerCapture(event.pointerId);
}

function handleSwipeMove(event) {
  if (!isDragging) {
    return;
  }
  const distance = dragStartY - event.clientY;
  movedDuringDrag ||= Math.abs(distance) > 8;
  updateSwipeProgress(distance / (window.innerWidth <= 700 ? 76 : 96));
  if (dragProgress >= 1) {
    enterWorld();
  }
}

function handleSwipeEnd() {
  if (!isDragging) {
    return;
  }
  isDragging = false;
  swipeControl.classList.remove("is-dragging");
  if (!entering) {
    updateSwipeProgress(0);
    if (movedDuringDrag) {
      window.setTimeout(() => {
        movedDuringDrag = false;
      }, 0);
    }
  }
}

function initializeIntro() {
  renderCards();
  cards.push(...cardUniverse.querySelectorAll("[data-intro-card]"));

  if (reducedMotion.matches) {
    showPhrase(3);
  } else {
    showPhrase(phraseIndex);
    phraseTimer = window.setInterval(() => {
      phraseIndex = (phraseIndex + 1) % phrases.length;
      showPhrase(phraseIndex);
    }, 2500);
  }

  app.inert = true;
  app.setAttribute("aria-hidden", "true");
  swipeControl.focus({ preventScroll: true });

  intro.addEventListener("pointermove", handlePointerMove);
  intro.addEventListener("pointerleave", resetCardParallax);
  swipeControl.addEventListener("pointerdown", handleSwipeStart);
  swipeControl.addEventListener("pointermove", handleSwipeMove);
  swipeControl.addEventListener("pointerup", handleSwipeEnd);
  swipeControl.addEventListener("pointercancel", handleSwipeEnd);
  swipeControl.addEventListener("lostpointercapture", handleSwipeEnd);
  swipeControl.addEventListener("click", (event) => {
    if (movedDuringDrag) {
      event.preventDefault();
      movedDuringDrag = false;
      return;
    }
    enterWorld();
  });
  intro.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") {
      return;
    }

    const focusableControls = [...intro.querySelectorAll("button:not(:disabled)")];
    const firstControl = focusableControls[0];
    const lastControl = focusableControls.at(-1);
    if (event.shiftKey && document.activeElement === firstControl) {
      event.preventDefault();
      lastControl?.focus();
    } else if (!event.shiftKey && document.activeElement === lastControl) {
      event.preventDefault();
      firstControl?.focus();
    }
  });
}

if (readIntroCompletion()) {
  intro.remove();
} else {
  initializeIntro();
}
