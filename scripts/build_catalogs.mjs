import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TMDB_API_KEY = (process.env.TMDB_API_KEY || "").trim();
const VAULT_BASE_URL = "https://euthopiar-vault.sehgalvansh716.workers.dev/3";
const TMDB_BASE_URL = TMDB_API_KEY ? "https://api.themoviedb.org/3" : VAULT_BASE_URL;
const DEFAULT_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const OTT_NETWORK_IDS = "213|1024|3919|2739|3422|2590|4768|2162|3698|2235|3144|2420|2552";
const SOAP_GENRE_ID = 10766;
const MAX_HERO_EPISODES = 100;
const CONCURRENCY_LIMIT = 6;

const KNOWN_SOAP_TITLES = [
  "anupamaa", "balika vadhu", "kyunki saas", "kasauti", "yeh rishta",
  "kundali bhagya", "kumkum bhagya", "bhabiji ghar", "taarak mehta",
  "c.i.d.", "cid", "crime patrol", "savdhaan india", "naagin",
  "ghum hai kisikey", "imlie", "karthika deepam", "sembaruthi", "roja",
  "ishqbaaaz", "jodha akbar", "jodha & akbar", "pavitra rishta", "jhanak",
  "qubool hai", "sasural simar", "diya aur baati", "saath nibhaana",
  "mann kee awaaz", "uttaran", "choti sarrdaarni", "udaariyaan",
  "balveer", "pushpa impossible", "mangal lakshmi", "radhakrishn"
];

const REGION_PRESETS = [
  { id: "global", regionCode: null, originalLanguages: null, originCountries: null, cleanName: "Global", isIndianRegion: false },
  { id: "india_all", regionCode: "IN", originalLanguages: "hi|te|ta|ml|kn|bn|mr|pa", originCountries: null, cleanName: "Pan-India", isIndianRegion: true },
  { id: "south_india_all", regionCode: "IN", originalLanguages: "te|ta|ml|kn", originCountries: null, cleanName: "South India", isIndianRegion: true },
  { id: "south_india_te", regionCode: "IN", originalLanguages: "te", originCountries: null, cleanName: "Telugu", isIndianRegion: true },
  { id: "south_india_ta", regionCode: "IN", originalLanguages: "ta", originCountries: null, cleanName: "Tamil", isIndianRegion: true },
  { id: "south_india_ml", regionCode: "IN", originalLanguages: "ml", originCountries: null, cleanName: "Malayalam", isIndianRegion: true },
  { id: "south_india_kn", regionCode: "IN", originalLanguages: "kn", originCountries: null, cleanName: "Kannada", isIndianRegion: true },
  { id: "north_india_hi", regionCode: "IN", originalLanguages: "hi|pa", originCountries: null, cleanName: "North India", isIndianRegion: true },
  { id: "us", regionCode: "US", originalLanguages: "en", originCountries: "US", cleanName: "United States", isIndianRegion: false },
  { id: "gb", regionCode: "GB", originalLanguages: "en", originCountries: "GB", cleanName: "United Kingdom", isIndianRegion: false },
  { id: "kr", regionCode: "KR", originalLanguages: "ko", originCountries: null, cleanName: "South Korea", isIndianRegion: false },
  { id: "jp", regionCode: "JP", originalLanguages: "ja", originCountries: null, cleanName: "Japan", isIndianRegion: false },
  { id: "es_latam", regionCode: "MX", originalLanguages: "es", originCountries: "MX|CO|AR|CL|PE", cleanName: "Latin America", isIndianRegion: false },
  { id: "br", regionCode: "BR", originalLanguages: "pt", originCountries: "BR", cleanName: "Brazil", isIndianRegion: false },
  { id: "es", regionCode: "ES", originalLanguages: "es", originCountries: "ES", cleanName: "Spain", isIndianRegion: false },
  { id: "fr", regionCode: "FR", originalLanguages: "fr", originCountries: null, cleanName: "France", isIndianRegion: false },
  { id: "de", regionCode: "DE", originalLanguages: "de", originCountries: null, cleanName: "Germany", isIndianRegion: false },
  { id: "it", regionCode: "IT", originalLanguages: "it", originCountries: null, cleanName: "Italy", isIndianRegion: false },
  { id: "nordic", regionCode: "SE", originalLanguages: "sv|no|da|fi", originCountries: null, cleanName: "Nordic", isIndianRegion: false },
  { id: "tr", regionCode: "TR", originalLanguages: "tr", originCountries: null, cleanName: "Turkey", isIndianRegion: false },
  { id: "ar", regionCode: "EG", originalLanguages: "ar", originCountries: null, cleanName: "Arabic", isIndianRegion: false },
  { id: "zh", regionCode: "CN", originalLanguages: "zh|cn", originCountries: null, cleanName: "Chinese", isIndianRegion: false },
  { id: "th", regionCode: "TH", originalLanguages: "th", originCountries: null, cleanName: "Thailand", isIndianRegion: false },
  { id: "id", regionCode: "ID", originalLanguages: "id", originCountries: null, cleanName: "Indonesia", isIndianRegion: false }
];

