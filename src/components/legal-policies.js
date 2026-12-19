const supportEmail = "judo.supportcare@gmail.com";
let publicPolicies = {};
let refreshOpenPolicy = null;

const policies = {
  terms: {
    title: "JUDO — Terms & Conditions",
    introduction:
      "Welcome to JUDO. By accessing or using the JUDO website and game, you agree to these Terms & Conditions. Please read them carefully before making a purchase or participating in the game.",
    sections: [
      {
        title: "1. About JUDO",
        paragraphs: [
          "JUDO is an online social game designed for adults, friends, couples and groups who want to connect through Truth or Dare challenges.",
          "JUDO is a digital-only service. We do not sell or ship physical card decks or other physical products through this website.",
        ],
      },
      {
        title: "2. Eligibility",
        list: [
          "JUDO is strictly intended for individuals aged 18 years and above.",
          "By accessing or purchasing JUDO, you confirm that you are at least 18 years old.",
          "Individuals under the age of 18 are not permitted to access, purchase or participate in JUDO, even with parental or guardian permission.",
          "We reserve the right to restrict access if we reasonably believe that a user does not meet this age requirement.",
        ],
      },
      {
        title: "3. Access and Payments",
        list: [
          "JUDO is a paid online game. Access requires a valid purchase.",
          "The applicable price, access period and included features will be displayed before payment.",
          "You are responsible for providing accurate information during the purchase process.",
          "Access may be restricted if payment fails, is reversed, or is identified as fraudulent.",
          "You must not share, resell, transfer or commercially distribute your access unless JUDO explicitly permits it.",
        ],
      },
      {
        title: "4. Gameplay and Participation",
        paragraphs: ["JUDO is intended for entertainment and social interaction."],
        list: [
          "Participation in any Truth or Dare challenge is voluntary.",
          "Players may refuse, skip or stop a challenge at any time.",
          "No player should be pressured, threatened or forced to participate.",
          "All participants must respect one another's boundaries, comfort and personal choices.",
          "Players are responsible for their own decisions and actions during gameplay.",
        ],
      },
      {
        title: "5. Acceptable Use",
        paragraphs: ["You must not:"],
        list: [
          "Use JUDO for unlawful, abusive, threatening or harmful activities.",
          "Harass, bully, intimidate or discriminate against other players.",
          "Attempt to hack, disrupt, exploit or damage the website.",
          "Copy, reproduce, distribute or commercially exploit JUDO content without permission.",
          "Misuse another person's information or attempt to access their account or room without permission.",
          "Use the platform to violate another person's privacy, safety or consent.",
        ],
      },
      {
        title: "6. Intellectual Property",
        paragraphs: [
          "JUDO's original branding, website design, graphics, game content, text and other creative materials are owned by JUDO or their respective creators and rights holders.",
          "You may use the game for personal entertainment. You may not copy, reproduce, modify, redistribute or commercially use JUDO's original content without prior written permission.",
          "Nothing on this website grants you ownership or commercial rights over JUDO's content or materials.",
        ],
      },
      {
        title: "7. Safety Disclaimer",
        paragraphs: [
          "JUDO challenges are designed for entertainment purposes only.",
          "Do not attempt any challenge that could cause physical injury, emotional harm, property damage, humiliation, illegal activity or a violation of someone's privacy.",
        ],
        list: [
          "Never share private or sensitive information.",
          "Never perform dangerous or illegal acts.",
          "Never record, photograph or share another person's participation without their consent.",
          "Respect every participant's boundaries and right to refuse a challenge.",
        ],
        after: [
          "JUDO does not encourage harmful, dangerous or unlawful behaviour. Users are responsible for their own decisions and actions during gameplay, to the extent permitted by applicable law.",
        ],
      },
      {
        title: "8. Payments and Refunds",
        paragraphs: ["All payments made for access to JUDO are for digital services."],
        list: [
          "All purchases are considered final once payment is successfully completed and digital access is provided.",
          "We do not offer refunds for change of mind, lack of interest, dissatisfaction with the game, unused access or a decision to stop playing.",
          "Users are encouraged to review the game details, pricing and access conditions carefully before making a purchase.",
          "This policy does not exclude refunds or other remedies where required under applicable law.",
          "If you experience a payment failure, duplicate charge or technical issue preventing access after a successful payment, please contact us for assistance.",
        ],
      },
      {
        title: "9. Service Availability",
        paragraphs: [
          "We aim to keep JUDO available, but uninterrupted access cannot be guaranteed.",
          "Maintenance, technical issues, updates or circumstances outside our control may temporarily affect the service.",
          "We may update, modify or discontinue certain features where reasonably necessary.",
        ],
      },
      {
        title: "10. Suspension or Termination",
        paragraphs: [
          "We reserve the right to temporarily or permanently restrict access to JUDO if we identify fraudulent payments, unauthorised access, misuse of the website or any activity that may harm or disrupt our service.",
          "We may also temporarily take the website or game offline for maintenance, security or technical reasons.",
        ],
      },
      {
        title: "11. Changes to These Terms",
        paragraphs: [
          "We may update or modify these Terms & Conditions whenever necessary.",
          "Any changes will be published on this page along with the updated date. We encourage users to review this page occasionally to stay informed about the latest terms.",
          "Changes will apply from the date they are published, subject to applicable law.",
        ],
      },
      {
        title: "12. Governing Law",
        paragraphs: [
          "These Terms & Conditions are governed by the laws of India. Any disputes relating to the use of JUDO or these Terms & Conditions will be handled by the appropriate courts in India.",
        ],
      },
      {
        title: "13. Contact Us",
        paragraphs: ["Questions or need assistance?", "Contact JUDO Support:"],
        contact: true,
      },
    ],
  },
  privacy: {
    title: "JUDO — Privacy Policy",
    introduction:
      "Your privacy matters to us. This Privacy Policy explains how JUDO collects, uses, stores and protects your information when you visit our website, create an account, purchase or use our online game.",
    sections: [
      {
        title: "1. Information We Collect",
        paragraphs: ["Depending on how you use JUDO, we may collect or process the following information:"],
        subsections: [
          {
            title: "Account Information",
            list: [
              "Email address provided during registration.",
              "Password associated with your JUDO account.",
              "Account details required to provide access to the game.",
            ],
          },
          {
            title: "Gameplay Information",
            list: [
              "Names or nicknames entered by players during gameplay.",
              "These names are used temporarily for the active game session and are not retained after the session ends.",
            ],
          },
          {
            title: "Purchase Information",
            list: ["Payment status.", "Transaction references.", "Purchase details and payment confirmation."],
          },
          {
            title: "Technical Information",
            list: [
              "Basic technical information required to operate, maintain and secure the website.",
              "Browser or device information where necessary for website functionality, security or troubleshooting.",
            ],
          },
          {
            title: "Support Information",
            paragraphs: ["Information you provide when contacting us for assistance or raising a concern."],
          },
        ],
      },
      {
        title: "2. How We Use Your Information",
        paragraphs: ["We use the information collected to:"],
        list: [
          "Create and manage JUDO accounts.",
          "Provide access to purchased games.",
          "Verify purchases and payment status.",
          "Enable gameplay sessions.",
          "Maintain website functionality and security.",
          "Identify and address technical issues.",
          "Respond to customer support requests.",
          "Send optional JUDO marketing emails only to customers who have opted in.",
          "Prevent fraudulent activity and unauthorised access.",
          "Comply with applicable legal requirements.",
        ],
        after: ["We only use personal information for legitimate purposes connected with providing and maintaining JUDO."],
      },
      {
        title: "3. Account Information and Passwords",
        paragraphs: [
          "When creating a JUDO account, you are required to provide an email address and create a password.",
          "Your account information is used to identify your account, manage access and provide the services you purchase.",
          "You are responsible for keeping your login credentials confidential. We recommend using a strong and unique password.",
          "We do not ask for your banking password, UPI PIN or payment card security credentials as part of your JUDO account registration.",
        ],
      },
      {
        title: "4. Payments",
        paragraphs: [
          "Payments made through JUDO may be processed by third-party payment providers.",
          "These providers may collect and process payment information according to their own privacy policies and terms.",
          "JUDO may receive limited transaction information, such as payment status, transaction references and purchase confirmation, to verify payments and provide access to the game.",
          "We do not directly collect or store your UPI PIN or banking passwords.",
        ],
      },
      {
        title: "5. Sharing of Information",
        paragraphs: ["We do not sell your personal information to third parties.", "We may share necessary information with trusted service providers involved in:"],
        list: [
          "Payment processing.",
          "Website hosting and maintenance.",
          "Account management.",
          "Marketing email delivery through Google Apps Script and Gmail.",
          "Website security.",
          "Technical support.",
        ],
        after: [
          "Information may also be disclosed where required by law or by a valid legal request from the appropriate authorities.",
          "We limit information sharing to what is reasonably necessary for these purposes.",
        ],
      },
      {
        title: "6. Data Storage and Security",
        paragraphs: [
          "We take reasonable measures to protect personal information handled by JUDO against unauthorised access, misuse, alteration or disclosure.",
          "Passwords are intended to be protected using appropriate security measures rather than stored in readable plain text.",
          "However, no online platform or method of electronic storage can guarantee complete security.",
          "We retain personal information only for as long as reasonably necessary to provide our services, fulfil the purposes described in this policy or meet applicable legal requirements.",
          "If you opt in to marketing emails, we store your account identifier, email preference, verification status, unsubscribe token and campaign send status to honour your choices, prevent duplicate sends and provide delivery reports.",
          "Temporary gameplay names are not intended to be retained after the relevant game session ends.",
        ],
      },
      {
        title: "7. Cookies and Third-Party Services",
        paragraphs: [
          "JUDO may use essential cookies, browser storage or similar technologies to maintain website functionality, remember necessary settings, manage sessions and support security.",
          "We may also rely on third-party services for website hosting, payments and other technical functions.",
          "These providers may process information according to their own privacy policies and applicable terms.",
          "You can manage cookies and browser storage through your browser settings. However, disabling essential storage may affect certain website features.",
        ],
      },
      {
        title: "8. Your Privacy Rights and Account Deletion",
        paragraphs: [
          "You may request access to, correction of or deletion of personal information associated with your JUDO account.",
          "You can turn marketing emails off in your account settings or use the unsubscribe link included in a marketing email. Opting out does not affect essential account, security or transaction messages.",
          "To request account deletion or assistance with your personal information, contact us through our official support email.",
          "Upon receiving a valid request, we will take reasonable steps to process it in accordance with applicable law.",
          "Certain information, including transaction records or information required for legal, security or legitimate business purposes, may need to be retained where permitted or required by law.",
          "Please note:",
        ],
        list: [
          "Deleting your JUDO account does not automatically entitle you to a refund.",
          "Completed purchases remain subject to our Refund Policy.",
          "Account deletion may result in the loss of access to the game.",
        ],
      },
      {
        title: "9. Age Restriction and Children's Privacy",
        paragraphs: [
          "JUDO is strictly intended for individuals aged 18 and above.",
          "We do not knowingly permit individuals under the age of 18 to create accounts, purchase or use our game, or knowingly collect their personal information.",
          "If we become aware that personal information belonging to an individual under 18 has been collected, we will take reasonable steps to address the situation in accordance with applicable law.",
        ],
      },
      {
        title: "10. Changes to This Privacy Policy",
        paragraphs: [
          "We may update or modify this Privacy Policy as JUDO develops, our services change or legal requirements evolve.",
          "Any changes will be published on this page along with the updated date.",
          "We encourage users to review this page occasionally to stay informed about how their information is handled.",
        ],
      },
      {
        title: "11. Contact Us",
        paragraphs: [
          "Questions or need assistance?",
          "Contact JUDO Support:",
        ],
        contact: true,
      },
    ],
  },
  community: {
    title: "JUDO — Community Guidelines",
    introduction:
      "JUDO is about having fun, getting closer and creating memorable moments. We want everyone to feel comfortable, respected and free to participate at their own pace. These guidelines apply to everyone who plays JUDO.",
    sections: [
      {
        title: "1. Respect Everyone",
        paragraphs: [
          "Treat every player with respect. Harassment, bullying, discrimination, threats and personal attacks are not acceptable.",
          "Everyone deserves to feel comfortable and respected while playing.",
        ],
      },
      {
        title: "2. Participation Is Always Voluntary",
        paragraphs: [
          "No one is required to answer a Truth question or complete a Dare.",
          "Players can refuse, skip or stop a challenge at any time. Do not pressure, shame, threaten or make fun of someone for refusing to participate.",
          "Respect everyone's choices and boundaries.",
        ],
      },
      {
        title: "3. Keep Challenges Safe",
        paragraphs: ["Do not attempt challenges involving:"],
        list: [
          "Physical danger or risk of injury.",
          "Illegal activities or damage to property.",
          "Non-consensual physical contact.",
          "Humiliation, harassment or intimidation.",
          "Sharing private, intimate or sensitive information.",
          "Any activity that violates another person's consent, privacy or safety.",
        ],
        after: ["Use common sense. If a challenge feels unsafe or uncomfortable, simply skip it."],
      },
      {
        title: "4. Respect Privacy",
        paragraphs: ["Respect the privacy of everyone playing."],
        list: [
          "Do not share another player's personal information or private answers without permission.",
          "Do not photograph, record or publish someone else's participation without their consent.",
          "Do not pressure anyone into revealing personal or sensitive information.",
        ],
        after: ["What someone shares during the game should be treated with respect."],
      },
      {
        title: "5. Play Fair",
        paragraphs: [
          "Respect the game's rules and other players.",
          "Do not deliberately manipulate gameplay, exploit technical issues or disrupt a game session.",
          "The purpose of JUDO is to enjoy the experience together.",
        ],
      },
      {
        title: "6. Room Creator Responsibility",
        paragraphs: [
          "The person creating a game session should help maintain a respectful and comfortable environment.",
          "Make sure everyone understands that participation is voluntary and that any challenge can be skipped if someone feels uncomfortable.",
          "Everyone sharing the game session is equally responsible for respecting one another.",
        ],
      },
      {
        title: "7. Violations",
        paragraphs: [
          "Players who fail to follow these guidelines are expected to stop the behaviour immediately.",
          "JUDO reserves the right to restrict access to its website or game if misuse, fraudulent activity or violations of these guidelines are identified.",
          "We encourage everyone to help maintain a respectful, safe and enjoyable gaming environment.",
        ],
      },
      {
        title: "8. Our Principle",
        paragraphs: [
          "JUDO is about having fun, not making anyone uncomfortable.",
          "Respect each other, know your limits and enjoy the moment.",
          "No pressure. No harm. Just play.",
        ],
      },
      {
        title: "9. Contact Us",
        paragraphs: ["Questions or need assistance?", "Contact JUDO Support:"],
        contact: true,
      },
    ],
  },
  refund: {
    title: "JUDO — Refund Policy",
    sections: [
      {
        title: "Introduction",
        paragraphs: [
          "Thank you for choosing JUDO. Before making a purchase, please read this Refund Policy carefully.",
          "JUDO is a digital-only game. All purchases are made for digital access to the game and its features.",
        ],
      },
      {
        title: "1. All Sales Are Final",
        paragraphs: ["All purchases made through JUDO are considered final.", "Once a payment has been successfully completed, we do not offer refunds, returns or exchanges."],
      },
      {
        title: "2. No-Refund Conditions",
        paragraphs: ["Refunds will not be provided for:"],
        list: [
          "Change of mind after purchasing.",
          "Deciding that you no longer want to play.",
          "Lack of interest or dissatisfaction with the game.",
          "Unused or partially used game access.",
          "Failure to use the game after purchasing.",
          "Account deletion after purchase.",
          "Any personal decision to stop using JUDO.",
        ],
        after: ["Please review the game details and purchase information carefully before completing your payment."],
      },
      {
        title: "3. Payment Issues",
        paragraphs: [
          "If your payment is deducted but your purchase is not confirmed or access is not provided, please contact us.",
          "We will review the transaction and take appropriate steps to resolve the issue.",
          "Duplicate charges, failed transactions and verified payment errors will be reviewed and addressed in accordance with applicable law and payment provider procedures.",
        ],
      },
      {
        title: "4. Account Deletion",
        paragraphs: [
          "Users may request deletion of their JUDO account.",
          "However, deleting an account does not automatically entitle the user to a refund for a completed purchase.",
          "Once an account is deleted, access to the purchased game may no longer be available.",
        ],
      },
      {
        title: "5. Technical Issues",
        paragraphs: [
          "If you experience difficulties accessing or using JUDO due to a technical issue, please contact us for assistance.",
          "We will make reasonable efforts to investigate and resolve genuine technical problems.",
          "Technical difficulties do not automatically qualify a purchase for a refund, except where a refund or other remedy is required by applicable law.",
        ],
      },
      {
        title: "6. Exceptions Required by Law",
        paragraphs: [
          "Although JUDO generally follows a strict no-refund policy, nothing in this policy excludes any refund, cancellation or other remedy that may be required under applicable law.",
        ],
      },
      {
        title: "7. Contact Us",
        paragraphs: ["Questions or need assistance?", "Contact JUDO Support:"],
        contact: true,
      },
    ],
  },
  support: {
    title: "Support",
    introduction: "",
    sections: [
      {
        title: "Contact Us",
        paragraphs: ["Questions or need assistance?", "Contact JUDO Support:"],
        contact: true,
      },
    ],
  },
};

