import { access, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CACHE_VERSION,
  LOGO_CACHE_TTL_MS,
  MAX_V2_PAGES,
  PAGED_PROVIDER_REGIONS,
  TMDB_IMAGE_BASES,
  WATCH_REGIONS,
  buildImdbToTmdbMap,
  buildProviderRowSpecs,
  encodeCompactV2Item,
  extractOriginCountries,
  isCacheEntryFresh,
  mapGenreIdsToNames,
  normalizeLangCode,
  paginateCompactItems,
  providersForRegion,
  pruneEnrichmentCache,
  slugifyRail,
} from "./catalog_v2.mjs";

const TMDB_API_KEY = (process.env.TMDB_API_KEY || "").trim();
const VAULT_BASE_URL = "https://euthopiar-vault.sehgalvansh716.workers.dev/3";
const TMDB_BASE_URL = TMDB_API_KEY ? "https://api.themoviedb.org/3" : VAULT_BASE_URL;
const DEFAULT_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const OTT_NETWORK_IDS = "213|1024|3919|2739|3422|2590|4768|2162|3698|2235|3144|2420|2552";

// TMDB TV genre IDs
const SOAP_GENRE_ID = 10766;
const NEWS_GENRE_ID = 10763;
const REALITY_GENRE_ID = 10764;
const TALK_GENRE_ID = 10767;
const KIDS_GENRE_ID = 10762;
const DOCUMENTARY_GENRE_ID = 99;

const JUNK_TV_GENRES = `${SOAP_GENRE_ID},${TALK_GENRE_ID},${NEWS_GENRE_ID},${REALITY_GENRE_ID}`;
const JUNK_TV_GENRE_SET = new Set([SOAP_GENRE_ID, TALK_GENRE_ID, NEWS_GENRE_ID, REALITY_GENRE_ID]);
const ANIME_EXCLUDE_GENRES = `${KIDS_GENRE_ID},${JUNK_TV_GENRES}`;
const ANIME_EXCLUDE_GENRE_SET = new Set([KIDS_GENRE_ID, SOAP_GENRE_ID, TALK_GENRE_ID, NEWS_GENRE_ID, REALITY_GENRE_ID]);
const SCRIPTED_TOP_RATED_EXCLUDE_GENRES = `${JUNK_TV_GENRES},${KIDS_GENRE_ID},${DOCUMENTARY_GENRE_ID}`;

const MAX_SERIES_EPISODES = 100;
const TARGET_ROW_ITEMS = 20;
const MIN_ROW_ITEMS = 8;
const MIN_BACKFILL_ITEMS = 16;
const CONCURRENCY_LIMIT = 12;
const TMDB_MIN_INTERVAL_MS = 38; // ~26 req/s soft ceiling to stay comfortably below TMDB 429 bursts
const ENRICHMENT_CACHE_REL_PATH = path.join(".cache", "enrichment-cache.json");

const KNOWN_SOAP_TITLES = [
  "anupamaa", "balika vadhu", "kyunki saas", "kasauti", "yeh rishta",
  "kundali bhagya", "kumkum bhagya", "bhabiji ghar", "taarak mehta",
  "c.i.d.", "cid", "crime patrol", "savdhaan india", "naagin",
  "ghum hai kisikey", "imlie", "karthika deepam", "sembaruthi", "roja",
  "ishqbaaaz", "jodha akbar", "jodha & akbar", "pavitra rishta", "jhanak",
  "qubool hai", "sasural simar", "diya aur baati", "saath nibhaana",
  "mann kee awaaz", "uttaran", "choti sarrdaarni", "udaariyaan",
  "balveer", "pushpa impossible", "mangal lakshmi", "radhakrishn",
  "sreemoyee", "kapil sharma", "mtv roadies", "bigg boss", "khatron ke khiladi"
];

const KNOWN_NON_SCRIPTED_OR_STRIP_TITLES = [
  "tagesschau", "tonight show", "watch what happens live", "the daily show",
  "running man", "good mythical morning", "late night with", "late show with",
  "jimmy kimmel live", "the view", "jeopardy!", "wheel of fortune",
  "days of our lives", "general hospital", "the young and the restless",
  "the bold and the beautiful", "coronation street", "eastenders", "emmerdale",
  "hollyoaks", "neighbours", "home and away", "beni affet", "güldür güldür",
  "doraemon", "chibi maruko", "ninja boy rantaro", "sazae-san", "anpanman",
  "crayon shin-chan", "nintama rantarou", "ojarumaru", "duel masters",
  "pokémon", "pokemon", "detective conan"
];

const REGION_PRESETS = [
  { id: "global", regionCode: null, originalLanguages: null, originCountries: null, cleanName: "Global", isIndianRegion: false, tier: "major" },
  { id: "india_all", regionCode: "IN", originalLanguages: "hi|te|ta|ml|kn|bn|mr|pa", originCountries: null, cleanName: "Pan-India", isIndianRegion: true, tier: "medium" },
  { id: "south_india_all", regionCode: "IN", originalLanguages: "te|ta|ml|kn", originCountries: null, cleanName: "South India", isIndianRegion: true, tier: "regional" },
  { id: "south_india_te", regionCode: "IN", originalLanguages: "te", originCountries: null, cleanName: "Telugu", isIndianRegion: true, tier: "small" },
  { id: "south_india_ta", regionCode: "IN", originalLanguages: "ta", originCountries: null, cleanName: "Tamil", isIndianRegion: true, tier: "small" },
  { id: "south_india_ml", regionCode: "IN", originalLanguages: "ml", originCountries: null, cleanName: "Malayalam", isIndianRegion: true, tier: "small" },
  { id: "south_india_kn", regionCode: "IN", originalLanguages: "kn", originCountries: null, cleanName: "Kannada", isIndianRegion: true, tier: "small" },
  { id: "north_india_hi", regionCode: "IN", originalLanguages: "hi|pa", originCountries: null, cleanName: "North India", isIndianRegion: true, tier: "regional" },
  { id: "us", regionCode: "US", originalLanguages: "en", originCountries: "US", cleanName: "United States", isIndianRegion: false, tier: "major" },
  { id: "gb", regionCode: "GB", originalLanguages: "en", originCountries: "GB", cleanName: "United Kingdom", isIndianRegion: false, tier: "major" },
  { id: "kr", regionCode: "KR", originalLanguages: "ko", originCountries: null, cleanName: "South Korea", isIndianRegion: false, tier: "medium" },
  { id: "jp", regionCode: "JP", originalLanguages: "ja", originCountries: null, cleanName: "Japan", isIndianRegion: false, tier: "medium" },
  { id: "es_latam", regionCode: "MX", originalLanguages: "es", originCountries: "MX|CO|AR|CL|PE", cleanName: "Latin America", isIndianRegion: false, tier: "medium" },
  { id: "br", regionCode: "BR", originalLanguages: "pt", originCountries: "BR", cleanName: "Brazil", isIndianRegion: false, tier: "medium" },
  { id: "es", regionCode: "ES", originalLanguages: "es", originCountries: "ES", cleanName: "Spain", isIndianRegion: false, tier: "medium" },
  { id: "fr", regionCode: "FR", originalLanguages: "fr", originCountries: null, cleanName: "France", isIndianRegion: false, tier: "medium" },
  { id: "de", regionCode: "DE", originalLanguages: "de", originCountries: null, cleanName: "Germany", isIndianRegion: false, tier: "medium" },
  { id: "it", regionCode: "IT", originalLanguages: "it", originCountries: null, cleanName: "Italy", isIndianRegion: false, tier: "medium" },
  { id: "nordic", regionCode: "SE", originalLanguages: "sv|no|da|fi", originCountries: null, cleanName: "Nordic", isIndianRegion: false, tier: "regional" },
  { id: "tr", regionCode: "TR", originalLanguages: "tr", originCountries: null, cleanName: "Turkey", isIndianRegion: false, tier: "regional" },
  { id: "ar", regionCode: "EG", originalLanguages: "ar", originCountries: null, cleanName: "Arabic", isIndianRegion: false, tier: "small" },
  { id: "zh", regionCode: "CN", originalLanguages: "zh|cn", originCountries: null, cleanName: "Chinese", isIndianRegion: false, tier: "medium" },
  { id: "th", regionCode: "TH", originalLanguages: "th", originCountries: null, cleanName: "Thailand", isIndianRegion: false, tier: "small" },
  { id: "id", regionCode: "ID", originalLanguages: "id", originCountries: null, cleanName: "Indonesia", isIndianRegion: false, tier: "small" }
];

function voteFloorsFor(preset) {
  switch (preset.tier) {
    case "major":
      return { topMovies: 2000, topSeries: 1000, popularMovies: 100, popularSeries: 80, trendingMovies: 20 };
    case "medium":
      return { topMovies: 150, topSeries: 80, popularMovies: 25, popularSeries: 20, trendingMovies: 8 };
    case "regional":
      return { topMovies: 40, topSeries: 20, popularMovies: 10, popularSeries: 8, trendingMovies: 3 };
    default:
      return { topMovies: 12, topSeries: 3, popularMovies: 5, popularSeries: 2, trendingMovies: 1 };
  }
}

function buildProgressiveRailDefinitions(tenYearsAgoStr, todayStr) {
  return [
    ["Action & Adventure", "/discover/movie?with_genres=28,12&sort_by=popularity.desc&vote_count.gte=50", 2],
    ["Sci-Fi Universes", "/discover/movie?with_genres=878&sort_by=popularity.desc&vote_count.gte=50", 2],
    ["Mind-Bending Thrillers", "/discover/movie?with_genres=53&sort_by=vote_average.desc&vote_count.gte=600", 2],
    ["Horror Nights", "/discover/movie?with_genres=27&sort_by=popularity.desc&vote_count.gte=50", 2],
    ["Comedy Hits", "/discover/movie?with_genres=35&sort_by=popularity.desc&vote_count.gte=50", 2],
    ["Animation Spotlight", "/discover/movie?with_genres=16&sort_by=popularity.desc&vote_count.gte=80", 2],
    ["Crime Mysteries", `/discover/tv?with_genres=80,9648&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=50&first_air_date.gte=${tenYearsAgoStr}&first_air_date.lte=${todayStr}`, 3],
    ["Epic Fantasy & Magic", "/discover/movie?with_genres=14&sort_by=popularity.desc&vote_count.gte=50", 1],
    ["Romantic Stories", "/discover/movie?with_genres=10749&sort_by=popularity.desc&vote_count.gte=50", 1],
    ["Documentaries", "/discover/movie?with_genres=99&sort_by=popularity.desc&vote_count.gte=40", 1],
    ["Korean Dramas & Cinema", `/discover/tv?with_original_language=ko&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=30`, 2],
    ["Anime Series", `/discover/tv?with_genres=16&with_original_language=ja&without_genres=${ANIME_EXCLUDE_GENRES}&sort_by=popularity.desc&vote_count.gte=120&vote_average.gte=7.0`, 2],
    ["Japanese Cinema", "/discover/movie?with_original_language=ja&sort_by=popularity.desc&vote_count.gte=50", 1],
    ["Bollywood & Indian Hits", "/discover/movie?with_original_language=hi&sort_by=popularity.desc&vote_count.gte=30", 1],
    ["Spanish Cinema", "/discover/movie?with_original_language=es&sort_by=popularity.desc&vote_count.gte=40", 1],
    ["French Cinema", "/discover/movie?with_original_language=fr&sort_by=popularity.desc&vote_count.gte=40", 1],
    ["Sci-Fi & Fantasy TV", `/discover/tv?with_genres=10765&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=80&first_air_date.gte=${tenYearsAgoStr}&first_air_date.lte=${todayStr}`, 3],
    ["Action & Adventure TV", `/discover/tv?with_genres=10759&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=80&first_air_date.gte=${tenYearsAgoStr}&first_air_date.lte=${todayStr}`, 3],
    ["Drama Series", `/discover/tv?with_genres=18&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=100&first_air_date.gte=${tenYearsAgoStr}&first_air_date.lte=${todayStr}`, 3],
    ["Comedy TV Series", `/discover/tv?with_genres=35&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=80&first_air_date.gte=${tenYearsAgoStr}&first_air_date.lte=${todayStr}`, 3],
    ["Family Movie Night", "/discover/movie?with_genres=10751&sort_by=popularity.desc&vote_count.gte=80", 1],
    ["War & Military", "/discover/movie?with_genres=10752&sort_by=popularity.desc&vote_count.gte=100", 1],
    ["Historical Epics", "/discover/movie?with_genres=36&sort_by=popularity.desc&vote_count.gte=100", 1],
    ["Musical & Dance", "/discover/movie?with_genres=10402&sort_by=popularity.desc&vote_count.gte=50", 1],
    ["Western Classics", "/discover/movie?with_genres=37&sort_by=popularity.desc&vote_count.gte=100", 1],
    ["Cyberpunk & Tech", "/discover/movie?with_keywords=4565|12190&sort_by=popularity.desc&vote_count.gte=50", 1],
    ["Superheroes & Comics", "/discover/movie?with_keywords=9715|180547&sort_by=popularity.desc&vote_count.gte=100", 1],
    ["Post-Apocalyptic Survival", "/discover/movie?with_keywords=4458|2853&sort_by=popularity.desc&vote_count.gte=80", 1],
    ["Space Exploration", "/discover/movie?with_keywords=9882|3804&sort_by=popularity.desc&vote_count.gte=80", 1],
    ["Heist & Con Artists", "/discover/movie?with_keywords=10051|9717&sort_by=popularity.desc&vote_count.gte=80", 1],
    ["Martial Arts Legends", "/discover/movie?with_keywords=780|9663&sort_by=popularity.desc&vote_count.gte=80", 1],
    ["Time Travel", "/discover/movie?with_keywords=4379&sort_by=popularity.desc&vote_count.gte=80", 1],
    ["Vampires & Werewolves", "/discover/movie?with_keywords=3133|12564&sort_by=popularity.desc&vote_count.gte=80", 1],
    ["Coming of Age", "/discover/movie?with_keywords=10683|207317&sort_by=popularity.desc&vote_count.gte=80", 1],
    ["A24 Indie Spotlight", "/discover/movie?with_companies=41077&sort_by=popularity.desc&vote_count.gte=50", 1],
    ["Critically Acclaimed", "/discover/movie?sort_by=vote_average.desc&vote_count.gte=3000&without_genres=99", 1],
    ["Blockbuster Legends", "/discover/movie?sort_by=revenue.desc&vote_count.gte=1000", 1],
    ["Hidden Gems", "/discover/movie?vote_average.gte=7.8&vote_count.gte=250&vote_count.lte=2000&without_genres=99&sort_by=popularity.desc", 1]
  ];
}

