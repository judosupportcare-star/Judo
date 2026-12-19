import { createGameSoundEffects } from "./game-sounds.js";

const cardArtworks = [
  {
    src: "/500ppi/optimized/artboard-1.jpg",
    title: "Games that bring people together",
    alt: "JUDO artwork: Games that bring people together",
  },
  {
    src: "/500ppi/optimized/artboard-2.jpg",
    title: "Who we are",
    alt: "JUDO artwork: Who we are",
  },
  {
    src: "/500ppi/optimized/artboard-3.jpg",
    title: "What we believe",
    alt: "JUDO artwork: What we believe",
  },
  {
    src: "/500ppi/optimized/artboard-4.jpg",
    title: "How we create",
    alt: "JUDO artwork: How we create",
  },
];

const cardMotionSounds = createGameSoundEffects({ AudioConstructor: null });

export function interactiveCardsMarkup() {
  const cards = cardArtworks
    .map(
      ({ src, title }, index) => `
        <button class="interactive-deck-card" type="button" data-card-index="${index}" aria-label="Read card ${index + 1}: ${title}" aria-haspopup="dialog">
          <img src="${src}" alt="" width="1200" height="1200" loading="lazy" decoding="async" />
        </button>
      `,
    )
    .join("");

  return `
    <section class="interactive-cards" id="card-deck" aria-labelledby="interactive-cards-title">
      <div class="interactive-cards-heading">
        <div class="interactive-cards-copy">
          <p class="eyebrow"><span class="eyebrow-dot"></span> THE JUDO DECK</p>
          <h2 id="interactive-cards-title">A little more<br /><em>about JUDO.</em></h2>
        </div>
        <div class="interactive-cards-tools">
          <p>Four original JUDO cards. Click any card to read.</p>
        </div>
      </div>
      <div class="interactive-deck-stage" data-interactive-deck-stage>
        <div class="interactive-deck-stack" role="group" aria-label="JUDO original card artwork">
          ${cards}
        </div>
      </div>
      <p class="card-touch-hint">Click any card to open and read it.</p>
      <dialog class="card-reader" data-card-reader aria-labelledby="card-reader-title">
        <div class="card-reader-content">
          <div class="card-reader-heading">
            <p class="eyebrow"><span class="eyebrow-dot"></span> THE JUDO DECK</p>
            <h3 id="card-reader-title" data-reader-title>Games that bring people together</h3>
            <button class="card-reader-close" type="button" data-reader-close aria-label="Back to card deck">
              <span class="card-reader-close-mark" aria-hidden="true">×</span>
              <span class="card-reader-close-label" aria-hidden="true">BACK</span>
            </button>
          </div>
          <div class="card-reader-stage" data-reader-stage>
            <img class="card-reader-image" data-reader-image src="/500ppi/optimized/artboard-1.jpg" alt="JUDO artwork: Games that bring people together" width="1200" height="1200" decoding="async" draggable="false" />
          </div>
          <div class="card-reader-controls">
            <button class="card-reader-nav" type="button" data-reader-prev aria-label="Previous card">
              <span aria-hidden="true">←</span>
            </button>
            <div class="card-reader-dots" role="tablist" aria-label="Choose a card">
              ${cardArtworks
                .map(
                  ({ title }, index) => `
                    <button
                      class="card-reader-dot"
                      type="button"
                      data-reader-dot="${index}"
                      aria-label="Card ${index + 1}: ${title}"
                      aria-pressed="${index === 0 ? "true" : "false"}"
                    ></button>
                  `,
                )
                .join("")}
            </div>
            <button class="card-reader-nav" type="button" data-reader-next aria-label="Next card">
              <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </dialog>
    </section>
  `;
}