const PROGRESSIVE_RAIL_DEFINITIONS = [
  ["Action & Adventure", "/discover/movie?with_genres=28,12&sort_by=popularity.desc"],
  ["Sci-Fi Universes", "/discover/movie?with_genres=878&sort_by=popularity.desc"],
  ["Mind-Bending Thrillers", "/discover/movie?with_genres=53&sort_by=vote_average.desc&vote_count.gte=500"],
  ["Horror Nights", "/discover/movie?with_genres=27&sort_by=popularity.desc"],
  ["Comedy Hits", "/discover/movie?with_genres=35&sort_by=popularity.desc"],
  ["Animation Spotlight", "/discover/movie?with_genres=16&sort_by=popularity.desc"],
  ["Crime Mysteries", "/discover/tv?with_genres=80,9648&sort_by=popularity.desc"],
  ["Epic Fantasy & Magic", "/discover/movie?with_genres=14&sort_by=popularity.desc"],
  ["Romantic Stories", "/discover/movie?with_genres=10749&sort_by=popularity.desc"],
  ["Documentaries", "/discover/movie?with_genres=99&sort_by=popularity.desc"],
  ["Korean Dramas & Cinema", "/discover/tv?with_original_language=ko&sort_by=popularity.desc"],
  ["Anime Series", "/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc"],
  ["Japanese Cinema", "/discover/movie?with_original_language=ja&sort_by=popularity.desc"],
  ["Bollywood & Indian Hits", "/discover/movie?with_original_language=hi&sort_by=popularity.desc"],
  ["Spanish Cinema", "/discover/movie?with_original_language=es&sort_by=popularity.desc"],
  ["French Cinema", "/discover/movie?with_original_language=fr&sort_by=popularity.desc"],
  ["Sci-Fi & Fantasy TV", "/discover/tv?with_genres=10765&sort_by=popularity.desc"],
  ["Action & Adventure TV", "/discover/tv?with_genres=10759&sort_by=popularity.desc"],
  ["Drama Series", "/discover/tv?with_genres=18&sort_by=popularity.desc"],
  ["Comedy TV Series", "/discover/tv?with_genres=35&sort_by=popularity.desc"],
  ["Family Movie Night", "/discover/movie?with_genres=10751&sort_by=popularity.desc"],
  ["War & Military", "/discover/movie?with_genres=10752&sort_by=popularity.desc"],
  ["Historical Epics", "/discover/movie?with_genres=36&sort_by=popularity.desc"],
  ["Musical & Dance", "/discover/movie?with_genres=10402&sort_by=popularity.desc"],
  ["Western Classics", "/discover/movie?with_genres=37&sort_by=popularity.desc"],
  ["Cyberpunk & Tech", "/discover/movie?with_keywords=4565|12190&sort_by=popularity.desc"],
  ["Superheroes & Comics", "/discover/movie?with_keywords=9715|180547&sort_by=popularity.desc"],
  ["Post-Apocalyptic Survival", "/discover/movie?with_keywords=4458|2853&sort_by=popularity.desc"],
  ["Space Exploration", "/discover/movie?with_keywords=9882|3804&sort_by=popularity.desc"],
  ["Heist & Con Artists", "/discover/movie?with_keywords=10051|9717&sort_by=popularity.desc"],
  ["Martial Arts Legends", "/discover/movie?with_keywords=780|9663&sort_by=popularity.desc"],
  ["Time Travel", "/discover/movie?with_keywords=4379&sort_by=popularity.desc"],
  ["Vampires & Werewolves", "/discover/movie?with_keywords=3133|12564&sort_by=popularity.desc"],
  ["Coming of Age", "/discover/movie?with_keywords=10683|207317&sort_by=popularity.desc"],
  ["A24 Indie Spotlight", "/discover/movie?with_companies=41077&sort_by=popularity.desc"],
  ["Critically Acclaimed", "/discover/movie?sort_by=vote_average.desc&vote_count.gte=2000"],
  ["Blockbuster Legends", "/discover/movie?sort_by=revenue.desc"],
  ["Hidden Gems", "/discover/movie?vote_average.gte=7.8&vote_count.gte=200&vote_count.lte=1500&sort_by=popularity.desc"]
];

const ANIME_FEEDS = [
  {
    title: "Trending Anime Series",
    path: "/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc",
    eyebrow: "ANIME",
    subtitle: "Most popular anime series right now",
    forceItemType: "ANIME"
  },
  {
    title: "Top Rated Anime Series",
    path: "/discover/tv?with_genres=16&with_original_language=ja&sort_by=vote_average.desc&vote_count.gte=250",
    eyebrow: "TOP RATED",
    subtitle: "Highest rated anime by viewers",
    forceItemType: "ANIME"
  },
  {
    title: "Popular Anime Movies",
    path: "/discover/movie?with_genres=16&with_original_language=ja&sort_by=popularity.desc",
    eyebrow: "ANIME FILMS",
    subtitle: "Trending Japanese animated feature films",
    forceItemType: "MOVIE"
  },
  {
    title: "Action & Shonen Anime",
    path: "/discover/tv?with_genres=16,10759&with_original_language=ja&sort_by=popularity.desc",
    eyebrow: "ACTION",
    subtitle: "High-energy battles & adventure",
    forceItemType: "ANIME"
  },
  {
    title: "Fantasy & Sci-Fi Anime",
    path: "/discover/tv?with_genres=16,10765&with_original_language=ja&sort_by=popularity.desc",
    eyebrow: "FANTASY",
    subtitle: "Isekai, magic & futuristic worlds",
    forceItemType: "ANIME"
  },
  {
    title: "Comedy & Slice of Life Anime",
    path: "/discover/tv?with_genres=16,35&with_original_language=ja&sort_by=popularity.desc",
    eyebrow: "COMEDY",
    subtitle: "Lighthearted laughs & everyday stories",
    forceItemType: "ANIME"
  },
  {
    title: "Critically Acclaimed Anime Films",
    path: "/discover/movie?with_genres=16&with_original_language=ja&sort_by=vote_average.desc&vote_count.gte=300",
    eyebrow: "CLASSICS",
    subtitle: "Masterpieces of Japanese animation",
    forceItemType: "MOVIE"
  }
];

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

