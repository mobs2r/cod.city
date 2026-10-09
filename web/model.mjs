export const SOURCES = [
  { slug: "cod3", discId: "RCDE52", title: "CoD 3", roles: ["research"] },
  { slug: "waw", discId: "RVYE52", title: "CoD: World at War", roles: ["multiplayer", "coop"] },
  { slug: "mwr", discId: "RJAE52", title: "CoD: Modern Warfare — Reflex", roles: ["multiplayer"] },
  { slug: "bo", discId: "SC7E52", title: "CoD: Black Ops", roles: ["multiplayer", "zombies"] },
  { slug: "mw3", discId: "SM8E52", title: "CoD: Modern Warfare 3", roles: ["multiplayer", "survival"] },
];

export const MODES = [
  {
    id: "multiplayer",
    nav: "MULTiPLAYER",
    overline: "COMPETITIVE",
    title: "MULTiPLAYER",
    description: "One shared CoD armory and map rotation, with wonder weapons included. Browser gameplay is in development; online matches are not available yet.",
    playlist: "CORE ROTATION",
    detail: "PUBLIC MATCH · MIXED ERA",
    capacity: "1–10 PLAYERS",
    tone: "green",
  },
  {
    id: "zombies",
    nav: "ZOMBiES",
    overline: "COOPERATIVE",
    title: "ZOMBiES",
    description: "Faithful classic Zombies, original maps and a mixed-era Mystery Box. Kino is the first target; browser gameplay and eight-player co-op are not available yet.",
    playlist: "ENDLESS",
    detail: "ROUND-BASED · CLASSIC RULES",
    capacity: "1–8 PLAYERS",
    maxPlayers: 8,
    tone: "amber",
  },
  {
    id: "survival",
    nav: "SURViVAL",
    overline: "SPECIAL OPERATIONS",
    title: "SURViVAL",
    description: "Original Survival maps, enemy waves and buy terminals using the shared armory. Gameplay and eight-player co-op are still in development.",
    playlist: "STANDARD SURVIVAL",
    detail: "WAVE-BASED · OFFLINE PROFILE",
    capacity: "1–8 PLAYERS",
    maxPlayers: 8,
    tone: "steel",
  },
  {
    id: "coop",
    nav: "CAMPAiGN",
    overline: "EXPERIMENTAL",
    title: "CAMPAiGN",
    description: "Co-op campaigns across all five source games, with mission triggers, checkpoints and squad logic adapted for up to eight players. No campaign mission is playable yet.",
    playlist: "SQUADMATE",
    detail: "ALL FIVE CAMPAIGNS · IN DEVELOPMENT",
    capacity: "1–8 PLAYERS",
    maxPlayers: 8,
    tone: "red",
  },
];

export function sourceByDiscId(id) {
  return SOURCES.find((source) => source.discId === id) ?? null;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(Number(bytes)) || Number(bytes) < 0) return "—";
  const value = Number(bytes);
  const units = ["B", "KB", "MB", "GB", "TB"];
  if (value === 0) return "0 B";
  const power = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${(value / 1024 ** power).toFixed(power > 1 ? 2 : 0)} ${units[power]}`;
}

export function summarizeManifest(manifest) {
  const archives = Array.isArray(manifest?.archives) ? manifest.archives : [];
  const discs = archives.filter((item) => item.kind === "disc" && item.status === "verified-header");
  const updates = archives.filter((item) => item.kind === "update" && item.status === "associated-by-package-name");
  return {
    discs: discs.length,
    updates: updates.length,
    bytes: archives.reduce((sum, item) => sum + Number(item.payloadBytes || 0), 0),
    ready: discs.length === 5 && updates.length === 2,
  };
}

export function parseRvzPrefix(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 184) return null;
  const ascii = (offset, length) => new TextDecoder("ascii").decode(bytes.slice(offset, offset + length));
  if (ascii(0, 3) !== "RVZ") return null;
  const discId = ascii(0x58, 6);
  const rawTitle = ascii(0x78, 64);
  const title = rawTitle.split("\0", 1)[0].trim();
  return { discId, title, source: sourceByDiscId(discId) };
}