export function initInteractiveCards() {
  const stage = document.querySelector("[data-interactive-deck-stage]");
  const stack = stage?.querySelector(".interactive-deck-stack");
  const cards = [...(stack?.querySelectorAll(".interactive-deck-card") ?? [])];
  const reader = document.querySelector("[data-card-reader]");
  const readerStage = reader?.querySelector("[data-reader-stage]");
  const readerTitle = reader?.querySelector("[data-reader-title]");
  const readerImage = reader?.querySelector("[data-reader-image]");
  const closeButton = reader?.querySelector("[data-reader-close]");
  const prevButton = reader?.querySelector("[data-reader-prev]");
  const nextButton = reader?.querySelector("[data-reader-next]");
  const dotButtons = [...(reader?.querySelectorAll("[data-reader-dot]") ?? [])];

  if (!stage || !stack || !reader || !readerStage || !readerTitle || !readerImage
    || !closeButton || !prevButton || !nextButton || dotButtons.length !== cardArtworks.length
    || cards.length !== cardArtworks.length) {
    throw new Error("Interactive JUDO card deck could not be initialized.");
  }

  let returnFocusCard = null;
  let currentCardIndex = 0;
  let dragPointerId = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragOffsetX = 0;
  let dragLockedHorizontal = false;

  function renderDeck() {
    cards.forEach((card, index) => {
      card.dataset.depth = String(index);
      card.style.setProperty("--card-layer", String(cards.length - index));
    });
  }

  function resetReaderDrag() {
    dragPointerId = null;
    dragOffsetX = 0;
    dragLockedHorizontal = false;
    readerStage.classList.remove("is-dragging");
    readerImage.style.removeProperty("--reader-drag-x");
    readerImage.style.removeProperty("--reader-drag-rot");
  }

  function showReaderCard(index) {
    const total = cardArtworks.length;
    const nextCardIndex = ((index % total) + total) % total;
    currentCardIndex = nextCardIndex;
    const artwork = cardArtworks[currentCardIndex];
    readerTitle.textContent = artwork.title;
    readerImage.src = artwork.src;
    readerImage.alt = artwork.alt;
    dotButtons.forEach((dot, dotIndex) => {
      const isCurrent = dotIndex === currentCardIndex;
      dot.classList.toggle("is-active", isCurrent);
      dot.setAttribute("aria-pressed", String(isCurrent));
    });
  }

  function stepReaderCard(delta) {
    showReaderCard(currentCardIndex + delta);
  }

  function openCard(card, index) {
    cardMotionSounds.play("selectableButton");
    returnFocusCard = card;
    resetReaderDrag();
    showReaderCard(index);
    reader.showModal();
  }

  function trackCard(event, card) {
    if (event.pointerType === "touch") {
      return;
    }

    const bounds = card.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;

    card.style.setProperty("--card-pointer-x", `${(x * 10).toFixed(2)}px`);
    card.style.setProperty("--card-pointer-y", `${(y * 10).toFixed(2)}px`);
    card.style.setProperty("--card-tilt-x", `${(y * -10).toFixed(2)}deg`);
    card.style.setProperty("--card-tilt-y", `${(x * 10).toFixed(2)}deg`);
  }

  function resetCardMotion(card) {
    card.style.setProperty("--card-pointer-x", "0px");
    card.style.setProperty("--card-pointer-y", "0px");
    card.style.setProperty("--card-tilt-x", "0deg");
    card.style.setProperty("--card-tilt-y", "0deg");
  }

  cards.forEach((card, index) => {
    card.addEventListener("click", () => {
      openCard(card, index);
    });
    card.addEventListener("pointermove", (event) => trackCard(event, card));
    card.addEventListener("pointerenter", () => {
      card.style.setProperty("--card-layer", String(cards.length + 1));
      card.classList.add("is-hovered");
    });
    card.addEventListener("pointerleave", () => {
      resetCardMotion(card);
      card.classList.remove("is-hovered");
      renderDeck();
    });
    card.addEventListener("focus", () => {
      card.style.setProperty("--card-layer", String(cards.length + 1));
      card.classList.add("is-hovered");
    });
    card.addEventListener("blur", () => {
      resetCardMotion(card);
      card.classList.remove("is-hovered");
      renderDeck();
    });
  });

  prevButton.addEventListener("click", () => stepReaderCard(-1));
  nextButton.addEventListener("click", () => stepReaderCard(1));
  dotButtons.forEach((dot, index) => {
    dot.addEventListener("click", () => showReaderCard(index));
  });

  readerStage.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || dragPointerId !== null) {
      return;
    }
    dragPointerId = event.pointerId;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    dragOffsetX = 0;
    dragLockedHorizontal = false;
    readerStage.setPointerCapture?.(event.pointerId);
  });

  readerStage.addEventListener("pointermove", (event) => {
    if (event.pointerId !== dragPointerId) {
      return;
    }
    const deltaX = event.clientX - dragStartX;
    const deltaY = event.clientY - dragStartY;
    if (!dragLockedHorizontal) {
      if (Math.abs(deltaX) < 8 && Math.abs(deltaY) < 8) {
        return;
      }
      if (Math.abs(deltaY) > Math.abs(deltaX)) {
        resetReaderDrag();
        return;
      }
      dragLockedHorizontal = true;
      readerStage.classList.add("is-dragging");
    }
    dragOffsetX = Math.max(-180, Math.min(180, deltaX));
    readerImage.style.setProperty("--reader-drag-x", `${dragOffsetX.toFixed(1)}px`);
    readerImage.style.setProperty("--reader-drag-rot", `${(dragOffsetX * 0.025).toFixed(2)}deg`);
  });

  function finishReaderDrag(event) {
    if (event.pointerId !== dragPointerId) {
      return;
    }
    const movedX = dragOffsetX;
    const wasHorizontal = dragLockedHorizontal;
    if (readerStage.hasPointerCapture?.(event.pointerId)) {
      readerStage.releasePointerCapture(event.pointerId);
    }
    resetReaderDrag();
    if (wasHorizontal && Math.abs(movedX) >= 48) {
      stepReaderCard(movedX < 0 ? 1 : -1);
    }
  }

  readerStage.addEventListener("pointerup", finishReaderDrag);
  readerStage.addEventListener("pointercancel", finishReaderDrag);

  closeButton.addEventListener("click", () => reader.close());
  reader.addEventListener("click", (event) => {
    if (event.target === reader) {
      reader.close();
    }
  });
  reader.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      reader.close();
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      stepReaderCard(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      stepReaderCard(1);
    }
  });
  reader.addEventListener("close", () => {
    resetReaderDrag();
    returnFocusCard?.focus({ preventScroll: true });
    returnFocusCard = null;
  });

  renderDeck();
}
