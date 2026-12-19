import { collection, doc, getDoc, getDocs, onSnapshot } from "firebase/firestore";
import { db } from "./firestore.js";
import {
  DEFAULT_HOW_TO_PLAY_CONTENT,
  normalizeHowToPlayContent,
} from "./how-to-play.js";
import { normalizePublishedPenaltyCard } from "./penalty-card-content.js";
import {
  getPolicyEditorFallbacks,
  hasPolicySectionHeadings,
  isValidSupportEmail,
} from "./legal-policies.js";
import { compareSocialLinks, isInstagramSocialLink, isSocialIconKey } from "./social-links.js";

const siteContentFields = {
  heroTitle: 160,
  heroBody: 1200,
  heroCtaLabel: 80,
  aboutHeading: 160,
  aboutBody: 2400,
  noticeText: 500,
};

function isTimestamp(value) {
  if (!value || typeof value.toDate !== "function") {
    return false;
  }

  try {
    return Number.isFinite(value.toDate().getTime());
  } catch {
    return false;
  }
}

function hasPublishedMetadata(data) {
  return Number.isInteger(data.version)
    && data.version > 0
    && isTimestamp(data.publishedAt)
    && isTimestamp(data.updatedAt)
    && typeof data.updatedBy === "string"
    && data.updatedBy.length > 0;
}

function isSafeCtaHref(value) {
  if (typeof value !== "string" || value.length > 300 || /\s/.test(value)) {
    return false;
  }
  if (/^#[A-Za-z0-9_-]{1,64}$/.test(value)) {
    return true;
  }

  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function normalizeSiteContent(data) {
  if (!data || !hasPublishedMetadata(data) || !data.content || typeof data.content !== "object" || Array.isArray(data.content)) {
    return {};
  }

  const content = {};
  for (const [field, maxLength] of Object.entries(siteContentFields)) {
    const value = data.content[field];
    if (typeof value === "string" && value.length <= maxLength) {
      content[field] = value;
    }
  }
  if (isSafeCtaHref(data.content.heroCtaHref)) {
    content.heroCtaHref = data.content.heroCtaHref;
  }
  return content;
}

function isPlanId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

function timestampDate(value) {
  if (!isTimestamp(value)) {
    return null;
  }
  return value.toDate();
}

function normalizeOffer(snapshot, now) {
  const data = snapshot.data();
  if (!data) {
    return null;
  }
  const startsAt = timestampDate(data.startsAt);
  const expiresAt = timestampDate(data.expiresAt);
  if (!hasPublishedMetadata(data)
    || typeof data.label !== "string"
    || data.label.length === 0
    || data.label.length > 80
    || typeof data.description !== "string"
    || data.description.length > 500
    || !startsAt
    || !expiresAt
    || expiresAt <= startsAt
    || !Array.isArray(data.eligiblePlanIds)
    || data.eligiblePlanIds.length > 12
    || !data.eligiblePlanIds.every(isPlanId)
    || typeof data.enabled !== "boolean"
    || !Number.isInteger(data.displayOrder)
    || data.displayOrder < 0
    || !data.enabled
    || startsAt > now
    || expiresAt <= now) {
    return null;
  }

  return {
    id: snapshot.id,
    label: data.label,
    description: data.description,
    eligiblePlanIds: [...data.eligiblePlanIds],
    displayOrder: data.displayOrder,
  };
}

function policyKeyFromId(id) {
  const normalizedId = id.toLowerCase().replace(/[^a-z]/g, "");
  if (["terms", "termsconditions", "termsandconditions"].includes(normalizedId)) {
    return "terms";
  }
  if (["privacy", "privacypolicy"].includes(normalizedId)) {
    return "privacy";
  }
  if (["community", "communityguidelines"].includes(normalizedId)) {
    return "community";
  }
  if (["refund", "refundpolicy"].includes(normalizedId)) {
    return "refund";
  }
  if (["support", "supportinformation"].includes(normalizedId)) {
    return "support";
  }
  return null;
}

function normalizePolicy(snapshot) {
  const data = snapshot.data();
  if (!data
    || !hasPublishedMetadata(data)
    || typeof data.title !== "string"
    || data.title.length === 0
    || data.title.length > 160
    || typeof data.introduction !== "string"
    || data.introduction.length > 2000
    || typeof data.body !== "string"
    || data.body.length === 0
    || data.body.length > 60000) {
    return null;
  }

  const key = policyKeyFromId(snapshot.id);
  if (!key
    || (key === "terms" && !hasPolicySectionHeadings(data.body))
    || (key === "support" && !isValidSupportEmail(data.body))) {
    return null;
  }

  return {
    key,
    title: data.title,
    introduction: data.introduction,
    body: data.body,
    version: data.version,
    publishedAt: data.publishedAt,
  };
}

export function normalizePublishedPolicies(documents) {
  const policies = {
    support: getPolicyEditorFallbacks().support,
  };
  documents
    .map(normalizePolicy)
    .filter(Boolean)
    .forEach((policy) => {
      policies[policy.key] = policy;
    });
  return policies;
}

export function subscribeToPublishedPolicies(onPolicies) {
  return onSnapshot(
    collection(db, "publishedPolicies"),
    (snapshot) => onPolicies(normalizePublishedPolicies(snapshot.docs)),
    (error) => {
      console.warn("Could not subscribe to published JUDO policies; keeping current site content.", {
        code: error?.code || "unknown",
        message: error?.message || "No error message was provided.",
      });
    },
  );
}

function normalizeSocialLink(snapshot) {
  const data = snapshot.data();
  if (typeof snapshot.id !== "string"
    || !/^[A-Za-z0-9_-]{1,128}$/.test(snapshot.id)
    || !hasPublishedMetadata(data)
    || typeof data.platformName !== "string"
    || !data.platformName.trim()
    || data.platformName.length > 80
    || typeof data.url !== "string"
    || data.url.length === 0
    || data.url.length > 2048
    || typeof data.enabled !== "boolean"
    || (data.iconKey !== undefined && !isSocialIconKey(data.iconKey))) {
    return null;
  }
  try {
    const url = new URL(data.url);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) {
      return null;
    }
  } catch {
    return null;
  }
  return {
    id: snapshot.id,
    platformName: data.platformName,
    url: data.url,
    enabled: data.enabled,
    ...(data.iconKey === undefined ? {} : { iconKey: data.iconKey }),
  };
}