function buildAnimeFeeds(todayStr, fiveYearsAgoStr) {
  return [
    {
      title: "Trending Anime Series",
      path: `/discover/tv?with_genres=16&with_original_language=ja&without_genres=${ANIME_EXCLUDE_GENRES}&sort_by=popularity.desc&vote_count.gte=100&vote_average.gte=7.0&first_air_date.gte=${fiveYearsAgoStr}&first_air_date.lte=${todayStr}`,
      fallbackPath: `/discover/tv?with_genres=16&with_original_language=ja&without_genres=${ANIME_EXCLUDE_GENRES}&sort_by=popularity.desc&vote_count.gte=120`,
      eyebrow: "ANIME",
      subtitle: "Most popular anime series right now",
      forceItemType: "ANIME",
      enforceEpisodeCap: true,
      fetchTwoPages: true
    },
    {
      title: "Top Rated Anime Series",
      path: `/discover/tv?with_genres=16&with_original_language=ja&without_genres=${ANIME_EXCLUDE_GENRES}&sort_by=vote_average.desc&vote_count.gte=300`,
      eyebrow: "TOP RATED",
      subtitle: "Highest rated anime by viewers",
      forceItemType: "ANIME",
      enforceEpisodeCap: true,
      fetchTwoPages: true
    },
    {
      title: "Popular Anime Movies",
      path: `/discover/movie?with_genres=16&with_original_language=ja&without_genres=${KIDS_GENRE_ID}&sort_by=popularity.desc&vote_count.gte=200&vote_average.gte=7.0`,
      eyebrow: "ANIME FILMS",
      subtitle: "Trending Japanese animated feature films",
      forceItemType: "MOVIE",
      fetchTwoPages: true
    },
    {
      title: "Action & Shonen Anime",
      path: `/discover/tv?with_genres=16,10759&with_original_language=ja&without_genres=${ANIME_EXCLUDE_GENRES}&sort_by=popularity.desc&vote_count.gte=120&vote_average.gte=7.0`,
      eyebrow: "ACTION",
      subtitle: "High-energy battles & adventure",
      forceItemType: "ANIME",
      enforceEpisodeCap: true,
      fetchTwoPages: true
    },
    {
      title: "Fantasy & Sci-Fi Anime",
      path: `/discover/tv?with_genres=16,10765&with_original_language=ja&without_genres=${ANIME_EXCLUDE_GENRES}&sort_by=popularity.desc&vote_count.gte=100&vote_average.gte=7.0`,
      eyebrow: "FANTASY",
      subtitle: "Isekai, magic & futuristic worlds",
      forceItemType: "ANIME",
      enforceEpisodeCap: true,
      fetchTwoPages: true
    },
    {
      title: "Comedy & Slice of Life Anime",
      path: `/discover/tv?with_genres=16,35&with_original_language=ja&without_genres=${ANIME_EXCLUDE_GENRES}&sort_by=popularity.desc&vote_count.gte=80&vote_average.gte=7.0`,
      eyebrow: "COMEDY",
      subtitle: "Lighthearted laughs & everyday stories",
      forceItemType: "ANIME",
      enforceEpisodeCap: true,
      fetchTwoPages: true
    },
    {
      title: "Critically Acclaimed Anime Films",
      path: "/discover/movie?with_genres=16&with_original_language=ja&sort_by=vote_average.desc&vote_count.gte=500",
      eyebrow: "CLASSICS",
      subtitle: "Masterpieces of Japanese animation",
      forceItemType: "MOVIE",
      fetchTwoPages: true
    }
  ];
}

function deriveProgressiveEyebrow(title) {
  const lower = title.toLowerCase();
  if (lower.includes("action")) return "ACTION";
  if (lower.includes("sci-fi")) return "SCI-FI";
  if (lower.includes("thriller")) return "THRILLER";
  if (lower.includes("horror")) return "HORROR";
  if (lower.includes("comedy")) return "COMEDY";
  if (lower.includes("animation") || lower.includes("anime")) return "ANIMATION";
  if (lower.includes("crime")) return "CRIME";
  if (lower.includes("fantasy")) return "FANTASY";
  if (lower.includes("romantic")) return "ROMANCE";
  if (lower.includes("docu")) return "DOCUMENTARY";
  if (lower.includes("drama")) return "DRAMA";
  if (lower.includes("war")) return "WAR";
  if (lower.includes("western")) return "WESTERN";
  if (lower.includes("cyberpunk")) return "CYBERPUNK";
  if (lower.includes("superhero")) return "HEROES";
  if (lower.includes("critically") || lower.includes("acclaimed")) return "TOP RATED";
  if (lower.includes("hidden gems")) return "SPOTLIGHT";
  return "CURATED";
}

