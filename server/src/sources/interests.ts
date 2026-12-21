/**
 * What people come to each platform for. Every source reads all of them: YouTube searches each `query`,
 * X searches it as a topic.
 */
interface Interest {
  label: string;
  query: string;
  /** The interest's news outlets: their own RSS / Atom feeds, with direct links and pictures (checked 2026-11-27). */
  feeds: readonly string[];
  /** A public X List for the interest (checked 2026-12: active, mostly English); the X feed pages through it. */
  xList?: string;
}

export const INTERESTS: readonly Interest[] = [
  { label: "News", query: "news",  feeds: ["https://feeds.bbci.co.uk/news/world/rss.xml", "https://rss.nytimes.com/services/xml/rss/nyt/World.xml", "https://feeds.npr.org/1001/rss.xml", "https://www.aljazeera.com/xml/rss/all.xml"], xList: "980264908536266752" },
  { label: "Tech", query: "technology",  feeds: ["https://www.theverge.com/rss/index.xml", "https://feeds.arstechnica.com/arstechnica/index", "https://www.engadget.com/rss.xml", "https://techcrunch.com/feed/"], xList: "1327301764786257921" },
  { label: "AI", query: "artificial intelligence",  feeds: ["https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", "https://techcrunch.com/category/artificial-intelligence/feed/"], xList: "1179844739765620744" },
  { label: "Gaming", query: "gaming",  feeds: ["https://www.polygon.com/rss/index.xml", "https://www.eurogamer.net/feed", "https://kotaku.com/rss", "https://feeds.feedburner.com/ign/games-all"], xList: "1227426" },
  { label: "Music", query: "music",  feeds: ["https://pitchfork.com/feed/feed-news/rss", "https://www.nme.com/news/music/feed", "https://www.rollingstone.com/music/feed/"], xList: "989664780314071041" },
  { label: "Movies & TV", query: "movie trailer",  feeds: ["https://variety.com/feed/", "https://deadline.com/feed/"], xList: "904899966346305536" },
  { label: "Anime", query: "anime",  feeds: ["https://myanimelist.net/rss/news.xml", "https://www.animenewsnetwork.com/all/rss.xml"], xList: "1477278377900113922" },
  { label: "Sports", query: "sports highlights",  feeds: ["https://feeds.bbci.co.uk/sport/rss.xml", "https://www.espn.com/espn/rss/news"], xList: "1398518972870541312" },
  { label: "Science & space", query: "science",  feeds: ["https://www.space.com/feeds/all", "https://www.nasa.gov/feed/", "https://www.sciencedaily.com/rss/all.xml"], xList: "1510243728203698181" },
  { label: "Money", query: "business finance",  feeds: ["https://feeds.bbci.co.uk/news/business/rss.xml", "https://www.cnbc.com/id/100003114/device/rss/rss.html"], xList: "1444673932817272833" },
  { label: "Food", query: "cooking",  feeds: ["https://www.bonappetit.com/feed/rss"], xList: "725350014176903168" },
  { label: "Health & fitness", query: "fitness",  feeds: ["https://www.menshealth.com/rss/all.xml/"], xList: "1413171926311346182" },
  { label: "Travel", query: "travel",  feeds: ["https://www.cntraveler.com/feed/rss"], xList: "1406500915511586819" },
  { label: "Cars", query: "cars",  feeds: ["https://www.caranddriver.com/rss/all.xml/", "https://www.motor1.com/rss/news/all/"], xList: "232860007" },
  { label: "Fun", query: "funny",  feeds: ["https://www.mentalfloss.com/rss.xml", "https://www.boredpanda.com/feed/"], xList: "1287046177582542848" },
  { label: "Learn", query: "explained",  feeds: ["https://www.atlasobscura.com/feeds/latest", "https://www.smithsonianmag.com/rss/latest_articles/", "https://www.vox.com/rss/explainers/index.xml"] },
  { label: "Art & DIY", query: "art",  feeds: ["https://www.designboom.com/feed/", "https://www.thisiscolossal.com/feed/"] },
  { label: "Books", query: "books",  feeds: ["https://lithub.com/feed/", "https://bookriot.com/feed/"] },
];

/** Topic for cursor step n (sources without real paging search the next interest each page, wrapping around). */
export function topicAt(step: number): string {
  return INTERESTS[step % INTERESTS.length]!.query;
}

/** Parse a step cursor; null (the live first page) is step 0. */
export function stepOf(cursor: string | null): number {
  const n = Number(cursor ?? 0);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

/**
 * Live refreshes take turns: each call returns the next `perTurn` indexes of 0..size-1, wrapping,
 * so every interest gets its newest posts read regularly instead of only the first one.
 */
export function rotation(size: number, perTurn: number): () => number[] {
  let turn = 0;
  return () => {
    const start = turn * perTurn;
    turn += 1;
    return Array.from({ length: Math.min(perTurn, size) }, (_, i) => (start + i) % size);
  };
}