export function normalizePublicSettings(data) {
  if (!data || !isTimestamp(data.updatedAt) || typeof data.updatedBy !== "string" || data.updatedBy.length === 0) {
    return null;
  }

  const settings = {};
  if (typeof data.bannerText === "string" && data.bannerText.length <= 500) {
    settings.bannerText = data.bannerText;
  }
  if (typeof data.contactEmail === "string" && data.contactEmail.length <= 254) {
    settings.contactEmail = data.contactEmail;
  }
  if (typeof data.instagramUrl === "string"
    && /^https:\/\/(www\.)?instagram\.com\/[^\s]*$/.test(data.instagramUrl)) {
    settings.instagramUrl = data.instagramUrl;
  }
  if (typeof data.tickerText === "string" && data.tickerText.length <= 80) {
    settings.tickerText = data.tickerText;
  }
  if (typeof data.tickerAnimationEnabled === "boolean") {
    settings.tickerAnimationEnabled = data.tickerAnimationEnabled;
  }
  return settings;
}

function normalizeSettings(snapshot) {
  return normalizePublicSettings(snapshot.data());
}

function normalizePublishedHowToPlay(data) {
  if (!data || !hasPublishedMetadata(data)) {
    return null;
  }
  return normalizeHowToPlayContent(data.content);
}

async function readPublishedDocument(path) {
  try {
    const snapshot = await getDoc(doc(db, path));
    return snapshot.exists() ? snapshot.data() : null;
  } catch (error) {
    console.warn(`Could not read published JUDO document ${path}; keeping the current site content.`, {
      code: error?.code || "unknown",
      message: error?.message || "No error message was provided.",
    });
    return null;
  }
}

async function readPublishedCollection(name) {
  try {
    const snapshot = await getDocs(collection(db, name));
    return { available: true, documents: snapshot.docs };
  } catch (error) {
    console.warn(`Could not read published JUDO collection ${name}; keeping the current site content.`, {
      code: error?.code || "unknown",
      message: error?.message || "No error message was provided.",
    });
    return { available: false, documents: [] };
  }
}

function compareDisplayOrder(first, second) {
  return first.displayOrder - second.displayOrder || first.id.localeCompare(second.id);
}

export async function loadPublicContent() {
  const [siteData, howToPlayData, offerRead, policyRead, settingsRead, socialRead, penaltyCardRead] = await Promise.all([
    readPublishedDocument("publishedSiteContent/home"),
    readPublishedDocument("publishedSiteContent/how-to-play"),
    readPublishedCollection("publishedOffers"),
    readPublishedCollection("publishedPolicies"),
    readPublishedCollection("publicSettings"),
    readPublishedCollection("publishedSocialLinks"),
    readPublishedCollection("publishedPenaltyCards"),
  ]);

  const offers = offerRead.available
    ? offerRead.documents.map((snapshot) => normalizeOffer(snapshot, new Date())).filter(Boolean).sort(compareDisplayOrder)
    : [];

  const policies = normalizePublishedPolicies(policyRead.available ? policyRead.documents : []);

  const settings = {};
  if (settingsRead.available) {
    [...settingsRead.documents]
      .sort((first, second) => first.id.localeCompare(second.id))
      .map(normalizeSettings)
      .filter(Boolean)
      .forEach((candidate) => {
        for (const field of ["bannerText", "contactEmail", "instagramUrl", "tickerAnimationEnabled", "tickerText"]) {
          if (settings[field] === undefined && candidate[field] !== undefined) {
            settings[field] = candidate[field];
          }
        }
      });
  }

  const validatedSocialLinks = socialRead.documents
    .map(normalizeSocialLink)
    .filter(Boolean);
  const instagramRecordCount = socialRead.documents
    .filter((snapshot) => isInstagramSocialLink(snapshot.data()))
    .length;
  const instagramRecords = validatedSocialLinks.filter(isInstagramSocialLink);
  const instagramConflict = instagramRecordCount > 1;
  const instagramManaged = instagramRecordCount === 1 && instagramRecords.length === 1;
  const socialLinks = validatedSocialLinks
    .filter((link) => link.enabled && (!isInstagramSocialLink(link) || !instagramConflict))
    .sort(compareSocialLinks);
  const penaltyCards = penaltyCardRead.available
    ? penaltyCardRead.documents
      .map(normalizePublishedPenaltyCard)
      .filter((card) => card?.active)
      .sort((first, second) => first.cardNumber - second.cardNumber || first.id.localeCompare(second.id))
    : [];

  return {
    siteContent: normalizeSiteContent(siteData),
    howToPlayContent: normalizePublishedHowToPlay(howToPlayData) || DEFAULT_HOW_TO_PLAY_CONTENT,
    penaltyCards,
    offers,
    policies,
    settings,
    socialLinks,
    socialLinksAvailable: socialRead.available,
    instagramManaged,
    instagramConflict,
  };
}
