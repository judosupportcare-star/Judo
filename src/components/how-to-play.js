export const DEFAULT_HOW_TO_PLAY_CONTENT = {
  heading: "How to play JUDO.",
  introduction: "Simple rules. Unexpected moments. Unforgettable memories. Keep every turn fun, comfortable and respectful.",
  steps: [
    {
      id: "get-your-people-together",
      title: "Get your people together",
      description: "Gather your friends, sit in a circle and get ready to play. JUDO is best enjoyed with 2 or more players.",
    },
    {
      id: "take-your-turn",
      title: "Take your turn",
      description: "Players take turns through the current game-card deck. You can choose Truth or Dare twice in a row, but not three times. If you have chosen Truth twice consecutively, your next turn must be Dare. If you have chosen Dare twice consecutively, your next turn must be Truth.",
    },
    {
      id: "pick-your-card",
      title: "Pick your card",
      description: "Tap the card to reveal it. Rotate the card to read the Dare, then choose Truth or Dare and read the selected prompt aloud.",
    },
    {
      id: "complete-your-turn",
      title: "Complete your turn",
      description: "Answer the question or complete the dare, then confirm. No skipping: every card deserves a moment. Completed cards will not return this game.",
    },
    {
      id: "pass-it-on",
      title: "Pass it on",
      description: "Once you have completed your turn, pass play to the next player. Keep going until all cards in the deck have been used.",
    },
  ],
  truthInstruction: "Answer the question honestly. No hiding, no making things up.",
  dareInstruction: "Take on the challenge and give it your best shot.",
  penaltyInstruction: "If a player cannot complete either the Truth or the Dare, they must draw a Penalty Card. Each Penalty Card presents 3 different penalty challenges. The player must choose and complete any ONE of the three challenges. If the player cannot complete any of the three, the house (other players) gets to choose a penalty for them. The player must complete the penalty chosen by the house. The player cannot simply skip the penalty. Penalties must be safe and respectful. No dangerous or harmful challenges.",
};

const publicStepIcons = ["♧", "↻", "▤", "✳", "↗", "!"];

function isBoundedText(value, maxLength) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

export function normalizeHowToPlayContent(value) {
  if (!value
    || typeof value !== "object"
    || !isBoundedText(value.heading, 160)
    || !isBoundedText(value.introduction, 1200)
    || !isBoundedText(value.truthInstruction, 1200)
    || !isBoundedText(value.dareInstruction, 1200)
    || typeof value.penaltyInstruction !== "string"
    || value.penaltyInstruction.length > 2000
    || !Array.isArray(value.steps)
    || value.steps.length < 1
    || value.steps.length > 12) {
    return null;
  }

  const steps = value.steps.map((step) => {
    if (!step
      || typeof step !== "object"
      || typeof step.id !== "string"
      || !/^[A-Za-z0-9_-]{1,64}$/.test(step.id)
      || !isBoundedText(step.title, 120)
      || !isBoundedText(step.description, 1200)) {
      return null;
    }
    return {
      id: step.id,
      title: step.title,
      description: step.description,
    };
  });

  if (steps.some((step) => step === null)
    || new Set(steps.map((step) => step.id)).size !== steps.length) {
    return null;
  }

  return {
    heading: value.heading,
    introduction: value.introduction,
    steps,
    truthInstruction: value.truthInstruction,
    dareInstruction: value.dareInstruction,
    penaltyInstruction: value.penaltyInstruction.trim(),
  };
}

function appendSiteStep(container, number, title, description, icon) {
  const article = document.createElement("article");
  article.className = "guide-step";
  const top = document.createElement("div");
  top.className = "guide-step-top";
  const stepNumber = document.createElement("span");
  stepNumber.textContent = String(number).padStart(2, "0");
  const stepIcon = document.createElement("span");
  stepIcon.setAttribute("aria-hidden", "true");
  stepIcon.textContent = icon;
  top.append(stepNumber, stepIcon);
  const heading = document.createElement("h3");
  heading.textContent = title;
  const paragraph = document.createElement("p");
  paragraph.textContent = description;
  article.append(top, heading, paragraph);
  container.append(article);
}

function appendDialogStep(container, number, title, description) {
  const item = document.createElement("li");
  const stepNumber = document.createElement("span");
  stepNumber.textContent = String(number).padStart(2, "0");
  const details = document.createElement("div");
  const heading = document.createElement("h3");
  heading.textContent = title.toLocaleUpperCase("en");
  const paragraph = document.createElement("p");
  paragraph.textContent = description;
  details.append(heading, paragraph);
  item.append(stepNumber, details);
  container.append(item);
}

export function renderHowToPlay(container, content, surface = "site") {
  if (!container) {
    throw new Error("The How to Play content target was not found.");
  }
  const normalized = normalizeHowToPlayContent(content);
  if (!normalized) {
    throw new TypeError("The published How to Play content is invalid.");
  }

  container.replaceChildren();
  const isDialog = surface === "dialog";
  if (isDialog) {
    const heading = document.createElement("h2");
    heading.className = "how-to-play-content-heading";
    heading.id = "how-to-play-title";
    heading.textContent = normalized.heading;
    const introduction = document.createElement("p");
    introduction.className = "how-to-play-content-intro";
    introduction.textContent = normalized.introduction;
    const steps = document.createElement("ol");
    steps.className = "how-to-play-steps";
    normalized.steps.forEach((step, index) => {
      appendDialogStep(steps, index + 1, step.title, step.description);
    });
    const instructions = [
      ["TRUTH", normalized.truthInstruction],
      ["DARE", normalized.dareInstruction],
    ];
    if (normalized.penaltyInstruction) {
      instructions.push(["PENALTY CARD", normalized.penaltyInstruction]);
    }
    instructions.forEach(([title, description], index) => {
      appendDialogStep(steps, normalized.steps.length + index + 1, title, description);
    });
    container.append(heading, introduction, steps);
    return;
  }

  const headingBlock = document.createElement("div");
  headingBlock.className = "guide-header";
  const heading = document.createElement("h2");
  heading.id = "how-to-title";
  heading.textContent = normalized.heading;
  const introduction = document.createElement("p");
  introduction.textContent = normalized.introduction;
  headingBlock.append(heading, introduction);

  const steps = document.createElement("div");
  steps.className = "guide-steps";
  normalized.steps.forEach((step, index) => {
    appendSiteStep(steps, index + 1, step.title, step.description, publicStepIcons[index % publicStepIcons.length]);
  });
  const instructions = [
    ["Truth", normalized.truthInstruction],
    ["Dare", normalized.dareInstruction],
  ];
  if (normalized.penaltyInstruction) {
    instructions.push(["Penalty Card", normalized.penaltyInstruction]);
  }
  instructions.forEach(([title, description], index) => {
    appendSiteStep(
      steps,
      normalized.steps.length + index + 1,
      title,
      description,
      publicStepIcons[(normalized.steps.length + index) % publicStepIcons.length],
    );
  });
  container.append(headingBlock, steps);
}