export function isValidSupportEmail(value) {
  return typeof value === "string"
    && value.length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function createParagraph(text) {
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  return paragraph;
}

function createList(items) {
  if (!items) {
    return null;
  }
  const list = document.createElement("ul");
  items.forEach((item) => {
    const listItem = document.createElement("li");
    listItem.textContent = item;
    list.append(listItem);
  });
  return list;
}

function createContactParagraph(email = supportEmail) {
  const paragraph = document.createElement("p");
  const emailLink = document.createElement("a");
  emailLink.href = `mailto:${email}`;
  emailLink.textContent = email;
  paragraph.append(emailLink);
  return paragraph;
}

function createSupportContactSection(email) {
  const element = document.createElement("section");
  element.className = "legal-policy-section";
  const heading = document.createElement("h3");
  heading.textContent = "Contact Us";
  element.append(heading);
  element.append(createParagraph("Questions or need assistance?"));
  element.append(createParagraph("Contact JUDO Support:"));
  element.append(createContactParagraph(email));
  return element;
}

function renderPolicySection(section) {
  const element = document.createElement("section");
  element.className = "legal-policy-section";
  const heading = document.createElement("h3");
  heading.textContent = section.title;
  element.append(heading);
  (section.paragraphs ?? []).forEach((paragraph) => element.append(createParagraph(paragraph)));
  const list = createList(section.list);
  if (list) {
    element.append(list);
  }
  (section.after ?? []).forEach((paragraph) => element.append(createParagraph(paragraph)));

  (section.subsections ?? []).forEach((subsection) => {
    const subsectionElement = document.createElement("section");
    subsectionElement.className = "legal-policy-subsection";
    const subsectionHeading = document.createElement("h4");
    subsectionHeading.textContent = subsection.title;
    subsectionElement.append(subsectionHeading);
    (subsection.paragraphs ?? []).forEach((paragraph) => subsectionElement.append(createParagraph(paragraph)));
    const subsectionList = createList(subsection.list);
    if (subsectionList) {
      subsectionElement.append(subsectionList);
    }
    element.append(subsectionElement);
  });

  if (section.contact) {
    element.append(createContactParagraph());
  }
  return element;
}

export function createTermsPolicyBody(bodyText) {
  const content = document.createDocumentFragment();
  let section = null;
  let subsection = null;
  let currentList = null;
  let paragraphLines = [];
  const target = () => subsection || section || content;
  const flushParagraph = () => {
    if (paragraphLines.length) {
      target().append(createPolicyParagraph(paragraphLines.join("\n")));
      paragraphLines = [];
    }
  };
  const flushList = () => {
    if (currentList) {
      target().append(currentList);
      currentList = null;
    }
  };

  for (const line of bodyText.split(/\r?\n/)) {
    const heading = /^(#{2,3})\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      if (heading[1].length === 2) {
        section = document.createElement("section");
        section.className = "legal-policy-section";
        const title = document.createElement("h3");
        title.textContent = heading[2].trim();
        section.append(title);
        content.append(section);
        subsection = null;
      } else {
        if (!section) {
          section = document.createElement("section");
          section.className = "legal-policy-section";
          content.append(section);
        }
        subsection = document.createElement("section");
        subsection.className = "legal-policy-subsection";
        const title = document.createElement("h4");
        title.textContent = heading[2].trim();
        subsection.append(title);
        section.append(subsection);
      }
    } else if (/^-\s+/.test(line)) {
      flushParagraph();
      currentList ||= document.createElement("ul");
      const item = document.createElement("li");
      item.textContent = line.replace(/^-\s+/, "");
      currentList.append(item);
    } else if (!line.trim()) {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraphLines.push(line);
    }
  }

  flushParagraph();
  flushList();
  return content;
}