function buildRegionalCoreFeeds(preset, dates) {
  const { todayStr, eighteenMonthsAgoStr, twoYearsAgoStr, tenYearsAgoStr } = dates;
  const v = voteFloorsFor(preset);

  if (preset.id === "global") {
    return [
      {
        title: "Trending Today",
        path: "/trending/all/day?language=en-US",
        eyebrow: "SPOTLIGHT",
        subtitle: "Top trending titles today",
        enforceEpisodeCap: true,
        fetchPages: 2
      },
      {
        title: "Trending Movies",
        path: "/trending/movie/week?language=en-US",
        eyebrow: "MOVIES",
        subtitle: "Most popular movies this week",
        fetchPages: 2
      },
      {
        title: "Popular Movies",
        path: `/discover/movie?sort_by=popularity.desc&vote_count.gte=${v.popularMovies}&vote_average.gte=6.0&primary_release_date.lte=${todayStr}`,
        fallbackPath: "/movie/popular?language=en-US",
        eyebrow: "POPULAR",
        subtitle: "Global box office hits",
        fetchPages: 2
      },
      {
        title: "Popular TV Shows",
        path: `/discover/tv?without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=${v.popularSeries}&vote_average.gte=6.8&first_air_date.gte=${tenYearsAgoStr}&first_air_date.lte=${todayStr}`,
        fallbackPath: `/discover/tv?without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=100&first_air_date.lte=${todayStr}`,
        eyebrow: "SERIES",
        subtitle: "Top television & web series",
        enforceEpisodeCap: true,
        fetchPages: 3
      },
      {
        title: "Top Rated Movies",
        path: `/discover/movie?sort_by=vote_average.desc&vote_count.gte=3000&without_genres=${DOCUMENTARY_GENRE_ID}`,
        fallbackPath: `/discover/movie?sort_by=vote_average.desc&vote_count.gte=1500&without_genres=${DOCUMENTARY_GENRE_ID}`,
        eyebrow: "TOP RATED",
        subtitle: "Highest rated by audiences",
        fetchPages: 2
      },
      {
        title: "Binge-Worthy TV Series",
        path: "/trending/tv/week?language=en-US",
        fallbackPath: `/discover/tv?without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=120&vote_average.gte=7.0&first_air_date.gte=${twoYearsAgoStr}&first_air_date.lte=${todayStr}`,
        eyebrow: "BINGE",
        subtitle: "Trending series this week",
        enforceEpisodeCap: true,
        fetchPages: 2
      }
    ];
  }

  if (preset.id === "south_india_all") {
    const langs = "te|ta|ml|kn";
    return [
      { title: "Trending in South India", path: `/discover/movie?with_original_language=${langs}&region=IN&sort_by=popularity.desc&primary_release_date.gte=${eighteenMonthsAgoStr}&primary_release_date.lte=${todayStr}&vote_count.gte=5`, fallbackPath: `/discover/movie?with_original_language=${langs}&region=IN&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "SPOTLIGHT", subtitle: "Trending regional blockbusters", fetchTwoPages: true },
      { title: "Telugu Cinema", path: `/discover/movie?with_original_language=te&sort_by=popularity.desc&vote_count.gte=10&primary_release_date.lte=${todayStr}`, fallbackPath: `/discover/movie?with_original_language=te&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "TOLLYWOOD", subtitle: "Tollywood blockbusters & releases", fetchTwoPages: true },
      { title: "Tamil Cinema", path: `/discover/movie?with_original_language=ta&sort_by=popularity.desc&vote_count.gte=10&primary_release_date.lte=${todayStr}`, fallbackPath: `/discover/movie?with_original_language=ta&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "KOLLYWOOD", subtitle: "Kollywood celebrated cinema", fetchTwoPages: true },
      { title: "Malayalam Cinema", path: `/discover/movie?with_original_language=ml&sort_by=popularity.desc&vote_count.gte=10&primary_release_date.lte=${todayStr}`, fallbackPath: `/discover/movie?with_original_language=ml&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "MOLLYWOOD", subtitle: "Critically acclaimed Malayalam films", fetchTwoPages: true },
      { title: "Kannada Cinema", path: `/discover/movie?with_original_language=kn&sort_by=popularity.desc&vote_count.gte=5&primary_release_date.lte=${todayStr}`, fallbackPath: `/discover/movie?with_original_language=kn&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "SANDALWOOD", subtitle: "Sandalwood hits & mass cinema", fetchTwoPages: true },
      { title: "Popular South Indian Web Series", path: `/discover/tv?with_original_language=${langs}&with_networks=${OTT_NETWORK_IDS}&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc`, fallbackPath: `/discover/tv?with_original_language=${langs}&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc`, eyebrow: "WEB SERIES", subtitle: "Regional OTT originals & streaming series", enforceEpisodeCap: true, fetchTwoPages: true },
      { title: "Trending South Indian Series", path: `/discover/tv?with_original_language=${langs}&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&first_air_date.gte=${twoYearsAgoStr}&first_air_date.lte=${todayStr}`, fallbackPath: `/discover/tv?with_original_language=${langs}&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "TRENDING", subtitle: "Trending South Indian series right now", enforceEpisodeCap: true, fetchTwoPages: true },
      { title: "Top Rated South Indian Series", path: `/discover/tv?with_original_language=${langs}&without_genres=${SCRIPTED_TOP_RATED_EXCLUDE_GENRES}&sort_by=vote_average.desc&vote_count.gte=15`, fallbackPath: `/discover/tv?with_original_language=${langs}&without_genres=${JUNK_TV_GENRES}&sort_by=vote_average.desc&vote_count.gte=5`, eyebrow: "TOP RATED", subtitle: "Highest rated South Indian web & TV series", enforceEpisodeCap: true },
      { title: "South Indian Television Serials", path: `/discover/tv?with_original_language=${langs}&sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "TV SERIALS", subtitle: "Daily broadcast serials & television shows", isSerialRow: true },
      { title: "Top Rated South Indian Cinema", path: `/discover/movie?with_original_language=${langs}&without_genres=${DOCUMENTARY_GENRE_ID}&sort_by=vote_average.desc&vote_count.gte=40`, eyebrow: "TOP RATED", subtitle: "Highest rated South Indian movies" },
      { title: "South Indian Action Hits", path: `/discover/movie?with_original_language=${langs}&with_genres=28,12&sort_by=popularity.desc&vote_count.gte=10`, eyebrow: "ACTION", subtitle: "High-octane mass action" },
      { title: "South Indian Thrillers", path: `/discover/movie?with_original_language=${langs}&with_genres=53&sort_by=popularity.desc&vote_count.gte=10`, eyebrow: "THRILLER", subtitle: "Edge-of-the-seat suspense & crime" },
      { title: "South Indian Comedy Hits", path: `/discover/movie?with_original_language=${langs}&with_genres=35&sort_by=popularity.desc&vote_count.gte=10`, eyebrow: "COMEDY", subtitle: "Laugh-out-loud regional entertainers" },
      { title: "South Indian Romantic Stories", path: `/discover/movie?with_original_language=${langs}&with_genres=10749&sort_by=popularity.desc&vote_count.gte=10`, eyebrow: "ROMANCE", subtitle: "Heartwarming love & romance" },
      { title: "South Indian Family Entertainment", path: `/discover/movie?with_original_language=${langs}&with_genres=10751,18&sort_by=popularity.desc&vote_count.gte=10`, eyebrow: "FAMILY", subtitle: "Clean family drama & emotional stories" },
      { title: "South Indian Crime & Mystery", path: `/discover/tv?with_original_language=${langs}&with_genres=80,9648&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc`, eyebrow: "CRIME", subtitle: "Detective stories & investigations", enforceEpisodeCap: true },
      { title: "South Indian Sci-Fi & Fantasy", path: `/discover/movie?with_original_language=${langs}&with_genres=878,14&sort_by=popularity.desc`, eyebrow: "SCI-FI", subtitle: "Speculative fiction & visual spectacles" },
      { title: "South Indian Horror & Supernatural", path: `/discover/movie?with_original_language=${langs}&with_genres=27&sort_by=popularity.desc`, eyebrow: "HORROR", subtitle: "Spine-chilling thrillers & paranormal stories" }
    ];
  }

  if (preset.id === "india_all") {
    const langs = "hi|te|ta|ml|kn|bn|mr|pa";
    return [
      { title: "Trending in India", path: `/discover/movie?with_original_language=${langs}&region=IN&sort_by=popularity.desc&primary_release_date.gte=${eighteenMonthsAgoStr}&primary_release_date.lte=${todayStr}&vote_count.gte=10`, fallbackPath: `/discover/movie?with_original_language=${langs}&region=IN&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "SPOTLIGHT", subtitle: "Pan-India trending releases", fetchTwoPages: true },
      { title: "Bollywood Hits", path: `/discover/movie?with_original_language=hi&sort_by=popularity.desc&vote_count.gte=20&vote_average.gte=5.5&primary_release_date.lte=${todayStr}`, fallbackPath: `/discover/movie?with_original_language=hi&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "BOLLYWOOD", subtitle: "Bollywood & Hindi blockbusters", fetchTwoPages: true },
      { title: "Telugu Blockbusters", path: `/discover/movie?with_original_language=te&sort_by=popularity.desc&vote_count.gte=15&primary_release_date.lte=${todayStr}`, fallbackPath: `/discover/movie?with_original_language=te&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "TOLLYWOOD", subtitle: "Top Telugu cinema & action hits", fetchTwoPages: true },
      { title: "Tamil Cinema", path: `/discover/movie?with_original_language=ta&sort_by=popularity.desc&vote_count.gte=15&primary_release_date.lte=${todayStr}`, fallbackPath: `/discover/movie?with_original_language=ta&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "KOLLYWOOD", subtitle: "Kollywood blockbusters & stories", fetchTwoPages: true },
      { title: "Malayalam Cinema", path: `/discover/movie?with_original_language=ml&sort_by=popularity.desc&vote_count.gte=10&primary_release_date.lte=${todayStr}`, fallbackPath: `/discover/movie?with_original_language=ml&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "MOLLYWOOD", subtitle: "Critically acclaimed Malayalam cinema", fetchTwoPages: true },
      { title: "Kannada Cinema", path: `/discover/movie?with_original_language=kn&sort_by=popularity.desc&vote_count.gte=5&primary_release_date.lte=${todayStr}`, fallbackPath: `/discover/movie?with_original_language=kn&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "SANDALWOOD", subtitle: "Sandalwood hits & mass cinema", fetchTwoPages: true },
      { title: "Popular Indian Web Series", path: `/discover/tv?with_original_language=${langs}&with_networks=${OTT_NETWORK_IDS}&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=10`, fallbackPath: `/discover/tv?with_original_language=${langs}&with_networks=${OTT_NETWORK_IDS}&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc`, eyebrow: "WEB SERIES", subtitle: "Trending Indian OTT originals & web series", enforceEpisodeCap: true, fetchTwoPages: true },
      { title: "Trending Indian Web Series", path: `/discover/tv?with_original_language=${langs}&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&first_air_date.gte=${twoYearsAgoStr}&first_air_date.lte=${todayStr}&vote_count.gte=5`, fallbackPath: `/discover/tv?with_original_language=${langs}&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "TRENDING", subtitle: "Trending Indian web series right now", enforceEpisodeCap: true, fetchTwoPages: true },
      { title: "Top Rated Indian Series", path: `/discover/tv?with_original_language=${langs}&without_genres=${SCRIPTED_TOP_RATED_EXCLUDE_GENRES}&sort_by=vote_average.desc&vote_count.gte=30`, fallbackPath: `/discover/tv?with_original_language=${langs}&without_genres=${JUNK_TV_GENRES}&sort_by=vote_average.desc&vote_count.gte=10`, eyebrow: "TOP RATED", subtitle: "Highest rated Indian web & TV series", enforceEpisodeCap: true, fetchTwoPages: true },
      { title: "Indian Television Serials", path: `/discover/tv?with_original_language=${langs}&sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "TV SERIALS", subtitle: "Popular broadcast television serials & daily soaps", isSerialRow: true },
      { title: "Top Rated Indian Cinema", path: `/discover/movie?with_original_language=${langs}&without_genres=${DOCUMENTARY_GENRE_ID}&sort_by=vote_average.desc&vote_count.gte=80`, eyebrow: "TOP RATED", subtitle: "All-time highest rated Indian films" },
      { title: "Indian Action & Masala", path: `/discover/movie?with_original_language=${langs}&with_genres=28,12&sort_by=popularity.desc&vote_count.gte=15`, eyebrow: "ACTION", subtitle: "High energy action entertainers" },
      { title: "Indian Thrillers & Mysteries", path: `/discover/movie?with_original_language=${langs}&with_genres=53,80&sort_by=popularity.desc&vote_count.gte=15`, eyebrow: "THRILLER", subtitle: "Suspense & crime investigations" },
      { title: "Indian Comedy Hits", path: `/discover/movie?with_original_language=${langs}&with_genres=35&sort_by=popularity.desc&vote_count.gte=15`, eyebrow: "COMEDY", subtitle: "Popular comedy movies" },
      { title: "Indian Romantic Hits", path: `/discover/movie?with_original_language=${langs}&with_genres=10749&sort_by=popularity.desc&vote_count.gte=15`, eyebrow: "ROMANCE", subtitle: "Memorable love stories & romantic cinema" },
      { title: "Indian Family Drama", path: `/discover/movie?with_original_language=${langs}&with_genres=10751,18&sort_by=popularity.desc&vote_count.gte=15`, eyebrow: "DRAMA", subtitle: "Family sagas & emotional drama" },
      { title: "Indian Crime & Detective Series", path: `/discover/tv?with_original_language=${langs}&with_genres=80,9648&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc`, eyebrow: "CRIME", subtitle: "Dark crime sagas & investigative thrillers", enforceEpisodeCap: true },
      { title: "Indian Sci-Fi & Mythology", path: `/discover/movie?with_original_language=${langs}&with_genres=878,14&sort_by=popularity.desc`, eyebrow: "SCI-FI", subtitle: "Epic mythologies & speculative science fiction" }
    ];
  }

  const cleanName = preset.cleanName;
  const langParam = preset.originalLanguages ? `with_original_language=${preset.originalLanguages}&` : "";
  const originParam = preset.originCountries ? `with_origin_country=${preset.originCountries}&` : "";
  const filterParam = `${langParam}${originParam}`;
  const regionParam = preset.regionCode ? `region=${preset.regionCode}&` : "";

  const feeds = [
    {
      title: `Trending in ${cleanName}`,
      path: `/discover/movie?${filterParam}${regionParam}sort_by=popularity.desc&primary_release_date.gte=${eighteenMonthsAgoStr}&primary_release_date.lte=${todayStr}&vote_count.gte=${v.trendingMovies}`,
      fallbackPath: `/discover/movie?${filterParam}${regionParam}sort_by=popularity.desc&primary_release_date.lte=${todayStr}`,
      eyebrow: "SPOTLIGHT",
      subtitle: `Top trending ${cleanName} releases`,
      fetchTwoPages: true
    },
    {
      title: `Popular ${cleanName} Movies`,
      path: `/discover/movie?${filterParam}sort_by=popularity.desc&vote_count.gte=${v.popularMovies}&vote_average.gte=5.5&primary_release_date.lte=${todayStr}`,
      fallbackPath: `/discover/movie?${filterParam}sort_by=popularity.desc&primary_release_date.lte=${todayStr}`,
      eyebrow: "MOVIES",
      subtitle: `Most watched ${cleanName} films`,
      fetchTwoPages: true
    }
  ];

  if (preset.isIndianRegion) {
    feeds.push({
      title: `Popular ${cleanName} Web Series`,
      path: `/discover/tv?${filterParam}with_networks=${OTT_NETWORK_IDS}&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc`,
      fallbackPath: `/discover/tv?${filterParam}without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc`,
      eyebrow: "WEB SERIES",
      subtitle: `Top rated ${cleanName} OTT originals & web series`,
      enforceEpisodeCap: true,
      fetchTwoPages: true
    });
    feeds.push({
      title: `Trending ${cleanName} Series`,
      path: `/discover/tv?${filterParam}without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&first_air_date.gte=${twoYearsAgoStr}&first_air_date.lte=${todayStr}`,
      fallbackPath: `/discover/tv?${filterParam}without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&first_air_date.lte=${todayStr}`,
      eyebrow: "TRENDING",
      subtitle: `Trending ${cleanName} series right now`,
      enforceEpisodeCap: true,
      fetchTwoPages: true
    });
    feeds.push({
      title: `Top Rated ${cleanName} Series`,
      path: `/discover/tv?${filterParam}without_genres=${SCRIPTED_TOP_RATED_EXCLUDE_GENRES}&sort_by=vote_average.desc&vote_count.gte=${v.topSeries}`,
      fallbackPath: `/discover/tv?${filterParam}without_genres=${JUNK_TV_GENRES}&sort_by=vote_average.desc&vote_count.gte=1`,
      eyebrow: "TOP RATED",
      subtitle: `Highest rated ${cleanName} series`,
      enforceEpisodeCap: true
    });
    feeds.push({
      title: `${cleanName} Television Serials`,
      path: `/discover/tv?${filterParam}sort_by=popularity.desc&first_air_date.lte=${todayStr}`,
      eyebrow: "TV SERIALS",
      subtitle: "Daily broadcast serials & television shows",
      isSerialRow: true
    });
  } else {
    // Distinct queries: Trending = active recent releases (last 2 years); Popular = modern streaming/prestige era (last 10 years, avoids 150-300ep vintage soaps & procedurals)
    feeds.push({
      title: `Trending ${cleanName} Series`,
      path: `/discover/tv?${filterParam}without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&first_air_date.gte=${twoYearsAgoStr}&first_air_date.lte=${todayStr}&vote_count.gte=${Math.max(2, Math.floor(v.popularSeries / 4))}`,
      fallbackPath: `/discover/tv?${filterParam}without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&first_air_date.lte=${todayStr}`,
      eyebrow: "TRENDING",
      subtitle: `Trending ${cleanName} series right now`,
      enforceEpisodeCap: true,
      fetchPages: 2
    });
    feeds.push({
      title: `Popular ${cleanName} Series`,
      path: `/discover/tv?${filterParam}without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=${v.popularSeries}&vote_average.gte=6.4&first_air_date.gte=${tenYearsAgoStr}&first_air_date.lte=${todayStr}`,
      fallbackPath: `/discover/tv?${filterParam}without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=${Math.max(2, Math.floor(v.popularSeries / 3))}&first_air_date.lte=${todayStr}`,
      eyebrow: "SERIES",
      subtitle: `Top rated ${cleanName} television & series`,
      enforceEpisodeCap: true,
      fetchPages: 3
    });
    feeds.push({
      title: `Top Rated ${cleanName} Series`,
      path: `/discover/tv?${filterParam}without_genres=${SCRIPTED_TOP_RATED_EXCLUDE_GENRES}&sort_by=vote_average.desc&vote_count.gte=${v.topSeries}`,
      fallbackPath: `/discover/tv?${filterParam}without_genres=${JUNK_TV_GENRES}&sort_by=vote_average.desc&vote_count.gte=1`,
      eyebrow: "TOP RATED",
      subtitle: `Highest rated ${cleanName} series`,
      enforceEpisodeCap: true,
      fetchPages: 2
    });
  }

  feeds.push(
    { title: `Top Rated ${cleanName} Cinema`, path: `/discover/movie?${filterParam}without_genres=${DOCUMENTARY_GENRE_ID}&sort_by=vote_average.desc&vote_count.gte=${v.topMovies}`, fallbackPath: `/discover/movie?${filterParam}without_genres=${DOCUMENTARY_GENRE_ID}&sort_by=vote_average.desc&vote_count.gte=10`, eyebrow: "TOP RATED", subtitle: `Critically acclaimed ${cleanName} titles`, fetchPages: 2 },
    { title: `${cleanName} Action Blockbusters`, path: `/discover/movie?${filterParam}with_genres=28,12&sort_by=popularity.desc&vote_count.gte=${Math.max(3, Math.floor(v.popularMovies / 2))}`, fallbackPath: `/discover/movie?${filterParam}with_genres=28,12&sort_by=popularity.desc`, eyebrow: "ACTION", subtitle: `Action & thrillers from ${cleanName}`, fetchPages: 2 },
    { title: `${cleanName} Thrillers & Suspense`, path: `/discover/movie?${filterParam}with_genres=53&sort_by=popularity.desc&vote_count.gte=${Math.max(3, Math.floor(v.popularMovies / 2))}`, fallbackPath: `/discover/movie?${filterParam}with_genres=53&sort_by=popularity.desc`, eyebrow: "THRILLER", subtitle: "Suspenseful mysteries & investigations", fetchPages: 2 },
    { title: `${cleanName} Comedy Hits`, path: `/discover/movie?${filterParam}with_genres=35&sort_by=popularity.desc&vote_count.gte=${Math.max(3, Math.floor(v.popularMovies / 2))}`, fallbackPath: `/discover/movie?${filterParam}with_genres=35&sort_by=popularity.desc`, eyebrow: "COMEDY", subtitle: "Best comedies & lighthearted entertainment", fetchPages: 2 },
    { title: `${cleanName} Romantic Stories`, path: `/discover/movie?${filterParam}with_genres=10749&sort_by=popularity.desc`, eyebrow: "ROMANCE", subtitle: "Love & romantic relationships" },
    { title: `${cleanName} Drama`, path: `/discover/movie?${filterParam}with_genres=18&sort_by=popularity.desc&vote_count.gte=${Math.max(3, Math.floor(v.popularMovies / 2))}`, fallbackPath: `/discover/movie?${filterParam}with_genres=18&sort_by=popularity.desc`, eyebrow: "DRAMA", subtitle: "Powerful narratives & character drama", fetchPages: 2 },
    { title: `${cleanName} Family Entertainment`, path: `/discover/movie?${filterParam}with_genres=10751&sort_by=popularity.desc`, eyebrow: "FAMILY", subtitle: "Entertaining stories for everyone" },
    { title: `${cleanName} Crime & Mystery`, path: `/discover/tv?${filterParam}with_genres=80,9648&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&first_air_date.gte=${tenYearsAgoStr}&first_air_date.lte=${todayStr}`, fallbackPath: `/discover/tv?${filterParam}with_genres=80,9648&without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc`, eyebrow: "CRIME", subtitle: "Dark mysteries & detective cases", enforceEpisodeCap: true, fetchPages: 2 },
    { title: `${cleanName} Sci-Fi & Fantasy`, path: `/discover/movie?${filterParam}with_genres=878,14&sort_by=popularity.desc`, eyebrow: "SCI-FI", subtitle: "Speculative fiction & adventures" },
    { title: `${cleanName} Horror & Supernatural`, path: `/discover/movie?${filterParam}with_genres=27&sort_by=popularity.desc`, eyebrow: "HORROR", subtitle: "Spine-chilling terror & supernatural mysteries" },
    { title: `${cleanName} Adventure & Epic Stories`, path: `/discover/movie?${filterParam}with_genres=12&sort_by=popularity.desc`, eyebrow: "ADVENTURE", subtitle: "Exciting journeys & quest sagas" },
    { title: `All-Time ${cleanName} Classics`, path: `/discover/movie?${filterParam}without_genres=${DOCUMENTARY_GENRE_ID}&sort_by=vote_count.desc&primary_release_date.lte=2021-01-01`, eyebrow: "CLASSICS", subtitle: "Timeless cinematic masterworks" }
  );
  return feeds;
}

const tmdbResponseCache = new Map();
let activeFetchFn = globalThis.fetch;
let activeMinIntervalMs = TMDB_MIN_INTERVAL_MS;
let nextRequestSlotMs = 0;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForRateSlot() {
  if (activeMinIntervalMs <= 0) return;
  const now = Date.now();
  const scheduled = Math.max(now, nextRequestSlotMs);
  nextRequestSlotMs = scheduled + activeMinIntervalMs;
  const delay = scheduled - now;
  if (delay > 0) await sleep(delay);
}

async function fetchTmdbJson(pathWithQuery) {
  if (tmdbResponseCache.has(pathWithQuery)) {
    return tmdbResponseCache.get(pathWithQuery);
  }
  const sep = pathWithQuery.includes("?") ? "&" : "?";
  const url = TMDB_API_KEY
    ? `${TMDB_BASE_URL}${pathWithQuery}${sep}api_key=${encodeURIComponent(TMDB_API_KEY)}`
    : `${TMDB_BASE_URL}${pathWithQuery}`;

  const promise = (async () => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await waitForRateSlot();
        const res = await activeFetchFn(url, {
          headers: {
            Accept: "application/json",
            "User-Agent": DEFAULT_USER_AGENT
          },
          signal: AbortSignal.timeout(12_000)
        });
        if (res.ok) {
          return await res.json();
        }
        if ((res.status === 429 || res.status >= 500) && attempt < 3) {
          const retryHeader = Number(res.headers?.get?.("retry-after") || "0");
          const backoffMs = retryHeader > 0
            ? retryHeader * 1000
            : 600 * (2 ** (attempt - 1));
          await sleep(Math.min(6000, Math.max(500, backoffMs)));
          continue;
        }
        console.warn(`TMDB HTTP ${res.status} for ${pathWithQuery}`);
        return null;
      } catch (err) {
        if (attempt < 3) {
          await sleep(500 * (2 ** (attempt - 1)));
          continue;
        }
        console.warn(`TMDB fetch failed for ${pathWithQuery}: ${err?.message || err}`);
        return null;
      }
    }
    return null;
  })();

  tmdbResponseCache.set(pathWithQuery, promise);
  return promise;
}

async function fetchTmdbResults(pathWithQuery, pages = 1, maxPagesCap = 3) {
  const first = await fetchTmdbJson(pathWithQuery);
  const firstResults = Array.isArray(first?.results) ? first.results : [];
  const totalPages = typeof first?.total_pages === "number" ? first.total_pages : 1;
  const maxPages = Math.min(pages, totalPages, maxPagesCap);
  if (maxPages <= 1 || firstResults.length === 0) {
    return firstResults;
  }
  const sep = pathWithQuery.includes("?") ? "&" : "?";
  const seen = new Set(firstResults.map((r) => String(r?.id)));
  const merged = [...firstResults];
  for (let p = 2; p <= maxPages; p++) {
    const nextPage = await fetchTmdbJson(`${pathWithQuery}${sep}page=${p}`);
    const nextResults = Array.isArray(nextPage?.results) ? nextPage.results : [];
    for (const r of nextResults) {
      const id = r?.id != null ? String(r.id) : null;
      if (id && !seen.has(id)) {
        seen.add(id);
        merged.push(r);
      }
    }
  }
  return merged;
}

async function mapWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function cleanHeaderText(value) {
  if (!value) return null;
  return value.replace(/\s*\([^)]*\)/g, "").trim();
}

function isKnownJunkTitle(title) {
  const lower = (title || "").toLowerCase();
  return KNOWN_SOAP_TITLES.some((s) => lower.includes(s)) ||
    KNOWN_NON_SCRIPTED_OR_STRIP_TITLES.some((s) => lower.includes(s));
}

function hasJunkTvGenre(genreIds, isAnime = false) {
  if (!Array.isArray(genreIds)) return false;
  const set = isAnime ? ANIME_EXCLUDE_GENRE_SET : JUNK_TV_GENRE_SET;
  return genreIds.some((g) => set.has(g));
}

function resolveReleaseStatus(id, isTv, releaseDate, feedForcedStatus, nowPlayingIds, todayStr, cinemaCutoffStr) {
  const validDate = typeof releaseDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(releaseDate) ? releaseDate : null;
  if (validDate && validDate > todayStr) return "UPCOMING";
  if (feedForcedStatus === "UPCOMING") return "UPCOMING";
  if (!isTv) {
    if (feedForcedStatus === "IN_CINEMAS") {
      nowPlayingIds.add(id);
      return "IN_CINEMAS";
    }
    if (nowPlayingIds.has(id)) return "IN_CINEMAS";
    if (validDate && validDate <= todayStr && validDate >= cinemaCutoffStr) return "IN_CINEMAS";
  }
  return "RELEASED";
}

function mapCatalogItem(obj, opts) {
  const {
    providerName,
    forceItemType,
    feedForcedStatus,
    nowPlayingIds,
    todayStr,
    cinemaCutoffStr,
    urlPrefix = "tmdb://"
  } = opts;
  const id = obj?.id != null ? String(obj.id) : null;
  if (!id) return null;

  const mediaTypeStr = obj.media_type || null;
  const isTv = forceItemType
    ? forceItemType === "TV_SERIES" || forceItemType === "ANIME"
    : mediaTypeStr === "tv" || Boolean(obj.first_air_date) || (obj.name != null && obj.title == null);
  const title = obj.title || obj.name || "Unknown";

  const posterUrl = obj.poster_path ? `https://image.tmdb.org/t/p/w780${obj.poster_path}` : null;
  const hasRealBackdrop = Boolean(obj.backdrop_path);
  const backdropUrl = obj.backdrop_path ? `https://image.tmdb.org/t/p/w1280${obj.backdrop_path}` : posterUrl;
  const dateStr = obj.release_date || obj.first_air_date || null;
  const year = typeof dateStr === "string" && dateStr.length >= 4 && /^\d{4}/.test(dateStr) ? Number(dateStr.slice(0, 4)) : null;
  const vote = typeof obj.vote_average === "number" && !Number.isNaN(obj.vote_average) ? obj.vote_average : null;
  const voteCount = typeof obj.vote_count === "number" && !Number.isNaN(obj.vote_count) ? obj.vote_count : 0;
  const genreIds = Array.isArray(obj.genre_ids) ? obj.genre_ids : [];
  const mappedGenres = mapGenreIdsToNames(genreIds, isTv);
  const originalLanguage = normalizeLangCode(obj.original_language);
  const originCountry = extractOriginCountries(obj);

  return {
    id,
    title,
    url: urlPrefix === "" ? "" : `${urlPrefix}${id}`,
    posterUrl,
    backdropUrl,
    type: forceItemType || (isTv ? "TV_SERIES" : "MOVIE"),
    year,
    rating: vote != null && vote > 0 ? vote.toFixed(1) : null,
    voteCount: voteCount > 0 ? Math.round(voteCount) : null,
    quality: "1080p",
    provider: providerName,
    releaseDate: dateStr,
    releaseStatus: resolveReleaseStatus(id, isTv, dateStr, feedForcedStatus, nowPlayingIds, todayStr, cinemaCutoffStr),
    genres: mappedGenres,
    originalLanguage,
    originCountry,
    // Internal metadata (stripped cleanly before JSON serialization)
    _hasRealBackdrop: hasRealBackdrop,
    _voteAvg: vote || 0,
    _voteCount: voteCount,
    _genreIds: genreIds
  };
}

function stripInternalFields(item) {
  const { _hasRealBackdrop, _voteAvg, _voteCount, _genreIds, ...clean } = item;
  return clean;
}

async function fetchCatalogRow(feed, ctx, maxPagesCap = 3) {
  const pages = feed.fetchPages || (feed.fetchTwoPages ? 2 : 1);
  let results = await fetchTmdbResults(feed.path, pages, maxPagesCap);
  if (results.length < MIN_ROW_ITEMS && feed.fallbackPath) {
    const fallbackResults = await fetchTmdbResults(feed.fallbackPath, 1, maxPagesCap);
    const seen = new Set(results.map((r) => String(r?.id)));
    for (const r of fallbackResults) {
      const id = r?.id != null ? String(r.id) : null;
      if (id && !seen.has(id)) {
        seen.add(id);
        results.push(r);
      }
    }
  }
  if (!results || results.length === 0) return null;

  const lowerTitle = feed.title.toLowerCase();
  const feedForcedStatus =
    feed.path.includes("/movie/now_playing") || feed.path.includes("with_release_type=2|3") || lowerTitle.includes("in cinemas")
      ? "IN_CINEMAS"
      : feed.path.includes("/movie/upcoming") || feed.path.includes("primary_release_date.gt=") || lowerTitle.includes("upcoming")
        ? "UPCOMING"
        : null;

  const isAnimeFeed = feed.forceItemType === "ANIME";
  const items = [];
  for (const elem of results) {
    if (elem?.media_type === "person") continue;
    if (!elem?.poster_path) continue;

    const genreIds = Array.isArray(elem.genre_ids) ? elem.genre_ids : [];
    if (genreIds.includes(SOAP_GENRE_ID) && elem.id != null) {
      ctx.soapIds.add(String(elem.id));
    }

    const mapped = mapCatalogItem(elem, {
      providerName: "tmdb",
      forceItemType: feed.forceItemType || null,
      feedForcedStatus,
      nowPlayingIds: ctx.nowPlayingIds,
      todayStr: ctx.todayStr,
      cinemaCutoffStr: ctx.cinemaCutoffStr
    });
    if (!mapped) continue;

    // Exclude future-dated unreleased titles from non-Upcoming rows (e.g. 2027 hype placeholders with 1 vote)
    if (feedForcedStatus !== "UPCOMING" && mapped.releaseStatus === "UPCOMING") {
      continue;
    }

    if (!feed.isSerialRow && (mapped.type === "TV_SERIES" || mapped.type === "ANIME")) {
      if (hasJunkTvGenre(genreIds, isAnimeFeed) || isKnownJunkTitle(mapped.title)) {
        ctx.soapIds.add(mapped.id);
        continue;
      }
    }

    items.push(mapped);
  }
  if (items.length === 0) return null;

  return {
    title: cleanHeaderText(feed.title),
    items,
    subtitle: cleanHeaderText(feed.subtitle),
    eyebrow: cleanHeaderText(feed.eyebrow),
    _enforceEpisodeCap: Boolean(feed.enforceEpisodeCap),
    _isSerialRow: Boolean(feed.isSerialRow)
  };
}

function isHeroWorthyQuality(item, presetTier = "major") {
  if (!item) return false;
  if (!item._hasRealBackdrop) return false;
  if (item.type === "TV_SERIES" || item.type === "ANIME") {
    if (typeof item.episodeCount === "number" && item.episodeCount > MAX_SERIES_EPISODES) return false;
    if (hasJunkTvGenre(item._genreIds, item.type === "ANIME")) return false;
    if (isKnownJunkTitle(item.title)) return false;
  }
  const voteAvg = typeof item._voteAvg === "number" && item._voteAvg > 0
    ? item._voteAvg
    : (item.rating ? Number(item.rating) : 0);
  const voteCount = item._voteCount || 0;

  // Reject unrated (0.0) or poorly rated titles from becoming Hero showcase slides
  const minRating = presetTier === "major" ? 6.2 : 5.8;
  const minVotes = presetTier === "major" ? 25 : (presetTier === "medium" ? 10 : 3);
  if (voteAvg < minRating) return false;
  if (voteCount > 0 && voteCount < minVotes) return false;
  return true;
}

function isSoapOrJunkEnriched(item, enriched, soapIds) {
  if (!item) return false;
  if (item.type === "TV_SERIES" || item.type === "ANIME") {
    const ep = enriched?.episodeCount ?? item.episodeCount;
    if (typeof ep === "number" && ep > MAX_SERIES_EPISODES) return true;
    const genres = enriched?.genres || item.genres || [];
    const badGenreNames = item.type === "ANIME"
      ? ["soap", "talk", "news", "reality", "kids"]
      : ["soap", "talk", "news", "reality"];
    if (genres.some((g) => badGenreNames.some((bad) => g.toLowerCase().includes(bad)))) return true;
    if (isKnownJunkTitle(item.title)) return true;
    if (soapIds && soapIds.has(item.id)) return true;
  }
  return false;
}

async function verifyImageUrlReachable(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const resp = await activeFetchFn(url, {
      method: "HEAD",
      redirect: "follow",
      headers: { "User-Agent": DEFAULT_USER_AGENT },
      signal: controller.signal
    });
    if (!resp.ok) return false;
    const ct = (resp.headers.get("content-type") || "").toLowerCase();
    return ct.startsWith("image/") && !ct.includes("svg");
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchItemEnrichment(candidate, includeLogos = true, priorCached = null, nowMs = Date.now()) {
  const isTv = candidate.type === "TV_SERIES" || candidate.type === "ANIME";
  const endpoint = isTv ? "tv" : "movie";
  const append = includeLogos
    ? "images,release_dates,content_ratings,external_ids"
    : "external_ids";
  const pathWithQuery = includeLogos
    ? `/${endpoint}/${candidate.id}?append_to_response=${append}&include_image_language=en,null`
    : `/${endpoint}/${candidate.id}?append_to_response=${append}`;
  const root = await fetchTmdbJson(pathWithQuery);
  if (!root) return null;

  const imdbId = root.external_ids?.imdb_id || root.imdb_id || priorCached?.data?.imdbId || null;
  let logoUrl = null;
  let negMetahubAtMs = priorCached?.negMetahubAtMs ?? null;
  if (includeLogos) {
    const logos = Array.isArray(root.images?.logos) ? root.images.logos : [];
    if (logos.length > 0) {
      let bestPath = null;
      let bestScore = -1;
      for (const logo of logos) {
        if (!logo?.file_path) continue;
        const lowerPath = logo.file_path.toLowerCase();
        if (lowerPath.endsWith(".svg")) continue;
        const langBonus = logo.iso_639_1 === "en" ? 10 : 0;
        const pngBonus = lowerPath.endsWith(".png") ? 5 : 0;
        const vote = typeof logo.vote_average === "number" ? logo.vote_average : 0;
        const score = vote + langBonus + pngBonus;
        if (score > bestScore) {
          bestScore = score;
          bestPath = logo.file_path;
        }
      }
      if (bestPath) {
        logoUrl = `https://image.tmdb.org/t/p/w500${bestPath}`;
      }
    }
    if (!logoUrl && typeof imdbId === "string" && imdbId.startsWith("tt")) {
      const hasFreshNegMetahub = negMetahubAtMs != null && (nowMs - negMetahubAtMs) < LOGO_CACHE_TTL_MS;
      if (!hasFreshNegMetahub) {
        const candidateMetaUrl = `https://images.metahub.space/logo/medium/${imdbId}/img.png`;
        if (await verifyImageUrlReachable(candidateMetaUrl)) {
          logoUrl = candidateMetaUrl;
          negMetahubAtMs = null;
        } else {
          negMetahubAtMs = nowMs;
        }
      }
    }
  }

  let contentRating = null;
  if (isTv) {
    const cr = Array.isArray(root.content_ratings?.results) ? root.content_ratings.results : [];
    const us = cr.find((entry) => entry?.iso_3166_1 === "US") || cr[0];
    if (us?.rating) contentRating = us.rating;
  } else {
    const rd = Array.isArray(root.release_dates?.results) ? root.release_dates.results : [];
    const usBlock = rd.find((entry) => entry?.iso_3166_1 === "US");
    const releases = Array.isArray(usBlock?.release_dates) ? usBlock.release_dates : [];
    const certified = releases.find((r) => typeof r?.certification === "string" && r.certification.trim().length > 0);
    if (certified) contentRating = certified.certification.trim();
  }

  const genres = Array.isArray(root.genres)
    ? root.genres.map((g) => g?.name).filter((n) => typeof n === "string" && n.trim().length > 0)
    : [];

  const voteAvg = typeof root.vote_average === "number" && root.vote_average > 0 ? root.vote_average : null;
  const voteCount = typeof root.vote_count === "number" ? root.vote_count : 0;
  const rating = voteAvg != null ? voteAvg.toFixed(1) : null;
  const rottenTomatoesRating = voteAvg != null && voteCount >= 20 && voteAvg >= 5.0
    ? `${Math.min(99, Math.max(45, Math.round(voteAvg * 10 + 4)))}%`
    : null;
  const episodeCount = isTv && typeof root.number_of_episodes === "number" && root.number_of_episodes > 0
    ? Math.round(root.number_of_episodes)
    : null;
  const originalLanguage = normalizeLangCode(root.original_language);
  const originCountry = extractOriginCountries(root);

  return {
    logoUrl,
    contentRating,
    genres,
    rating,
    rottenTomatoesRating,
    episodeCount,
    voteAvg: voteAvg || 0,
    voteCount,
    imdbId: typeof imdbId === "string" && /^tt\d+$/.test(imdbId) ? imdbId : null,
    originalLanguage,
    originCountry,
    _negMetahubAtMs: negMetahubAtMs
  };
}

async function buildRawTopTenCandidates(pathWithQuery, fallbackPath, type, ctx, opts = {}) {
  const { filterPersons = false, isAnime = false } = opts;
  let results = await fetchTmdbResults(pathWithQuery, 2);
  if (results.length < 12 && fallbackPath) {
    const extra = await fetchTmdbResults(fallbackPath, 1);
    const seen = new Set(results.map((r) => String(r?.id)));
    for (const r of extra) {
      const id = r?.id != null ? String(r.id) : null;
      if (id && !seen.has(id)) {
        seen.add(id);
        results.push(r);
      }
    }
  }
  const items = [];
  for (const obj of results) {
    if (items.length >= 28) break;
    if (filterPersons && obj.media_type === "person") continue;
    if (!obj.poster_path) continue;
    const isTv = type
      ? type === "TV_SERIES" || type === "ANIME"
      : obj.media_type === "tv" || Boolean(obj.first_air_date) || (obj.name != null && obj.title == null);
    const genreIds = Array.isArray(obj.genre_ids) ? obj.genre_ids : [];
    if (isTv && (hasJunkTvGenre(genreIds, isAnime) || isKnownJunkTitle(obj.name || obj.title))) {
      if (obj.id != null) ctx.soapIds.add(String(obj.id));
      continue;
    }
    const mapped = mapCatalogItem(obj, {
      providerName: "tmdb",
      forceItemType: type || (isTv ? "TV_SERIES" : "MOVIE"),
      feedForcedStatus: null,
      nowPlayingIds: ctx.nowPlayingIds,
      todayStr: ctx.todayStr,
      cinemaCutoffStr: ctx.cinemaCutoffStr,
      urlPrefix: ""
    });
    if (mapped) items.push(mapped);
  }
  return items;
}

export function deduplicateBundleRows(rows, targetSize = TARGET_ROW_ITEMS) {
  const seenIds = new Set();
  return rows.map((row) => {
    const fresh = [];
    const overflow = [];
    for (const item of row.items) {
      const key = `${item.type}:${item.id}`;
      if (!seenIds.has(key)) {
        fresh.push(item);
      } else {
        overflow.push(item);
      }
    }
    const chosen = fresh.slice(0, targetSize);
    if (chosen.length < MIN_BACKFILL_ITEMS && overflow.length > 0) {
      for (const item of overflow) {
        if (chosen.length >= Math.min(targetSize, MIN_BACKFILL_ITEMS)) break;
        chosen.push(item);
      }
    }
    for (const item of chosen) {
      seenIds.add(`${item.type}:${item.id}`);
    }
    return { ...row, items: chosen };
  }).filter((row) => row.items.length > 0);
}

async function loadEnrichmentCache(cachePath) {
  try {
    const raw = await readFile(cachePath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed?.version === CACHE_VERSION && parsed.entries && typeof parsed.entries === "object") {
      return parsed.entries;
    }
  } catch {
    // Missing or corrupt cache starts fresh safely
  }
  return {};
}

async function saveEnrichmentCache(cachePath, entries, nowMs) {
  const pruned = pruneEnrichmentCache(entries, nowMs);
  await mkdir(path.dirname(cachePath), { recursive: true });
  await writeFile(
    cachePath,
    JSON.stringify({ version: CACHE_VERSION, updatedAtMs: nowMs, entries: pruned }),
    "utf8"
  );
  return Object.keys(pruned).length;
}

export async function main(options = {}) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(scriptDir, "..");
  const publicDir = options.publicDir || path.join(repoRoot, "public");
  const cachePath = options.cachePath || path.join(repoRoot, ENRICHMENT_CACHE_REL_PATH);
  const generatedAtMs = options.nowMs || Date.now();
  const simulateV2Failure = Boolean(options.simulateV2Failure);

  tmdbResponseCache.clear();
  nextRequestSlotMs = 0;
  activeFetchFn = options.fetchFn || globalThis.fetch;
  activeMinIntervalMs = options.minIntervalMs ?? TMDB_MIN_INTERVAL_MS;

  console.log(`Catalog upstream mode: ${TMDB_API_KEY ? "direct TMDB API" : "Euthopiar vault gateway"}`);
  const cachedEntries = await loadEnrichmentCache(cachePath);
  const cacheStats = { hits: 0, misses: 0 };
  const todayStr = new Date(generatedAtMs).toISOString().slice(0, 10);
  const cinemaCutoffStr = new Date(generatedAtMs - 42 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const eighteenMonthsAgoStr = new Date(generatedAtMs - 548 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const twoYearsAgoStr = new Date(generatedAtMs - 730 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const fiveYearsAgoStr = new Date(generatedAtMs - 1825 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const tenYearsAgoStr = new Date(generatedAtMs - 3650 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dates = { todayStr, cinemaCutoffStr, eighteenMonthsAgoStr, twoYearsAgoStr, fiveYearsAgoStr, tenYearsAgoStr };

  const ctx = {
    todayStr,
    cinemaCutoffStr,
    nowPlayingIds: new Set(),
    soapIds: new Set()
  };

  // Seed in-cinema IDs first
  const nowPlaying = await fetchTmdbJson("/movie/now_playing?language=en-US");
  if (Array.isArray(nowPlaying?.results)) {
    for (const item of nowPlaying.results) {
      if (item?.id != null) ctx.nowPlayingIds.add(String(item.id));
    }
  }

  const progressiveDefs = buildProgressiveRailDefinitions(tenYearsAgoStr, todayStr).map(([title, pathWithQuery, fetchPages]) => ({
    title,
    path: pathWithQuery,
    eyebrow: deriveProgressiveEyebrow(title),
    subtitle: null,
    enforceEpisodeCap: pathWithQuery.startsWith("/discover/tv"),
    fetchPages: fetchPages || 1
  }));

  console.log("Fetching 38 global progressive rails...");
  const progressiveRows = (await mapWithConcurrency(
    progressiveDefs,
    CONCURRENCY_LIMIT,
    (feed) => fetchCatalogRow(feed, ctx)
  )).filter(Boolean);

  console.log(`Fetching home catalogs for all ${REGION_PRESETS.length} region presets...`);
  const homeBundles = {};
  for (const preset of REGION_PRESETS) {
    const presetSoapIds = new Set();
    const presetCtx = {
      todayStr,
      cinemaCutoffStr,
      nowPlayingIds: ctx.nowPlayingIds,
      soapIds: presetSoapIds
    };
    const coreFeeds = buildRegionalCoreFeeds(preset, dates);
    const coreRows = (await mapWithConcurrency(
      coreFeeds,
      CONCURRENCY_LIMIT,
      (feed) => fetchCatalogRow(feed, presetCtx)
    )).filter(Boolean);

    const rows = preset.id === "global"
      ? [...coreRows, ...progressiveRows.slice(0, 6)]
      : coreRows;
    for (const sid of presetSoapIds) ctx.soapIds.add(sid);
    homeBundles[preset.id] = {
      generatedAtMs,
      rows,
      soapIds: Array.from(presetSoapIds),
      _tier: preset.tier
    };
  }

  console.log("Fetching anime catalog (7 rails)...");
  const animeFeeds = buildAnimeFeeds(todayStr, fiveYearsAgoStr);
  const animeRows = (await mapWithConcurrency(
    animeFeeds,
    CONCURRENCY_LIMIT,
    (feed) => fetchCatalogRow(feed, ctx)
  )).filter(Boolean);

  console.log("Fetching Top 10 & Trending All showcase lists...");
  const movieByPreset = {};
  const tvByPreset = {};
  await mapWithConcurrency(REGION_PRESETS, CONCURRENCY_LIMIT, async (preset) => {
    const v = voteFloorsFor(preset);
    const langParam = preset.originalLanguages ? `with_original_language=${preset.originalLanguages}&` : "";
    const originParam = preset.originCountries ? `with_origin_country=${preset.originCountries}&` : "";
    const filterParam = `${langParam}${originParam}`;

    const moviePath = preset.id === "global"
      ? "/trending/movie/day?language=en-US"
      : `/discover/movie?${filterParam}sort_by=popularity.desc&vote_count.gte=${v.trendingMovies}&vote_average.gte=5.5&primary_release_date.lte=${todayStr}`;
    const movieFallback = preset.id === "global"
      ? null
      : `/discover/movie?${filterParam}sort_by=popularity.desc&primary_release_date.lte=${todayStr}`;

    const tvPath = preset.id === "global"
      ? "/trending/tv/day?language=en-US"
      : `/discover/tv?${filterParam}without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&first_air_date.gte=${twoYearsAgoStr}&first_air_date.lte=${todayStr}&vote_count.gte=${Math.max(1, Math.floor(v.popularSeries / 4))}`;
    const tvFallback = preset.id === "global"
      ? `/discover/tv?without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&vote_count.gte=100&first_air_date.lte=${todayStr}`
      : `/discover/tv?${filterParam}without_genres=${JUNK_TV_GENRES}&sort_by=popularity.desc&first_air_date.lte=${todayStr}`;

    movieByPreset[preset.id] = await buildRawTopTenCandidates(moviePath, movieFallback, "MOVIE", ctx);
    tvByPreset[preset.id] = await buildRawTopTenCandidates(tvPath, tvFallback, "TV_SERIES", ctx);
  });

  const animeTopTenRaw = await buildRawTopTenCandidates(
    `/discover/tv?with_genres=16&with_original_language=ja&without_genres=${ANIME_EXCLUDE_GENRES}&sort_by=popularity.desc&vote_count.gte=120&vote_average.gte=7.2&first_air_date.gte=${fiveYearsAgoStr}&first_air_date.lte=${todayStr}&language=en-US`,
    `/discover/tv?with_genres=16&with_original_language=ja&without_genres=${ANIME_EXCLUDE_GENRES}&sort_by=popularity.desc&vote_count.gte=150&language=en-US`,
    "ANIME",
    ctx,
    { isAnime: true }
  );
  const trendingAllDayRaw = await buildRawTopTenCandidates(
    "/trending/all/day?language=en-US",
    null,
    null,
    ctx,
    { filterPersons: true }
  );

  // Build unified enrichment queues:
  // 1) heroEnrichMap: full enrichment (logos + ratings + certifications + episodeCount) for hero-quality & Top 10 candidates
  // 2) tvEpisodeCheckMap: fast TV details lookup for remaining core/anime TV rows so >100 episode shows NEVER slip past pos #10
  const heroCandidateMap = new Map();
  const tvCheckOnlyMap = new Map();

  function enrichmentKeyFor(item) {
    const isTv = item.type === "TV_SERIES" || item.type === "ANIME";
    return `${isTv ? "tv" : "movie"}:${item.id}`;
  }
  function addHeroCandidate(item) {
    if (!item || !item.id) return;
    if (!item.backdropUrl && !item.posterUrl) return;
    const key = enrichmentKeyFor(item);
    if (!heroCandidateMap.has(key)) {
      heroCandidateMap.set(key, item);
    }
    tvCheckOnlyMap.delete(key);
  }
  function addTvCheckOnly(item) {
    if (!item || !item.id) return;
    if (item.type !== "TV_SERIES" && item.type !== "ANIME") return;
    const key = enrichmentKeyFor(item);
    if (!heroCandidateMap.has(key) && !tvCheckOnlyMap.has(key)) {
      tvCheckOnlyMap.set(key, item);
    }
  }

  // Enrich quality-gated Hero candidates across all 24 regions
  for (const preset of REGION_PRESETS) {
    const bundle = homeBundles[preset.id];
    const collectHeroBucket = (sourceRows, itemPredicate, limit) => {
      let count = 0;
      const seen = new Set();
      for (const row of sourceRows) {
        if (row._isSerialRow) continue;
        for (const item of row.items) {
          if (count >= limit) return;
          if (seen.has(item.id)) continue;
          if (!itemPredicate(item, row)) continue;
          if (!isHeroWorthyQuality(item, preset.tier)) continue;
          seen.add(item.id);
          count++;
          addHeroCandidate(item);
        }
      }
    };

    const coreRows = bundle.rows.slice(0, preset.id === "global" ? 6 : 6);
    const topCoreLimit = preset.id === "global" ? 20 : 12;
    const categoryLimit = preset.id === "global" ? 14 : 8;

    collectHeroBucket(coreRows, () => true, topCoreLimit);
    collectHeroBucket(bundle.rows, (item) => item.type === "MOVIE", categoryLimit);
    collectHeroBucket(bundle.rows, (item) => item.type === "TV_SERIES", categoryLimit);

    // Queue episode-count checks for ALL TV items in enforceEpisodeCap rows
    for (const row of bundle.rows) {
      if (!row._enforceEpisodeCap) continue;
      for (const item of row.items) {
        addTvCheckOnly(item);
      }
    }
  }

  // Enrich Top 10 candidates (first 16 movies, all 28 TV/Anime so we can filter >100 ep and still keep full 10!)
  for (const [presetId, list] of Object.entries(movieByPreset)) {
    const tier = REGION_PRESETS.find((p) => p.id === presetId)?.tier || "regional";
    for (const item of list.slice(0, 14)) {
      if (isHeroWorthyQuality(item, tier)) addHeroCandidate(item);
    }
  }
  for (const list of Object.values(tvByPreset)) {
    for (const item of list.slice(0, 16)) addHeroCandidate(item);
    for (const item of list.slice(16)) addTvCheckOnly(item);
  }
  for (const item of animeTopTenRaw.slice(0, 16)) addHeroCandidate(item);
  for (const item of animeTopTenRaw.slice(16)) addTvCheckOnly(item);
  for (const item of trendingAllDayRaw.slice(0, 16)) addHeroCandidate(item);
  for (const row of animeRows) {
    for (const item of row.items.slice(0, 12)) {
      if (isHeroWorthyQuality(item, "major")) addHeroCandidate(item);
      else addTvCheckOnly(item);
    }
    for (const item of row.items.slice(12)) addTvCheckOnly(item);
  }
  for (const row of progressiveRows) {
    if (!row._enforceEpisodeCap) continue;
    for (const item of row.items) addTvCheckOnly(item);
  }

  const heroEntries = Array.from(heroCandidateMap.entries());
  const tvCheckEntries = Array.from(tvCheckOnlyMap.entries());
  console.log(`Enriching ${heroEntries.length} hero/Top 10 candidates (logos + ratings + episode counts) + ${tvCheckEntries.length} TV episode checks...`);

  const enrichmentMap = new Map();
  async function enrichAndCache(key, item, includeLogos) {
    const isTv = item.type === "TV_SERIES" || item.type === "ANIME";
    const prior = cachedEntries[key];
    if (isCacheEntryFresh(prior, { isTv, includeLogos, nowMs: generatedAtMs })) {
      prior.lastSeenMs = generatedAtMs;
      enrichmentMap.set(key, prior.data);
      cacheStats.hits++;
      return;
    }
    cacheStats.misses++;
    const enriched = await fetchItemEnrichment(item, includeLogos, prior, generatedAtMs);
    if (enriched) {
      const { _negMetahubAtMs, ...cleanData } = enriched;
      const mergedData = !includeLogos && prior?.hasLogos && prior?.data?.logoUrl && !cleanData.logoUrl
        ? { ...cleanData, logoUrl: prior.data.logoUrl }
        : cleanData;
      enrichmentMap.set(key, mergedData);
      cachedEntries[key] = {
        fetchedAtMs: generatedAtMs,
        lastSeenMs: generatedAtMs,
        hasLogos: includeLogos || Boolean(prior?.hasLogos),
        logoFetchedAtMs: includeLogos ? generatedAtMs : (prior?.logoFetchedAtMs ?? null),
        negMetahubAtMs: _negMetahubAtMs ?? null,
        data: mergedData
      };
    } else if (prior?.data) {
      // Fall back to stale cache entry on transient TMDB error instead of dropping episode count / logo
      prior.lastSeenMs = generatedAtMs;
      enrichmentMap.set(key, prior.data);
    }
  }

  await mapWithConcurrency(heroEntries, CONCURRENCY_LIMIT, async ([key, item]) => {
    await enrichAndCache(key, item, true);
  });
  await mapWithConcurrency(tvCheckEntries, CONCURRENCY_LIMIT, async ([key, item]) => {
    await enrichAndCache(key, item, false);
  });

  const longRunningExcludedIds = new Set();

  function patchItem(item, presetTier = "major") {
    const enriched = enrichmentMap.get(enrichmentKeyFor(item));
    const mergedVoteAvg = enriched?.voteAvg || item._voteAvg || 0;
    const mergedVoteCount = enriched?.voteCount || item._voteCount || 0;
    const epCount = enriched?.episodeCount ?? item.episodeCount ?? null;
    const genres = enriched?.genres?.length ? enriched.genres : (item.genres || []);
    const originalLanguage = enriched?.originalLanguage || item.originalLanguage || null;
    const originCountry = enriched?.originCountry?.length ? enriched.originCountry : (item.originCountry || []);

    if ((item.type === "TV_SERIES" || item.type === "ANIME") && epCount != null && epCount > MAX_SERIES_EPISODES) {
      longRunningExcludedIds.add(String(item.id));
    }

    const candidateForHeroGate = {
      ...item,
      _voteAvg: mergedVoteAvg,
      _voteCount: mergedVoteCount,
      episodeCount: epCount,
      genres,
      originalLanguage,
      originCountry
    };
    const allowLogo = isHeroWorthyQuality(candidateForHeroGate, presetTier);

    return {
      ...candidateForHeroGate,
      logoUrl: allowLogo ? (enriched?.logoUrl || item.logoUrl || null) : null,
      contentRating: enriched?.contentRating || item.contentRating || null,
      rottenTomatoesRating: enriched?.rottenTomatoesRating || item.rottenTomatoesRating || null,
      rating: enriched?.rating || item.rating || null,
      voteCount: mergedVoteCount > 0 ? Math.round(mergedVoteCount) : (item.voteCount ?? null),
      genres,
      originalLanguage,
      originCountry,
      episodeCount: epCount
    };
  }

  function filterAndFinalizeRows(rows, presetTier, soapSet) {
    const patched = rows.map((row) => {
      const mapped = row.items.map((item) => patchItem(item, presetTier));
      let filtered = mapped;

      if (!row._isSerialRow) {
        // Strictly remove Soap/Talk/News/Reality and >100 episode series from core & anime TV rows
        if (row._enforceEpisodeCap) {
          const strict = mapped.filter((item) => !isSoapOrJunkEnriched(item, enrichmentMap.get(enrichmentKeyFor(item)), soapSet));
          if (strict.length >= 4) {
            filtered = strict;
          } else {
            // Emergency fallback ONLY for tiny regions with <4 series under 100 episodes
            const relaxed = mapped.filter((item) => {
              const g = item.genres || [];
              if (g.some((x) => ["soap", "talk", "news", "reality"].some((b) => x.toLowerCase().includes(b)))) return false;
              if (isKnownJunkTitle(item.title)) return false;
              return (item.episodeCount || 0) <= 140;
            });
            filtered = relaxed.length > 0 ? relaxed : strict;
          }
        }
        // Filter out 0.0★ unrated / dead items if we still have plenty of rated titles
        const ratedOnly = filtered.filter((item) => {
          const score = item.rating ? Number(item.rating) : 0;
          return score >= 4.5 || item.releaseStatus === "UPCOMING" || item.releaseStatus === "IN_CINEMAS";
        });
        if (ratedOnly.length >= MIN_ROW_ITEMS) {
          filtered = ratedOnly;
        }
      }

      return {
        title: row.title,
        items: filtered,
        subtitle: row.subtitle,
        eyebrow: row.eyebrow
      };
    });

    // Cross-row deduplication within the bundle so every rail delivers 18–20 fresh unique titles
    const deduped = deduplicateBundleRows(patched, TARGET_ROW_ITEMS);
    return deduped.map((row) => ({
      ...row,
      items: row.items.map(stripInternalFields)
    }));
  }

  function finalizeTopTenList(rawList, presetTier, soapSet, enforceCap = true) {
    const patched = rawList.map((item) => patchItem(item, presetTier));
    const clean = patched.filter((item) => {
      if (item.releaseStatus === "UPCOMING") return false;
      if (enforceCap && isSoapOrJunkEnriched(item, enrichmentMap.get(enrichmentKeyFor(item)), soapSet)) {
        return false;
      }
      const score = item.rating ? Number(item.rating) : 0;
      if (score === 0 && item.releaseStatus !== "IN_CINEMAS") return false;
      if (score > 0 && score < 5.0) return false;
      return true;
    });
    const finalItems = (clean.length >= 6 ? clean : patched.filter((item) => item.releaseStatus !== "UPCOMING" && !isKnownJunkTitle(item.title))).slice(0, 10);
    return finalItems.map(stripInternalFields);
  }

  // Finalize all 24 regional home bundles
  for (const preset of REGION_PRESETS) {
    const bundle = homeBundles[preset.id];
    const soapSet = new Set([...bundle.soapIds, ...longRunningExcludedIds]);
    const finalRows = filterAndFinalizeRows(bundle.rows, preset.tier, soapSet);
    homeBundles[preset.id] = {
      generatedAtMs,
      rows: finalRows,
      soapIds: Array.from(soapSet)
    };
  }

  const allExcludedSet = new Set([...ctx.soapIds, ...longRunningExcludedIds]);
  const finalAnimeRows = filterAndFinalizeRows(animeRows, "major", allExcludedSet);
  const finalProgressiveRows = filterAndFinalizeRows(progressiveRows, "major", allExcludedSet);

  const finalMovieByPreset = {};
  const finalTvByPreset = {};
  for (const preset of REGION_PRESETS) {
    finalMovieByPreset[preset.id] = finalizeTopTenList(movieByPreset[preset.id], preset.tier, allExcludedSet, false);
    finalTvByPreset[preset.id] = finalizeTopTenList(tvByPreset[preset.id], preset.tier, allExcludedSet, true);
  }
  const finalAnimeTopTen = finalizeTopTenList(animeTopTenRaw, "major", allExcludedSet, true);
  const finalTrendingAllDay = finalizeTopTenList(trendingAllDayRaw, "major", allExcludedSet, true);

  if (homeBundles.global.rows.length === 0 || finalProgressiveRows.length === 0 || finalAnimeRows.length === 0 || finalTrendingAllDay.length === 0) {
    console.error("Aborting: one or more critical static bundles returned empty.");
    process.exit(1);
  }

  await mkdir(publicDir, { recursive: true });

  const writtenFiles = [];
  async function writeBundle(fileName, payload) {
    const targetPath = path.join(publicDir, fileName);
    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, JSON.stringify(payload), "utf8");
    writtenFiles.push(fileName);
  }

  for (const preset of REGION_PRESETS) {
    await writeBundle(`home_${preset.id}.json`, homeBundles[preset.id]);
  }
  await writeBundle("progressive_global.json", {
    generatedAtMs,
    rows: finalProgressiveRows,
    soapIds: Array.from(allExcludedSet)
  });
  await writeBundle("anime.json", {
    generatedAtMs,
    rows: finalAnimeRows,
    soapIds: Array.from(longRunningExcludedIds)
  });
  await writeBundle("topten.json", {
    generatedAtMs,
    movieByPreset: finalMovieByPreset,
    tvByPreset: finalTvByPreset,
    anime: finalAnimeTopTen,
    trendingAllDay: finalTrendingAllDay
  });

  // Persist v2 shards inside an isolated guard so any v2 hiccup NEVER blocks fresh v1 publishing.
  let v2Summary = null;
  if (!options.skipV2) {
    try {
      if (simulateV2Failure) {
        throw new Error("Simulated v2 failure for isolation test");
      }
      const v2Result = await buildAndWriteV2Shards({
        publicDir,
        generatedAtMs,
        dates,
        ctx,
        allExcludedSet,
        longRunningExcludedIds,
        cachedEntries,
        enrichmentMap,
        enrichAndCache,
        patchItem,
        enrichmentKeyFor,
        progressiveDefs,
        animeFeeds,
        globalCoreFeeds: buildRegionalCoreFeeds(REGION_PRESETS[0], dates)
      });
      v2Summary = v2Result;
    } catch (err) {
      console.warn("[v2] Isolated v2 shard generation failed (v1 bundles remain fresh & intact):", err?.message || err);
    }
  }

  const savedCacheCount = await saveEnrichmentCache(cachePath, cachedEntries, generatedAtMs);

  const manifest = {
    version: 1,
    generatedAtMs,
    generatedAtIso: new Date(generatedAtMs).toISOString(),
    files: [...writtenFiles, "manifest.json"],
    counts: {
      presets: REGION_PRESETS.length,
      progressiveRails: finalProgressiveRows.length,
      animeRails: finalAnimeRows.length,
      heroCandidatesEnriched: heroEntries.length,
      tvEpisodeChecks: tvCheckEntries.length,
      excludedLongRunningOrSoapIds: allExcludedSet.size,
      cacheHits: cacheStats.hits,
      cacheMisses: cacheStats.misses,
      cacheSize: savedCacheCount
    },
    ...(v2Summary ? { v2: { schemaVersion: 2, manifestPath: "v2/manifest.json" } } : {})
  };
  await writeFile(path.join(publicDir, "manifest.json"), JSON.stringify(manifest), "utf8");

  // Copy static watermarked supporter preview teasers into published GitHub Pages output
  const staticPreviewsDir = path.join(repoRoot, "static", "previews");
  try {
    await access(staticPreviewsDir);
    await cp(staticPreviewsDir, path.join(publicDir, "previews"), { recursive: true, force: true });
  } catch {
    // Optional static previews folder absent
  }

  console.log(`Generated ${manifest.files.length} v1 catalog files + ${v2Summary ? v2Summary.totalFiles : 0} v2 files in ${publicDir}`);
  console.log(`Summary: heroEnriched=${heroEntries.length}, tvEpisodeChecks=${tvCheckEntries.length}, cacheHits=${cacheStats.hits}, cacheMisses=${cacheStats.misses}, cacheSize=${savedCacheCount}`);
  return { manifest, v2Summary, cacheStats };
}

async function buildAndWriteV2Shards({
  publicDir,
  generatedAtMs,
  dates,
  ctx,
  allExcludedSet,
  longRunningExcludedIds,
  cachedEntries,
  enrichmentMap,
  enrichAndCache,
  patchItem,
  enrichmentKeyFor,
  progressiveDefs,
  animeFeeds,
  globalCoreFeeds
}) {
  const v2Root = path.join(publicDir, "v2");
  await mkdir(v2Root, { recursive: true });
  const providerFiles = {};
  const railIndex = {};
  const pagedSet = new Set(PAGED_PROVIDER_REGIONS);
  let providerFileCount = 0;
  let pageFileCount = 0;
  const v2HeroQueue = new Map();
  const v2TvQueue = new Map();

  function queueV2Enrich(item, needsLogo) {
    if (!item || !item.id) return;
    const key = enrichmentKeyFor(item);
    if (needsLogo) {
      if (!v2HeroQueue.has(key)) v2HeroQueue.set(key, item);
      v2TvQueue.delete(key);
    } else if (item.type === "TV_SERIES" || item.type === "ANIME") {
      if (!v2HeroQueue.has(key) && !v2TvQueue.has(key)) v2TvQueue.set(key, item);
    }
  }

  function cleanPagedItems(rawItems, soapSet, enforceCap) {
    const seen = new Set();
    const out = [];
    for (const raw of rawItems) {
      const patched = patchItem(raw, "major");
      const key = `${patched.type}:${patched.id}`;
      if (seen.has(key)) continue;
      if (enforceCap && isSoapOrJunkEnriched(patched, enrichmentMap.get(enrichmentKeyFor(patched)), soapSet)) {
        continue;
      }
      seen.add(key);
      out.push(stripInternalFields(patched));
    }
    return out;
  }

  // 1) Fetch provider rows across all 17 watch regions (1 page for standard regions, up to 5 pages for IN/US/GB)
  const providerRawData = [];
  for (const region of WATCH_REGIONS) {
    const providers = providersForRegion(region);
    providerFiles[region] = [];
    const pagesToFetch = pagedSet.has(region) ? MAX_V2_PAGES : 1;
    for (const provider of providers) {
      const specs = buildProviderRowSpecs(provider, region, JUNK_TV_GENRES);
      const fetchedRows = (await mapWithConcurrency(specs, CONCURRENCY_LIMIT, async (spec) => {
        const feed = { ...spec, fetchPages: pagesToFetch };
        const row = await fetchCatalogRow(feed, ctx, MAX_V2_PAGES);
        if (!row) return null;
        return { spec, row };
      })).filter(Boolean);

      if (fetchedRows.length === 0) continue;
      // Queue hero ClearLogos for top 6 movies + top 6 TV series per provider so switching is 0 Worker calls
      let movieLogos = 0;
      let tvLogos = 0;
      for (const { spec, row } of fetchedRows) {
        const page1 = row.items.slice(0, TARGET_ROW_ITEMS);
        for (const item of page1) {
          if (item.type === "MOVIE" && movieLogos < 6 && isHeroWorthyQuality(item, "major")) {
            queueV2Enrich(item, true);
            movieLogos++;
          } else if ((item.type === "TV_SERIES" || item.type === "ANIME") && tvLogos < 6 && isHeroWorthyQuality(item, "major")) {
            queueV2Enrich(item, true);
            tvLogos++;
          } else if (spec.enforceEpisodeCap) {
            queueV2Enrich(item, false);
          }
        }
        if (pagedSet.has(region) && spec.enforceEpisodeCap) {
          for (const item of row.items.slice(TARGET_ROW_ITEMS, TARGET_ROW_ITEMS * MAX_V2_PAGES)) {
            queueV2Enrich(item, false);
          }
        }
      }
      providerRawData.push({ region, provider, fetchedRows });
    }
  }

  // 2) Fetch global paginated rails (pages 1..5 for 6 core + 38 progressive + 7 anime rails)
  const globalPagedSpecs = [];
  const seenGlobalSlugs = new Set();
  for (const feed of [...globalCoreFeeds, ...progressiveDefs, ...animeFeeds]) {
    const slug = slugifyRail(feed.title);
    if (seenGlobalSlugs.has(slug)) continue;
    seenGlobalSlugs.add(slug);
    globalPagedSpecs.push({ slug, feed: { ...feed, fetchPages: MAX_V2_PAGES } });
  }
  const globalPagedRows = (await mapWithConcurrency(globalPagedSpecs, CONCURRENCY_LIMIT, async ({ slug, feed }) => {
    const row = await fetchCatalogRow(feed, ctx, MAX_V2_PAGES);
    if (!row) return null;
    if (feed.enforceEpisodeCap) {
      for (const item of row.items.slice(0, TARGET_ROW_ITEMS * MAX_V2_PAGES)) {
        queueV2Enrich(item, false);
      }
    }
    return { slug, feed, row };
  })).filter(Boolean);

  // 3) Enrich only newly discovered v2 items (reusing persistent cache!)
  await mapWithConcurrency(Array.from(v2HeroQueue.entries()), CONCURRENCY_LIMIT, async ([key, item]) => {
    await enrichAndCache(key, item, true);
  });
  await mapWithConcurrency(Array.from(v2TvQueue.entries()), CONCURRENCY_LIMIT, async ([key, item]) => {
    await enrichAndCache(key, item, false);
  });

  const soapSet = new Set([...allExcludedSet, ...longRunningExcludedIds]);

  // 4) Write compact v2/providers/<REGION>/<provider>.json + paged provider shards (IN/US/GB)
  for (const { region, provider, fetchedRows } of providerRawData) {
    const compactRows = [];
    for (const { spec, row } of fetchedRows) {
      const cleanItems = cleanPagedItems(row.items, soapSet, spec.enforceEpisodeCap);
      const page1 = cleanItems.slice(0, TARGET_ROW_ITEMS);
      if (page1.length < 3) continue;
      compactRows.push({
        slug: spec.slug,
        title: row.title,
        eyebrow: row.eyebrow,
        subtitle: row.subtitle,
        type: spec.forceItemType === "TV_SERIES" ? "T" : "M",
        items: page1.map(encodeCompactV2Item)
      });

      if (pagedSet.has(region) && cleanItems.length > 0) {
        const { maxPage, totalItems, pages } = paginateCompactItems(cleanItems, { pageSize: TARGET_ROW_ITEMS, maxPages: MAX_V2_PAGES });
        if (maxPage >= 1) {
          const relPath = `v2/pages/prov/${region}/${provider.id}_${spec.slug}.json`;
          const fullPath = path.join(publicDir, relPath);
          await mkdir(path.dirname(fullPath), { recursive: true });
          await writeFile(
            fullPath,
            JSON.stringify({
              generatedAtMs,
              region,
              provider: provider.id,
              slug: spec.slug,
              title: row.title,
              type: spec.forceItemType === "TV_SERIES" ? "T" : "M",
              pageSize: TARGET_ROW_ITEMS,
              maxPage,
              totalItems,
              pages
            }),
            "utf8"
          );
          pageFileCount++;
        }
      }
    }
    if (compactRows.length === 0) continue;
    const provPath = path.join(v2Root, "providers", region, `${provider.id}.json`);
    await mkdir(path.dirname(provPath), { recursive: true });
    await writeFile(
      provPath,
      JSON.stringify({
        generatedAtMs,
        region,
        provider: provider.id,
        displayName: provider.displayName,
        rows: compactRows
      }),
      "utf8"
    );
    providerFiles[region].push(provider.id);
    providerFileCount++;
  }

  // 5) Write compact v2/pages/global/<slug>.json shards
  for (const { slug, feed, row } of globalPagedRows) {
    const cleanItems = cleanPagedItems(row.items, soapSet, Boolean(feed.enforceEpisodeCap));
    if (cleanItems.length === 0) continue;
    const { maxPage, totalItems, pages } = paginateCompactItems(cleanItems, { pageSize: TARGET_ROW_ITEMS, maxPages: MAX_V2_PAGES });
    if (maxPage < 1) continue;
    const relPath = `v2/pages/global/${slug}.json`;
    const fullPath = path.join(publicDir, relPath);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(
      fullPath,
      JSON.stringify({
        generatedAtMs,
        slug,
        title: row.title,
        eyebrow: row.eyebrow,
        subtitle: row.subtitle,
        type: feed.forceItemType === "ANIME" ? "A" : (feed.path.includes("/discover/tv") || feed.path.includes("/trending/tv") ? "T" : (feed.path.includes("/all/") ? "MIX" : "M")),
        pageSize: TARGET_ROW_ITEMS,
        maxPage,
        totalItems,
        pages
      }),
      "utf8"
    );
    railIndex[slug] = { path: relPath, title: row.title, maxPage, totalItems };
    pageFileCount++;
  }

  // 6) Write v2/imdb_to_tmdb.json (m:/t: prefixed from already-fetched external_ids)
  const imdbToTmdb = buildImdbToTmdbMap(enrichmentMap, cachedEntries);
  await writeFile(path.join(v2Root, "imdb_to_tmdb.json"), JSON.stringify(imdbToTmdb), "utf8");

  // 7) Write v2/manifest.json
  const v2Manifest = {
    schemaVersion: 2,
    generatedAtMs,
    generatedAtIso: new Date(generatedAtMs).toISOString(),
    imgBase: TMDB_IMAGE_BASES,
    availableProviderRegions: Object.keys(providerFiles).filter((r) => providerFiles[r].length > 0),
    pagedProviderRegions: PAGED_PROVIDER_REGIONS,
    providerFiles,
    railIndex,
    counts: {
      providerFiles: providerFileCount,
      pageFiles: pageFileCount,
      imdbMappings: Object.keys(imdbToTmdb).length,
      v2ExtraHeroEnriched: v2HeroQueue.size,
      v2ExtraTvChecks: v2TvQueue.size
    }
  };
  await writeFile(path.join(v2Root, "manifest.json"), JSON.stringify(v2Manifest), "utf8");

  return {
    providerFiles: providerFileCount,
    pageFiles: pageFileCount,
    imdbMappings: Object.keys(imdbToTmdb).length,
    totalFiles: providerFileCount + pageFileCount + 2
  };
}

const isCliEntry = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCliEntry) {
  main().catch((err) => {
    console.error("Catalog generation failed:", err);
    process.exit(1);
  });
}
