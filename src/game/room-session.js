const ROOM_SESSION_KEY = "judo.online.room.v1";
const ROOM_SESSION_VERSION = 2;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 20;
let activeRoomSession = null;

try {
  window.localStorage.removeItem(ROOM_SESSION_KEY);
} catch (error) {
  console.error("Could not clear a previously saved JUDO Online room session.", error);
}

function generateRoomId() {
  const cryptoApi = window.crypto;
  if (!cryptoApi) {
    throw new Error("Secure random generation is not available.");
  }

  if (typeof cryptoApi.randomUUID === "function") {
    return `JUDO-${cryptoApi.randomUUID().toUpperCase()}`;
  }

  if (typeof cryptoApi.getRandomValues !== "function") {
    throw new Error("Secure random generation is not available.");
  }

  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  const id = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `JUDO-${id.toUpperCase()}`;
}

export function validatePlayerNames(playerNames) {
  if (!Array.isArray(playerNames) || playerNames.length < MIN_PLAYERS || playerNames.length > MAX_PLAYERS) {
    return {
      valid: false,
      names: [],
      invalidIndices: [],
      message: "Choose between 2 and 20 players.",
    };
  }

  const names = playerNames.map((name) => (typeof name === "string" ? name.trim() : ""));
  const invalidIndices = new Set();
  const firstIndexByName = new Map();

  names.forEach((name, index) => {
    if (!name) {
      invalidIndices.add(index);
      return;
    }

    const normalizedName = name.toLowerCase();
    const firstIndex = firstIndexByName.get(normalizedName);
    if (firstIndex !== undefined) {
      invalidIndices.add(firstIndex);
      invalidIndices.add(index);
      return;
    }

    firstIndexByName.set(normalizedName, index);
  });

  if (invalidIndices.size > 0) {
    return {
      valid: false,
      names,
      invalidIndices: [...invalidIndices],
      message: names.some((name) => !name)
        ? "Enter a name for every player."
        : "Player names must be unique.",
    };
  }

  return { valid: true, names, invalidIndices: [], message: "" };
}

export function createRoomSession(playerNames) {
  const validation = validatePlayerNames(playerNames);
  if (!validation.valid) {
    return { ok: false, kind: "invalid", ...validation };
  }

  let roomId;
  try {
    roomId = generateRoomId();
  } catch (error) {
    console.error("Could not generate a unique JUDO room ID.", error);
    return {
      ok: false,
      kind: "id",
      message: "This browser could not generate a room ID. Please try again.",
    };
  }

  const session = {
    version: ROOM_SESSION_VERSION,
    roomId,
    createdAt: new Date().toISOString(),
    playerCount: validation.names.length,
    players: validation.names,
  };

  activeRoomSession = session;
  return { ok: true, session };
}

export function clearRoomSession() {
  activeRoomSession = null;
}

export function readRoomSession() {
  if (activeRoomSession === null) {
    return { kind: "empty", session: null };
  }

  const savedSession = activeRoomSession;
  if (
    !savedSession
    || savedSession.version !== ROOM_SESSION_VERSION
    || typeof savedSession.roomId !== "string"
    || !savedSession.roomId.startsWith("JUDO-")
    || savedSession.playerCount !== savedSession.players?.length
  ) {
    console.warn("Ignoring an invalid saved JUDO Online room session.");
    return { kind: "invalid", session: null };
  }

  const validation = validatePlayerNames(savedSession.players);
  if (!validation.valid) {
    console.warn("Ignoring an invalid saved JUDO Online room session.");
    return { kind: "invalid", session: null };
  }

  return {
    kind: "active",
    session: {
      version: ROOM_SESSION_VERSION,
      roomId: savedSession.roomId,
      createdAt: typeof savedSession.createdAt === "string" ? savedSession.createdAt : "",
      playerCount: validation.names.length,
      players: validation.names,
    },
  };
}