export function createSupportPolicyBody(bodyText) {
  const content = document.createDocumentFragment();
  const email = typeof bodyText === "string" ? bodyText.trim() : "";
  if (!isValidSupportEmail(email)) {
    return content;
  }
  const paragraph = document.createElement("p");
  const link = document.createElement("a");
  link.href = `mailto:${email}`;
  link.textContent = email;
  paragraph.append(link);
  content.append(paragraph);
  return content;
}

function fallbackSectionText(section) {
  const blocks = [];
  if (section.title) {
    blocks.push(`## ${section.title}`);
  }
  if (section.paragraphs?.length) {
    blocks.push(section.paragraphs.join("\n\n"));
  }
  if (section.list?.length) {
    blocks.push(section.list.map((item) => `- ${item}`).join("\n"));
  }
  if (section.after?.length) {
    blocks.push(section.after.join("\n\n"));
  }
  if (section.subsections?.length) {
    for (const subsection of section.subsections) {
      blocks.push(`### ${subsection.title}`);
      if (subsection.paragraphs?.length) {
        blocks.push(subsection.paragraphs.join("\n\n"));
      }
      if (subsection.list?.length) {
        blocks.push(subsection.list.map((item) => `- ${item}`).join("\n"));
      }
    }
  }
  if (section.contact) {
    blocks.push(`Email: ${supportEmail}`);
  }
  return blocks;
}

