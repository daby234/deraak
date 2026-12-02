import type { SocialPlatform, VerifiedAccountPublic } from "@/lib/social-verification";

/**
 * Read-only popular-handle reference catalog for account discovery.
 *
 * Presence here is NOT a live badge verification, proof of ownership, or a
 * guarantee that a handle hasn't changed. Never feed this list into the
 * trust/verification verdict engine. Profiles are platform URLs only.
 *
 * Selected worldwide-known accounts and major institutions; additions require
 * human review of the source platform. Sources include public owner listings
 * (e.g. nasa.gov/social-media/) and widely published public profiles.
 */
const entries: Array<[SocialPlatform, string, string]> = [
  // Instagram
  ["instagram", "instagram", "Instagram"],
  ["instagram", "cristiano", "Cristiano Ronaldo"],
  ["instagram", "leomessi", "Lionel Messi"],
  ["instagram", "selenagomez", "Selena Gomez"],
  ["instagram", "therock", "Dwayne Johnson"],
  ["instagram", "nike", "Nike"],
  ["instagram", "netflix", "Netflix"],
  ["instagram", "nasa", "NASA"],
  ["instagram", "nasajpl", "NASA Jet Propulsion Laboratory"],
  ["instagram", "nasawebb", "James Webb Space Telescope"],
  ["instagram", "natgeo", "National Geographic"],
  ["instagram", "taylorswift", "Taylor Swift"],
  ["instagram", "billieeilish", "Billie Eilish"],
  ["instagram", "beyonce", "Beyoncé"],
  ["instagram", "mrbeast", "MrBeast"],
  ["instagram", "adidas", "adidas"],
  ["instagram", "fcbarcelona", "FC Barcelona"],
  ["instagram", "realmadrid", "Real Madrid"],
  ["instagram", "nba", "NBA"],
  ["instagram", "spotify", "Spotify"],
  ["instagram", "google", "Google"],
  ["instagram", "microsoft", "Microsoft"],
  ["instagram", "youtube", "YouTube"],
  ["instagram", "championsleague", "UEFA Champions League"],
  ["instagram", "nasahubble", "NASA Hubble"],
  // X / Twitter
  ["twitter", "nasa", "NASA"],
  ["twitter", "nasajpl", "NASA JPL"],
  ["twitter", "nasawebb", "NASA Webb Telescope"],
  ["twitter", "nasaartemis", "NASA Artemis"],
  ["twitter", "cristiano", "Cristiano Ronaldo"],
  ["twitter", "elonmusk", "Elon Musk"],
  ["twitter", "google", "Google"],
  ["twitter", "microsoft", "Microsoft"],
  ["twitter", "netflix", "Netflix"],
  ["twitter", "spotify", "Spotify"],
  ["twitter", "youtube", "YouTube"],
  ["twitter", "mrbeast", "MrBeast"],
  ["twitter", "who", "World Health Organization"],
  ["twitter", "un", "United Nations"],
  ["twitter", "bbcworld", "BBC World News"],
  ["twitter", "nba", "NBA"],
  ["twitter", "fifacom", "FIFA"],
  ["twitter", "nasahubble", "NASA Hubble"],
  // TikTok
  ["tiktok", "nasa", "NASA"],
  ["tiktok", "tiktok", "TikTok"],
  ["tiktok", "charlidamelio", "Charli D’Amelio"],
  ["tiktok", "khaby.lame", "Khaby Lame"],
  ["tiktok", "mrbeast", "MrBeast"],
  ["tiktok", "netflix", "Netflix"],
  ["tiktok", "duolingo", "Duolingo"],
  ["tiktok", "nba", "NBA"],
  ["tiktok", "wwe", "WWE"],
  ["tiktok", "redbull", "Red Bull"],
  ["tiktok", "nfl", "NFL"],
  // YouTube
  ["youtube", "nasa", "NASA"],
  ["youtube", "nasajpl", "NASA JPL"],
  ["youtube", "nasawebbtelescope", "NASA Webb Telescope"],
  ["youtube", "mrbeast", "MrBeast"],
  ["youtube", "pewdiepie", "PewDiePie"],
  ["youtube", "youtube", "YouTube"],
  ["youtube", "netflix", "Netflix"],
  ["youtube", "nationalgeographic", "National Geographic"],
  ["youtube", "ted", "TED"],
  ["youtube", "markrober", "Mark Rober"],
  ["youtube", "veritasium", "Veritasium"],
  ["youtube", "mkbhd", "Marques Brownlee"],
  ["youtube", "kurzgesagt", "Kurzgesagt"],
  ["youtube", "nba", "NBA"],
  ["youtube", "wwe", "WWE"],
];

/** References only: do not label these as accounts verified by DERAAK. */
export const WORLD_ACCOUNT_DIRECTORY: VerifiedAccountPublic[] = entries.map(
  ([platform, username, displayName]) => ({
    platform,
    username,
    displayName,
    source: "دليل حسابات عالمية — مرجع غير موثق لحظياً",
    createdAt: "",
  })
);

export function mergeAccountDirectory(
  database: VerifiedAccountPublic[],
  references = WORLD_ACCOUNT_DIRECTORY
): VerifiedAccountPublic[] {
  const merged = new Map<string, VerifiedAccountPublic>();
  for (const item of references) {
    merged.set(`${item.platform}:${item.username.toLowerCase()}`, item);
  }
  // A real DB entry supersedes a broad reference, never the reverse.
  for (const item of database) {
    merged.set(`${item.platform}:${item.username.toLowerCase()}`, item);
  }
  return [...merged.values()].sort((a, b) =>
    a.platform.localeCompare(b.platform) || a.username.localeCompare(b.username)
  );
}
