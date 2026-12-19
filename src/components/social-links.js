export const DEFAULT_INSTAGRAM_URL = "https://www.instagram.com/judo.ind/";
export const INSTAGRAM_SOCIAL_LINK_ID = "instagram";

export const SOCIAL_ICON_OPTIONS = [
  { key: "instagram", label: "Instagram" },
  { key: "youtube", label: "YouTube" },
  { key: "facebook", label: "Facebook" },
  { key: "tiktok", label: "TikTok" },
  { key: "linkedin", label: "LinkedIn" },
  { key: "x", label: "X" },
  { key: "website", label: "Website" },
];

const svgNamespace = "http://www.w3.org/2000/svg";

const iconShapes = {
  instagram: [
    ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "5" }],
    ["circle", { cx: "12", cy: "12", r: "4" }],
    ["circle", { class: "footer-instagram-dot", cx: "17.5", cy: "6.5", r: "1" }],
  ],
  youtube: [
    ["rect", { x: "2.5", y: "5", width: "19", height: "14", rx: "4" }],
    ["path", { d: "m10 9 5 3-5 3z", fill: "currentColor" }],
  ],
  facebook: [
    ["path", { d: "M14 8h3V4h-3c-3 0-5 2-5 5v2H6v4h3v7h4v-7h3l1-4h-4V9c0-.7.3-1 1-1z", fill: "currentColor", stroke: "none" }],
  ],
  tiktok: [
    ["path", { d: "M14 3v11.2a4.2 4.2 0 1 1-3.5-4.1" }],
    ["path", { d: "M14 3c.4 2.5 2 4.2 4.5 4.8" }],
  ],
  linkedin: [
    ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "2" }],
    ["path", { d: "M7 10v7M7 7h.01M11 17v-7h3v1c.5-.8 1.3-1.2 2.2-1.2 1.8 0 2.8 1.2 2.8 3.2V17", fill: "none" }],
  ],
  x: [
    ["path", { d: "m4 4 16 16M20 4 4 20", fill: "none" }],
  ],
  website: [
    ["circle", { cx: "12", cy: "12", r: "9" }],
    ["path", { d: "M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18", fill: "none" }],
  ],
};

export function isSocialIconKey(value) {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(iconShapes, value);
}

export function isSafeSocialUrl(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isInstagramSocialLink(link) {
  return link?.iconKey === "instagram"
    || (typeof link?.platformName === "string" && link.platformName.trim().toLowerCase() === "instagram");
}

export function resolveSocialIconKey(link) {
  if (link?.iconKey === undefined && isInstagramSocialLink(link)) {
    return "instagram";
  }
  return isSocialIconKey(link?.iconKey) ? link.iconKey : null;
}

export function compareSocialLinks(first, second) {
  return first.platformName.localeCompare(second.platformName) || first.id.localeCompare(second.id);
}

export function createSocialLinkElement(link) {
  if (!isSafeSocialUrl(link?.url) || typeof link?.platformName !== "string" || !link.platformName.trim()) {
    return null;
  }

  const url = new URL(link.url);
  const anchor = document.createElement("a");
  anchor.className = "footer-instagram";
  anchor.href = url.href;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.setAttribute("aria-label", `JUDO on ${link.platformName}`);

  const iconKey = resolveSocialIconKey(link);
  if (iconKey) {
    const icon = document.createElementNS(svgNamespace, "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    for (const [tagName, attributes] of iconShapes[iconKey]) {
      const shape = document.createElementNS(svgNamespace, tagName);
      for (const [name, value] of Object.entries(attributes)) {
        shape.setAttribute(name, value);
      }
      icon.append(shape);
    }
    anchor.append(icon);
  }

  const label = document.createElement("span");
  label.textContent = link.platformName;
  const externalIndicator = document.createElement("span");
  externalIndicator.setAttribute("aria-hidden", "true");
  externalIndicator.textContent = "↗";
  anchor.append(label, externalIndicator);
  return anchor;
}