export function getPolicyEditorFallbacks() {
  return Object.fromEntries(Object.entries(policies).map(([id, policy]) => [
    id,
    {
      title: policy.title,
      introduction: policy.introduction ?? "",
      body: policy.sections.flatMap(fallbackSectionText).join("\n\n"),
    },
  ]));
}

export function hasPolicySectionHeadings(body) {
  return typeof body === "string" && /^##\s+\S/m.test(body);
}

function createPolicyParagraph(text) {
  const paragraph = document.createElement("p");
  const email = /^Email: ([^\s@]+@[^\s@]+\.[^\s@]+)$/.exec(text);
  if (email || text === supportEmail) {
    if (email) {
      paragraph.append(document.createTextNode("Email: "));
    }
    const link = document.createElement("a");
    link.href = `mailto:${supportEmail}`;
    link.textContent = supportEmail;
    paragraph.append(link);
  } else {
    paragraph.textContent = text;
  }
  return paragraph;
}

function formatPolicyDate(value) {
  const date = value instanceof Date
    ? value
    : value && typeof value.toDate === "function"
      ? value.toDate()
      : null;
  return date && Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-IN", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(date)
    : "27 November 2026";
}

export function createPublishedPolicyBody(bodyText, { includeContact = true } = {}) {
  const officialContact = `Questions or need assistance?\n\nContact JUDO Support:\n\n${supportEmail}`;
  if (includeContact) {
    const chunks = bodyText.split(/(?=^#{2,3}\s+)/m);
    const contactHeadingPattern = /^(#{2,3}\s+(?:\d+[.)]?\s*)?Contact Us)\s*(?:\r?\n|$)/i;
    const contactChunks = chunks
      .map((chunk) => ({ chunk, match: contactHeadingPattern.exec(chunk) }))
      .filter(({ match }) => match);

    if (contactChunks.length === 0) {
      bodyText = `${bodyText.trimEnd()}\n\n## Contact Us\n\n${officialContact}`;
    } else {
      const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
      const preservedContactText = contactChunks
        .map(({ chunk, match }) => chunk.slice(match[0].length)
          .replace(emailPattern, "")
          .replace(/^[ \t]*(?:Questions or need assistance\?|Contact JUDO Support:)[ \t]*$/gim, "")
          .replace(/^[ \t]*Email:[ \t]*$/gim, "")
          .replace(/\n{3,}/g, "\n\n")
          .trim())
        .filter(Boolean)
        .join("\n\n");
      const firstContactChunk = contactChunks[0];
      const normalizedContactSection = [
        firstContactChunk.match[1],
        preservedContactText,
        officialContact,
      ].filter(Boolean).join("\n\n") + "\n\n";
      let insertedContactSection = false;
      bodyText = chunks.map((chunk) => {
        if (!contactHeadingPattern.test(chunk)) {
          return chunk;
        }
        if (insertedContactSection) {
          return "";
        }
        insertedContactSection = true;
        return normalizedContactSection;
      }).join("");
    }
  }

  const section = document.createElement("section");
  section.className = "legal-policy-section";
  if (!/^(?:#{2,3} |-\s)/m.test(bodyText)) {
    bodyText.split(/\n{2,}/).map((paragraph) => paragraph.trim()).filter(Boolean)
      .forEach((paragraph) => section.append(createPolicyParagraph(paragraph)));
    return section;
  }

  let paragraphLines = [];
  let currentList = null;
  let currentSubsection = null;
  const appendContent = (node) => {
    (currentSubsection || section).append(node);
  };
  const flushParagraph = () => {
    if (paragraphLines.length) {
      appendContent(createPolicyParagraph(paragraphLines.join("\n")));
      paragraphLines = [];
    }
  };
  const flushList = () => {
    if (currentList) {
      appendContent(currentList);
      currentList = null;
    }
  };

  for (const line of bodyText.split(/\r?\n/)) {
    const heading = /^(#{2,3})\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      if (heading[1].length === 2) {
        currentSubsection = null;
      }
      const headingElement = document.createElement(heading[1].length === 2 ? "h3" : "h4");
      headingElement.textContent = heading[2].trim();
      if (heading[1].length === 3) {
        currentSubsection = document.createElement("div");
        currentSubsection.className = "legal-policy-subsection";
        currentSubsection.append(headingElement);
        section.append(currentSubsection);
      } else {
        section.append(headingElement);
      }
    } else if (/^-\s+/.test(line)) {
      flushParagraph();
      currentList ||= document.createElement("ul");
      const item = document.createElement("li");
      item.textContent = line.replace(/^-\s+/, "");
      currentList.append(item);
    } else if (!line.trim()) {
      flushParagraph();
      flushList();
    } else {
      flushList();
      paragraphLines.push(line);
    }
  }
  flushParagraph();
  flushList();
  return section;
}

export function legalPoliciesMarkup() {
  return `
    <dialog class="legal-dialog" data-legal-dialog aria-labelledby="legal-dialog-title">
      <div class="legal-dialog-panel">
        <div class="legal-dialog-header">
          <div>
            <p class="product-type" data-legal-eyebrow>JUDO / LEGAL</p>
            <h2 id="legal-dialog-title" data-legal-title></h2>
            <p class="legal-policy-updated" data-legal-updated></p>
          </div>
          <button class="online-access-close" type="button" data-legal-close aria-label="Close policy">
            <span aria-hidden="true">×</span>
          </button>
        </div>
        <div class="legal-dialog-content">
          <p class="legal-policy-introduction" data-legal-introduction></p>
          <div data-legal-content></div>
          <section class="customer-care-form-section" data-customer-care-form-section hidden aria-labelledby="customer-care-title">
            <h3 id="customer-care-title">Customer Care</h3>
            <p>Send a brief note and our team will get back to you by email.</p>
            <form class="customer-care-form" data-customer-support-form novalidate>
              <label>Your name<input name="customerName" type="text" autocomplete="name" maxlength="120" required></label>
              <label>Email address<input name="customerEmail" type="email" autocomplete="email" maxlength="254" required></label>
              <label>Category
                <select name="category" required>
                  <option value="account">Account</option>
                  <option value="subscription">Subscription</option>
                  <option value="payment">Payment</option>
                  <option value="game">Game</option>
                  <option value="technical">Technical issue</option>
                  <option value="other" selected>Other</option>
                </select>
              </label>
              <label>Subject<input name="subject" type="text" maxlength="120" required></label>
              <label>Note<textarea name="message" rows="3" maxlength="1000" placeholder="Tell us briefly how we can help..." required></textarea></label>
              <p class="customer-support-status" data-customer-support-status role="status" aria-live="polite"></p>
              <button type="submit" data-customer-support-submit>Send message</button>
            </form>
          </section>
        </div>
      </div>
    </dialog>
  `;
}

export function initLegalPolicies() {
  const dialog = document.querySelector("[data-legal-dialog]");
  const title = dialog?.querySelector("[data-legal-title]");
  const eyebrow = dialog?.querySelector("[data-legal-eyebrow]");
  const updated = dialog?.querySelector("[data-legal-updated]");
  const introduction = dialog?.querySelector("[data-legal-introduction]");
  const content = dialog?.querySelector("[data-legal-content]");
  const customerCareFormSection = dialog?.querySelector("[data-customer-care-form-section]");
  const closeButton = dialog?.querySelector("[data-legal-close]");
  const policyButtons = [...document.querySelectorAll("[data-legal-policy]")];

  if (!dialog || !title || !eyebrow || !updated || !introduction || !content || !customerCareFormSection || !closeButton
    || policyButtons.length === 0) {
    throw new Error("JUDO legal policies could not be initialized.");
  }

  let activePolicyKey = null;
  const renderPolicy = (policyKey, open = true) => {
    const fallbackPolicy = policies[policyKey];
    if (!fallbackPolicy) {
      throw new Error(`Unknown JUDO legal policy: ${policyKey}`);
    }
    activePolicyKey = policyKey;
    const publishedPolicy = publicPolicies[policyKey];
    const policy = publishedPolicy ?? fallbackPolicy;

    customerCareFormSection.hidden = policyKey !== "support";
    dialog.classList.toggle("legal-dialog--support", policyKey === "support");
    title.textContent = policy.title;
    eyebrow.textContent = policyKey === "support" ? "JUDO / SUPPORT" : "JUDO / LEGAL";
    updated.textContent = `Last updated: ${formatPolicyDate(publishedPolicy?.publishedAt)}`;
    introduction.textContent = policy.introduction ?? "";
    introduction.hidden = !policy.introduction;
    if (publishedPolicy) {
      if (policyKey === "support") {
        const publishedSupportEmail = isValidSupportEmail(policy.body) ? policy.body.trim() : supportEmail;
        content.replaceChildren(createSupportContactSection(publishedSupportEmail));
      } else {
        content.replaceChildren(createPublishedPolicyBody(policy.body));
      }
    } else {
      content.replaceChildren(...policy.sections.map((section) => policyKey === "support"
        ? createSupportContactSection(supportEmail)
        : renderPolicySection(section)));
    }
    if (open && !dialog.open) {
      dialog.showModal();
    }
  };
  refreshOpenPolicy = () => {
    if (dialog.open && activePolicyKey) {
      renderPolicy(activePolicyKey, false);
    }
  };

  policyButtons.forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      renderPolicy(button.dataset.legalPolicy);
    });
  });

  closeButton.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
}

export function setPublishedPolicies(policies = {}) {
  publicPolicies = policies;
  refreshOpenPolicy?.();
}

export function getCustomerPolicyContentSnapshot() {
  const fallbacks = getPolicyEditorFallbacks();
  return Object.fromEntries(["terms", "privacy", "community", "refund"].map((key) => {
    const policy = publicPolicies[key] ?? fallbacks[key];
    return [key, {
      title: policy.title,
      introduction: policy.introduction ?? "",
      body: policy.body,
      version: Number.isSafeInteger(policy.version) ? policy.version : 0,
    }];
  }));
}
