import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_HOW_TO_PLAY_CONTENT,
  normalizeHowToPlayContent,
  renderHowToPlay,
} from "../src/components/how-to-play.js";
import {
  normalizePublishedPenaltyCard,
  renderPenaltyCardArtwork,
  validatePenaltyCardDraft,
} from "../src/components/penalty-card-content.js";

test("the shared How to Play configuration includes the complete Penalty Card rule", () => {
  const content = normalizeHowToPlayContent(DEFAULT_HOW_TO_PLAY_CONTENT);

  assert.ok(content);
  assert.match(content.penaltyInstruction, /cannot complete either the Truth or the Dare/i);
  assert.match(content.penaltyInstruction, /3 different penalty challenges/i);
  assert.match(content.penaltyInstruction, /choose and complete any ONE/i);
  assert.match(content.penaltyInstruction, /house \(other players\) gets to choose a penalty/i);
  assert.match(content.penaltyInstruction, /complete the penalty chosen by the house/i);
  assert.match(content.penaltyInstruction, /cannot simply skip the penalty/i);
});

test("How to Play content rejects missing required sections and invalid steps", () => {
  const withoutPenalty = normalizeHowToPlayContent({
    ...DEFAULT_HOW_TO_PLAY_CONTENT,
    penaltyInstruction: "",
  });
  assert.ok(withoutPenalty);
  assert.equal(withoutPenalty.penaltyInstruction, "");
  assert.equal(normalizeHowToPlayContent({
    ...DEFAULT_HOW_TO_PLAY_CONTENT,
    steps: [{ id: "unsafe id", title: "Step", description: "Description" }],
  }), null);
});

test("both How to Play renderers omit an empty Penalty Card section", () => {
  class TestElement {
    constructor(name) {
      this.name = name;
      this.children = [];
      this.textContent = "";
      this.attributes = {};
    }

    append(...children) {
      this.children.push(...children);
    }

    replaceChildren(...children) {
      this.children = children;
    }

    setAttribute(name, value) {
      this.attributes[name] = value;
    }
  }

  const previousDocument = globalThis.document;
  globalThis.document = { createElement: (name) => new TestElement(name) };
  try {
    for (const surface of ["site", "dialog"]) {
      const container = new TestElement("div");
      renderHowToPlay(container, {
        ...DEFAULT_HOW_TO_PLAY_CONTENT,
        penaltyInstruction: "",
      }, surface);
      const renderedText = (element) => [
        element.textContent,
        ...element.children.map(renderedText),
      ].join(" ");
      assert.doesNotMatch(renderedText(container), /Penalty Card/i);
      assert.match(renderedText(container), /Truth/);
      assert.match(renderedText(container), /Dare/);
    }
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
});

test("Penalty Card drafts require three distinct entries and unique card numbers", () => {
  const cards = [{ id: "card-one", cardNumber: 1 }];
  const card = {
    id: "card-two",
    cardNumber: 2,
    challenges: ["One", "Two", "Three"],
    active: true,
  };

  assert.equal(validatePenaltyCardDraft(card, cards, card.id), "");
  assert.match(validatePenaltyCardDraft({ ...card, challenges: ["One", "Two"] }, cards, card.id), /three challenges/i);
  assert.match(validatePenaltyCardDraft({ ...card, cardNumber: 1 }, cards, card.id), /already in use/i);
  assert.match(validatePenaltyCardDraft({ ...card, challengeFontScale: 170 }, cards, card.id), /between 100% and 160%/i);
});

test("Penalty Card artwork omits card labels and titles while rendering challenges in order", () => {
  class TestElement {
    constructor(name) {
      this.name = name;
      this.children = [];
      this.textContent = "";
      this.style = { setProperty: (name, value) => { this[name] = value; } };
    }

    append(...children) {
      this.children.push(...children);
    }

    replaceChildren(...children) {
      this.children = children;
    }
  }

  const previousDocument = globalThis.document;
  globalThis.document = { createElement: (name) => new TestElement(name) };
  try {
    const container = new TestElement("div");
    renderPenaltyCardArtwork(container, {
      cardNumber: 2,
      title: "Not displayed",
      challenges: ["One", "Two", "Three"],
      challengeFontScale: 140,
    });
    const [figure] = container.children;
    const [, caption] = figure.children;
    assert.equal(figure["--penalty-card-challenge-scale"], "1.4");
    assert.equal(caption.children.length, 1);
    assert.equal(caption.children[0].name, "ol");
    assert.deepEqual(caption.children[0].children.map((item) => item.textContent), ["One", "Two", "Three"]);
  } finally {
    if (previousDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = previousDocument;
    }
  }
});

test("published Penalty Cards reject malformed public records", () => {
  const stamp = { toDate: () => new Date("2026-01-01T00:00:00Z") };
  const snapshot = {
    id: "penalty-card-one",
    data: () => ({
      cardNumber: 1,
      title: "Legacy title",
      challenges: ["One", "Two", "Three"],
      active: true,
      version: 1,
      publishedAt: stamp,
      updatedAt: stamp,
      updatedBy: "admin-uid",
    }),
  };

  assert.deepEqual(normalizePublishedPenaltyCard(snapshot), {
    id: "penalty-card-one",
    cardNumber: 1,
    challenges: ["One", "Two", "Three"],
    challengeFontScale: 100,
    active: true,
    version: 1,
  });
  assert.equal(normalizePublishedPenaltyCard({
    ...snapshot,
    data: () => ({ ...snapshot.data(), challengeFontScale: 150 }),
  }).challengeFontScale, 150);
  assert.equal(normalizePublishedPenaltyCard({
    ...snapshot,
    data: () => ({ ...snapshot.data(), challenges: ["Only one"] }),
  }), null);
  assert.equal(normalizePublishedPenaltyCard({
    ...snapshot,
    data: () => ({ ...snapshot.data(), challengeFontScale: 170 }),
  }), null);
});
