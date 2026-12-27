/**
 * Euthopiar Catalogs v2 helpers (pure, zero-dependency, Node 24 ESM).
 *
 * Keeps v1 static bundles 100% backwards-compatible while enabling:
 *  - TMDB genre_ids -> genre name mapping (eliminates blank genres without extra API calls)
 *  - Incremental enrichment cache with tiered TTLs + 30-day pruning (persisted via actions/cache)
 *  - Compact v2 shard encoding for lazy provider & pagination bundles
 *  - Regional streaming provider matrix mirroring StreamingProvider.kt exactly
 */

export const TMDB_IMAGE_BASES = {
  poster: "https://image.tmdb.org/t/p/w780",
  backdrop: "https://image.tmdb.org/t/p/w1280",
  logo: "https://image.tmdb.org/t/p/w500",
};

export const MOVIE_GENRE_NAMES = {
  28: "Action",
  12: "Adventure",
  16: "Animation",
  35: "Comedy",
  80: "Crime",
  99: "Documentary",
  18: "Drama",
  10751: "Family",
  14: "Fantasy",
  36: "History",
  27: "Horror",
  10402: "Music",
  9648: "Mystery",
  10749: "Romance",
  878: "Science Fiction",
  10770: "TV Movie",
  53: "Thriller",
  10752: "War",
  37: "Western",
};

export const TV_GENRE_NAMES = {
  10759: "Action & Adventure",
  16: "Animation",
  35: "Comedy",
  80: "Crime",
  99: "Documentary",
  18: "Drama",
  10751: "Family",
  10762: "Kids",
  9648: "Mystery",
  10763: "News",
  10764: "Reality",
  10765: "Sci-Fi & Fantasy",
  10766: "Soap",
  10767: "Talk",
  10768: "War & Politics",
  37: "Western",
};

export const CACHE_VERSION = 1;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MOVIE_DETAIL_TTL_MS = 7 * DAY_MS;
export const TV_DETAIL_TTL_MS = 3 * DAY_MS;
export const LOGO_CACHE_TTL_MS = 14 * DAY_MS;
export const CACHE_PRUNE_MS = 30 * DAY_MS;

export const PAGED_PROVIDER_REGIONS = ["IN", "US", "GB"];
export const MAX_V2_PAGES = 5;

const PARAMOUNT_SUPPORTED_CODES = new Set([
  "US", "GB", "CA", "AU", "MX", "BR", "DE", "FR", "IT",
]);

/**
 * Exact mirror of `StreamingProvider.kt` (excluding ALL).
 */
export const STREAMING_PROVIDERS = [
  { id: "netflix", displayName: "Netflix", defaultProviderIds: "8", regionMode: "GLOBAL" },
  { id: "prime", displayName: "Prime Video", defaultProviderIds: "9", indiaProviderIds: "119", regionMode: "GLOBAL" },
  { id: "jiohotstar", displayName: "JioHotstar", defaultProviderIds: "2336", regionMode: "INDIA_ONLY" },
  { id: "disney", displayName: "Disney+", defaultProviderIds: "337", regionMode: "NON_INDIA" },
  { id: "hbomax", displayName: "HBO Max", defaultProviderIds: "1899", regionMode: "NON_INDIA" },
  { id: "appletv", displayName: "Apple TV+", defaultProviderIds: "350", regionMode: "GLOBAL" },
  { id: "crunchyroll", displayName: "Crunchyroll", defaultProviderIds: "283", regionMode: "GLOBAL" },
  { id: "hulu", displayName: "Hulu", defaultProviderIds: "15", regionMode: "US_ONLY" },
  { id: "paramount", displayName: "Paramount+", defaultProviderIds: "2303|531|2616", regionMode: "PARAMOUNT_REGIONS" },
  { id: "peacock", displayName: "Peacock", defaultProviderIds: "386", regionMode: "US_ONLY" },
  { id: "zee5", displayName: "ZEE5", defaultProviderIds: "232", regionMode: "INDIA_ONLY" },
  { id: "sonyliv", displayName: "SonyLIV", defaultProviderIds: "237|2792", regionMode: "INDIA_ONLY" },
  { id: "mubi", displayName: "MUBI", defaultProviderIds: "11", regionMode: "GLOBAL" },
];

export const WATCH_REGIONS = [
  "IN", "US", "GB", "KR", "JP", "MX", "BR", "ES", "FR", "DE", "IT", "SE", "TR", "EG", "CN", "TH", "ID",
];

export function isProviderAvailableInRegion(provider, watchRegion) {
  const code = String(watchRegion || "").toUpperCase();
  switch (provider.regionMode) {
    case "GLOBAL":
      return true;
    case "INDIA_ONLY":
      return code === "IN";
    case "NON_INDIA":
      return code !== "IN";
    case "US_ONLY":
      return code === "US";
    case "PARAMOUNT_REGIONS":
      return PARAMOUNT_SUPPORTED_CODES.has(code);
    default:
      return false;
  }
}