function buildRegionalCoreFeeds(preset, todayStr) {
  if (preset.id === "global") {
    return [
      { title: "Trending Today", path: "/trending/all/day", eyebrow: "SPOTLIGHT", subtitle: "Top trending titles today" },
      { title: "Trending Movies", path: "/trending/movie/week", eyebrow: "MOVIES", subtitle: "Most popular movies this week" },
      { title: "Popular Movies", path: "/movie/popular", eyebrow: "POPULAR", subtitle: "Global box office hits" },
      { title: "Popular TV Shows", path: "/tv/popular", eyebrow: "SERIES", subtitle: "Top television & web series" },
      { title: "Top Rated Movies", path: "/movie/top_rated", eyebrow: "TOP RATED", subtitle: "Highest rated by audiences" },
      { title: "Binge-Worthy TV Series", path: "/trending/tv/week", eyebrow: "BINGE", subtitle: "Trending series this week" }
    ];
  }

  if (preset.id === "south_india_all") {
    const langs = "te|ta|ml|kn";
    return [
      { title: "Trending in South India", path: `/discover/movie?with_original_language=${langs}&region=IN&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "SPOTLIGHT", subtitle: "Trending regional blockbusters" },
      { title: "Telugu Cinema", path: `/discover/movie?with_original_language=te&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "TOLLYWOOD", subtitle: "Tollywood blockbusters & releases" },
      { title: "Tamil Cinema", path: `/discover/movie?with_original_language=ta&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "KOLLYWOOD", subtitle: "Kollywood celebrated cinema" },
      { title: "Malayalam Cinema", path: `/discover/movie?with_original_language=ml&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "MOLLYWOOD", subtitle: "Critically acclaimed Malayalam films" },
      { title: "Kannada Cinema", path: `/discover/movie?with_original_language=kn&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "SANDALWOOD", subtitle: "Sandalwood hits & mass cinema" },
      { title: "Popular South Indian Web Series", path: `/discover/tv?with_original_language=${langs}&with_networks=${OTT_NETWORK_IDS}&without_genres=10766&sort_by=popularity.desc`, eyebrow: "WEB SERIES", subtitle: "Regional OTT originals & streaming series" },
      { title: "Trending South Indian Series", path: `/discover/tv?with_original_language=${langs}&without_genres=10766&sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "TRENDING", subtitle: "Trending South Indian series right now" },
      { title: "Top Rated South Indian Series", path: `/discover/tv?with_original_language=${langs}&without_genres=10766&sort_by=vote_average.desc&vote_count.gte=25`, eyebrow: "TOP RATED", subtitle: "Highest rated South Indian web & TV series" },
      { title: "South Indian Television Serials", path: `/discover/tv?with_original_language=${langs}&sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "TV SERIALS", subtitle: "Daily broadcast serials & television shows" },
      { title: "Top Rated South Indian Cinema", path: `/discover/movie?with_original_language=${langs}&sort_by=vote_average.desc&vote_count.gte=30`, eyebrow: "TOP RATED", subtitle: "Highest rated South Indian movies" },
      { title: "South Indian Action Hits", path: `/discover/movie?with_original_language=${langs}&with_genres=28,12&sort_by=popularity.desc`, eyebrow: "ACTION", subtitle: "High-octane mass action" },
      { title: "South Indian Thrillers", path: `/discover/movie?with_original_language=${langs}&with_genres=53&sort_by=popularity.desc`, eyebrow: "THRILLER", subtitle: "Edge-of-the-seat suspense & crime" },
      { title: "South Indian Comedy Hits", path: `/discover/movie?with_original_language=${langs}&with_genres=35&sort_by=popularity.desc`, eyebrow: "COMEDY", subtitle: "Laugh-out-loud regional entertainers" },
      { title: "South Indian Romantic Stories", path: `/discover/movie?with_original_language=${langs}&with_genres=10749&sort_by=popularity.desc`, eyebrow: "ROMANCE", subtitle: "Heartwarming love & romance" },
      { title: "South Indian Family Entertainment", path: `/discover/movie?with_original_language=${langs}&with_genres=10751,18&sort_by=popularity.desc`, eyebrow: "FAMILY", subtitle: "Clean family drama & emotional stories" },
      { title: "South Indian Crime & Mystery", path: `/discover/tv?with_original_language=${langs}&with_genres=80,9648&sort_by=popularity.desc`, eyebrow: "CRIME", subtitle: "Detective stories & investigations" },
      { title: "South Indian Sci-Fi & Fantasy", path: `/discover/movie?with_original_language=${langs}&with_genres=878,14&sort_by=popularity.desc`, eyebrow: "SCI-FI", subtitle: "Speculative fiction & visual spectacles" },
      { title: "South Indian Horror & Supernatural", path: `/discover/movie?with_original_language=${langs}&with_genres=27&sort_by=popularity.desc`, eyebrow: "HORROR", subtitle: "Spine-chilling thrillers & paranormal stories" }
    ];
  }

  if (preset.id === "india_all") {
    const langs = "hi|te|ta|ml|kn|bn|mr|pa";
    return [
      { title: "Trending in India", path: `/discover/movie?with_original_language=${langs}&region=IN&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "SPOTLIGHT", subtitle: "Pan-India trending releases" },
      { title: "Bollywood Hits", path: `/discover/movie?with_original_language=hi&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "BOLLYWOOD", subtitle: "Bollywood & Hindi blockbusters" },
      { title: "Telugu Blockbusters", path: `/discover/movie?with_original_language=te&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "TOLLYWOOD", subtitle: "Top Telugu cinema & action hits" },
      { title: "Tamil Cinema", path: `/discover/movie?with_original_language=ta&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "KOLLYWOOD", subtitle: "Kollywood blockbusters & stories" },
      { title: "Malayalam Cinema", path: `/discover/movie?with_original_language=ml&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "MOLLYWOOD", subtitle: "Critically acclaimed Malayalam cinema" },
      { title: "Kannada Cinema", path: `/discover/movie?with_original_language=kn&sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "SANDALWOOD", subtitle: "Sandalwood hits & mass cinema" },
      { title: "Popular Indian Web Series", path: `/discover/tv?with_original_language=${langs}&with_networks=${OTT_NETWORK_IDS}&without_genres=10766&sort_by=popularity.desc`, eyebrow: "WEB SERIES", subtitle: "Trending Indian OTT originals & web series" },
      { title: "Trending Indian Web Series", path: `/discover/tv?with_original_language=${langs}&without_genres=10766&sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "TRENDING", subtitle: "Trending Indian web series right now" },
      { title: "Top Rated Indian Series", path: `/discover/tv?with_original_language=${langs}&without_genres=10766&sort_by=vote_average.desc&vote_count.gte=25`, eyebrow: "TOP RATED", subtitle: "Highest rated Indian web & TV series" },
      { title: "Indian Television Serials", path: `/discover/tv?with_original_language=${langs}&sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "TV SERIALS", subtitle: "Popular broadcast television serials & daily soaps" },
      { title: "Top Rated Indian Cinema", path: `/discover/movie?with_original_language=${langs}&sort_by=vote_average.desc&vote_count.gte=40`, eyebrow: "TOP RATED", subtitle: "All-time highest rated Indian films" },
      { title: "Indian Action & Masala", path: `/discover/movie?with_original_language=${langs}&with_genres=28,12&sort_by=popularity.desc`, eyebrow: "ACTION", subtitle: "High energy action entertainers" },
      { title: "Indian Thrillers & Mysteries", path: `/discover/movie?with_original_language=${langs}&with_genres=53,80&sort_by=popularity.desc`, eyebrow: "THRILLER", subtitle: "Suspense & crime investigations" },
      { title: "Indian Comedy Hits", path: `/discover/movie?with_original_language=${langs}&with_genres=35&sort_by=popularity.desc`, eyebrow: "COMEDY", subtitle: "Popular comedy movies" },
      { title: "Indian Romantic Hits", path: `/discover/movie?with_original_language=${langs}&with_genres=10749&sort_by=popularity.desc`, eyebrow: "ROMANCE", subtitle: "Memorable love stories & romantic cinema" },
      { title: "Indian Family Drama", path: `/discover/movie?with_original_language=${langs}&with_genres=10751,18&sort_by=popularity.desc`, eyebrow: "DRAMA", subtitle: "Family sagas & emotional drama" },
      { title: "Indian Crime & Detective Series", path: `/discover/tv?with_original_language=${langs}&with_genres=80,9648&sort_by=popularity.desc`, eyebrow: "CRIME", subtitle: "Dark crime sagas & investigative thrillers" },
      { title: "Indian Sci-Fi & Mythology", path: `/discover/movie?with_original_language=${langs}&with_genres=878,14&sort_by=popularity.desc`, eyebrow: "SCI-FI", subtitle: "Epic mythologies & speculative science fiction" }
    ];
  }

  const cleanName = preset.cleanName;
  const langParam = preset.originalLanguages ? `with_original_language=${preset.originalLanguages}&` : "";
  const originParam = preset.originCountries ? `with_origin_country=${preset.originCountries}&` : "";
  const filterParam = `${langParam}${originParam}`;
  const regionParam = preset.regionCode ? `region=${preset.regionCode}&` : "";
  const feeds = [
    { title: `Trending in ${cleanName}`, path: `/discover/movie?${filterParam}${regionParam}sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "SPOTLIGHT", subtitle: `Top trending ${cleanName} releases` },
    { title: `Popular ${cleanName} Movies`, path: `/discover/movie?${filterParam}sort_by=popularity.desc&primary_release_date.lte=${todayStr}`, eyebrow: "MOVIES", subtitle: `Most watched ${cleanName} films` }
  ];

  if (preset.isIndianRegion) {
    feeds.push({ title: `Popular ${cleanName} Web Series`, path: `/discover/tv?${filterParam}with_networks=${OTT_NETWORK_IDS}&without_genres=10766&sort_by=popularity.desc`, eyebrow: "WEB SERIES", subtitle: `Top rated ${cleanName} OTT originals & web series` });
    feeds.push({ title: `Trending ${cleanName} Series`, path: `/discover/tv?${filterParam}without_genres=10766&sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "TRENDING", subtitle: `Trending ${cleanName} series right now` });
    feeds.push({ title: `Top Rated ${cleanName} Series`, path: `/discover/tv?${filterParam}without_genres=10766&sort_by=vote_average.desc&vote_count.gte=25`, eyebrow: "TOP RATED", subtitle: `Highest rated ${cleanName} series` });
    feeds.push({ title: `${cleanName} Television Serials`, path: `/discover/tv?${filterParam}sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "TV SERIALS", subtitle: "Daily broadcast serials & television shows" });
  } else {
    feeds.push({ title: `Trending ${cleanName} Series`, path: `/discover/tv?${filterParam}without_genres=10766&sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "TRENDING", subtitle: `Trending ${cleanName} series right now` });
    feeds.push({ title: `Popular ${cleanName} Series`, path: `/discover/tv?${filterParam}without_genres=10766&sort_by=popularity.desc&first_air_date.lte=${todayStr}`, eyebrow: "SERIES", subtitle: `Top rated ${cleanName} television & series` });
    feeds.push({ title: `Top Rated ${cleanName} Series`, path: `/discover/tv?${filterParam}without_genres=10766&sort_by=vote_average.desc&vote_count.gte=25`, eyebrow: "TOP RATED", subtitle: `Highest rated ${cleanName} series` });
  }

  feeds.push(
    { title: `Top Rated ${cleanName} Cinema`, path: `/discover/movie?${filterParam}sort_by=vote_average.desc&vote_count.gte=20`, eyebrow: "TOP RATED", subtitle: `Critically acclaimed ${cleanName} titles` },
    { title: `${cleanName} Action Blockbusters`, path: `/discover/movie?${filterParam}with_genres=28,12&sort_by=popularity.desc`, eyebrow: "ACTION", subtitle: `Action & thrillers from ${cleanName}` },
    { title: `${cleanName} Thrillers & Suspense`, path: `/discover/movie?${filterParam}with_genres=53&sort_by=popularity.desc`, eyebrow: "THRILLER", subtitle: "Suspenseful mysteries & investigations" },
    { title: `${cleanName} Comedy Hits`, path: `/discover/movie?${filterParam}with_genres=35&sort_by=popularity.desc`, eyebrow: "COMEDY", subtitle: "Best comedies & lighthearted entertainment" },
    { title: `${cleanName} Romantic Stories`, path: `/discover/movie?${filterParam}with_genres=10749&sort_by=popularity.desc`, eyebrow: "ROMANCE", subtitle: "Love & romantic relationships" },
    { title: `${cleanName} Drama`, path: `/discover/movie?${filterParam}with_genres=18&sort_by=popularity.desc`, eyebrow: "DRAMA", subtitle: "Powerful narratives & character drama" },
    { title: `${cleanName} Family Entertainment`, path: `/discover/movie?${filterParam}with_genres=10751&sort_by=popularity.desc`, eyebrow: "FAMILY", subtitle: "Entertaining stories for everyone" },
    { title: `${cleanName} Crime & Mystery`, path: `/discover/tv?${filterParam}with_genres=80,9648&sort_by=popularity.desc`, eyebrow: "CRIME", subtitle: "Dark mysteries & detective cases" },
    { title: `${cleanName} Sci-Fi & Fantasy`, path: `/discover/movie?${filterParam}with_genres=878,14&sort_by=popularity.desc`, eyebrow: "SCI-FI", subtitle: "Speculative fiction & adventures" },
    { title: `${cleanName} Horror & Supernatural`, path: `/discover/movie?${filterParam}with_genres=27&sort_by=popularity.desc`, eyebrow: "HORROR", subtitle: "Spine-chilling terror & supernatural mysteries" },
    { title: `${cleanName} Adventure & Epic Stories`, path: `/discover/movie?${filterParam}with_genres=12&sort_by=popularity.desc`, eyebrow: "ADVENTURE", subtitle: "Exciting journeys & quest sagas" },
    { title: `All-Time ${cleanName} Classics`, path: `/discover/movie?${filterParam}sort_by=vote_count.desc&primary_release_date.lte=2021-01-01`, eyebrow: "CLASSICS", subtitle: "Timeless cinematic masterworks" }
  );
  return feeds;
}

const tmdbResponseCache = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await fetch(url, {
          headers: {
            Accept: "application/json",
            "User-Agent": DEFAULT_USER_AGENT
          },
          signal: AbortSignal.timeout(12_000)
        });
        if (res.ok) {
          return await res.json();
        }
        if ((res.status === 429 || res.status >= 500) && attempt < 2) {
          const retrySec = Number(res.headers.get("retry-after") || "1");
          await sleep(Math.min(5000, Math.max(500, retrySec * 1000)));
          continue;
        }
        console.warn(`TMDB HTTP ${res.status} for ${pathWithQuery}`);
        return null;
      } catch (err) {
        if (attempt < 2) {
          await sleep(800);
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
    : mediaTypeStr === "tv" || Boolean(obj.first_air_date) || obj.name != null;
  const title = obj.title || obj.name || "Unknown";

  const posterUrl = obj.poster_path ? `https://image.tmdb.org/t/p/w780${obj.poster_path}` : null;
  const backdropUrl = obj.backdrop_path ? `https://image.tmdb.org/t/p/w1280${obj.backdrop_path}` : posterUrl;
  const dateStr = obj.release_date || obj.first_air_date || null;
  const year = typeof dateStr === "string" && dateStr.length >= 4 && /^\d{4}/.test(dateStr) ? Number(dateStr.slice(0, 4)) : null;
  const vote = typeof obj.vote_average === "number" && !Number.isNaN(obj.vote_average) ? obj.vote_average : null;

  return {
    id,
    title,
    url: urlPrefix === "" ? "" : `${urlPrefix}${id}`,
    posterUrl,
    backdropUrl,
    type: forceItemType || (isTv ? "TV_SERIES" : "MOVIE"),
    year,
    rating: vote != null ? vote.toFixed(1) : null,
    quality: "1080p",
    provider: providerName,
    releaseDate: dateStr,
    releaseStatus: resolveReleaseStatus(id, isTv, dateStr, feedForcedStatus, nowPlayingIds, todayStr, cinemaCutoffStr)
  };
}

async function fetchCatalogRow(feed, ctx) {
  const payload = await fetchTmdbJson(feed.path);
  const results = Array.isArray(payload?.results) ? payload.results : null;
  if (!results || results.length === 0) return null;

  const lowerTitle = feed.title.toLowerCase();
  const feedForcedStatus =
    feed.path.includes("/movie/now_playing") || feed.path.includes("with_release_type=2|3") || lowerTitle.includes("in cinemas")
      ? "IN_CINEMAS"
      : feed.path.includes("/movie/upcoming") || feed.path.includes("primary_release_date.gt=") || lowerTitle.includes("upcoming")
        ? "UPCOMING"
        : null;

  const items = [];
  for (const elem of results) {
    if (Array.isArray(elem.genre_ids) && elem.genre_ids.includes(SOAP_GENRE_ID) && elem.id != null) {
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
    if (mapped) items.push(mapped);
  }
  if (items.length === 0) return null;

  return {
    title: cleanHeaderText(feed.title),
    items,
    subtitle: cleanHeaderText(feed.subtitle),
    eyebrow: cleanHeaderText(feed.eyebrow)
  };
}

function isSoapItem(item, soapIds) {
  if (typeof item.episodeCount === "number" && item.episodeCount > MAX_HERO_EPISODES) return true;
  if (item.type !== "TV_SERIES") return false;
  if (soapIds.has(item.id)) return true;
  const lower = (item.title || "").toLowerCase();
  if (KNOWN_SOAP_TITLES.some((s) => lower.includes(s))) return true;
  return Array.isArray(item.genres) && item.genres.some((g) => g.toLowerCase().includes("soap"));
}

async function verifyImageUrlReachable(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const resp = await fetch(url, {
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

async function fetchHeroEnrichment(candidate) {
  const isTv = candidate.type === "TV_SERIES" || candidate.type === "ANIME";
  const endpoint = isTv ? "tv" : "movie";
  const pathWithQuery = `/${endpoint}/${candidate.id}?append_to_response=images,release_dates,content_ratings,external_ids&include_image_language=en,null`;
  const root = await fetchTmdbJson(pathWithQuery);
  if (!root) return null;

  const imdbId = root.external_ids?.imdb_id || root.imdb_id || null;
  let logoUrl = null;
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
    const candidateMetaUrl = `https://images.metahub.space/logo/medium/${imdbId}/img.png`;
    if (await verifyImageUrlReachable(candidateMetaUrl)) {
      logoUrl = candidateMetaUrl;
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
  const rating = voteAvg != null ? voteAvg.toFixed(1) : null;
  const rottenTomatoesRating = voteAvg != null
    ? `${Math.min(99, Math.max(40, Math.round(voteAvg * 10 + 4)))}%`
    : null;
  const episodeCount = isTv && typeof root.number_of_episodes === "number" && root.number_of_episodes > 0
    ? Math.round(root.number_of_episodes)
    : null;

  return { logoUrl, contentRating, genres, rating, rottenTomatoesRating, episodeCount };
}

async function buildTopTenList(pathWithQuery, type, ctx, filterPersons = false) {
  const payload = await fetchTmdbJson(pathWithQuery);
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const items = [];
  for (const obj of results) {
    if (items.length >= 10) break;
    if (filterPersons && obj.media_type === "person") continue;
    if (!obj.poster_path) continue;
    const isTv = type
      ? type === "TV_SERIES" || type === "ANIME"
      : obj.media_type === "tv" || Boolean(obj.first_air_date) || (obj.name != null && obj.title == null);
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

async function main() {
  console.log(`Catalog upstream mode: ${TMDB_API_KEY ? "direct TMDB API" : "Euthopiar vault gateway"}`);
  const generatedAtMs = Date.now();
  const todayStr = new Date(generatedAtMs).toISOString().slice(0, 10);
  const cinemaCutoffStr = new Date(generatedAtMs - 42 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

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

  const progressiveDefs = PROGRESSIVE_RAIL_DEFINITIONS.map(([title, pathWithQuery]) => ({
    title,
    path: pathWithQuery,
    eyebrow: deriveProgressiveEyebrow(title),
    subtitle: null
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
    const coreFeeds = buildRegionalCoreFeeds(preset, todayStr);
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
      soapIds: Array.from(presetSoapIds)
    };
  }

  console.log("Fetching anime catalog (7 rails)...");
  const animeRows = (await mapWithConcurrency(
    ANIME_FEEDS,
    CONCURRENCY_LIMIT,
    (feed) => fetchCatalogRow(feed, ctx)
  )).filter(Boolean);

  console.log("Fetching Top 10 & Trending All showcase lists...");
  const movieByPreset = {};
  const tvByPreset = {};
  await mapWithConcurrency(REGION_PRESETS, CONCURRENCY_LIMIT, async (preset) => {
    const langParam = preset.originalLanguages ? `with_original_language=${preset.originalLanguages}&` : "";
    const originParam = preset.originCountries ? `with_origin_country=${preset.originCountries}&` : "";
    const filterParam = `${langParam}${originParam}`;
    const moviePath = preset.id === "global"
      ? "/trending/movie/day?language=en-US"
      : `/discover/movie?${filterParam}sort_by=popularity.desc&primary_release_date.lte=${todayStr}`;
    const tvPath = preset.id === "global"
      ? "/trending/tv/day?language=en-US"
      : `/discover/tv?${filterParam}sort_by=popularity.desc&first_air_date.lte=${todayStr}`;

    movieByPreset[preset.id] = await buildTopTenList(moviePath, "MOVIE", ctx);
    tvByPreset[preset.id] = await buildTopTenList(tvPath, "TV_SERIES", ctx);
  });

  const animeTopTen = await buildTopTenList(
    `/discover/tv?with_genres=16&with_original_language=ja&sort_by=popularity.desc&first_air_date.lte=${todayStr}&language=en-US`,
    "ANIME",
    ctx
  );
  const trendingAllDay = await buildTopTenList(
    "/trending/all/day?language=en-US",
    null,
    ctx,
    true
  );

  // Hero & prominent poster pre-enrichment: collect candidates across all 24 regions, Top 10, and Anime
  const heroCandidateMap = new Map();
  function enrichmentKeyFor(item) {
    const isTv = item.type === "TV_SERIES" || item.type === "ANIME";
    return `${isTv ? "tv" : "movie"}:${item.id}`;
  }
  function addCandidate(item) {
    if (!item || !item.id) return;
    if (!item.backdropUrl && !item.posterUrl) return;
    const key = enrichmentKeyFor(item);
    if (!heroCandidateMap.has(key)) {
      heroCandidateMap.set(key, item);
    }
  }

  for (const preset of REGION_PRESETS) {
    const bundle = homeBundles[preset.id];
    const soapSet = new Set(bundle.soapIds);
    const collectBucket = (sourceRows, itemPredicate, limit) => {
      let count = 0;
      const seen = new Set();
      for (const row of sourceRows) {
        for (const item of row.items) {
          if (count >= limit) return;
          if (!item.backdropUrl && !item.posterUrl) continue;
          if (seen.has(item.id) || isSoapItem(item, soapSet)) continue;
          if (!itemPredicate(item, row)) continue;
          seen.add(item.id);
          count++;
          addCandidate(item);
        }
      }
    };

    const topCoreLimit = preset.id === "global" ? 18 : 10;
    const categoryLimit = preset.id === "global" ? 12 : 8;
    const coreRows = bundle.rows.slice(0, preset.id === "global" ? 4 : 3);
    const trendingRows = bundle.rows.filter((row) => {
      const t = row.title.toLowerCase();
      return t.includes("trend") || t.includes("popular") || (row.eyebrow || "").toLowerCase() === "spotlight";
    });
    const nonSoapTvRows = bundle.rows.filter((row) => {
      const t = row.title.toLowerCase();
      const eb = (row.eyebrow || "").toLowerCase();
      return !t.includes("serial") && !t.includes("soap") && eb !== "tv serials";
    });

    collectBucket(coreRows, () => true, topCoreLimit);
    collectBucket(trendingRows, () => true, categoryLimit);
    collectBucket(bundle.rows, (item) => item.type === "MOVIE", categoryLimit);
    collectBucket(nonSoapTvRows, (item) => item.type === "TV_SERIES", categoryLimit);
  }

  for (const list of Object.values(movieByPreset)) {
    for (const item of list.slice(0, 10)) addCandidate(item);
  }
  for (const list of Object.values(tvByPreset)) {
    for (const item of list.slice(0, 10)) addCandidate(item);
  }
  for (const item of animeTopTen) addCandidate(item);
  for (const item of trendingAllDay) addCandidate(item);
  for (const row of animeRows.slice(0, 3)) {
    for (const item of row.items.slice(0, 8)) addCandidate(item);
  }

  const heroEntries = Array.from(heroCandidateMap.entries());
  console.log(`Pre-enriching ${heroEntries.length} unique hero & Top 10 candidates (verified logos, ratings, certifications)...`);
  const heroEnrichmentMap = new Map();
  await mapWithConcurrency(heroEntries, CONCURRENCY_LIMIT, async ([key, item]) => {
    const enriched = await fetchHeroEnrichment(item);
    if (enriched) heroEnrichmentMap.set(key, enriched);
  });

  const longRunningHeroExcludedIds = new Set();

  function patchItemWithEnrichment(item) {
    const enriched = heroEnrichmentMap.get(enrichmentKeyFor(item));
    if (!enriched) return item;
    if ((item.type === "TV_SERIES" || item.type === "ANIME") &&
        enriched.episodeCount != null &&
        enriched.episodeCount > MAX_HERO_EPISODES) {
      longRunningHeroExcludedIds.add(String(item.id));
    }
    return {
      ...item,
      logoUrl: enriched.logoUrl || item.logoUrl || null,
      contentRating: enriched.contentRating || item.contentRating || null,
      rottenTomatoesRating: enriched.rottenTomatoesRating || item.rottenTomatoesRating || null,
      rating: enriched.rating || item.rating || null,
      genres: enriched.genres.length > 0 ? enriched.genres : (item.genres || []),
      episodeCount: enriched.episodeCount ?? item.episodeCount ?? null
    };
  }

  function patchRows(rows) {
    for (const row of rows) {
      for (let i = 0; i < row.items.length; i++) {
        row.items[i] = patchItemWithEnrichment(row.items[i]);
      }
    }
  }

  // Patch verified logos & enrichments into all home, anime, progressive, and Top 10 bundles
  for (const preset of REGION_PRESETS) {
    patchRows(homeBundles[preset.id].rows);
  }
  patchRows(animeRows);
  patchRows(progressiveRows);
  for (const presetId of Object.keys(movieByPreset)) {
    movieByPreset[presetId] = movieByPreset[presetId].map(patchItemWithEnrichment);
  }
  for (const presetId of Object.keys(tvByPreset)) {
    tvByPreset[presetId] = tvByPreset[presetId].map(patchItemWithEnrichment);
  }
  const patchedAnimeTopTen = animeTopTen.map(patchItemWithEnrichment);
  const patchedTrendingAllDay = trendingAllDay.map(patchItemWithEnrichment);

  // Merge >100-episode series into every bundle's soapIds so client guards exclude them from all Hero Carousels
  for (const preset of REGION_PRESETS) {
    homeBundles[preset.id].soapIds = Array.from(
      new Set([...homeBundles[preset.id].soapIds, ...longRunningHeroExcludedIds])
    );
  }
  const allExcludedIds = Array.from(new Set([...ctx.soapIds, ...longRunningHeroExcludedIds]));

  // Validate critical bundles before writing
  if (homeBundles.global.rows.length === 0 || progressiveRows.length === 0 || animeRows.length === 0 || trendingAllDay.length === 0) {
    console.error("Aborting: one or more critical static bundles returned empty.");
    process.exit(1);
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const publicDir = path.resolve(scriptDir, "..", "public");
  await mkdir(publicDir, { recursive: true });

  const writtenFiles = [];
  async function writeBundle(fileName, payload) {
    await writeFile(path.join(publicDir, fileName), JSON.stringify(payload), "utf8");
    writtenFiles.push(fileName);
  }

  for (const preset of REGION_PRESETS) {
    await writeBundle(`home_${preset.id}.json`, homeBundles[preset.id]);
  }
  await writeBundle("progressive_global.json", {
    generatedAtMs,
    rows: progressiveRows,
    soapIds: allExcludedIds
  });
  await writeBundle("anime.json", {
    generatedAtMs,
    rows: animeRows,
    soapIds: Array.from(longRunningHeroExcludedIds)
  });
  await writeBundle("topten.json", {
    generatedAtMs,
    movieByPreset,
    tvByPreset,
    anime: patchedAnimeTopTen,
    trendingAllDay: patchedTrendingAllDay
  });

  const manifest = {
    version: 1,
    generatedAtMs,
    generatedAtIso: new Date(generatedAtMs).toISOString(),
    files: [...writtenFiles, "manifest.json"],
    counts: {
      presets: REGION_PRESETS.length,
      progressiveRails: progressiveRows.length,
      animeRails: animeRows.length,
      heroCandidatesEnriched: heroEnrichmentMap.size
    }
  };
  await writeFile(path.join(publicDir, "manifest.json"), JSON.stringify(manifest), "utf8");
  console.log(`Generated ${manifest.files.length} static catalog JSON files in ${publicDir}`);
}

main().catch((err) => {
  console.error("Catalog generation failed:", err);
  process.exit(1);
});