export function providersForRegion(watchRegion) {
  const code = String(watchRegion || "").toUpperCase();
  const order = code === "IN"
    ? ["netflix", "prime", "jiohotstar", "sonyliv", "zee5", "appletv", "crunchyroll", "mubi"]
    : ["netflix", "prime", "disney", "hbomax", "appletv", "crunchyroll", "hulu", "paramount", "peacock", "mubi"];
  const byId = new Map(STREAMING_PROVIDERS.map((p) => [p.id, p]));
  return order
    .map((id) => byId.get(id))
    .filter((p) => p && isProviderAvailableInRegion(p, code));
}

export function tmdbProviderIdsFor(provider, watchRegion) {
  if (String(watchRegion || "").toUpperCase() === "IN" && provider.indiaProviderIds) {
    return provider.indiaProviderIds;
  }
  return provider.defaultProviderIds;
}

export function slugifyRail(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64) || "rail";
}

export function mapGenreIdsToNames(genreIds, isTv = false) {
  if (!Array.isArray(genreIds) || genreIds.length === 0) return [];
  const table = isTv ? TV_GENRE_NAMES : MOVIE_GENRE_NAMES;
  const out = [];
  const seen = new Set();
  for (const id of genreIds) {
    const name = table[id] || MOVIE_GENRE_NAMES[id] || TV_GENRE_NAMES[id];
    if (name && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}

export function extractOriginCountries(obj) {
  const raw = Array.isArray(obj?.origin_country) && obj.origin_country.length > 0
    ? obj.origin_country
    : Array.isArray(obj?.production_countries)
      ? obj.production_countries.map((c) => c?.iso_3166_1)
      : [];
  const out = [];
  const seen = new Set();
  for (const entry of raw) {
    const code = typeof entry === "string" ? entry.trim().toUpperCase() : "";
    if (/^[A-Z]{2}$/.test(code) && !seen.has(code)) {
      seen.add(code);
      out.push(code);
    }
  }
  return out;
}

export function normalizeLangCode(value) {
  const code = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[a-z]{2,3}$/.test(code) ? code : null;
}

export function buildProviderRowSpecs(provider, watchRegion, junkTvGenres) {
  const ids = tmdbProviderIdsFor(provider, watchRegion);
  const encodedIds = ids.replace(/\|/g, "%7C");
  const common = `with_watch_providers=${encodedIds}&watch_region=${watchRegion}&with_watch_monetization_types=flatrate`;
  const name = provider.displayName;
  const eyebrow = name.toUpperCase();
  return [
    {
      slug: "trending_movies",
      title: `Trending Movies on ${name}`,
      eyebrow,
      subtitle: "Popular films streaming now",
      path: `/discover/movie?${common}&sort_by=popularity.desc`,
      forceItemType: "MOVIE",
      enforceEpisodeCap: false,
    },
    {
      slug: "popular_series",
      title: `Popular Series on ${name}`,
      eyebrow,
      subtitle: "Top shows to binge right now",
      path: `/discover/tv?${common}&without_genres=${junkTvGenres}&sort_by=popularity.desc`,
      forceItemType: "TV_SERIES",
      enforceEpisodeCap: true,
    },
    {
      slug: "top_rated",
      title: `Top Rated on ${name}`,
      eyebrow: "TOP RATED",
      subtitle: "Highest rated movies",
      path: `/discover/movie?${common}&vote_count.gte=120&sort_by=vote_average.desc`,
      forceItemType: "MOVIE",
      enforceEpisodeCap: false,
    },
    {
      slug: "action_thrillers",
      title: `Action & Thrillers on ${name}`,
      eyebrow: "ACTION",
      subtitle: "High-energy movies & suspense",
      path: `/discover/movie?${common}&with_genres=28%7C53&sort_by=popularity.desc`,
      forceItemType: "MOVIE",
      enforceEpisodeCap: false,
    },
    {
      slug: "scifi_fantasy",
      title: `Sci-Fi & Fantasy on ${name}`,
      eyebrow: "SCI-FI",
      subtitle: "Worlds beyond imagination",
      path: `/discover/movie?${common}&with_genres=878%7C14&sort_by=popularity.desc`,
      forceItemType: "MOVIE",
      enforceEpisodeCap: false,
    },
    {
      slug: "crime_mystery_tv",
      title: `Crime & Mystery TV on ${name}`,
      eyebrow: "SERIES",
      subtitle: "Detective & suspense series",
      path: `/discover/tv?${common}&with_genres=80%7C9648&without_genres=${junkTvGenres}&sort_by=popularity.desc`,
      forceItemType: "TV_SERIES",
      enforceEpisodeCap: true,
    },
  ];
}

function stripPrefix(url, prefix) {
  if (typeof url !== "string" || !url) return null;
  return url.startsWith(prefix) ? url.slice(prefix.length) : url;
}

/**
 * Encodes an item into the compact v2 shard schema (omits nulls, empties, and fake poster backdrops).
 */
export function encodeCompactV2Item(item) {
  const out = {
    id: String(item.id),
    t: item.title,
    ty: item.type === "ANIME" ? "A" : (item.type === "TV_SERIES" ? "T" : "M"),
  };
  const poster = stripPrefix(item.posterUrl, TMDB_IMAGE_BASES.poster);
  if (poster) out.p = poster;

  // Omit fake backdrops where v1 fell back to the portrait poster URL
  if (item.backdropUrl && item.backdropUrl !== item.posterUrl) {
    const backdrop = stripPrefix(item.backdropUrl, TMDB_IMAGE_BASES.backdrop);
    if (backdrop) out.b = backdrop;
  }
  if (typeof item.year === "number" && item.year > 0) out.y = item.year;
  if (item.rating != null && item.rating !== "") {
    const r = Number(item.rating);
    if (Number.isFinite(r) && r > 0) out.r = Math.round(r * 10) / 10;
  }
  if (typeof item.voteCount === "number" && item.voteCount > 0) out.vc = Math.round(item.voteCount);
  if (item.releaseDate) out.rd = item.releaseDate;
  if (item.releaseStatus === "UPCOMING") out.rs = "U";
  else if (item.releaseStatus === "IN_CINEMAS") out.rs = "C";
  if (typeof item.episodeCount === "number" && item.episodeCount > 0) out.ep = Math.round(item.episodeCount);
  if (Array.isArray(item.genres) && item.genres.length > 0) out.g = item.genres;
  if (item.originalLanguage) out.lang = item.originalLanguage;
  if (Array.isArray(item.originCountry) && item.originCountry.length > 0) out.oc = item.originCountry;
  if (item.logoUrl) {
    out.l = stripPrefix(item.logoUrl, TMDB_IMAGE_BASES.logo);
  }
  if (item.contentRating) out.cr = item.contentRating;
  if (item.rottenTomatoesRating) out.rt = item.rottenTomatoesRating;
  return out;
}

/**
 * Checks if a cached enrichment entry satisfies the caller's freshness & logo requirements.
 */
export function isCacheEntryFresh(entry, { isTv, includeLogos, nowMs }) {
  if (!entry || typeof entry !== "object" || !entry.data) return false;
  const age = nowMs - (entry.fetchedAtMs || 0);
  const detailTtl = isTv ? TV_DETAIL_TTL_MS : MOVIE_DETAIL_TTL_MS;
  if (age < 0 || age >= detailTtl) return false;
  if (includeLogos) {
    if (!entry.hasLogos) return false;
    const logoAge = nowMs - (entry.logoFetchedAtMs ?? entry.fetchedAtMs ?? 0);
    if (logoAge < 0 || logoAge >= LOGO_CACHE_TTL_MS) return false;
  }
  return true;
}

/**
 * Removes cache entries older than `CACHE_PRUNE_MS` (default 30d) to keep actions/cache lean.
 */
export function pruneEnrichmentCache(entriesObj, nowMs = Date.now()) {
  const out = {};
  if (!entriesObj || typeof entriesObj !== "object") return out;
  for (const [key, entry] of Object.entries(entriesObj)) {
    if (!entry || typeof entry !== "object" || !entry.data) continue;
    const lastSeen = entry.lastSeenMs ?? entry.fetchedAtMs ?? 0;
    if (nowMs - lastSeen < CACHE_PRUNE_MS) {
      out[key] = entry;
    }
  }
  return out;
}

/**
 * Builds `imdb_to_tmdb.json` mapping (`tt...` -> `m:<id>` or `t:<id>`) from current + cached entries.
 */
export function buildImdbToTmdbMap(enrichmentMap, cachedEntries = {}) {
  const pairs = new Map();
  const ingest = (key, data) => {
    const imdbId = data?.imdbId;
    if (typeof imdbId !== "string" || !/^tt\d+$/.test(imdbId)) return;
    if (key.startsWith("movie:")) {
      pairs.set(imdbId, `m:${key.slice(6)}`);
    } else if (key.startsWith("tv:")) {
      pairs.set(imdbId, `t:${key.slice(3)}`);
    }
  };
  for (const [key, entry] of Object.entries(cachedEntries || {})) {
    ingest(key, entry?.data);
  }
  if (enrichmentMap instanceof Map) {
    for (const [key, data] of enrichmentMap.entries()) {
      ingest(key, data);
    }
  }
  const sorted = {};
  for (const imdbId of Array.from(pairs.keys()).sort()) {
    sorted[imdbId] = pairs.get(imdbId);
  }
  return sorted;
}

/**
 * Splits a flat item array into `{ pageSize, pages: { "1": [...], ... } }` with max `MAX_V2_PAGES` pages.
 */
export function paginateCompactItems(items, { pageSize = 20, maxPages = MAX_V2_PAGES } = {}) {
  const pages = {};
  const totalItems = Math.min(items.length, pageSize * maxPages);
  let maxPage = 0;
  for (let p = 1; p <= maxPages; p++) {
    const start = (p - 1) * pageSize;
    if (start >= totalItems) break;
    const slice = items.slice(start, Math.min(start + pageSize, totalItems));
    if (slice.length === 0) break;
    pages[String(p)] = slice.map(encodeCompactV2Item);
    maxPage = p;
  }
  return { maxPage, totalItems, pages };
}
